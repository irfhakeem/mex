import * as fs from "node:fs";
import * as path from "node:path";
import type { ProjectState, StateMilestone } from "../types";
import { serializeStateMarkdown } from "./state";

export interface MigrationCheckResult {
  needed: boolean;
  currentVersion: number;
  targetVersion: number;
}

export interface MigrationResult {
  migratedFiles: string[];
  actions: string[];
}

export interface MigrateOptions {
  dryRun?: boolean;
}

export function resolveVaultDir(dir: string): string {
  if (path.basename(dir) === ".vault") {
    return dir;
  }
  const dotVault = path.join(dir, ".vault");
  if (fs.existsSync(dotVault)) {
    return dotVault;
  }
  if (fs.existsSync(path.join(dir, "00-INDEX.md"))) {
    return dir;
  }
  return dotVault;
}

export function hasSchemaVersion(raw: string, version: number = 2): boolean {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return false;
  const yaml = match[1];
  const sv = yaml.match(/^schema_version\s*:\s*(\d+)/m);
  if (sv && Number.parseInt(sv[1], 10) >= version) {
    return true;
  }
  return false;
}

export function injectSchemaVersion(raw: string, version: number = 2): string {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return `---\nschema_version: ${version}\n---\n\n${normalized.trimStart()}`;
  }

  let yaml = match[1];
  const body = match[2];

  if (/^schema_version\s*:/m.test(yaml)) {
    yaml = yaml.replace(/^schema_version\s*:.*$/m, `schema_version: ${version}`);
  } else {
    yaml = `schema_version: ${version}\n${yaml}`;
  }

  if (/^schema\s*:/m.test(yaml)) {
    yaml = yaml.replace(/^schema\s*:.*$/m, `schema: ${version}`);
  }

  return `---\n${yaml.trim()}\n---\n\n${body.replace(/^\n+/, "")}`;
}

function parseIndexDetails(
  raw: string,
  vaultDir: string
): { project: string; goal: string; tasks: Array<{ text: string; done: boolean }> } {
  let project = "";
  const fmMatch = raw.match(/^---\n([\s\S]*?)\n---/);
  if (fmMatch) {
    const pMatch = fmMatch[1].match(/^project\s*:\s*['"]?([^'"\n]+)['"]?/m);
    if (pMatch) {
      project = pMatch[1].trim();
    }
  }
  if (!project) {
    const parentDir = path.basename(path.dirname(vaultDir));
    project = parentDir && parentDir !== "." ? parentDir : "mex-project";
  }

  let goal = "Maintain project knowledge and prevent context rot.";
  const goalMatch = raw.match(/- \*\*Core Goal\*\*:\s*(.+)/);
  if (goalMatch) {
    goal = goalMatch[1].trim();
  }

  const tasks: Array<{ text: string; done: boolean }> = [];
  const lines = raw.split("\n");
  let inTasks = false;
  for (const line of lines) {
    if (line.startsWith("## Active Open Tasks")) {
      inTasks = true;
      continue;
    }
    if (inTasks && line.startsWith("## ")) {
      break;
    }
    if (inTasks) {
      const tm = line.match(/^-\s*\[([ xX])\]\s*(.*)$/);
      if (tm) {
        const text = tm[2].trim();
        if (text && text !== "No pending open tasks.") {
          tasks.push({ text, done: tm[1].toLowerCase() === "x" });
        }
      }
    }
  }

  return { project, goal, tasks };
}

export class VaultMigrator {
  readonly baseDir: string;

  constructor(targetDir?: string) {
    this.baseDir = targetDir || process.cwd();
  }

