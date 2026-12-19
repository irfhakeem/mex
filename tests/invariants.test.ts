import { describe, expect, test } from "bun:test";
import {
  InvariantsManager,
  parseInvariantsMarkdown,
  serializeInvariantsMarkdown,
  type InvariantRule,
} from "../src/vault/invariants";
import { VaultManager } from "../src/vault/manager";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("INVARIANTS.md & InvariantsManager", () => {
  test("loads invariants and executes check commands", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-inv-"));
    const im = new InvariantsManager(tmp);

    await im.saveInvariants([
      {
        id: "INV-01",
        rule: "No raw console.error calls in core",
        category: "convention",
        checkCmd: "exit 0",
        addedDate: "2026-10-28",
      },
      {
        id: "INV-02",
        rule: "Must pass build check",
        category: "architecture",
        checkCmd: "exit 1",
        addedDate: "2026-10-28",
      },
    ]);

    const results = await im.verifyInvariants(tmp);
    expect(results.length).toBe(2);
    expect(results[0].passed).toBe(true);
    expect(results[1].passed).toBe(false);
  });

  test("serializes and parses invariants round-trip", async () => {
    const rules: InvariantRule[] = [
      {
        id: "INV-01",
        rule: "Never commit API keys or raw tokens",
        category: "security",
        checkCmd: "git status",
        addedDate: "2026-10-28",
        originSession: "2026-10-28-s01",
      },
      {
        id: "INV-02",
        rule: "Keep STATE.md under 60 lines",
        category: "architecture",
        addedDate: "2026-10-29",
      },
      {
        id: "INV-03",
        rule: "Use semantic error codes",
        category: "convention",
        checkCmd: "echo 'ok'",
        addedDate: "2026-10-30",
        originSession: "2026-10-30-s02",
      },
      {
        id: "INV-04",
        rule: "Child process spawn requires timeout",
        category: "gotcha",
        addedDate: "2026-10-31",
      },
    ];

    const markdown = serializeInvariantsMarkdown(rules);
    expect(markdown).toContain("schema_version: 2");
    expect(markdown).toContain("INV-01");
    expect(markdown).toContain("INV-04");

    const parsed = parseInvariantsMarkdown(markdown);
    expect(parsed.length).toBe(4);
    expect(parsed[0]).toEqual(rules[0]);
    expect(parsed[1]).toEqual(rules[1]);
    expect(parsed[2]).toEqual(rules[2]);
    expect(parsed[3]).toEqual(rules[3]);
  });

  test("filters out completion claims so they are never stored", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-inv-completion-"));
    const im = new InvariantsManager(tmp);

    await im.saveInvariants([
      {
        id: "INV-01",
        rule: "Valid invariant rule",
        category: "convention",
        addedDate: "2026-10-28",
      },
      {
        id: "INV-02",
        rule: "All session tasks completed",
        category: "gotcha",
        addedDate: "2026-10-28",
      },
      {
        id: "INV-03",
        rule: "Completed task 1.1 successfully",
        category: "convention",
        addedDate: "2026-10-28",
      },
    ]);

    const loaded = await im.loadInvariants();
    expect(loaded.length).toBe(1);
    expect(loaded[0].id).toBe("INV-01");
    expect(loaded[0].rule).toBe("Valid invariant rule");
  });

  test("captures command output in verifyInvariants and skips non-check rules", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-inv-exec-"));
    const im = new InvariantsManager(tmp);

    await im.saveInvariants([
      {
        id: "INV-01",
        rule: "Command stdout captured",
        category: "convention",
        checkCmd: "echo 'hello mex'",
        addedDate: "2026-10-28",
      },
      {
        id: "INV-02",
        rule: "Rule without check is skipped from verification",
        category: "architecture",
        addedDate: "2026-10-28",
      },
    ]);

    const results = await im.verifyInvariants(tmp);
    expect(results.length).toBe(1);
    expect(results[0].rule.id).toBe("INV-01");
    expect(results[0].passed).toBe(true);
    expect(results[0].output).toContain("hello mex");
  });

  test("renderInvariantsMarkdown renders file contents or serialized rules", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-inv-render-"));
    const im = new InvariantsManager(tmp);

    await im.saveInvariants([
      {
        id: "INV-01",
        rule: "Sample rule",
        category: "security",
        addedDate: "2026-10-28",
      },
    ]);

    const rendered = im.renderInvariantsMarkdown();
    expect(rendered).toContain("INV-01");
    expect(rendered).toContain("Sample rule");
  });

  test("exposes invariantsManager on VaultManager and MexEngine", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-inv-mgr-"));
    const vm = new VaultManager(tmp, "test-proj");
    expect(vm.invariantsManager).toBeDefined();

    await vm.initVault();
    expect(fs.existsSync(vm.invariantsPath)).toBe(true);

    const bootstrap = await vm.bootstrap();
    expect(bootstrap.invariantsMarkdown).toBeDefined();

    const engine = new MexEngine({
      cwd: tmp,
      projectId: "test-proj",
      embedder: new DeterministicMockEmbedder(384),
      vectorStore: new InMemoryVectorStore(),
    });
    expect(engine.invariantsManager).toBeDefined();
    expect(engine.invariantsManager).toBe(engine.vault.invariantsManager);
  });
});
