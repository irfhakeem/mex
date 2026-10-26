import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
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

function buildMarkedRulesBlock(projectId: string, mexRootDir: string): string {
  return [
    `## Memory & Context Protocol — MEX (\`${projectId}\`)`,
    "",
    "1. **Tier-1 Session Start (`mex_bootstrap`)**: Read `.vault/00-INDEX.md`, `.vault/decisions.md`, and latest session in `.vault/sessions/` before executing tasks.",
    "2. **Tier-2 Semantic Recall (`mex_recall`)**: Query Qdrant via `mex_recall` (or `bun run " +
      `${mexRootDir}/src/cli.ts recall "<query>"` +
      "`) when checking past architectural rationale.",
    "3. **Session Compaction (`mex_compact`)**: At milestone completion or session end, compact project-only summary, decisions, open tasks, tags, and touched files into `.vault/sessions/` and Qdrant.",
  ].join("\n");
}

function buildSkillMarkdown(mexRootDir: string): string {
  return [
    "---",
    "name: mex",
    'description: "Use for /mex init, /mex compact, /mex recall, /mex bootstrap, or managing Obsidian .vault + Qdrant long-term project memory."',
    "---",
    "",
    "# MEX — Memory & Context Engine Skill",
    "",
    "## Commands",
    `- \`/mex init [goal]\`: Run \`bun run ${mexRootDir}/src/cli.ts init "<goal>"\` to initialize \`.vault/\` and harness adapters (\`omp\`, \`pi\`, \`claude\`, \`antigravity\`).`,
    `- \`/mex bootstrap\`: Run \`bun run ${mexRootDir}/src/cli.ts bootstrap\` to load \`.vault/00-INDEX.md\` + latest session node.`,
    `- \`/mex compact\`: Summarize current session (project-only facts, decisions, open tasks, touched files) and call \`mex_compact\` tool or \`bun run ${mexRootDir}/src/cli.ts compact '<json>'\`.`,
    `- \`/mex recall <query>\`: Call \`mex_recall\` tool or \`bun run ${mexRootDir}/src/cli.ts recall "<query>"\` to search Qdrant + 1-hop Obsidian links.`,
    `- \`/mex reindex\`: Run \`bun run ${mexRootDir}/src/cli.ts reindex\` to sync manual Obsidian edits to Qdrant.`,
    "",
  ].join("\n");
}