  async checkMigrationNeeded(vaultDir?: string): Promise<MigrationCheckResult> {
    const targetVault = resolveVaultDir(vaultDir || this.baseDir);
    const indexPath = path.join(targetVault, "00-INDEX.md");

    if (!fs.existsSync(targetVault) || !fs.existsSync(indexPath)) {
      return { needed: false, currentVersion: 2, targetVersion: 2 };
    }

    const indexRaw = fs.readFileSync(indexPath, "utf8");
    const hasIndexV2 = hasSchemaVersion(indexRaw, 2);

    const statePath = path.join(targetVault, "STATE.md");
    const hasState = fs.existsSync(statePath);
    let hasStateV2 = false;
    if (hasState) {
      const stateRaw = fs.readFileSync(statePath, "utf8");
      hasStateV2 = hasSchemaVersion(stateRaw, 2);
    }

    const decisionsDir = path.join(targetVault, "decisions");
    const hasDecisionsDir = fs.existsSync(decisionsDir);

    const eventsDir = path.join(targetVault, "events");
    const hasEventsDir = fs.existsSync(eventsDir);

    let allSessionsV2 = true;
    const sessionsDir = path.join(targetVault, "sessions");
    if (fs.existsSync(sessionsDir)) {
      const sessionFiles = fs.readdirSync(sessionsDir).filter((f) => f.endsWith(".md"));
      for (const file of sessionFiles) {
        const content = fs.readFileSync(path.join(sessionsDir, file), "utf8");
        if (!hasSchemaVersion(content, 2)) {
          allSessionsV2 = false;
          break;
        }
      }
    }

    let allDecisionsV2 = true;
    if (hasDecisionsDir) {
      const decisionFiles = fs.readdirSync(decisionsDir).filter((f) => f.endsWith(".md"));
      for (const file of decisionFiles) {
        const content = fs.readFileSync(path.join(decisionsDir, file), "utf8");
        if (!hasSchemaVersion(content, 2)) {
          allDecisionsV2 = false;
          break;
        }
      }
    }

    let legacyDecisionsV2 = true;
    const legacyDecisionsPath = path.join(targetVault, "decisions.md");
    if (fs.existsSync(legacyDecisionsPath)) {
      const content = fs.readFileSync(legacyDecisionsPath, "utf8");
      legacyDecisionsV2 = hasSchemaVersion(content, 2);
    }

    const isFullyV2 =
      hasIndexV2 &&
      hasState &&
      hasStateV2 &&
      hasDecisionsDir &&
      hasEventsDir &&
      allSessionsV2 &&
      allDecisionsV2 &&
      legacyDecisionsV2;

    if (!isFullyV2) {
      return { needed: true, currentVersion: 1, targetVersion: 2 };
    }

    return { needed: false, currentVersion: 2, targetVersion: 2 };
  }

  async migrate(
    vaultDirOrOpts?: string | MigrateOptions,
    opts?: MigrateOptions
  ): Promise<MigrationResult> {
    let targetVault: string;
    let options: MigrateOptions | undefined;

    if (typeof vaultDirOrOpts === "string") {
      targetVault = resolveVaultDir(vaultDirOrOpts);
      options = opts;
    } else {
      targetVault = resolveVaultDir(this.baseDir);
      options = vaultDirOrOpts;
    }

    const dryRun = Boolean(options?.dryRun);
    const check = await this.checkMigrationNeeded(targetVault);
    if (!check.needed) {
      return { migratedFiles: [], actions: [] };
    }

    const actions: string[] = [];
    const migratedFiles: string[] = [];

    // 1. Scaffold directories
    const decisionsDir = path.join(targetVault, "decisions");
    if (!fs.existsSync(decisionsDir)) {
      actions.push(`Create directory decisions/`);
      if (!dryRun) {
        fs.mkdirSync(decisionsDir, { recursive: true });
      }
    }

    const eventsDir = path.join(targetVault, "events");
    if (!fs.existsSync(eventsDir)) {
      actions.push(`Create directory events/`);
      if (!dryRun) {
        fs.mkdirSync(eventsDir, { recursive: true });
      }
    }

    // 2. STATE.md
    const indexPath = path.join(targetVault, "00-INDEX.md");
    const statePath = path.join(targetVault, "STATE.md");
    if (!fs.existsSync(statePath)) {
      actions.push(`Scaffold STATE.md from 00-INDEX.md`);
      migratedFiles.push(statePath);
      if (!dryRun) {
        const indexRaw = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, "utf8") : "";
        const { project, goal, tasks } = parseIndexDetails(indexRaw, targetVault);

        const milestones: StateMilestone[] = tasks.map((t, idx) => ({
          id: `M${idx + 1}`,
          title: t.text,
          status: t.done ? "done" : "todo",
        }));
        const inFlight = tasks.filter((t) => !t.done).map((t) => t.text);
        const nextAction = inFlight.length > 0 ? inFlight[0] : "Define initial tasks and milestones.";

        const initialState: ProjectState = {
          schema: 2,
          projectId: project,
          updated: new Date().toISOString(),
          updatedBy: "migration",
          goal,
          nonGoals: [],
          milestones,
          inFlight,
          blockers: [],
          nextAction,
          openQuestions: [],
        };

        const serialized = serializeStateMarkdown(initialState);
        fs.writeFileSync(statePath, injectSchemaVersion(serialized, 2), "utf8");
      }
    } else {
      const stateRaw = fs.readFileSync(statePath, "utf8");
      if (!hasSchemaVersion(stateRaw, 2)) {
        actions.push(`Update STATE.md to schema_version 2`);
        migratedFiles.push(statePath);
        if (!dryRun) {
          fs.writeFileSync(statePath, injectSchemaVersion(stateRaw, 2), "utf8");
        }
      }
    }

