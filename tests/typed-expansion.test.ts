import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { filterExpansionLinks, isHubNote } from "../src/vault/frontmatter";
import { VaultManager } from "../src/vault/manager";
import { DecisionManager, parseDecisionMarkdown, serializeDecisionMarkdown } from "../src/vault/decisions";
import { MexEngine } from "../src/core/engine";
import { InMemoryVectorStore } from "../src/vector/qdrant";
import type { DecisionRecord, EmbedderPort } from "../src/types";

describe("Typed Link Expansion & Hub Note Exclusion", () => {
  test("excludes hub notes like 00-INDEX and decisions from 1-hop neighbor expansion", () => {
    const rawLinks = [
      "00-INDEX",
      "decisions",
      "D-014-use-shadcn-vue",
      "2026-10-28-s06",
      "STATE",
      "INVARIANTS",
      "events",
      "[[00-INDEX]]",
      "[[decisions]]",
      "00-INDEX.md",
    ];
    const filtered = filterExpansionLinks(rawLinks);
    expect(filtered).toEqual(["D-014-use-shadcn-vue", "2026-10-28-s06"]);
  });

  test("isHubNote identifies standard hub notes regardless of casing, brackets, or extension", () => {
    expect(isHubNote("00-INDEX")).toBe(true);
    expect(isHubNote("[[00-INDEX]]")).toBe(true);
    expect(isHubNote("00-index.md")).toBe(true);
    expect(isHubNote("decisions")).toBe(true);
    expect(isHubNote("[[decisions]]")).toBe(true);
    expect(isHubNote("STATE")).toBe(true);
    expect(isHubNote("INVARIANTS.md")).toBe(true);
    expect(isHubNote("events")).toBe(true);
    expect(isHubNote("none")).toBe(true);

    expect(isHubNote("D-014-use-shadcn-vue")).toBe(false);
    expect(isHubNote("[[D-014]]")).toBe(false);
    expect(isHubNote("2026-11-08-s01")).toBe(false);
  });

  test("serializes and parses decision with typed relations (supersedes, builds_on, relates_to)", () => {
    const record: DecisionRecord = {
      schema: 2,
      decisionId: "D-025",
      title: "Use Nuxt 3 and Tailwind 4",
      status: "active",
      supersedes: ["D-014"],
      supersededBy: null,
      builds_on: ["D-010"],
      relates_to: ["D-012"],
      date: "2026-11-08",
      sessionId: "2026-11-08-s02",
      tags: ["frontend"],
      paths: ["package.json"],
      symbols: [],
      packages: ["nuxt@3.13.0"],
      confidence: 1.0,
      origin: "agent",
      context: "Modernizing frontend stack",
      decision: "Adopt Nuxt 3 with Tailwind 4",
      rationale: "Unified DX and SSR speed",
      rejectedAlternatives: ["Vite SPA"],
      consequences: "Needs Node 20+",
    };

    const serialized = serializeDecisionMarkdown(record);
    expect(serialized).toContain('supersedes: ["D-014"]');
    expect(serialized).toContain('builds_on: ["D-010"]');
    expect(serialized).toContain('relates_to: ["D-012"]');

    const parsed = parseDecisionMarkdown(serialized);
    expect(parsed.decisionId).toBe("D-025");
    expect(parsed.supersedes).toEqual(["D-014"]);
    expect(parsed.builds_on).toEqual(["D-010"]);
    expect(parsed.relates_to).toEqual(["D-012"]);
  });

  test("VaultManager.readNodeSummary returns null for hub notes and content for regular notes", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-hub-test-"));
    const vault = new VaultManager(tmp, "test-hub");
    await vault.initVault("Test Hub Vault");

    // Writing a decision
    await vault.decisionManager.addDecision({
      decisionId: "D-001",
      title: "First Decision",
      status: "active",
      supersedes: [],
      supersededBy: null,
      date: "2026-11-08",
      sessionId: "2026-11-08-s01",
      tags: [],
      paths: [],
      symbols: [],
      packages: [],
      confidence: 1.0,
      origin: "agent",
      context: "Context line",
      decision: "Decision line",
      rationale: "Rationale line",
      rejectedAlternatives: [],
      consequences: "Consequences line",
    });

    // Hub notes must return null
    expect(await vault.readNodeSummary("00-INDEX")).toBeNull();
    expect(await vault.readNodeSummary("[[00-INDEX]]")).toBeNull();
    expect(await vault.readNodeSummary("decisions")).toBeNull();
    expect(await vault.readNodeSummary("STATE")).toBeNull();
    expect(await vault.readNodeSummary("INVARIANTS")).toBeNull();

    // Valid decision note must return summary
    const summary = await vault.readNodeSummary("D-001");
    expect(summary).not.toBeNull();
    expect(summary).toContain("D-001");
  });

  test("VaultManager.expandTypedLinks expands only typed decision relations and excludes hubs", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-expand-test-"));
    const vault = new VaultManager(tmp, "test-expand");
    await vault.initVault("Test Expand Vault");

    await vault.decisionManager.addDecision({
      decisionId: "D-050",
      title: "Architectural Root",
      status: "active",
      supersedes: ["D-040", "00-INDEX"],
      supersededBy: null,
      builds_on: ["D-030", "decisions"],
      relates_to: ["D-020", "STATE"],
      date: "2026-11-08",
      sessionId: "2026-11-08-s01",
      tags: [],
      paths: [],
      symbols: [],
      packages: [],
      confidence: 1.0,
      origin: "agent",
      context: "",
      decision: "Root decision",
      rationale: "",
      rejectedAlternatives: [],
      consequences: "",
    });

    const links = await vault.expandTypedLinks("D-050");
    // Hubs 00-INDEX, decisions, STATE must be excluded
    expect(links).toContain("D-040");
    expect(links).toContain("D-030");
    expect(links).toContain("D-020");
    expect(links).not.toContain("00-INDEX");
    expect(links).not.toContain("decisions");
    expect(links).not.toContain("STATE");

    // Expanding a hub note itself returns empty array
    expect(await vault.expandTypedLinks("00-INDEX")).toEqual([]);
    expect(await vault.expandTypedLinks("decisions")).toEqual([]);
  });

  test("MexEngine.recall never pollutes neighborSummaries with hub notes", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-recall-hub-test-"));
    const mockEmbedder: EmbedderPort = {
      dimensions: 4,
      model: "mock-test",
      async embedBatch(texts: string[]) {
        return texts.map(() => [0.1, 0.2, 0.3, 0.4]);
      },
    };
    const vectorStore = new InMemoryVectorStore();
    const engine = new MexEngine({
      cwd: tmp,
      projectId: "hub-recall-test",
      embedder: mockEmbedder,
      vectorStore,
    });
    await engine.init("Hub Recall Test");

    // Add decision with typed links
    await engine.recordDecision({
      decisionId: "D-100",
      title: "Use typed links",
      status: "active",
      supersedes: ["D-090"],
      builds_on: ["D-080"],
      relates_to: ["D-070", "00-INDEX"],
      date: "2026-11-08",
      sessionId: "2026-11-08-s01",
      tags: ["arch"],
      paths: [],
      symbols: [],
      packages: [],
      confidence: 1.0,
      origin: "agent",
      context: "Context",
      decision: "Decision",
      rationale: "Rationale",
      rejectedAlternatives: [],
      consequences: "Consequences",
    });

    const recallRes = await engine.recall({
      query: "typed links",
      hybrid: false,
    });

    expect(recallRes.hits.length).toBeGreaterThan(0);
    const hit = recallRes.hits[0];
    const neighborKeys = Object.keys(hit.neighborSummaries);
    expect(neighborKeys).not.toContain("00-INDEX");
    expect(neighborKeys).not.toContain("[[00-INDEX]]");
    expect(neighborKeys).not.toContain("decisions");
    expect(neighborKeys).not.toContain("[[decisions]]");
    expect(neighborKeys).not.toContain("STATE");
    expect(neighborKeys).not.toContain("INVARIANTS");
  });
});
