import { exec, spawnSync } from "node:child_process";
import type { ProjectState, StateMilestone } from "../types";

export function verifyCommitEvidence(commitSha: string, cwd?: string): boolean {
  if (!commitSha || typeof commitSha !== "string") {
    return false;
  }
  const sha = commitSha.trim().replace(/^commit:\s*/i, "").trim();
  if (!sha || !/^[0-9a-fA-F]{7,40}$/.test(sha)) {
    return false;
  }
  try {
    const res = spawnSync("git", ["merge-base", "--is-ancestor", sha, "HEAD"], {
      cwd: cwd || process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

export function verifyTestEvidence(
  testCommand: string,
  cwd?: string
): Promise<{ success: boolean; exitCode: number; output: string }> {
  const { promise, resolve } = Promise.withResolvers<{
    success: boolean;
    exitCode: number;
    output: string;
  }>();

  if (!testCommand || typeof testCommand !== "string") {
    return Promise.resolve({
      success: false,
      exitCode: -1,
      output: "Empty test command",
    });
  }

  const cmd = testCommand.trim().replace(/^test:\s*/i, "").trim();
  if (!cmd) {
    return Promise.resolve({
      success: false,
      exitCode: -1,
      output: "Empty test command",
    });
  }

  exec(
    cmd,
    {
      cwd: cwd || process.cwd(),
      timeout: 60000,
      maxBuffer: 10 * 1024 * 1024,
      shell: process.env.SHELL || "/bin/sh",
      env: { ...process.env, MEX_EVIDENCE_CHILD: "1" },
    },
    (error, stdout, stderr) => {
      const output = `${stdout ?? ""}${stderr ?? ""}`.trim();
      const exitCode = error
        ? typeof error.code === "number"
          ? error.code
          : 1
        : 0;
      resolve({
        success: exitCode === 0,
        exitCode,
        output: output || (error ? error.message : ""),
      });
    }
  );

  return promise;
}

export async function verifyMilestoneEvidence(
  milestone: StateMilestone,
  cwd?: string
): Promise<{ valid: boolean; reason?: string; type?: "commit" | "test" | "none" }> {
  if (milestone.status !== "done") {
    return { valid: true, type: "none" };
  }

  const rawEvidence = (milestone.evidence || "").trim();
  if (!rawEvidence) {
    return {
      valid: false,
      reason: `Missing evidence for completed milestone "${milestone.id}" (${milestone.title})`,
      type: "none",
    };
  }

  const parts = rawEvidence
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean);

  let detectedType: "commit" | "test" | "none" = "none";

  for (const part of parts) {
    const isCommit =
      part.toLowerCase().startsWith("commit:") ||
      /^[0-9a-fA-F]{7,40}$/.test(part);

    if (isCommit) {
      detectedType = "commit";
      const sha = part.replace(/^commit:\s*/i, "").trim();
      const reachable = verifyCommitEvidence(sha, cwd);
      if (!reachable) {
        return {
          valid: false,
          reason: `Commit SHA "${sha}" is not reachable from HEAD`,
          type: "commit",
        };
      }
    } else {
      detectedType = "test";
      const cmd = part.replace(/^test:\s*/i, "").trim();
      const testRes = await verifyTestEvidence(cmd, cwd);
      if (!testRes.success) {
        return {
          valid: false,
          reason: `Test command failed with exit code ${testRes.exitCode}: ${testRes.output || "No output"}`,
          type: "test",
        };
      }
    }
  }

  return { valid: true, type: detectedType };
}

export async function verifyAllMilestones(
  state: ProjectState,
  cwd?: string
): Promise<{
  allValid: boolean;
  results: Array<{ milestone: StateMilestone; valid: boolean; reason?: string }>;
}> {
  const results: Array<{
    milestone: StateMilestone;
    valid: boolean;
    reason?: string;
  }> = [];

  let allValid = true;

  for (const milestone of state.milestones || []) {
    const check = await verifyMilestoneEvidence(milestone, cwd);
    if (!check.valid) {
      allValid = false;
    }
    results.push({
      milestone,
      valid: check.valid,
      ...(check.reason !== undefined ? { reason: check.reason } : {}),
    });
  }

  return {
    allValid,
    results,
  };
}
