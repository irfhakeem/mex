import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { collectProjectStats, formatStatsOutput } from "../src/cli/stats";
import { DecisionManager } from "../src/vault/decisions";
import { VaultManager } from "../src/vault/manager";
import { runCli } from "../src/cli";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";

describe("mx stats", () => {
  test("reports project statistics, decisions, and tokens in JSON format", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-stats-"));
    const vm = new VaultManager(tmp, "stats-proj");
    await vm.initVault("Stats Project Goal");

    const dm = new DecisionManager(tmp);
    await dm.addDecision({
      decisionId: "D-001",
      title: "Decision One",
      status: "active",
      decision: "Do X",
      rationale: "Why X",
    });
    await dm.addDecision({
      decisionId: "D-002",
      title: "Decision Two",
      status: "superseded",
      decision: "Do Y",
      rationale: "Why Y",
    });

    const stats = await collectProjectStats(tmp);
    expect(stats.projectId).toBe("stats-proj");
    expect(stats.totalDecisions).toBe(2);
    expect(stats.activeDecisions).toBe(1);
    expect(stats.supersededDecisions).toBe(1);
    expect(stats.layer0TokensEstimate).toBeGreaterThan(0);

    const formatted = formatStatsOutput(stats);
    expect(formatted).toContain("MEX Project Observability & Statistics");
    expect(formatted).toContain("Active Decisions:   1");
  });

  test("CLI mx stats outputs json and formatted cards", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-stats-cli-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "stats-cli-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });
    await engine.init("Stats CLI Goal");

    const jsonOut = await runCli(["stats", "--json"], engine);
    const parsed = JSON.parse(jsonOut);
    expect(parsed.projectId).toBe("stats-cli-proj");
    expect(parsed.totalDecisions).toBe(0);

    const cardOut = await runCli(["stats"], engine);
    expect(cardOut).toContain("MEX Project Observability & Statistics");
  });
});
