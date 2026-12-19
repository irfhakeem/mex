import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SqliteVectorStore } from "../src/vector/sqlite-store";

describe("SqliteVectorStore (Zero-Docker)", () => {
  test("persists chunks and searches via cosine similarity without Docker", async () => {
    const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mex-sql-")), "vector.db");
    const store = new SqliteVectorStore(tmp);

    await store.ensureCollection(64, "mock-embedder");
    await store.upsertChunks(
      [
        {
          id: "c1",
          projectId: "p1",
          sessionId: "s01",
          filePath: "a.md",
          title: "T1",
          heading: "H1",
          date: "2026-10-28",
          tags: ["ui"],
          wikilinks: [],
          content: "Content 1",
          contextualText: "Context 1",
          contentHash: "hash1",
          pointType: "decision",
          status: "active",
          decisionId: "D-001",
        },
      ],
      [[1, 0, ...new Array(62).fill(0)]]
    );

    const hits = await store.search("p1", [1, 0, ...new Array(62).fill(0)], 3);
    expect(hits.length).toBe(1);
    expect(hits[0].chunk.id).toBe("c1");
    expect(hits[0].chunk.title).toBe("T1");
    expect(hits[0].chunk.decisionId).toBe("D-001");
    expect(hits[0].score).toBeCloseTo(1.0, 3);
  });

  test("scroll returns persisted chunks without embedding query", async () => {
    const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mex-sql-scroll-")), "vector.db");
    const store = new SqliteVectorStore(tmp);

    await store.ensureCollection(64);
    await store.upsertChunks(
      [
        {
          id: "c2",
          projectId: "p2",
          sessionId: "s02",
          filePath: "b.md",
          title: "Scroll Test",
          heading: "Summary",
          date: "2026-10-28",
          tags: ["db"],
          wikilinks: [],
          content: "Scroll Content",
          contextualText: "Scroll Context",
          contentHash: "hash2",
        },
      ],
      [[0, 1, ...new Array(62).fill(0)]]
    );

    const scrolled = await store.scroll("p2", 10);
    expect(scrolled.length).toBe(1);
    expect(scrolled[0].id).toBe("c2");
  });
});
