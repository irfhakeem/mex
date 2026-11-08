import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runCli } from "../src/cli";
import type { MexEngine } from "../src/core/engine";

describe("CLI Config Commands", () => {
  test("mx config path returns human-readable text by default and json with --json", async () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cli-cfg-"));
    const mockEngine = {
      vault: { cwd: tmpProject },
    } as unknown as MexEngine;

    const humanOut = await runCli(["config", "path"], mockEngine);
    expect(humanOut).toContain("Configuration Paths");
    expect(humanOut).toContain("Global Config:");
    expect(() => JSON.parse(humanOut)).toThrow();

    const jsonOut = await runCli(["config", "path", "--json"], mockEngine);
    const parsed = JSON.parse(jsonOut);
    expect(parsed.globalConfig).toBeDefined();
    expect(parsed.projectConfig).toBeDefined();
    expect(parsed.projectConfig.path).toBe(path.join(tmpProject, ".vault", "mex.json"));
  });

  test("mx config show returns human-readable text by default and json with --json", async () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cli-show-"));
    const mockEngine = {
      vault: { cwd: tmpProject },
    } as unknown as MexEngine;

    const humanOut = await runCli(["config", "show"], mockEngine);
    expect(humanOut).toContain("Active Configuration");
    expect(humanOut).toContain("Embedding Provider:");
    expect(() => JSON.parse(humanOut)).toThrow();

    const jsonOut = await runCli(["config", "show", "--json"], mockEngine);
    const parsed = JSON.parse(jsonOut);
    expect(parsed.embeddingProvider).toBeDefined();
    expect(parsed.qdrantUrl).toBeDefined();
  });

  test("mx --help lists config command and --json option", async () => {
    const help = await runCli(["--help"]);
    expect(help).toContain("config [path|show]");
    expect(help).toContain("mx <command>");
    expect(help).toContain("--json");
  });

  test("mx bootstrap returns markdown by default and structured json with --json", async () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cli-boot-"));
    const mockEngine = {
      vault: { cwd: tmpProject },
      projectId: "boot-test",
      bootstrap: async () => ({
        projectId: "boot-test",
        indexMarkdown: "# Hub",
        decisionsMarkdown: "# Decisions",
        latestSession: null,
      }),
    } as unknown as MexEngine;

    const mdOut = await runCli(["bootstrap"], mockEngine);
    expect(mdOut).toContain("# MEX Bootstrap");
    expect(() => JSON.parse(mdOut)).toThrow();

    const jsonOut = await runCli(["bootstrap", "--json"], mockEngine);
    const parsed = JSON.parse(jsonOut);
    expect(parsed.projectId).toBe("boot-test");
    expect(parsed.indexMarkdown).toBe("# Hub");
  });

  test("mx -v displays MEX project name and mx CLI command", async () => {
    const version = await runCli(["-v"]);
    expect(version).toContain("mex v1.0.0");
    expect(version).toContain("(CLI: mx)");
  });

  test("mx init -y derives goal and marks unconfirmed instead of using directory name", async () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "my test app "));
    let capturedGoal: string | undefined = undefined;
    const mockEngine = {
      vault: { cwd: tmpProject },
      projectId: "my_test_app",
      init: async (goal?: string) => {
        capturedGoal = goal;
        return {
          vaultPath: path.join(tmpProject, ".vault"),
          indexPath: path.join(tmpProject, ".vault", "00-INDEX.md"),
        };
      },
    } as unknown as MexEngine;

    await runCli(["init", "-y"], mockEngine);
    expect(capturedGoal).toBeDefined();
    expect(capturedGoal).toContain("[UNCONFIRMED]");
    expect(capturedGoal).not.toBe("my_test_app");
  });
});
