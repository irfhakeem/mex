import type { Layer0Options, Layer0Result, ProjectState } from "../types";
import { parseStateMarkdown, serializeStateMarkdown } from "./state";

export const LAYER_0_START_TAG = "<mex_layer_0>";
export const LAYER_0_END_TAG = "</mex_layer_0>";
export const LAYER_0_TRUNCATION_MARKER = "<!-- [TRUNCATED to fit budget] -->";
export const DEFAULT_LAYER_0_BUDGET_TOKENS = 1500;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function assembleLayer0(
  stateMarkdown: string,
  invariantsMarkdown: string,
  options?: Layer0Options
): Layer0Result {
  const budgetTokens = options?.budgetTokens ?? DEFAULT_LAYER_0_BUDGET_TOKENS;

  const buildOutput = (
    state: string,
    inv: string,
    isTruncated: boolean
  ): { content: string; tokenCount: number } => {
    const parts: string[] = [];
    if (state.trim()) parts.push(state.trim());
    if (inv.trim()) parts.push(inv.trim());
    if (isTruncated) parts.push(LAYER_0_TRUNCATION_MARKER);
    const content = `${LAYER_0_START_TAG}\n${parts.join("\n\n")}\n${LAYER_0_END_TAG}`;
    return {
      content,
      tokenCount: estimateTokens(content),
    };
  };

  // 1. Try full content without truncation
  const full = buildOutput(stateMarkdown, invariantsMarkdown, false);
  if (full.tokenCount <= budgetTokens) {
    return { ...full, truncated: false };
  }

  // 2. Progressive truncation of lowest priority sections in ProjectState
  let currentState: ProjectState | null = null;
  let stateCopy: ProjectState | null = null;
  try {
    if (stateMarkdown.trim()) {
      currentState = parseStateMarkdown(stateMarkdown);
      stateCopy = { ...currentState };
    }
  } catch {
    currentState = null;
    stateCopy = null;
  }

  if (currentState && stateCopy) {
    const drops = [
      () => {
        stateCopy!.openQuestions = [];
      },
      () => {
        stateCopy!.milestones = [];
      },
      () => {
        stateCopy!.inFlight = [];
      },
      () => {
        stateCopy!.blockers = [];
      },
      () => {
        stateCopy!.nonGoals = [];
      },
    ];

    for (const drop of drops) {
      drop();
      const candidateStateMd = serializeStateMarkdown(stateCopy);
      const attempt = buildOutput(candidateStateMd, invariantsMarkdown, true);
      if (attempt.tokenCount <= budgetTokens) {
        return { ...attempt, truncated: true };
      }
    }
  }

  // 3. Fallback: hard slice character budget to guarantee tokenCount <= budgetTokens
  const maxChars = budgetTokens * 4;
  const prefix = `${LAYER_0_START_TAG}\n`;
  const suffix = `\n\n${LAYER_0_TRUNCATION_MARKER}\n${LAYER_0_END_TAG}`;
  const availableChars = Math.max(0, maxChars - prefix.length - suffix.length);

  const baseState =
    stateCopy && currentState
      ? serializeStateMarkdown(stateCopy)
      : stateMarkdown.trim();
  const combinedRaw = [baseState, invariantsMarkdown.trim()]
    .filter(Boolean)
    .join("\n\n");
  const truncatedBody = combinedRaw.slice(0, availableChars);
  const content = `${prefix}${truncatedBody}${suffix}`;
  return {
    content,
    tokenCount: estimateTokens(content),
    truncated: true,
  };
}

export const DEFAULT_BOOTSTRAP_POINTERS: string[] = [
  'mx recall "<topic>" — Search past decisions, gotchas, and rationale',
  'mx recall --path <file> — Path-scoped recall for active decisions and gotchas',
];

export interface AssembleBootstrapOptions {
  budgetTokens?: number;
  pointers?: string[];
}

export interface AssembleBootstrapResult {
  content: string;
  tokenCount: number;
  pointers: string[];
  truncated?: boolean;
}

export function assembleBootstrap(
  projectId: string,
  stateMarkdown: string,
  invariantsMarkdown: string,
  options?: AssembleBootstrapOptions
): AssembleBootstrapResult {
  const budgetTokens = options?.budgetTokens ?? DEFAULT_LAYER_0_BUDGET_TOKENS;
  const pointers = options?.pointers ?? DEFAULT_BOOTSTRAP_POINTERS;

  const buildOutput = (
    state: string,
    inv: string,
    isTruncated: boolean
  ): { content: string; tokenCount: number } => {
    const parts: string[] = [
      `# MEX Bootstrap (${projectId})`,
      "",
      "# STATE",
    ];
    if (state.trim()) {
      parts.push(state.trim());
    }
    if (inv.trim()) {
      parts.push("", "# INVARIANTS", inv.trim());
    }
    parts.push(
      "",
      "## How to recall more context:",
      ...pointers.map((p) => `- ${p}`)
    );
    if (isTruncated) {
      parts.push("", LAYER_0_TRUNCATION_MARKER);
    }
    const content = parts.join("\n");
    return {
      content,
      tokenCount: estimateTokens(content),
    };
  };

  // 1. Try full content without truncation
  const full = buildOutput(stateMarkdown, invariantsMarkdown, false);
  if (full.tokenCount <= budgetTokens) {
    return { ...full, pointers, truncated: false };
  }

  // 2. Progressive truncation of lowest priority sections in ProjectState
  let currentState: ProjectState | null = null;
  let stateCopy: ProjectState | null = null;
  try {
    if (stateMarkdown.trim()) {
      currentState = parseStateMarkdown(stateMarkdown);
      stateCopy = { ...currentState };
    }
  } catch {
    currentState = null;
    stateCopy = null;
  }

  if (currentState && stateCopy) {
    const drops = [
      () => {
        stateCopy!.openQuestions = [];
      },
      () => {
        stateCopy!.milestones = [];
      },
      () => {
        stateCopy!.inFlight = [];
      },
      () => {
        stateCopy!.blockers = [];
      },
      () => {
        stateCopy!.nonGoals = [];
      },
    ];

    for (const drop of drops) {
      drop();
      const candidateStateMd = serializeStateMarkdown(stateCopy);
      const attempt = buildOutput(candidateStateMd, invariantsMarkdown, true);
      if (attempt.tokenCount <= budgetTokens) {
        return { ...attempt, pointers, truncated: true };
      }
    }
  }

  // 3. Fallback: hard slice character budget to guarantee tokenCount <= budgetTokens
  const maxChars = budgetTokens * 4;
  const prefix = `# MEX Bootstrap (${projectId})\n\n# STATE\n`;
  const suffix = `\n\n## How to recall more context:\n${pointers.map((p) => `- ${p}`).join("\n")}\n\n${LAYER_0_TRUNCATION_MARKER}`;
  const availableChars = Math.max(0, maxChars - prefix.length - suffix.length);

  const baseState =
    stateCopy && currentState
      ? serializeStateMarkdown(stateCopy)
      : stateMarkdown.trim();
  const combinedRaw = [baseState, invariantsMarkdown.trim()]
    .filter(Boolean)
    .join("\n\n");
  const truncatedBody = combinedRaw.slice(0, availableChars);
  const content = `${prefix}${truncatedBody}${suffix}`;
  return {
    content,
    tokenCount: estimateTokens(content),
    pointers,
    truncated: true,
  };
}
