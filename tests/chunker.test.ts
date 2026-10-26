import { describe, expect, test } from "bun:test";
import { chunkSessionMarkdown } from "../src/vault/chunker";
import type { SessionFrontmatter } from "../src/types";

describe("chunkSessionMarkdown", () => {
  const meta: SessionFrontmatter = {
    project: "mex",
    session_id: "2026-10-26-s01",
    title: "Initial Setup",
    date: "2026-10-26T10:00:00.000Z",
    prev_session: "none",
    hub: "[[00-INDEX]]",
    tags: ["setup", "qdrant"],
    files_touched: ["src/index.ts"],
    status: "completed",
  };

  test("splits markdown by ## headings, prepends contextual header, and hashes content", () => {
    const body = [
      "# Session 01",
      "Connected to [[00-INDEX]]",
      "## Summary",
      "Configured local Qdrant container.",
      "## Decisions",
      "Use Ollama nomic-embed-text or OpenAI text-embedding-3-small linked to [[decisions]].",
    ].join("\n");

    const chunks = chunkSessionMarkdown(meta, body, ".vault/sessions/s01.md");
    expect(chunks.length).toBe(2);
    expect(chunks[0].heading).toBe("Summary");
    expect(chunks[0].contextualText).toContain(
      "[Project: mex | Session: 2026-10-26-s01 (Initial Setup) | Date: 2026-10-26T10:00:00.000Z | Tags: setup, qdrant]"
    );
    expect(chunks[1].heading).toBe("Decisions");
    expect(chunks[1].wikilinks).toContain("decisions");
    expect(chunks[0].id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
    expect(chunks[0].id).not.toBe(chunks[1].id);
  });
});
