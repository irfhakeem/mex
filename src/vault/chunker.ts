import { createHash } from "node:crypto";
import type { KnowledgeChunk, SessionFrontmatter } from "../types";
import { extractWikilinks } from "./frontmatter";

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function deterministicUuid(key: string): string {
  const hex = sha256Hex(key);
  const p1 = hex.slice(0, 8);
  const p2 = hex.slice(8, 12);
  const p3 = `5${hex.slice(13, 16)}`;
  const v = ((Number.parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80)
    .toString(16)
    .padStart(2, "0");
  const p4 = `${v}${hex.slice(18, 20)}`;
  const p5 = hex.slice(20, 32);
  return `${p1}-${p2}-${p3}-${p4}-${p5}`;
}

export function chunkSessionMarkdown(
  meta: SessionFrontmatter,
  body: string,
  filePath: string
): KnowledgeChunk[] {
  const normalized = body.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");

  const sections: Array<{ heading: string; contentLines: string[] }> = [];
  let currentHeading: string | null = null;
  let currentLines: string[] = [];
  const preambleLines: string[] = [];

  for (const line of lines) {
    const h2Match = line.match(/^##\s+(.+)$/);
    if (h2Match) {
      if (currentHeading !== null) {
        sections.push({
          heading: currentHeading,
          contentLines: currentLines,
        });
      }
      currentHeading = h2Match[1].trim();
      currentLines = [];
    } else if (currentHeading !== null) {
      currentLines.push(line);
    } else {
      preambleLines.push(line);
    }
  }

  if (currentHeading !== null) {
    sections.push({
      heading: currentHeading,
      contentLines: currentLines,
    });
  }

  if (sections.length === 0 && normalized.trim().length > 0) {
    sections.push({
      heading: "Overview",
      contentLines: lines,
    });
  }

  const preambleLinks = extractWikilinks(preambleLines.join("\n"));
  const metaLinks = extractWikilinks(`${meta.prev_session} ${meta.hub}`);
  const headerPrefix = `[Project: ${meta.project} | Session: ${meta.session_id} (${meta.title}) | Date: ${meta.date} | Tags: ${meta.tags.join(", ")}]`;

  return sections
    .map((sec, idx) => {
      const content = sec.contentLines.join("\n").trim();
      if (!content) return null;
      const contextualText = `${headerPrefix}\nSection: ${sec.heading}\n\n${content}`;
      const sectionLinks = extractWikilinks(content);
      const wikilinks = Array.from(
        new Set([...metaLinks, ...preambleLinks, ...sectionLinks])
      );
      return {
        id: deterministicUuid(`${meta.project}:${meta.session_id}:${idx}:${sec.heading}`),
        projectId: meta.project,
        sessionId: meta.session_id,
        filePath,
        title: meta.title,
        heading: sec.heading,
        date: meta.date,
        tags: meta.tags,
        wikilinks,
        content,
        contextualText,
        contentHash: sha256Hex(contextualText),
      };
    })
    .filter((c): c is KnowledgeChunk => c !== null);
}
