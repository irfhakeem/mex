import { exec } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { MexConfig } from "../types";

export type InvariantCategory =
  | "convention"
  | "security"
  | "architecture"
  | "gotcha";

export interface InvariantRule {
  id: string;
  rule: string;
  category: InvariantCategory;
  checkCmd?: string;
  addedDate: string;
  originSession?: string;
}

export interface InvariantVerificationResult {
  rule: InvariantRule;
  passed: boolean;
  output: string;
}

const COMPLETION_CLAIM_PATTERNS = [
  /^(?:all\s+)?tasks?\s+(?:are\s+)?(?:completed|done|finished)/i,
  /^(?:all\s+)?session\s+tasks?\s+(?:are\s+)?completed/i,
  /^(?:completed|finished)\s+task/i,
  /^(?:all\s+)?(?:tests?|checks?)\s+(?:are\s+)?passing/i,
  /^session\s+completed/i,
  /^done:?\s+/i,
  /^(?:task|feature|bugfix)\s+(?:is\s+)?completed/i,
  /completed\s+(?:task|session|feature|milestone)/i,
  /successfully\s+completed/i,
];

export function isCompletionClaim(text: string): boolean {
  const trimmed = text.trim();
  return COMPLETION_CLAIM_PATTERNS.some((p) => p.test(trimmed));
}

function normalizeCategory(raw: string): InvariantCategory {
  const lower = raw.trim().toLowerCase();
  if (
    lower === "convention" ||
    lower === "security" ||
    lower === "architecture" ||
    lower === "gotcha"
  ) {
    return lower;
  }
  return "convention";
}

export function serializeInvariantsMarkdown(rules: InvariantRule[]): string {
  const validRules = rules.filter((r) => !isCompletionClaim(r.rule));
  const frontmatter = [
    "---",
    "schema_version: 2",
    'type: "invariants"',
    `updated_at: ${JSON.stringify(new Date().toISOString())}`,
    "---",
  ].join("\n");

  const lines: string[] = [
    frontmatter,
    "",
    "# Project Invariants",
    "",
    "Hard rules, conventions, and lessons learned. Always loaded in Layer 0.",
    "",
  ];

  if (validRules.length === 0) {
    lines.push("No invariants recorded.");
    return lines.join("\n") + "\n";
  }

  for (const r of validRules) {
    lines.push(`- **${r.id}** [${r.category}]: ${r.rule}`);
    if (r.checkCmd) {
      lines.push(`  - check: ${r.checkCmd}`);
    }
    if (r.addedDate) {
      lines.push(`  - added: ${r.addedDate}`);
    }
    if (r.originSession) {
      lines.push(`  - origin: ${r.originSession}`);
    }
    if (r.paths && r.paths.length > 0) {
      lines.push(`  - paths: ${r.paths.join(", ")}`);
    }
  }
  return lines.join("\n") + "\n";
}

export function parseInvariantsMarkdown(markdown: string): InvariantRule[] {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const content = normalized.replace(/^---[\s\S]*?\n---\n?/, "");
  const lines = content.split("\n");
  const rules: InvariantRule[] = [];

  let currentRule: Partial<InvariantRule> | null = null;

  const flush = () => {
    if (currentRule && currentRule.id && currentRule.rule) {
      if (!isCompletionClaim(currentRule.rule)) {
        rules.push({
          id: currentRule.id,
          rule: currentRule.rule,
          category: currentRule.category || "convention",
          addedDate: currentRule.addedDate || new Date().toISOString().slice(0, 10),
          ...(currentRule.checkCmd ? { checkCmd: currentRule.checkCmd } : {}),
          ...(currentRule.originSession ? { originSession: currentRule.originSession } : {}),
          ...(currentRule.paths && currentRule.paths.length > 0 ? { paths: currentRule.paths } : {}),
        });
      }
    }
    currentRule = null;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    // Markdown Table row: | ID | Category | Rule | Check | Added | Origin |
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      const cells = trimmed
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (
        cells.length >= 3 &&
        cells[0].toLowerCase() !== "id" &&
        !cells[0].startsWith("---")
      ) {
        flush();
        const id = cells[0];
        const category = normalizeCategory(cells[1]);
        const rule = cells[2];
        const checkCmd = cells[3] ? cells[3].replace(/^`|`$/g, "").trim() : undefined;
        const addedDate = cells[4] || new Date().toISOString().slice(0, 10);
        const originSession = cells[5] || undefined;
        if (!isCompletionClaim(rule)) {
          rules.push({
            id,
            category,
            rule,
            addedDate,
            ...(checkCmd ? { checkCmd } : {}),
            ...(originSession ? { originSession } : {}),
          });
        }
      }
      continue;
    }

    // List item format: - **ID** [category]: Rule
    const listMatch = trimmed.match(
      /^-\s*\*\*([A-Za-z0-9_-]+)\*\*\s*(?:\[([a-zA-Z]+)\])?\s*:\s*(.+)$/
    );
    if (listMatch) {
      flush();
      currentRule = {
        id: listMatch[1].trim(),
        category: normalizeCategory(listMatch[2] || "convention"),
        rule: listMatch[3].trim(),
      };
      continue;
    }

    // Heading format: ### [ID] Rule or ### ID: Rule
    const headingMatch = trimmed.match(
      /^(?:###\s+)?\[?([A-Za-z0-9_-]+)\]?\s*:\s*(.+)$/
    );
    if (headingMatch && /^INV-\d+/i.test(headingMatch[1])) {
      flush();
      currentRule = {
        id: headingMatch[1].trim(),
        category: "convention",
        rule: headingMatch[2].trim(),
      };
      continue;
    }

    // Sub-items for currentRule
    if (currentRule) {
      const checkMatch = trimmed.match(/^-\s*check:\s*(.+)$/i);
      if (checkMatch) {
        currentRule.checkCmd = checkMatch[1].replace(/^`|`$/g, "").trim();
        continue;
      }

      const addedMatch = trimmed.match(/^-\s*added:\s*(.+)$/i);
      if (addedMatch) {
        currentRule.addedDate = addedMatch[1].trim();
        continue;
      }

      const originMatch = trimmed.match(/^-\s*origin:\s*(.+)$/i);
      if (originMatch) {
        currentRule.originSession = originMatch[1].trim();
        continue;
      }

      const catMatch = trimmed.match(/^-\s*category:\s*(.+)$/i);
      if (catMatch) {
        currentRule.category = normalizeCategory(catMatch[1]);
        continue;
      }
      const pathsMatch = trimmed.match(/^-\s*(?:paths?):\s*(.+)$/i);
      if (pathsMatch) {
        currentRule.paths = pathsMatch[1]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        continue;
      }
    }
  }

  flush();
  return rules;
}

