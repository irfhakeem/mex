import * as fs from "node:fs";
import * as path from "node:path";
import { parseSessionMarkdown } from "./frontmatter";
import type { SessionNode } from "../types";

export interface RollupOptions {
  keepRecent?: number;
  milestoneTitle?: string;
  milestoneId?: string;
}

export interface RollupResult {
  milestonePath: string;
  milestoneId: string;
  archivedSessions: string[];
  keptSessions: string[];
}

export class SessionRollupManager {
  readonly vaultDir: string;
  readonly sessionsDir: string;
  readonly milestonesDir: string;
  readonly archiveDir: string;
  readonly indexPath: string;

  constructor(cwdOrVault: string) {
    const normalized = cwdOrVault.replace(/[/\\]+$/, "");
    this.vaultDir = normalized.endsWith(".vault")
      ? normalized
      : path.join(normalized, ".vault");
    this.sessionsDir = path.join(this.vaultDir, "sessions");
    this.milestonesDir = path.join(this.vaultDir, "milestones");
    this.archiveDir = path.join(this.vaultDir, "archive", "sessions");
    this.indexPath = path.join(this.vaultDir, "00-INDEX.md");
  }

  private ensureDirs(): void {
    if (!fs.existsSync(this.milestonesDir)) {
      fs.mkdirSync(this.milestonesDir, { recursive: true });
    }
    if (!fs.existsSync(this.archiveDir)) {
      fs.mkdirSync(this.archiveDir, { recursive: true });
    }
  }

  async rollup(opts?: RollupOptions): Promise<RollupResult> {
    this.ensureDirs();
    const keepCount = typeof opts?.keepRecent === "number" ? opts.keepRecent : 5;

    if (!fs.existsSync(this.sessionsDir)) {
      throw new Error(`Sessions directory not found at ${this.sessionsDir}`);
    }

    const sessionFiles = fs
      .readdirSync(this.sessionsDir)
      .filter((f) => f.endsWith(".md"))
      .sort();

    if (sessionFiles.length <= keepCount) {
      return {
        milestonePath: "",
        milestoneId: "",
        archivedSessions: [],
        keptSessions: sessionFiles,
      };
    }

    const toArchive = sessionFiles.slice(0, sessionFiles.length - keepCount);
    const toKeep = sessionFiles.slice(sessionFiles.length - keepCount);

    const existingMilestones = fs.existsSync(this.milestonesDir)
      ? fs.readdirSync(this.milestonesDir).filter((f) => f.endsWith(".md"))
      : [];
    const mSeq = String(existingMilestones.length + 1).padStart(2, "0");
    const milestoneId = opts?.milestoneId || `M-${mSeq}`;
    const milestoneTitle = opts?.milestoneTitle || `Milestone ${mSeq} Rollup`;
    const milestoneSlug = milestoneTitle
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const milestoneFilename = `${milestoneId}-${milestoneSlug}.md`;
    const milestonePath = path.join(this.milestonesDir, milestoneFilename);

    // Read sessions to archive
    const sessionSummaries: Array<{ stem: string; title: string; date: string; summary: string }> = [];
    for (const f of toArchive) {
      const fullPath = path.join(this.sessionsDir, f);
      const raw = fs.readFileSync(fullPath, "utf8");
      try {
        const parsed = parseSessionMarkdown(raw);
        sessionSummaries.push({
          stem: f.replace(/\.md$/, ""),
          title: parsed.meta.title || f,
          date: parsed.meta.date ? parsed.meta.date.slice(0, 10) : "",
          summary: parsed.body.slice(0, 200).replace(/\n+/g, " "),
        });
      } catch {
        sessionSummaries.push({
          stem: f.replace(/\.md$/, ""),
          title: f,
          date: "",
          summary: "",
        });
      }
    }

    // Write milestone rollup file
    const milestoneMarkdown = [
      "---",
      "schema_version: 2",
      `milestone_id: ${JSON.stringify(milestoneId)}`,
      `title: ${JSON.stringify(milestoneTitle)}`,
      `date: ${JSON.stringify(new Date().toISOString().slice(0, 10))}`,
      `rolled_up_sessions: ${JSON.stringify(toArchive.map((f) => f.replace(/\.md$/, "")))}`,
      "---",
      "",
      `# ${milestoneId}: ${milestoneTitle}`,
      "",
      `This milestone archives ${toArchive.length} past sessions to keep \`00-INDEX.md\` and the working vault lean.`,
      "",
      "## Rolled-Up Sessions",
      ...sessionSummaries.map(
        (s) => `- **[[${s.stem}]]** (${s.date}): ${s.title}`
      ),
      "",
    ].join("\n");

    fs.writeFileSync(milestonePath, milestoneMarkdown, "utf8");

    // Move archived sessions to archive/
    for (const f of toArchive) {
      const src = path.join(this.sessionsDir, f);
      const dest = path.join(this.archiveDir, f);
      fs.renameSync(src, dest);
    }

    // Update 00-INDEX.md to prune old session history links
    this.updateIndexHistory(toKeep, milestoneId, milestoneSlug, milestoneTitle);

    return {
      milestonePath,
      milestoneId,
      archivedSessions: toArchive,
      keptSessions: toKeep,
    };
  }

  private updateIndexHistory(
    keptSessions: string[],
    milestoneId: string,
    milestoneSlug: string,
    milestoneTitle: string
  ): void {
    if (!fs.existsSync(this.indexPath)) return;
    const raw = fs.readFileSync(this.indexPath, "utf8");

    const lines = raw.split("\n");
    const historyIdx = lines.findIndex((l) => l.startsWith("## Session Node History"));
    if (historyIdx === -1) return;

    const beforeHistory = lines.slice(0, historyIdx + 1);

    const keptSessionLines: string[] = [];
    for (const f of [...keptSessions].reverse()) {
      const stem = f.replace(/\.md$/, "");
      const fullPath = path.join(this.sessionsDir, f);
      let title = f;
      if (fs.existsSync(fullPath)) {
        try {
          const parsed = parseSessionMarkdown(fs.readFileSync(fullPath, "utf8"));
          if (parsed.meta.title) title = parsed.meta.title;
        } catch {}
      }
      keptSessionLines.push(`- [[${stem}]] — ${title}`);
    }

    const milestoneLine = `- [[${milestoneId}-${milestoneSlug}]] — ${milestoneTitle} (Archived ${keptSessionLines.length > 0 ? "prior sessions" : ""})`;

    const updatedLines = [
      ...beforeHistory,
      ...keptSessionLines,
      "",
      "### Milestones Archive",
      milestoneLine,
    ];

    fs.writeFileSync(this.indexPath, updatedLines.join("\n") + "\n", "utf8");
  }
}
