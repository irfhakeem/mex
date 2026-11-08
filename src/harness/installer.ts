import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getGlobalConfigPath } from "../config";
import type { HarnessTarget } from "../types";
export const ALL_HARNESS_TARGETS: HarnessTarget[] = [
  "omp",
  "pi",
  "claude",
  "antigravity",
];

const START_MARKER = "<!-- MEX:START -->";
const END_MARKER = "<!-- MEX:END -->";

export function parseHarnessTargets(raw?: string): HarnessTarget[] {
  if (!raw || raw.trim() === "" || raw.trim().toLowerCase() === "all") {
    return [...ALL_HARNESS_TARGETS];
  }
  const seen = new Set<HarnessTarget>();
  for (const part of raw.split(",")) {
    const clean = part.trim().toLowerCase();
    if (
      clean === "omp" ||
      clean === "pi" ||
      clean === "claude" ||
      clean === "antigravity"
    ) {
      seen.add(clean);
    }
  }
  return seen.size > 0 ? Array.from(seen) : [...ALL_HARNESS_TARGETS];
}

export function upsertMarkedBlock(
  existingContent: string,
  blockBody: string
): string {
  const wrapped = `${START_MARKER}\n${blockBody.trim()}\n${END_MARKER}`;
  const startIdx = existingContent.indexOf(START_MARKER);
  const endIdx = existingContent.indexOf(END_MARKER);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return (
      existingContent.slice(0, startIdx) +
      wrapped +
      existingContent.slice(endIdx + END_MARKER.length)
    );
  }

  const trimmed = existingContent.trimEnd();
  if (!trimmed) return `${wrapped}\n`;
  return `${trimmed}\n\n${wrapped}\n`;
}
export function removeMarkedBlock(content: string): string {
  const startIdx = content.indexOf(START_MARKER);
  const endIdx = content.indexOf(END_MARKER);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = content.slice(0, startIdx).trimEnd();
    const after = content.slice(endIdx + END_MARKER.length).trimStart();
    if (!before && !after) return "";
    if (!before) return `${after}\n`;
    if (!after) return `${before}\n`;
    return `${before}\n\n${after}\n`;
  }
  return content;
}

export function buildMarkedRulesBlock(projectId: string, mexRootDir: string): string {
  return [
    `## Memory & Context Protocol — MEX (\`${projectId}\`)`,
    "",
    "1. **Tier-1 Session Start (`mex_bootstrap`)**: Read `.vault/00-INDEX.md`, `.vault/decisions.md`, and latest session in `.vault/sessions/` before executing tasks.",
    "2. **Tier-2 Semantic Recall (`mex_recall`)**: Query Qdrant via `mex_recall` (or `mx recall \"<query>\"`) when checking past architectural rationale.",
    "3. **Session Compaction (`mex_compact`)**: At milestone completion or session end, compact project-only summary, decisions, open tasks, tags, and touched files into `.vault/sessions/` and Qdrant (or run `mx compact`).",
  ].join("\n");
}

export function buildSkillMarkdown(mexRootDir: string): string {
  return [
    "---",
    "name: mex",
    'description: "Use for /mx init, /mx compact, /mx recall, /mx bootstrap, /mx config, or managing Obsidian .vault + Qdrant long-term project memory."',
    "---",
    "",
    "# MEX — Memory & Context Engine Skill",
    "",
    "## Commands",
    `- \`/mx init [goal]\`: Run \`bun run ${mexRootDir}/src/cli.ts init "<goal>"\` to initialize \`.vault/\` and harness adapters (\`omp\`, \`pi\`, \`claude\`, \`antigravity\`). (Alias: \`/mex init\`)`,
    `- \`/mx bootstrap\`: Run \`bun run ${mexRootDir}/src/cli.ts bootstrap\` to load \`.vault/00-INDEX.md\` + latest session node.`,
    `- \`/mx compact\`: Compact current session into Obsidian .vault/ and Qdrant. Auto-extracts decisions, summary, and files from Git & OMP history when called without arguments (\`bun run ${mexRootDir}/src/cli.ts compact\`).`,
    `- \`/mx recall <query>\`: Call \`mex_recall\` tool or \`bun run ${mexRootDir}/src/cli.ts recall "<query>"\` to search Qdrant + 1-hop Obsidian links.`,
    `- \`/mx config [path|show]\`: Inspect active configuration paths or resolved settings.`,
    `- \`/mx reindex\`: Run \`bun run ${mexRootDir}/src/cli.ts reindex\` to sync manual Obsidian edits to Qdrant.`,
    "",
    "## Auto-Compaction on Long-Running Sessions",
    "- **Prerequisite**: Project must be initialized with `mx init` (`.vault/00-INDEX.md` exists).",
    "- **Trigger**: When working on long-running tasks, approaching context compaction, or completing milestones, invoke `/mx compact` (or run `mx compact`).",
    "- Zero-argument compaction automatically captures touched files, git commits, and architectural decisions, persisting graph nodes in `.vault/sessions/` and Qdrant before context is pruned.",
    "",
  ].join("\n");
}

