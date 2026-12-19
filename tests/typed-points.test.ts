import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, test } from "bun:test";
import { chunkDecisionRecord, chunkSessionMarkdown } from "../src/vault/chunker";
import type { DecisionRecord } from "../src/vault/decisions";
import { InMemoryVectorStore, QdrantVectorStore } from "../src/vector/qdrant";
import type { KnowledgeChunk } from "../src/types";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";

describe("Typed Granular Points", () => {
  test("creates standalone decision point embedding title, decision and rationale without header bloat", () => {
    const decision: DecisionRecord = {
      schema: 1,
      decisionId: "D-014",
      title: "Use official shadcn-vue primitives",
      status: "active",
      supersedes: ["D-009"],
      supersededBy: null,
      date: "2026-10-28",
      sessionId: "2026-10-28-s06",
      tags: ["frontend", "ui"],
      paths: ["src/lib/utils.ts"],
      symbols: ["cn"],
      packages: ["shadcn-vue@0.10.0"],
      confidence: 1.0,
      origin: "agent",
      context: "Radix-Vue unstyled components required too much boilerplate.",
      decision: "Adopt official shadcn-vue primitives.",
      rationale: "Maintains Radix Vue accessibility with pre-built Tailwind variants.",
      rejectedAlternatives: ["DashboardKit navbar", "Raw inputs"],
      consequences: "Eliminates unstyled inputs.",
    };

    const chunk = chunkDecisionRecord(decision, { model: "nomic-embed-text", dimensions: 768 });
    expect(chunk.pointType).toBe("decision");
    expect(chunk.status).toBe("active");
    expect(chunk.decisionId).toBe("D-014");
    expect(chunk.embedText).toContain("Use official shadcn-vue primitives");
    expect(chunk.embedText).toContain("Rationale: Maintains Radix Vue accessibility");
    expect(chunk.embedText).not.toContain("[Project: mex | Session:"); // No metadata bloat in embed text
    expect(chunk.contentHash).toContain("nomic-embed-text"); // content_hash covers model
  });

  test("InMemoryVectorStore stores and retrieves typed point payload fields", async () => {
    const store = new InMemoryVectorStore();
    const chunk: KnowledgeChunk = {
      id: "test-pt-1",
      projectId: "test-proj",
      sessionId: "2026-11-08-s01",
      filePath: ".vault/decisions/D-001-test.md",
      title: "Test decision",
      heading: "Decision",
      date: "2026-11-08",
      tags: ["arch"],
      wikilinks: ["[[decisions]]"],
      content: "Adopt X",
      contextualText: "Test decision\n\nDecision: Adopt X\n\nRationale: Fast",
      embedText: "Test decision\n\nDecision: Adopt X\n\nRationale: Fast",
      contentHash: "nomic-embed-text:v1:abc",
      pointType: "decision",
      status: "active",
      decisionId: "D-001",
      paths: ["src/index.ts"],
      supersedes: [],
      embeddingModel: "nomic-embed-text",
      embedTextVersion: 1,
    };

    await store.upsertChunks([chunk], [[0.1, 0.2]]);
    const hit = await store.search("test-proj", [0.1, 0.2], 1);
    expect(hit.length).toBe(1);
    expect(hit[0].chunk.pointType).toBe("decision");
    expect(hit[0].chunk.status).toBe("active");
    expect(hit[0].chunk.decisionId).toBe("D-001");
    expect(hit[0].chunk.paths).toEqual(["src/index.ts"]);
    expect(hit[0].chunk.tags).toEqual(["arch"]);

    const pt = store.getPoint("test-pt-1");
    expect(pt?.payload?.schema_version).toBe(2);
    expect(pt?.payload?.type).toBe("decision");
    expect(pt?.payload?.status).toBe("active");
    expect(pt?.payload?.decision_id).toBe("D-001");
    expect(pt?.payload?.embedding_model).toBe("nomic-embed-text");
  });

  test("chunkSessionMarkdown produces typed session_summary chunks with status none", () => {
    const meta = {
      project: "test-proj",
      session_id: "2026-11-08-s01",
      title: "Session 1",
      date: "2026-11-08",
      prev_session: "none",
      hub: "[[00-INDEX]]",
      tags: ["init"],
      files_touched: ["src/a.ts"],
      status: "completed" as const,
    };
    const body = "## Summary\nInitial session summary.\n\n## Gotchas & Invariants\nRemember X.";
    const chunks = chunkSessionMarkdown(meta, body, ".vault/sessions/2026-11-08-s01.md");
    expect(chunks.length).toBe(2);
    expect(chunks[0].pointType).toBe("session_summary");
    expect(chunks[0].status).toBe("none");
    expect(chunks[1].pointType).toBe("gotcha");
    expect(chunks[1].status).toBe("none");
  });

  test("QdrantVectorStore upsert sends typed payload compliant with schema_version 2", async () => {
    let capturedBody = "";
    const mockFetch = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      if (init?.method === "PUT" && String(_url).includes("/points")) {
        capturedBody = init.body as string;
        return new Response(JSON.stringify({ result: { status: "ok" } }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: { status: "ok" } }), { status: 200 });
    };

    const qdrant = new QdrantVectorStore(
      { url: "http://localhost:6333", collection: "test-col" },
      mockFetch as typeof fetch
    );

    const decisionChunk: KnowledgeChunk = {
      id: "dec-1",
      projectId: "mex-p",
      sessionId: "2026-11-08-s01",
      filePath: ".vault/decisions/D-001.md",
      title: "Dec 1",
      heading: "Decision",
      date: "2026-11-08",
      tags: ["core"],
      wikilinks: ["[[decisions]]"],
      content: "Do this",
      contextualText: "Dec 1\n\nDecision: Do this\n\nRationale: Good",
      embedText: "Dec 1\n\nDecision: Do this\n\nRationale: Good",
      contentHash: "nomic-embed-text:v1:hash1",
      pointType: "decision",
      status: "active",
      decisionId: "D-001",
      paths: ["src/core.ts"],
      supersedes: ["D-000"],
      embeddingModel: "nomic-embed-text",
      embedTextVersion: 1,
    };

    await qdrant.upsertChunks([decisionChunk], [[0.1, 0.2]]);
    expect(capturedBody).toContain('"schema_version":2');
    expect(capturedBody).toContain('"type":"decision"');
    expect(capturedBody).toContain('"status":"active"');
    expect(capturedBody).toContain('"decision_id":"D-001"');
    expect(capturedBody).toContain('"source_path":".vault/decisions/D-001.md"');
  });

  test("MexEngine reindex indexes decision records as granular vector points", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-typed-pts-"));
    const embedder = new DeterministicMockEmbedder(32);
    const vectorStore = new InMemoryVectorStore();
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "typed-points-app",
      embedder,
      vectorStore,
    });

    await engine.init("Test goal");
    await engine.decisionManager.addDecision({
      decisionId: "D-001",
      title: "Use Redis for rate-limiting",
      status: "active",
      supersedes: [],
      supersededBy: null,
      date: "2026-11-08",
      sessionId: "2026-11-08-s01",
      tags: ["cache", "rate-limit"],
      paths: ["src/rate-limit.ts"],
      symbols: [],
      packages: [],
      confidence: 1.0,
      origin: "agent",
      context: "Need distributed rate-limiting.",
      decision: "Store token buckets in Redis",
      rationale: "Distributed across workers",
      rejectedAlternatives: [],
      consequences: "Adds redis dependency.",
    });

    const res = await engine.reindex();
    expect(res.indexedChunks).toBeGreaterThan(0);

    const pts = vectorStore.getAllPoints();
    const decPoint = pts.find((p) => p.chunk.pointType === "decision");
    expect(decPoint).toBeDefined();
    expect(decPoint?.chunk.decisionId).toBe("D-001");
    expect(decPoint?.chunk.status).toBe("active");
    expect(decPoint?.payload?.type).toBe("decision");
    expect(decPoint?.payload?.paths).toEqual(["src/rate-limit.ts"]);

    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test("changing decision status produces a different contentHash to prevent stale vector cache", () => {
    const baseDecision: DecisionRecord = {
      schema: 1,
      decisionId: "D-014",
      title: "Use official shadcn-vue primitives",
      status: "active",
      supersedes: ["D-009"],
      supersededBy: null,
      date: "2026-10-28",
      sessionId: "2026-10-28-s06",
      tags: ["frontend"],
      paths: ["src/lib/utils.ts"],
      symbols: ["cn"],
      packages: [],
      confidence: 1.0,
      origin: "agent",
      context: "Radix-Vue unstyled components required too much boilerplate.",
      decision: "Adopt official shadcn-vue primitives.",
      rationale: "Maintains Radix Vue accessibility with pre-built Tailwind variants.",
      rejectedAlternatives: [],
      consequences: "Eliminates unstyled inputs.",
    };

    const activeChunk = chunkDecisionRecord(baseDecision, { model: "nomic-embed-text", dimensions: 768 });
    const supersededDecision: DecisionRecord = {
      ...baseDecision,
      status: "superseded",
      supersededBy: "D-025",
    };
    const supersededChunk = chunkDecisionRecord(supersededDecision, { model: "nomic-embed-text", dimensions: 768 });

    expect(activeChunk.contentHash).not.toBe(supersededChunk.contentHash);
    expect(activeChunk.contentHash).toContain(":active:none:");
    expect(supersededChunk.contentHash).toContain(":superseded:D-025:");
  });

  test("session markdown with ## Decisions heading defaults to session_summary and does not emit bundled decision point", () => {
    const meta = {
      project: "test-proj",
      session_id: "2026-11-08-s01",
      title: "Session 1",
      date: "2026-11-08",
      prev_session: "none",
      hub: "[[00-INDEX]]",
      tags: ["init"],
      files_touched: ["src/a.ts"],
      status: "completed" as const,
    };
    const body = "## Decisions\n- D-001: Use SQLite\n- D-002: Use Bun\n\n## Summary\nWorked on core setup.";
    const chunks = chunkSessionMarkdown(meta, body, ".vault/sessions/2026-11-08-s01.md");
    const decHeadingChunk = chunks.find((c) => c.heading === "Decisions");
    expect(decHeadingChunk?.pointType).toBe("session_summary");
    expect(chunks.every((c) => c.pointType !== "decision")).toBe(true);
  });

  test("chunkDecisionRecord scopes point UUID with project ID to prevent multi-tenant collisions", () => {
    const decision: DecisionRecord = {
      schema: 1,
      decisionId: "D-001",
      title: "Title",
      status: "active",
      supersedes: [],
      supersededBy: null,
      date: "2026-11-08",
      sessionId: "s01",
      tags: [],
      paths: [],
      symbols: [],
      packages: [],
      confidence: 1.0,
      origin: "agent",
      context: "",
      decision: "Dec",
      rationale: "Rat",
      rejectedAlternatives: [],
      consequences: "",
    };

    const chunkA = chunkDecisionRecord(decision, { model: "nomic-embed-text", dimensions: 768, projectId: "project-a" });
    const chunkB = chunkDecisionRecord(decision, { model: "nomic-embed-text", dimensions: 768, projectId: "project-b" });
    expect(chunkA.id).not.toBe(chunkB.id);
  });
});
