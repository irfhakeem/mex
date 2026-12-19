import { describe, expect, test } from "bun:test";
import * as child_process from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  verifyAllMilestones,
  verifyCommitEvidence,
  verifyMilestoneEvidence,
  verifyTestEvidence,
} from "../src/vault/evidence";
import { StateManager } from "../src/vault/state";
import { runCli } from "../src/cli";
import type { ProjectState, StateMilestone } from "../src/types";

describe("Evidence-Based Progress", () => {
  const headSha = child_process
    .spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" })
    .stdout.trim();

  test("rejects milestone done without verifiable evidence", async () => {
    const resNoEvidence = await verifyMilestoneEvidence(
      {
        id: "M1",
        title: "Add Auth",
        status: "done",
      },
      process.cwd()
    );
    expect(resNoEvidence.valid).toBe(false);
    expect(resNoEvidence.reason).toContain("Missing evidence");

    if (process.env.MEX_EVIDENCE_CHILD === "1") {
      return;
    }
    const resTestEvidence = await verifyMilestoneEvidence(
      {
        id: "M2",
        title: "Pass Tests",
        status: "done",
        evidence: "bun test tests/evidence.test.ts",
      },
      process.cwd()
    );
    expect(resTestEvidence.valid).toBe(true);
    expect(resTestEvidence.type).toBe("test");
  });

  test("verifyCommitEvidence validates reachable commits and flags unreachable ones", () => {
    expect(headSha.length).toBeGreaterThan(0);
    expect(verifyCommitEvidence(headSha)).toBe(true);
    expect(verifyCommitEvidence(headSha.slice(0, 7))).toBe(true);
    expect(verifyCommitEvidence(`commit:${headSha}`)).toBe(true);

    const unreachable = "0000000000000000000000000000000000000000";
    expect(verifyCommitEvidence(unreachable)).toBe(false);
    expect(verifyCommitEvidence("not-a-valid-sha")).toBe(false);
    expect(verifyCommitEvidence("")).toBe(false);
  });

  test("verifyTestEvidence executes test commands and captures exit code", async () => {
    const passRes = await verifyTestEvidence("echo 'evidence verified'");
    expect(passRes.success).toBe(true);
    expect(passRes.exitCode).toBe(0);
    expect(passRes.output).toContain("evidence verified");

    const failRes = await verifyTestEvidence("sh -c 'exit 42'");
    expect(failRes.success).toBe(false);
    expect(failRes.exitCode).toBe(42);

    const emptyRes = await verifyTestEvidence("");
    expect(emptyRes.success).toBe(false);
  });

  test("verifyMilestoneEvidence handles commit and non-done statuses", async () => {
    // Non-done does not require evidence
    const todoRes = await verifyMilestoneEvidence({
      id: "M-TODO",
      title: "Planned item",
      status: "todo",
    });
    expect(todoRes.valid).toBe(true);

    // Done with valid commit
    const commitDoneRes = await verifyMilestoneEvidence({
      id: "M-COMMIT",
      title: "Shipped commit",
      status: "done",
      evidence: headSha,
    });
    expect(commitDoneRes.valid).toBe(true);
    expect(commitDoneRes.type).toBe("commit");

    // Done with unreachable commit
    const unreachableRes = await verifyMilestoneEvidence({
      id: "M-UNREACHABLE",
      title: "Vanished commit",
      status: "done",
      evidence: "commit:1111111111111111111111111111111111111111",
    });
    expect(unreachableRes.valid).toBe(false);
    expect(unreachableRes.type).toBe("commit");
    expect(unreachableRes.reason).toContain("not reachable");

    // Done with failing test command
    const failCmdRes = await verifyMilestoneEvidence({
      id: "M-FAIL",
      title: "Broken tests",
      status: "done",
      evidence: "test: sh -c 'exit 5'",
    });
    expect(failCmdRes.valid).toBe(false);
    expect(failCmdRes.type).toBe("test");
    expect(failCmdRes.reason).toContain("failed with exit code 5");
  });

  test("verifyAllMilestones checks all milestones in a project state", async () => {
    const state: ProjectState = {
      schema: 2,
      projectId: "verify-all",
      updated: new Date().toISOString(),
      updatedBy: "test",
      goal: "Test all",
      nonGoals: [],
      milestones: [
        { id: "M1", title: "Valid commit", status: "done", evidence: headSha },
        { id: "M2", title: "In progress", status: "doing" },
        { id: "M3", title: "Unreachable", status: "done", evidence: "0000000000000000000000000000000000000000" },
      ],
      inFlight: [],
      blockers: [],
      nextAction: "Check verification",
      openQuestions: [],
    };

    const res = await verifyAllMilestones(state);
    expect(res.allValid).toBe(false);
    expect(res.results.length).toBe(3);
    expect(res.results[0].valid).toBe(true);
    expect(res.results[1].valid).toBe(true);
    expect(res.results[2].valid).toBe(false);
  });

  test("StateManager.saveState rejects done milestones without evidence", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-sm-ev-"));
    const sm = new StateManager(tmp, "ev-proj");

    const badState: ProjectState = {
      schema: 2,
      projectId: "ev-proj",
      updated: new Date().toISOString(),
      updatedBy: "test",
      goal: "Enforce evidence",
      nonGoals: [],
      milestones: [
        { id: "M1", title: "Fake Done", status: "done" },
      ],
      inFlight: [],
      blockers: [],
      nextAction: "Fix milestone evidence",
      openQuestions: [],
    };

    await expect(sm.saveState(badState)).rejects.toThrow(
      /Cannot mark milestone "M1".*done without evidence/
    );

    // With evidence it saves fine
    badState.milestones[0].evidence = "bun -v";
    await sm.saveState(badState);
    expect(fs.existsSync(sm.statePath)).toBe(true);
  });

  test("mx state verify CLI subcommand validates milestones and supports --json", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cli-verify-"));
    const sm = new StateManager(tmp, "cli-verify-proj");
    child_process.execSync(
      'git init && git config user.email "test@mex.local" && git config user.name "Tester" && git commit --allow-empty -m "init"',
      { cwd: tmp, stdio: "ignore" }
    );
    const tmpHead = child_process
      .spawnSync("git", ["rev-parse", "HEAD"], { cwd: tmp, encoding: "utf8" })
      .stdout.trim();

    const state: ProjectState = {
      schema: 2,
      projectId: "cli-verify-proj",
      updated: new Date().toISOString(),
      updatedBy: "test",
      goal: "CLI test",
      nonGoals: [],
      milestones: [
        { id: "M1", title: "Passing milestone", status: "done", evidence: tmpHead },
        { id: "M2", title: "Todo milestone", status: "todo" },
      ],
      inFlight: [],
      blockers: [],
      nextAction: "Run verify",
      openQuestions: [],
    };

    await sm.saveState(state);

    // Run mx state verify
    const origCwd = process.cwd();
    try {
      process.chdir(tmp);

      const humanOutput = await runCli(["state", "verify"]);
      expect(humanOutput).toContain("All milestones verified");
      expect(humanOutput).toContain("M1");
      const jsonOutput = await runCli(["state", "verify", "--json"]);
      const parsed = JSON.parse(jsonOutput);
      expect(parsed.allValid).toBe(true);
      expect(parsed.results.length).toBe(2);

      // Now introduce an invalid milestone with unreachable commit
      state.milestones.push({
        id: "M3",
        title: "Dead commit milestone",
        status: "done",
        evidence: "commit:0000000000000000000000000000000000000000",
      });
      await sm.saveState(state);

      const failHumanOutput = await runCli(["state", "verify"]);
      expect(failHumanOutput).toContain("State verification failed");
      expect(failHumanOutput).toContain("M3");

      const failJsonOutput = await runCli(["state", "verify", "--json"]);
      const failParsed = JSON.parse(failJsonOutput);
      expect(failParsed.allValid).toBe(false);
      expect(failParsed.results.some((r: { milestone: { id: string }; valid: boolean }) => r.milestone.id === "M3" && !r.valid)).toBe(true);
    } finally {
      process.chdir(origCwd);
    }
  });
});
