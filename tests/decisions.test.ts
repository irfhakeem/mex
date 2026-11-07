import { describe, expect, test } from "bun:test";
import {
  DecisionManager,
  parseDecisionMarkdown,
  serializeDecisionMarkdown,
} from "../src/vault/decisions";
import { VaultManager } from "../src/vault/manager";
import type { MexConfig } from "../src/types";
import type { DecisionRecord } from "../src/types";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("DecisionManager Lifecycle", () => {
  test("adds decision and cleanly supersedes older decision", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-dec-"));
    const dm = new DecisionManager(tmp);

    const d1 = await dm.addDecision({
      decisionId: "D-009",
      title: "Use Radix-Vue primitives",
      status: "active",
      supersedes: [],
      supersededBy: null,
      date: "2026-10-26",
      sessionId: "2026-10-26-s01",
      tags: ["frontend", "ui"],
      paths: ["src/components/Form.vue"],
      symbols: ["Primitive"],
      packages: ["radix-vue@1.0.0"],
      confidence: 1.0,
      origin: "agent",
      context: "Need accessible primitives",
      decision: "Use Radix-Vue directly",
      rationale: "Unstyled and flexible",
      rejectedAlternatives: ["Native HTML inputs"],
      consequences: "Must build custom styling",
    });

    expect(d1.status).toBe("active");
    expect(
      fs.existsSync(
        path.join(tmp, ".vault/decisions/D-009-use-radix-vue-primitives.md")
      )
    ).toBe(true);

    const d2 = await dm.addDecision({
      decisionId: "D-014",
      title: "Use official shadcn-vue primitives",
      status: "active",
      supersedes: ["D-009"],
      supersededBy: null,
      date: "2026-10-28",
      sessionId: "2026-10-28-s06",
      tags: ["frontend", "shadcn-vue"],
      paths: ["src/lib/utils.ts"],
      symbols: ["cn"],
      packages: ["shadcn-vue@0.10.0"],
      confidence: 1.0,
      origin: "agent",
      context: "Styling radix vue takes too much time",
      decision: "Migrate to shadcn-vue",
      rationale: "Pre-styled Tailwind components with Radix-Vue core",
      rejectedAlternatives: ["DashboardKit", "Airtable design"],
      consequences: "Replace existing form components",
    });

    await dm.supersedeDecision("D-009", "D-014");

    const updatedD1 = await dm.getDecision("D-009");
    expect(updatedD1?.status).toBe("superseded");
    expect(updatedD1?.supersededBy).toBe("D-014");

    const updatedD2 = await dm.getDecision("D-014");
    expect(updatedD2?.status).toBe("active");
    expect(updatedD2?.supersedes).toContain("D-009");

    const activeList = await dm.listDecisions({ status: "active" });
    expect(activeList.map((d) => d.decisionId)).toEqual(["D-014"]);
  });

  test("serializes and parses ADR with all metadata and sections cleanly", () => {
    const record: DecisionRecord = {
      schema: 1,
      decisionId: "D-042",
      title: "Adopt SQLite WAL mode",
      status: "active",
      supersedes: ["D-010"],
      supersededBy: null,
      date: "2026-11-01",
      sessionId: "2026-11-01-s02",
      tags: ["database", "storage"],
      paths: ["src/storage/db.ts"],
      symbols: ["initDatabase"],
      packages: ["better-sqlite3@9.0.0"],
      commit: "a1b2c3d",
      verifiedBy: "lead-architect",
      confidence: 0.95,
      origin: "human",
      context: "Concurrent readers and writers contention on default journal",
      decision: "Enable PRAGMA journal_mode = WAL;",
      rationale: "Allows readers without blocking writers",
      rejectedAlternatives: ["PostgreSQL migration", "Process locking"],
      consequences: "Leaves -wal and -shm files alongside main DB",
    };

    const serialized = serializeDecisionMarkdown(record);
    expect(serialized).toContain("schema: 1");
    expect(serialized).toContain('decisionId: "D-042"');
    expect(serialized).toContain("## Context");
    expect(serialized).toContain("## Decision");
    expect(serialized).toContain("## Rationale");
    expect(serialized).toContain("## Rejected Alternatives");
    expect(serialized).toContain("## Consequences");

    const parsed = parseDecisionMarkdown(serialized);
    expect(parsed).toEqual(record);
  });

  test("rejectDecision updates status and rationale cleanly", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-dec-reject-"));
    const dm = new DecisionManager(tmp);

    await dm.addDecision({
      decisionId: "D-020",
      title: "Use Redis for PubSub",
      status: "proposed",
      supersedes: [],
      supersededBy: null,
      date: "2026-11-05",
      sessionId: "2026-11-05-s01",
      tags: ["messaging"],
      paths: ["src/pubsub.ts"],
      symbols: ["EventBus"],
      packages: ["ioredis@5.3.0"],
      confidence: 0.7,
      origin: "agent",
      context: "Need inter-process pubsub",
      decision: "Deploy Redis cluster",
      rationale: "Fast and battle-tested",
      rejectedAlternatives: ["RabbitMQ"],
      consequences: "Requires external Redis process",
    });

    const rejected = await dm.rejectDecision(
      "D-020",
      "Violates self-contained local deployment requirement"
    );

    expect(rejected.status).toBe("rejected");
    expect(rejected.rationale).toContain("Violates self-contained local deployment requirement");

    const fetched = await dm.getDecision("D-020");
    expect(fetched?.status).toBe("rejected");

    const proposedList = await dm.listDecisions({ status: "proposed" });
    expect(proposedList.length).toBe(0);

    const rejectedList = await dm.listDecisions({ status: "rejected" });
    expect(rejectedList.length).toBe(1);
    expect(rejectedList[0].decisionId).toBe("D-020");
  });

  test("handles non-existent decisions and empty directories gracefully", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-dec-empty-"));
    const dm = new DecisionManager(tmp);

    const nonExistent = await dm.getDecision("D-999");
    expect(nonExistent).toBeNull();

    const emptyList = await dm.listDecisions();
    expect(emptyList).toEqual([]);

    expect(
      dm.supersedeDecision("D-001", "D-002")
    ).rejects.toThrow("Decision with id D-001 not found");

    expect(
      dm.rejectDecision("D-001", "Does not exist")
    ).rejects.toThrow("Decision with id D-001 not found");
  });

  test("integrates with VaultManager and MexConfig constructor", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-vm-dec-"));
    const vm = new VaultManager(tmp, "dec-proj");
    await vm.initVault();

    expect(fs.existsSync(path.join(tmp, ".vault/decisions"))).toBe(true);
    expect(vm.decisionManager).toBeDefined();

    const cfg: MexConfig = {
      cwd: tmp,
      projectId: "dec-proj",
      embeddingProvider: "ollama",
      embeddingMode: "local",
      embeddingApiKey: "",
      embeddingModel: "nomic-embed-text",
      embeddingDimensions: 768,
      ollamaBaseUrl: "http://localhost:11434",
      qdrantUrl: "http://localhost:6333",
      qdrantCollection: "mex_knowledge",
    };

    const dmConfig = new DecisionManager(cfg);
    expect(dmConfig.decisionsDir).toBe(path.join(tmp, ".vault/decisions"));
  });

  test("renames file cleanly when title changes on save", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-dec-rename-"));
    const dm = new DecisionManager(tmp);

    const initial = await dm.addDecision({
      decisionId: "D-030",
      title: "Initial Title",
      status: "proposed",
      supersedes: [],
      supersededBy: null,
      date: "2026-11-06",
      sessionId: "2026-11-06-s01",
      tags: ["architecture"],
      paths: [],
      symbols: [],
      packages: [],
      confidence: 1.0,
      origin: "agent",
      context: "context",
      decision: "decision",
      rationale: "rationale",
      rejectedAlternatives: [],
      consequences: "consequences",
    });

    const oldPath = path.join(tmp, ".vault/decisions/D-030-initial-title.md");
    expect(fs.existsSync(oldPath)).toBe(true);

    initial.title = "Revised Title For Component";
    await dm.saveDecision(initial);

    const newPath = path.join(tmp, ".vault/decisions/D-030-revised-title-for-component.md");
    expect(fs.existsSync(newPath)).toBe(true);
    expect(fs.existsSync(oldPath)).toBe(false);

    const fetched = await dm.getDecision("D-030");
    expect(fetched?.title).toBe("Revised Title For Component");
  });
});
