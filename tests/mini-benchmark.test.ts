import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";

describe("MEX Baseline Mini-Benchmark & Logical Correctness Test", () => {
  test("measures baseline recall, superseded leakage, bootstrap token size, and latency", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-bench-"));
    const embedder = new DeterministicMockEmbedder(64);
    const vectorStore = new InMemoryVectorStore();

    const engine = new MexEngine({
      cwd: tmpDir,
      projectId: "bench-proj",
      embedder,
      vectorStore,
    });

    const tInitStart = performance.now();
    await engine.init("Build high-performance web app with shadcn-vue forms");
    const initDurationMs = performance.now() - tInitStart;

    // Session 1: Initial decision using Radix-Vue
    const tS01Start = performance.now();
    await engine.recordDecision({
      decisionId: "D-009",
      title: "Use Radix-Vue primitives",
      status: "active",
      decision: "Use Radix-Vue primitives directly for all inputs and buttons",
      rationale: "Unstyled and flexible",
      paths: ["src/components/Form.vue"],
    });
    await engine.compact({
      title: "UI Direction Initial: Radix-Vue",
      slug: "ui-radix-vue",
      summary: "Adopted Radix-Vue primitives for form components across SPA.",
      decisions: [],
      open_tasks: ["Refactor forms to Radix-Vue"],
      tags: ["frontend", "ui", "radix-vue"],
      files_touched: ["src/components/Form.vue", "src/styles/tailwind.css"],
    });
    const s01DurationMs = performance.now() - tS01Start;

    // Session 2: Decision reversed / superseded! Moved to shadcn-vue
    const tS02Start = performance.now();
    await engine.recordDecision({
      decisionId: "D-014",
      title: "Use official shadcn-vue primitives",
      status: "active",
      supersedes: ["D-009"],
      decision: "Supersede Radix-Vue: Use official shadcn-vue primitives for all form controls",
      rationale: "Pre-styled Tailwind variants with Radix accessibility",
      paths: ["src/components/ui/button.vue"],
    });
    await engine.vault.decisionManager.supersedeDecision("D-009", "D-014");
    await engine.compact({
      title: "UI Redesign: Move to shadcn-vue",
      slug: "ui-shadcn-vue",
      summary: "Migrated away from raw Radix-Vue to official shadcn-vue primitives.",
      decisions: [],
      open_tasks: ["Port existing forms to shadcn-vue"],
      tags: ["frontend", "ui", "shadcn-vue"],
      files_touched: ["src/components/ui/button.vue", "src/components/ui/input.vue"],
    });
    const s02DurationMs = performance.now() - tS02Start;

    // Session 3: Add Rate Limiting & Auth
    const tS03Start = performance.now();
    await engine.recordDecision({
      decisionId: "D-015",
      title: "JWT Authentication with 15-minute expiry",
      status: "active",
      decision: "Use HMAC SHA-256 JWT tokens with 15-minute expiry",
      rationale: "Stateless security with short lived tokens",
      paths: ["src/middleware/auth.ts"],
    });
    await engine.recordDecision({
      decisionId: "D-016",
      title: "Token bucket rate limiting rules",
      status: "active",
      decision: "Enforce token bucket rate limiting: 100 requests per minute per IP",
      rationale: "DDoS and scraping protection",
      paths: ["src/middleware/ratelimit.ts"],
    });
    await engine.compact({
      title: "Security: JWT Auth & Rate Limiting",
      slug: "security-auth-ratelimit",
      summary: "Implemented JWT authentication guard and token bucket rate limiting middleware.",
      decisions: [],
      open_tasks: ["Add Redis backing for rate limiter"],
      tags: ["security", "auth", "ratelimit"],
      files_touched: ["src/middleware/auth.ts", "src/middleware/ratelimit.ts"],
    });
    const s03DurationMs = performance.now() - tS03Start;
    // 1. Measure Bootstrap Size
    const bootstrapRes = await engine.bootstrap();
    const rawBootstrapText = [
      bootstrapRes.indexMarkdown,
      bootstrapRes.decisionsMarkdown,
      bootstrapRes.latestSession?.rawMarkdown || "",
    ].join("\n");
    const bootstrapLines = rawBootstrapText.split("\n").length;
    // Approximate token count (roughly 4 chars/token or 0.75 words/token)
    const bootstrapTokenEstimate = Math.ceil(rawBootstrapText.length / 4);

    // 2. Measure Recall Metrics & Superseded Decision Leakage
    const queries = [
      {
        q: "What UI component library should be used for forms?",
        expectedKeyword: "shadcn-vue",
        forbiddenDecisionId: "D-009",
      },
      {
        q: "What is the token expiration time for auth?",
        expectedKeyword: "15-minute",
        forbiddenKeyword: null,
      },
      {
        q: "What are the rate limiting rules?",
        expectedKeyword: "100 requests per minute",
        forbiddenKeyword: null,
      },
    ];

    let recallHitsFound = 0;
    let supersededLeaks = 0;
    let totalRecallLatencyMs = 0;
    const hitTokens: number[] = [];

    for (const testQuery of queries) {
      const tStart = performance.now();
      const recallRes = await engine.recall({ query: testQuery.q, limit: 3 });
      const duration = performance.now() - tStart;
      totalRecallLatencyMs += duration;

      const topHit = recallRes.hits[0];
      const allHitText = recallRes.hits.map(h => h.chunk.content).join("\n");
      const hitTokenCount = Math.ceil(allHitText.length / 4);
      hitTokens.push(hitTokenCount);

      if (topHit && allHitText.toLowerCase().includes(testQuery.expectedKeyword.toLowerCase())) {
        recallHitsFound++;
      }

      // Check if forbidden (superseded) decision is returned as relevant
      if (
        testQuery.forbiddenDecisionId &&
        recallRes.hits.some(
          (h) =>
            h.decisionId === testQuery.forbiddenDecisionId ||
            h.chunk.decisionId === testQuery.forbiddenDecisionId ||
            h.chunk.status === "superseded"
        )
      ) {
        supersededLeaks++;
      }
    }
    const avgRecallLatencyMs = totalRecallLatencyMs / queries.length;
    const avgHitTokens = hitTokens.reduce((a, b) => a + b, 0) / hitTokens.length;

    // Output Data-Driven Baseline Report
    console.log("=== MEX POST-HARDENING BENCHMARK REPORT ===");
    console.log(`Init Duration: ${initDurationMs.toFixed(2)} ms`);
    console.log(`Avg Compact Duration: ${((s01DurationMs + s02DurationMs + s03DurationMs) / 3).toFixed(2)} ms`);
    console.log(`Avg Recall Latency: ${avgRecallLatencyMs.toFixed(2)} ms`);
    console.log(`Bootstrap Lines: ${bootstrapLines}`);
    console.log(`Bootstrap Approx Tokens: ${bootstrapTokenEstimate}`);
    console.log(`Avg Recall Hit Tokens: ${avgHitTokens.toFixed(0)}`);
    console.log(`Recall Accuracy (Top-3): ${(recallHitsFound / queries.length * 100).toFixed(1)}%`);
    console.log(`Superseded Leak Rate: ${(supersededLeaks / 1 * 100).toFixed(1)}%`);
    console.log("=====================================");

    expect(initDurationMs).toBeGreaterThan(0);
    expect(recallHitsFound).toBeGreaterThanOrEqual(1);
  });
});
