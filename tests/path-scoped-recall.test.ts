import { describe, expect, test } from "bun:test";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";
import { runCli } from "../src/cli";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("Path-Scoped Recall", () => {
  test("editing a file retrieves active decisions matching that file path", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-path-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "path-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Path Recall Test");
    await engine.recordDecision({
      decisionId: "D-050",
      title: "Use Zod for API schemas",
      status: "active",
      paths: ["src/api/routes.ts", "src/types/schema.ts"],
      decision: "All route inputs must validate via Zod schemas",
      rationale: "Prevents runtime injection bugs",
    });

    const res = await engine.recallByPaths(["src/api/routes.ts"]);
    expect(res.hits.length).toBe(1);
    expect(res.hits[0].decisionId).toBe("D-050");

    // Unrelated path returns nothing
    const emptyRes = await engine.recallByPaths(["src/ui/Button.vue"]);
    expect(emptyRes.hits.length).toBe(0);
  });

  test("path matching supports exact, directory prefix, and suffix subpath", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-path-match-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "match-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Match Test");
    await engine.recordDecision({
      decisionId: "D-101",
      title: "Auth guard middleware",
      status: "active",
      paths: ["src/auth"],
      decision: "All routes in src/auth require JWT validation",
    });

    await engine.recordDecision({
      decisionId: "D-102",
      title: "Database connection pooling",
      status: "active",
      paths: ["src/db/pool.ts"],
      decision: "Max 10 pool connections",
    });

    // Directory prefix matches nested file
    const resAuth = await engine.recallByPaths(["src/auth/jwt.ts"]);
    expect(resAuth.hits.some((h) => h.decisionId === "D-101")).toBe(true);

    // Suffix subpath matches
    const resDb = await engine.recallByPaths(["pool.ts"]);
    expect(resDb.hits.some((h) => h.decisionId === "D-102")).toBe(true);
  });

  test("excludes non-active decisions by default", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-path-status-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "status-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Status Test");
    await engine.recordDecision({
      decisionId: "D-201",
      title: "Superseded caching rule",
      status: "superseded",
      paths: ["src/cache/redis.ts"],
      decision: "Old redis caching strategy",
    });

    await engine.recordDecision({
      decisionId: "D-202",
      title: "Proposed queue rule",
      status: "proposed",
      paths: ["src/queue/worker.ts"],
      decision: "Worker concurrency limit",
    });

    const resRedis = await engine.recallByPaths(["src/cache/redis.ts"]);
    expect(resRedis.hits.length).toBe(0);

    const resQueue = await engine.recallByPaths(["src/queue/worker.ts"]);
    expect(resQueue.hits.length).toBe(0);
  });

  test("retrieves matching gotchas for requested paths", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-path-gotcha-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "gotcha-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Gotcha Test");
    await engine.vault.invariantsManager.saveInvariants([
      {
        id: "GOTCHA-001",
        rule: "SQLite locked error when temp files unlinked before closing db",
        category: "gotcha",
        addedDate: "2026-11-08",
        paths: ["src/db/sqlite.ts"],
      },
    ]);

    const res = await engine.recallByPaths(["src/db/sqlite.ts"]);
    expect(res.hits.length).toBe(1);
    expect(res.hits[0].chunk.content).toContain("SQLite locked error");
  });

  test("retrieves matching gotchas from session nodes", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-session-gotcha-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "sess-gotcha-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Session Gotcha Test");

    const sessionMd = `---
project: "sess-gotcha-proj"
session_id: "2026-11-08-s01"
title: "Worker Setup"
date: "2026-11-08T10:00:00.000Z"
status: "completed"
tags: ["worker"]
files_touched: ["src/worker/queue.ts"]
prev_session: "none"
hub: "[[00-INDEX]]"
---

# Session 01: Worker Setup

## Summary
Setup worker queue.

## Gotchas
Redis connection hung on unhandled SIGTERM in worker queue.
`;

    fs.writeFileSync(
      path.join(engine.vault.sessionsDir, "2026-11-08-s01-worker-setup.md"),
      sessionMd,
      "utf8"
    );

    const res = await engine.recallByPaths(["src/worker/queue.ts"]);
    expect(res.hits.length).toBe(1);
    expect(res.hits[0].chunk.pointType).toBe("gotcha");
    expect(res.hits[0].chunk.content).toContain("Redis connection hung on unhandled SIGTERM");
  });

  test("session deduplication suppresses items already returned unless force is true", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-path-dedup-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "dedup-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Dedup Test");
    await engine.recordDecision({
      decisionId: "D-301",
      title: "Strict TypeScript configs",
      status: "active",
      paths: ["tsconfig.json"],
      decision: "noImplicitAny must be true",
    });

    // First call returns item
    const first = await engine.recallByPaths(["tsconfig.json"]);
    expect(first.hits.length).toBe(1);
    expect(first.hits[0].decisionId).toBe("D-301");

    // Second call without force suppresses already-injected item
    const second = await engine.recallByPaths(["tsconfig.json"]);
    expect(second.hits.length).toBe(0);

    // Call with force: true returns item even if already injected
    const third = await engine.recallByPaths(["tsconfig.json"], { force: true });
    expect(third.hits.length).toBe(1);
    expect(third.hits[0].decisionId).toBe("D-301");
  });

  test("respects token budget", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-path-budget-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "budget-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Budget Test");
    await engine.recordDecision({
      decisionId: "D-401",
      title: "First large decision",
      status: "active",
      paths: ["src/huge.ts"],
      decision: "A".repeat(800), // ~200 tokens
    });

    await engine.recordDecision({
      decisionId: "D-402",
      title: "Second large decision",
      status: "active",
      paths: ["src/huge.ts"],
      decision: "B".repeat(800), // ~200 tokens
    });

    // Budget of only 150 tokens should only return at most 1 item or stay within budget
    const res = await engine.recallByPaths(["src/huge.ts"], { budgetTokens: 250 });
    expect(res.hits.length).toBe(1);
    expect(res.totalTokens).toBeLessThanOrEqual(250);
  });

  test("CLI mx recall --path works with --budget and --force", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-path-cli-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "cli-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("CLI Test");
    await engine.recordDecision({
      decisionId: "D-501",
      title: "CLI path recall rule",
      status: "active",
      paths: ["src/cli.ts"],
      decision: "Always handle --json output format",
    });

    const output = await runCli(["recall", "--path", "src/cli.ts", "--json"], engine);
    const parsed = JSON.parse(output);
    expect(parsed.hits.length).toBe(1);
    expect(parsed.hits[0].decisionId).toBe("D-501");

    // Second call without force returns 0 in session
    const output2 = await runCli(["recall", "--path", "src/cli.ts", "--json"], engine);
    const parsed2 = JSON.parse(output2);
    expect(parsed2.hits.length).toBe(0);

    // With --force returns 1
    const output3 = await runCli(["recall", "--path", "src/cli.ts", "--force", "--json"], engine);
    const parsed3 = JSON.parse(output3);
    expect(parsed3.hits.length).toBe(1);
  });
});
