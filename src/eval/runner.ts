import * as fs from "node:fs";
import type { MexEngine } from "../core/engine";
import type { RecallHit } from "../types";
import { estimateTokens } from "../vault/layer0";
import { symbols } from "../ui/theme";

export interface GoldenCase {
  id: string;
  query: string;
  must_retrieve: string[];
  must_not_retrieve: string[];
  answer_contains: string[];
}

export interface EvalOptions {
  limit?: number;
  thresholdRecall?: number;
  thresholdMrr?: number;
  thresholdLeak?: number;
  ci?: boolean;
}

export interface CaseEvalResult {
  id: string;
  query: string;
  retrievedIds: string[];
  recallAt5: number;
  rr: number;
  leaked: boolean;
  tokensInjected: number;
  hitCount: number;
}

export interface EvalResult {
  recallAt5: number;
  mrr: number;
  supersededLeakRate: number;
  medianTokensInjected: number;
  passed: boolean;
  totalCases: number;
  leaksCount: number;
  details: CaseEvalResult[];
}

function stripQuotes(str: string): string {
  const trimmed = str.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseYamlValue(raw: string): string | string[] {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed === "[]") return [];
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    const items: string[] = [];
    let cur = "";
    let inQuote: string | null = null;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if ((ch === '"' || ch === "'") && (!inQuote || inQuote === ch)) {
        inQuote = inQuote ? null : ch;
      } else if (ch === "," && !inQuote) {
        items.push(stripQuotes(cur));
        cur = "";
        continue;
      }
      cur += ch;
    }
    if (cur.trim()) {
      items.push(stripQuotes(cur));
    }
    return items;
  }
  return stripQuotes(trimmed);
}

function normalizeGoldenCase(raw: Partial<GoldenCase>): GoldenCase {
  return {
    id: String(raw.id || ""),
    query: String(raw.query || ""),
    must_retrieve: Array.isArray(raw.must_retrieve)
      ? raw.must_retrieve.map(String)
      : raw.must_retrieve
        ? [String(raw.must_retrieve)]
        : [],
    must_not_retrieve: Array.isArray(raw.must_not_retrieve)
      ? raw.must_not_retrieve.map(String)
      : raw.must_not_retrieve
        ? [String(raw.must_not_retrieve)]
        : [],
    answer_contains: Array.isArray(raw.answer_contains)
      ? raw.answer_contains.map(String)
      : raw.answer_contains
        ? [String(raw.answer_contains)]
        : [],
  };
}

export function parseGoldenYaml(content: string): GoldenCase[] {
  const trimmed = content.trim();
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map(normalizeGoldenCase);
      }
    } catch {
      // Fallback to YAML line parser
    }
  }

  const lines = content.split(/\r?\n/);
  const cases: GoldenCase[] = [];
  let currentCase: Partial<GoldenCase> | null = null;
  let currentListKey: "must_retrieve" | "must_not_retrieve" | "answer_contains" | null = null;

  for (let rawLine of lines) {
    const commentIdx = rawLine.indexOf("#");
    const lineWithoutComment = commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine;
    const trimmedLine = lineWithoutComment.trim();
    if (!trimmedLine) continue;

    const isNewItem = /^\s*-\s+/.test(lineWithoutComment);
    const indent = lineWithoutComment.search(/\S/);

    const isCaseItem =
      isNewItem &&
      (indent === 0 ||
        /^\s*-\s+id\s*:/.test(lineWithoutComment) ||
        (indent <= 2 && !currentListKey));

    if (isCaseItem) {
      if (currentCase && currentCase.id) {
        cases.push(normalizeGoldenCase(currentCase));
      }
      currentCase = {};
      currentListKey = null;

      const afterDash = lineWithoutComment.replace(/^\s*-\s*/, "");
      if (!afterDash.trim()) continue;

      const colonIdx = afterDash.indexOf(":");
      if (colonIdx > 0) {
        const k = afterDash.slice(0, colonIdx).trim();
        const v = afterDash.slice(colonIdx + 1).trim();
        if (k === "id") {
          currentCase.id = stripQuotes(v);
          continue;
        }
      }
    }

    if (!currentCase) {
      currentCase = {};
    }

    if (currentListKey && /^\s*-\s+/.test(lineWithoutComment)) {
      const val = stripQuotes(lineWithoutComment.replace(/^\s*-\s*/, ""));
      if (val) {
        (currentCase[currentListKey] as string[]).push(val);
      }
      continue;
    }

    const colonIdx = lineWithoutComment.indexOf(":");
    if (colonIdx > 0) {
      const key = lineWithoutComment.slice(0, colonIdx).trim();
      const valStr = lineWithoutComment.slice(colonIdx + 1).trim();

      if (key === "id") {
        currentListKey = null;
        currentCase.id = stripQuotes(valStr);
      } else if (key === "query") {
        currentListKey = null;
        currentCase.query = stripQuotes(valStr);
      } else if (
        key === "must_retrieve" ||
        key === "must_not_retrieve" ||
        key === "answer_contains"
      ) {
        if (valStr.startsWith("[") || valStr === "[]") {
          currentListKey = null;
          const parsed = parseYamlValue(valStr);
          currentCase[key] = Array.isArray(parsed) ? parsed : [parsed];
        } else if (!valStr) {
          currentListKey = key;
          currentCase[key] = [];
        } else {
          currentListKey = null;
          currentCase[key] = [stripQuotes(valStr)];
        }
      }
    }
  }

  if (currentCase && currentCase.id) {
    cases.push(normalizeGoldenCase(currentCase));
  }

  return cases;
}

