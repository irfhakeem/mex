import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { MexEngine } from "../src/core/engine";
import { handleMcpRequest } from "../src/mcp";
import { runCli } from "../src/cli";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";

describe("MCP Server & CLI", () => {
  test("lists mex tools and executes mex_init + mex_bootstrap via MCP JSON-RPC", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-mcp-"));
    const engine = new MexEngine({
      cwd: tmpDir,
      projectId: "mcp-test",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    const listResp = await handleMcpRequest(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      engine
    );
    expect(
      listResp.result.tools.map((t: { name: string }) => t.name)
    ).toContain("mex_compact");

    await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "mex_init", arguments: { goal: "Test MCP Goal" } },
      },
      engine
    );

    const bootResp = await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "mex_bootstrap", arguments: {} },
      },
      engine
    );
    expect(bootResp.result.content[0].text).toContain("Test MCP Goal");

    const cliOut = await runCli(["bootstrap"], engine);
    expect(cliOut).toContain("Test MCP Goal");
  });
});
