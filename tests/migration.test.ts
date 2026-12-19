import { describe, expect, test } from "bun:test";
import { VaultMigrator } from "../src/vault/migration";
import { ensurePayloadIndexes, QdrantVectorStore } from "../src/vector/qdrant";
import { runCli } from "../src/cli";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("Vault Migrations (Schema 1 -> 2)", () => {
  test("migrates legacy .vault directory to include STATE.md, decisions/ and schema_version without data loss", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-mig-"));
    const vault = path.join(tmp, ".vault");
    fs.mkdirSync(path.join(vault, "sessions"), { recursive: true });

    fs.writeFileSync(
      path.join(vault, "00-INDEX.md"),
      [
        "---",
        "project: 'mig-proj'",
        "latest_session: '[[s01]]'",
        "---",
        "# Project Knowledge Hub",
        "- **Core Goal**: Test Migration",
        "## Active Open Tasks",
        "- [ ] Finish migration",
      ].join("\n")
    );

    const migrator = new VaultMigrator(tmp);
    const check = await migrator.checkMigrationNeeded();
    expect(check.needed).toBe(true);

    const dryRun = await migrator.migrate({ dryRun: true });
    expect(dryRun.actions.length).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(vault, "STATE.md"))).toBe(false);

    await migrator.migrate({ dryRun: false });
    expect(fs.existsSync(path.join(vault, "STATE.md"))).toBe(true);
    expect(fs.existsSync(path.join(vault, "decisions"))).toBe(true);
    expect(fs.existsSync(path.join(vault, "events"))).toBe(true);

    // Verify 00-INDEX.md preserved contents and received schema_version: 2
    const indexContent = fs.readFileSync(path.join(vault, "00-INDEX.md"), "utf8");
    expect(indexContent).toContain("schema_version: 2");
    expect(indexContent).toContain("- **Core Goal**: Test Migration");
    expect(indexContent).toContain("- [ ] Finish migration");

    // Verify STATE.md derived from 00-INDEX.md
    const stateContent = fs.readFileSync(path.join(vault, "STATE.md"), "utf8");
    expect(stateContent).toContain("schema_version: 2");
    expect(stateContent).toContain("Test Migration");
    expect(stateContent).toContain("Finish migration");

    const recheck = await migrator.checkMigrationNeeded();
    expect(recheck.needed).toBe(false);

    // Running migrate twice is a no-op
    const noopRun = await migrator.migrate({ dryRun: false });
    expect(noopRun.actions.length).toBe(0);
    expect(noopRun.migratedFiles.length).toBe(0);
  });

  test("migrates legacy sessions and decisions without data loss", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-mig-files-"));
    const vault = path.join(tmp, ".vault");
    const sessions = path.join(vault, "sessions");
    fs.mkdirSync(sessions, { recursive: true });

    fs.writeFileSync(
      path.join(vault, "00-INDEX.md"),
      ["---", "project: 'session-proj'", "---", "# Hub"].join("\n")
    );

    const s1Path = path.join(sessions, "s01.md");
    fs.writeFileSync(
      s1Path,
      [
        "---",
        "project: 'session-proj'",
        "session_id: 's01'",
        "title: 'Session One'",
        "---",
        "# Session One Body",
        "Important session notes.",
      ].join("\n")
    );

    const legacyDecisionsPath = path.join(vault, "decisions.md");
    fs.writeFileSync(
      legacyDecisionsPath,
      [
        "---",
        "project: 'session-proj'",
        "---",
        "# Architecture Decisions",
        "ADR 1: Use Redis",
      ].join("\n")
    );

    const migrator = new VaultMigrator(vault);
    const result = await migrator.migrate();
    expect(result.migratedFiles.length).toBeGreaterThan(0);

    const s1Migrated = fs.readFileSync(s1Path, "utf8");
    expect(s1Migrated).toContain("schema_version: 2");
    expect(s1Migrated).toContain("Important session notes.");

    const decisionsMigrated = fs.readFileSync(legacyDecisionsPath, "utf8");
    expect(decisionsMigrated).toContain("schema_version: 2");
    expect(decisionsMigrated).toContain("ADR 1: Use Redis");
  });

  test("mx migrate CLI command works with --dry-run and execution", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mex-mig-cli-"));
    const vault = path.join(tmp, ".vault");
    fs.mkdirSync(path.join(vault, "sessions"), { recursive: true });
    fs.writeFileSync(
      path.join(vault, "00-INDEX.md"),
      ["---", "project: 'cli-proj'", "---", "# Hub", "- **Core Goal**: CLI Test"].join("\n")
    );

    const originalCwd = process.cwd();
    try {
      process.chdir(tmp);

      // Dry run via CLI
      const dryOutput = await runCli(["migrate", "--dry-run"]);
      expect(dryOutput).toContain("Dry run");
      expect(fs.existsSync(path.join(vault, "STATE.md"))).toBe(false);

      // Actual run via CLI
      const runOutput = await runCli(["migrate"]);
      expect(runOutput).toContain("completed");
      expect(fs.existsSync(path.join(vault, "STATE.md"))).toBe(true);

      // Second run is a no-op
      const secondOutput = await runCli(["migrate"]);
      expect(secondOutput).toContain("already up to date");
    } finally {
      process.chdir(originalCwd);
    }
  });

  test("ensurePayloadIndexes creates payload indexes in Qdrant", async () => {
    const createdIndices: string[] = [];
    const mockFetch = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const u = String(url);
      if (u.includes("/index") && init?.method === "PUT") {
        const body = JSON.parse(init.body as string);
        createdIndices.push(body.field_name);
        return new Response(JSON.stringify({ result: { status: "ok" } }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: { status: "ok" } }), { status: 200 });
    };

    const qdrant = new QdrantVectorStore(
      { url: "http://localhost:6333", collection: "test-indexes" },
      mockFetch as unknown as typeof fetch
    );

    await ensurePayloadIndexes(qdrant);
    expect(createdIndices).toContain("project_id");
    expect(createdIndices).toContain("type");
    expect(createdIndices).toContain("status");
    expect(createdIndices).toContain("tags");
    expect(createdIndices).toContain("paths");
    expect(createdIndices).toContain("date");
  });
});