function buildOmpPiExtensionCode(mexRootDir: string): string {
  return [
    'import * as fs from "node:fs";',
    'import * as path from "node:path";',
    'import { spawnSync } from "node:child_process";',
    "",
    `const MEX_CLI = ${JSON.stringify(path.join(mexRootDir, "src", "cli.ts"))};`,
    "",
    "function readVaultStatus(cwd: string): { latest: string; bootstrapText: string } | null {",
    '  const indexPath = path.join(cwd, ".vault", "00-INDEX.md");',
    "  if (!fs.existsSync(indexPath)) return null;",
    '  const indexRaw = fs.readFileSync(indexPath, "utf8");',
    "  const match = indexRaw.match(/latest_session:\\s*\"?\\[\\[([^\\]\"]+)\\]\\]\"?/);",
    '  const latestStem = match ? match[1] : "init";',
    '  const latestId = latestStem.split("-").slice(0, 4).join("-") || latestStem;',
    '  let latestSessionRaw = "";',
    '  const sessionFile = path.join(cwd, ".vault", "sessions", `${latestStem}.md`);',
    "  if (fs.existsSync(sessionFile)) {",
    '    latestSessionRaw = fs.readFileSync(sessionFile, "utf8");',
    "  }",
    "  return {",
    "    latest: latestId,",
    '    bootstrapText: `[MEX AUTO-BOOTSTRAP CONTEXT]\\n${indexRaw}\\n${latestSessionRaw}`,',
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
    '  pi.on("session_start", (_event: unknown, ctx: any) => {',
    "    syncStatus(ctx);",
    "  });",
    "",
    '  pi.on("before_agent_start", (event: any, ctx: any) => {',
    "    const cwd = ctx?.cwd || process.cwd();",
    "    const st = readVaultStatus(cwd);",
    "    if (!st) return undefined;",
    "    const base = Array.isArray(event?.systemPrompt) ? event.systemPrompt : [];",
    "    if (base.some((s: string) => typeof s === \"string\" && s.includes(\"[MEX AUTO-BOOTSTRAP CONTEXT]\"))) {",
    "      return undefined;",
    "    }",
    "    return { systemPrompt: [...base, st.bootstrapText] };",
    "  });",
    "",
    '  if (typeof pi.registerCommand === "function") {',
    '    pi.registerCommand("mex", {',
    '      description: "MEX Memory Engine: init, status, bootstrap, recall <query>, reindex",',
    "      handler: (args: string, ctx: any) => {",
    "        const cwd = ctx?.cwd || process.cwd();",
    '        const parts = String(args || "").trim().split(/\\s+/).filter(Boolean);',
    '        const sub = parts[0] || "bootstrap";',
    '        const res = spawnSync("bun", ["run", MEX_CLI, ...parts], { cwd, encoding: "utf8" });',
    "        syncStatus(ctx);",
    '        const out = (res.stdout || res.stderr || `Executed mex ${sub}`).trim();',
    "        ctx?.ui?.notify?.(out.slice(0, 240), res.status === 0 ? \"info\" : \"error\");",
    "      },",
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

  servers.mex = {
    type: "stdio",
    command: "bun",
    args: ["run", path.join(mexRootDir, "src", "mcp.ts")],
    env: {
      EMBEDDING_PROVIDER: process.env.EMBEDDING_PROVIDER || "ollama",
      OLLAMA_BASE_URL: process.env.OLLAMA_BASE_URL || "http://localhost:11434",
      QDRANT_URL: process.env.QDRANT_URL || "http://localhost:6333",
      QDRANT_COLLECTION: process.env.QDRANT_COLLECTION || "mex_knowledge",
    },
  };
  data.mcpServers = servers;
  fs.writeFileSync(mcpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export interface InstallProjectHarnessesOptions {
  cwd: string;
  projectId: string;
  mexRootDir?: string;
  harnesses?: HarnessTarget[];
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
  }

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
}

export interface InstallGlobalMexResult {
  binPath: string;
  globalSkillPath: string;
  ompMcpPath: string;
}

export function installGlobalMex(
  opts: InstallGlobalMexOptions = {}
): InstallGlobalMexResult {
  const homeDir = opts.homeDir || os.homedir();
  const mexRootDir =
    opts.mexRootDir || path.resolve(import.meta.dir, "..", "..");

  // 1. Executable wrapper at ~/.local/bin/mex
  const binDir = path.join(homeDir, ".local", "bin");
  fs.mkdirSync(binDir, { recursive: true });
  const binPath = path.join(binDir, "mex");
  const launcherScript = [
    "#!/usr/bin/env sh",
    `exec bun run "${path.join(mexRootDir, "src", "cli.ts")}" "$@"`,
    "",
  ].join("\n");
  fs.writeFileSync(binPath, launcherScript, { encoding: "utf8", mode: 0o755 });
  fs.chmodSync(binPath, 0o755);

  // 2. Global skill at ~/.agents/skills/mex/SKILL.md
  const globalSkillPath = path.join(
    homeDir,
    ".agents",
    "skills",
    "mex",
    "SKILL.md"
  );
  fs.mkdirSync(path.dirname(globalSkillPath), { recursive: true });
  fs.writeFileSync(globalSkillPath, buildSkillMarkdown(mexRootDir), "utf8");

  // 3. Merge MCP into ~/.omp/agent/mcp.json
  const ompMcpPath = path.join(homeDir, ".omp", "agent", "mcp.json");
  mergeMcpJson(ompMcpPath, mexRootDir);

  return {
    binPath,
    globalSkillPath,
    ompMcpPath,
  };
}
