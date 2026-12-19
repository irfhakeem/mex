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
import { estimateTokens } from "./layer0";

import { redactSecrets } from "../security/redactor";
export interface TextChunk {
  text: string;
  content: string;
  tokenCount: number;
  subIndex: number;
}

export interface ChunkOptions {
  maxTokens?: number;
  overlapTokens?: number;
}

export function chunkOversizedText(
  text: string,
  options?: ChunkOptions
): TextChunk[] {
  if (typeof text !== "string") {
    throw new Error("text must be a string");
  }
  const maxTokens = options?.maxTokens ?? 1000;
  const overlapTokens = options?.overlapTokens ?? 100;

  if (maxTokens <= 0 || !Number.isFinite(maxTokens)) {
    throw new Error("maxTokens must be greater than 0");
  }
  if (overlapTokens < 0 || !Number.isFinite(overlapTokens)) {
    throw new Error("overlapTokens must be greater than or equal to 0");
  }
  if (overlapTokens >= maxTokens) {
    throw new Error("overlapTokens must be less than maxTokens");
  }

  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }

  const totalTokens = estimateTokens(trimmed);
  if (totalTokens <= maxTokens) {
    return [
      {
        text: trimmed,
        content: trimmed,
        tokenCount: totalTokens,
        subIndex: 0,
      },
    ];
  }

  const maxChars = maxTokens * 4;
  const overlapChars = overlapTokens * 4;
  const chunks: TextChunk[] = [];
  let start = 0;
  let subIndex = 0;
  const totalLen = trimmed.length;

  while (start < totalLen) {
    const maxEnd = Math.min(start + maxChars, totalLen);
    if (maxEnd >= totalLen) {
      const finalSlice = trimmed.slice(start).trim();
      if (finalSlice.length > 0) {
        chunks.push({
          text: finalSlice,
          content: finalSlice,
          tokenCount: estimateTokens(finalSlice),
          subIndex: subIndex++,
        });
      }
      break;
    }

    let cutEnd = -1;
    const pIdx = trimmed.lastIndexOf("\n\n", maxEnd);
    if (pIdx > start + Math.floor(maxChars * 0.5)) {
      cutEnd = pIdx;
    } else {
      const nIdx = trimmed.lastIndexOf("\n", maxEnd);
      if (nIdx > start + Math.floor(maxChars * 0.5)) {
        cutEnd = nIdx;
      } else {
        for (let i = maxEnd; i > start; i--) {
          if (/\s/.test(trimmed[i - 1])) {
            cutEnd = i - 1;
            break;
          }
        }
      }
    }

    if (cutEnd <= start) {
      cutEnd = maxEnd;
    }

    const chunkSlice = trimmed.slice(start, cutEnd).trim();
    if (chunkSlice.length > 0) {
      chunks.push({
        text: chunkSlice,
        content: chunkSlice,
        tokenCount: estimateTokens(chunkSlice),
        subIndex: subIndex++,
      });
    }

    if (overlapChars <= 0) {
      let next = cutEnd;
      while (next < totalLen && /\s/.test(trimmed[next])) {
        next++;
      }
      start = next > start ? next : start + 1;
    } else {
      const idealStart = Math.max(start + 1, cutEnd - overlapChars);
      let candidate = idealStart;
      while (candidate > start && !/\s/.test(trimmed[candidate - 1])) {
        candidate--;
      }
      if (candidate > start) {
        start = candidate;
      } else {
        candidate = idealStart;
        while (candidate < cutEnd && !/\s/.test(trimmed[candidate])) {
          candidate++;
        }
        while (candidate < cutEnd && /\s/.test(trimmed[candidate])) {
          candidate++;
        }
        start = candidate < cutEnd ? candidate : cutEnd;
      }
      while (start < totalLen && /\s/.test(trimmed[start])) {
        start++;
      }
    }
  }

  return chunks;
}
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
  opts?: {
    model?: string;
    embedTextVersion?: number;
    maxTokens?: number;
    overlapTokens?: number;
  }
): KnowledgeChunk[] {
  const maxTokens = opts?.maxTokens ?? 1000;
  const overlapTokens = opts?.overlapTokens ?? 100;
  const sanitizedBody = redactSecrets(body).sanitized;
  const normalized = sanitizedBody.replace(/\r\n/g, "\n");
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
  const sanitizedTitle = redactSecrets(meta.title).sanitized;
  const headerPrefix = `[Project: ${meta.project} | Session: ${meta.session_id} (${sanitizedTitle}) | Date: ${meta.date} | Tags: ${meta.tags.join(", ")}]`;
  const embedTextVersion = opts?.embedTextVersion ?? 1;

  const chunks: KnowledgeChunk[] = [];

  for (let idx = 0; idx < sections.length; idx++) {
    const sec = sections[idx];
    const content = sec.contentLines.join("\n").trim();
    if (!content) continue;

    const estimated = estimateTokens(content);
    if (estimated > maxTokens) {
      const subChunks = chunkOversizedText(content, { maxTokens, overlapTokens });
      for (const sub of subChunks) {
        const contextualText = `${headerPrefix}\nSection: ${sec.heading}\n\n${sub.text}`;
        const sectionLinks = extractWikilinks(sub.text);
        const wikilinks = Array.from(
          new Set([...metaLinks, ...preambleLinks, ...sectionLinks])
        );
        const contentHash = opts?.model
          ? computeContentHash(opts.model, embedTextVersion, contextualText)
          : sha256Hex(contextualText);
        const id = deterministicUuid(
          `${meta.project}:${meta.session_id}:${idx}:${sec.heading}:${sub.subIndex}`
        );

        chunks.push({
          id,
          projectId: meta.project,
          sessionId: meta.session_id,
          filePath,
          title: sanitizedTitle,
          heading: sec.heading,
          date: meta.date,
          tags: meta.tags,
          wikilinks,
          content: sub.text,
          contextualText,
          embedText: contextualText,
          contentHash,
          pointType: inferPointType(sec.heading),
          status: "none",
          paths: meta.files_touched || [],
          packages: [],
          tokenCount: sub.tokenCount,
          supersedes: [],
          origin: "agent",
          confidence: 1.0,
          embeddingModel: opts?.model,
          embedTextVersion,
        });
      }
    } else {
      const contextualText = `${headerPrefix}\nSection: ${sec.heading}\n\n${content}`;
      const sectionLinks = extractWikilinks(content);
      const wikilinks = Array.from(
        new Set([...metaLinks, ...preambleLinks, ...sectionLinks])
      );
      const contentHash = opts?.model
        ? computeContentHash(opts.model, embedTextVersion, contextualText)
        : sha256Hex(contextualText);
      const id = deterministicUuid(
        `${meta.project}:${meta.session_id}:${idx}:${sec.heading}`
      );

      chunks.push({
        id,
        projectId: meta.project,
        sessionId: meta.session_id,
        filePath,
        title: sanitizedTitle,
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
        packages: [],
        tokenCount: estimated,
        supersedes: [],
        origin: "agent",
        confidence: 1.0,
        embeddingModel: opts?.model,
        embedTextVersion,
      });
    }
  }

  return chunks;
}
export function chunkDecisionRecord(
  decision: DecisionRecord,
  opts: { model: string; dimensions: number; projectId?: string }
): KnowledgeChunk {
  const sanitizedTitle = redactSecrets(decision.title).sanitized;
  const sanitizedDecision = redactSecrets(decision.decision).sanitized;
  const sanitizedContext = decision.context ? redactSecrets(decision.context).sanitized : "";
  const sanitizedRationale = decision.rationale ? redactSecrets(decision.rationale).sanitized : "";
  const sanitizedRejected = decision.rejectedAlternatives?.map((a) => redactSecrets(a).sanitized);

  const lines: string[] = [sanitizedTitle];
  if (sanitizedContext && sanitizedContext.trim()) {
    const ctx = sanitizedContext.trim();
    lines.push(ctx.toLowerCase().startsWith("context:") ? ctx : `Context: ${ctx}`);
  }
  if (sanitizedDecision && sanitizedDecision.trim()) {
    const dec = sanitizedDecision.trim();
    lines.push(dec.toLowerCase().startsWith("decision:") ? dec : `Decision: ${dec}`);
  }
  if (sanitizedRationale && sanitizedRationale.trim()) {
    const rat = sanitizedRationale.trim();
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
    title: sanitizedTitle,
    heading: "Decision",
    date: decision.date,
    tags: decision.tags,
    wikilinks: ["[[decisions]]", ...(decision.supersedes || []).map((s) => `[[${s}]]`)],
    content: sanitizedDecision,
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
    rationale: sanitizedRationale,
    rejectedAlternatives: sanitizedRejected,
    embeddingModel: opts.model,
    embedTextVersion,
  };
}

