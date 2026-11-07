import { createHash } from "node:crypto";
import type {
  DecisionRecord,
  KnowledgeChunk,
  QdrantPointType,
  SessionFrontmatter,
} from "../types";
import { extractWikilinks } from "./frontmatter";
import { getDecisionFilename } from "./decisions";
import { computeContentHash } from "../vector/embedder";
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
export function inferPointType(heading: string): QdrantPointType {
  const h = heading.toLowerCase();
  if (h.includes("gotcha")) return "gotcha";
  if (h.includes("invariant")) return "invariant";
  if (h.includes("plan")) return "plan_chunk";
  if (h.includes("prompt")) return "prompt_chunk";
  return "session_summary";
}


export function chunkSessionMarkdown(
  meta: SessionFrontmatter,
  body: string,
  filePath: string,
  opts?: { model?: string; embedTextVersion?: number }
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
      const embedTextVersion = opts?.embedTextVersion ?? 1;
      const contentHash = opts?.model
        ? computeContentHash(opts.model, embedTextVersion, contextualText)
        : sha256Hex(contextualText);

      return {
        id: deterministicUuid(
          `${meta.project}:${meta.session_id}:${idx}:${sec.heading}`
        ),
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
        embedText: contextualText,
        contentHash,
        pointType: inferPointType(sec.heading),
        status: "none",
        paths: meta.files_touched || [],
        supersedes: [],
        origin: "agent",
        confidence: 1.0,
        embeddingModel: opts?.model,
        embedTextVersion,
      };
    })
    .filter((c): c is KnowledgeChunk => c !== null);
}
export function chunkDecisionRecord(
  decision: DecisionRecord,
  opts: { model: string; dimensions: number; projectId?: string }
): KnowledgeChunk {
  const lines: string[] = [decision.title];
  if (decision.context && decision.context.trim()) {
    const ctx = decision.context.trim();
    lines.push(ctx.toLowerCase().startsWith("context:") ? ctx : `Context: ${ctx}`);
  }
  if (decision.decision && decision.decision.trim()) {
    const dec = decision.decision.trim();
    lines.push(dec.toLowerCase().startsWith("decision:") ? dec : `Decision: ${dec}`);
  }
  if (decision.rationale && decision.rationale.trim()) {
    const rat = decision.rationale.trim();
    lines.push(rat.toLowerCase().startsWith("rationale:") ? rat : `Rationale: ${rat}`);
  }
  const embedText = lines.filter(Boolean).join("\n\n");
  const embedTextVersion = 1;
  const contentHash = `${opts.model}:v${embedTextVersion}:${decision.status}:${decision.supersededBy || "none"}:${sha256Hex(embedText)}`;
  const proj = opts.projectId || "default";
  const id = deterministicUuid(`${proj}:decision:${decision.decisionId}`);

  return {
    id,
    projectId: opts.projectId ?? "",
    sessionId: decision.sessionId,
    filePath: `.vault/decisions/${getDecisionFilename(decision)}`,
    title: decision.title,
    heading: "Decision",
    date: decision.date,
    tags: decision.tags,
    wikilinks: ["[[decisions]]", ...(decision.supersedes || []).map((s) => `[[${s}]]`)],
    content: decision.decision,
    contextualText: embedText,
    embedText,
    contentHash,
    pointType: "decision",
    status: decision.status,
    decisionId: decision.decisionId,
    paths: decision.paths || [],
    supersedes: decision.supersedes || [],
    origin: decision.origin,
    confidence: decision.confidence,
    rationale: decision.rationale,
    rejectedAlternatives: decision.rejectedAlternatives,
    embeddingModel: opts.model,
    embedTextVersion,
  };
}

