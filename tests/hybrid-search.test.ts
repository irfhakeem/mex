import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  tokenizeForBm25,
  computeBm25Score,
  reciprocalRankFusion,
  boostExactIdentifiers,
} from "../src/vector/hybrid";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";
import type { KnowledgeChunk, RecallHit } from "../src/types";

function mockChunk(partial: Partial<KnowledgeChunk> & { id: string }): KnowledgeChunk {
  return {
    projectId: "test-proj",
    sessionId: "sess-1",
    filePath: "decisions/test.md",
    title: "Test Title",
    heading: "Section",
    date: "2026-11-08",
    tags: [],
    wikilinks: [],
    content: "Test content",
    contextualText: "Test content",
    contentHash: "hash-test",
    ...partial,
  };
}

describe("Hybrid Search & RRF", () => {
  test("combines dense vector and BM25 scores boosting exact identifier matches", () => {
    const denseHits: RecallHit[] = [
      { score: 0.9, chunk: mockChunk({ id: "c1", content: "General UI talk" }), neighborSummaries: {} },
      { score: 0.8, chunk: mockChunk({ id: "c2", content: "D-014 shadcn-vue decision" }), neighborSummaries: {} },
    ];
    const sparseHits: RecallHit[] = [
      { score: 10.5, chunk: mockChunk({ id: "c2", content: "D-014 shadcn-vue decision" }), neighborSummaries: {} },
      { score: 2.1, chunk: mockChunk({ id: "c1", content: "General UI talk" }), neighborSummaries: {} },
    ];

    const fused = reciprocalRankFusion(denseHits, sparseHits);
    expect(fused[0].chunk.id).toBe("c2"); // Exact match boosts c2 to top hit
  });

  describe("tokenizeForBm25", () => {
    test("tokenizes text, lowercases, and preserves exact identifiers", () => {
      const text = "D-014: Standardized on shadcn-vue primitives in src/lib/utils.ts for UI components.";
      const tokens = tokenizeForBm25(text);

      expect(tokens).toContain("d-014");
      expect(tokens).toContain("shadcn-vue");
      expect(tokens).toContain("src/lib/utils.ts");
      expect(tokens).toContain("primitives");
      expect(tokens).toContain("components");
    });

    test("handles empty and edge case inputs", () => {
      expect(tokenizeForBm25("")).toEqual([]);
      expect(tokenizeForBm25("   ")).toEqual([]);
      expect(tokenizeForBm25("!@#$%^&*()")).toEqual([]);
    });
  });

  describe("computeBm25Score", () => {
    test("returns 0 for non-matching tokens", () => {
      const score = computeBm25Score(["react"], ["vue", "angular"]);
      expect(score).toBe(0);
    });

    test("scores matches with term frequency saturation", () => {
      const query = ["shadcn-vue", "primitives"];
      const doc1 = ["shadcn-vue", "primitives", "for", "buttons"];
      const doc2 = ["shadcn-vue", "styling", "only"];

      const score1 = computeBm25Score(query, doc1);
      const score2 = computeBm25Score(query, doc2);

      expect(score1).toBeGreaterThan(score2);
      expect(score2).toBeGreaterThan(0);
    });

    test("incorporates corpus statistics when provided", () => {
      const query = ["rareterm"];
      const doc = ["rareterm", "common", "words"];
      // rare term: totalDocs 100, docFreq 2 vs docFreq 50
      const rareScore = computeBm25Score(query, doc, 10, 100, 2);
      const commonScore = computeBm25Score(query, doc, 10, 100, 50);

      expect(rareScore).toBeGreaterThan(commonScore);
    });
  });

  describe("reciprocalRankFusion", () => {
    test("fuses hits with default k=60", () => {
      const denseHits: RecallHit[] = [
        { score: 0.95, chunk: mockChunk({ id: "a" }), neighborSummaries: {} },
        { score: 0.85, chunk: mockChunk({ id: "b" }), neighborSummaries: {} },
      ];
      const sparseHits: RecallHit[] = [
        { score: 12.0, chunk: mockChunk({ id: "b" }), neighborSummaries: {} },
        { score: 3.0, chunk: mockChunk({ id: "c" }), neighborSummaries: {} },
      ];

      const fused = reciprocalRankFusion(denseHits, sparseHits);
      // 'b' is rank 2 in dense (1/62) and rank 1 in sparse (1/61) -> total 1/61 + 1/62 ~ 0.0325
      // 'a' is rank 1 in dense (1/61) -> total 1/61 ~ 0.0164
      // 'c' is rank 2 in sparse (1/62) -> total 1/62 ~ 0.0161
      expect(fused[0].chunk.id).toBe("b");
      expect(fused[1].chunk.id).toBe("a");
      expect(fused[2].chunk.id).toBe("c");
    });

    test("supports custom weights", () => {
      const denseHits: RecallHit[] = [
        { score: 0.95, chunk: mockChunk({ id: "dense-winner" }), neighborSummaries: {} },
      ];
      const sparseHits: RecallHit[] = [
        { score: 10.0, chunk: mockChunk({ id: "sparse-winner" }), neighborSummaries: {} },
      ];

      // Heavily weight sparse
      const sparseFavored = reciprocalRankFusion(denseHits, sparseHits, 60, {
        dense: 0.1,
        sparse: 2.0,
      });
      expect(sparseFavored[0].chunk.id).toBe("sparse-winner");

      // Heavily weight dense
      const denseFavored = reciprocalRankFusion(denseHits, sparseHits, 60, {
        dense: 2.0,
        sparse: 0.1,
      });
      expect(denseFavored[0].chunk.id).toBe("dense-winner");
    });
  });

  describe("boostExactIdentifiers", () => {
    test("boosts decision ID matches to top", () => {
      const hits: RecallHit[] = [
        {
          score: 0.03,
          chunk: mockChunk({
            id: "c1",
            content: "Some general architecture decision about Vue",
            decisionId: "D-001",
          }),
          decisionId: "D-001",
          neighborSummaries: {},
        },
        {
          score: 0.02,
          chunk: mockChunk({
            id: "c2",
            content: "We standardize on shadcn-vue primitives D-014",
            decisionId: "D-014",
          }),
          decisionId: "D-014",
          neighborSummaries: {},
        },
      ];

      const boosted = boostExactIdentifiers("Explain D-014 decision", hits);
      expect(boosted[0].chunk.id).toBe("c2");
      expect(boosted[0].score).toBeGreaterThan(boosted[1].score);
    });

    test("boosts file path and symbol matches", () => {
      const hits: RecallHit[] = [
        {
          score: 0.03,
          chunk: mockChunk({
            id: "c1",
            content: "General utility helper functions",
            filePath: "src/common.ts",
          }),
          neighborSummaries: {},
        },
        {
          score: 0.02,
          chunk: mockChunk({
            id: "c2",
            content: "Tailwind merge utilities implementation",
            filePath: "src/lib/utils.ts",
            paths: ["src/lib/utils.ts"],
          }),
          neighborSummaries: {},
        },
      ];

      const boosted = boostExactIdentifiers("what is in src/lib/utils.ts", hits);
      expect(boosted[0].chunk.id).toBe("c2");
    });
  });

  describe("MexEngine integration", () => {
    test("recall performs hybrid search and ranks exact identifier top hit", async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-hybrid-test-"));
      const engine = new MexEngine({
        cwd: tmp,
        projectId: "hybrid-proj",
        embedder: new DeterministicMockEmbedder(64),
        vectorStore: new InMemoryVectorStore(),
      });

      await engine.init("Hybrid Search Project");
      await engine.recordDecision({
        decisionId: "D-001",
        title: "Database schema migration rules",
        decision: "Use raw SQL migrations for maximum portability",
        rationale: "Prevents ORM lock-in",
        status: "active",
      });
      await engine.recordDecision({
        decisionId: "D-014",
        title: "Standardize on shadcn-vue primitives",
        decision: "Adopt shadcn-vue for all accessible components",
        rationale: "Accessible Radix primitives with Tailwind CSS",
        status: "active",
        paths: ["src/components/ui", "src/lib/utils.ts"],
      });

      // Recall querying exact decision identifier D-014
      const result = await engine.recall({
        query: "D-014 shadcn-vue",
        limit: 3,
      });

      expect(result.hits.length).toBeGreaterThan(0);
      expect(result.hits[0].chunk.decisionId).toBe("D-014");

      // Verify dense-only toggle (hybrid: false) still works
      const denseResult = await engine.recall({
        query: "D-014 shadcn-vue",
        limit: 3,
        hybrid: false,
      });
      expect(denseResult.hits.length).toBeGreaterThan(0);
    });
  });
});
