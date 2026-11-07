import * as os from "node:os";
import type { InstallGlobalMexResult } from "../harness/installer";
import type { MexConfig, RecallResult } from "../types";
import { maskSecret, shortenPath, symbols } from "../ui/theme";

export { maskSecret, shortenPath };

export function formatInstallOutput(
  res: InstallGlobalMexResult,
  homeDir: string = os.homedir()
): string {
  const configStatus = res.configCreated ? "created new" : "existing preserved";
  return [
    `${symbols.check} MEX Global Setup Completed`,
    "",
    `  • CLI Binary:      ${shortenPath(res.binPath, homeDir)}`,
    `  • Global Skill:    ${shortenPath(res.globalSkillPath, homeDir)}`,
    `  • Global Config:   ${shortenPath(res.globalConfigPath, homeDir)} (${configStatus})`,
    `  • MCP Server:      ${shortenPath(res.ompMcpPath, homeDir)} (registered mx & mex)`,
    "",
    "Ready to use! Run `mx init` inside any project directory to initialize.",
  ].join("\n");
}

export interface InitResultPayload {
  vaultPath: string;
  indexPath: string;
  harnessesInstalled?: string[];
  filesWritten?: string[];
}

export function formatInitOutput(
  res: InitResultPayload,
  projectId: string,
  homeDir: string = os.homedir()
): string {
  const harnesses =
    res.harnessesInstalled && res.harnessesInstalled.length > 0
      ? res.harnessesInstalled.join(", ")
      : "none";

  return [
    `${symbols.check} Project Initialized Successfully`,
    "",
    `  • Project:         ${projectId}`,
    `  • Knowledge Vault: ${shortenPath(res.vaultPath, homeDir)} (00-INDEX.md, decisions.md, sessions/)`,
    `  • Harness Adapters: ${harnesses}`,
    "",
    "Next steps:",
    "  1. Start working with your AI coding agent (context will auto-bootstrap).",
    "  2. Run `mx compact` when completing milestones to update memory graph.",
  ].join("\n");
}

export interface CompactResultPayload {
  sessionId: string;
  filePath: string;
  indexedChunks: number;
  skippedUnchanged: number;
}

export function formatCompactOutput(
  res: CompactResultPayload,
  homeDir: string = os.homedir()
): string {
  return [
    `${symbols.check} Session Compacted Successfully`,
    "",
    `  • Session ID:      ${res.sessionId}`,
    `  • File:            ${shortenPath(res.filePath, homeDir)}`,
    `  • Vectors:         ${res.indexedChunks} indexed, ${res.skippedUnchanged} skipped`,
    "  • Graph:           Synced to Qdrant & 00-INDEX.md",
  ].join("\n");
}

export function formatRecallOutput(res: RecallResult, query: string): string {
  if (!res.hits || res.hits.length === 0) {
    return [
      `${symbols.diamond} Recall Results for "${query}"`,
      "",
      "  No relevant memories found in vector memory for this project.",
    ].join("\n");
  }

  const lines = [
    `${symbols.diamond} Recall Results for "${query}" (Found ${res.hits.length} relevant memories)`,
    "",
  ];

  res.hits.forEach((hit, idx) => {
    const scoreFormatted = hit.score.toFixed(2);
    lines.push(
      `${idx + 1}. [${scoreFormatted}] ${hit.chunk.title} (${hit.chunk.sessionId}) — Section: ${hit.chunk.heading}`
    );
    lines.push(`   ${hit.chunk.content.replace(/\n+/g, " ").slice(0, 160)}`);
    const citations: string[] = [];
    if (hit.chunk.filePath) {
      citations.push(`source_path: ${hit.chunk.filePath}`);
    }
    const decId = hit.decisionId || hit.chunk.decisionId;
    if (decId) {
      citations.push(`decision_id: ${decId}`);
    }
    if (hit.chunk.status && hit.chunk.status !== "none") {
      citations.push(`status: ${hit.chunk.status}`);
    }
    if (citations.length > 0) {
      lines.push(`   Citation: ${citations.join(" | ")}`);
    }
    if (hit.chunk.wikilinks && hit.chunk.wikilinks.length > 0) {
      lines.push(`   Linked: ${hit.chunk.wikilinks.slice(0, 4).join(", ")}`);
    }
    lines.push("");
  });

  return lines.join("\n").trimEnd();
}

export function formatReindexOutput(res: {
  sessionsScanned: number;
  indexedChunks: number;
  skippedUnchanged: number;
}): string {
  return [
    `${symbols.check} Reindex Completed`,
    "",
    `  • Scanned:          ${res.sessionsScanned} sessions scanned`,
    `  • Vectors:          ${res.indexedChunks} updated, ${res.skippedUnchanged} skipped unchanged`,
    "  • Hash Cache:       Synced in .vault/.mex-cache.json",
  ].join("\n");
}

export interface ConfigPathsPayload {
  globalConfig: { path: string; exists: boolean };
  projectConfig: { path: string; exists: boolean };
}

export function formatConfigPathOutput(
  paths: ConfigPathsPayload,
  homeDir: string = os.homedir()
): string {
  const globalStatus = paths.globalConfig.exists ? "[found]" : "[not found]";
  const projectStatus = paths.projectConfig.exists ? "[found]" : "[not found]";

  return [
    `${symbols.diamond} Configuration Paths`,
    "",
    `  • Global Config:     ${shortenPath(paths.globalConfig.path, homeDir)} ${globalStatus}`,
    `  • Project Config:    ${shortenPath(paths.projectConfig.path, homeDir)} ${projectStatus}`,
  ].join("\n");
}

export function formatConfigShowOutput(
  cfg: MexConfig,
  homeDir: string = os.homedir()
): string {
  const maskedKey = maskSecret(cfg.embeddingApiKey);
  const maskedQdrantKey = maskSecret(cfg.qdrantApiKey);
  return [
    `${symbols.diamond} Active Configuration (${cfg.projectId})`,
    "",
    `  • Embedding Provider: ${cfg.embeddingProvider} (${cfg.embeddingMode})`,
    `  • Embedding Model:    ${cfg.embeddingModel} (${cfg.embeddingDimensions} dims)`,
    `  • API Key:            ${maskedKey}`,
    `  • Qdrant Endpoint:    ${cfg.qdrantUrl} (collection: ${cfg.qdrantCollection})`,
    `  • Qdrant API Key:     ${maskedQdrantKey}`,
    `  • Ollama Base URL:    ${cfg.ollamaBaseUrl}`,
    `  • Working Directory:  ${shortenPath(cfg.cwd, homeDir)}`,
  ].join("\n");
}

export interface UninstallResultPayload {
  global?: { removedPaths: string[] };
  project?: { cleanedItems: string[] };
}

export function formatUninstallOutput(
  res: UninstallResultPayload,
  homeDir: string = os.homedir()
): string {
  const lines = [`${symbols.check} Uninstallation Completed`, ""];

  if (res.global && res.global.removedPaths.length > 0) {
    lines.push("  • Global Components Cleaned:");
    for (const p of res.global.removedPaths) {
      lines.push(`    - ${shortenPath(p, homeDir)}`);
    }
  }

  if (res.project && res.project.cleanedItems.length > 0) {
    lines.push("  • Project Components Cleaned:");
    for (const item of res.project.cleanedItems) {
      lines.push(`    - ${item}`);
    }
  }

  if (lines.length === 2) {
    lines.push("  No MEX components found to remove.");
  }

  return lines.join("\n");
}
