import * as readline from "node:readline";
import { loadConfig } from "./config";
import { MexEngine } from "./core/engine";
import { parseHarnessTargets } from "./harness/installer";
import type { CompactInput, RecallQuery } from "./types";
import { ProviderEmbedder } from "./vector/embedder";
import { EventLogManager } from "./vault/events";
import { QdrantVectorStore } from "./vector/qdrant";
import { SqliteVectorStore } from "./vector/sqlite-store";
import * as path from "node:path";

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
  const vectorStore =
    cfg.vectorBackend === "qdrant"
      ? new QdrantVectorStore({
          url: cfg.qdrantUrl,
          collection: cfg.qdrantCollection,
          apiKey: cfg.qdrantApiKey,
        })
      : new SqliteVectorStore(path.join(cfg.cwd, ".vault", "vector.db"));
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
  {
    name: "record_decision",
    description:
      "Record an architectural or technical decision in real-time mid-session.",
    inputSchema: {
      type: "object",
      required: ["decisionId", "title", "decision", "rationale"],
      properties: {
        decisionId: { type: "string", description: "Unique decision identifier (e.g. D-020)" },
        title: { type: "string", description: "Short title of decision" },
        decision: { type: "string", description: "The decision made" },
        rationale: { type: "string", description: "Rationale/justification for decision" },
        paths: { type: "array", items: { type: "string" }, description: "Impacted file paths" },
        tags: { type: "array", items: { type: "string" }, description: "Tags/categories" },
        status: { type: "string", enum: ["active", "proposed", "superseded", "deprecated"] },
        supersedes: { type: "array", items: { type: "string" } },
        sessionId: { type: "string" },
        eventId: { type: "string" },
      },
    },
  },
  {
    name: "update_task",
    description:
      "Update task or milestone status and progress evidence mid-session.",
    inputSchema: {
      type: "object",
      required: ["taskId", "status"],
      properties: {
        taskId: { type: "string", description: "Task or milestone ID" },
        status: { type: "string", enum: ["todo", "doing", "done", "blocked"] },
        evidence: { type: "string", description: "Verification or progress evidence" },
        sessionId: { type: "string" },
        eventId: { type: "string" },
      },
    },
  },
  {
    name: "add_gotcha",
    description:
      "Record a trap, edge case, or gotcha with solution and paths mid-session.",
    inputSchema: {
      type: "object",
      required: ["title", "issue", "solution"],
      properties: {
        title: { type: "string", description: "Gotcha title" },
        issue: { type: "string", description: "The trap or problem encountered" },
        solution: { type: "string", description: "Solution or workaround" },
        paths: { type: "array", items: { type: "string" }, description: "Relevant paths" },
        sessionId: { type: "string" },
        eventId: { type: "string" },
      },
    },
  },
  {
    name: "set_next_action",
    description:
      "Set the immediate next action for the current session or handoff.",
    inputSchema: {
      type: "object",
      required: ["nextAction"],
      properties: {
        nextAction: { type: "string", description: "Actionable next step" },
        sessionId: { type: "string" },
        eventId: { type: "string" },
      },
    },
  },
  {
    name: "attach_evidence",
    description:
      "Attach commit SHA and test command evidence to a task or decision target.",
    inputSchema: {
      type: "object",
      required: ["targetId"],
      properties: {
        targetId: { type: "string", description: "Task or decision identifier" },
        commitSha: { type: "string", description: "Git commit SHA" },
        testCommand: { type: "string", description: "Command executed to verify" },
        evidence: { type: "string", description: "Freeform evidence text" },
        sessionId: { type: "string" },
        eventId: { type: "string" },
      },
    },
  },
  {
    name: "propose_invariant",
    description:
      "Propose a project rule or invariant constraint to be enforced.",
    inputSchema: {
      type: "object",
      required: ["rule"],
      properties: {
        rule: { type: "string", description: "Invariant rule description" },
        category: {
          type: "string",
          enum: ["convention", "architecture", "security", "gotcha"],
          description: "Invariant category",
        },
        checkCmd: { type: "string", description: "Verification command" },
        sessionId: { type: "string" },
        eventId: { type: "string" },
      },
    },
  },
];