export class InvariantsManager {
  readonly vaultDir: string;
  readonly invariantsPath: string;
  private cachedRules: InvariantRule[] | null = null;

  constructor(vaultDirOrConfig: string | MexConfig) {
    if (typeof vaultDirOrConfig === "string") {
      if (
        vaultDirOrConfig.endsWith(".vault") ||
        path.basename(vaultDirOrConfig) === ".vault"
      ) {
        this.vaultDir = vaultDirOrConfig;
      } else if (fs.existsSync(path.join(vaultDirOrConfig, ".vault"))) {
        this.vaultDir = path.join(vaultDirOrConfig, ".vault");
      } else if (fs.existsSync(path.join(vaultDirOrConfig, "INVARIANTS.md"))) {
        this.vaultDir = vaultDirOrConfig;
      } else {
        this.vaultDir = path.join(vaultDirOrConfig, ".vault");
      }
    } else {
      this.vaultDir = path.join(vaultDirOrConfig.cwd, ".vault");
    }

    if (
      typeof vaultDirOrConfig === "string" &&
      fs.existsSync(path.join(vaultDirOrConfig, "INVARIANTS.md")) &&
      !fs.existsSync(path.join(this.vaultDir, "INVARIANTS.md"))
    ) {
      this.invariantsPath = path.join(vaultDirOrConfig, "INVARIANTS.md");
    } else {
      this.invariantsPath = path.join(this.vaultDir, "INVARIANTS.md");
    }
  }

  async loadInvariants(): Promise<InvariantRule[]> {
    if (!fs.existsSync(this.invariantsPath)) {
      this.cachedRules = [];
      return [];
    }
    const raw = await fs.promises.readFile(this.invariantsPath, "utf8");
    const rules = parseInvariantsMarkdown(raw);
    this.cachedRules = rules;
    return rules;
  }

  async saveInvariants(rules: InvariantRule[]): Promise<void> {
    const validRules = rules.filter((r) => !isCompletionClaim(r.rule));
    const content = serializeInvariantsMarkdown(validRules);
    await fs.promises.mkdir(path.dirname(this.invariantsPath), { recursive: true });
    await fs.promises.writeFile(this.invariantsPath, content, "utf8");
    this.cachedRules = validRules;
  }

  renderInvariantsMarkdown(rules?: InvariantRule[]): string {
    if (rules) {
      return serializeInvariantsMarkdown(rules);
    }
    if (fs.existsSync(this.invariantsPath)) {
      return fs.readFileSync(this.invariantsPath, "utf8");
    }
    return serializeInvariantsMarkdown(this.cachedRules ?? []);
  }

  async verifyInvariants(
    cwd?: string
  ): Promise<InvariantVerificationResult[]> {
    const rules = await this.loadInvariants();
    const executableRules = rules.filter(
      (r) => typeof r.checkCmd === "string" && r.checkCmd.trim().length > 0
    );

    const targetCwd = cwd ?? (fs.existsSync(this.vaultDir) ? path.dirname(this.vaultDir) : process.cwd());
    const results: InvariantVerificationResult[] = [];

    for (const rule of executableRules) {
      const res = await this.executeCheck(rule.checkCmd!, targetCwd);
      results.push({
        rule,
        passed: res.passed,
        output: res.output,
      });
    }

    return results;
  }

  private executeCheck(
    cmd: string,
    cwd: string
  ): Promise<{ passed: boolean; output: string }> {
    const { promise, resolve } = Promise.withResolvers<{
      passed: boolean;
      output: string;
    }>();
    exec(
      cmd,
      {
        cwd,
        timeout: 30000,
        maxBuffer: 1024 * 1024,
        shell: process.env.SHELL || "/bin/sh",
      },
      (error, stdout, stderr) => {
        const out = `${stdout ?? ""}${stderr ?? ""}`.trim();
        if (error) {
          resolve({
            passed: false,
            output: out || error.message,
          });
        } else {
          resolve({
            passed: true,
            output: out,
          });
        }
      }
    );
    return promise;
  }
}
