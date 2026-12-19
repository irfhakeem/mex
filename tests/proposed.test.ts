import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runCli } from "../src/cli";
import { MexEngine } from "../src/core/engine";
import { DecisionManager } from "../src/vault/decisions";
import { ProposedManager } from "../src/vault/proposed";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";

describe("Proposed Decisions Inbox", () => {
  test("writes auto-extracted decisions to proposed/ and accepts into active decisions", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-prop-"));
    const pm = new ProposedManager(tmp);

    const proposedPath = await pm.propose({
      decisionId: "D-099",
      title: "Use Redis for caching",
      confidence: 0.8,
      decision: "Cache sessions in Redis",
      rationale: "Reduces Postgres query load",
      origin: "extracted",
    });

    expect(fs.existsSync(proposedPath)).toBe(true);

    const list = await pm.listProposed();
    expect(list.length).toBe(1);
    expect(list[0].draft.decisionId).toBe("D-099");
    expect(list[0].confidence).toBe(0.8);

    const accepted = await pm.accept("D-099");
    expect(accepted.status).toBe("active");
    expect(fs.existsSync(proposedPath)).toBe(false);

    const dm = new DecisionManager(tmp);
    const stored = await dm.getDecision("D-099");
    expect(stored).not.toBeNull();
    expect(stored?.title).toBe("Use Redis for caching");
    expect(stored?.status).toBe("active");

    const remaining = await pm.listProposed();
    expect(remaining.length).toBe(0);
  });

  test("rejects proposed decision removing it from proposed inbox", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-prop-reject-"));
    const pm = new ProposedManager(tmp);

    await pm.propose({
      decisionId: "D-088",
      title: "Temporary hack",
      confidence: 0.3,
    });

    const list = await pm.listProposed();
    expect(list.length).toBe(1);

    await pm.reject("D-088");
    const after = await pm.listProposed();
    expect(after.length).toBe(0);
  });
  test("CLI mx review lists, accepts, and rejects proposed decisions", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-prop-cli-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "prop-cli-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });
    await engine.init("Prop CLI Goal");

    const pm = new ProposedManager(tmp);
    await pm.propose({ decisionId: "D-101", title: "Adopt Vitest", confidence: 0.9 });

    const listOut = await runCli(["review", "--json"], engine);
    const parsedList = JSON.parse(listOut);
    expect(parsedList.count).toBe(1);

    const acceptOut = await runCli(["review", "--accept", "D-101", "--json"], engine);
    const parsedAccept = JSON.parse(acceptOut);
    expect(parsedAccept.success).toBe(true);
    expect(parsedAccept.action).toBe("accepted");

    const listAfter = await runCli(["review", "--json"], engine);
    expect(JSON.parse(listAfter).count).toBe(0);
  });
});
