import type { KnowledgeChunk, RecallHit } from "../types";

export interface RrfOptions {
  dense?: number;
  sparse?: number;
}

/**
 * Tokenize text for BM25 keyword matching.
 * Normalizes to lowercase and preserves exact identifiers (decision IDs, file paths, kebab-case).
 */
export function tokenizeForBm25(text: string): string[] {
  if (!text || typeof text !== "string") {
    return [];
  }
  const lower = text.toLowerCase();
  const rawMatches = lower.match(/[a-z0-9_@]+(?:[-./][a-z0-9_@]+)*/g) || [];
  const tokens: string[] = [];
  for (const raw of rawMatches) {
    const cleaned = raw.replace(/^[^a-z0-9_@]+|[^a-z0-9_@]+$/g, "");
    if (!cleaned || !/[a-z0-9]/.test(cleaned)) continue;
    tokens.push(cleaned);

    if (/[.\-/_]/.test(cleaned)) {
      const parts = cleaned
        .split(/[.\-/_]+/)
        .filter((p) => p.length > 0 && /[a-z0-9]/.test(p));
      for (const p of parts) {
        if (p !== cleaned) {
          tokens.push(p);
        }
      }
    }
  }
  return tokens;
}

/**
 * Computes BM25 score for a document given query tokens.
 * Pure TypeScript implementation with term frequency saturation and document length normalization.
 */
export function computeBm25Score(
  queryTokens: string[],
  docTokens: string[],
  avgDocLength?: number,
  totalDocs?: number,
  docFreq?: number
): number {
  if (queryTokens.length === 0 || docTokens.length === 0) {
    return 0;
  }

  const k1 = 1.2;
  const b = 0.75;
  const docLen = docTokens.length;
  const avgLen =
    avgDocLength !== undefined && avgDocLength > 0
      ? avgDocLength
      : Math.max(docLen, 1);
  const lenNorm = 1 - b + b * (docLen / avgLen);

  let idf = 1.0;
  if (totalDocs !== undefined && docFreq !== undefined) {
    idf = Math.log(
      1 + Math.max(0, totalDocs - docFreq + 0.5) / (docFreq + 0.5)
    );
  }

  const termCounts = new Map<string, number>();
  for (const token of docTokens) {
    termCounts.set(token, (termCounts.get(token) || 0) + 1);
  }

  const uniqueQueryTerms = new Set(queryTokens);
  let totalScore = 0;

  for (const term of uniqueQueryTerms) {
    const f = termCounts.get(term) || 0;
    if (f > 0) {
      const tfComponent = (f * (k1 + 1)) / (f + k1 * lenNorm);
      totalScore += idf * tfComponent;
    }
  }

  return totalScore;
}

/**
 * Reciprocal Rank Fusion (RRF) combines dense vector and sparse keyword result lists.
 * Score = sum_m ( w_m / (k + rank_m) )
 * Defaults to k=60.
 */
export function reciprocalRankFusion<T extends { chunk: { id: string } }>(
  denseHits: T[],
  sparseHits: T[],
  k: number = 60,
  weights?: RrfOptions
): T[] {
  const wDense = weights?.dense ?? 1.0;
  const wSparse = weights?.sparse ?? 1.0;

  interface FusedEntry {
    hit: T;
    rrfScore: number;
    denseRank: number;
    sparseRank: number;
    denseScore: number;
    sparseScore: number;
  }

  const fusedMap = new Map<string, FusedEntry>();

  for (let i = 0; i < denseHits.length; i++) {
    const hit = denseHits[i];
    const rank = i + 1;
    const scoreVal =
      "score" in hit && typeof hit.score === "number" ? hit.score : 0;
    fusedMap.set(hit.chunk.id, {
      hit,
      rrfScore: wDense / (k + rank),
      denseRank: rank,
      sparseRank: Number.POSITIVE_INFINITY,
      denseScore: scoreVal,
      sparseScore: 0,
    });
  }

  for (let i = 0; i < sparseHits.length; i++) {
    const hit = sparseHits[i];
    const rank = i + 1;
    const scoreVal =
      "score" in hit && typeof hit.score === "number" ? hit.score : 0;
    const existing = fusedMap.get(hit.chunk.id);

    if (existing) {
      existing.rrfScore += wSparse / (k + rank);
      existing.sparseRank = rank;
      existing.sparseScore = scoreVal;
      if ("neighborSummaries" in hit && "neighborSummaries" in existing.hit) {
        const extObj = existing.hit as {
          neighborSummaries?: Record<string, string>;
        };
        const hitObj = hit as {
          neighborSummaries?: Record<string, string>;
        };
        extObj.neighborSummaries = {
          ...extObj.neighborSummaries,
          ...hitObj.neighborSummaries,
        };
      }
    } else {
      fusedMap.set(hit.chunk.id, {
        hit,
        rrfScore: wSparse / (k + rank),
        denseRank: Number.POSITIVE_INFINITY,
        sparseRank: rank,
        denseScore: 0,
        sparseScore: scoreVal,
      });
    }
  }

  const entries = Array.from(fusedMap.values());
  entries.sort((a, b) => {
    const diff = b.rrfScore - a.rrfScore;
    if (Math.abs(diff) > 1e-9) {
      return diff;
    }
    // Tie-breaker: prefer item with better sparse rank (exact keyword match)
    if (a.sparseRank !== b.sparseRank) {
      return a.sparseRank - b.sparseRank;
    }
    // Then dense rank
    if (a.denseRank !== b.denseRank) {
      return a.denseRank - b.denseRank;
    }
    return b.sparseScore - a.sparseScore;
  });

  return entries.map((entry) => ({
    ...entry.hit,
    score: entry.rrfScore,
  }));
}

