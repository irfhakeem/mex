import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runDoctorChecks, runLinter } from "../src/cli/doctor";
import { DecisionManager } from "../src/vault/decisions";
import { StateManager } from "../src/vault/state";
import { InvariantsManager } from "../src/vault/invariants";
import { runCli } from "../src/cli";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";

describe("mx doctor & mx lint", () => {
  test("flags missing paths and failed invariant checks in doctor", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-doc-"));
    const vault = path.join(tmp, ".vault");
    fs.mkdirSync(vault, { recursive: true });

    const dm = new DecisionManager(tmp);
    await dm.addDecision({
      decisionId: "D-001",
      title: "Use non-existent file",
      status: "active",
      paths: ["src/missing-file.ts"],
      decision: "Do something",
      rationale: "Why",
    });

    const im = new InvariantsManager(tmp);
    await im.saveInvariants([
      {
        id: "INV-FAIL",
        rule: "Must exit 0",
        category: "convention",
        checkCmd: "exit 1",
        addedDate: "2026-11-08",
      },
    ]);

    const report = await runDoctorChecks(tmp);
    expect(report.checksRan).toBeGreaterThanOrEqual(2);
    expect(report.passed).toBe(false);
    expect(report.failures.some((f) => f.message.includes("missing-file.ts"))).toBe(true);
    expect(report.failures.some((f) => f.message.includes("INV-FAIL"))).toBe(true);
  });

  test("lint checks STATE.md line cap and required sections", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-lint-"));
    const vault = path.join(tmp, ".vault");
    fs.mkdirSync(vault, { recursive: true });

    // Invalid state > 60 lines
    fs.writeFileSync(path.join(vault, "STATE.md"), "# State\n" + "line\n".repeat(70));

    const lint = await runLinter(tmp);
    expect(lint.valid).toBe(false);
    expect(lint.errors.some((e) => e.includes("60 lines cap"))).toBe(true);
  });

  test("passes doctor and lint on clean vault", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-clean-"));
    const vault = path.join(tmp, ".vault");
    fs.mkdirSync(vault, { recursive: true });

    const sm = new StateManager(tmp, "clean-proj");
    await sm.saveState({
      schema: 2,
      projectId: "clean-proj",
      updated: new Date().toISOString(),
      updatedBy: "session",
      goal: "Clean project goal",
      nonGoals: [],
      milestones: [],
      inFlight: [],
      blockers: [],
      nextAction: "Keep testing",
      openQuestions: [],
    });

    fs.writeFileSync(path.join(vault, "00-INDEX.md"), [
      "---",
      "project: 'clean-proj'",
      "---",
      "# Hub",
      "- **Core Goal**: Clean",
    ].join("\n"));

    const lint = await runLinter(tmp);
    expect(lint.valid).toBe(true);

    const doc = await runDoctorChecks(tmp);
    expect(doc.passed).toBe(true);
  });
  test("CLI commands mx doctor and mx lint execute cleanly with --json", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cli-doc-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "cli-doc-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });
    await engine.init("Doctor CLI Goal");

    const docOut = await runCli(["doctor", "--json"], engine);
    const parsedDoc = JSON.parse(docOut);
    expect(parsedDoc.checksRan).toBeGreaterThan(0);

    const lintOut = await runCli(["lint", "--json"], engine);
    const parsedLint = JSON.parse(lintOut);
    expect(parsedLint.valid).toBe(true);
  });
});
