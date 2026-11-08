import * as fs from "node:fs";
import * as path from "node:path";
import type { MexConfig, ProjectState, StateMilestone } from "../types";
import { withFileLock } from "./lock";

export type { ProjectState, StateMilestone };

export function serializeStateMarkdown(state: ProjectState): string {
  const frontmatterLines = [
    "---",
    `schema: ${state.schema}`,
    `schema_version: ${state.schema}`,
    `projectId: ${state.projectId}`,
    `updated: ${state.updated}`,
    `updatedBy: ${state.updatedBy}`,
  ];
  if (state.gitHead) {
    frontmatterLines.push(`gitHead: ${state.gitHead}`);
  }
  frontmatterLines.push("---");

  const sections: string[] = [];

  // 1. Goal
  const goalBlock = ["## 1. Goal", state.goal ? state.goal.trim() : ""];
  if (state.nonGoals && state.nonGoals.length > 0) {
    goalBlock.push("", "### Non-Goals", ...state.nonGoals.map((ng) => `- ${ng}`));
  }
  sections.push(goalBlock.join("\n"));

  // 2. Milestones
  const milestoneLines = (state.milestones || []).map((m) => {
    const ev = m.evidence ? ` (evidence: ${m.evidence})` : "";
    return `- [${m.status}] ${m.id}: ${m.title}${ev}`;
  });
  sections.push(["## 2. Milestones", ...milestoneLines].join("\n"));

  // 3. In Flight
  const inFlightLines = (state.inFlight || []).map((i) => `- ${i}`);
  sections.push(["## 3. In Flight", ...inFlightLines].join("\n"));

  // 4. Blockers
  const blockerLines = (state.blockers || []).map((b) => `- ${b}`);
  sections.push(["## 4. Blockers", ...blockerLines].join("\n"));

  // 5. Next Action
  sections.push(["## 5. Next Action", (state.nextAction || "").trim()].join("\n"));

  // 6. Open Questions
  const questionLines = (state.openQuestions || []).map((q) => `- ${q}`);
  sections.push(["## 6. Open Questions", ...questionLines].join("\n"));

  return `${frontmatterLines.join("\n")}\n\n${sections.join("\n\n")}\n`;
}

function parseFrontmatter(raw: string): { data: Record<string, string>; body: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { data: {}, body: normalized };
  }
  const yaml = match[1];
  const body = match[2];
  const data: Record<string, string> = {};

  for (const line of yaml.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    let val = trimmed.slice(colonIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    data[key] = val;
  }
  return { data, body };
}

