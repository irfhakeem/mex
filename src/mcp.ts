import * as readline from "node:readline";
import { loadConfig } from "./config";
import { MexEngine } from "./core/engine";
import { parseHarnessTargets } from "./harness/installer";
import type { CompactInput, RecallQuery } from "./types";
import { ProviderEmbedder } from "./vector/embedder";
import { QdrantVectorStore } from "./vector/qdrant";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface JsonRpcResult {
  protocolVersion?: string;
  capabilities?: Record<string, unknown>;
  serverInfo?: { name: string; version: string };
  tools?: McpToolDef[];
  content?: Array<{ type: "text"; text: string }>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: JsonRpcResult;
  error?: {
    code: number;
    message: string;
  };
}

export function createDefaultEngine(
  env: Record<string, string | undefined> = process.env,
  cwd: string = process.cwd()
): MexEngine {
  const cfg = loadConfig(env, cwd);
  const embedder = new ProviderEmbedder({
    provider: cfg.embeddingProvider,
    model: cfg.embeddingModel,
    dimensions: cfg.embeddingDimensions,
    apiKey: cfg.embeddingApiKey,
    ollamaBaseUrl: cfg.ollamaBaseUrl,
  });
  const vectorStore = new QdrantVectorStore({
    url: cfg.qdrantUrl,
    collection: cfg.qdrantCollection,
    apiKey: cfg.qdrantApiKey,
  });
  return new MexEngine({
    cwd: cfg.cwd,
    projectId: cfg.projectId,
    embedder,
    vectorStore,
  });
}

const MEX_TOOLS: McpToolDef[] = [
  {
    name: "mex_init",
    description:
      "Initialize .vault/ directory (00-INDEX.md, decisions.md, sessions/) and multi-harness adapters (omp, pi, claude, antigravity) for current project.",
    inputSchema: {
      type: "object",
      properties: {
        goal: { type: "string", description: "Core project goal" },
        harnesses: {
          type: "string",
          description:
            "Comma-separated harness targets: omp,pi,claude,antigravity or all (default: all)",
        },
      },
    },
  },
  {
    name: "mex_bootstrap",
    description:
      "Tier-1 Session Start: Read .vault/00-INDEX.md, decisions.md, and latest session node.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "mex_compact",
    description:
      "Compact current session into .vault/sessions/ Markdown node and sync chunks into Qdrant. If arguments are omitted, automatically extracts session title, summary, decisions, and touched files from Git and OMP history.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        slug: { type: "string" },
        summary: { type: "string" },
        decisions: { type: "array", items: { type: "string" } },
        open_tasks: { type: "array", items: { type: "string" } },
        tags: { type: "array", items: { type: "string" } },
        files_touched: { type: "array", items: { type: "string" } },
        related_nodes: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "mex_recall",
    description:
      "Tier-2 Semantic + 1-Hop Graph Retrieval: Query Qdrant for project knowledge chunks and linked Obsidian nodes.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        limit: { type: "number" },
      },
    },
  },
  {
    name: "mex_reindex",
    description:
      "Scan all .vault/sessions/*.md files and sync modified chunks (by SHA-256 hash) to Qdrant.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

export async function handleMcpRequest(
  req: JsonRpcRequest,
  engine: MexEngine
): Promise<JsonRpcResponse> {
  const id = req.id ?? null;

  try {
    if (req.method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "mex-mcp", version: "1.0.0" },
        },
      };
    }

    if (req.method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: MEX_TOOLS },
      };
    }

    if (req.method === "tools/call") {
      const params = (req.params || {}) as {
        name?: string;
        arguments?: Record<string, unknown>;
      };
      const args = params.arguments || {};

      if (params.name === "mex_init") {
        const goalArg = typeof args.goal === "string" ? args.goal : undefined;
        const harnessArg =
          typeof args.harnesses === "string" ? args.harnesses : "all";
        const targets =
          harnessArg === "none" ? undefined : parseHarnessTargets(harnessArg);
        const res = await engine.init(goalArg, targets);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          },
        };
      }

      if (params.name === "mex_bootstrap") {
        const res = await engine.bootstrap();
        const formatted = [
          `# MEX Bootstrap (${res.projectId})`,
          "",
          "## 00-INDEX.md",
          res.indexMarkdown,
          "## Latest Session",
          res.latestSession ? res.latestSession.rawMarkdown : "None",
        ].join("\n");
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: formatted }],
          },
        };
      }

      if (params.name === "mex_compact") {
        const hasManualDetails = Boolean(args.title && args.summary);
        const input: Partial<CompactInput> | undefined = hasManualDetails
          ? {
              title: String(args.title),
              slug: String(args.slug || "session"),
              summary: String(args.summary),
              decisions: Array.isArray(args.decisions)
                ? args.decisions.map(String)
                : [],
              open_tasks: Array.isArray(args.open_tasks)
                ? args.open_tasks.map(String)
                : [],
              tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
              files_touched: Array.isArray(args.files_touched)
                ? args.files_touched.map(String)
                : [],
              related_nodes: Array.isArray(args.related_nodes)
                ? args.related_nodes.map(String)
                : [],
            }
          : undefined;

        const res = await engine.compact(input);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    session_id: res.node.meta.session_id,
                    file_path: res.node.filePath,
                    indexed_chunks: res.indexedChunks,
                    skipped_unchanged: res.skippedUnchanged,
                  },
                  null,
                  2
                ),
              },
            ],
          },
        };
      }

      if (params.name === "mex_recall") {
        const query: RecallQuery = {
          query: String(args.query || ""),
          tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
          limit: typeof args.limit === "number" ? args.limit : 5,
        };
        const res = await engine.recall(query);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          },
        };
      }

      if (params.name === "mex_reindex") {
        const res = await engine.reindex();
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          },
        };
      }

      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Unknown tool: ${params.name}` },
      };
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Unsupported method: ${req.method}` },
    };
  } catch (err) {
    return {
      jsonrpc: "2.0",
      id,
      error: {
        code: -32000,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

if (import.meta.main) {
  const engine = createDefaultEngine();
  const rl = readline.createInterface({
    input: process.stdin,
    terminal: false,
  });

  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed) as JsonRpcRequest;
      if (req.id === undefined) return;
      const resp = await handleMcpRequest(req, engine);
      process.stdout.write(`${JSON.stringify(resp)}\n`);
    } catch (err) {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32700,
            message: err instanceof Error ? err.message : "Parse error",
          },
        })}\n`
      );
    }
  });
}
