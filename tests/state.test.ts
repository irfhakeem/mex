import { describe, expect, test } from "bun:test";
import { parseStateMarkdown, serializeStateMarkdown, StateManager } from "../src/vault/state";
import type { MexConfig, ProjectState } from "../src/types";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("STATE.md & StateManager", () => {
  test("serializes and parses STATE.md with required sections under 60 lines", () => {
    const state: ProjectState = {
      schema: 1,
      projectId: "tiny-route",
      updated: "2026-10-28T05:49:43Z",
      updatedBy: "2026-10-28-s06",
      gitHead: "abc1234",
      goal: "Ship production memory engine",
      nonGoals: ["Replace git history", "Multi-tenant cloud"],
      milestones: [
        { id: "M1", title: "Memory Correctness", status: "doing" as const, evidence: "bun test" },
        { id: "M2", title: "Automatic Injection", status: "todo" as const }
      ],
      inFlight: ["Implementing STATE.md"],
      blockers: ["None"],
      nextAction: "bun test tests/state.test.ts && git commit",
      openQuestions: ["Embedded vector store choice"]
    };

    const raw = serializeStateMarkdown(state);
    const lines = raw.split("\n");
    expect(lines.length).toBeLessThanOrEqual(60);
    expect(raw).toContain("## 1. Goal");
    expect(raw).toContain("## 5. Next Action");

    const parsed = parseStateMarkdown(raw);
    expect(parsed.projectId).toBe(state.projectId);
    expect(parsed.nextAction).toBe(state.nextAction);
    expect(parsed.milestones.length).toBe(2);
    expect(parsed.milestones[0].id).toBe("M1");
    expect(parsed.milestones[0].status).toBe("doing");
    expect(parsed.milestones[0].evidence).toBe("bun test");
    expect(parsed.milestones[1].id).toBe("M2");
    expect(parsed.milestones[1].status).toBe("todo");
    expect(parsed.goal).toBe(state.goal);
    expect(parsed.nonGoals).toEqual(state.nonGoals);
    expect(parsed.inFlight).toEqual(state.inFlight);
    expect(parsed.blockers).toEqual(state.blockers);
    expect(parsed.openQuestions).toEqual(state.openQuestions);
  });

  test("lintState enforces <= 60 lines and mandatory Next Action", () => {
    const sm = new StateManager(fs.mkdtempSync(path.join(os.tmpdir(), "mex-state-")), "test-proj");
    const badState = `# State\nNo next action here\n`.repeat(35);
    const lint = sm.lintState(badState);
    expect(lint.valid).toBe(false);
    expect(lint.errors).toContain("STATE.md exceeds 60 lines cap");
    expect(lint.errors).toContain("Missing required Next Action section");
  });

  test("getState and saveState round-trip file to disk", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-sm-io-"));
    const sm = new StateManager(tmp, "io-proj");

    const state: ProjectState = {
      schema: 1,
      projectId: "io-proj",
      updated: "2026-11-08T00:00:00Z",
      updatedBy: "test",
      goal: "Test disk persistence",
      nonGoals: [],
      milestones: [
        { id: "M1", title: "Persist state", status: "done", evidence: "tests/state.test.ts" }
      ],
      inFlight: [],
      blockers: [],
      nextAction: "Verify file on disk",
      openQuestions: []
    };

    await sm.saveState(state);
    expect(fs.existsSync(sm.statePath)).toBe(true);

    const loaded = await sm.getState();
    expect(loaded.projectId).toBe("io-proj");
    expect(loaded.goal).toBe("Test disk persistence");
    expect(loaded.nextAction).toBe("Verify file on disk");
    expect(loaded.milestones.length).toBe(1);
    expect(loaded.milestones[0].status).toBe("done");

    const diskLint = sm.lintState();
    expect(diskLint.valid).toBe(true);
    expect(diskLint.errors.length).toBe(0);
    expect(diskLint.lineCount).toBeLessThanOrEqual(60);
  });

  test("supports MexConfig constructor", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cfg-sm-"));
    const config: MexConfig = {
      projectId: "cfg-proj",
      cwd: tmp,
      embeddingProvider: "ollama",
      embeddingMode: "local",
      embeddingApiKey: "",
      embeddingModel: "nomic-embed-text",
      embeddingDimensions: 768,
      ollamaBaseUrl: "http://localhost:11434",
      qdrantUrl: "http://localhost:6333",
      qdrantCollection: "mex_cfg_proj"
    };

    const sm = new StateManager(config);
    expect(sm.projectId).toBe("cfg-proj");
    expect(sm.vaultDir).toBe(path.join(tmp, ".vault"));
    expect(sm.statePath).toBe(path.join(tmp, ".vault", "STATE.md"));
  });
});