export function matchesHit(hit: RecallHit, target: string): boolean {
  const norm = target.trim().toLowerCase();
  if (!norm) return false;
  if (hit.decisionId?.toLowerCase() === norm) return true;
  if (hit.chunk?.decisionId?.toLowerCase() === norm) return true;
  if (hit.chunk?.id?.toLowerCase() === norm) return true;
  if (hit.chunk?.filePath?.toLowerCase().includes(norm)) return true;
  if (hit.chunk?.title?.toLowerCase().includes(norm)) return true;
  if (hit.chunk?.tags?.some((t) => t.toLowerCase() === norm)) return true;
  if (hit.chunk?.wikilinks?.some((w) => w.toLowerCase() === norm)) return true;
  if (hit.chunk?.content?.toLowerCase().includes(norm)) return true;
  return false;
}

export function calculateRecallAtK(hits: RecallHit[], targets: string[]): number {
  if (targets.length === 0) return 1.0;
  const matched = targets.filter((t) => hits.some((h) => matchesHit(h, t)));
  return matched.length / targets.length;
}

export function calculateReciprocalRank(hits: RecallHit[], targets: string[]): number {
  if (targets.length === 0) return hits.length > 0 ? 1.0 : 0.0;
  const firstIndex = hits.findIndex((h) => targets.some((t) => matchesHit(h, t)));
  if (firstIndex >= 0) {
    return 1 / (firstIndex + 1);
  }
  return 0.0;
}

export function checkSupersededLeak(hits: RecallHit[], forbidden: string[]): boolean {
  if (forbidden.length === 0) return false;
  return hits.some((h) =>
    forbidden.some((bad) => {
      const norm = bad.toLowerCase().trim();
      if (h.decisionId?.toLowerCase() === norm) return true;
      if (h.chunk?.decisionId?.toLowerCase() === norm) return true;
      if (h.chunk?.id?.toLowerCase() === norm) return true;
      if (h.chunk?.filePath?.toLowerCase().includes(norm)) return true;
      if (h.chunk?.sourcePath?.toLowerCase().includes(norm)) return true;
      if (h.chunk?.title?.toLowerCase() === norm) return true;
      return false;
    })
  );
}

