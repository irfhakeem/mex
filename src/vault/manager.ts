import * as fs from "node:fs";
import * as path from "node:path";
import type {
  BootstrapResult,
  CompactInput,
  SessionFrontmatter,
  SessionNode,
} from "../types";
import { parseSessionMarkdown, serializeSessionMarkdown } from "./frontmatter";

export class VaultManager {
  readonly vaultDir: string;
  readonly sessionsDir: string;
  readonly indexPath: string;
  readonly decisionsPath: string;

  constructor(
    readonly cwd: string,
    readonly projectId: string
  ) {
    this.vaultDir = path.join(cwd, ".vault");
    this.sessionsDir = path.join(this.vaultDir, "sessions");
    this.indexPath = path.join(this.vaultDir, "00-INDEX.md");
    this.decisionsPath = path.join(this.vaultDir, "decisions.md");
  }

  async initVault(
    projectGoal: string = "Maintain project knowledge and prevent context rot."
  ): Promise<{ vaultPath: string; indexPath: string }> {
    fs.mkdirSync(this.sessionsDir, { recursive: true });

    if (!fs.existsSync(this.decisionsPath)) {
      const decisionsMd = [
        "---",
        `project: ${JSON.stringify(this.projectId)}`,
        `type: "architecture-decisions"`,
        `hub: "[[00-INDEX]]"`,
        `updated_at: ${JSON.stringify(new Date().toISOString())}`,
        "---",
        "",
        `# Architectural Decision Records (ADR) — \`${this.projectId}\``,
        "",
        "Linked to: [[00-INDEX]]",
        "",
      ].join("\n");
      fs.writeFileSync(this.decisionsPath, decisionsMd, "utf8");
    }

    if (!fs.existsSync(this.indexPath)) {
      const indexMd = this.buildIndexMarkdown(projectGoal, "none", [], []);
      fs.writeFileSync(this.indexPath, indexMd, "utf8");
    }

    return { vaultPath: this.vaultDir, indexPath: this.indexPath };
  }

  private extractGoalFromIndex(): string {
    if (!fs.existsSync(this.indexPath)) {
      return "Maintain project knowledge and prevent context rot.";
    }
    const raw = fs.readFileSync(this.indexPath, "utf8");
    const match = raw.match(/- \*\*Core Goal\*\*:\s*(.+)/);
    return match
      ? match[1].trim()
      : "Maintain project knowledge and prevent context rot.";
  }

  private buildIndexMarkdown(
    goal: string,
    latestSessionLink: string,
    openTasks: string[],
    sessions: SessionNode[]
  ): string {
    const taskLines =
      openTasks.length > 0
        ? openTasks.map((t) => `- [ ] ${t}`)
        : ["- [ ] No pending open tasks."];

    const historyLines =
      sessions.length > 0
        ? [...sessions]
            .reverse()
            .map((s) => `- [[${s.fileStem}]] — ${s.meta.title}`)
        : ["- None yet"];

    return [
      "---",
      `project: ${JSON.stringify(this.projectId)}`,
      `latest_session: ${JSON.stringify(latestSessionLink)}`,
      `updated_at: ${JSON.stringify(new Date().toISOString())}`,
      "---",
      "",
      `# Project Knowledge Hub: \`${this.projectId}\``,
      "",
      `- **Core Goal**: ${goal}`,
      `- **Latest Session**: ${latestSessionLink}`,
      "- **Architecture Decisions**: [[decisions]]",
      "",
      "## Active Open Tasks",
      ...taskLines,
      "",
      "## Session Node History",
      ...historyLines,
      "",
    ].join("\n");
  }

  async listSessionNodes(): Promise<SessionNode[]> {
    if (!fs.existsSync(this.sessionsDir)) return [];
    const files = fs
      .readdirSync(this.sessionsDir)
      .filter((f) => f.endsWith(".md"))
      .sort();

    const nodes: SessionNode[] = [];
    for (const file of files) {
      const fullPath = path.join(this.sessionsDir, file);
      const raw = fs.readFileSync(fullPath, "utf8");
      const { meta, body } = parseSessionMarkdown(raw);
      nodes.push({
        meta,
        body,
        rawMarkdown: raw,
        filePath: path.relative(this.cwd, fullPath),
        fileStem: file.replace(/\.md$/, ""),
      });
    }
    return nodes;
  }

