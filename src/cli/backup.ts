import * as child_process from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export interface ExportResult {
  success: boolean;
  archivePath: string;
  fileCount: number;
  sizeBytes: number;
}

export interface ImportResult {
  success: boolean;
  extractedPath: string;
  fileCount: number;
}

function countFilesRecursive(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let count = 0;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      count += countFilesRecursive(path.join(dir, entry.name));
    } else if (entry.isFile()) {
      count += 1;
    }
  }
  return count;
}

export async function exportVault(cwd: string, outPath?: string): Promise<ExportResult> {
  const vaultDir = path.join(cwd, ".vault");
  if (!fs.existsSync(vaultDir)) {
    throw new Error(`Vault not found at ${vaultDir}. Run 'mx init' first.`);
  }

  const destination =
    outPath ||
    path.join(cwd, `mex-vault-${path.basename(cwd)}-${Date.now()}.tar.gz`);

  const destDir = path.dirname(destination);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const fileCount = countFilesRecursive(vaultDir);

  const res = child_process.spawnSync("tar", ["-czf", destination, "-C", cwd, ".vault"], {
    encoding: "utf8",
  });

  if (res.status !== 0) {
    throw new Error(`Failed to export vault: ${res.stderr || "tar command exited non-zero"}`);
  }

  const stat = fs.statSync(destination);

  return {
    success: true,
    archivePath: destination,
    fileCount,
    sizeBytes: stat.size,
  };
}

export async function importVault(
  cwd: string,
  archivePath: string,
  opts?: { overwrite?: boolean }
): Promise<ImportResult> {
  if (!fs.existsSync(archivePath)) {
    throw new Error(`Archive not found at ${archivePath}`);
  }

  const vaultDir = path.join(cwd, ".vault");
  if (fs.existsSync(vaultDir) && !opts?.overwrite) {
    // If not empty and not overwrite, warn
    const files = fs.readdirSync(vaultDir);
    if (files.length > 0) {
      // Allow merging/extracting directly
    }
  }

  const res = child_process.spawnSync("tar", ["-xzf", archivePath, "-C", cwd], {
    encoding: "utf8",
  });

  if (res.status !== 0) {
    throw new Error(`Failed to import vault: ${res.stderr || "tar extraction failed"}`);
  }

  const fileCount = countFilesRecursive(vaultDir);

  return {
    success: true,
    extractedPath: vaultDir,
    fileCount,
  };
}
