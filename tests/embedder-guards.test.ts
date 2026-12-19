import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { MexEngine } from "../src/core/engine";
import {
  computeContentHash,
  DeterministicMockEmbedder,
  formatEmbeddingInput,
  ProviderEmbedder,
} from "../src/vector/embedder";
import { InMemoryVectorStore, QdrantVectorStore } from "../src/vector/qdrant";
describe("Embedding Hygiene & Guards", () => {
  test("adds nomic task prefixes for document and query", () => {
    const doc = formatEmbeddingInput("ollama", "nomic-embed-text", "Auth decision", "document");
    expect(doc).toBe("search_document: Auth decision");

    const query = formatEmbeddingInput("ollama", "nomic-embed-text", "how does auth work?", "query");
    expect(query).toBe("search_query: how does auth work?");

    const nonNomic = formatEmbeddingInput("openai", "text-embedding-3-small", "Auth", "query");
    expect(nonNomic).toBe("Auth");
  });

  test("content_hash changes if model or text version changes", () => {
    const hash1 = computeContentHash("nomic-embed-text", 1, "Sample chunk");
    const hash2 = computeContentHash("text-embedding-004", 1, "Sample chunk");
    const hash3 = computeContentHash("nomic-embed-text", 2, "Sample chunk");

    expect(hash1).not.toBe(hash2);
    expect(hash1).not.toBe(hash3);
  });

  test("ProviderEmbedder applies prefixes for nomic-embed-text in document and query modes", async () => {
    let capturedBody: { model?: string; input?: string[] } | undefined;
    const mockFetch = async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ embeddings: [[0.1, 0.2, 0.3]] }), { status: 200 });
    };

    const embedder = new ProviderEmbedder({
      provider: "ollama",
        model: "nomic-embed-text",
        dimensions: 3,
        ollamaBaseUrl: "http://localhost:11434",
      },
      mockFetch as unknown as typeof fetch
    );

    await embedder.embedBatch(["Document text"], "document");
    expect(capturedBody?.input).toEqual(["search_document: Document text"]);

    await embedder.embedBatch(["Query text"], "query");
    expect(capturedBody?.input).toEqual(["search_query: Query text"]);
  });

  test("InMemoryVectorStore guards against dimension mismatch", async () => {
    const store = new InMemoryVectorStore();
    await store.ensureCollection(768, "nomic-embed-text");

    await expect(store.ensureCollection(1536, "text-embedding-3-small")).rejects.toThrow(
      /dimension mismatch.*migration/i
    );
  });

  test("InMemoryVectorStore guards against model drift", async () => {
    const store = new InMemoryVectorStore();
    await store.ensureCollection(768, "nomic-embed-text");

    await expect(store.ensureCollection(768, "text-embedding-004")).rejects.toThrow(
      /model mismatch.*migration/i
    );
  });

  test("QdrantVectorStore guards against dimension mismatch from remote collection config", async () => {
    const mockFetch = async (url: string | URL | Request) => {
      const u = String(url);
      if (u.endsWith("/collections/test_coll")) {
        return new Response(
          JSON.stringify({
            result: {
              config: {
                params: {
                  vectors: { size: 768, distance: "Cosine" },
                },
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const store = new QdrantVectorStore(
      { url: "http://localhost:6333", collection: "test_coll" },
      mockFetch as unknown as typeof fetch
    );

    await expect(store.ensureCollection(1536, "text-embedding-3-small")).rejects.toThrow(
      /dimension mismatch.*migration/i
    );
  });

  test("QdrantVectorStore guards against model drift from existing collection points", async () => {
    const mockFetch = async (url: string | URL | Request) => {
      const u = String(url);
      if (u.endsWith("/collections/test_coll")) {
        return new Response(
          JSON.stringify({
            result: {
              config: {
                params: {
                  vectors: { size: 768, distance: "Cosine" },
                },
              },
            },
          }),
          { status: 200 }
        );
      }
      if (u.endsWith("/collections/test_coll/points/scroll")) {
        return new Response(
          JSON.stringify({
            result: {
              points: [
                {
                  id: "p1",
                  payload: {
                    embedding_model: "nomic-embed-text",
                    embedding_dimensions: 768,
                  },
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response("{}", { status: 200 });
    };

    const store = new QdrantVectorStore(
      { url: "http://localhost:6333", collection: "test_coll" },
      mockFetch as unknown as typeof fetch
    );

    await expect(store.ensureCollection(768, "text-embedding-004")).rejects.toThrow(
      /model mismatch.*migration/i
    );
  });

  test("MexEngine refuses reindex and recall on mismatched collection model", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-drift-"));
    const store = new InMemoryVectorStore();
    await store.ensureCollection(64, "nomic-embed-text");

    const driftedEmbedder = new DeterministicMockEmbedder(64, "gemini-embedding");
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "drift-test",
      embedder: driftedEmbedder,
      vectorStore: store,
    });

    await expect(engine.reindex()).rejects.toThrow(/model mismatch.*migration/i);
    await expect(engine.recall({ query: "test" })).rejects.toThrow(/model mismatch.*migration/i);
  });
});