export function buildOmpPiExtensionCode(mexRootDir: string): string {
  return [
    'import * as fs from "node:fs";',
    'import * as path from "node:path";',
    'import { spawnSync } from "node:child_process";',
    "",
    `const MEX_CLI = ${JSON.stringify(path.join(mexRootDir, "src", "cli.ts"))};`,
    "",
    "function estimateTokens(text: string): number {",
    "  return Math.ceil(text.length / 4);",
    "}",
    "",
    "function assembleLayer0(stateRaw: string, invariantsRaw: string, budgetTokens = 1500): string {",
    '  const marker = "<!-- [TRUNCATED to fit budget] -->";',
    "  const parts: string[] = [];",
    "  if (stateRaw.trim()) parts.push(stateRaw.trim());",
    "  if (invariantsRaw.trim()) parts.push(invariantsRaw.trim());",
    '  const fullContent = `<mex_layer_0>\\n${parts.join("\\n\\n")}\\n</mex_layer_0>`;',
    "  if (estimateTokens(fullContent) <= budgetTokens) {",
    "    return fullContent;",
    "  }",
    "  const maxChars = budgetTokens * 4;",
    '  const prefix = "<mex_layer_0>\\n";',
    '  const suffix = `\\n\\n${marker}\\n</mex_layer_0>`;',
    "  const available = Math.max(0, maxChars - prefix.length - suffix.length);",
    '  const truncatedBody = parts.join("\\n\\n").slice(0, available);',
    "  return `${prefix}${truncatedBody}${suffix}`;",
    "}",
    "",
    "function fetchLayer0(cwd: string, budgetTokens = 1500): string | null {",
    "  try {",
    '    const res = spawnSync("bun", ["run", MEX_CLI, "bootstrap", "--layer0", "--budget", String(budgetTokens)], {',
    "      cwd,",
    '      encoding: "utf8",',
    "      timeout: 5000,",
    "    });",
    '    if (res.status === 0 && res.stdout && res.stdout.includes("<mex_layer_0>")) {',
    "      return res.stdout.trim();",
    "    }",
    "  } catch {",
    "    // Fall back to direct file read",
    "  }",
    "  return null;",
    "}",
    "",
    "function readVaultStatus(cwd: string): { latest: string; bootstrapText: string; layer0Text: string } | null {",
    '  const vaultDir = path.join(cwd, ".vault");',
    '  const indexPath = path.join(vaultDir, "00-INDEX.md");',
    "  if (!fs.existsSync(indexPath)) return null;",
    '  const indexRaw = fs.readFileSync(indexPath, "utf8");',
    "  const match = indexRaw.match(/latest_session:\\s*\"?\\[\\[([^\\]\"]+)\\]\\]\"?/);",
    '  const latestStem = match ? match[1] : "init";',
    '  const latestId = latestStem.split("-").slice(0, 4).join("-") || latestStem;',
    "  let layer0Text = fetchLayer0(cwd, 1500);",
    "  if (!layer0Text) {",
    '    const statePath = path.join(vaultDir, "STATE.md");',
    '    const invariantsPath = path.join(vaultDir, "INVARIANTS.md");',
    '    let stateRaw = fs.existsSync(statePath) ? fs.readFileSync(statePath, "utf8") : "";',
    "    if (!stateRaw.trim()) {",
    "      stateRaw = indexRaw;",
    "    }",
    '    const invariantsRaw = fs.existsSync(invariantsPath) ? fs.readFileSync(invariantsPath, "utf8") : "";',
    "    layer0Text = assembleLayer0(stateRaw, invariantsRaw, 1500);",
    "  }",
    "  return {",
    "    latest: latestId,",
    "    bootstrapText: layer0Text,",
    "    layer0Text,",
    "  };",
    "}",
    "",
    "export default function mexHarnessExtension(pi: any) {",
    '  if (!pi || typeof pi.on !== "function") return;',
    "",
    "  const syncStatus = (ctx: any) => {",
    "    if (!ctx?.ui?.setStatus) return;",
    "    const cwd = ctx.cwd || process.cwd();",
    "    const st = readVaultStatus(cwd);",
    "    if (!st) {",
    '      ctx.ui.setStatus("mex", undefined);',
    "      return;",
    "    }",
    '    const label = `● 🧠 mex: ${st.latest}`;',
    '    ctx.ui.setStatus("mex", label);',
    "  };",
    "",
    "  const injectLayer0 = (event: any, ctx: any) => {",
    "    const cwd = ctx?.cwd || process.cwd();",
    "    const st = readVaultStatus(cwd);",
    "    if (!st || !st.layer0Text) return undefined;",
    "    const base = Array.isArray(event?.systemPrompt)",
    "      ? event.systemPrompt",
    '      : typeof event?.systemPrompt === "string"',
    "      ? [event.systemPrompt]",
    "      : [];",
    "    if (",
    "      base.some(",
    '        (s: string) => typeof s === "string" && (s.includes("<mex_layer_0>") || s.includes("[MEX AUTO-BOOTSTRAP CONTEXT]"))',
    "      )",
    "    ) {",
    "      return undefined;",
    "    }",
    "    return { systemPrompt: [...base, st.layer0Text] };",
    "  };",
    "",
    '  pi.on("session_start", (event: any, ctx: any) => {',
    "    syncStatus(ctx);",
    "    return injectLayer0(event, ctx);",
    "  });",
    "",
    '  pi.on("before_agent_start", (event: any, ctx: any) => {',
    "    return injectLayer0(event, ctx);",
    "  });",
    "",
    "  const handlePreCompact = (_event: unknown, ctx: any) => {",
    "    const cwd = ctx?.cwd || process.cwd();",
    '    const indexPath = path.join(cwd, ".vault", "00-INDEX.md");',
    "    if (!fs.existsSync(indexPath)) return;",
    "    try {",
    '      spawnSync("bun", ["run", MEX_CLI, "compact", "--from-events"], {',
    "        cwd,",
    '        encoding: "utf8",',
    "        timeout: 15000,",
    "      });",
    "      syncStatus(ctx);",
    "    } catch {",
    "      // Fail soft",
    "    }",
    "  };",
    "",
    '  pi.on("session_compact", handlePreCompact);',
    '  pi.on("pre_compact", handlePreCompact);',
    '  pi.on("pre-compact", handlePreCompact);',
    '  pi.on("pre_summary", handlePreCompact);',
    '  pi.on("pre-summary", handlePreCompact);',
    "",
    '  const commandHandler = (args: string, ctx: any) => {',
    "    const cwd = ctx?.cwd || process.cwd();",
    '    const parts = String(args || "").trim().split(/\\s+/).filter(Boolean);',
    '    const sub = parts[0] || "bootstrap";',
    '    const res = spawnSync("bun", ["run", MEX_CLI, ...parts], { cwd, encoding: "utf8" });',
    "    syncStatus(ctx);",
    '    const out = (res.stdout || res.stderr || `Executed mx ${sub}`).trim();',
    '    ctx?.ui?.notify?.(out.slice(0, 240), res.status === 0 ? "info" : "error");',
    "  };",
    "",
    '  if (typeof pi.registerCommand === "function") {',
    '    pi.registerCommand("mx", {',
    '      description: "MX Memory Engine: init, status, bootstrap, recall <query>, reindex",',
    "      handler: commandHandler,",
    "    });",
    '    pi.registerCommand("mex", {',
    '      description: "MEX Memory Engine (alias for /mx)",',
    "      handler: commandHandler,",
    "    });",
    "  }",
    "}",
    "",
  ].join("\n");
}