export function calculateMedian(numbers: number[]): number {
  if (numbers.length === 0) return 0;
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function formatEvalSummary(
  result: EvalResult,
  options?: EvalOptions
): string {
  const thresholdRecall = options?.thresholdRecall ?? 0.85;
  const thresholdMrr = options?.thresholdMrr ?? 0.70;
  const thresholdLeak = options?.thresholdLeak ?? 0.0;

  const recallPct = (result.recallAt5 * 100).toFixed(1);
  const recallThreshPct = (thresholdRecall * 100).toFixed(1);
  const recallOk = result.recallAt5 >= thresholdRecall;

  const mrrFormatted = result.mrr.toFixed(3);
  const mrrThreshFormatted = thresholdMrr.toFixed(3);
  const mrrOk = result.mrr >= thresholdMrr;

  const leakPct = (result.supersededLeakRate * 100).toFixed(1);
  const leakThreshPct = (thresholdLeak * 100).toFixed(1);
  const leakOk = result.supersededLeakRate <= thresholdLeak;

  const headerSymbol = result.passed ? symbols.check : symbols.cross;
  const statusWord = result.passed ? "PASSED" : "FAILED";

  const lines = [
    `${headerSymbol} Retrieval Evaluation (${result.totalCases} cases evaluated) — Status: ${statusWord}`,
    "",
    `  • Recall@5:              ${recallPct}% (threshold: ≥ ${recallThreshPct}%) ${recallOk ? "✔" : "✖"}`,
    `  • MRR:                   ${mrrFormatted} (threshold: ≥ ${mrrThreshFormatted}) ${mrrOk ? "✔" : "✖"}`,
    `  • Superseded Leak Rate:  ${leakPct}% (threshold: ≤ ${leakThreshPct}%, leaks: ${result.leaksCount}) ${leakOk ? "✔" : "✖"}`,
    `  • Median Tokens Injected: ${result.medianTokensInjected} tokens`,
  ];

  if (!result.passed) {
    const failedCases = result.details.filter(
      (d) => d.recallAt5 < 1.0 || d.leaked
    );
    if (failedCases.length > 0) {
      lines.push("", "  Failed / Leaked Cases:");
      for (const fc of failedCases.slice(0, 5)) {
        const issues = [];
        if (fc.recallAt5 < 1.0) issues.push(`Recall: ${(fc.recallAt5 * 100).toFixed(0)}%`);
        if (fc.leaked) issues.push("LEAKED");
        lines.push(`    - [${fc.id}] "${fc.query}": ${issues.join(", ")}`);
      }
      if (failedCases.length > 5) {
        lines.push(`    ... and ${failedCases.length - 5} more`);
      }
    }
  }

  return lines.join("\n");
}

export class GoldenEvalRunner {
  async runEval(
    goldenYamlPathOrCases: string | GoldenCase[],
    engine: MexEngine,
    options?: EvalOptions
  ): Promise<EvalResult> {
    let cases: GoldenCase[];
    if (typeof goldenYamlPathOrCases === "string") {
      if (!fs.existsSync(goldenYamlPathOrCases)) {
        throw new Error(`Golden set file not found: ${goldenYamlPathOrCases}`);
      }
      const raw = fs.readFileSync(goldenYamlPathOrCases, "utf-8");
      cases = parseGoldenYaml(raw);
    } else {
      cases = goldenYamlPathOrCases;
    }

    const limit = options?.limit ?? 5;
    const details: CaseEvalResult[] = [];

    for (const c of cases) {
      const recallRes = await engine.recall({
        query: c.query,
        limit,
      });

      const hits = recallRes.hits || [];
      const retrievedIds = hits
        .map((h) => h.decisionId || h.chunk?.decisionId || h.chunk?.id || "")
        .filter(Boolean);

      const targets =
        c.must_retrieve.length > 0 ? c.must_retrieve : c.answer_contains;

      const caseRecall = calculateRecallAtK(hits.slice(0, 5), targets);
      const rr = calculateReciprocalRank(hits, targets);
      const leaked = checkSupersededLeak(hits, c.must_not_retrieve);

      const tokensInjected = hits.reduce(
        (sum, h) => sum + estimateTokens(h.chunk?.content || ""),
        0
      );

      details.push({
        id: c.id,
        query: c.query,
        retrievedIds,
        recallAt5: caseRecall,
        rr,
        leaked,
        tokensInjected,
        hitCount: hits.length,
      });
    }

    const totalCases = cases.length;
    const totalRecall = details.reduce((sum, d) => sum + d.recallAt5, 0);
    const totalMrr = details.reduce((sum, d) => sum + d.rr, 0);

    const casesWithLeakCheck = cases.filter((c) => c.must_not_retrieve.length > 0);
    const leaksCount = details.filter((d) => d.leaked).length;

    const recallAt5 = totalCases > 0 ? totalRecall / totalCases : 0;
    const mrr = totalCases > 0 ? totalMrr / totalCases : 0;
    const supersededLeakRate =
      casesWithLeakCheck.length > 0 ? leaksCount / casesWithLeakCheck.length : 0;

    const medianTokensInjected = calculateMedian(
      details.map((d) => d.tokensInjected)
    );

    const thresholdRecall = options?.thresholdRecall ?? 0.85;
    const thresholdMrr = options?.thresholdMrr ?? 0.70;
    const thresholdLeak = options?.thresholdLeak ?? 0.0;

    const passed =
      totalCases > 0 &&
      recallAt5 >= thresholdRecall &&
      mrr >= thresholdMrr &&
      supersededLeakRate <= thresholdLeak;

    return {
      recallAt5,
      mrr,
      supersededLeakRate,
      medianTokensInjected,
      passed,
      totalCases,
      leaksCount,
      details,
    };
  }
}
