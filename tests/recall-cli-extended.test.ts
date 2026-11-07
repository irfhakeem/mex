import { describe, expect, test } from "bun:test";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";
import { runCli } from "../src/cli";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("Extended Recall Options", () => {
  test("excludes superseded decisions by default unless includeSuperseded is true", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-rec-ext-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "ext-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Extended Recall");
    await engine.recordDecision({
      decisionId: "D-001",
      title: "Old choice",
      status: "superseded",
      decision: "Use A",
    });
    await engine.recordDecision({
      decisionId: "D-002",
      title: "New choice",
      status: "active",
      decision: "Use B",
    });

    const defaultHits = await engine.recall({ query: "choice", limit: 5 });
    expect(defaultHits.hits.map((h) => h.decisionId)).toEqual(["D-002"]);

    const allHits = await engine.recall({
      query: "choice",
      limit: 5,
      includeSuperseded: true,
    });
    expect(allHits.hits.map((h) => h.decisionId)).toContain("D-001");
  });

  test("excludes rejected decisions by default unless status is all", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-rec-rej-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "rej-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Rejection Recall");
    await engine.recordDecision({
      decisionId: "D-003",
      title: "Rejected choice",
      status: "rejected",
      decision: "Use C",
    });
    await engine.recordDecision({
      decisionId: "D-004",
      title: "Accepted choice",
      status: "active",
      decision: "Use D",
    });

    const defaultHits = await engine.recall({ query: "choice", limit: 5 });
    expect(defaultHits.hits.map((h) => h.decisionId)).toEqual(["D-004"]);

    const allHits = await engine.recall({
      query: "choice",
      limit: 5,
      status: "all",
    });
    expect(allHits.hits.map((h) => h.decisionId)).toContain("D-003");
  });

  test("filters by type, path, and since date", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-rec-filters-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "filt-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Filter Recall");
    await engine.recordDecision({
      decisionId: "D-010",
      title: "Backend API Auth",
      status: "active",
      decision: "JWT Token Auth",
      paths: ["src/api/auth.ts"],
      date: "2026-05-01",
    });
    await engine.recordDecision({
      decisionId: "D-011",
      title: "Frontend UI Components",
      status: "active",
      decision: "Tailwind UI Components",
      paths: ["src/ui/Button.vue"],
      date: "2026-11-01",
    });

    // Path filter
    const pathHits = await engine.recall({
      query: "auth",
      limit: 5,
      path: "src/api/auth.ts",
    });
    expect(pathHits.hits.map((h) => h.decisionId)).toEqual(["D-010"]);

    // Since filter
    const sinceHits = await engine.recall({
      query: "components auth",
      limit: 5,
      since: "2026-06-01",
    });
    expect(sinceHits.hits.map((h) => h.decisionId)).toEqual(["D-011"]);

    // Type filter
    const typeHits = await engine.recall({
      query: "components",
      limit: 5,
      type: "decision",
    });
    expect(typeHits.hits.length).toBeGreaterThan(0);
    expect(typeHits.hits.every((h) => h.chunk.pointType === "decision")).toBe(true);
  });

  test("enforces token budget limit on recall hits", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-rec-budget-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "budg-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Budget Recall");
    await engine.recordDecision({
      decisionId: "D-020",
      title: "First Large Decision",
      decision: "A".repeat(400),
      status: "active",
    });
    await engine.recordDecision({
      decisionId: "D-021",
      title: "Second Large Decision",
      decision: "B".repeat(400),
      status: "active",
    });

    const res = await engine.recall({
      query: "Decision",
      limit: 5,
      budget: 60, // around 240 chars max
    });

    expect(res.hits.length).toBe(1);
    expect(res.totalTokens).toBeDefined();
    expect(res.totalTokens).toBeLessThanOrEqual(65);
  });

  test("CLI mx recall supports flags and outputs citations", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-rec-cli-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "cli-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("CLI Recall");
    await engine.recordDecision({
      decisionId: "D-030",
      title: "Old database driver",
      status: "superseded",
      decision: "Use sqlite3 native bindings",
      paths: ["src/db/sqlite.ts"],
      date: "2026-01-01",
    });
    await engine.recordDecision({
      decisionId: "D-031",
      title: "New database driver",
      status: "active",
      decision: "Use bun:sqlite built-in",
      paths: ["src/db/sqlite.ts"],
      date: "2026-10-01",
    });

    // 1. Default CLI excludes superseded
    const defaultOut = await runCli(["recall", "database driver"], engine);
    expect(defaultOut).toContain("D-031");
    expect(defaultOut).not.toContain("D-030");
    // Citation check
    expect(defaultOut).toContain("source_path");
    expect(defaultOut).toContain("decision_id");
    expect(defaultOut).toContain("status");

    // 2. --include-superseded flag includes D-030
    const inclOut = await runCli(
      ["recall", "database driver", "--include-superseded"],
      engine
    );
    expect(inclOut).toContain("D-030");

    // 3. --status superseded filters only superseded
    const superOut = await runCli(
      ["recall", "database driver", "--status", "superseded"],
      engine
    );
    expect(superOut).toContain("D-030");
    expect(superOut).not.toContain("D-031");

    // 4. --since filter
    const sinceOut = await runCli(
      ["recall", "database driver", "--include-superseded", "--since", "2026-06-01"],
      engine
    );
    expect(sinceOut).toContain("D-031");
    expect(sinceOut).not.toContain("D-030");

    // 5. JSON output
    const jsonOut = await runCli(
      ["recall", "database driver", "--json"],
      engine
    );
    const parsed = JSON.parse(jsonOut);
    expect(parsed.hits.length).toBe(1);
    expect(parsed.hits[0].decisionId).toBe("D-031");
  });
});
