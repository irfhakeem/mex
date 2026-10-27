import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { CompactInput } from "../types";

export interface GitContext {
  filesTouched: string[];
  commitMessages: string[];
  branch: string;
}

export function extractGitContext(
  cwd: string,
  lastSessionDate?: string
): GitContext {
  try {
    const isGit = execSync("git rev-parse --is-inside-work-tree", {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (isGit !== "true") {
      return { filesTouched: [], commitMessages: [], branch: "" };
    }
  } catch {
    return { filesTouched: [], commitMessages: [], branch: "" };
  }

  let branch = "";
  try {
    branch = execSync("git branch --show-current", {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {}

  const commitMessages: string[] = [];
  try {
    const sinceArg = lastSessionDate ? `--since="${lastSessionDate}"` : "-n 10";
    const logOut = execSync(`git log ${sinceArg} --pretty=format:"%s"`, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (logOut) {
      commitMessages.push(
        ...logOut.split("\n").map((s) => s.trim()).filter(Boolean)
      );
    }
  } catch {}

  const filesTouchedSet = new Set<string>();
  try {
    const statusOut = execSync("git status --porcelain", {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (statusOut) {
      for (const line of statusOut.split("\n")) {
        const file = line.slice(3).trim();
        if (file && !file.startsWith(".vault/")) {
          filesTouchedSet.add(file);
        }
      }
    }
  } catch {}

  try {
    const diffOut = execSync("git diff --name-only HEAD~1", {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (diffOut) {
      for (const file of diffOut.split("\n")) {
        const f = file.trim();
        if (f && !f.startsWith(".vault/")) {
          filesTouchedSet.add(f);
        }
      }
    }
  } catch {}

  return {
    filesTouched: Array.from(filesTouchedSet),
    commitMessages,
    branch,
  };
}

export function extractOmpRecentRecap(
  cwd: string,
  dbPath?: string
): string | null {
  const targetDb =
    dbPath || path.join(os.homedir(), ".omp", "agent", "history.db");
  if (!fs.existsSync(targetDb)) return null;

  try {
    // Escape single quotes for sqlite query
    const escapedCwd = cwd.replace(/'/g, "''");
    const query = `SELECT recap FROM session_recaps WHERE cwd = '${escapedCwd}' ORDER BY created_at DESC LIMIT 1;`;
    const res = execSync(`sqlite3 "${targetDb}" "${query}"`, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
    }).trim();
    return res || null;
  } catch {
    return null;
  }
}

export function extractOmpUserPrompt(
  cwd: string,
  dbPath?: string
): string | null {
  const targetDb =
    dbPath || path.join(os.homedir(), ".omp", "agent", "history.db");
  if (!fs.existsSync(targetDb)) return null;

  try {
    const escapedCwd = cwd.replace(/'/g, "''");
    const query = `SELECT prompt FROM history WHERE cwd = '${escapedCwd}' AND prompt NOT LIKE '/mx compact%' AND prompt NOT LIKE '/mex compact%' AND prompt NOT LIKE '/compact%' ORDER BY created_at DESC LIMIT 1;`;
    const res = execSync(`sqlite3 "${targetDb}" "${query}"`, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
    }).trim();
    if (!res) return null;

    const sanitized = res
      .replace(/^\/skill:[a-zA-Z0-9_-]+\s+/i, "")
      .replace(/^\/(mx|mex)\s+[a-zA-Z0-9_-]+\s*/i, "")
      .trim();

    return sanitized ? sanitized.slice(0, 2000) : null;
  } catch {
    return null;
  }
}

export function extractRecentPlanDetail(cwd: string): string | null {
  const plansDir = path.join(cwd, "docs", "superpowers", "plans");
  if (fs.existsSync(plansDir)) {
    try {
      const files = fs
        .readdirSync(plansDir)
        .filter((f) => f.endsWith(".md"))
        .sort()
        .reverse();
      if (files.length > 0) {
        const latestPlanPath = path.join(plansDir, files[0]);
        const content = fs.readFileSync(latestPlanPath, "utf8").trim();
        if (content) {
          return content.slice(0, 4000);
        }
      }
    } catch {}
  }

  const planMd = path.join(cwd, "PLAN.md");
  if (fs.existsSync(planMd)) {
    try {
      const content = fs.readFileSync(planMd, "utf8").trim();
      if (content) {
        return content.slice(0, 4000);
      }
    } catch {}
  }

  return null;
}

export interface BuildAutoCompactInputOptions {
  cwd: string;
  lastSessionDate?: string;
  openTasks?: string[];
}

export function buildAutoCompactInput(
  opts: BuildAutoCompactInputOptions
): CompactInput {
  const git = extractGitContext(opts.cwd, opts.lastSessionDate);
  const recap = extractOmpRecentRecap(opts.cwd);

  let rawTitle = "";
  if (git.commitMessages.length > 0) {
    rawTitle = git.commitMessages[0];
  } else if (recap) {
    const firstSentence = recap.split(/[.!?]\s+/)[0];
    rawTitle = firstSentence.slice(0, 60);
  } else if (git.filesTouched.length > 0) {
    rawTitle = `Update ${git.filesTouched.slice(0, 2).join(", ")}`;
  } else {
    rawTitle = `Working Session in ${path.basename(opts.cwd)}`;
  }

  // Clean title
  const title = rawTitle
    .replace(/^(feat|fix|chore|docs|refactor|test|style|perf)(\([^)]+\))?:\s*/i, "")
    .replace(/^["']|["']$/g, "")
    .trim() || "Working Session";

  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "session-work";

  const summaryParts: string[] = [];
  if (recap) {
    summaryParts.push(recap);
  }
  if (git.commitMessages.length > 0) {
    summaryParts.push(
      `Recent Commits:\n${git.commitMessages.map((m) => `- ${m}`).join("\n")}`
    );
  }
  if (summaryParts.length === 0) {
    summaryParts.push("Routine maintenance and context checkpoint.");
  }
  const summary = summaryParts.join("\n\n");

  const decisions: string[] = [];
  for (const msg of git.commitMessages) {
    if (
      msg.match(/^(feat|refactor|decision|fix)(\([^)]+\))?:/i) ||
      msg.toLowerCase().includes("adr")
    ) {
      decisions.push(msg);
    }
  }

  const tagsSet = new Set<string>(["auto-compact"]);
  if (git.branch) tagsSet.add(git.branch);
  for (const f of git.filesTouched) {
    const ext = path.extname(f).slice(1);
    if (ext && ext.length <= 4) tagsSet.add(ext);
  }

  const user_prompt = extractOmpUserPrompt(opts.cwd);
  const plan_detail = extractRecentPlanDetail(opts.cwd);

  return {
    title,
    slug,
    summary,
    decisions,
    open_tasks: opts.openTasks || [],
    tags: Array.from(tagsSet),
    files_touched: git.filesTouched,
    user_prompt: user_prompt || undefined,
    plan_detail: plan_detail || undefined,
  };
}
