import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionRollupManager } from "../src/vault/rollup";
import { VaultManager } from "../src/vault/manager";
import { DecisionManager } from "../src/vault/decisions";
import { runCli } from "../src/cli";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";

describe("Hierarchical Rollup", () => {
  test("merges 15 session nodes into milestone summary keeping 00-INDEX under 50 lines", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-roll-"));
    const vm = new VaultManager(tmp, "roll-proj");
    await vm.initVault("Rollup Project Goal");

    // Add 1 decision to ensure decisions remain untouched
    const dm = new DecisionManager(tmp);
    await dm.addDecision({
      decisionId: "D-001",
      title: "Core Decision",
      decision: "Keep decisions intact",
      rationale: "Decisions are permanent ADRs",
    });

    // Create 15 mock session nodes
    for (let i = 1; i <= 15; i++) {
      const seq = String(i).padStart(2, "0");
      await vm.writeCompactedSession({
        title: `Sprint Task ${seq}`,
        slug: `task-${seq}`,
        summary: `Completed work on sprint task ${seq}.`,
        decisions: [],
        open_tasks: [],
        tags: ["sprint"],
        files_touched: [`src/task-${seq}.ts`],
      });
    }

    const rm = new SessionRollupManager(tmp);
    const res = await rm.rollup({ keepRecent: 5 });

    expect(res.archivedSessions.length).toBe(10);
    expect(fs.existsSync(res.milestonePath)).toBe(true);

    // Verify .vault/decisions/ is untouched
    const dec = await dm.getDecision("D-001");
    expect(dec).not.toBeNull();
    expect(dec?.title).toBe("Core Decision");

    // Verify 00-INDEX.md is under 50 lines
    const indexRaw = fs.readFileSync(path.join(tmp, ".vault/00-INDEX.md"), "utf8");
    const lines = indexRaw.split("\n");
    expect(lines.length).toBeLessThanOrEqual(50);
  });
  test("CLI mx rollup executes cleanly with --keep and --json", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-roll-cli-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "roll-cli-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });
    await engine.init("Rollup CLI Goal");

    for (let i = 1; i <= 6; i++) {
      await engine.vault.writeCompactedSession({
        title: `Session ${i}`,
        slug: `s${i}`,
        summary: `Summary ${i}`,
        decisions: [],
        open_tasks: [],
        tags: [],
        files_touched: [],
      });
    }

    const out = await runCli(["rollup", "--keep", "3", "--json"], engine);
    const parsed = JSON.parse(out);
    expect(parsed.archivedSessions.length).toBe(3);
    expect(parsed.keptSessions.length).toBe(3);
  });
});
