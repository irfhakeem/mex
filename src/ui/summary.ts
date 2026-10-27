import * as p from "@clack/prompts";
import pc from "picocolors";
import { figures, shortenPath, symbols } from "./theme";

export interface InitSummaryOptions {
  projectId: string;
  vaultPath: string;
  collection: string;
  dimensions: number;
  provider: string;
  model: string;
  harnesses: string[];
  homeDir?: string;
  isInteractive?: boolean;
}

export function renderInteractiveSummary(opts: InitSummaryOptions): void {
  const harnessesStr =
    opts.harnesses.length > 0 ? opts.harnesses.join(", ") : "none";

  const summaryLines = [
    `${pc.bold("Project:")}     ${opts.projectId}`,
    `${pc.bold("Vault path:")}  ${shortenPath(opts.vaultPath, opts.homeDir)}`,
    `${pc.bold("Collection:")}  ${opts.collection} ${pc.dim(`(${opts.dimensions} dims)`)}`,
    `${pc.bold("Provider:")}    ${opts.provider} ${pc.dim(`(${opts.model})`)}`,
    `${pc.bold("Adapters:")}    ${harnessesStr}`,
  ].join("\n");

  p.note(summaryLines, "Project Summary");

  const nextSteps = [
    `1. Start working with your AI coding agent ${pc.dim("(context will auto-bootstrap)")}`,
    `2. Run ${pc.cyan("mx compact")} when completing milestones to sync memory`,
    `3. Run ${pc.cyan('mx recall "<query>"')} to search prior architectural rationale`,
  ].join("\n");

  p.note(nextSteps, "Next steps");

  p.outro("Done. Happy building!");
}

export function formatNonInteractiveSummary(
  opts: InitSummaryOptions
): string {
  const harnessesStr =
    opts.harnesses.length > 0 ? opts.harnesses.join(", ") : "none";

  return [
    `${symbols.check} Project Initialized Successfully`,
    "",
    `  ${symbols.bullet} Project:         ${opts.projectId}`,
    `  ${symbols.bullet} Knowledge Vault: ${shortenPath(opts.vaultPath, opts.homeDir)} (00-INDEX.md, decisions.md, sessions/)`,
    `  ${symbols.bullet} Collection:      ${opts.collection} (${opts.dimensions} dims)`,
    `  ${symbols.bullet} Provider:        ${opts.provider} (${opts.model})`,
    `  ${symbols.bullet} Harness Adapters: ${harnessesStr}`,
    "",
    "Next steps:",
    "  1. Start working with your AI coding agent (context will auto-bootstrap).",
    "  2. Run `mx compact` when completing milestones to update memory graph.",
    "  3. Run `mx recall <query>` to search past decisions and context.",
  ].join("\n");
}
