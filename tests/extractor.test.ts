import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execSync } from "node:child_process";
import {
  buildAutoCompactInput,
  extractGitContext,
  extractOmpUserPrompt,
  extractRecentPlanDetail,
} from "../src/vault/extractor";

describe("Auto-Compaction Extractor", () => {
  test("extracts git commits and touched files into structured CompactInput", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-ext-"));
    execSync("git init -b main", { cwd: tmpDir });
    execSync("git config user.email 'test@example.com'", { cwd: tmpDir });
    execSync("git config user.name 'Test Runner'", { cwd: tmpDir });

    fs.writeFileSync(path.join(tmpDir, "auth.ts"), "export const auth = 1;");
    execSync(
      "git add auth.ts && git commit -m 'feat: implement JWT auth middleware'",
      { cwd: tmpDir }
    );

    fs.writeFileSync(path.join(tmpDir, "redis.ts"), "export const redis = 1;");
    execSync(
      "git add redis.ts && git commit -m 'feat(cache): add token storage in Redis'",
      { cwd: tmpDir }
    );

    const input = buildAutoCompactInput({ cwd: tmpDir });
    expect(input.title).toContain("token storage in Redis");
    expect(input.summary).toContain("JWT auth middleware");
    expect(input.files_touched).toContain("redis.ts");
    expect(input.decisions.length).toBeGreaterThan(0);
    expect(input.decisions.some((d) => d.includes("Redis"))).toBe(true);
  });

  test("handles non-git directory gracefully without throwing", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-nogit-"));
    const input = buildAutoCompactInput({ cwd: tmpDir });
    expect(input.title).toBeDefined();
    expect(input.slug).toBeDefined();
    expect(input.summary).toBeDefined();
    expect(Array.isArray(input.files_touched)).toBe(true);
  });

  test("extractOmpUserPrompt extracts and sanitizes user prompt from history.db", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mx-ext-prompt-"));
    const dbPath = path.join(tmpDir, "history.db");
    execSync(
      `sqlite3 "${dbPath}" "CREATE TABLE history (id INTEGER PRIMARY KEY, prompt TEXT, created_at INTEGER, cwd TEXT);"`
    );
    execSync(
      `sqlite3 "${dbPath}" "INSERT INTO history (prompt, created_at, cwd) VALUES ('/skill:grill-me Build JWT token rotation', 100, '${tmpDir}');"`
    );

    const prompt = extractOmpUserPrompt(tmpDir, dbPath);
    expect(prompt).toBe("Build JWT token rotation");
  });

  test("extractOmpUserPrompt skips compaction slash commands in history.db and retrieves actual user prompt", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mx-ext-prompt-skip-"));
    const dbPath = path.join(tmpDir, "history.db");
    execSync(
      `sqlite3 "${dbPath}" "CREATE TABLE history (id INTEGER PRIMARY KEY, prompt TEXT, created_at INTEGER, cwd TEXT);"`
    );
    execSync(
      `sqlite3 "${dbPath}" "INSERT INTO history (prompt, created_at, cwd) VALUES ('Build JWT token rotation with Redis', 100, '${tmpDir}');"`
    );
    execSync(
      `sqlite3 "${dbPath}" "INSERT INTO history (prompt, created_at, cwd) VALUES ('/mx compact', 200, '${tmpDir}');"`
    );

    const prompt = extractOmpUserPrompt(tmpDir, dbPath);
    expect(prompt).toBe("Build JWT token rotation with Redis");
  });

  test("extractRecentPlanDetail extracts goal and approach from docs/superpowers/plans", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mx-ext-plan-"));
    const plansDir = path.join(tmpDir, "docs", "superpowers", "plans");
    fs.mkdirSync(plansDir, { recursive: true });
    fs.writeFileSync(
      path.join(plansDir, "2026-10-27-feature-plan.md"),
      "# Feature Plan\n\n**Goal:** Build fast vector search.\n\n**Architecture:** Use Qdrant with dual embedder.\n"
    );

    const plan = extractRecentPlanDetail(tmpDir);
    expect(plan).toContain("Build fast vector search");
    expect(plan).toContain("Architecture");
  });
});