function mergeJsonSettingsExtensions(
  settingsPath: string,
  extensionEntry: string
): void {
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  let data: Record<string, unknown> = {};
  if (fs.existsSync(settingsPath)) {
    try {
      data = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as Record<
        string,
        unknown
      >;
    } catch {
      data = {};
    }
  }
  const exts = Array.isArray(data.extensions)
    ? data.extensions.map(String)
    : [];
  if (!exts.includes(extensionEntry)) {
    exts.push(extensionEntry);
  }
  data.extensions = exts;
  fs.writeFileSync(settingsPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}
function mergeMcpJson(mcpPath: string, mexRootDir: string): void {
  fs.mkdirSync(path.dirname(mcpPath), { recursive: true });
  let data: Record<string, unknown> = {};
  if (fs.existsSync(mcpPath)) {
    try {
      data = JSON.parse(fs.readFileSync(mcpPath, "utf8")) as Record<
        string,
        unknown
      >;
    } catch {
      data = {};
    }
  }
  const servers =
    data.mcpServers && typeof data.mcpServers === "object"
      ? (data.mcpServers as Record<string, unknown>)
      : {};

  servers.mx = {
    type: "stdio",
    command: "bun",
    args: ["run", path.join(mexRootDir, "src", "mcp.ts")],
  };
  servers.mex = {
    type: "stdio",
    command: "bun",
    args: ["run", path.join(mexRootDir, "src", "mcp.ts")],
  };
  data.mcpServers = servers;
  fs.writeFileSync(mcpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export interface InstallProjectHarnessesOptions {
  cwd: string;
  projectId: string;
  mexRootDir?: string;
  harnesses?: HarnessTarget[];
  standalone?: boolean;
}
export interface InstallProjectHarnessesResult {
  harnessesInstalled: HarnessTarget[];
  filesWritten: string[];
}

export function installProjectHarnesses(
  opts: InstallProjectHarnessesOptions
): InstallProjectHarnessesResult {
  const mexRootDir =
    opts.mexRootDir || path.resolve(import.meta.dir, "..", "..");
  const harnesses = opts.harnesses ?? ALL_HARNESS_TARGETS;
  const filesWritten: string[] = [];

  const rulesBlock = buildMarkedRulesBlock(opts.projectId, mexRootDir);
  const skillMd = buildSkillMarkdown(mexRootDir);
  const extCode = buildOmpPiExtensionCode(mexRootDir);

  if (opts.standalone) {
    if (harnesses.includes("omp")) {
      const ompSettingsPath = path.join(opts.cwd, ".omp", "settings.json");
      mergeJsonSettingsExtensions(ompSettingsPath, "./extensions/mex");
      filesWritten.push(path.relative(opts.cwd, ompSettingsPath));

      const ompExtPath = path.join(
        opts.cwd,
        ".omp",
        "extensions",
        "mex",
        "index.ts"
      );
      fs.mkdirSync(path.dirname(ompExtPath), { recursive: true });
      fs.writeFileSync(ompExtPath, extCode, "utf8");
      filesWritten.push(path.relative(opts.cwd, ompExtPath));
    }

    if (harnesses.includes("pi")) {
      const piSettingsPath = path.join(opts.cwd, ".pi", "settings.json");
      mergeJsonSettingsExtensions(piSettingsPath, "./extensions/mex");
      filesWritten.push(path.relative(opts.cwd, piSettingsPath));

      const piExtPath = path.join(
        opts.cwd,
        ".pi",
        "extensions",
        "mex",
        "index.ts"
      );
      fs.mkdirSync(path.dirname(piExtPath), { recursive: true });
      fs.writeFileSync(piExtPath, extCode, "utf8");
      filesWritten.push(path.relative(opts.cwd, piExtPath));
    }

    if (harnesses.includes("claude")) {
      const mcpJsonPath = path.join(opts.cwd, ".mcp.json");
      mergeMcpJson(mcpJsonPath, mexRootDir);
      filesWritten.push(path.relative(opts.cwd, mcpJsonPath));

      const claudeCmdPath = path.join(opts.cwd, ".claude", "commands", "mex.md");
      fs.mkdirSync(path.dirname(claudeCmdPath), { recursive: true });
      fs.writeFileSync(claudeCmdPath, skillMd, "utf8");
      filesWritten.push(path.relative(opts.cwd, claudeCmdPath));
    }

    if (harnesses.includes("antigravity")) {
      const skillPath = path.join(
        opts.cwd,
        ".agents",
        "skills",
        "mex",
        "SKILL.md"
      );
      fs.mkdirSync(path.dirname(skillPath), { recursive: true });
      fs.writeFileSync(skillPath, skillMd, "utf8");
      filesWritten.push(path.relative(opts.cwd, skillPath));

      const rulePath = path.join(opts.cwd, ".agents", "rules", "mex.md");
      fs.mkdirSync(path.dirname(rulePath), { recursive: true });
      fs.writeFileSync(rulePath, `${rulesBlock}\n`, "utf8");
      filesWritten.push(path.relative(opts.cwd, rulePath));
    }
  }

  // Always inject rules into CLAUDE.md and AGENTS.md
  const claudeMdPath = path.join(opts.cwd, "CLAUDE.md");
  const existingClaude = fs.existsSync(claudeMdPath)
    ? fs.readFileSync(claudeMdPath, "utf8")
    : "";
  fs.writeFileSync(
    claudeMdPath,
    upsertMarkedBlock(existingClaude, rulesBlock),
    "utf8"
  );
  filesWritten.push(path.relative(opts.cwd, claudeMdPath));

  const agentsMdPath = path.join(opts.cwd, "AGENTS.md");
  const existingAgents = fs.existsSync(agentsMdPath)
    ? fs.readFileSync(agentsMdPath, "utf8")
    : "";
  fs.writeFileSync(
    agentsMdPath,
    upsertMarkedBlock(existingAgents, rulesBlock),
    "utf8"
  );
  filesWritten.push(path.relative(opts.cwd, agentsMdPath));
  // Ensure .vault/.mex-cache.json is ignored in .gitignore
  const gitignorePath = path.join(opts.cwd, ".gitignore");
  const existingIgnore = fs.existsSync(gitignorePath)
    ? fs.readFileSync(gitignorePath, "utf8")
    : "";
  if (!existingIgnore.includes(".vault/.mex-cache.json")) {
    const prefix = existingIgnore.trimEnd();
    const updated = prefix
      ? `${prefix}\n.vault/.mex-cache.json\n`
      : ".vault/.mex-cache.json\n";
    fs.writeFileSync(gitignorePath, updated, "utf8");
    filesWritten.push(".gitignore");
  }

  return {
    harnessesInstalled: harnesses,
    filesWritten,
  };
}

export interface InstallGlobalMexOptions {
  homeDir?: string;
  mexRootDir?: string;
  harnesses?: HarnessTarget[];
}

export interface InstallGlobalMexResult {
  binPath: string;
  globalSkillPath: string;
  ompMcpPath: string;
  globalConfigPath: string;
  configCreated: boolean;
}

export function scaffoldGlobalConfig(
  targetPath?: string
): { path: string; created: boolean } {
  const configPath = targetPath || getGlobalConfigPath();
  if (fs.existsSync(configPath)) {
    return { path: configPath, created: false };
  }
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const template = {
    $schema: "https://raw.githubusercontent.com/irfhakeem/mex/main/mex.schema.json",
    embeddingProvider: "ollama",
    embeddingApiKey: "",
    embeddingModel: "nomic-embed-text",
    embeddingDimensions: 768,
    ollamaBaseUrl: "http://localhost:11434",
    qdrantUrl: "http://localhost:6333",
    qdrantCollection: "mex_knowledge",
  };
  fs.writeFileSync(configPath, `${JSON.stringify(template, null, 2)}\n`, "utf8");
  return { path: configPath, created: true };
}

export function installGlobalMex(
  opts: InstallGlobalMexOptions = {}
): InstallGlobalMexResult {
  const homeDir = opts.homeDir || os.homedir();
  const mexRootDir =
    opts.mexRootDir || path.resolve(import.meta.dir, "..", "..");
  const harnesses = opts.harnesses ?? ALL_HARNESS_TARGETS;

  // 1. Executable wrapper at ~/.local/bin/mx
  const binDir = path.join(homeDir, ".local", "bin");
  fs.mkdirSync(binDir, { recursive: true });
  const binPath = path.join(binDir, "mx");
  const launcherScript = [
    "#!/usr/bin/env sh",
    `exec bun run "${path.join(mexRootDir, "src", "cli.ts")}" "$@"`,
    "",
  ].join("\n");
  fs.writeFileSync(binPath, launcherScript, { encoding: "utf8", mode: 0o755 });
  fs.chmodSync(binPath, 0o755);
  safeRm(path.join(binDir, "mex"));

  // 2. Global skill at ~/.agents/skills/mex/SKILL.md
  const globalSkillPath = path.join(
    homeDir,
    ".agents",
    "skills",
    "mex",
    "SKILL.md"
  );
  if (harnesses.includes("antigravity")) {
    fs.mkdirSync(path.dirname(globalSkillPath), { recursive: true });
    fs.writeFileSync(globalSkillPath, buildSkillMarkdown(mexRootDir), "utf8");
  }

  // 3. Global harness extensions for OMP and Pi
  const extCode = buildOmpPiExtensionCode(mexRootDir);
  if (harnesses.includes("omp")) {
    const ompExtDir = path.join(homeDir, ".omp", "extensions", "mex");
    fs.mkdirSync(ompExtDir, { recursive: true });
    fs.writeFileSync(path.join(ompExtDir, "index.ts"), extCode, "utf8");
    mergeJsonSettingsExtensions(
      path.join(homeDir, ".omp", "settings.json"),
      "./extensions/mex"
    );
  }

  if (harnesses.includes("pi")) {
    const piExtDir = path.join(homeDir, ".pi", "extensions", "mex");
    fs.mkdirSync(piExtDir, { recursive: true });
    fs.writeFileSync(path.join(piExtDir, "index.ts"), extCode, "utf8");
    mergeJsonSettingsExtensions(
      path.join(homeDir, ".pi", "settings.json"),
      "./extensions/mex"
    );
  }

  // 4. Global config scaffold at ~/.config/mx/config.json (or XDG_CONFIG_HOME)
  const globalConfigTarget = getGlobalConfigPath(process.env, homeDir);
  const scaffoldRes = scaffoldGlobalConfig(globalConfigTarget);

  // 5. Merge MCP into ~/.omp/agent/mcp.json
  const ompMcpPath = path.join(homeDir, ".omp", "agent", "mcp.json");
  if (harnesses.includes("omp")) {
    mergeMcpJson(ompMcpPath, mexRootDir);
  }

  return {
    binPath,
    globalSkillPath,
    ompMcpPath,
    globalConfigPath: scaffoldRes.path,
    configCreated: scaffoldRes.created,
  };
}
function safeRm(targetPath: string): boolean {
  if (fs.existsSync(targetPath)) {
    fs.rmSync(targetPath, { recursive: true, force: true });
    return true;
  }
  return false;
}

function unmergeJsonSettingsExtensions(
  settingsPath: string,
  extensionEntry: string
): boolean {
  if (!fs.existsSync(settingsPath)) return false;
  try {
    const data = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as Record<
      string,
      unknown
    >;
    if (Array.isArray(data.extensions)) {
      const filtered = data.extensions.filter((e) => e !== extensionEntry);
      if (filtered.length !== data.extensions.length) {
        data.extensions = filtered;
        fs.writeFileSync(
          settingsPath,
          `${JSON.stringify(data, null, 2)}\n`,
          "utf8"
        );
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function unmergeMcpJson(mcpPath: string, serverName: string = "mex"): boolean {
  if (!fs.existsSync(mcpPath)) return false;
  try {
    const data = JSON.parse(fs.readFileSync(mcpPath, "utf8")) as Record<
      string,
      unknown
    >;
    if (data.mcpServers && typeof data.mcpServers === "object") {
      const servers = data.mcpServers as Record<string, unknown>;
      if (serverName in servers) {
        delete servers[serverName];
        fs.writeFileSync(mcpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function removeLineFromFile(filePath: string, lineToRemove: string): boolean {
  if (!fs.existsSync(filePath)) return false;
  const content = fs.readFileSync(filePath, "utf8");
  const lines = content.split("\n");
  const filtered = lines.filter((l) => l.trim() !== lineToRemove.trim());
  if (filtered.length !== lines.length) {
    fs.writeFileSync(filePath, filtered.join("\n"), "utf8");
    return true;
  }
  return false;
}

export interface UninstallProjectOptions {
  cwd: string;
  purgeVault?: boolean;
  qdrantUrl?: string;
  collection?: string;
}

export interface UninstallProjectResult {
  cleanedItems: string[];
}

export function uninstallProjectHarnesses(
  opts: UninstallProjectOptions
): UninstallProjectResult {
  const cleanedItems: string[] = [];

  // 1. .omp settings and extension
  const ompSettings = path.join(opts.cwd, ".omp", "settings.json");
  if (unmergeJsonSettingsExtensions(ompSettings, "./extensions/mex")) {
    cleanedItems.push(".omp/settings.json (unregistered ./extensions/mex)");
  }
  const ompExtDir = path.join(opts.cwd, ".omp", "extensions", "mex");
  if (safeRm(ompExtDir)) {
    cleanedItems.push(".omp/extensions/mex");
  }

  // 2. .pi settings and extension
  const piSettings = path.join(opts.cwd, ".pi", "settings.json");
  if (unmergeJsonSettingsExtensions(piSettings, "./extensions/mex")) {
    cleanedItems.push(".pi/settings.json (unregistered ./extensions/mex)");
  }
  const piExtDir = path.join(opts.cwd, ".pi", "extensions", "mex");
  if (safeRm(piExtDir)) {
    cleanedItems.push(".pi/extensions/mex");
  }

  // 3. .mcp.json and .claude commands
  const mcpJson = path.join(opts.cwd, ".mcp.json");
  let unmergedProjectMcp = false;
  if (unmergeMcpJson(mcpJson, "mx")) unmergedProjectMcp = true;
  if (unmergeMcpJson(mcpJson, "mex")) unmergedProjectMcp = true;
  if (unmergedProjectMcp) {
    cleanedItems.push(".mcp.json (removed mx/mex server)");
  }
  const claudeCmd = path.join(opts.cwd, ".claude", "commands", "mex.md");
  if (safeRm(claudeCmd)) {
    cleanedItems.push(".claude/commands/mex.md");
  }

  // 4. CLAUDE.md and AGENTS.md marked blocks
  const claudeMd = path.join(opts.cwd, "CLAUDE.md");
  if (fs.existsSync(claudeMd)) {
    const raw = fs.readFileSync(claudeMd, "utf8");
    const stripped = removeMarkedBlock(raw);
    if (stripped !== raw) {
      fs.writeFileSync(claudeMd, stripped, "utf8");
      cleanedItems.push("CLAUDE.md (stripped MEX rules block)");
    }
  }

  const agentsMd = path.join(opts.cwd, "AGENTS.md");
  if (fs.existsSync(agentsMd)) {
    const raw = fs.readFileSync(agentsMd, "utf8");
    const stripped = removeMarkedBlock(raw);
    if (stripped !== raw) {
      fs.writeFileSync(agentsMd, stripped, "utf8");
      cleanedItems.push("AGENTS.md (stripped MEX rules block)");
    }
  }

  // 5. .agents skills and rules
  const agentSkillDir = path.join(opts.cwd, ".agents", "skills", "mex");
  if (safeRm(agentSkillDir)) {
    cleanedItems.push(".agents/skills/mex");
  }
  const agentRule = path.join(opts.cwd, ".agents", "rules", "mex.md");
  if (safeRm(agentRule)) {
    cleanedItems.push(".agents/rules/mex.md");
  }

  // 6. .gitignore cleanup
  const gitignore = path.join(opts.cwd, ".gitignore");
  if (removeLineFromFile(gitignore, ".vault/.mex-cache.json")) {
    cleanedItems.push(".gitignore (removed .vault/.mex-cache.json)");
  }

  // 7. Optional .vault purge & Qdrant collection drop
  if (opts.purgeVault) {
    const vaultDir = path.join(opts.cwd, ".vault");
    let collectionToDrop = opts.collection;
    const mexJsonPath = path.join(vaultDir, "mex.json");
    if (!collectionToDrop && fs.existsSync(mexJsonPath)) {
      try {
        const cfg = JSON.parse(fs.readFileSync(mexJsonPath, "utf8"));
        collectionToDrop = cfg.qdrantCollection;
      } catch {}
    }

    if (collectionToDrop) {
      const qdrantUrl = (
        opts.qdrantUrl ||
        process.env.QDRANT_URL ||
        "http://localhost:6333"
      ).replace(/\/+$/, "");
      try {
        fetch(`${qdrantUrl}/collections/${collectionToDrop}`, {
          method: "DELETE",
        }).catch(() => {});
        cleanedItems.push(`Qdrant collection: ${collectionToDrop} (dropped)`);
      } catch {}
    }

    if (safeRm(vaultDir)) {
      cleanedItems.push(".vault (purged)");
    }
  }

  return { cleanedItems };
}

export interface UninstallGlobalOptions {
  homeDir?: string;
}

export interface UninstallGlobalResult {
  removedPaths: string[];
}

export function uninstallGlobalMex(
  opts: UninstallGlobalOptions = {}
): UninstallGlobalResult {
  const homeDir = opts.homeDir || os.homedir();
  const removedPaths: string[] = [];

  // 1. ~/.local/bin/mx and ~/.local/bin/mex
  const binMx = path.join(homeDir, ".local", "bin", "mx");
  if (safeRm(binMx)) removedPaths.push(binMx);
  const binMex = path.join(homeDir, ".local", "bin", "mex");
  if (safeRm(binMex)) removedPaths.push(binMex);

  // 2. ~/.agents/skills/mx and ~/.agents/skills/mex
  const skillMx = path.join(homeDir, ".agents", "skills", "mx");
  if (safeRm(skillMx)) removedPaths.push(skillMx);
  const skillMex = path.join(homeDir, ".agents", "skills", "mex");
  if (safeRm(skillMex)) removedPaths.push(skillMex);

  // 3. Global extensions
  const ompExt = path.join(homeDir, ".omp", "extensions", "mx");
  if (safeRm(ompExt)) removedPaths.push(ompExt);
  unmergeJsonSettingsExtensions(
    path.join(homeDir, ".omp", "settings.json"),
    "./extensions/mx"
  );

  const piExt = path.join(homeDir, ".pi", "extensions", "mx");
  if (safeRm(piExt)) removedPaths.push(piExt);
  unmergeJsonSettingsExtensions(
    path.join(homeDir, ".pi", "settings.json"),
    "./extensions/mx"
  );

  // 4. Remove mx and mex from ~/.omp/agent/mcp.json
  const ompMcpPath = path.join(homeDir, ".omp", "agent", "mcp.json");
  let unmergedAny = false;
  if (unmergeMcpJson(ompMcpPath, "mx")) unmergedAny = true;
  if (unmergeMcpJson(ompMcpPath, "mex")) unmergedAny = true;
  if (unmergedAny) {
    removedPaths.push(`${ompMcpPath} (removed mx/mex server)`);
  }

  return { removedPaths };
}

export interface UninstallAllOptions {
  cwd?: string;
  homeDir?: string;
  purgeVault?: boolean;
}

export interface UninstallAllResult {
  global: UninstallGlobalResult;
  project?: UninstallProjectResult;
}

export function uninstallAll(
  opts: UninstallAllOptions = {}
): UninstallAllResult {
  const global = uninstallGlobalMex({ homeDir: opts.homeDir });
  const project = opts.cwd
    ? uninstallProjectHarnesses({ cwd: opts.cwd, purgeVault: opts.purgeVault })
    : undefined;

  return { global, project };
}
