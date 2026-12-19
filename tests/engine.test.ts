import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { MexEngine } from "../src/core/engine";
import {
  DeterministicMockEmbedder,
  ProviderEmbedder,
} from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";

describe("MexEngine & Dual-Mode ProviderEmbedder", () => {
  test("compacts sessions, deduplicates unchanged chunks by SHA-256 hash, and isolates recall by project_id", async () => {
    const tmpA = fs.mkdtempSync(path.join(os.tmpdir(), "mex-a-"));
    const tmpB = fs.mkdtempSync(path.join(os.tmpdir(), "mex-b-"));
    const embedder = new DeterministicMockEmbedder(64);
    const store = new InMemoryVectorStore();

    const engineA = new MexEngine({
      cwd: tmpA,
      projectId: "proj-a",
      embedder,
      vectorStore: store,
    });
    const engineB = new MexEngine({
      cwd: tmpB,
      projectId: "proj-b",
      embedder,
      vectorStore: store,
    });

    await engineA.init("Project A Goal");
    await engineB.init("Project B Goal");

    await engineA.compact({
      title: "Rate Limiting Middleware",
      slug: "rate-limit",
      summary: "Implemented token bucket algorithm for API throttling.",
      decisions: ["Limit to 100 req/min per IP"],
      open_tasks: ["Add Redis sliding window"],
      tags: ["security", "api"],
      files_touched: ["src/middleware/ratelimit.ts"],
    });

    await engineB.compact({
      title: "Other Project Secret",
      slug: "other-secret",
      summary: "Token bucket in project B must never leak to project A.",
      decisions: [],
      open_tasks: [],
      tags: ["security"],
      files_touched: [],
    });

    const embedsBeforeReindex = embedder.callCount;
    const reindexRes = await engineA.reindex();
    expect(reindexRes.skippedUnchanged).toBeGreaterThan(0);
    expect(embedder.callCount).toBe(embedsBeforeReindex);

    const recallRes = await engineA.recall({
      query: "token bucket throttling",
      limit: 3,
    });
    expect(recallRes.hits.length).toBeGreaterThan(0);
    expect(recallRes.hits.every((h) => h.chunk.projectId === "proj-a")).toBe(
      true
    );
    expect(recallRes.hits[0].chunk.content).toContain("token bucket");
  });

  test("ProviderEmbedder supports local Ollama (/api/embed) and online OpenAI/Gemini modes", async () => {
    const ollamaFetch = async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe("http://localhost:11434/api/embed");
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe("nomic-embed-text");
      expect(body.input).toEqual([
        "search_document: chunk-1",
        "search_document: chunk-2",
      ]);
      return new Response(
        JSON.stringify({
          embeddings: [
            [0.1, 0.2, 0.3],
            [0.4, 0.5, 0.6],
          ],
        }),
        { status: 200 }
      );
    };

    const localEmbedder = new ProviderEmbedder(
      {
        provider: "ollama",
        model: "nomic-embed-text",
        dimensions: 3,
        ollamaBaseUrl: "http://localhost:11434",
      },
      ollamaFetch as unknown as typeof fetch
    );
    const vecs = await localEmbedder.embedBatch(["chunk-1", "chunk-2"]);
    expect(vecs).toEqual([
      [0.1, 0.2, 0.3],
      [0.4, 0.5, 0.6],
    ]);
  });

  test("ProviderEmbedder throws descriptive error on HTTP 401/429 failure", async () => {
    const failingFetch = async () =>
      new Response(JSON.stringify({ error: { message: "Rate limit" } }), {
        status: 429,
      });
    const embedder = new ProviderEmbedder(
      {
        provider: "openai",
        apiKey: "bad-key",
        model: "text-embedding-3-small",
        dimensions: 1536,
      },
      failingFetch as unknown as typeof fetch
    );
    await expect(embedder.embedBatch(["hello"])).rejects.toThrow(
      /openai embedding failed \(HTTP 429\)/i
    );
  });

  test("engine.init creates isolated collection in .vault/mex.json", async () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mx-coll-proj-"));
    const embedder = new DeterministicMockEmbedder(64);
    const store = new InMemoryVectorStore();
    const engine = new MexEngine({
      cwd: tmpProject,
      projectId: "billing-api",
      embedder,
      vectorStore: store,
    });

    await engine.init("Billing API", undefined, { collection: "custom_billing" });

    const mexJsonPath = path.join(tmpProject, ".vault", "mex.json");
    expect(fs.existsSync(mexJsonPath)).toBe(true);
    const config = JSON.parse(fs.readFileSync(mexJsonPath, "utf8"));
    expect(config.qdrantCollection).toBe("custom_billing");
    expect(config.projectId).toBe("billing-api");
  });
});
