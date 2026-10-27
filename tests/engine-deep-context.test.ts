import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";

describe("Deep Qdrant Context Indexing", () => {
  test("indexes deep prompt and plan chunks into vector store while keeping session node lean", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mx-deep-ctx-"));
    const embedder = new DeterministicMockEmbedder(64);
    const store = new InMemoryVectorStore();
    const engine = new MexEngine({
      cwd: tmpDir,
      projectId: "deep-test",
      embedder,
      vectorStore: store,
    });

    await engine.init("Deep Context Test");

    const fullPrompt =
      "Users are experiencing race conditions during checkout when inventory updates concurrently. We must switch from optimistic locking to Redis distributed lock.";
    const fullPlan =
      "1. Add Redlock implementation in src/lock.ts\n2. Wrap inventory decrement in lock acquisition\n3. Release lock in finally block\n4. Add concurrency unit tests";

    const res = await engine.compact({
      title: "Checkout Concurrency Fix",
      slug: "checkout-concurrency",
      summary: "Switched to distributed locks for checkout.",
      decisions: ["Use Redlock with 5s TTL"],
      open_tasks: [],
      tags: ["checkout", "redis"],
      files_touched: ["src/checkout.ts", "src/lock.ts"],
      user_prompt: fullPrompt,
      plan_detail: fullPlan,
    });

    // Vault node remains lean
    expect(res.node.body.split("\n").length).toBeLessThan(50);
    expect(res.node.body).not.toContain("1. Add Redlock implementation");

    // Semantic recall for "why did we switch to distributed lock?" hits prompt or plan chunk
    const recallResult = await engine.recall({
      query: "why race conditions during checkout optimistic locking",
      limit: 3,
    });

    expect(recallResult.hits.length).toBeGreaterThan(0);
    const hitHeadings = recallResult.hits.map((h) => h.chunk.heading);
    expect(
      hitHeadings.some((h) => h.includes("Prompt") || h.includes("Plan"))
    ).toBe(true);
  });

  test("reindex preserves and re-indexes deep prompt and plan chunks from persistent sidecar", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mx-deep-reindex-"));
    const embedder = new DeterministicMockEmbedder(64);
    const store = new InMemoryVectorStore();
    const engine = new MexEngine({
      cwd: tmpDir,
      projectId: "deep-reindex",
      embedder,
      vectorStore: store,
    });

    await engine.init("Deep Reindex Test");

    await engine.compact({
      title: "OAuth2 Refresh Token Fix",
      slug: "oauth2-fix",
      summary: "Added refresh token rotation.",
      decisions: ["TTL 30 days"],
      open_tasks: [],
      tags: ["oauth", "auth"],
      files_touched: ["src/auth.ts"],
      user_prompt: "Mobile app users are being logged out unexpectedly after 1 hour.",
      plan_detail: "Add sliding expiration window to refresh tokens in Redis.",
    });
    // Clear cache to simulate full restore into a new vector store
    fs.unlinkSync(path.join(tmpDir, ".vault", ".mex-cache.json"));
    const freshStore = new InMemoryVectorStore();
    const reindexEngine = new MexEngine({
      cwd: tmpDir,
      projectId: "deep-reindex",
      embedder,
      vectorStore: freshStore,
    });

    await reindexEngine.reindex();

    const recallResult = await reindexEngine.recall({
      query: "why logged out unexpectedly mobile app",
      limit: 3,
    });

    expect(recallResult.hits.length).toBeGreaterThan(0);
    const hitHeadings = recallResult.hits.map((h) => h.chunk.heading);
    expect(
      hitHeadings.some((h) => h.includes("Prompt") || h.includes("Plan"))
    ).toBe(true);
  });
});