export async function handleMcpToolCall(
  name: string,
  args: Record<string, unknown>,
  cwdOrEngine: string | MexEngine = process.cwd()
): Promise<Record<string, unknown>> {
  const eventLogManager =
    typeof cwdOrEngine === "string"
      ? new EventLogManager(cwdOrEngine)
      : cwdOrEngine.eventLogManager;

  const sessionId =
    typeof args.sessionId === "string" && args.sessionId.trim()
      ? args.sessionId.trim()
      : "default";
  const eventId =
    typeof args.eventId === "string" && args.eventId.trim()
      ? args.eventId.trim()
      : undefined;

  switch (name) {
    case "record_decision": {
      if (!args.decisionId || typeof args.decisionId !== "string" || !args.decisionId.trim()) {
        throw new Error("Missing required argument: decisionId");
      }
      if (!args.title || typeof args.title !== "string" || !args.title.trim()) {
        throw new Error("Missing required argument: title");
      }
      if (!args.decision || typeof args.decision !== "string" || !args.decision.trim()) {
        throw new Error("Missing required argument: decision");
      }
      if (!args.rationale || typeof args.rationale !== "string" || !args.rationale.trim()) {
        throw new Error("Missing required argument: rationale");
      }

      const decisionId = args.decisionId.trim();
      const title = args.title.trim();
      const decision = args.decision.trim();
      const rationale = args.rationale.trim();
      const paths = Array.isArray(args.paths) ? args.paths.map(String) : [];
      const tags = Array.isArray(args.tags) ? args.tags.map(String) : [];
      const status = typeof args.status === "string" ? args.status : "active";
      const supersedes = Array.isArray(args.supersedes) ? args.supersedes.map(String) : [];

      const ev = await eventLogManager.appendEvent({
        eventId,
        sessionId,
        agent: "mcp",
        type: "decision_recorded",
        data: {
          decisionId,
          title,
          decision,
          rationale,
          paths,
          tags,
          status,
          supersedes,
        },
      });

      return {
        success: true,
        decisionId,
        eventId: ev.eventId,
      };
    }

    case "update_task": {
      if (!args.taskId || typeof args.taskId !== "string" || !args.taskId.trim()) {
        throw new Error("Missing required argument: taskId");
      }
      if (!args.status || typeof args.status !== "string" || !args.status.trim()) {
        throw new Error("Missing required argument: status");
      }

      const taskId = args.taskId.trim();
      const status = args.status.trim();
      const evidence = typeof args.evidence === "string" ? args.evidence.trim() : undefined;
      if (status === "done" && (!evidence || !evidence.trim())) {
        throw new Error(
          `Cannot mark task "${taskId}" as done without evidence. Provide a commit SHA reachable from HEAD or an executable test command.`
        );
      }

      const ev = await eventLogManager.appendEvent({
        eventId,
        sessionId,
        agent: "mcp",
        type: "task_updated",
        data: {
          id: taskId,
          status,
          ...(evidence ? { evidence } : {}),
        },
      });

      return {
        success: true,
        taskId,
        status,
        eventId: ev.eventId,
      };
    }

    case "add_gotcha": {
      if (!args.title || typeof args.title !== "string" || !args.title.trim()) {
        throw new Error("Missing required argument: title");
      }
      if (!args.issue || typeof args.issue !== "string" || !args.issue.trim()) {
        throw new Error("Missing required argument: issue");
      }
      if (!args.solution || typeof args.solution !== "string" || !args.solution.trim()) {
        throw new Error("Missing required argument: solution");
      }

      const title = args.title.trim();
      const issue = args.issue.trim();
      const solution = args.solution.trim();
      const paths = Array.isArray(args.paths) ? args.paths.map(String) : [];
      const gotchaText = `${title}: ${issue} -> Solution: ${solution}`;

      const ev = await eventLogManager.appendEvent({
        eventId,
        sessionId,
        agent: "mcp",
        type: "gotcha_added",
        data: {
          title,
          issue,
          solution,
          paths,
          gotcha: gotchaText,
        },
      });

      return {
        success: true,
        title,
        eventId: ev.eventId,
      };
    }

    case "set_next_action": {
      if (!args.nextAction || typeof args.nextAction !== "string" || !args.nextAction.trim()) {
        throw new Error("Missing required argument: nextAction");
      }

      const nextAction = args.nextAction.trim();
      const ev = await eventLogManager.appendEvent({
        eventId,
        sessionId,
        agent: "mcp",
        type: "next_action_set",
        data: {
          nextAction,
        },
      });

      return {
        success: true,
        nextAction,
        eventId: ev.eventId,
      };
    }

    case "attach_evidence": {
      if (!args.targetId || typeof args.targetId !== "string" || !args.targetId.trim()) {
        throw new Error("Missing required argument: targetId");
      }

      const targetId = args.targetId.trim();
      const commitSha = typeof args.commitSha === "string" ? args.commitSha.trim() : undefined;
      const testCommand = typeof args.testCommand === "string" ? args.testCommand.trim() : undefined;
      const extraEvidence = typeof args.evidence === "string" ? args.evidence.trim() : undefined;
      const evidenceParts: string[] = [];
      if (commitSha) evidenceParts.push(`commit:${commitSha}`);
      if (testCommand) evidenceParts.push(`test:${testCommand}`);
      if (extraEvidence) evidenceParts.push(extraEvidence);
      const evidence = evidenceParts.join("; ") || "verified";

      const ev = await eventLogManager.appendEvent({
        eventId,
        sessionId,
        agent: "mcp",
        type: "evidence_attached",
        data: {
          targetId,
          milestoneId: targetId,
          commitSha,
          testCommand,
          evidence,
        },
      });

      return {
        success: true,
        targetId,
        evidence,
        eventId: ev.eventId,
      };
    }

    case "propose_invariant": {
      if (!args.rule || typeof args.rule !== "string" || !args.rule.trim()) {
        throw new Error("Missing required argument: rule");
      }

      const rule = args.rule.trim();
      const category = typeof args.category === "string" ? args.category.trim() : "convention";
      const checkCmd = typeof args.checkCmd === "string" ? args.checkCmd.trim() : undefined;

      const ev = await eventLogManager.appendEvent({
        eventId,
        sessionId,
        agent: "mcp",
        type: "invariant_proposed",
        data: {
          rule,
          category,
          ...(checkCmd ? { checkCmd } : {}),
        },
      });

      return {
        success: true,
        rule,
        category,
        eventId: ev.eventId,
      };
    }

    default:
      throw new Error(`Unknown write tool: ${name}`);
  }
}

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
      if (
        params.name === "record_decision" ||
        params.name === "update_task" ||
        params.name === "add_gotcha" ||
        params.name === "set_next_action" ||
        params.name === "attach_evidence" ||
        params.name === "propose_invariant"
      ) {
        const res = await handleMcpToolCall(params.name, args, engine);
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
