import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { chunkOversizedText, chunkSessionMarkdown } from "../src/vault/chunker";
import { estimateTokens } from "../src/vault/layer0";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";
import type { KnowledgeChunk, SessionFrontmatter } from "../src/types";

describe("Chunking Token Safety", () => {
  test("splits 20k token document into stable overlapping chunks without truncation", () => {
    const largeText = "Word ".repeat(20000);
    const chunks = chunkOversizedText(largeText, { maxTokens: 1000, overlapTokens: 100 });
    expect(chunks.length).toBeGreaterThan(15);
    for (const c of chunks) {
      expect(c.tokenCount).toBeLessThanOrEqual(1000);
    }
  });

  test("preserves clean word boundaries without chopping words in half", () => {
    const words = Array.from({ length: 5000 }, (_, i) => `token_${i}`).join(" ");
    const chunks = chunkOversizedText(words, { maxTokens: 500, overlapTokens: 50 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.tokenCount).toBeLessThanOrEqual(500);
      // Every chunk should start and end with full token_<number>
      expect(c.text).toMatch(/^token_\d+/);
      expect(c.text).toMatch(/token_\d+$/);
    }
  });

  test("consecutive chunks have proper overlap without data loss", () => {
    const words = Array.from({ length: 3000 }, (_, i) => `item${i}`).join(" ");
    const chunks = chunkOversizedText(words, { maxTokens: 400, overlapTokens: 50 });
    expect(chunks.length).toBeGreaterThan(1);

    for (let i = 0; i < chunks.length - 1; i++) {
      const current = chunks[i];
      const next = chunks[i + 1];
      // The start of next chunk should exist within current chunk (overlap)
      const nextFirstWords = next.text.split(/\s+/).slice(0, 5).join(" ");
      expect(current.text).toContain(nextFirstWords);
    }

    // Verify first word of document is in first chunk, last word is in last chunk
    expect(chunks[0].text.startsWith("item0")).toBe(true);
    expect(chunks[chunks.length - 1].text.endsWith("item2999")).toBe(true);
  });

  test("handles small text and empty text without unnecessary splitting", () => {
    expect(chunkOversizedText("")).toEqual([]);
    expect(chunkOversizedText("   \n\n  ")).toEqual([]);

    const shortText = "Small note about architecture.";
    const chunks = chunkOversizedText(shortText, { maxTokens: 1000 });
    expect(chunks.length).toBe(1);
    expect(chunks[0].text).toBe(shortText);
    expect(chunks[0].subIndex).toBe(0);
    expect(chunks[0].tokenCount).toBe(estimateTokens(shortText));
  });

  test("throws descriptive errors for invalid options", () => {
    expect(() => chunkOversizedText("hello", { maxTokens: 0 })).toThrow(
      "maxTokens must be greater than 0"
    );
    expect(() => chunkOversizedText("hello", { maxTokens: -10 })).toThrow(
      "maxTokens must be greater than 0"
    );
    expect(() => chunkOversizedText("hello", { maxTokens: 100, overlapTokens: -5 })).toThrow(
      "overlapTokens must be greater than or equal to 0"
    );
    expect(() => chunkOversizedText("hello", { maxTokens: 100, overlapTokens: 100 })).toThrow(
      "overlapTokens must be less than maxTokens"
    );
    expect(() => chunkOversizedText("hello", { maxTokens: 100, overlapTokens: 150 })).toThrow(
      "overlapTokens must be less than maxTokens"
    );
  });

  test("chunkSessionMarkdown splits oversized sections into stable sub-chunks with subIndex IDs", () => {
    const meta: SessionFrontmatter = {
      project: "mex",
      session_id: "2026-11-08-s02",
      title: "Hardening Session",
      date: "2026-11-08T12:00:00.000Z",
      prev_session: "2026-11-08-s01",
      hub: "[[00-INDEX]]",
      tags: ["hardening", "chunker"],
      files_touched: ["src/vault/chunker.ts"],
      status: "completed",
    };

    // Create a section with ~4,000 words (~5,000 tokens)
    const bigSectionContent = Array.from({ length: 4000 }, (_, i) => `section_word_${i}`).join(" ");
    const body = [
      "# Header",
      "## Short Summary",
      "Short summary content.",
      "## Massive Plan",
      bigSectionContent,
    ].join("\n\n");

    const chunks = chunkSessionMarkdown(meta, body, ".vault/sessions/s02.md");
    // Short summary should be 1 chunk
    const summaryChunks = chunks.filter((c) => c.heading === "Short Summary");
    expect(summaryChunks.length).toBe(1);
    expect(summaryChunks[0].id).toContain("-");

    // Massive plan should be split into multiple chunks
    const planChunks = chunks.filter((c) => c.heading === "Massive Plan");
    expect(planChunks.length).toBeGreaterThan(3);

    for (const pc of planChunks) {
      expect(estimateTokens(pc.content)).toBeLessThanOrEqual(1000);
      expect(pc.heading).toBe("Massive Plan");
      expect(pc.pointType).toBe("plan_chunk");
      expect(pc.wikilinks).toContain("00-INDEX");
    }

    // IDs must be deterministic and distinct
    const ids = planChunks.map((c) => c.id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(ids.length);

    // Re-chunking produces exact same IDs (deterministic across re-indexing)
    const reChunks = chunkSessionMarkdown(meta, body, ".vault/sessions/s02.md");
    const rePlanChunks = reChunks.filter((c) => c.heading === "Massive Plan");
    expect(rePlanChunks.map((c) => c.id)).toEqual(ids);
  });

  test("engine.compact splits oversized plan_detail and user_prompt into safe overlapping chunks", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mx-chunker-safety-"));
    const embedder = new DeterministicMockEmbedder(64);
    const store = new InMemoryVectorStore();
    const engine = new MexEngine({
      cwd: tmpDir,
      projectId: "safety-test",
      embedder,
      vectorStore: store,
    });
    await engine.init("Safety Test");

    const massivePlan = Array.from({ length: 3000 }, (_, i) => `step_${i}_architecture`).join(" ");
    const res = await engine.compact({
      title: "Massive Plan Rollout",
      slug: "massive-plan",
      summary: "Rolled out massive plan.",
      decisions: [],
      open_tasks: [],
      tags: ["plan", "safety"],
      files_touched: ["src/index.ts"],
      plan_detail: massivePlan,
    });

    expect(res.indexedChunks).toBeGreaterThan(3);

    const deepChunksPath = path.join(tmpDir, ".vault", ".deep-chunks.json");
    expect(fs.existsSync(deepChunksPath)).toBe(true);
    const deepChunks = JSON.parse(fs.readFileSync(deepChunksPath, "utf8")) as Record<string, KnowledgeChunk>;
    const planChunks = Object.values(deepChunks).filter(
      (c) => c.pointType === "plan_chunk"
    );
    expect(planChunks.length).toBeGreaterThan(3);
    for (const c of planChunks) {
      expect(estimateTokens(c.content)).toBeLessThanOrEqual(1000);
      expect(c.heading).toBe("Implementation Plan & Architecture Approach");
    }
  });
});
