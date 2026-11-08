import * as fs from "node:fs";
import * as path from "node:path";

export interface LockOptions {
  maxRetries?: number;
  retryDelayMs?: number;
  staleLockMs?: number;
}

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

export async function withFileLock<T>(
  filePath: string,
  fn: () => Promise<T>,
  opts?: LockOptions
): Promise<T> {
  const maxRetries = opts?.maxRetries ?? 100;
  const retryDelayMs = opts?.retryDelayMs ?? 20;
  const staleLockMs = opts?.staleLockMs ?? 5000;
  const lockPath = `${filePath}.lock`;

  let handle: fs.promises.FileHandle | null = null;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      handle = await fs.promises.open(lockPath, "wx");
      await handle.writeFile(`${process.pid}\n`, "utf8");
      break;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") {
        try {
          const stats = await fs.promises.stat(lockPath);
          if (Date.now() - stats.mtimeMs > staleLockMs) {
            await fs.promises.unlink(lockPath).catch(() => {});
          }
        } catch {
          // Lock was released in the meantime
        }
        await delay(retryDelayMs);
      } else {
        throw err;
      }
    }
  }

  if (!handle) {
    throw new Error(`Failed to acquire lock for ${filePath} after ${maxRetries} retries`);
  }

  try {
    return await fn();
  } finally {
    if (handle) {
      await handle.close().catch(() => {});
      await fs.promises.unlink(lockPath).catch(() => {});
    }
  }
}
