import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { VaultManager } from "../src/vault/manager";

describe("VaultManager", () => {
  test("throws clear error when bootstrap called before initVault", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-uninit-"));
    const vm = new VaultManager(tmpDir, "uninit-proj");
    await expect(vm.bootstrap()).rejects.toThrow(
      "Vault not initialized. Run 'mex init' first."
    );
  });

  test("initializes vault, chains s01 -> s02 without broken [[none]] link, and bootstraps latest state", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-vault-"));
    const vm = new VaultManager(tmpDir, "demo-proj");

    await vm.initVault("Build resilient AI memory engine");

    const s1 = await vm.writeCompactedSession(
      {
        title: "Auth JWT Setup",
        slug: "auth-jwt",
        summary: "Implemented JWT middleware.",
        decisions: ["Use HS256 for local dev"],
        open_tasks: ["Add refresh token rotation"],
        tags: ["auth"],
        files_touched: ["src/auth.ts"],
      },
      new Date("2026-10-26T10:00:00.000Z")
    );
    expect(s1.meta.session_id).toBe("2026-10-26-s01");
    expect(s1.meta.prev_session).toBe("none");
    expect(s1.body).not.toContain("[[none]]");

    const s2 = await vm.writeCompactedSession(
      {
        title: "Refresh Token Rotation",
        slug: "refresh-token",
        summary: "Added Redis token rotation.",
        decisions: ["TTL 7 days"],
        open_tasks: ["Write integration tests"],
        tags: ["auth", "redis"],
        files_touched: ["src/redis.ts"],
      },
      new Date("2026-10-26T12:00:00.000Z")
    );
    expect(s2.meta.session_id).toBe("2026-10-26-s02");
    expect(s2.meta.prev_session).toBe("[[2026-10-26-s01-auth-jwt]]");
    expect(s2.body).toContain("[[2026-10-26-s01-auth-jwt]]");

    const boot = await vm.bootstrap();
    expect(boot.projectId).toBe("demo-proj");
    expect(boot.latestSession?.meta.session_id).toBe("2026-10-26-s02");
    expect(boot.indexMarkdown).toContain("[[2026-10-26-s02-refresh-token]]");
  });
});
