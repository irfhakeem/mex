import { describe, expect, test } from "bun:test";
import {
  formatCompactOutput,
  formatConfigPathOutput,
  formatConfigShowOutput,
  formatInitOutput,
  formatInstallOutput,
  formatRecallOutput,
  formatReindexOutput,
  formatUninstallOutput,
  maskSecret,
  shortenPath,
} from "../src/cli/formatters";

describe("CLI Formatters", () => {
  test("shortenPath replaces home directory with ~ and respects path boundaries", () => {
    expect(shortenPath("/Users/alice/.local/bin/mx", "/Users/alice")).toBe(
      "~/.local/bin/mx"
    );
    expect(shortenPath("/Users/alice", "/Users/alice")).toBe("~");
    expect(shortenPath("/Users/alice-dev", "/Users/alice")).toBe("/Users/alice-dev");
  });

  test("maskSecret masks middle characters of API keys and conceals short keys", () => {
    expect(maskSecret("sk-proj-1234567890abcdef")).toBe("sk-proj-****cdef");
    expect(maskSecret("short-token")).toBe("********");
    expect(maskSecret("12-chars-key")).toBe("********");
    expect(maskSecret("")).toBe("not set");
    expect(maskSecret(undefined)).toBe("not set");
  });

  test("formatInstallOutput produces clean human-readable card", () => {
    const out = formatInstallOutput(
      {
        binPath: "/Users/alice/.local/bin/mx",
        globalSkillPath: "/Users/alice/.agents/skills/mex/SKILL.md",
        ompMcpPath: "/Users/alice/.omp/agent/mcp.json",
        globalConfigPath: "/Users/alice/.config/mex/config.json",
        configCreated: true,
      },
      "/Users/alice"
    );

    expect(out).toContain("MEX Global Setup Completed");
    expect(out).toContain("~/.local/bin/mx");
    expect(out).toContain("created new");
    expect(out).not.toContain('{"binPath"');
  });

  test("formatInitOutput produces readable next steps", () => {
    const out = formatInitOutput(
      {
        vaultPath: ".vault",
        indexPath: ".vault/00-INDEX.md",
        harnessesInstalled: ["omp", "pi", "claude", "antigravity"],
        filesWritten: [".vault/00-INDEX.md", ".vault/decisions.md"],
      },
      "payment-gateway"
    );

    expect(out).toContain("Project Initialized Successfully");
    expect(out).toContain("payment-gateway");
    expect(out).toContain("omp, pi, claude, antigravity");
    expect(out).toContain("mx compact");
  });

  test("formatCompactOutput displays session ID and chunk stats", () => {
    const out = formatCompactOutput(
      {
        sessionId: "2026-10-27-s01",
        filePath: ".vault/sessions/2026-10-27-s01-jwt-auth.md",
        indexedChunks: 4,
        skippedUnchanged: 0,
      },
      "/Users/alice"
    );

    expect(out).toContain("Session Compacted Successfully");
    expect(out).toContain("2026-10-27-s01");
    expect(out).toContain("4 indexed, 0 skipped");
  });

  test("formatRecallOutput renders clean memory hits and handles zero hits", () => {
    const emptyOut = formatRecallOutput({ hits: [] }, "non-existent query");
    expect(emptyOut).toContain("No relevant memories found");

    const hitOut = formatRecallOutput(
      {
        hits: [
          {
            score: 0.88,
            chunk: {
              id: "1",
              projectId: "demo",
              sessionId: "2026-10-27-s01",
              filePath: ".vault/sessions/2026-10-27-s01-demo.md",
              title: "Demo Session",
              heading: "Decisions",
              date: "2026-10-27",
              tags: ["auth"],
              wikilinks: ["[[00-INDEX]]"],
              content: "Switched to Redis 7 for JWT sessions.",
              contextualText: "",
              contentHash: "",
            },
            neighborSummaries: [],
          },
        ],
      },
      "JWT auth"
    );

    expect(hitOut).toContain("JWT auth");
    expect(hitOut).toContain("0.88");
    expect(hitOut).toContain("Decisions");
    expect(hitOut).toContain("Switched to Redis 7 for JWT sessions.");
  });

  test("formatConfigShowOutput masks secrets in output", () => {
    const out = formatConfigShowOutput({
      projectId: "demo-app",
      cwd: "/workspace/demo",
      embeddingProvider: "openai",
      embeddingMode: "online",
      embeddingApiKey: "sk-proj-secret-key-12345",
      embeddingModel: "text-embedding-3-small",
      embeddingDimensions: 1536,
      ollamaBaseUrl: "http://localhost:11434",
      qdrantUrl: "http://localhost:6333",
      qdrantCollection: "mex_knowledge",
    });

    expect(out).toContain("demo-app");
    expect(out).toContain("openai (online)");
    expect(out).toContain("sk-proj-****2345");
    expect(out).toContain("Qdrant API Key:");
    expect(out).not.toContain("secret-key");
  });

  test("formatConfigPathOutput shows path status", () => {
    const out = formatConfigPathOutput(
      {
        globalConfig: { path: "/Users/alice/.config/mex/config.json", exists: true },
        projectConfig: { path: "/workspace/demo/.vault/mex.json", exists: false },
      },
      "/Users/alice"
    );

    expect(out).toContain("Configuration Paths");
    expect(out).toContain("~/.config/mex/config.json");
    expect(out).toContain("[found]");
    expect(out).toContain("[not found]");
  });

  test("formatReindexOutput displays scanned and updated counts", () => {
    const out = formatReindexOutput({
      sessionsScanned: 4,
      indexedChunks: 8,
      skippedUnchanged: 12,
    });

    expect(out).toContain("Reindex Completed");
    expect(out).toContain("4 sessions scanned");
    expect(out).toContain("8 updated");
    expect(out).toContain("12 skipped unchanged");
  });

  test("formatUninstallOutput lists cleaned items", () => {
    const out = formatUninstallOutput({
      global: { removedPaths: ["~/.local/bin/mx", "~/.agents/skills/mex"] },
      project: { cleanedItems: [".vault (purged)"] },
    });

    expect(out).toContain("Uninstallation Completed");
    expect(out).toContain("~/.local/bin/mx");
    expect(out).toContain(".vault (purged)");
  });
});
