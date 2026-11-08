import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { exportVault, importVault } from "../src/cli/backup";
import { VaultManager } from "../src/vault/manager";
import { DecisionManager } from "../src/vault/decisions";
import { runCli } from "../src/cli";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";

describe("mx export & mx import", () => {
  test("exports and imports .vault directory cleanly across directories", async () => {
    const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-export-src-"));
    const vm = new VaultManager(srcDir, "export-proj");
    await vm.initVault("Export Project Goal");

    const dm = new DecisionManager(srcDir);
    await dm.addDecision({
      decisionId: "D-999",
      title: "Exported Decision",
      decision: "Test backup",
      rationale: "Ensure disaster recovery",
    });

    const archivePath = path.join(os.tmpdir(), `mex-backup-${Date.now()}.tar.gz`);
    const exp = await exportVault(srcDir, archivePath);
    expect(fs.existsSync(exp.archivePath)).toBe(true);
    expect(exp.fileCount).toBeGreaterThan(0);
    expect(exp.sizeBytes).toBeGreaterThan(0);

    const destDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-import-dest-"));
    const imp = await importVault(destDir, exp.archivePath);
    expect(imp.fileCount).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(destDir, ".vault", "00-INDEX.md"))).toBe(true);

    const destDm = new DecisionManager(destDir);
    const restored = await destDm.getDecision("D-999");
    expect(restored).not.toBeNull();
    expect(restored?.title).toBe("Exported Decision");

    // Cleanup archive
    fs.unlinkSync(exp.archivePath);
  });

  test("CLI mx export and mx import work via command line", async () => {
    const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cli-exp-"));
    const engine = new MexEngine({
      cwd: srcDir,
      projectId: "cli-exp-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });
    await engine.init("CLI Backup Goal");

    const archiveFile = path.join(os.tmpdir(), `cli-backup-${Date.now()}.tar.gz`);
    const expOut = await runCli(["export", "--out", archiveFile, "--json"], engine);
    const parsedExp = JSON.parse(expOut);
    expect(parsedExp.success).toBe(true);
    expect(fs.existsSync(archiveFile)).toBe(true);

    const destDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cli-imp-"));
    const destEngine = new MexEngine({
      cwd: destDir,
      projectId: "cli-exp-proj",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    const impOut = await runCli(["import", "--in", archiveFile, "--json"], destEngine);
    const parsedImp = JSON.parse(impOut);
    expect(parsedImp.success).toBe(true);
    expect(fs.existsSync(path.join(destDir, ".vault", "00-INDEX.md"))).toBe(true);

    fs.unlinkSync(archiveFile);
  });
});
