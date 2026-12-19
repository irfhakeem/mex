import * as fs from "node:fs";
import * as path from "node:path";
import {
  formatCompactOutput,
  formatConfigPathOutput,
  formatConfigShowOutput,
  formatInitOutput,
  formatInstallOutput,
  formatRecallOutput,
  formatReindexOutput,
  formatUninstallOutput,
} from "./cli/formatters";
import {
  executeInitSteps,
  promptInteractiveInit,
  renderInteractiveSummary,
} from "./ui";
import { getGlobalConfigPath, getProjectConfigPath, loadConfig } from "./config";
import { deriveInitialProjectGoal } from "./cli/wizard";
import {
  installGlobalMex,
  parseHarnessTargets,
  uninstallAll,
  uninstallGlobalMex,
  uninstallProjectHarnesses,
} from "./harness/installer";
import { renderFencedRecallBlock } from "./security/fencing";
import { createDefaultEngine } from "./mcp";
import type {
  CompactInput,
  DecisionStatus,
  EmbeddingProvider,
  QdrantPointType,
} from "./types";
import { VaultMigrator } from "./vault/migration";
import { StateManager } from "./vault/state";
import { verifyAllMilestones } from "./vault/evidence";
import { GoldenEvalRunner, formatEvalSummary } from "./eval/runner";
import { ProposedManager } from "./vault/proposed";
import { runDoctorChecks, runLinter } from "./cli/doctor";
import { SessionRollupManager } from "./vault/rollup";
import { collectProjectStats, formatStatsOutput } from "./cli/stats";
import { exportVault, importVault } from "./cli/backup";
import { createGoldenFixtureEngine } from "../eval/fixture";
export async function runCli(
  argv: string[],
  engine: MexEngine = createDefaultEngine()
): Promise<string> {
  const isJson = argv.includes("--json");
  const filteredArgv = argv.filter((a) => a !== "--json");
  const [cmd, ...rest] = filteredArgv;

  if (cmd === "-v" || cmd === "--version" || cmd === "version") {
    return "mex v1.0.0 — Local GraphRAG Memory & Context Engine (CLI: mx)";
  }

  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    return [
      "mex — Local GraphRAG Memory & Context Engine for AI Coding Agents",
      "",
      "USAGE",
      "  mx <command> [arguments] [options]",
      "",
      "COMMANDS",
      "  install                      One-time global setup (~/.local/bin/mx, global skill, OMP MCP)",
      "  init [options]               Initialize project memory .vault/ (interactive wizard in TTY)",
      "  bootstrap [--budget <n>]     Tier-1 session start: assemble Layer 0 (STATE + INVARIANTS) and recall pointers under budget",
      "  compact [--from-events]      Tier-2 session end: auto-compact via Git/events, or pass title/JSON",
      "  recall <query> [limit]       Tier-2 recall: semantic search in Qdrant with 1-hop Obsidian links",
      "  recall --path <file>         Path-scoped recall: match active decisions and gotchas for file",
      "  reindex                      Scan .vault/sessions/ and re-embed modified chunks via SHA-256 cache",
      "  uninstall [options]          Clean and remove MEX from system and/or current project repository",
      "  config [path|show]           Inspect active configuration paths or resolved settings",
      "  migrate [--dry-run]          Upgrade .vault/ to Schema 2 (STATE.md, decisions/, events/, schema_version 2)",
      "  state verify                 Verify evidence for all milestones in STATE.md",
      "  eval [options]               Evaluate retrieval against golden set (Recall@5, MRR, Leak Rate)",
      "",
      "  --collection <name>          Custom Qdrant collection name (default: mex_<project_id>)",
      "  --provider <name>            Embedding provider: ollama (default) | openai | gemini",
      "  --model <name>               Embedding model name",
      "  --dims <number>              Embedding vector dimensions (e.g. 768, 1536)",
      "  --api-key <key>              API key for cloud embedding provider",
      "  --standalone                 Scaffold local .mcp.json and harness adapters into project",
      "  --harness <targets>          Harnesses for --standalone: omp,pi,claude,antigravity or all",
      "  --no-harness                 Initialize .vault/ only without standalone harness adapters",
      "  -y, --yes                    Bypass interactive wizard (uses directory name as goal)",
      "  --global                     Uninstall machine-wide setup only (~/.local/bin/mx, global skill, OMP MCP)",
      "  --project                    Uninstall current project rules and vault only",
      "  --purge-vault                Also remove .vault/ directory and Qdrant collection on uninstall",
      "  --all                        Clean both machine-wide setup and current project (default for uninstall)",
      "  --json                       Output structured JSON instead of formatted text",
      "  -h, --help                   Display this help message",
      "  -v, --version                Display version information",
      "",
      "EXAMPLES",
      "  # 1. One-time setup on your machine",
      "  mx install",
      "",
      "  # 2. Initialize in your project repository",
      "  mx init                                           # Interactive setup wizard",
      "  mx init -y                                        # Auto-initialize with directory name as goal",
      "  mx init --collection custom_gateway               # Specify custom Qdrant collection",
      "  mx init --standalone                              # Scaffold local .mcp.json into repository",
      "",
      "  # 3. Start working: load project goal and latest session context",
      "  mx bootstrap",
      "",
      "  # 4. Search prior architectural decisions and bug fixes",
      '  mx recall "JWT refresh token rotation strategy" 5',
      "",
      "  # 5. Checkpoint session automatically (extracts Git commits, diffs, and recaps)",
      "  mx compact",
      '  mx compact "JWT Auth & Rate Limiting"',
      "",
      "  # 6. View or verify active configuration",
      "  mx config path",
      "  mx config show",
      "",
      "  # 7. Clean and remove MEX from machine and/or project",
      "  mx uninstall --all --purge-vault",
      "",
      "ENVIRONMENT VARIABLES",
      "  EMBEDDING_PROVIDER           \"ollama\" (default) | \"openai\" | \"gemini\"",
      "  OLLAMA_BASE_URL              Local Ollama endpoint (default: http://localhost:11434)",
      "  EMBEDDING_API_KEY            API key for online providers (OpenAI or Gemini)",
      "  QDRANT_URL                   Qdrant REST endpoint (default: http://localhost:6333)",
      "  QDRANT_COLLECTION            Qdrant collection name (default: mex_knowledge)",
      "  MEX_PROJECT_ID               Project identifier (defaults to directory name)",
    ].join("\n");
  }

  if (cmd === "install") {
    let harnessRaw: string | undefined;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i];
      if (arg === "--harness" || arg === "-h") {
        harnessRaw = rest[i + 1];
        i += 1;
      } else if (arg.startsWith("--harness=")) {
        harnessRaw = arg.slice("--harness=".length);
      }
    }
    const harnesses = harnessRaw ? parseHarnessTargets(harnessRaw) : undefined;
    const res = installGlobalMex({ harnesses });
    return isJson ? JSON.stringify(res, null, 2) : formatInstallOutput(res);
  }

  if (cmd === "uninstall") {
    const isGlobalOnly = rest.includes("--global");
    const isProjectOnly = rest.includes("--project");
    const purgeVault = rest.includes("--purge-vault");

    if (isGlobalOnly) {
      const res = uninstallGlobalMex();
      return isJson
        ? JSON.stringify(res, null, 2)
        : formatUninstallOutput({ global: res });
    }
    if (isProjectOnly) {
      const res = uninstallProjectHarnesses({
        cwd: engine.vault.cwd,
        purgeVault,
      });
      return isJson
        ? JSON.stringify(res, null, 2)
        : formatUninstallOutput({ project: res });
    }

    const res = uninstallAll({
      cwd: engine.vault.cwd,
      purgeVault,
    });
    return isJson
      ? JSON.stringify(res, null, 2)
      : formatUninstallOutput({ global: res.global, project: res.project });
  }

  if (cmd === "init") {
    let harnessRaw: string | undefined = "all";
    let isStandalone = false;
    let isYes = false;
    let customCollection: string | undefined = undefined;
    let customProvider: string | undefined = undefined;
    let customModel: string | undefined = undefined;
    let customDims: number | undefined = undefined;
    let customApiKey: string | undefined = undefined;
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
      } else if (arg === "--standalone") {
        isStandalone = true;
      } else if (arg === "-y" || arg === "--yes") {
        isYes = true;
      } else if (arg === "--collection" || arg === "-c") {
        customCollection = rest[i + 1];
        i += 1;
      } else if (arg.startsWith("--collection=")) {
        customCollection = arg.slice("--collection=".length);
      } else if (arg === "--provider" || arg === "-p") {
        customProvider = rest[i + 1];
        i += 1;
      } else if (arg.startsWith("--provider=")) {
        customProvider = arg.slice("--provider=".length);
      } else if (arg === "--model" || arg === "-m") {
        customModel = rest[i + 1];
        i += 1;
      } else if (arg.startsWith("--model=")) {
        customModel = arg.slice("--model=".length);
      } else if (arg === "--dims" || arg === "--dimensions") {
        const parsed = Number.parseInt(rest[i + 1] || "", 10);
        if (Number.isFinite(parsed) && parsed > 0) customDims = parsed;
        i += 1;
      } else if (arg.startsWith("--dims=") || arg.startsWith("--dimensions=")) {
        const raw = arg.split("=")[1];
        const parsed = Number.parseInt(raw || "", 10);
        if (Number.isFinite(parsed) && parsed > 0) customDims = parsed;
      } else if (arg === "--api-key" || arg === "-k") {
        customApiKey = rest[i + 1];
        i += 1;
      } else if (arg.startsWith("--api-key=")) {
        customApiKey = arg.slice("--api-key=".length);
      } else {
        goalParts.push(arg);
      }
    }

    const derived = deriveInitialProjectGoal(engine.vault.cwd);
    const goal =
      goalParts.join(" ").trim() ||
      (isYes ? `[UNCONFIRMED] ${derived.goal}` : derived.goal);
    const harnesses =
      harnessRaw === "none" ? undefined : parseHarnessTargets(harnessRaw);

    const isInteractive =
      process.stdin.isTTY &&
      !isYes &&
      !isJson &&
      !process.env.CI;

    if (isInteractive) {
      const globalConfig = loadConfig(process.env, engine.vault.cwd);
      const answers = await promptInteractiveInit({
        cwd: engine.vault.cwd,
        defaultProjectId: engine.projectId,
        initialGoal: goalParts.length > 0 ? goal : undefined,
        initialCollection: customCollection,
        initialProvider:
          customProvider === "openai" ||
          customProvider === "gemini" ||
          customProvider === "ollama"
            ? customProvider
            : undefined,
        initialModel: customModel,
        initialDimensions: customDims,
        initialApiKey: customApiKey,
        globalConfig,
      });

      let initResult:
        | {
            vaultPath: string;
            indexPath: string;
            harnessesInstalled?: string[];
            filesWritten?: string[];
          }
        | undefined;

      await executeInitSteps([
        {
          name: "Created knowledge vault",
          run: async () => {
            initResult = await engine.init(answers.goal, harnesses, {
              standalone: isStandalone,
              collection: answers.collection,
              provider: answers.provider,
              model: answers.model,
              dimensions: answers.dimensions,
              apiKey: answers.apiKey,
            });
            return ".vault/";
          },
        },
        {
          name: "Configured Qdrant collection",
          run: async () => {
            return `${answers.collection} (${answers.dimensions} dims)`;
          },
        },
        {
          name: "Installed harness rules",
          run: async () => {
            return "AGENTS.md, CLAUDE.md";
          },
        },
      ], true);

      renderInteractiveSummary({
        projectId: engine.projectId,
        vaultPath: initResult?.vaultPath || ".vault",
        collection: answers.collection,
        dimensions: answers.dimensions,
        provider: answers.provider,
        model: answers.model,
        harnesses: initResult?.harnessesInstalled || [],
      });
      return "";
    }

    const globalConfig = loadConfig(process.env, engine.vault.cwd);
    const rawP = (
      customProvider ||
      globalConfig.embeddingProvider ||
      "ollama"
    ).toLowerCase();
    const resolvedProvider: EmbeddingProvider =
      rawP === "openai" ? "openai" : rawP === "gemini" ? "gemini" : "ollama";
    const resolvedApiKey =
      customApiKey || process.env.EMBEDDING_API_KEY || globalConfig.embeddingApiKey;

    // If non-interactive and online provider requires API key, fail with helpful message
    if (resolvedProvider !== "ollama" && !resolvedApiKey?.trim()) {
      throw new Error(
        `Missing required API key for provider "${resolvedProvider}". Pass --api-key <key>, set EMBEDDING_API_KEY in environment, or run mx init interactively in a TTY.`
      );
    }

    const defaultDims = resolvedProvider === "openai" ? 1536 : 768;
    const defaultModel =
      resolvedProvider === "openai"
        ? "text-embedding-3-small"
        : resolvedProvider === "gemini"
          ? "text-embedding-004"
          : "nomic-embed-text";

    const res = await engine.init(goal, harnesses, {
      standalone: isStandalone,
      collection: customCollection,
      provider: resolvedProvider,
      model: customModel || defaultModel,
      dimensions: customDims || defaultDims,
      apiKey: resolvedApiKey,
    });
    return isJson
      ? JSON.stringify(res, null, 2)
      : formatInitOutput(res, engine.projectId);
  }

  if (cmd === "bootstrap") {
    const budgetIdx = rest.findIndex((r) => r === "--budget");
    const rawBudget =
      budgetIdx !== -1 && rest[budgetIdx + 1]
        ? Number.parseInt(rest[budgetIdx + 1], 10)
        : 1500;
    const budget =
      Number.isFinite(rawBudget) && rawBudget > 0 ? rawBudget : 1500;

    if (rest.includes("--layer0") || rest.includes("--l0")) {
      const l0 = await engine.bootstrapLayer0({ budgetTokens: budget });
      return isJson ? JSON.stringify(l0, null, 2) : l0.content;
    }

    const res = await engine.bootstrap({ budgetTokens: budget });
    if (isJson) {
      const jsonRes = {
        projectId: res.projectId,
        content: res.content ?? "",
        tokenCount: res.tokenCount ?? 0,
        pointers: res.pointers ?? [],
        ...res,
      };
      return JSON.stringify(jsonRes, null, 2);
    }

    if (res.content) {
      return res.content;
    }

    return [
      `# MEX Bootstrap (${res.projectId})`,
      "",
      res.indexMarkdown,
    ].join("\n");
  }

  if (cmd === "compact") {
    const filteredRest = rest.filter((arg) => arg !== "--from-events");
    const rawJson = filteredRest.join(" ").trim();
    let parsed: Partial<CompactInput> | undefined = undefined;
    if (rawJson) {
      try {
        parsed = JSON.parse(rawJson) as CompactInput;
      } catch {
        parsed = { title: rawJson, summary: rawJson };
      }
    }
    const res = await engine.compact(parsed);
    return isJson
      ? JSON.stringify(
          {
            session_id: res.node.meta.session_id,
            file_path: res.node.filePath,
            indexed_chunks: res.indexedChunks,
            skipped_unchanged: res.skippedUnchanged,
          },
          null,
          2
        )
      : formatCompactOutput({
          sessionId: res.node.meta.session_id,
          filePath: res.node.filePath,
          indexedChunks: res.indexedChunks,
          skippedUnchanged: res.skippedUnchanged,
        });
  }

  if (cmd === "recall") {
    const paths: string[] = [];
    let budgetTokens: number | undefined;
    let force = false;
    let hybrid: boolean | undefined = undefined;
    let type: QdrantPointType | undefined;
    let status: DecisionStatus | "all" | undefined;
    let since: string | undefined;
    let includeSuperseded = false;
    let fenced = false;
    const positional: string[] = [];

    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i];
      if (arg === "--path" || arg === "-p") {
        if (rest[i + 1]) {
          paths.push(rest[i + 1]);
          i += 1;
        }
      } else if (arg.startsWith("--path=")) {
        paths.push(arg.slice("--path=".length));
      } else if (arg === "--budget") {
        const val = Number.parseInt(rest[i + 1] || "", 10);
        if (Number.isFinite(val) && val > 0) budgetTokens = val;
        i += 1;
      } else if (arg.startsWith("--budget=")) {
        const val = Number.parseInt(arg.slice("--budget=".length), 10);
        if (Number.isFinite(val) && val > 0) budgetTokens = val;
      } else if (arg === "--type" || arg === "-t") {
        if (rest[i + 1]) {
          type = rest[i + 1] as QdrantPointType;
          i += 1;
        }
      } else if (arg.startsWith("--type=")) {
        type = arg.slice("--type=".length) as QdrantPointType;
      } else if (arg === "--status" || arg === "-s") {
        if (rest[i + 1]) {
          status = rest[i + 1] as DecisionStatus | "all";
          i += 1;
        }
      } else if (arg.startsWith("--status=")) {
        status = arg.slice("--status=".length) as DecisionStatus | "all";
      } else if (arg === "--since") {
        if (rest[i + 1]) {
          since = rest[i + 1];
          i += 1;
        }
      } else if (arg.startsWith("--since=")) {
        since = arg.slice("--since=".length);
      } else if (arg === "--include-superseded") {
        includeSuperseded = true;
      } else if (arg === "--force") {
        force = true;
      } else if (arg === "--fenced") {
        fenced = true;
      } else if (arg === "--no-hybrid" || arg === "--dense") {
        hybrid = false;
      } else if (arg === "--hybrid") {
        hybrid = true;
      } else if (!arg.startsWith("-")) {
        positional.push(arg);
      }
    }

    if (paths.length > 0 && positional.length === 0) {
      const res = await engine.recallByPaths(paths, {
        budgetTokens,
        force,
        includeAllStatuses: includeSuperseded || status === "all",
      });
      if (isJson) return JSON.stringify(res, null, 2);
      if (fenced) return renderFencedRecallBlock(res);
      return formatRecallOutput(res, paths.join(", "));
    }

    const query = positional[0] || "";
    const limit = positional[1] ? Number.parseInt(positional[1], 10) : 5;
    const res = await engine.recall({
      query,
      limit,
      hybrid,
      type,
      status,
      path: paths[0],
      since,
      budget: budgetTokens,
      includeSuperseded,
    });
    if (isJson) return JSON.stringify(res, null, 2);
    if (fenced) return renderFencedRecallBlock(res);
    return formatRecallOutput(res, query);
  }

  if (cmd === "reindex") {
    const res = await engine.reindex();
    return isJson ? JSON.stringify(res, null, 2) : formatReindexOutput(res);
  }

  if (cmd === "config") {
    const sub = rest[0] || "show";
    const cwd = engine.vault?.cwd || process.cwd();
    const globalPath = getGlobalConfigPath();
    const projectPath = getProjectConfigPath(cwd);

    if (sub === "path") {
      const payload = {
        globalConfig: {
          path: globalPath,
          exists: fs.existsSync(globalPath),
        },
        projectConfig: {
          path: projectPath,
          exists: fs.existsSync(projectPath),
        },
      };
      return isJson
        ? JSON.stringify(payload, null, 2)
        : formatConfigPathOutput(payload);
    }

    if (sub === "show") {
      const resolved = loadConfig(process.env, cwd);
      return isJson
        ? JSON.stringify(resolved, null, 2)
        : formatConfigShowOutput(resolved);
    }
    throw new Error(
      `Unknown config action: ${sub}. Supported: mx config path | mx config show`
    );
  }
  if (cmd === "migrate") {
    const dryRun = rest.includes("--dry-run");
    const cwd = engine.vault?.cwd || process.cwd();
    const migrator = new VaultMigrator(cwd);
    const check = await migrator.checkMigrationNeeded();

    if (!check.needed) {
      const payload = {
        needed: false,
        currentVersion: check.currentVersion,
        targetVersion: check.targetVersion,
        migratedFiles: [],
        actions: [],
      };
      return isJson
        ? JSON.stringify(payload, null, 2)
        : "✔ Vault is already up to date (Schema 2). No migration needed.";
    }

    const res = await migrator.migrate({ dryRun });
    const payload = {
      needed: true,
      dryRun,
      currentVersion: check.currentVersion,
      targetVersion: check.targetVersion,
      migratedFiles: res.migratedFiles,
      actions: res.actions,
    };

    if (isJson) {
      return JSON.stringify(payload, null, 2);
    }

    if (dryRun) {
      const lines = [
        "[Dry run] Vault migration to Schema 2 planned:",
        "  • Actions:",
        ...res.actions.map((a) => `    - ${a}`),
      ];
      if (res.migratedFiles.length > 0) {
        lines.push("  • Planned files:");
        lines.push(...res.migratedFiles.map((f) => `    - ${f}`));
      }
      lines.push("", "Run `mx migrate` without --dry-run to apply changes.");
      return lines.join("\n");
    }

    const lines = [
      "✔ Vault migration to Schema 2 completed successfully:",
      "  • Actions:",
      ...res.actions.map((a) => `    - ${a}`),
    ];
    if (res.migratedFiles.length > 0) {
      lines.push("  • Migrated files:");
      lines.push(...res.migratedFiles.map((f) => `    - ${f}`));
    }
    return lines.join("\n");
  }
  if (cmd === "state") {
    const sub = rest[0];
    if (sub !== "verify") {
      throw new Error(
        `Unknown state action: ${sub || ""}. Supported: mx state verify`
      );
    }
    const cwd = engine.vault?.cwd || process.cwd();
    const stateManager =
      engine.vault?.stateManager || new StateManager(cwd);
    const state = await stateManager.getState();
    const verification = await verifyAllMilestones(state, cwd);

    if (isJson) {
      return JSON.stringify(verification, null, 2);
    }

    if (verification.allValid) {
      const lines = [
        `✔ All milestones verified (${verification.results.length}/${verification.results.length} valid):`,
        ...verification.results.map((r) => {
          const ev = r.milestone.evidence ? ` (evidence: ${r.milestone.evidence})` : "";
          return `  ✔ [${r.milestone.status}] ${r.milestone.id}: ${r.milestone.title}${ev}`;
        }),
      ];
      return lines.join("\n");
    }

    const invalidCount = verification.results.filter((r) => !r.valid).length;
    const lines = [
      `✖ State verification failed (${invalidCount}/${verification.results.length} milestone(s) invalid):`,
      ...verification.results.map((r) => {
        const ev = r.milestone.evidence ? ` (evidence: ${r.milestone.evidence})` : "";
        if (r.valid) {
          return `  ✔ [${r.milestone.status}] ${r.milestone.id}: ${r.milestone.title}${ev}`;
        }
        return `  ✖ [${r.milestone.status}] ${r.milestone.id}: ${r.milestone.title}${ev} - ${r.reason || "Invalid evidence"}`;
      }),
    ];
    return lines.join("\n");
  }
  if (cmd === "eval") {
    const isCi = rest.includes("--ci");
    const getOpt = (flag: string): string | undefined => {
      const idx = rest.indexOf(flag);
      return idx >= 0 && idx + 1 < rest.length ? rest[idx + 1] : undefined;
    };

    const thresholdRecallStr = getOpt("--threshold-recall");
    const thresholdMrrStr = getOpt("--threshold-mrr");
    const thresholdLeakStr = getOpt("--threshold-leak");
    const fileOpt = getOpt("--file");
    const limitStr = getOpt("--limit");

    const thresholdRecall =
      thresholdRecallStr !== undefined ? parseFloat(thresholdRecallStr) : 0.85;
    const thresholdMrr =
      thresholdMrrStr !== undefined ? parseFloat(thresholdMrrStr) : 0.7;
    const thresholdLeak =
      thresholdLeakStr !== undefined ? parseFloat(thresholdLeakStr) : 0.0;
    const limit = limitStr !== undefined ? parseInt(limitStr, 10) : 5;

    const positionalFile = rest.find(
      (arg) =>
        !arg.startsWith("--") &&
        (arg.endsWith(".yaml") || arg.endsWith(".yml"))
    );
    const cwd = engine.vault?.cwd || process.cwd();
    let goldenPath =
      fileOpt || positionalFile || path.join(cwd, "eval", "golden.yaml");
    if (!path.isAbsolute(goldenPath) && !fs.existsSync(goldenPath)) {
      goldenPath = path.resolve(cwd, goldenPath);
    }

    const runner = new GoldenEvalRunner();
    const evalEngine =
      isCi || rest.includes("--fixture")
        ? await createGoldenFixtureEngine()
        : engine;
    const result = await runner.runEval(goldenPath, evalEngine, {
      thresholdRecall,
      thresholdMrr,
      thresholdLeak,
      limit,
      ci: isCi,
    });

    if (isCi && !result.passed) {
      process.exitCode = 1;
    }

    if (isJson) {
      return JSON.stringify(result, null, 2);
    }

    return formatEvalSummary(result, {
      thresholdRecall,
      thresholdMrr,
      thresholdLeak,
    });
  }
  if (cmd === "review") {
    const cwd = engine.vault?.cwd || process.cwd();
    const pm = new ProposedManager(cwd);
    const acceptIdx = rest.findIndex((r) => r === "--accept");
    const rejectIdx = rest.findIndex((r) => r === "--reject");

    if (acceptIdx !== -1) {
      const id = rest[acceptIdx + 1];
      if (!id) throw new Error("Missing ID for --accept");
      const accepted = await pm.accept(id);
      return isJson
        ? JSON.stringify({ success: true, action: "accepted", decision: accepted }, null, 2)
        : `✔ Accepted proposed decision "${id}" (${accepted.title}) into active decisions.`;
    }

    if (rejectIdx !== -1) {
      const id = rest[rejectIdx + 1];
      if (!id) throw new Error("Missing ID for --reject");
      await pm.reject(id);
      return isJson
        ? JSON.stringify({ success: true, action: "rejected", id }, null, 2)
        : `✔ Rejected proposed decision "${id}".`;
    }

    const proposed = await pm.listProposed();
    if (isJson) {
      return JSON.stringify({ count: proposed.length, items: proposed }, null, 2);
    }

    if (proposed.length === 0) {
      return "No pending proposed decisions in .vault/proposed/";
    }

    const lines = [`Proposed Decisions Inbox (${proposed.length} pending):`, ""];
    for (const item of proposed) {
      lines.push(`• [${item.draft.decisionId || item.file}] ${item.draft.title || "Untitled"}`);
      lines.push(`  Confidence: ${((item.confidence || 0) * 100).toFixed(0)}%`);
      if (item.draft.decision) lines.push(`  Decision: ${item.draft.decision}`);
      lines.push(`  Accept: mx review --accept ${item.draft.decisionId || item.file.replace(/\.md$/, "")}`);
      lines.push("");
    }
    return lines.join("\n").trimEnd();
  }
  if (cmd === "doctor") {
    const cwd = engine.vault?.cwd || process.cwd();
    const report = await runDoctorChecks(cwd);
    if (!report.passed) {
      process.exitCode = 1;
    }
    if (isJson) {
      return JSON.stringify(report, null, 2);
    }
    const lines = [
      report.passed ? "✔ mx doctor: all checks passed." : "✖ mx doctor: issues detected.",
      `  Checks executed: ${report.checksRan}`,
    ];
    if (report.failures.length > 0) {
      lines.push("", "Failures:");
      for (const f of report.failures) {
        lines.push(`  • [${f.check}] ${f.message}`);
      }
    }
    if (report.warnings.length > 0) {
      lines.push("", "Warnings:");
      for (const w of report.warnings) {
        lines.push(`  • [${w.check}] ${w.message}`);
      }
    }
    return lines.join("\n");
  }

  if (cmd === "lint") {
    const cwd = engine.vault?.cwd || process.cwd();
    const report = await runLinter(cwd);
    if (!report.valid) {
      process.exitCode = 1;
    }
    if (isJson) {
      return JSON.stringify(report, null, 2);
    }
    const lines = [
      report.valid ? "✔ mx lint: all schema checks passed." : "✖ mx lint: violations found.",
    ];
    if (report.errors.length > 0) {
      lines.push("", "Errors:");
      for (const e of report.errors) {
        lines.push(`  • ${e}`);
      }
    }
    if (report.warnings.length > 0) {
      lines.push("", "Warnings:");
      for (const w of report.warnings) {
        lines.push(`  • ${w}`);
      }
    }
    return lines.join("\n");
  }
  if (cmd === "rollup") {
    const cwd = engine.vault?.cwd || process.cwd();
    const rm = new SessionRollupManager(cwd);
    const keepIdx = rest.findIndex((r) => r === "--keep");
    const rawKeep = keepIdx !== -1 && rest[keepIdx + 1] ? Number.parseInt(rest[keepIdx + 1], 10) : 5;
    const keepRecent = Number.isFinite(rawKeep) && rawKeep > 0 ? rawKeep : 5;
    const res = await rm.rollup({ keepRecent });
    if (isJson) {
      return JSON.stringify(res, null, 2);
    }
    if (res.archivedSessions.length === 0) {
      return `No sessions needed rollup (kept ${res.keptSessions.length} sessions).`;
    }
    return [
      `✔ Rolled up ${res.archivedSessions.length} sessions into milestone ${res.milestoneId}.`,
      `  Milestone file: ${res.milestonePath}`,
      `  Kept ${res.keptSessions.length} active session nodes in .vault/sessions/.`,
      `  00-INDEX.md updated.`,
    ].join("\n");
  }
  if (cmd === "stats") {
    const cwd = engine.vault?.cwd || process.cwd();
    const stats = await collectProjectStats(cwd);
    return isJson ? JSON.stringify(stats, null, 2) : formatStatsOutput(stats);
  }
  if (cmd === "export") {
    const cwd = engine.vault?.cwd || process.cwd();
    const outIdx = rest.findIndex((r) => r === "--out");
    const outPath = outIdx !== -1 ? rest[outIdx + 1] : undefined;
    const res = await exportVault(cwd, outPath);
    if (isJson) {
      return JSON.stringify(res, null, 2);
    }
    return [
      `✔ Exported vault (${res.fileCount} files, ${(res.sizeBytes / 1024).toFixed(1)} KB).`,
      `  Archive: ${res.archivePath}`,
    ].join("\n");
  }

  if (cmd === "import") {
    const cwd = engine.vault?.cwd || process.cwd();
    const inIdx = rest.findIndex((r) => r === "--in");
    const inPath = inIdx !== -1 ? rest[inIdx + 1] : rest[0];
    if (!inPath) {
      throw new Error("Missing archive path for import. Usage: mx import --in <archive.tar.gz>");
    }
    const overwrite = rest.includes("--overwrite");
    const res = await importVault(cwd, inPath, { overwrite });
    if (isJson) {
      return JSON.stringify(res, null, 2);
    }
    return [
      `✔ Imported vault into ${res.extractedPath} (${res.fileCount} files restored).`,
    ].join("\n");
  }

  throw new Error(`Unknown command: ${cmd}`);
}

if (import.meta.main) {
  runCli(process.argv.slice(2))
    .then((out) => {
      console.log(out);
      if (process.exitCode) {
        process.exit(process.exitCode);
      }
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