  async writeCompactedSession(
    input: CompactInput,
    now: Date = new Date()
  ): Promise<SessionNode> {
    if (!fs.existsSync(this.indexPath)) {
      await this.initVault();
    }

    const existing = await this.listSessionNodes();
    const seqNum = String(existing.length + 1).padStart(2, "0");
    const datePrefix = now.toISOString().slice(0, 10);
    const sessionId = `${datePrefix}-s${seqNum}`;
    const cleanSlug =
      input.slug
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "") || "session";
    const fileStem = `${sessionId}-${cleanSlug}`;
    const fullPath = path.join(this.sessionsDir, `${fileStem}.md`);

    const prevNode = existing.length > 0 ? existing[existing.length - 1] : null;
    const prevSessionLink = prevNode ? `[[${prevNode.fileStem}]]` : "none";

    const meta: SessionFrontmatter = {
      project: this.projectId,
      session_id: sessionId,
      title: input.title,
      date: now.toISOString(),
      prev_session: prevSessionLink,
      hub: "[[00-INDEX]]",
      tags: input.tags || [],
      files_touched: input.files_touched || [],
      status: input.status || "completed",
    };

    const linkParts = ["Linked to: [[00-INDEX]]", "Decisions: [[decisions]]"];
    if (prevNode) {
      linkParts.push(`Prev: [[${prevNode.fileStem}]]`);
    }
    if (input.related_nodes && input.related_nodes.length > 0) {
      linkParts.push(
        `Related: ${input.related_nodes.map((n) => `[[${n.replace(/^\[\[|\]\]$/g, "")}]]`).join(", ")}`
      );
    }

    const decisionLines =
      input.decisions.length > 0
        ? input.decisions.map((d) => `- ${d}`)
        : ["- None recorded."];

    const openTaskLines =
      input.open_tasks.length > 0
        ? input.open_tasks.map((t) => `- [ ] ${t}`)
        : ["- [x] All session tasks completed."];

    const body = [
      `# Session ${seqNum}: ${input.title}`,
      "",
      linkParts.join(" | "),
      "",
      "## Summary",
      input.summary.trim(),
      "",
      "## Decisions",
      ...decisionLines,
      "",
      "## Open Tasks",
      ...openTaskLines,
      "",
    ].join("\n");

    const rawMarkdown = serializeSessionMarkdown(meta, body);
    fs.writeFileSync(fullPath, rawMarkdown, "utf8");

    const newNode: SessionNode = {
      meta,
      body,
      rawMarkdown,
      filePath: path.relative(this.cwd, fullPath),
      fileStem,
    };

    const allSessions = [...existing, newNode];
    const goal = this.extractGoalFromIndex();
    const updatedIndex = this.buildIndexMarkdown(
      goal,
      `[[${fileStem}]]`,
      input.open_tasks,
      allSessions
    );
    fs.writeFileSync(this.indexPath, updatedIndex, "utf8");

    return newNode;
  }

  async bootstrap(): Promise<BootstrapResult> {
    if (!fs.existsSync(this.indexPath)) {
      throw new Error("Vault not initialized. Run 'mex init' first.");
    }
    const indexMarkdown = fs.readFileSync(this.indexPath, "utf8");
    const decisionsMarkdown = fs.existsSync(this.decisionsPath)
      ? fs.readFileSync(this.decisionsPath, "utf8")
      : "";
    const sessions = await this.listSessionNodes();
    const latestSession =
      sessions.length > 0 ? sessions[sessions.length - 1] : null;

    return {
      projectId: this.projectId,
      indexMarkdown,
      decisionsMarkdown,
      latestSession,
    };
  }

  async readNodeSummary(wikilinkTarget: string): Promise<string | null> {
    const clean = wikilinkTarget.replace(/^\[\[|\]\]$/g, "").trim();
    const candidates = [
      path.join(this.vaultDir, `${clean}.md`),
      path.join(this.sessionsDir, `${clean}.md`),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        const raw = fs.readFileSync(candidate, "utf8");
        const lines = raw
          .split("\n")
          .filter((l) => l.trim().length > 0)
          .slice(0, 12);
        return lines.join("\n");
      }
    }
    return null;
  }
}
