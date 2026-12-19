import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  buildMarkedRulesBlock,
  buildOmpPiExtensionCode,
  buildSkillMarkdown,
  installGlobalMex,
  installProjectHarnesses,
  parseHarnessTargets,
  uninstallGlobalMex,
  uninstallProjectHarnesses,
} from "../src/harness/installer";
describe("Multi-Harness Project Initializer & Global Installer", () => {
  test("parseHarnessTargets parses comma-separated targets or 'all'", () => {
    expect(parseHarnessTargets(undefined)).toEqual([
      "omp",
      "pi",
      "claude",
      "antigravity",
    ]);
    expect(parseHarnessTargets("all")).toEqual([
      "omp",
      "pi",
      "claude",
      "antigravity",
    ]);
    expect(parseHarnessTargets("omp,claude")).toEqual(["omp", "claude"]);
  });

  test("scaffolds omp, pi, claude, and antigravity adapters with idempotent merge", () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mex-harness-"));

    // Pre-seed existing files to verify safe idempotent merge
    fs.mkdirSync(path.join(tmpProject, ".omp"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpProject, ".omp", "settings.json"),
      JSON.stringify({ extensions: ["./extensions/project-harness"] }, null, 2),
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmpProject, "AGENTS.md"),
      "# Existing Project Rules\nKeep this section intact.\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmpProject, ".gitignore"),
      "node_modules/\n",
      "utf8"
    );

    const res1 = installProjectHarnesses({
      cwd: tmpProject,
      projectId: "demo-app",
      mexRootDir: "/opt/mex",
      harnesses: ["omp", "pi", "claude", "antigravity"],
      standalone: true,
    });

    expect(res1.harnessesInstalled).toEqual([
      "omp",
      "pi",
      "claude",
      "antigravity",
    ]);

    // 1. Verify .omp/settings.json preserved existing extension and added ./extensions/mex
    const ompSettings = JSON.parse(
      fs.readFileSync(path.join(tmpProject, ".omp", "settings.json"), "utf8")
    );
    expect(ompSettings.extensions).toEqual([
      "./extensions/project-harness",
      "./extensions/mex",
    ]);

    // 2. Verify .omp/extensions/mex/index.ts has before_agent_start auto-bootstrap and status bar
    const ompExtCode = fs.readFileSync(
      path.join(tmpProject, ".omp", "extensions", "mex", "index.ts"),
      "utf8"
    );
    expect(ompExtCode).toContain('pi.on("before_agent_start"');
    expect(ompExtCode).toContain('pi.on("session_start"');
    expect(ompExtCode).toContain('pi.registerCommand("mex"');

    // 3. Verify .pi/extensions/mex/index.ts exists
    expect(
      fs.existsSync(path.join(tmpProject, ".pi", "extensions", "mex", "index.ts"))
    ).toBe(true);

    // 4. Verify Claude .mcp.json, .claude/commands/mex.md, and CLAUDE.md
    const mcpJson = JSON.parse(
      fs.readFileSync(path.join(tmpProject, ".mcp.json"), "utf8")
    );
    expect(mcpJson.mcpServers.mex.args).toContain("/opt/mex/src/mcp.ts");
    expect(
      fs.existsSync(path.join(tmpProject, ".claude", "commands", "mex.md"))
    ).toBe(true);
    expect(fs.readFileSync(path.join(tmpProject, "CLAUDE.md"), "utf8")).toContain(
      "<!-- MEX:START -->"
    );

    // 5. Verify Antigravity .agents/skills/mex/SKILL.md, .agents/rules/mex.md, and merged AGENTS.md
    expect(
      fs.existsSync(
        path.join(tmpProject, ".agents", "skills", "mex", "SKILL.md")
      )
    ).toBe(true);
    expect(
      fs.existsSync(path.join(tmpProject, ".agents", "rules", "mex.md"))
    ).toBe(true);
    const agentsMd = fs.readFileSync(path.join(tmpProject, "AGENTS.md"), "utf8");
    expect(agentsMd).toContain("Keep this section intact.");
    expect(agentsMd).toContain("<!-- MEX:START -->");

    // 6. Run a second time to verify idempotency (no duplicate blocks or array entries)
    installProjectHarnesses({
      cwd: tmpProject,
      projectId: "demo-app",
      mexRootDir: "/opt/mex",
      harnesses: ["omp", "pi", "claude", "antigravity"],
    });
    const agentsMdAfter = fs.readFileSync(
      path.join(tmpProject, "AGENTS.md"),
      "utf8"
    );
    expect(agentsMdAfter.match(/<!-- MEX:START -->/g)?.length).toBe(1);
    const ompSettingsAfter = JSON.parse(
      fs.readFileSync(path.join(tmpProject, ".omp", "settings.json"), "utf8")
    );
    expect(ompSettingsAfter.extensions.length).toBe(2);
  });

  test("installProjectHarnesses creates zero repo clutter by default (no local skills or mcp)", () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mx-clean-proj-"));

    const res = installProjectHarnesses({
      cwd: tmpProject,
      projectId: "clean-app",
      mexRootDir: "/opt/mex",
      harnesses: ["omp", "pi", "claude", "antigravity"],
      standalone: false,
    });

    // Protocol rules injected into AGENTS.md and CLAUDE.md
    expect(fs.existsSync(path.join(tmpProject, "AGENTS.md"))).toBe(true);
    expect(fs.existsSync(path.join(tmpProject, "CLAUDE.md"))).toBe(true);
    expect(fs.existsSync(path.join(tmpProject, ".gitignore"))).toBe(true);

    // No duplicate local skills, extensions, or MCP
    expect(fs.existsSync(path.join(tmpProject, ".agents"))).toBe(false);
    expect(fs.existsSync(path.join(tmpProject, ".mcp.json"))).toBe(false);
    expect(fs.existsSync(path.join(tmpProject, ".omp"))).toBe(false);
    expect(fs.existsSync(path.join(tmpProject, ".pi"))).toBe(false);
    expect(fs.existsSync(path.join(tmpProject, ".claude"))).toBe(false);
  });

  test("installProjectHarnesses with standalone: true scaffolds local adapters", () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mx-standalone-proj-"));

    installProjectHarnesses({
      cwd: tmpProject,
      projectId: "standalone-app",
      mexRootDir: "/opt/mex",
      harnesses: ["omp", "claude"],
      standalone: true,
    });

    expect(fs.existsSync(path.join(tmpProject, ".mcp.json"))).toBe(true);
    expect(fs.existsSync(path.join(tmpProject, ".omp", "extensions", "mex"))).toBe(true);
  });

  test("installGlobalMex installs launcher, global skill, and merges ~/.omp/agent/mcp.json", () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "mex-home-"));
    const ompAgentDir = path.join(fakeHome, ".omp", "agent");
    fs.mkdirSync(ompAgentDir, { recursive: true });
    fs.writeFileSync(
      path.join(ompAgentDir, "mcp.json"),
      JSON.stringify(
        {
          mcpServers: {
            browsermcp: { command: "npx", args: ["-y", "@browsermcp/mcp"] },
          },
        },
        null,
        2
      ),
      "utf8"
    );

    const globalRes = installGlobalMex({
      homeDir: fakeHome,
      mexRootDir: "/opt/mex",
    });

    expect(fs.existsSync(globalRes.binPath)).toBe(true);
    expect(fs.existsSync(globalRes.globalSkillPath)).toBe(true);
    const ompMcp = JSON.parse(fs.readFileSync(globalRes.ompMcpPath, "utf8"));
    expect(ompMcp.mcpServers.browsermcp).toBeDefined();
    expect(ompMcp.mcpServers.mex).toBeDefined();
    expect(ompMcp.mcpServers.mex.args).toContain("/opt/mex/src/mcp.ts");
  });

  test("installGlobalMex scaffolds global config.json without overwriting and registers MCP server without static env", () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "mex-install-cfg-"));
    const ompAgentDir = path.join(fakeHome, ".omp", "agent");
    fs.mkdirSync(ompAgentDir, { recursive: true });
    fs.writeFileSync(
      path.join(ompAgentDir, "mcp.json"),
      JSON.stringify({ mcpServers: {} }, null, 2),
      "utf8"
    );

    const res1 = installGlobalMex({
      homeDir: fakeHome,
      mexRootDir: "/opt/mex",
    });

    expect(res1.globalConfigPath).toBeDefined();
    expect(fs.existsSync(res1.globalConfigPath)).toBe(true);
    expect(res1.configCreated).toBe(true);

    const rawConfig = fs.readFileSync(res1.globalConfigPath, "utf8");
    const parsedConfig = JSON.parse(rawConfig);
    expect(parsedConfig.embeddingProvider).toBe("ollama");
    expect(parsedConfig.ollamaBaseUrl).toBe("http://localhost:11434");

    // Modify user config to verify install is non-destructive on re-run
    parsedConfig.embeddingProvider = "gemini";
    parsedConfig.embeddingApiKey = "my-secret-key";
    fs.writeFileSync(res1.globalConfigPath, JSON.stringify(parsedConfig, null, 2), "utf8");

    const res2 = installGlobalMex({
      homeDir: fakeHome,
      mexRootDir: "/opt/mex",
    });
    expect(res2.configCreated).toBe(false);
    const preservedConfig = JSON.parse(fs.readFileSync(res1.globalConfigPath, "utf8"));
    expect(preservedConfig.embeddingProvider).toBe("gemini");
    expect(preservedConfig.embeddingApiKey).toBe("my-secret-key");

    // Verify MCP server config does NOT have static env block
    const ompMcp = JSON.parse(fs.readFileSync(res1.ompMcpPath, "utf8"));
    expect(ompMcp.mcpServers.mex).toBeDefined();
    expect(ompMcp.mcpServers.mex.env).toBeUndefined();
  });

  test("installGlobalMex respects XDG_CONFIG_HOME when custom XDG path is set", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-xdg-test-"));
    const fakeHome = path.join(tmpDir, "home");
    const prevXdg = process.env.XDG_CONFIG_HOME;
    process.env.XDG_CONFIG_HOME = path.join(tmpDir, "custom-config");
    try {
      const res = installGlobalMex({
        homeDir: fakeHome,
        mexRootDir: "/opt/mex",
      });
      expect(res.globalConfigPath).toBe(
        path.join(tmpDir, "custom-config", "mex", "config.json")
      );
      expect(fs.existsSync(res.globalConfigPath)).toBe(true);
    } finally {
      if (prevXdg === undefined) {
        delete process.env.XDG_CONFIG_HOME;
      } else {
        process.env.XDG_CONFIG_HOME = prevXdg;
      }
    }
  });

  test("installGlobalMex installs mx binary, global skill, OMP/Pi extensions, and MCP server in one call", () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "mx-global-inst-"));
    const binDir = path.join(fakeHome, ".local", "bin");
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(path.join(binDir, "mex"), "#!/usr/bin/env sh\nexit 1\n");

    const res = installGlobalMex({
      homeDir: fakeHome,
      mexRootDir: "/opt/mex",
    });

    // Binary installed as mx, legacy mex removed
    expect(res.binPath).toBe(path.join(binDir, "mx"));
    expect(fs.existsSync(res.binPath)).toBe(true);
    expect(fs.existsSync(path.join(binDir, "mex"))).toBe(false);

    // Global skill installed under mex
    expect(res.globalSkillPath).toContain(path.join("skills", "mex", "SKILL.md"));
    expect(fs.existsSync(res.globalSkillPath)).toBe(true);

    // Global OMP and Pi extensions installed
    const ompExt = path.join(fakeHome, ".omp", "extensions", "mex", "index.ts");
    const piExt = path.join(fakeHome, ".pi", "extensions", "mex", "index.ts");
    expect(fs.existsSync(ompExt)).toBe(true);
    expect(fs.existsSync(piExt)).toBe(true);
  });
  test("installGlobalMex with harnesses: ['omp'] installs only OMP extension and skips Pi", () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "mx-omp-only-"));
    const res = installGlobalMex({
      homeDir: fakeHome,
      mexRootDir: "/opt/mex",
      harnesses: ["omp"],
    });

    const ompExt = path.join(fakeHome, ".omp", "extensions", "mex", "index.ts");
    const piExt = path.join(fakeHome, ".pi", "extensions", "mex", "index.ts");
    expect(fs.existsSync(ompExt)).toBe(true);
    expect(fs.existsSync(piExt)).toBe(false);
    expect(fs.existsSync(res.ompMcpPath)).toBe(true);
  });

  test("extension code guards session_compact to only run when .vault/00-INDEX.md exists", () => {
    const extensionCode = buildOmpPiExtensionCode("/opt/mex");
    expect(extensionCode).toContain('pi.on("session_compact"');
    expect(extensionCode).toContain("00-INDEX.md");
    expect(extensionCode).toContain('MEX_CLI, "compact"');
  });

  test("extension registers both mx and mex slash commands", () => {
    const extensionCode = buildOmpPiExtensionCode("/opt/mex");
    expect(extensionCode).toContain('registerCommand("mx"');
    expect(extensionCode).toContain('registerCommand("mex"');
  });

  test("skill markdown explains long-running session auto-compaction and vault prerequisite", () => {
    const skillMd = buildSkillMarkdown("/opt/mex");
    expect(skillMd).toContain("Auto-Compaction");
    expect(skillMd).toContain(".vault");
    expect(skillMd).toContain("/mx compact");
  });

  test("marked rules block uses MEX brand and mx command runner", () => {
    const rules = buildMarkedRulesBlock("my-app", "/opt/mex");
    expect(rules).toContain("Memory & Context Protocol — MEX (`my-app`)");
    expect(rules).toContain("mx recall");
  });

  test("uninstallGlobalMex cleans launcher, global skill, and removes mex from ~/.omp/agent/mcp.json", () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "mex-uninst-home-"));
    const ompAgentDir = path.join(fakeHome, ".omp", "agent");
    fs.mkdirSync(ompAgentDir, { recursive: true });
    fs.writeFileSync(
      path.join(ompAgentDir, "mcp.json"),
      JSON.stringify(
        {
          mcpServers: {
            browsermcp: { command: "npx", args: ["-y", "@browsermcp/mcp"] },
          },
        },
        null,
        2
      ),
      "utf8"
    );

    const globalRes = installGlobalMex({
      homeDir: fakeHome,
      mexRootDir: "/opt/mex",
    });
    expect(fs.existsSync(globalRes.binPath)).toBe(true);

    const uninstRes = uninstallGlobalMex({ homeDir: fakeHome });
    expect(fs.existsSync(globalRes.binPath)).toBe(false);
    expect(fs.existsSync(globalRes.globalSkillPath)).toBe(false);
    const ompMcpAfter = JSON.parse(fs.readFileSync(globalRes.ompMcpPath, "utf8"));
    expect(ompMcpAfter.mcpServers.browsermcp).toBeDefined();
    expect(ompMcpAfter.mcpServers.mex).toBeUndefined();
    expect(uninstRes.removedPaths.length).toBeGreaterThan(0);
  });

  test("uninstallProjectHarnesses removes harness adapters and strips marked blocks from AGENTS.md/CLAUDE.md", () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mex-uninst-proj-"));
    fs.mkdirSync(path.join(tmpProject, ".omp"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpProject, ".omp", "settings.json"),
      JSON.stringify({ extensions: ["./extensions/project-harness"] }, null, 2),
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmpProject, "AGENTS.md"),
      "# Existing Project Rules\nKeep this section intact.\n",
      "utf8"
    );

    installProjectHarnesses({
      cwd: tmpProject,
      projectId: "demo-app",
      mexRootDir: "/opt/mex",
      harnesses: ["omp", "pi", "claude", "antigravity"],
      standalone: true,
    });

    // Create a dummy .vault dir to test purge
    fs.mkdirSync(path.join(tmpProject, ".vault", "sessions"), { recursive: true });
    fs.writeFileSync(path.join(tmpProject, ".vault", "00-INDEX.md"), "# Index", "utf8");

    const uninstRes = uninstallProjectHarnesses({
      cwd: tmpProject,
      purgeVault: true,
    });

    expect(fs.existsSync(path.join(tmpProject, ".vault"))).toBe(false);
    expect(fs.existsSync(path.join(tmpProject, ".omp", "extensions", "mex"))).toBe(false);
    expect(fs.existsSync(path.join(tmpProject, ".pi", "extensions", "mex"))).toBe(false);
    expect(fs.existsSync(path.join(tmpProject, ".claude", "commands", "mex.md"))).toBe(false);
    expect(fs.existsSync(path.join(tmpProject, ".agents", "skills", "mex"))).toBe(false);
    expect(fs.existsSync(path.join(tmpProject, ".agents", "rules", "mex.md"))).toBe(false);

    // Check that existing settings in .omp/settings.json preserved original extensions
    const ompSettings = JSON.parse(
      fs.readFileSync(path.join(tmpProject, ".omp", "settings.json"), "utf8")
    );
    expect(ompSettings.extensions).toEqual(["./extensions/project-harness"]);

    // Check AGENTS.md preserved original rules and stripped MEX block
    const agentsMd = fs.readFileSync(path.join(tmpProject, "AGENTS.md"), "utf8");
    expect(agentsMd).toContain("Keep this section intact.");
    expect(agentsMd).not.toContain("<!-- MEX:START -->");
    expect(uninstRes.cleanedItems.length).toBeGreaterThan(0);
  });

  test("uninstallProjectHarnesses drops dedicated Qdrant collection on purge", async () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mx-uninst-drop-"));
    const vaultDir = path.join(tmpProject, ".vault");
    fs.mkdirSync(vaultDir, { recursive: true });
    fs.writeFileSync(
      path.join(vaultDir, "mex.json"),
      JSON.stringify({ qdrantCollection: "mex_drop_me" }),
      "utf8"
    );

    let deletedCollectionUrl = "";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        deletedCollectionUrl = String(input);
        return new Response("", { status: 200 });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const res = uninstallProjectHarnesses({
        cwd: tmpProject,
        purgeVault: true,
        qdrantUrl: "http://localhost:6333",
      });
      expect(deletedCollectionUrl).toContain("/collections/mex_drop_me");
      expect(res.cleanedItems.some((i) => i.includes("mex_drop_me"))).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
