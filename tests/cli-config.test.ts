import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runCli } from "../src/cli";
import type { MexEngine } from "../src/core/engine";

describe("CLI Config Commands", () => {
  test("mex config path prints global and project config file paths", async () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cli-cfg-"));
    const mockEngine = {
      vault: { cwd: tmpProject },
    } as unknown as MexEngine;
    const out = await runCli(["config", "path"], mockEngine);

    const parsed = JSON.parse(out);
    expect(parsed.globalConfig).toBeDefined();
    expect(parsed.globalConfig.path).toContain("config.json");
    expect(typeof parsed.globalConfig.exists).toBe("boolean");
    expect(parsed.projectConfig).toBeDefined();
    expect(parsed.projectConfig.path).toBe(path.join(tmpProject, ".vault", "mex.json"));
  });

  test("mex config show outputs resolved configuration", async () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cli-show-"));
    const mockEngine = {
      vault: { cwd: tmpProject },
    } as unknown as MexEngine;
    const out = await runCli(["config", "show"], mockEngine);

    const parsed = JSON.parse(out);
    expect(parsed.embeddingProvider).toBeDefined();
    expect(parsed.qdrantUrl).toBeDefined();
    expect(parsed.qdrantCollection).toBeDefined();
  });

  test("mx --help lists config command and uses mx binary name", async () => {
    const help = await runCli(["--help"]);
    expect(help).toContain("config [path|show]");
    expect(help).toContain("mx <command>");
  });
});
