import { describe, expect, test } from "bun:test";
import {
  extractWikilinks,
  parseSessionMarkdown,
  serializeSessionMarkdown,
} from "../src/vault/frontmatter";
import type { SessionFrontmatter } from "../src/types";

describe("frontmatter & wikilinks", () => {
  test("round-trips frontmatter with colons and double quotes in title", () => {
    const meta: SessionFrontmatter = {
      project: "mex",
      session_id: "2026-10-26-s01",
      title: 'Fix "Auth: JWT" & Redis Flow',
      date: "2026-10-26T10:00:00.000Z",
      prev_session: "none",
      hub: "[[00-INDEX]]",
      tags: ["auth", "redis"],
      files_touched: ["src/auth.ts"],
      status: "completed",
    };
    const body = "# Session 01\nLinked to [[00-INDEX]] and [[decisions]].";
    const raw = serializeSessionMarkdown(meta, body);
    const parsed = parseSessionMarkdown(raw);
    expect(parsed.meta).toEqual(meta);
    expect(parsed.body).toBe(body);
  });

  test("extracts unique wikilink targets and strips aliases", () => {
    const md =
      "See [[00-INDEX]], [[2026-10-26-s01-init|Session 1]], and [[00-INDEX]].";
    expect(extractWikilinks(md)).toEqual(["00-INDEX", "2026-10-26-s01-init"]);
  });
});
