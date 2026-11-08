import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { withFileLock } from "../src/vault/lock";

describe("Concurrency & File Locking", () => {
  test("prevents race condition writes across parallel operations", async () => {
    const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mex-lock-")), "test.txt");
    fs.writeFileSync(tmp, "0");

    const tasks = Array.from({ length: 20 }, async () => {
      await withFileLock(tmp, async () => {
        const val = Number.parseInt(fs.readFileSync(tmp, "utf8"), 10);
        // Microtask yield simulating I/O interleaving without wall-clock sleep
        await Promise.resolve();
        fs.writeFileSync(tmp, String(val + 1));
      });
    });

    await Promise.all(tasks);
    expect(fs.readFileSync(tmp, "utf8")).toBe("20");
  });

  test("cleans up stale lockfile if older process died", async () => {
    const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mex-stale-")), "file.txt");
    const lock = `${tmp}.lock`;
    fs.writeFileSync(tmp, "initial");
    fs.writeFileSync(lock, "stale-pid");

    // Backdate mtime by 10 seconds
    const oldTime = (Date.now() - 10000) / 1000;
    fs.utimesSync(lock, oldTime, oldTime);

    const result = await withFileLock(
      tmp,
      async () => {
        return "success";
      },
      { staleLockMs: 3000 }
    );

    expect(result).toBe("success");
    expect(fs.existsSync(lock)).toBe(false);
  });
});
