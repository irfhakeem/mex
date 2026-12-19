import * as fs from "node:fs";
import * as path from "node:path";
import { DecisionManager } from "../vault/decisions";
import { InvariantsManager } from "../vault/invariants";
import { StateManager } from "../vault/state";
import { verifyAllMilestones } from "../vault/evidence";
import { parseSessionMarkdown } from "../vault/frontmatter";

export interface DoctorFinding {
  check: string;
  message: string;
}

export interface DoctorReport {
  passed: boolean;
  checksRan: number;
  failures: DoctorFinding[];
  warnings: DoctorFinding[];
}

export interface LintReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export async function runDoctorChecks(cwd: string): Promise<DoctorReport> {
  const vaultDir = path.join(cwd, ".vault");
  const failures: DoctorFinding[] = [];
  const warnings: DoctorFinding[] = [];
  let checksRan = 0;

  if (!fs.existsSync(vaultDir)) {
    return {
      passed: false,
      checksRan: 1,
      failures: [{ check: "vault_exists", message: "Vault not found. Run 'mx init' first." }],
      warnings: [],
    };
  }

  // 1. Check referenced paths in active decisions
  checksRan += 1;
  try {
    const dm = new DecisionManager(vaultDir);
    const activeDecisions = await dm.listDecisions({ status: "active" });
    for (const d of activeDecisions) {
      if (d.paths && d.paths.length > 0) {
        for (const p of d.paths) {
          const resolved = path.isAbsolute(p) ? p : path.join(cwd, p);
          if (!fs.existsSync(resolved)) {
            failures.push({
              check: "decision_paths",
              message: `Active decision "${d.decisionId}" references non-existent path "${p}"`,
            });
          }
        }
      }
    }
  } catch (err: unknown) {
    failures.push({ check: "decisions_load", message: String(err) });
  }

  // 2. Check invariant checkCmd commands
  checksRan += 1;
  try {
    const im = new InvariantsManager(vaultDir);
    const invResults = await im.verifyInvariants(cwd);
    for (const r of invResults) {
      if (!r.passed) {
        failures.push({
          check: "invariants_check",
          message: `Invariant "${r.rule.id}" (${r.rule.rule}) check command failed: ${r.output.trim()}`,
        });
      }
    }
  } catch (err: unknown) {
    warnings.push({ check: "invariants_verify", message: String(err) });
  }

  // 3. Check milestone evidence reachability
  checksRan += 1;
  try {
    const sm = new StateManager(vaultDir, path.basename(cwd));
    const state = await sm.getState();
    const evAudit = await verifyAllMilestones(state, cwd);
    for (const res of evAudit.results) {
      if (!res.valid) {
        failures.push({
          check: "milestone_evidence",
          message: `Milestone "${res.milestone.id}" evidence failed: ${res.reason || "unverifiable"}`,
        });
      }
    }

    // Check for unconfirmed goals
    if (state.goal && state.goal.toLowerCase().includes("[unconfirmed]")) {
      warnings.push({
        check: "unconfirmed_goal",
        message: "Project goal is marked unconfirmed in STATE.md.",
      });
    }
  } catch {
    // STATE.md might not exist yet
  }

  return {
    passed: failures.length === 0,
    checksRan,
    failures,
    warnings,
  };
}

export async function runLinter(cwd: string): Promise<LintReport> {
  const vaultDir = path.join(cwd, ".vault");
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!fs.existsSync(vaultDir)) {
    return {
      valid: false,
      errors: ["Vault directory .vault does not exist. Run 'mx init' first."],
      warnings: [],
    };
  }

  // 1. Lint STATE.md
  const statePath = path.join(vaultDir, "STATE.md");
  if (fs.existsSync(statePath)) {
    const raw = fs.readFileSync(statePath, "utf8");
    const sm = new StateManager(vaultDir, path.basename(cwd));
    const lintRes = sm.lintState(raw);
    if (!lintRes.valid) {
      errors.push(...lintRes.errors);
    }
  } else {
    warnings.push("STATE.md does not exist in .vault/.");
  }

  // 2. Lint 00-INDEX.md cap (<= 50 lines)
  const indexPath = path.join(vaultDir, "00-INDEX.md");
  if (fs.existsSync(indexPath)) {
    const raw = fs.readFileSync(indexPath, "utf8");
    const lines = raw.split("\n");
    if (lines.length > 50) {
      warnings.push(`00-INDEX.md exceeds recommended 50 lines cap (${lines.length} lines). Run 'mx rollup'.`);
    }
  }

  // 3. Lint session YAML frontmatter
  const sessionsDir = path.join(vaultDir, "sessions");
  if (fs.existsSync(sessionsDir)) {
    const files = fs.readdirSync(sessionsDir).filter((f) => f.endsWith(".md"));
    for (const f of files) {
      try {
        const raw = fs.readFileSync(path.join(sessionsDir, f), "utf8");
        const parsed = parseSessionMarkdown(raw);
        if (!parsed.meta.session_id) {
          errors.push(`Session ${f} missing session_id in frontmatter.`);
        }
      } catch (err: unknown) {
        errors.push(`Session ${f} frontmatter parse error: ${String(err)}`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
