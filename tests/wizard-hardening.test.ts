import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { deriveInitialProjectGoal } from "../src/cli/wizard";

describe("Init Wizard Hardening", () => {
  test("derives goal from package description rather than directory name and flags unconfirmed", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "random-dir-name-"));
    fs.writeFileSync(
      path.join(tmp, "package.json"),
      JSON.stringify({ description: "Fast router for Bun" })
    );

    const res = deriveInitialProjectGoal(tmp);
    expect(res.goal).toBe("Fast router for Bun");
    expect(res.unconfirmed).toBe(true);
  });

  test("derives goal from README.md when package.json lacks description", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "readme-goal-"));
    fs.writeFileSync(
      path.join(tmp, "README.md"),
      "# Awesome Tool\n\nA local memory engine for AI coding agents.\n"
    );

    const res = deriveInitialProjectGoal(tmp);
    expect(res.goal).toBe("A local memory engine for AI coding agents.");
    expect(res.unconfirmed).toBe(true);
  });

  test("never uses bare directory name as goal when files are absent", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "empty-dir-"));
    const dirName = path.basename(tmp);

    const res = deriveInitialProjectGoal(tmp);
    expect(res.goal).not.toBe(dirName);
    expect(res.goal.length).toBeGreaterThan(10);
    expect(res.unconfirmed).toBe(true);
  });
});
