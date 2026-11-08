import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";

export async function createGoldenFixtureEngine(customDir?: string): Promise<MexEngine> {
  const dir = customDir || fs.mkdtempSync(path.join(os.tmpdir(), "mex-golden-fixture-"));
  const embedder = new DeterministicMockEmbedder(64);
  const vectorStore = new InMemoryVectorStore();

  const engine = new MexEngine({
    cwd: dir,
    projectId: "mex-eval-fixture",
    embedder,
    vectorStore,
  });

  await engine.init("MEX Evaluation Benchmark Fixture");

  // Seed Decisions
  await engine.recordDecision({
    decisionId: "D-001",
    title: "Use Bun Test Runner",
    status: "active",
    decision: "Standardize on bun:test runner across the entire codebase",
    rationale: "Zero setup, high-speed execution, and native TypeScript compatibility",
    paths: ["tests/", "package.json"],
  });

  await engine.recordDecision({
    decisionId: "D-002",
    title: "Use Ollama nomic-embed-text for Local Embeddings",
    status: "active",
    supersedes: ["all-MiniLM-L6-v2"],
    decision: "Default to nomic-embed-text with 768 dimensions for local offline vector embeddings replacing legacy all-MiniLM-L6-v2 embedding model",
    rationale: "High retrieval accuracy with low computational overhead",
    paths: ["src/vector/embedder.ts", "src/config.ts"],
  });

  await engine.recordDecision({
    decisionId: "D-009",
    title: "Use Radix-Vue primitives",
    status: "superseded",
    supersededBy: "D-014",
    decision: "Adopt Radix-Vue primitives directly for all form inputs",
    rationale: "Unstyled and accessible",
    paths: ["src/components/Form.vue"],
  });

  await engine.recordDecision({
    decisionId: "D-010",
    title: "Monolithic single file structure",
    status: "superseded",
    supersededBy: "D-011",
    decision: "Keep all logic in index.ts",
    rationale: "Quick prototype",
  });

  await engine.recordDecision({
    decisionId: "D-011",
    title: "Modular Port and Adapter Architecture",
    status: "active",
    supersedes: ["D-010"],
    decision: "Refactor into modular ports and adapters across vault, vector, and harness",
    rationale: "Clean domain boundaries and test isolation",
    paths: ["src/types.ts", "src/core/engine.ts"],
  });

  await engine.recordDecision({
    decisionId: "D-014",
    title: "Use official shadcn-vue primitives",
    status: "active",
    supersedes: ["D-009"],
    decision: "Standardize on official shadcn-vue primitives for all form controls",
    rationale: "Tailwind variant styling built directly on top of Radix Vue primitives",
    paths: ["src/lib/utils.ts", "src/components/ui/"],
    packages: ["shadcn-vue@0.10.0"],
  });

  await engine.recordDecision({
    decisionId: "D-015",
    title: "Local Qdrant and SQLite Vector Store Architecture",
    status: "active",
    decision: "Use local Qdrant container and embedded SQLite vector store",
    rationale: "Isolated per-project collections with zero multi-tenant cloud dependency",
    paths: ["src/vector/qdrant.ts", "src/vector/sqlite-store.ts"],
  });

  await engine.recordDecision({
    decisionId: "D-020",
    title: "Bun HTTP Native Server for Local Endpoints",
    status: "active",
    decision: "Use Bun.serve instead of Express for high-performance HTTP",
    rationale: "Native performance with lower memory footprint",
    paths: ["src/server.ts"],
  });

  await engine.recordDecision({
    decisionId: "D-025",
    title: "Redis for Distributed Session Caching",
    status: "active",
    decision: "Use Redis key-value store for distributed caching",
    rationale: "Sub-millisecond latency and sliding window rate limiting",
    paths: ["src/cache/redis.ts"],
  });

  await engine.recordDecision({
    decisionId: "D-042",
    title: "SQLite Write-Ahead Logging (WAL) Mode",
    status: "active",
    decision: "Configure SQLite journaling to WAL mode",
    rationale: "Concurrent readers do not block writers",
    paths: ["src/db/sqlite.ts"],
  });

  await engine.recordDecision({
    decisionId: "D-050",
    title: "Zod for Runtime Request Schema Validation",
    status: "active",
    decision: "Use Zod schemas for all API input and route validation",
    rationale: "TypeScript type inference and composable validation guards",
    paths: ["src/api/routes.ts"],
  });

  await engine.recordDecision({
    decisionId: "D-100",
    title: "JSONL Write-Ahead Event Log in Vault",
    status: "active",
    decision: "Record runtime events and audit trails to append-only JSONL files in .vault/events/",
    rationale: "Lossless mid-session capture and reproducible session compaction",
    paths: ["src/vault/events.ts"],
  });

  await engine.recordDecision({
    decisionId: "D-101",
    title: "HMAC SHA-256 JWT Authentication Strategy with 15m TTL",
    status: "active",
    decision: "Issue HMAC SHA-256 JWT access tokens with 15-minute expiration",
    rationale: "Stateless verification with short-lived exposure",
    paths: ["src/auth/jwt.ts"],
  });

  await engine.recordDecision({
    decisionId: "D-200",
    title: "Legacy Synchronous Execution Engine",
    status: "superseded",
    supersededBy: "D-201",
    decision: "Execute tasks synchronously in main process",
    rationale: "Initial proof of concept",
  });

  await engine.recordDecision({
    decisionId: "D-201",
    title: "Modern Asynchronous Non-Blocking Engine",
    status: "active",
    supersedes: ["D-200"],
    decision: "Adopt async/await non-blocking engine with background task workers",
    rationale: "High concurrent throughput without UI thread blocking",
    paths: ["src/core/engine.ts"],
  });
  await engine.recordDecision({
    decisionId: "D-090",
    title: "Rejected Redis PubSub for Event Streaming",
    status: "rejected",
    decision: "Use Redis pubsub for event streaming",
    rationale: "Rejected in favor of local JSONL write-ahead log",
    paths: ["src/events/redis.ts"],
  });

  // Seed architectural session nodes for remaining concepts
  await engine.compact({
    title: "Dual-Mode Embedder and Hybrid Contextual Retrieval",
    slug: "dual-mode-embedder",
    summary: "Configured ProviderEmbedder balancing local privacy with cloud embedding quality.",
    decisions: [
      "embedder supports local ollama and online openai/gemini",
      "contentHash covers model name, embed_text_version, and text to prevent redundant embeddings",
    ],
    open_tasks: [],
    tags: ["embedder", "contentHash", "dual-mode"],
    files_touched: ["src/vector/embedder.ts"],
  });

  await engine.compact({
    title: "Layer 0 Bootstrap, Budget Limits, and Recall Gotchas",
    slug: "layer0-budget-bootstrap",
    summary: "Layer 0 bootstrap combines STATE.md and INVARIANTS.md under budgetTokens cap. The sessionInjectedIds gotcha causes a decision not to be returned on the second call to recallByPaths.",
    decisions: [
      "STATE.md strictly capped at 60 lines",
      "INVARIANTS.md stores conventions with check commands",
      "budgetTokens limits candidate injection",
      "sessionInjectedIds prevents repetitive recall on subsequent calls",
    ],
    open_tasks: [],
    tags: ["STATE.md", "INVARIANTS.md", "budgetTokens", "sessionInjectedIds"],
    files_touched: ["src/vault/layer0.ts", "src/vault/state.ts"],
  });

  await engine.compact({
    title: "Graph Links, Compact Consolidation, and Path Scoped Recall",
    slug: "graph-links-and-compact",
    summary: "Explains the trade-offs between automatic session compaction and manual commits. The advantage of path-scoped recallByPaths over global semantic vector search is targeted context.",
    decisions: [
      "wikilinks expansion follows only typed relations and excludes 00-INDEX",
      "compact consolidates events from JSONL",
      "InMemoryVectorStore provides deterministic offline unit tests",
      "harness adapters scaffold OMP, Pi, and Claude Code integrations",
      "schema_version 2 separates state, ADR decisions, and events",
      "status filtering excludes non-active decisions by default",
      "sessions are locked to prevent concurrent write collisions",
      "dimension guards flag mismatch between 768 and 1536 collections",
      "normalizePath handles Windows backslashes and case normalization",
      "missing EMBEDDING_API_KEY throws early when provider is openai",
      "sessionId stem matching prevents cross-session pollution",
      "category filtering separates gotchas from architecture invariants",
      "cosineSimilarity handles zero norm vectors safely",
      "recallByPaths targets active decisions matching edited file paths",
    ],
    open_tasks: [],
    tags: ["wikilinks", "compact", "InMemoryVectorStore", "harness", "schema_version", "status", "sessions", "dimension", "normalizePath", "EMBEDDING_API_KEY", "sessionId", "category", "cosineSimilarity", "recallByPaths"],
    files_touched: ["src/vault/frontmatter.ts", "src/vault/manager.ts", "src/core/engine.ts"],
  });

  await engine.reindex();

  return engine;
}