/**
 * Boosts hits containing exact identifier matches found in the query:
 * - Decision IDs (e.g. D-014, D-001)
 * - File paths (e.g. src/lib/utils.ts)
 * - Package names / kebab-case symbols (e.g. shadcn-vue)
 */
export function boostExactIdentifiers(
  query: string,
  hits: RecallHit[]
): RecallHit[] {
  if (!query || hits.length === 0) {
    return hits;
  }

  const decisionIdMatches = query.match(/\b(?:d-\d{2,4}|dec-\d+)\b/gi) || [];
  const normalizedDecisionIds = decisionIdMatches.map((d) => d.toLowerCase());

  const pathMatches =
    query.match(/\b(?:[a-zA-Z0-9_-]+\/)+[a-zA-Z0-9_.-]+\.[a-zA-Z0-9]+\b/g) || [];
  const normalizedPaths = pathMatches.map((p) => p.toLowerCase());

  const fileMatches =
    query.match(/\b[a-zA-Z0-9_.-]+\.(?:ts|js|json|yaml|yml|md|py|go|rs)\b/gi) || [];
  for (const f of fileMatches) {
    const fnLower = f.toLowerCase();
    if (!normalizedPaths.includes(fnLower)) {
      normalizedPaths.push(fnLower);
    }
  }

  const kebabMatches =
    query.match(/\b[a-z0-9]+-[a-z0-9]+(?:-[a-z0-9]+)*\b/gi) || [];
  const normalizedKebabs = kebabMatches
    .map((k) => k.toLowerCase())
    .filter((k) => !normalizedDecisionIds.includes(k) && k.length >= 4);

  if (
    normalizedDecisionIds.length === 0 &&
    normalizedPaths.length === 0 &&
    normalizedKebabs.length === 0
  ) {
    return hits;
  }

  const boosted = hits.map((hit) => {
    let boost = 0;
    const chunk = hit.chunk;
    const hitDecisionId = (hit.decisionId || chunk.decisionId || "").toLowerCase();
    const hitFilePath = (chunk.filePath || "").toLowerCase();
    const hitPaths = (chunk.paths || []).map((p) => p.toLowerCase());
    const hitTags = (chunk.tags || []).map((t) => t.toLowerCase());
    const hitPackages = (chunk.packages || []).map((p) => p.toLowerCase());
    const hitTitle = (chunk.title || "").toLowerCase();
    const hitContent = (chunk.content || "").toLowerCase();

    for (const did of normalizedDecisionIds) {
      if (hitDecisionId === did) {
        boost += 2.0;
      } else if (hitTitle.includes(did) || hitContent.includes(did)) {
        boost += 1.0;
      }
    }

    for (const p of normalizedPaths) {
      if (hitFilePath.includes(p) || hitPaths.some((hp) => hp.includes(p))) {
        boost += 2.0;
      } else if (hitContent.includes(p)) {
        boost += 1.0;
      }
    }

    for (const k of normalizedKebabs) {
      if (hitTags.includes(k) || hitPackages.includes(k)) {
        boost += 1.5;
      } else if (hitTitle.includes(k)) {
        boost += 1.0;
      } else if (hitContent.includes(k)) {
        boost += 0.5;
      }
    }

    if (chunk.status === "superseded" && boost > 0) {
      boost = boost * 0.25;
    }

    return {
      ...hit,
      score: hit.score + boost,
    };
  });

  return boosted.sort((a, b) => b.score - a.score);
}
