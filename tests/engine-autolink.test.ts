import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";

describe("Semantic Auto-Wikilinking", () => {
  test("automatically links related past sessions above similarity threshold", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-link-"));
    const embedder = new DeterministicMockEmbedder(64);
    const store = new InMemoryVectorStore();
    const engine = new MexEngine({
      cwd: tmpDir,
      projectId: "autolink-test",
      embedder,
      vectorStore: store,
    });

    await engine.init("Autolink Test Project");

    // Session 1: Redis Rate Limiter
    const s1 = await engine.compact({
      title: "Rate Limiter Setup",
      slug: "rate-limiter",
      summary:
        "Implemented token bucket rate limiting with Redis sliding window.",
      decisions: ["Use Redis 7"],
      open_tasks: [],
      tags: ["redis", "rate-limit"],
      files_touched: ["src/ratelimit.ts"],
    });
    // Session 2: Unrelated Frontend CSS Styling
    const s2 = await engine.compact({
      title: "Frontend CSS Styling",
      slug: "frontend-css",
      summary: "Updated dashboard colors, button shadows, and typography.",
      decisions: ["Use dark mode palette"],
      open_tasks: [],
      tags: ["frontend", "css"],
      files_touched: ["src/style.css"],
    });

    // Session 3: API Gateway with Token Bucket (semantically related to Sesi 1, NOT Sesi 2)
    const s3 = await engine.compact({
      title: "API Gateway Throttling",
      slug: "api-throttling",
      summary: "Integrated rate limiting token bucket into HTTP gateway.",
      decisions: ["Max 100 req per minute"],
      open_tasks: [],
      tags: ["api", "rate-limit"],
      files_touched: ["src/gateway.ts"],
    });

    // s3's immediate predecessor is s2, but s3 should automatically link to s1 via semantic search
    expect(s3.node.meta.prev_session).toContain(s2.node.fileStem);
    expect(s3.node.body).toContain(`[[${s1.node.fileStem}]]`);
    expect(s3.node.meta.tags).toContain("api");
  });
});
