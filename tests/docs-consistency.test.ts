import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

describe("Documentation Consistency & Naming Alignment", () => {
  const root = path.resolve(__dirname, "..");
  const readmePath = path.join(root, "README.md");
  const securityDocPath = path.join(root, "docs", "SECURITY.md");
  const troubleshootingDocPath = path.join(root, "docs", "TROUBLESHOOTING.md");

  test("README.md has no duplicate numbered sections", () => {
    const raw = fs.readFileSync(readmePath, "utf8");
    const headings = raw.match(/^##\s+(\d+)\./gm) || [];
    const numbers = headings.map((h) => h.replace(/^##\s+/, "").replace(/\./, ""));
    const duplicates = numbers.filter((n, idx) => numbers.indexOf(n) !== idx);
    expect(duplicates).toEqual([]);
  });

  test("README.md consistently refers to skill at ~/.agents/skills/mex/SKILL.md", () => {
    const raw = fs.readFileSync(readmePath, "utf8");
    expect(raw).not.toContain("~/.agents/skills/mx");
    expect(raw).toContain("~/.agents/skills/mex/SKILL.md");
  });

  test("docs/SECURITY.md and docs/TROUBLESHOOTING.md exist and cover core hardening requirements", () => {
    expect(fs.existsSync(securityDocPath)).toBe(true);
    expect(fs.existsSync(troubleshootingDocPath)).toBe(true);

    const sec = fs.readFileSync(securityDocPath, "utf8");
    expect(sec).toContain("Secret Redaction");
    expect(sec).toContain("Fenced Reference Context");

    const trouble = fs.readFileSync(troubleshootingDocPath, "utf8");
    expect(trouble).toContain("Vector Store");
    expect(trouble).toContain("mx doctor");
  });
});
