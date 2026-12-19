import * as fs from "node:fs";
import * as path from "node:path";
import type {
  BootstrapOptions,
  BootstrapResult,
  CompactInput,
  Layer0Options,
  Layer0Result,
  ProjectState,
  SessionFrontmatter,
  SessionNode,
} from "../types";
import { assembleBootstrap, assembleLayer0 } from "./layer0";
import {
  filterExpansionLinks,
  isHubNote,
  parseSessionMarkdown,
  serializeSessionMarkdown,
} from "./frontmatter";
import { StateManager } from "./state";
import { DecisionManager, serializeDecisionMarkdown } from "./decisions";
import {
  InvariantsManager,
  serializeInvariantsMarkdown,
  type InvariantRule,
} from "./invariants";
import { EventLogManager } from "./events";
import type { DecisionRecord, MexEvent } from "../types";
export class VaultManager {
  readonly vaultDir: string;
  readonly sessionsDir: string;
  readonly indexPath: string;
  readonly decisionsPath: string;
  readonly statePath: string;
  readonly stateManager: StateManager;
  readonly decisionsDir: string;
  readonly decisionManager: DecisionManager;
  readonly invariantsPath: string;
  readonly invariantsManager: InvariantsManager;
  readonly eventsDir: string;
  readonly eventLogManager: EventLogManager;
  constructor(
    readonly cwd: string,
    readonly projectId: string
  ) {
    this.vaultDir = path.join(cwd, ".vault");
    this.sessionsDir = path.join(this.vaultDir, "sessions");
    this.indexPath = path.join(this.vaultDir, "00-INDEX.md");
    this.decisionsPath = path.join(this.vaultDir, "decisions.md");
    this.statePath = path.join(this.vaultDir, "STATE.md");
    this.stateManager = new StateManager(this.vaultDir, this.projectId);
    this.decisionsDir = path.join(this.vaultDir, "decisions");
    this.decisionManager = new DecisionManager(this.vaultDir);
    this.invariantsPath = path.join(this.vaultDir, "INVARIANTS.md");
    this.invariantsManager = new InvariantsManager(this.vaultDir);
    this.eventsDir = path.join(this.vaultDir, "events");
    this.eventLogManager = new EventLogManager(this.vaultDir, this.projectId);
  }
  async initVault(
    projectGoal: string = "Maintain project knowledge and prevent context rot."
  ): Promise<{ vaultPath: string; indexPath: string }> {
    fs.mkdirSync(this.sessionsDir, { recursive: true });
    fs.mkdirSync(this.decisionsDir, { recursive: true });
    fs.mkdirSync(this.eventsDir, { recursive: true });

    if (!fs.existsSync(this.decisionsPath)) {
      const decisionsMd = [
        "---",
        "schema_version: 2",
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
      const indexMd = this.buildIndexMarkdown(
        projectGoal,
        "none",
        ["- [ ] No pending open tasks."],
        []
      );
      fs.writeFileSync(this.indexPath, indexMd, "utf8");
    }

    if (!fs.existsSync(this.statePath)) {
      const initialState: ProjectState = {
        schema: 2,
        projectId: this.projectId,
        updated: new Date().toISOString(),
        updatedBy: "init",
        goal: projectGoal,
        nonGoals: [],
        milestones: [],
        inFlight: [],
        blockers: [],
        nextAction: "Define initial tasks and milestones.",
        openQuestions: [],
      };
      await this.stateManager.saveState(initialState);
    }
    if (!fs.existsSync(this.invariantsPath)) {
      const initialInvariants = serializeInvariantsMarkdown([]);
      fs.writeFileSync(this.invariantsPath, initialInvariants, "utf8");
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

  private extractExistingTasksFromIndex(): Array<{ text: string; done: boolean }> {
    if (!fs.existsSync(this.indexPath)) return [];
    const raw = fs.readFileSync(this.indexPath, "utf8");
    const tasks: Array<{ text: string; done: boolean }> = [];
    const lines = raw.split("\n");
    let inTasksSection = false;

    for (const line of lines) {
      if (line.startsWith("## Active Open Tasks")) {
        inTasksSection = true;
        continue;
      }
      if (inTasksSection && line.startsWith("## ")) {
        break;
      }
      if (inTasksSection) {
        const m = line.match(/^-\s*\[([ xX])\]\s*(.*)$/);
        if (m) {
          const taskDesc = m[2].trim();
          if (taskDesc && taskDesc !== "No pending open tasks.") {
            tasks.push({
              text: taskDesc,
              done: m[1].toLowerCase() === "x",
            });
          }
        }
      }
    }
    return tasks;
  }

  private syncTasks(
    existingTasks: Array<{ text: string; done: boolean }>,
    newOpenTasks: string[],
    sessionContext: { title: string; summary: string; files: string[] }
  ): string[] {
    const contextTerms = [
      ...sessionContext.title.toLowerCase().split(/\s+/),
      ...sessionContext.summary.toLowerCase().split(/\s+/),
      ...sessionContext.files.map((f) => path.basename(f).toLowerCase()),
    ].filter((t) => t.length > 2);

    const merged = new Map<string, boolean>();

    for (const t of existingTasks) {
      if (t.done) {
        merged.set(t.text, true);
        continue;
      }
      const taskWords = t.text
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length > 2);
      const isFinished =
        taskWords.length > 0 &&
        taskWords.filter((w) => contextTerms.includes(w)).length >=
          Math.min(2, taskWords.length);

      if (isFinished) {
        merged.set(t.text, true);
      } else {
        merged.set(t.text, false);
      }
    }

    for (const openTask of newOpenTasks) {
      if (!merged.has(openTask)) {
        merged.set(openTask, false);
      }
    }

    if (merged.size === 0) {
      return ["- [ ] No pending open tasks."];
    }

    const lines: string[] = [];
    for (const [text, done] of merged.entries()) {
      lines.push(`- [${done ? "x" : " "}] ${text}`);
    }
    return lines;
  }

  private buildIndexMarkdown(
    goal: string,
    latestSessionLink: string,
    taskLines: string[],
    sessions: SessionNode[]
  ): string {
    const renderedTaskLines =
      taskLines.length > 0 ? taskLines : ["- [ ] No pending open tasks."];
    const historyLines =
      sessions.length > 0
        ? [...sessions]
            .reverse()
            .map((s) => `- [[${s.fileStem}]] — ${s.meta.title}`)
        : ["- None yet"];

    return [
      "---",
      "schema_version: 2",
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
      ...renderedTaskLines,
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
      input.decisions && input.decisions.length > 0
        ? input.decisions.map((d) => `- ${d}`)
        : ["- None recorded."];

    const openTaskLines =
      input.open_tasks && input.open_tasks.length > 0
        ? input.open_tasks.map((t) => `- [ ] ${t}`)
        : ["- [x] All session tasks completed."];
    const intentLines: string[] = [];
    if (input.user_prompt && input.user_prompt.trim().length > 0) {
      const trimmedPrompt = input.user_prompt.trim();
      const firstSentence = trimmedPrompt.split(/[\r\n]+|[.!?]\s+/)[0].trim();
      const conciseIntent =
        firstSentence.length > 200
          ? `${firstSentence.slice(0, 197)}...`
          : firstSentence;
      intentLines.push("## Intent", conciseIntent, "");
    }

    const body = [
      `# Session ${seqNum}: ${input.title}`,
      "",
      linkParts.join(" | "),
      "",
      ...intentLines,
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
    const existingTasks = this.extractExistingTasksFromIndex();
    const syncedTaskLines = this.syncTasks(
      existingTasks,
      input.open_tasks || [],
      {
        title: input.title,
        summary: input.summary,
        files: input.files_touched || [],
      }
    );
    const updatedIndex = this.buildIndexMarkdown(
      goal,
      `[[${fileStem}]]`,
      syncedTaskLines,
      allSessions
    );
    fs.writeFileSync(this.indexPath, updatedIndex, "utf8");

    return newNode;
  }

  async bootstrap(options?: BootstrapOptions): Promise<BootstrapResult> {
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

    const stateMarkdown = fs.existsSync(this.statePath)
      ? fs.readFileSync(this.statePath, "utf8")
      : undefined;

    const invariantsMarkdown = fs.existsSync(this.invariantsPath)
      ? fs.readFileSync(this.invariantsPath, "utf8")
      : undefined;

    let effectiveState = stateMarkdown ?? "";
    if (!effectiveState.trim() && fs.existsSync(this.indexPath)) {
      effectiveState = fs.readFileSync(this.indexPath, "utf8");
    }

    const assembled = assembleBootstrap(
      this.projectId,
      effectiveState,
      invariantsMarkdown ?? "",
      options
    );

    return {
      projectId: this.projectId,
      content: assembled.content,
      tokenCount: assembled.tokenCount,
      pointers: assembled.pointers,
      truncated: assembled.truncated,
      indexMarkdown,
      decisionsMarkdown,
      latestSession,
      ...(stateMarkdown ? { stateMarkdown } : {}),
      ...(invariantsMarkdown ? { invariantsMarkdown } : {}),
    };
  }

  async bootstrapLayer0(options?: Layer0Options): Promise<Layer0Result> {
    const budgetTokens = options?.budgetTokens ?? 1500;
    const stateRaw = fs.existsSync(this.statePath)
      ? fs.readFileSync(this.statePath, "utf8")
      : "";
    const invariantsRaw = fs.existsSync(this.invariantsPath)
      ? fs.readFileSync(this.invariantsPath, "utf8")
      : "";

    let effectiveState = stateRaw;
    if (!effectiveState.trim() && fs.existsSync(this.indexPath)) {
      effectiveState = fs.readFileSync(this.indexPath, "utf8");
    }

    return assembleLayer0(effectiveState, invariantsRaw, { budgetTokens });
  }
  async readNodeSummary(wikilinkTarget: string): Promise<string | null> {
    const clean = wikilinkTarget
      .replace(/^\[\[|\]\]$/g, "")
      .replace(/\.md$/, "")
      .trim();
    if (!clean || isHubNote(clean)) {
      return null;
    }
    const candidates = [
      path.join(this.vaultDir, `${clean}.md`),
      path.join(this.sessionsDir, `${clean}.md`),
      path.join(this.decisionsDir, `${clean}.md`),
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

    const dec = await this.decisionManager.getDecision(clean);
    if (dec) {
      const serialized = serializeDecisionMarkdown(dec);
      const lines = serialized
        .split("\n")
        .filter((l) => l.trim().length > 0)
        .slice(0, 12);
      return lines.join("\n");
    }

    return null;
  }

  async expandTypedLinks(sourceId: string): Promise<string[]> {
    const cleanId = sourceId
      .replace(/^\[\[|\]\]$/g, "")
      .replace(/\.md$/, "")
      .trim();
    if (!cleanId || isHubNote(cleanId)) {
      return [];
    }

    const decision = await this.decisionManager.getDecision(cleanId);
    if (decision) {
      const candidates: string[] = [
        ...(decision.supersedes || []),
        ...(decision.supersededBy ? [decision.supersededBy] : []),
        ...(decision.builds_on || decision.buildsOn || []),
        ...(decision.relates_to || decision.relatesTo || []),
      ];
      const cleaned = candidates
        .map((s) => s.replace(/^\[\[|\]\]$/g, "").replace(/\.md$/, "").trim())
        .filter((s) => s.length > 0);
      return filterExpansionLinks(Array.from(new Set(cleaned)));
    }

    const sessionNodes = await this.listSessionNodes();
    const session = sessionNodes.find(
      (s) => s.meta.session_id === cleanId || s.fileStem === cleanId
    );
    if (session) {
      const prev = session.meta.prev_session
        ?.replace(/^\[\[|\]\]$/g, "")
        .replace(/\.md$/, "")
        .trim();
      if (prev && prev !== "none" && !isHubNote(prev)) {
        return [prev];
      }
    }

    return [];
  }

  async getState(): Promise<ProjectState> {
    return this.stateManager.getState();
  }

  async saveState(state: ProjectState): Promise<void> {
    return this.stateManager.saveState(state);
  }

  async getInvariants(): Promise<InvariantRule[]> {
    return this.invariantsManager.loadInvariants();
  }

  async saveInvariants(rules: InvariantRule[]): Promise<void> {
    return this.invariantsManager.saveInvariants(rules);
  }

  async appendEvent(
    event: Omit<MexEvent, "eventId" | "ts"> & { eventId?: string; ts?: string }
  ): Promise<MexEvent> {
    return this.eventLogManager.appendEvent(event);
  }

  async getEvents(sessionId?: string): Promise<MexEvent[]> {
    return this.eventLogManager.getEvents(sessionId);
  }

  async consolidateEvents(sessionId: string): Promise<{
    stateUpdates: Partial<ProjectState>;
    newDecisions: DecisionRecord[];
  }> {
    return this.eventLogManager.consolidateEvents(sessionId);
  }
}
