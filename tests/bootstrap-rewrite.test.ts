import { describe, expect, test } from "bun:test";
import { VaultManager } from "../src/vault/manager";
import { MexEngine } from "../src/core/engine";
import { runCli } from "../src/cli";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("Bootstrap Rewrite", () => {
  test("assembles Layer 0 and pointers instead of dumping latest raw session", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-boot-"));
    const vm = new VaultManager(tmp, "boot-proj");
    await vm.initVault("Test Bootstrap");

    const boot = await vm.bootstrap({ budgetTokens: 1000 });
    expect(boot.content).toContain("# STATE");
    expect(boot.content).toContain("How to recall more context:");
    expect(boot.content).not.toContain("## Decisions"); // Raw session decisions not dumped in Layer 0
  });

  test("populates tokenCount and pointers list on BootstrapResult", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-boot-props-"));
    const vm = new VaultManager(tmp, "boot-props");
    await vm.initVault("Properties Test Goal");

    const boot = await vm.bootstrap({ budgetTokens: 1500 });
    expect(typeof boot.tokenCount).toBe("number");
    expect(boot.tokenCount).toBeGreaterThan(0);
    expect(boot.tokenCount).toBeLessThanOrEqual(1500);
    expect(Array.isArray(boot.pointers)).toBe(true);
    expect(boot.pointers.length).toBeGreaterThan(0);
    expect(boot.pointers.some((p) => p.includes("mx recall"))).toBe(true);

    // Backward compatibility fields
    expect(boot.projectId).toBe("boot-props");
    expect(boot.indexMarkdown).toBeDefined();
    expect(boot.decisionsMarkdown).toBeDefined();
  });

  test("respects token budget when budget is constrained", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-boot-budget-"));
    const vm = new VaultManager(tmp, "boot-budget");
    await vm.initVault("Constrained Budget Test Goal");

    const state = await vm.getState();
    state.openQuestions = [
      "Question 1: Should we use SQLite or Qdrant for embedded vector search?",
      "Question 2: How do we handle cluster failover in production?",
    ];
    state.milestones = [
      { id: "M1", title: "Milestone 1 details and background", status: "todo" },
      { id: "M2", title: "Milestone 2 details and background", status: "todo" },
    ];
    await vm.saveState(state);

    const normal = await vm.bootstrap({ budgetTokens: 1500 });
    const tight = await vm.bootstrap({ budgetTokens: 80 });

    expect(tight.tokenCount).toBeLessThanOrEqual(80);
    expect(tight.tokenCount).toBeLessThan(normal.tokenCount);
    expect(tight.truncated).toBe(true);
    expect(tight.content).toContain("# STATE");
    expect(tight.content).toContain("How to recall more context:");
  });

  test("mx bootstrap CLI supports --budget and structured --json output", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-boot-cli-"));
    const engine = new MexEngine({ cwd: tmp, projectId: "cli-proj" });
    await engine.init("CLI Bootstrap Goal");

    // Default text output contains Layer 0 and pointers, not session dump
    const textOut = await runCli(["bootstrap"], engine);
    expect(textOut).toContain("# STATE");
    expect(textOut).toContain("How to recall more context:");
    expect(textOut).toContain("CLI Bootstrap Goal");
    expect(textOut).not.toContain("## Decisions");

    // CLI with --budget flag
    const budgetedOut = await runCli(["bootstrap", "--budget", "100"], engine);
    expect(budgetedOut).toContain("# STATE");

    // CLI with --json output
    const jsonOut = await runCli(["bootstrap", "--json"], engine);
    const parsed = JSON.parse(jsonOut);
    expect(parsed.projectId).toBeDefined();
    expect(typeof parsed.content).toBe("string");
    expect(typeof parsed.tokenCount).toBe("number");
    expect(Array.isArray(parsed.pointers)).toBe(true);
    expect(parsed.pointers.some((p: string) => p.includes("mx recall"))).toBe(true);
    expect(parsed.indexMarkdown).toBeDefined();
  });
});
