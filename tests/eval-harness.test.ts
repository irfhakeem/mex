import { describe, expect, test } from "bun:test";
import {
  GoldenEvalRunner,
  parseGoldenYaml,
  calculateRecallAtK,
  calculateReciprocalRank,
  checkSupersededLeak,
  calculateMedian,
  matchesHit,
} from "../src/eval/runner";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";
import { runCli } from "../src/cli";
import type { RecallHit, DecisionStatus } from "../src/types";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("Golden Eval Harness", () => {
  test("computes Recall@5, MRR, and flags superseded leakage", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-eval-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "eval-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    const runner = new GoldenEvalRunner();
    const goldenYaml = path.join(tmp, "golden.yaml");
    fs.writeFileSync(
      goldenYaml,
      `
- id: Q-001
  query: why did we move off radix-vue?
  must_retrieve: [D-014]
  must_not_retrieve: [D-009]
  answer_contains: [shadcn-vue]
`
    );

    const result = await runner.runEval(goldenYaml, engine);
    expect(result.recallAt5).toBeDefined();
    expect(result.supersededLeakRate).toBeDefined();
    expect(result.mrr).toBeDefined();
    expect(result.medianTokensInjected).toBeDefined();
    expect(result.totalCases).toBe(1);
  });

  test("eval/golden.yaml exists, parses cleanly, and contains >= 30 cases", () => {
    const goldenPath = path.resolve(process.cwd(), "eval/golden.yaml");
    expect(fs.existsSync(goldenPath)).toBe(true);

    const raw = fs.readFileSync(goldenPath, "utf-8");
    const cases = parseGoldenYaml(raw);

    expect(cases.length).toBeGreaterThanOrEqual(30);

    for (const c of cases) {
      expect(c.id).toBeDefined();
      expect(c.id.length).toBeGreaterThan(0);
      expect(c.query).toBeDefined();
      expect(c.query.length).toBeGreaterThan(0);
      expect(Array.isArray(c.must_retrieve)).toBe(true);
      expect(Array.isArray(c.must_not_retrieve)).toBe(true);
      expect(Array.isArray(c.answer_contains)).toBe(true);
    }

    const supersededCases = cases.filter((c) => c.must_not_retrieve.length > 0);
    expect(supersededCases.length).toBeGreaterThanOrEqual(5);
  });

  test("parses both block-style and flow-style YAML arrays", () => {
    const yaml = `
- id: Q-TEST-1
  query: "test flow query"
  must_retrieve: ["D-101", "D-102"]
  must_not_retrieve: []
  answer_contains: [auth]

- id: Q-TEST-2
  query: test block query
  must_retrieve:
    - D-201
    - D-202
  must_not_retrieve:
    - D-200
  answer_contains:
    - async engine
`;

    const parsed = parseGoldenYaml(yaml);
    expect(parsed.length).toBe(2);

    expect(parsed[0].id).toBe("Q-TEST-1");
    expect(parsed[0].must_retrieve).toEqual(["D-101", "D-102"]);
    expect(parsed[0].must_not_retrieve).toEqual([]);
    expect(parsed[0].answer_contains).toEqual(["auth"]);

    expect(parsed[1].id).toBe("Q-TEST-2");
    expect(parsed[1].must_retrieve).toEqual(["D-201", "D-202"]);
    expect(parsed[1].must_not_retrieve).toEqual(["D-200"]);
    expect(parsed[1].answer_contains).toEqual(["async engine"]);
  });
  test("parses 2-space indented YAML with multiple elements", () => {
    const yaml = `
  - id: Q-IND-1
    query: query one
    must_retrieve:
      - D-001
    must_not_retrieve: []
    answer_contains:
      - item1
  - id: Q-IND-2
    query: query two
    must_retrieve:
      - D-002
    must_not_retrieve: []
    answer_contains:
      - item2
  - id: Q-IND-3
    query: query three
    must_retrieve: [D-003]
    must_not_retrieve: []
    answer_contains: [item3]
`;
    const parsed = parseGoldenYaml(yaml);
    expect(parsed.length).toBe(3);
    expect(parsed[0].id).toBe("Q-IND-1");
    expect(parsed[1].id).toBe("Q-IND-2");
    expect(parsed[2].id).toBe("Q-IND-3");
  });

  test("metric helper unit tests", () => {
    const mockHit = (
      id: string,
      content: string,
      status?: DecisionStatus | "none"
    ): RecallHit => ({
      score: 0.9,
      decisionId: id,
      neighborSummaries: {},
      chunk: {
        id: `chunk-${id}`,
        projectId: "test",
        sessionId: "s1",
        filePath: `decisions/${id}.md`,
        title: `Decision ${id}`,
        heading: "Decision",
        date: "2026-11-08",
        tags: ["arch"],
        wikilinks: [],
        content,
        contextualText: content,
        contentHash: "hash123",
        status: status ?? "active",
        decisionId: id,
      },
    });

    const hits: RecallHit[] = [
      mockHit("D-014", "We standardized on shadcn-vue primitives."),
      mockHit("D-050", "Use Zod schemas for request validation."),
      mockHit("D-020", "Use Bun.serve native HTTP server."),
    ];

    expect(matchesHit(hits[0], "D-014")).toBe(true);
    expect(matchesHit(hits[0], "shadcn-vue")).toBe(true);
    expect(matchesHit(hits[0], "D-009")).toBe(false);

    expect(calculateRecallAtK(hits, ["D-014", "D-050"])).toBe(1.0);
    expect(calculateRecallAtK(hits, ["D-014", "D-999"])).toBe(0.5);
    expect(calculateRecallAtK(hits, ["D-888", "D-999"])).toBe(0.0);

    expect(calculateReciprocalRank(hits, ["D-014"])).toBe(1.0);
    expect(calculateReciprocalRank(hits, ["D-050"])).toBe(0.5);
    expect(calculateReciprocalRank(hits, ["D-020"])).toBe(1 / 3);
    expect(calculateReciprocalRank(hits, ["D-999"])).toBe(0.0);

    expect(checkSupersededLeak(hits, ["D-009"])).toBe(false);
    expect(checkSupersededLeak(hits, ["D-009"])).toBe(false);
    expect(checkSupersededLeak(hits, ["D-014"])).toBe(true);

    // Active decision D-014 superseding D-009 must NOT trigger leak for D-009
    const activeD14 = mockHit("D-014", "We standardized on shadcn-vue primitives.");
    activeD14.chunk.supersedes = ["D-009"];
    expect(matchesHit(activeD14, "D-014")).toBe(true);
    expect(matchesHit(activeD14, "D-009")).toBe(false);
    expect(checkSupersededLeak([activeD14], ["D-009"])).toBe(false);

    // Recall@5 slicing check: 6th item should not be in Recall@5
    const sixHits: RecallHit[] = [
      mockHit("D-001", "content 1"),
      mockHit("D-002", "content 2"),
      mockHit("D-003", "content 3"),
      mockHit("D-004", "content 4"),
      mockHit("D-005", "content 5"),
      mockHit("D-006", "content 6"),
    ];
    expect(calculateRecallAtK(sixHits.slice(0, 5), ["D-006"])).toBe(0.0);
    expect(calculateRecallAtK(sixHits.slice(0, 5), ["D-001"])).toBe(1.0);

    expect(calculateMedian([10, 20, 30])).toBe(20);
    expect(calculateMedian([10, 20, 30, 40])).toBe(25);
    expect(calculateMedian([])).toBe(0);
  });

  test("runs evaluation against seeded MexEngine and checks CI thresholds", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-eval-seeded-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "eval-seeded-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("Evaluation project");

    await engine.recordDecision({
      decisionId: "D-009",
      title: "Use Radix-Vue primitives",
      decision: "Use Radix-Vue primitives for components",
      rationale: "Initial accessibility choice",
      status: "superseded",
      supersededBy: "D-014",
    });

    await engine.recordDecision({
      decisionId: "D-014",
      title: "Use official shadcn-vue primitives",
      decision: "Standardize on shadcn-vue primitives",
      rationale: "Better theming while maintaining accessibility",
      status: "active",
      supersedes: ["D-009"],
    });

    const runner = new GoldenEvalRunner();
    const goldenYamlClean = path.join(tmp, "golden-clean.yaml");
    fs.writeFileSync(
      goldenYamlClean,
      `
- id: Q-001
  query: "official shadcn-vue primitives"
  must_retrieve:
    - "D-014"
  must_not_retrieve:
    - "D-999"
  answer_contains:
    - "shadcn-vue"
`
    );

    const cleanResult = await runner.runEval(goldenYamlClean, engine, {
      thresholdRecall: 0.85,
      thresholdMrr: 0.7,
      thresholdLeak: 0.0,
    });

    expect(cleanResult.totalCases).toBe(1);
    expect(cleanResult.recallAt5).toBe(1.0);
    expect(cleanResult.mrr).toBe(1.0);
    expect(cleanResult.supersededLeakRate).toBe(0.0);
    expect(cleanResult.passed).toBe(true);

    // Flag superseded leak when forbidden item is retrieved
    const goldenYamlLeaky = path.join(tmp, "golden-leaky.yaml");
    fs.writeFileSync(
      goldenYamlLeaky,
      `
- id: Q-002
  query: "official shadcn-vue primitives"
  must_retrieve:
    - "D-014"
  must_not_retrieve:
    - "D-014"
  answer_contains:
    - "shadcn-vue"
`
    );

    const leakyResult = await runner.runEval(goldenYamlLeaky, engine, {
      thresholdRecall: 0.85,
      thresholdMrr: 0.7,
      thresholdLeak: 0.0,
    });

    expect(leakyResult.leaksCount).toBe(1);
    expect(leakyResult.supersededLeakRate).toBe(1.0);
    expect(leakyResult.passed).toBe(false);
  });

  test("CLI mx eval runs and supports --json and --ci", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-eval-cli-"));
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "eval-cli-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await engine.init("CLI Eval Project");
    await engine.recordDecision({
      decisionId: "D-014",
      title: "Use official shadcn-vue primitives",
      decision: "Standardize on shadcn-vue",
      rationale: "Accessibility and theming",
      status: "active",
    });

    const goldenYaml = path.join(tmp, "golden.yaml");
    fs.writeFileSync(
      goldenYaml,
      `
- id: Q-001
  query: "shadcn-vue primitives"
  must_retrieve: [D-014]
  must_not_retrieve: []
  answer_contains: [shadcn-vue]
`
    );

    // 1. Text format
    const textOut = await runCli(["eval", "--file", goldenYaml], engine);
    expect(textOut).toContain("Retrieval Evaluation");
    expect(textOut).toContain("Recall@5");

    // 2. JSON format
    const jsonOut = await runCli(["eval", "--file", goldenYaml, "--json"], engine);
    const parsed = JSON.parse(jsonOut);
    expect(parsed.recallAt5).toBe(1.0);
    expect(parsed.passed).toBe(true);

    // 3. CI mode passing
    process.exitCode = undefined;
    await runCli(["eval", "--file", goldenYaml, "--ci"], engine);
    expect(process.exitCode).toBeUndefined();

    // 4. CI mode failing (unreachable threshold)
    await runCli(
      ["eval", "--file", goldenYaml, "--ci", "--threshold-recall", "1.5"],
      engine
    );
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
  });
});
