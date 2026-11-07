import { describe, expect, test } from "bun:test";
import { handleMcpToolCall, handleMcpRequest } from "../src/mcp";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("MCP Mid-Session Write Tools", () => {
  test("records decision and sets next action via MCP tool calls", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-mcp-"));
    const res = await handleMcpToolCall("record_decision", {
      decisionId: "D-020",
      title: "Use Bun HTTP native server",
      decision: "Use Bun.serve instead of Express",
      rationale: "3x lower memory footprint",
      paths: ["src/server.ts"],
      tags: ["perf", "http"]
    }, tmp);

    expect(res.success).toBe(true);
    expect(res.decisionId).toBe("D-020");

    const eventsDir = path.join(tmp, ".vault", "events");
    expect(fs.existsSync(eventsDir)).toBe(true);
    const files = fs.readdirSync(eventsDir).filter(f => f.endsWith(".jsonl"));
    expect(files.length).toBeGreaterThan(0);
    const content = fs.readFileSync(path.join(eventsDir, files[0]), "utf8");
    expect(content).toContain("D-020");
    expect(content).toContain("Use Bun HTTP native server");
  });

  test("dispatches all 6 write tools via handleMcpToolCall", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-mcp-tools-"));

    // 1. record_decision
    const dRes = await handleMcpToolCall("record_decision", {
      decisionId: "D-100",
      title: "Decide on DB",
      decision: "SQLite",
      rationale: "Zero ops",
      paths: ["src/db.ts"]
    }, tmp);
    expect(dRes.success).toBe(true);

    // 2. update_task
    const tRes = await handleMcpToolCall("update_task", {
      taskId: "task-1",
      status: "doing",
      evidence: "branch created"
    }, tmp);
    expect(tRes.success).toBe(true);
    expect(tRes.taskId).toBe("task-1");

    // 3. add_gotcha
    const gRes = await handleMcpToolCall("add_gotcha", {
      title: "Watch file descriptors",
      issue: "EMFILE under heavy load",
      solution: "Use pooling",
      paths: ["src/io.ts"]
    }, tmp);
    expect(gRes.success).toBe(true);

    // 4. set_next_action
    const naRes = await handleMcpToolCall("set_next_action", {
      nextAction: "Run integration tests"
    }, tmp);
    expect(naRes.success).toBe(true);
    expect(naRes.nextAction).toBe("Run integration tests");

    // 5. attach_evidence
    const evRes = await handleMcpToolCall("attach_evidence", {
      targetId: "task-1",
      commitSha: "abc1234",
      testCommand: "bun test tests/mcp-write-tools.test.ts"
    }, tmp);
    expect(evRes.success).toBe(true);
    expect(evRes.targetId).toBe("task-1");

    // 6. propose_invariant
    const invRes = await handleMcpToolCall("propose_invariant", {
      rule: "No sync file I/O on hot path",
      category: "architecture",
      checkCmd: "grep -rn 'readFileSync' src/hot"
    }, tmp);
    expect(invRes.success).toBe(true);
    expect(invRes.rule).toBe("No sync file I/O on hot path");
  });

  test("validates required inputs and returns actionable errors", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-mcp-err-"));

    await expect(handleMcpToolCall("record_decision", {}, tmp)).rejects.toThrow("Missing required argument: decisionId");
    await expect(handleMcpToolCall("update_task", {}, tmp)).rejects.toThrow("Missing required argument: taskId");
    await expect(handleMcpToolCall("add_gotcha", {}, tmp)).rejects.toThrow("Missing required argument: title");
    await expect(handleMcpToolCall("set_next_action", {}, tmp)).rejects.toThrow("Missing required argument: nextAction");
    await expect(handleMcpToolCall("attach_evidence", {}, tmp)).rejects.toThrow("Missing required argument: targetId");
    await expect(handleMcpToolCall("propose_invariant", {}, tmp)).rejects.toThrow("Missing required argument: rule");
  });

  test("exposes tools in tools/list and executes via handleMcpRequest", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-mcp-rpc-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "rpc-test",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    const listResp = await handleMcpRequest(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      engine
    );
    const toolNames = listResp.result.tools.map((t: { name: string }) => t.name);
    expect(toolNames).toContain("record_decision");
    expect(toolNames).toContain("update_task");
    expect(toolNames).toContain("add_gotcha");
    expect(toolNames).toContain("set_next_action");
    expect(toolNames).toContain("attach_evidence");
    expect(toolNames).toContain("propose_invariant");

    const callResp = await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "record_decision",
          arguments: {
            decisionId: "D-030",
            title: "RPC decision",
            decision: "Use JSON-RPC",
            rationale: "Standard protocol",
          },
        },
      },
      engine
    );
    expect(callResp.result?.content?.[0]?.text).toContain("D-030");
  });

  test("idempotent by eventId across tool calls", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-mcp-idemp-"));
    const fixedEventId = "evt-idempotent-123";

    const res1 = await handleMcpToolCall("set_next_action", {
      nextAction: "First action",
      eventId: fixedEventId,
    }, tmp);
    expect(res1.success).toBe(true);

    const res2 = await handleMcpToolCall("set_next_action", {
      nextAction: "Second action ignored if idempotent",
      eventId: fixedEventId,
    }, tmp);
    expect(res2.success).toBe(true);

    const eventsDir = path.join(tmp, ".vault", "events");
    const files = fs.readdirSync(eventsDir).filter(f => f.endsWith(".jsonl"));
    const lines = fs.readFileSync(path.join(eventsDir, files[0]), "utf8").trim().split("\n");
    expect(lines.length).toBe(1);
  });
});
