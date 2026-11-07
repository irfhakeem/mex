import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import type {
  DecisionRecord,
  DecisionStatus,
  MexConfig,
  MexEvent,
  MexEventType,
  ProjectState,
  StateMilestone,
} from "../types";
import { DecisionManager } from "./decisions";
import { StateManager } from "./state";
import { InvariantsManager } from "./invariants";

export type { MexEvent, MexEventType };

export class EventLogManager {
  readonly vaultDir: string;
  readonly eventsDir: string;
  readonly projectId: string;
  readonly stateManager: StateManager;
  readonly decisionManager: DecisionManager;
  readonly invariantsManager: InvariantsManager;

  private lockQueue: Promise<unknown> = Promise.resolve();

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
    this.eventsDir = path.join(this.vaultDir, "events");
    this.stateManager = new StateManager(this.vaultDir, this.projectId);
    this.decisionManager = new DecisionManager(this.vaultDir);
    this.invariantsManager = new InvariantsManager(this.vaultDir);
  }

  private async getEventFilePath(sessionId: string, datePrefix: string): Promise<string> {
    await fs.promises.mkdir(this.eventsDir, { recursive: true });
    if (fs.existsSync(this.eventsDir)) {
      const files = await fs.promises.readdir(this.eventsDir);
      for (const file of files) {
        if (!file.endsWith(".jsonl")) continue;
        const stem = file.replace(/\.jsonl$/, "");
        if (
          stem === sessionId ||
          stem.endsWith(`-${sessionId}`) ||
          sessionId.endsWith(`-${stem}`)
        ) {
          return path.join(this.eventsDir, file);
        }
      }
    }
    const cleanSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const filename = cleanSession.startsWith(datePrefix)
      ? `${cleanSession}.jsonl`
      : `${datePrefix}-${cleanSession}.jsonl`;
    return path.join(this.eventsDir, filename);
  }

  private async withFileLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
    const run = async () => {
      const lockPath = `${filePath}.lock`;
      const maxRetries = 100;
      const retryDelay = 20;

      let handle: fs.promises.FileHandle | null = null;
      for (let i = 0; i < maxRetries; i++) {
        try {
          handle = await fs.promises.open(lockPath, "wx");
          break;
        } catch (err: unknown) {
          const isExist =
            typeof err === "object" &&
            err !== null &&
            "code" in err &&
            err.code === "EEXIST";
          if (isExist) {
            try {
              const stat = await fs.promises.stat(lockPath);
              if (Date.now() - stat.mtimeMs > 5000) {
                await fs.promises.unlink(lockPath).catch(() => {});
              }
            } catch {
              // ignore stat error
            }
            const { promise: delayPromise, resolve: delayResolve } =
              Promise.withResolvers<void>();
            setTimeout(delayResolve, retryDelay);
            await delayPromise;
          } else {
            throw err;
          }
        }
      }
      if (!handle) {
        throw new Error(
          `Failed to acquire lock for ${filePath} after ${maxRetries} retries`
        );
      }

      try {
        return await fn();
      } finally {
        await handle.close().catch(() => {});
        await fs.promises.unlink(lockPath).catch(() => {});
      }
    };

    const next = this.lockQueue.then(run, run);
    this.lockQueue = next;
    return next as Promise<T>;
  }

  async appendEvent(
    event: Omit<MexEvent, "eventId" | "ts"> & { eventId?: string; ts?: string }
  ): Promise<MexEvent> {
    const ts = event.ts || new Date().toISOString();
    const eventId = event.eventId || crypto.randomUUID();
    const fullEvent: MexEvent = {
      eventId,
      ts,
      sessionId: event.sessionId,
      agent: event.agent,
      type: event.type,
      data: event.data || {},
    };

    const datePrefix = ts.slice(0, 10);
    const filePath = await this.getEventFilePath(event.sessionId, datePrefix);

    return this.withFileLock(filePath, async () => {
      if (fs.existsSync(filePath)) {
        const content = await fs.promises.readFile(filePath, "utf8");
        const lines = content.split("\n");
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed) as MexEvent;
            if (parsed.eventId === eventId) {
              return parsed;
            }
          } catch {
            // ignore malformed line
          }
        }
      }

      const line = JSON.stringify(fullEvent) + "\n";
      await fs.promises.appendFile(filePath, line, "utf8");
      return fullEvent;
    });
  }

  async getEvents(sessionId?: string): Promise<MexEvent[]> {
    if (!fs.existsSync(this.eventsDir)) {
      return [];
    }
    const files = await fs.promises.readdir(this.eventsDir);
    const jsonlFiles = files.filter((f) => f.endsWith(".jsonl")).sort();
    const targetFiles: string[] = [];

    if (sessionId) {
      for (const f of jsonlFiles) {
        const stem = f.replace(/\.jsonl$/, "");
        if (
          stem === sessionId ||
          stem.endsWith(`-${sessionId}`) ||
          sessionId.endsWith(`-${stem}`)
        ) {
          targetFiles.push(f);
        }
      }
      if (targetFiles.length === 0) {
        targetFiles.push(...jsonlFiles);
      }
    } else {
      targetFiles.push(...jsonlFiles);
    }

    const events: MexEvent[] = [];
    const seenEventIds = new Set<string>();

    for (const file of targetFiles) {
      const fullPath = path.join(this.eventsDir, file);
      try {
        const content = await fs.promises.readFile(fullPath, "utf8");
        const lines = content.split("\n");
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const ev = JSON.parse(trimmed) as MexEvent;
            if (ev && typeof ev === "object" && ev.eventId) {
              if (sessionId) {
                const matchSession =
                  ev.sessionId === sessionId ||
                  ev.sessionId.endsWith(`-${sessionId}`) ||
                  sessionId.endsWith(`-${ev.sessionId}`);
                if (!matchSession) {
                  continue;
                }
              }
              if (!seenEventIds.has(ev.eventId)) {
                seenEventIds.add(ev.eventId);
                events.push(ev);
              }
            }
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore read error
      }
    }

    return events.sort((a, b) => a.ts.localeCompare(b.ts));
  }

  async consolidateEvents(sessionId: string): Promise<{
    stateUpdates: Partial<ProjectState>;
    newDecisions: DecisionRecord[];
  }> {
    const events = await this.getEvents(sessionId);
    const stateUpdates: Partial<ProjectState> = {};
    const newDecisionsMap = new Map<string, DecisionRecord>();

    let currentState: ProjectState;
    try {
      currentState = await this.stateManager.getState();
    } catch {
      currentState = {
        schema: 2,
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

    const milestones: StateMilestone[] = [...(currentState.milestones || [])];
    let inFlight: string[] = [...(currentState.inFlight || [])];
    let blockers: string[] = [...(currentState.blockers || [])];
    let nextAction: string = currentState.nextAction || "";

    for (const ev of events) {
      const data = ev.data || {};
      switch (ev.type) {
        case "decision_recorded":
        case "decision_proposed": {
          const decisionId = String(
            data.decisionId || data.id || `D-${String(Date.now()).slice(-4)}`
          );
          const status: DecisionStatus =
            (data.status as DecisionStatus) ||
            (ev.type === "decision_proposed" ? "proposed" : "active");
          const title = String(data.title || "Untitled Decision");
          const decisionText = String(data.decision || "");
          const rationale = String(data.rationale || "");
          const supersedes = Array.isArray(data.supersedes)
            ? data.supersedes.map(String)
            : [];

          const rec: DecisionRecord = {
            schema: 2,
            decisionId,
            title,
            status,
            supersedes,
            supersededBy: data.supersededBy ? String(data.supersededBy) : null,
            date: String(data.date || ev.ts.slice(0, 10)),
            sessionId: ev.sessionId,
            tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
            paths: Array.isArray(data.paths) ? data.paths.map(String) : [],
            symbols: Array.isArray(data.symbols) ? data.symbols.map(String) : [],
            packages: Array.isArray(data.packages) ? data.packages.map(String) : [],
            confidence: typeof data.confidence === "number" ? data.confidence : 1.0,
            origin:
              data.origin === "human" || data.origin === "extracted"
                ? data.origin
                : "agent",
            context: String(data.context || ""),
            decision: decisionText,
            rationale,
            rejectedAlternatives: Array.isArray(data.rejectedAlternatives)
              ? data.rejectedAlternatives.map(String)
              : [],
            consequences: String(data.consequences || ""),
            ...(data.commit ? { commit: String(data.commit) } : {}),
            ...(data.verifiedBy ? { verifiedBy: String(data.verifiedBy) } : {}),
          };

          for (const sId of supersedes) {
            if (newDecisionsMap.has(sId)) {
              const prev = newDecisionsMap.get(sId)!;
              prev.status = "superseded";
              prev.supersededBy = decisionId;
            }
          }

          newDecisionsMap.set(decisionId, rec);
          break;
        }

        case "decision_superseded": {
          const decisionId = String(
            data.decisionId || data.id || data.supersededId || ""
          );
          const supersededBy = String(data.supersededBy || "");
          if (decisionId && newDecisionsMap.has(decisionId)) {
            const dec = newDecisionsMap.get(decisionId)!;
            dec.status = "superseded";
            dec.supersededBy = supersededBy;
          }
          break;
        }

        case "next_action_set": {
          const action = String(data.nextAction || data.action || "").trim();
          if (action) {
            nextAction = action;
            stateUpdates.nextAction = action;
          }
          break;
        }

        case "task_updated": {
          const rawMilestone =
            typeof data.milestone === "object" && data.milestone !== null
              ? data.milestone
              : data.id
                ? data
                : null;
          if (
            rawMilestone &&
            typeof rawMilestone === "object" &&
            ("id" in rawMilestone || "milestoneId" in rawMilestone)
          ) {
            const mRec = rawMilestone as Record<string, unknown>;
            const mId = String(mRec.id || mRec.milestoneId);
            const existing = milestones.find((m) => m.id === mId);
            if (existing) {
              if (mRec.title) existing.title = String(mRec.title);
              if (mRec.status) existing.status = mRec.status as StateMilestone["status"];
              if (mRec.evidence) {
                const evStr = String(mRec.evidence).trim();
                if (existing.evidence) {
                  const parts = existing.evidence.split(";").map((p) => p.trim());
                  if (!parts.includes(evStr)) {
                    existing.evidence = `${existing.evidence}; ${evStr}`;
                  }
                } else {
                  existing.evidence = evStr;
                }
              }
            } else {
              milestones.push({
                id: mId,
                title: String(mRec.title || mId),
                status: (mRec.status as StateMilestone["status"]) || "todo",
                ...(mRec.evidence ? { evidence: String(mRec.evidence) } : {}),
              });
            }
            if (mRec.status === "done") {
              inFlight = inFlight.filter(
                (item) => item !== mId && !item.startsWith(`${mId}:`)
              );
            }
          }

          if (data.inFlight) {
            const added = Array.isArray(data.inFlight)
              ? data.inFlight.map(String)
              : [String(data.inFlight)];
            inFlight = Array.from(new Set([...inFlight, ...added]));
          }

          if (data.blockers || data.blocker) {
            const added = Array.isArray(data.blockers)
              ? data.blockers.map(String)
              : [String(data.blocker || data.blockers)];
            blockers = Array.from(new Set([...blockers, ...added]));
          }
          break;
        }

        case "evidence_attached": {
          const mId = String(data.milestoneId || data.id || data.taskId || "");
          const evidence = String(data.evidence || "");
          if (mId && evidence) {
            const existing = milestones.find((m) => m.id === mId);
            if (existing) {
              const evStr = evidence.trim();
              if (existing.evidence) {
                const parts = existing.evidence.split(";").map((p) => p.trim());
                if (!parts.includes(evStr)) {
                  existing.evidence = `${existing.evidence}; ${evStr}`;
                }
              } else {
                existing.evidence = evStr;
              }
            } else {
              milestones.push({
                id: mId,
                title: mId,
                status: "doing",
                evidence,
              });
            }
          }
          break;
        }

        case "gotcha_added": {
          const gotcha = String(data.gotcha || data.text || data.rule || "");
          if (gotcha) {
            blockers = Array.from(new Set([...blockers, gotcha]));
            try {
              const currentRules = await this.invariantsManager.loadInvariants();
              if (!currentRules.some((r) => r.rule === gotcha)) {
                currentRules.push({
                  id: `gotcha-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  rule: gotcha,
                  category: "gotcha",
                  addedDate: ev.ts.slice(0, 10),
                  originSession: ev.sessionId,
                });
                await this.invariantsManager.saveInvariants(currentRules);
              }
            } catch {
              // ignore
            }
          }
          break;
        }

        case "invariant_proposed": {
          const rule = String(data.rule || data.text || "");
          if (rule) {
            try {
              const currentRules = await this.invariantsManager.loadInvariants();
              if (!currentRules.some((r) => r.rule === rule)) {
                currentRules.push({
                  id: String(
                    data.id || `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
                  ),
                  rule,
                  category:
                    data.category === "security" ||
                    data.category === "architecture" ||
                    data.category === "gotcha"
                      ? data.category
                      : "convention",
                  ...(data.checkCmd ? { checkCmd: String(data.checkCmd) } : {}),
                  addedDate: ev.ts.slice(0, 10),
                  originSession: ev.sessionId,
                });
                await this.invariantsManager.saveInvariants(currentRules);
              }
            } catch {
              // ignore
            }
          }
          break;
        }
      }
    }

    stateUpdates.milestones = milestones;
    stateUpdates.inFlight = inFlight;
    stateUpdates.blockers = blockers;
    if (nextAction) {
      stateUpdates.nextAction = nextAction;
    }

    const newDecisions = Array.from(newDecisionsMap.values());
    for (const dec of newDecisions) {
      try {
        await this.decisionManager.saveDecision(dec);
      } catch {
        // ignore
      }
    }

    const decisionsToSupersede = new Map<string, string>();
    for (const dec of newDecisions) {
      for (const sId of dec.supersedes) {
        if (!newDecisionsMap.has(sId)) {
          decisionsToSupersede.set(sId, dec.decisionId);
        }
      }
    }
    for (const ev of events) {
      if (ev.type === "decision_superseded") {
        const dId = String(
          ev.data?.decisionId || ev.data?.id || ev.data?.supersededId || ""
        );
        const supersededBy = String(ev.data?.supersededBy || "");
        if (dId && !newDecisionsMap.has(dId)) {
          decisionsToSupersede.set(dId, supersededBy);
        }
      }
    }

    if (decisionsToSupersede.size > 0) {
      try {
        const all = await this.decisionManager.listDecisions();
        for (const [targetId, supersedingId] of decisionsToSupersede) {
          const existing = all.find((d) => d.decisionId === targetId);
          if (existing) {
            existing.status = "superseded";
            existing.supersededBy = supersedingId;
            await this.decisionManager.saveDecision(existing);
          }
        }
      } catch {
        // ignore
      }
    }

    try {
      const mergedState: ProjectState = {
        ...currentState,
        ...stateUpdates,
        milestones,
        inFlight,
        blockers,
        nextAction:
          stateUpdates.nextAction !== undefined
            ? stateUpdates.nextAction
            : currentState.nextAction,
        updated: new Date().toISOString(),
        updatedBy: "compaction",
      };
      await this.stateManager.saveState(mergedState);
    } catch {
      // ignore
    }

    return {
      stateUpdates,
      newDecisions,
    };
  }
}
