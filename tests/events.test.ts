import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";
import { describe, expect, test } from "bun:test";
import { EventLogManager } from "../src/vault/events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("Write-Ahead Event Log", () => {
  test("appends JSONL events and consolidates into state & decisions on compact", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-ev-"));
    const em = new EventLogManager(tmp);

    await em.appendEvent({
      sessionId: "s01",
      agent: "omp",
      type: "decision_recorded",
      data: {
        decisionId: "D-001",
        title: "Use Bun Test Runner",
        decision: "Standardize on bun:test",
        rationale: "Zero setup and native speed"
      }
    });

    await em.appendEvent({
      sessionId: "s01",
      agent: "omp",
      type: "next_action_set",
      data: { nextAction: "bun test --watch" }
    });

    const events = await em.getEvents("s01");
    expect(events.length).toBe(2);
    expect(events[0].eventId).toBeDefined();

    const consolidated = await em.consolidateEvents("s01");
    expect(consolidated.stateUpdates.nextAction).toBe("bun test --watch");
    expect(consolidated.newDecisions.length).toBe(1);
    expect(consolidated.newDecisions[0].decisionId).toBe("D-001");
    expect(consolidated.newDecisions[0].title).toBe("Use Bun Test Runner");
  });

  test("idempotent by eventId across appends and consolidation", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-ev-idemp-"));
    const em = new EventLogManager(tmp);

    const event1 = await em.appendEvent({
      sessionId: "s02",
      agent: "omp",
      type: "decision_recorded",
      data: {
        decisionId: "D-002",
        title: "Use Fast Embeddings",
        decision: "Standardize on nomic-embed-text",
        rationale: "High accuracy and lightweight"
      }
    });

    // Appending same event with same eventId
    await em.appendEvent({
      eventId: event1.eventId,
      sessionId: "s02",
      agent: "omp",
      type: "decision_recorded",
      data: {
        decisionId: "D-002",
        title: "Use Fast Embeddings",
        decision: "Standardize on nomic-embed-text",
        rationale: "High accuracy and lightweight"
      }
    });

    const events = await em.getEvents("s02");
    expect(events.length).toBe(1);

    const consolidated1 = await em.consolidateEvents("s02");
    expect(consolidated1.newDecisions.length).toBe(1);

    const consolidated2 = await em.consolidateEvents("s02");
    expect(consolidated2.newDecisions.length).toBe(1);
  });

  test("handles task_updated, evidence_attached, decision_superseded, gotcha_added, invariant_proposed", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-ev-all-"));
    const em = new EventLogManager(tmp);

    await em.appendEvent({
      sessionId: "s03",
      agent: "omp",
      type: "decision_recorded",
      data: {
        decisionId: "D-010",
        title: "Old Architecture",
        decision: "Monolith",
        rationale: "Simple start"
      }
    });

    await em.appendEvent({
      sessionId: "s03",
      agent: "omp",
      type: "decision_superseded",
      data: {
        decisionId: "D-010",
        supersededBy: "D-011"
      }
    });

    await em.appendEvent({
      sessionId: "s03",
      agent: "omp",
      type: "decision_proposed",
      data: {
        decisionId: "D-011",
        title: "Modular Architecture",
        decision: "Micro-modules",
        rationale: "Better isolation"
      }
    });

    await em.appendEvent({
      sessionId: "s03",
      agent: "omp",
      type: "task_updated",
      data: {
        milestone: {
          id: "M1",
          title: "Setup DB",
          status: "doing"
        },
        inFlight: ["M1"]
      }
    });

    await em.appendEvent({
      sessionId: "s03",
      agent: "omp",
      type: "evidence_attached",
      data: {
        milestoneId: "M1",
        evidence: "schema migrated"
      }
    });

    await em.appendEvent({
      sessionId: "s03",
      agent: "omp",
      type: "task_updated",
      data: {
        milestone: {
          id: "M1",
          status: "done"
        }
      }
    });

    await em.appendEvent({
      sessionId: "s03",
      agent: "omp",
      type: "gotcha_added",
      data: {
        gotcha: "SQLite locks on multi-threaded writes"
      }
    });

    await em.appendEvent({
      sessionId: "s03",
      agent: "omp",
      type: "invariant_proposed",
      data: {
        rule: "All DB access must use connection pool",
        category: "architecture"
      }
    });

    const consolidated = await em.consolidateEvents("s03");
    expect(consolidated.newDecisions.length).toBe(2);
    const d10 = consolidated.newDecisions.find(d => d.decisionId === "D-010");
    const d11 = consolidated.newDecisions.find(d => d.decisionId === "D-011");
    expect(d10?.status).toBe("superseded");
    expect(d10?.supersededBy).toBe("D-011");
    expect(d11?.status).toBe("proposed");

    const m1 = consolidated.stateUpdates.milestones?.find(m => m.id === "M1");
    expect(m1?.status).toBe("done");
    expect(m1?.evidence).toContain("schema migrated");
  });

  test("handles concurrent appends cleanly with locking", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-ev-concurrent-"));
    const em = new EventLogManager(tmp);

    const appends = Array.from({ length: 20 }, (_, i) =>
      em.appendEvent({
        sessionId: "s-concurrent",
        agent: `agent-${i}`,
        type: "task_updated",
        data: { step: i }
      })
    );

    await Promise.all(appends);

    const events = await em.getEvents("s-concurrent");
    expect(events.length).toBe(20);
  });

  test("MexEngine.compact consolidates write-ahead events into STATE.md and decisions", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-engine-events-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "test-events-engine",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Build event-driven engine");

    // Mid-session event emission
    await engine.eventLogManager.appendEvent({
      sessionId: "s01",
      agent: "omp",
      type: "decision_recorded",
      data: {
        decisionId: "D-100",
        title: "Standardize Event Log",
        decision: "Use JSONL write-ahead log",
        rationale: "Lossless audit trail"
      }
    });

    await engine.eventLogManager.appendEvent({
      sessionId: "s01",
      agent: "omp",
      type: "next_action_set",
      data: { nextAction: "Verify compaction pass" }
    });

    // Compact without manually passing the decision
    const compactResult = await engine.compact({
      title: "Compaction Milestone",
      slug: "compaction-milestone",
      summary: "Completed write-ahead event log implementation",
      decisions: [],
      open_tasks: [],
      tags: ["events", "hardening"],
      files_touched: ["src/vault/events.ts"],
      sessionId: "s01",
    });

    expect(compactResult.node.body).toContain("D-100");

    // Check STATE.md
    const state = await engine.vault.getState();
    expect(state.nextAction).toBe("Verify compaction pass");

    // Check decisions directory
    const decisions = await engine.decisionManager.listDecisions();
    expect(decisions.length).toBe(1);
    expect(decisions[0].decisionId).toBe("D-100");
  });

  test("session without events does not pull prior session events during compact", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-no-pollution-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "test-no-pollution",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("No pollution goal");

    // Session 1 emits an event
    await engine.eventLogManager.appendEvent({
      sessionId: "s01",
      agent: "omp",
      type: "decision_recorded",
      data: {
        decisionId: "D-S01",
        title: "Session 1 Decision",
        decision: "Decision from s01",
        rationale: "Initial choice"
      }
    });

    // Compact session 1
    await engine.compact({
      title: "Session 1",
      slug: "session-1",
      summary: "Completed session 1",
      sessionId: "s01",
    });

    // Session 2 has NO events
    const res2 = await engine.compact({
      title: "Session 2",
      slug: "session-2",
      summary: "Clean session 2 with zero events",
      decisions: [],
      open_tasks: [],
    });

    // Session 2 body should NOT contain Session 1's decision
    expect(res2.node.body).not.toContain("D-S01");
  });

  test("superseding cross-session decisions updates the on-disk decision", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cross-session-"));
    const em = new EventLogManager(tmp);

    // Session 1 creates D-200
    await em.appendEvent({
      sessionId: "s01",
      agent: "omp",
      type: "decision_recorded",
      data: {
        decisionId: "D-200",
        title: "Legacy Engine",
        decision: "Use legacy sync engine",
        rationale: "Simplicity"
      }
    });
    await em.consolidateEvents("s01");

    const initialDecisions = await em.decisionManager.listDecisions();
    const d200Initial = initialDecisions.find(d => d.decisionId === "D-200");
    expect(d200Initial?.status).toBe("active");

    // Session 2 supersedes D-200 via decision_recorded with supersedes
    await em.appendEvent({
      sessionId: "s02",
      agent: "omp",
      type: "decision_recorded",
      data: {
        decisionId: "D-201",
        title: "Modern Async Engine",
        decision: "Use async event engine",
        rationale: "High throughput",
        supersedes: ["D-200"]
      }
    });
    await em.consolidateEvents("s02");

    const updatedDecisions = await em.decisionManager.listDecisions();
    const d200Updated = updatedDecisions.find(d => d.decisionId === "D-200");
    const d201 = updatedDecisions.find(d => d.decisionId === "D-201");

    expect(d200Updated?.status).toBe("superseded");
    expect(d200Updated?.supersededBy).toBe("D-201");
    expect(d201?.status).toBe("active");
  });

  test("deduplicates evidence on milestone", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-ev-dedup-"));
    const em = new EventLogManager(tmp);

    await em.appendEvent({
      sessionId: "s01",
      agent: "omp",
      type: "task_updated",
      data: {
        milestone: {
          id: "M-TEST",
          title: "Test milestone",
          status: "doing",
          evidence: "log attached"
        }
      }
    });

    // Attaching same evidence twice
    await em.appendEvent({
      sessionId: "s01",
      agent: "omp",
      type: "evidence_attached",
      data: {
        milestoneId: "M-TEST",
        evidence: "log attached"
      }
    });

    await em.appendEvent({
      sessionId: "s01",
      agent: "omp",
      type: "evidence_attached",
      data: {
        milestoneId: "M-TEST",
        evidence: "new benchmark passed"
      }
    });

    const res = await em.consolidateEvents("s01");
    const m = res.stateUpdates.milestones?.find(m => m.id === "M-TEST");
    expect(m?.evidence).toBe("log attached; new benchmark passed");
  });

  test("matches session id between short and date-prefixed formats", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-ev-match-"));
    const em = new EventLogManager(tmp);

    await em.appendEvent({
      sessionId: "2026-11-08-s99",
      agent: "omp",
      type: "next_action_set",
      data: { nextAction: "Verify match" }
    });

    // Query using short id "s99"
    const eventsShort = await em.getEvents("s99");
    expect(eventsShort.length).toBe(1);
    expect(eventsShort[0].sessionId).toBe("2026-11-08-s99");

    // Query using full id
    const eventsFull = await em.getEvents("2026-11-08-s99");
    expect(eventsFull.length).toBe(1);
  });
});