function parseSections(body: string): Map<string, string> {
  const sections = new Map<string, string>();
  const lines = body.split("\n");
  let currentHeader: string | null = null;
  let currentLines: string[] = [];

  for (const line of lines) {
    const headerMatch = line.match(/^##\s+(?:(\d+)\.\s+)?(.+)$/);
    if (headerMatch) {
      if (currentHeader) {
        sections.set(currentHeader.toLowerCase().trim(), currentLines.join("\n").trim());
      }
      currentHeader = (headerMatch[2] || "").toLowerCase().trim();
      currentLines = [];
    } else {
      if (currentHeader) {
        currentLines.push(line);
      }
    }
  }

  if (currentHeader) {
    sections.set(currentHeader.toLowerCase().trim(), currentLines.join("\n").trim());
  }

  return sections;
}

function extractListItems(text: string | undefined): string[] {
  if (!text) return [];
  const lines = text.split("\n");
  const items: string[] = [];
  for (const line of lines) {
    const m = line.match(/^[-*]\s+(.*)$/);
    if (m) {
      const item = m[1].trim();
      if (item) {
        items.push(item);
      }
    }
  }
  return items;
}

export function parseStateMarkdown(raw: string): ProjectState {
  const { data, body } = parseFrontmatter(raw);
  const sections = parseSections(body);

  const schema = Number(data.schema || data.schema_version || 1);
  const projectId = data.projectId || data.project_id || "";
  const updated = data.updated || new Date().toISOString();
  const updatedBy = data.updatedBy || data.updated_by || "system";
  const gitHead = data.gitHead || data.git_head || undefined;

  // 1. Goal & Non-Goals
  const goalText =
    sections.get("goal") ||
    sections.get("goal & non-goals") ||
    sections.get("goal & non goals") ||
    sections.get("goal and non-goals") ||
    sections.get("goal and non goals") ||
    "";
  let goal = goalText.trim();
  let nonGoals: string[] = [];

  const nonGoalsMatch = goalText.match(/(?:###|\*\*|)\s*Non-Goals[:\s]*([\s\S]*)/i);
  if (nonGoalsMatch) {
    goal = goalText.slice(0, nonGoalsMatch.index).trim();
    nonGoals = extractListItems(nonGoalsMatch[1]);
  } else if (sections.has("non-goals") || sections.has("non goals")) {
    nonGoals = extractListItems(sections.get("non-goals") || sections.get("non goals"));
  }

  const goalPrefixMatch = goal.match(/^Goal:\s*([\s\S]*)/i);
  if (goalPrefixMatch) {
    goal = goalPrefixMatch[1].trim();
  }

  // 2. Milestones
  const milestonesText = sections.get("milestones") || "";
  const milestones: StateMilestone[] = [];
  if (milestonesText) {
    for (const line of milestonesText.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.toLowerCase() === "- none" || trimmed.toLowerCase() === "none") {
        continue;
      }
      const mMatch = trimmed.match(/^[-*]\s+\[([a-zA-Z0-9_\- ]+)\]\s*([^:]+):\s*(.+)$/);
      if (mMatch) {
        const rawStatus = mMatch[1].trim().toLowerCase();
        let status: "todo" | "doing" | "done" | "blocked" = "todo";
        if (rawStatus === "doing") status = "doing";
        else if (rawStatus === "done" || rawStatus === "x") status = "done";
        else if (rawStatus === "blocked") status = "blocked";
        else status = "todo";

        const id = mMatch[2].trim();
        let title = mMatch[3].trim();
        let evidence: string | undefined = undefined;

        const evMatch = title.match(/^(.*?)\s*\(\s*evidence:\s*([^)]+)\)$/i);
        if (evMatch) {
          title = evMatch[1].trim();
          evidence = evMatch[2].trim();
        }

        milestones.push({
          id,
          title,
          status,
          ...(evidence !== undefined ? { evidence } : {}),
        });
      }
    }
  }

  // 3. In Flight
  const inFlight = extractListItems(sections.get("in flight") || sections.get("in-flight") || "");

  // 4. Blockers
  const blockers = extractListItems(sections.get("blockers") || "");

  // 5. Next Action
  const nextAction = sections.get("next action") || sections.get("next-action") || "";

  // 6. Open Questions
  const openQuestions = extractListItems(sections.get("open questions") || sections.get("open-questions") || "");

  return {
    schema,
    projectId,
    updated,
    updatedBy,
    ...(gitHead ? { gitHead } : {}),
    goal,
    nonGoals,
    milestones,
    inFlight,
    blockers,
    nextAction,
    openQuestions,
  };
}

export class StateManager {
  readonly vaultDir: string;
  readonly projectId: string;
  readonly statePath: string;

  constructor(vaultDirOrConfig: string | MexConfig, projectId?: string) {
    if (typeof vaultDirOrConfig === "string") {
      this.projectId = projectId ?? "";
      this.vaultDir =
        vaultDirOrConfig.endsWith(".vault") || path.basename(vaultDirOrConfig) === ".vault"
          ? vaultDirOrConfig
          : path.join(vaultDirOrConfig, ".vault");
    } else {
      this.projectId = vaultDirOrConfig.projectId;
      this.vaultDir = path.join(vaultDirOrConfig.cwd, ".vault");
    }
    this.statePath = path.join(this.vaultDir, "STATE.md");
  }

  async getState(): Promise<ProjectState> {
    if (!fs.existsSync(this.statePath)) {
      return {
        schema: 1,
        projectId: this.projectId,
        updated: new Date().toISOString(),
        updatedBy: "system",
        goal: "",
        nonGoals: [],
        milestones: [],
        inFlight: [],
        blockers: [],
        nextAction: "",
        openQuestions: [],
      };
    }
    const raw = await fs.promises.readFile(this.statePath, "utf8");
    return parseStateMarkdown(raw);
  }

  async saveState(state: ProjectState): Promise<void> {
    for (const m of state.milestones || []) {
      if (m.status === "done" && (!m.evidence || !m.evidence.trim())) {
        throw new Error(
          `Cannot mark milestone "${m.id}" (${m.title}) as done without evidence. Provide a commit SHA reachable from HEAD or an executable test command.`
        );
      }
    }
    const content = serializeStateMarkdown(state);
    await fs.promises.mkdir(this.vaultDir, { recursive: true });
    await withFileLock(this.statePath, async () => {
      await fs.promises.writeFile(this.statePath, content, "utf8");
    });
  }

  lintState(content?: string): { valid: boolean; errors: string[]; lineCount: number } {
    let text = content;
    if (text === undefined) {
      if (!fs.existsSync(this.statePath)) {
        return {
          valid: false,
          errors: ["STATE.md does not exist", "Missing required Next Action section"],
          lineCount: 0,
        };
      }
      text = fs.readFileSync(this.statePath, "utf8");
    }

    const lines = text.length === 0 ? [] : (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
    const lineCount = lines.length;
    const errors: string[] = [];

    if (lineCount > 60) {
      errors.push("STATE.md exceeds 60 lines cap");
    }

    const hasNextActionHeader = /^##\s*(?:\d+\.\s*)?Next Action\b/im.test(text);
    let hasNextActionContent = false;
    if (hasNextActionHeader) {
      const match = text.match(/^##\s*(?:\d+\.\s*)?Next Action\b[^\n]*\n([\s\S]*?)(?=\n##|$)/im);
      if (match && match[1].trim().length > 0) {
        hasNextActionContent = true;
      }
    }

    if (!hasNextActionHeader || !hasNextActionContent) {
      errors.push("Missing required Next Action section");
    }

    return {
      valid: errors.length === 0,
      errors,
      lineCount,
    };
  }
}
