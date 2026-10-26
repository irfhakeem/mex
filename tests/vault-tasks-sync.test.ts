import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { VaultManager } from "../src/vault/manager";

describe("VaultManager Task Synchronization", () => {
  test("marks finished tasks as completed and adds new pending tasks into 00-INDEX.md", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-sync-"));
    const vm = new VaultManager(tmpDir, "sync-proj");
    await vm.initVault("Task sync demo");

    // Manually add tasks to index
    const indexPath = path.join(tmpDir, ".vault", "00-INDEX.md");
    let content = fs.readFileSync(indexPath, "utf8");
    content = content.replace(
      "## Active Open Tasks\n- [ ] No pending open tasks.",
      "## Active Open Tasks\n- [ ] Setup Redis connection\n- [ ] Add unit tests"
    );
    fs.writeFileSync(indexPath, content, "utf8");

    // Sesi 1 menyelesaikan "Setup Redis connection"
    await vm.writeCompactedSession({
      title: "Redis Setup",
      slug: "redis-setup",
      summary: "Connected to Redis cluster and verified ping.",
      decisions: [],
      open_tasks: ["Add integration tests"],
      tags: ["redis"],
      files_touched: ["src/redis.ts"],
    });

    const indexAfter = fs.readFileSync(indexPath, "utf8");
    expect(indexAfter).toContain("- [x] Setup Redis connection");
    expect(indexAfter).toContain("- [ ] Add unit tests");
    expect(indexAfter).toContain("- [ ] Add integration tests");
  });
});
