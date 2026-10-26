import { MexEngine } from "./core/engine";
import {
  installGlobalMex,
  parseHarnessTargets,
  uninstallAll,
  uninstallGlobalMex,
  uninstallProjectHarnesses,
} from "./harness/installer";
import { createDefaultEngine } from "./mcp";
import type { CompactInput } from "./types";
export async function runCli(
  argv: string[],
  engine: MexEngine = createDefaultEngine()
): Promise<string> {
  const [cmd, ...rest] = argv;

  if (cmd === "-v" || cmd === "--version" || cmd === "version") {
    return "mex v1.0.0 — Local GraphRAG Memory & Context Engine";
  }

  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    return [
      "mex — Local GraphRAG Memory & Context Engine for AI Coding Agents",
      "",
      "USAGE",
      "  mex <command> [arguments] [options]",
      "",
      "COMMANDS",
      "  install                      One-time global setup (~/.local/bin/mex, global skill, OMP MCP)",
      "  init [goal]                  Initialize .vault/ and scaffold harness adapters for current project",
      "  bootstrap                    Tier-1 session start: load project goal, decisions, and latest session",
      "  compact <json_payload>       Tier-2 session end: save Markdown node, link graph, and sync to Qdrant",
      "  recall <query> [limit]       Tier-2 recall: semantic search in Qdrant with 1-hop Obsidian links",
      "  reindex                      Scan .vault/sessions/ and re-embed modified chunks via SHA-256 cache",
      "  uninstall [options]          Clean and remove MEX from system and/or current project repository",
      "",
      "OPTIONS",
      "  --harness <targets>          Harnesses to scaffold: omp,pi,claude,antigravity or all (default: all)",
      "  --no-harness                 Initialize .vault/ only without scaffolding harness adapters",
      "  --global                     Uninstall machine-wide setup only (~/.local/bin/mex, global skill, OMP MCP)",
      "  --project                    Uninstall current project harness adapters and markers only",
      "  --purge-vault                Also remove .vault/ directory during project uninstall",
      "  --all                        Clean both machine-wide setup and current project (default for uninstall)",
      "  -h, --help                   Display this help message",
      "  -v, --version                Display version information",
      "",
      "EXAMPLES",
      "  # Global setup (run once on machine)",
      "  mex install",
      "",
      "  # Initialize in your project repository",
      '  mex init "Build high-throughput payment gateway"',
      '  mex init "Microservices API" --harness omp,claude',
      "",
      "  # Start session: load project context and last session state",
      "  mex bootstrap",
      "",
      "  # Recall past architectural decisions and bug fixes",
      '  mex recall "JWT refresh token rotation strategy" 5',
      "",
      "  # Compact working session at milestone completion",
      "  mex compact '{\"title\":\"JWT Auth\",\"slug\":\"jwt\",\"summary\":\"Added JWT middleware\",\"decisions\":[\"Use HS256\"],\"open_tasks\":[],\"tags\":[\"auth\"],\"files_touched\":[\"src/auth.ts\"]}'",
      "",
      "  # Clean and remove MEX completely from machine and current project",
      "  mex uninstall --all --purge-vault",
      "",
      "ENVIRONMENT VARIABLES",
      "  EMBEDDING_PROVIDER           \"ollama\" (default) | \"openai\" | \"gemini\"",
      "  OLLAMA_BASE_URL              Local Ollama endpoint (default: http://localhost:11434)",
      "  EMBEDDING_API_KEY            API key for online providers (OpenAI or Gemini)",
      "  QDRANT_URL                   Qdrant REST endpoint (default: http://localhost:6333)",
      "  QDRANT_COLLECTION            Qdrant collection name (default: mex_knowledge)",
      "  MEX_PROJECT_ID               Project identifier (defaults to directory name)",
      "",
      "LEARN MORE",
      "  Documentation & Guides: README.md",
    ].join("\n");
  }

  if (cmd === "install") {
    const res = installGlobalMex();
    return JSON.stringify(res, null, 2);
  }

  if (cmd === "uninstall") {
    const isGlobalOnly = rest.includes("--global");
    const isProjectOnly = rest.includes("--project");
    const purgeVault = rest.includes("--purge-vault");

    if (isGlobalOnly) {
      const res = uninstallGlobalMex();
      return JSON.stringify(res, null, 2);
    }
    if (isProjectOnly) {
      const res = uninstallProjectHarnesses({
        cwd: engine.vault.cwd,
        purgeVault,
      });
      return JSON.stringify(res, null, 2);
    }

    const res = uninstallAll({
      cwd: engine.vault.cwd,
      purgeVault,
    });
    return JSON.stringify(res, null, 2);
  }

  if (cmd === "init") {
    let harnessRaw: string | undefined = "all";
    const goalParts: string[] = [];

    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i];
      if (arg === "--harness" || arg === "-h") {
        harnessRaw = rest[i + 1] || "all";
        i += 1;
      } else if (arg.startsWith("--harness=")) {
        harnessRaw = arg.slice("--harness=".length);
      } else if (arg === "--no-harness") {
        harnessRaw = "none";
      } else {
        goalParts.push(arg);
      }
    }

    const goal = goalParts.join(" ").trim() || undefined;
    const harnesses =
      harnessRaw === "none" ? undefined : parseHarnessTargets(harnessRaw);
    const res = await engine.init(goal, harnesses);
    return JSON.stringify(res, null, 2);
  }

  if (cmd === "bootstrap") {
    const res = await engine.bootstrap();
    return [
      `# MEX Bootstrap (${res.projectId})`,
      "",
      res.indexMarkdown,
      res.latestSession ? res.latestSession.rawMarkdown : "",
    ].join("\n");
  }

  if (cmd === "compact") {
    const rawJson = rest.join(" ").trim();
    let parsed: Partial<CompactInput> | undefined = undefined;
    if (rawJson) {
      try {
        parsed = JSON.parse(rawJson) as CompactInput;
      } catch {
        parsed = { title: rawJson, summary: rawJson };
      }
    }
    const res = await engine.compact(parsed);
    return JSON.stringify(
      {
        session_id: res.node.meta.session_id,
        file_path: res.node.filePath,
        indexed_chunks: res.indexedChunks,
        skipped_unchanged: res.skippedUnchanged,
      },
      null,
      2
    );
  }

  if (cmd === "recall") {
    const query = rest[0] || "";
    const limit = rest[1] ? Number.parseInt(rest[1], 10) : 5;
    const res = await engine.recall({ query, limit });
    return JSON.stringify(res, null, 2);
  }

  if (cmd === "reindex") {
    const res = await engine.reindex();
    return JSON.stringify(res, null, 2);
  }

  throw new Error(`Unknown command: ${cmd}`);
}

if (import.meta.main) {
  runCli(process.argv.slice(2))
    .then((out) => {
      console.log(out);
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
