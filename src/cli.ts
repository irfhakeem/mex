import { MexEngine } from "./core/engine";
import { installGlobalMex, parseHarnessTargets } from "./harness/installer";
import { createDefaultEngine } from "./mcp";
import type { CompactInput } from "./types";

export async function runCli(
  argv: string[],
  engine: MexEngine = createDefaultEngine()
): Promise<string> {
  const [cmd, ...rest] = argv;

  if (!cmd || cmd === "help" || cmd === "--help") {
    return [
      "mex — Local GraphRAG Memory & Context Engine",
      "Commands:",
      "  mex install                                         # One-time global setup (~/.local/bin/mex, ~/.agents/skills/mex, ~/.omp/agent/mcp.json)",
      "  mex init [goal] [--harness omp,pi,claude,antigravity] # Initialize .vault/ + harness adapters in current project",
      "  mex bootstrap                                       # Load 00-INDEX.md + latest session",
      "  mex compact <json_payload>                          # Compact session to Obsidian .vault/ + Qdrant",
      "  mex recall <query> [limit]                          # Semantic search in Qdrant + 1-hop wikilinks",
      "  mex reindex                                         # Sync modified .vault/ chunks to Qdrant",
    ].join("\n");
  }

  if (cmd === "install") {
    const res = installGlobalMex();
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
    const rawJson = rest.join(" ");
    const parsed = JSON.parse(rawJson) as CompactInput;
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
