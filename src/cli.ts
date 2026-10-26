import { MexEngine } from "./core/engine";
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
      "  mex init [goal]",
      "  mex bootstrap",
      "  mex compact <json_payload>",
      "  mex recall <query> [limit]",
      "  mex reindex",
    ].join("\n");
  }

  if (cmd === "init") {
    const goal = rest.join(" ").trim() || undefined;
    const res = await engine.init(goal);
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
