import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execSync } from "node:child_process";
import { MexEngine } from "../src/core/engine";
import { runCli } from "../src/cli";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";

describe("Zero-Argument CLI Auto-Compact", () => {
  test("calling 'mex compact' with no arguments auto-compacts using git history", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cli-auto-"));
    execSync("git init -b main", { cwd: tmpDir });
    execSync("git config user.email 'test@example.com'", { cwd: tmpDir });
    execSync("git config user.name 'Test Runner'", { cwd: tmpDir });

    fs.writeFileSync(path.join(tmpDir, "feature.ts"), "export const f = 1;");
    execSync(
      "git add feature.ts && git commit -m 'feat: implement auto compact CLI'",
      { cwd: tmpDir }
    );

    const engine = new MexEngine({
      cwd: tmpDir,
      projectId: "cli-auto-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await runCli(["init"], engine);
    const compactOutput = await runCli(["compact", "--json"], engine);
    const parsed = JSON.parse(compactOutput);
    expect(parsed.session_id).toMatch(/^\d{4}-\d{2}-\d{2}-s01$/);
    expect(fs.existsSync(path.join(tmpDir, parsed.file_path))).toBe(true);

    const sessionContent = fs.readFileSync(
      path.join(tmpDir, parsed.file_path),
      "utf8"
    );
    expect(sessionContent).toContain("auto compact CLI");
  });
});
