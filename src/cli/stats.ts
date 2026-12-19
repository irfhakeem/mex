import * as fs from "node:fs";
import * as path from "node:path";
import { DecisionManager } from "../vault/decisions";
import { StateManager } from "../vault/state";
import { estimateTokens } from "../vault/layer0";
import { loadConfig } from "../config";

export interface ProjectStats {
  projectId: string;
  vaultExists: boolean;
  totalDecisions: number;
  activeDecisions: number;
  supersededDecisions: number;
  rejectedDecisions: number;
  proposedDecisions: number;
  totalSessions: number;
  archivedSessions: number;
  totalEvents: number;
  totalInvariants: number;
  totalMilestones: number;
  completedMilestones: number;
  layer0TokensEstimate: number;
  vectorBackend: string;
}

export async function collectProjectStats(cwd: string): Promise<ProjectStats> {
  const cfg = loadConfig(process.env, cwd);
  const vaultDir = path.join(cwd, ".vault");
  const vaultExists = fs.existsSync(vaultDir);
  let projectId = path.basename(cwd);
  if (vaultExists) {
    const indexPath = path.join(vaultDir, "00-INDEX.md");
    if (fs.existsSync(indexPath)) {
      try {
        const raw = fs.readFileSync(indexPath, "utf8");
        const m = raw.match(/^project\s*:\s*["']?([^"'\n]+)["']?/m);
        if (m && m[1]) projectId = m[1].trim();
      } catch {}
    }
  }

  if (!vaultExists) {
    return {
      projectId,
      vaultExists: false,
      totalDecisions: 0,
      activeDecisions: 0,
      supersededDecisions: 0,
      rejectedDecisions: 0,
      proposedDecisions: 0,
      totalSessions: 0,
      archivedSessions: 0,
      totalEvents: 0,
      totalInvariants: 0,
      totalMilestones: 0,
      completedMilestones: 0,
      layer0TokensEstimate: 0,
      vectorBackend: cfg.vectorBackend || "sqlite",
    };
  }

  // 1. Decisions count
  const dm = new DecisionManager(vaultDir);
  const allDecisions = await dm.listDecisions();
  const activeDecisions = allDecisions.filter((d) => d.status === "active").length;
  const supersededDecisions = allDecisions.filter((d) => d.status === "superseded").length;
  const rejectedDecisions = allDecisions.filter((d) => d.status === "rejected").length;

  const proposedDir = path.join(vaultDir, "proposed");
  const proposedDecisions = fs.existsSync(proposedDir)
    ? fs.readdirSync(proposedDir).filter((f) => f.endsWith(".md")).length
    : 0;

  // 2. Sessions count
  const sessionsDir = path.join(vaultDir, "sessions");
  const totalSessions = fs.existsSync(sessionsDir)
    ? fs.readdirSync(sessionsDir).filter((f) => f.endsWith(".md")).length
    : 0;

  const archiveDir = path.join(vaultDir, "archive", "sessions");
  const archivedSessions = fs.existsSync(archiveDir)
    ? fs.readdirSync(archiveDir).filter((f) => f.endsWith(".md")).length
    : 0;

  // 3. Events count
  const eventsDir = path.join(vaultDir, "events");
  let totalEvents = 0;
  if (fs.existsSync(eventsDir)) {
    const files = fs.readdirSync(eventsDir).filter((f) => f.endsWith(".jsonl"));
    for (const file of files) {
      try {
        const raw = fs.readFileSync(path.join(eventsDir, file), "utf8");
        totalEvents += raw.split("\n").filter((l) => l.trim().length > 0).length;
      } catch {}
    }
  }

  // 4. Invariants count
  const invPath = path.join(vaultDir, "INVARIANTS.md");
  let totalInvariants = 0;
  let invariantsRaw = "";
  if (fs.existsSync(invPath)) {
    invariantsRaw = fs.readFileSync(invPath, "utf8");
    totalInvariants = (invariantsRaw.match(/^- \*\*\[/gm) || []).length;
  }

  // 5. State & Milestones
  const sm = new StateManager(vaultDir, projectId);
  let totalMilestones = 0;
  let completedMilestones = 0;
  let stateRaw = "";
  try {
    const state = await sm.getState();
    totalMilestones = state.milestones.length;
    completedMilestones = state.milestones.filter((m) => m.status === "done").length;
    stateRaw = fs.existsSync(sm.statePath) ? fs.readFileSync(sm.statePath, "utf8") : "";
  } catch {}

  const layer0TokensEstimate = estimateTokens(`${stateRaw}\n\n${invariantsRaw}`);

  return {
    projectId,
    vaultExists: true,
    totalDecisions: allDecisions.length,
    activeDecisions,
    supersededDecisions,
    rejectedDecisions,
    proposedDecisions,
    totalSessions,
    archivedSessions,
    totalEvents,
    totalInvariants,
    totalMilestones,
    completedMilestones,
    layer0TokensEstimate,
    vectorBackend: cfg.vectorBackend || "sqlite",
  };
}

export function formatStatsOutput(stats: ProjectStats): string {
  if (!stats.vaultExists) {
    return `MEX Observability: No vault found for project "${stats.projectId}". Run 'mx init' first.`;
  }

  return [
    `MEX Project Observability & Statistics (\`${stats.projectId}\`)`,
    "─".repeat(56),
    `  • Vector Store:       ${stats.vectorBackend.toUpperCase()} (Zero-Docker embedded)`,
    `  • Layer 0 Budget:     ~${stats.layer0TokensEstimate} tokens (STATE + INVARIANTS)`,
    `  • Milestones:         ${stats.completedMilestones}/${stats.totalMilestones} completed`,
    `  • Active Decisions:   ${stats.activeDecisions} (Total: ${stats.totalDecisions})`,
    `  • Superseded ADRs:    ${stats.supersededDecisions}`,
    `  • Rejected ADRs:      ${stats.rejectedDecisions}`,
    `  • Proposed Inbox:     ${stats.proposedDecisions} awaiting review`,
    `  • Session Nodes:      ${stats.totalSessions} active, ${stats.archivedSessions} archived`,
    `  • Write-Ahead Events: ${stats.totalEvents} recorded in WAL`,
    `  • Invariant Rules:    ${stats.totalInvariants} project conventions`,
    "─".repeat(56),
  ].join("\n");
}