    // 3. 00-INDEX.md
    if (fs.existsSync(indexPath)) {
      const indexRaw = fs.readFileSync(indexPath, "utf8");
      if (!hasSchemaVersion(indexRaw, 2)) {
        actions.push(`Update 00-INDEX.md to schema_version 2`);
        migratedFiles.push(indexPath);
        if (!dryRun) {
          fs.writeFileSync(indexPath, injectSchemaVersion(indexRaw, 2), "utf8");
        }
      }
    }

    // 4. sessions/*.md
    const sessionsDir = path.join(targetVault, "sessions");
    if (fs.existsSync(sessionsDir)) {
      const sessionFiles = fs.readdirSync(sessionsDir).filter((f) => f.endsWith(".md"));
      for (const file of sessionFiles) {
        const filePath = path.join(sessionsDir, file);
        const content = fs.readFileSync(filePath, "utf8");
        if (!hasSchemaVersion(content, 2)) {
          actions.push(`Update sessions/${file} to schema_version 2`);
          migratedFiles.push(filePath);
          if (!dryRun) {
            fs.writeFileSync(filePath, injectSchemaVersion(content, 2), "utf8");
          }
        }
      }
    }

    // 5. decisions/*.md
    if (fs.existsSync(decisionsDir)) {
      const decisionFiles = fs.readdirSync(decisionsDir).filter((f) => f.endsWith(".md"));
      for (const file of decisionFiles) {
        const filePath = path.join(decisionsDir, file);
        const content = fs.readFileSync(filePath, "utf8");
        if (!hasSchemaVersion(content, 2)) {
          actions.push(`Update decisions/${file} to schema_version 2`);
          migratedFiles.push(filePath);
          if (!dryRun) {
            fs.writeFileSync(filePath, injectSchemaVersion(content, 2), "utf8");
          }
        }
      }
    }

    // 6. legacy decisions.md (if present)
    const legacyDecisionsPath = path.join(targetVault, "decisions.md");
    if (fs.existsSync(legacyDecisionsPath)) {
      const content = fs.readFileSync(legacyDecisionsPath, "utf8");
      if (!hasSchemaVersion(content, 2)) {
        actions.push(`Update decisions.md to schema_version 2`);
        migratedFiles.push(legacyDecisionsPath);
        if (!dryRun) {
          fs.writeFileSync(legacyDecisionsPath, injectSchemaVersion(content, 2), "utf8");
        }
      }
    }

    return { migratedFiles, actions };
  }
}
