import { describe, expect, test } from "bun:test";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";
import { buildOmpPiExtensionCode } from "../src/harness/installer";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("Layer 0 Injection & Pre-Compaction Hooks", () => {
  test("bootstrapLayer0 returns fenced STATE and INVARIANTS under 1500 tokens budget", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-l0-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "l0-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore()
    });

    await engine.init("Layer 0 Test Goal");
    const l0 = await engine.bootstrapLayer0({ budgetTokens: 1500 });
    expect(l0.tokenCount).toBeLessThanOrEqual(1500);
    expect(l0.content).toContain("<mex_layer_0>");
    expect(l0.content).toContain("## 1. Goal");
    expect(l0.content).toContain("</mex_layer_0>");
  });

  test("bootstrapLayer0 truncates lowest priority sections with clear marker when exceeding budget", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-l0-trunc-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "l0-trunc",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore()
    });

    await engine.init("Large Project Goal with many details");
    // Add extensive state details
    const state = await engine.getState();
    state.openQuestions = Array.from({ length: 30 }, (_, i) => `Open Question number ${i} about architecture`);
    state.milestones = Array.from({ length: 20 }, (_, i) => ({
      id: `M${i}`,
      title: `Milestone ${i} description with lots of verbose text to exceed budget easily`,
      status: "in_progress" as const,
    }));
    await engine.saveState(state);

    const l0 = await engine.bootstrapLayer0({ budgetTokens: 80 });
    expect(l0.tokenCount).toBeLessThanOrEqual(80);
    expect(l0.content).toContain("<mex_layer_0>");
    expect(l0.content).toContain("<!-- [TRUNCATED to fit budget] -->");
    expect(l0.content).toContain("</mex_layer_0>");
    expect(l0.truncated).toBe(true);
  });

  test("bootstrapLayer0 progressively drops openQuestions while preserving Goal and INVARIANTS under intermediate budget", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-l0-inter-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "l0-inter",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Preserve Essential Architecture Goal");

    await engine.invariantsManager.saveInvariants([
      {
        id: "INV-001",
        rule: "All transactions must be idempotent",
        category: "architecture",
        addedDate: new Date().toISOString(),
      },
    ]);

    const state = await engine.getState();
    state.openQuestions = [
      "Open question: How should we scale multi-region replication in 2027?",
      "Open question: What caching layer should we evaluate for high throughput?",
    ];
    state.nextAction = "Deploy initial migration script to staging environment.";
    await engine.saveState(state);

    const unconstrained = await engine.bootstrapLayer0({ budgetTokens: 1500 });
    expect(unconstrained.content).toContain("How should we scale multi-region");
    expect(unconstrained.content).toContain("All transactions must be idempotent");
    expect(unconstrained.content).toContain("Preserve Essential Architecture Goal");

    const budget = unconstrained.tokenCount - 25;
    const constrained = await engine.bootstrapLayer0({ budgetTokens: budget });
    expect(constrained.tokenCount).toBeLessThanOrEqual(budget);
    expect(constrained.truncated).toBe(true);
    expect(constrained.content).toContain("Preserve Essential Architecture Goal");
    expect(constrained.content).toContain("All transactions must be idempotent");
    expect(constrained.content).toContain("Deploy initial migration script");
    expect(constrained.content).not.toContain("How should we scale multi-region");
  });

  test("buildOmpPiExtensionCode includes Layer 0 systemPrompt injection and pre-compaction hooks", () => {
    const code = buildOmpPiExtensionCode("/opt/mex");
    expect(code).toContain("<mex_layer_0>");
    expect(code).toContain('pi.on("before_agent_start"');
    expect(code).toContain('pi.on("session_start"');
    expect(code).toContain('pi.on("pre_compact"');
    expect(code).toContain('pi.on("pre-compact"');
    expect(code).toContain('pi.on("pre_summary"');
    expect(code).toContain('pi.on("pre-summary"');
    expect(code).toContain('pi.on("session_compact"');
    expect(code).toContain('"compact", "--from-events"');
  });

  test("extension hook injects Layer 0 into systemPrompt and prevents duplicate injection", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-ext-test-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "ext-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });
    await engine.init("Extension Injection Test Goal");

    const code = buildOmpPiExtensionCode(process.cwd());
    const extPath = path.join(tmp, "extension.ts");
    fs.writeFileSync(extPath, code, "utf8");
    // Dynamic import required: module is runtime-generated in temporary directory
    const ext = await import(extPath);
    const mexHarnessExtension = ext.default as (pi: unknown) => void;
    const handlers: Record<string, Function[]> = {};
    const mockPi = {
      on: (event: string, handler: Function) => {
        handlers[event] = handlers[event] || [];
        handlers[event].push(handler);
      },
      registerCommand: () => {},
    };

    mexHarnessExtension(mockPi);

    // Verify before_agent_start injects layer 0
    expect(handlers["before_agent_start"]).toBeDefined();
    const beforeAgentStart = handlers["before_agent_start"][0];

    const ctx = { cwd: tmp, ui: { setStatus: () => {} } };
    const initialEvent = { systemPrompt: ["You are a helpful coding assistant."] };

    const res1 = beforeAgentStart(initialEvent, ctx);
    expect(res1).toBeDefined();
    expect(res1.systemPrompt.length).toBe(2);
    expect(res1.systemPrompt[1]).toContain("<mex_layer_0>");
    expect(res1.systemPrompt[1]).toContain("Extension Injection Test Goal");

    // Second call with existing layer 0 in systemPrompt must NOT duplicate
    const res2 = beforeAgentStart({ systemPrompt: res1.systemPrompt }, ctx);
    expect(res2).toBeUndefined();

    // Verify session_start hook also injects layer 0 and syncs status
    let statusSet = "";
    const statusCtx = {
      cwd: tmp,
      ui: { setStatus: (_name: string, val: string) => { statusSet = val; } },
    };
    expect(handlers["session_start"]).toBeDefined();
    const sessionStart = handlers["session_start"][0];
    const startRes = sessionStart({ systemPrompt: ["Initial"] }, statusCtx);
    expect(startRes).toBeDefined();
    expect(startRes.systemPrompt.length).toBe(2);
    expect(startRes.systemPrompt[1]).toContain("<mex_layer_0>");
    expect(statusSet).toContain("● 🧠 mex:");

    // Verify pre-compaction hooks are all registered
    expect(handlers["session_compact"]).toBeDefined();
    expect(handlers["pre_compact"]).toBeDefined();
    expect(handlers["pre-compact"]).toBeDefined();
    expect(handlers["pre_summary"]).toBeDefined();
    expect(handlers["pre-summary"]).toBeDefined();
  });
});
