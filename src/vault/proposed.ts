import * as fs from "node:fs";
import * as path from "node:path";
import type { DecisionRecord } from "../types";
import {
  DecisionManager,
  getDecisionFilename,
  parseDecisionMarkdown,
  serializeDecisionMarkdown,
  slugify,
} from "./decisions";

export interface ProposedItem {
  file: string;
  filePath: string;
  confidence: number;
  draft: Partial<DecisionRecord>;
}

export class ProposedManager {
  readonly vaultDir: string;
  readonly proposedDir: string;
  private readonly decisionManager: DecisionManager;

  constructor(cwdOrVault: string) {
    const normalized = cwdOrVault.replace(/[/\\]+$/, "");
    this.vaultDir = normalized.endsWith(".vault")
      ? normalized
      : path.join(normalized, ".vault");
    this.proposedDir = path.join(this.vaultDir, "proposed");
    this.decisionManager = new DecisionManager(this.vaultDir);
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.proposedDir)) {
      fs.mkdirSync(this.proposedDir, { recursive: true });
    }
  }

  async propose(draft: Partial<DecisionRecord>): Promise<string> {
    this.ensureDir();
    const id = draft.decisionId || `D-P${Date.now().toString().slice(-4)}`;
    const title = draft.title || "Proposed Decision";
    const slug = slugify(title);
    const filename = `${id}-${slug}.md`;
    const targetPath = path.join(this.proposedDir, filename);

    const record: DecisionRecord = {
      schema: 2,
      decisionId: id,
      title,
      status: "proposed",
      supersedes: draft.supersedes || [],
      supersededBy: draft.supersededBy || null,
      date: draft.date || new Date().toISOString().slice(0, 10),
      sessionId: draft.sessionId || "proposed",
      tags: draft.tags || [],
      paths: draft.paths || [],
      symbols: draft.symbols || [],
      packages: draft.packages || [],
      commit: draft.commit,
      verifiedBy: draft.verifiedBy,
      confidence: typeof draft.confidence === "number" ? draft.confidence : 0.7,
      origin: draft.origin || "extracted",
      context: draft.context || "",
      decision: draft.decision || "",
      rationale: draft.rationale || "",
      rejectedAlternatives: draft.rejectedAlternatives || [],
      consequences: draft.consequences || "",
    };

    const content = serializeDecisionMarkdown(record);
    fs.writeFileSync(targetPath, content, "utf8");
    return targetPath;
  }

  async listProposed(): Promise<ProposedItem[]> {
    if (!fs.existsSync(this.proposedDir)) {
      return [];
    }

    const files = fs
      .readdirSync(this.proposedDir)
      .filter((f) => f.endsWith(".md"))
      .sort();

    const items: ProposedItem[] = [];
    for (const file of files) {
      const fullPath = path.join(this.proposedDir, file);
      try {
        const raw = fs.readFileSync(fullPath, "utf8");
        const parsed = parseDecisionMarkdown(raw);
        items.push({
          file,
          filePath: fullPath,
          confidence: parsed.confidence ?? 0.5,
          draft: parsed,
        });
      } catch {
        // Skip unparseable files
      }
    }

    return items;
  }

  async accept(id: string): Promise<DecisionRecord> {
    const items = await this.listProposed();
    const match = items.find(
      (item) =>
        item.draft.decisionId === id ||
        item.file.startsWith(`${id}-`) ||
        item.file === `${id}.md`
    );

    if (!match) {
      throw new Error(`Proposed decision "${id}" not found in ${this.proposedDir}`);
    }

    const draft = match.draft;
    const finalRecord: Omit<DecisionRecord, "schema"> = {
      decisionId: draft.decisionId || id,
      title: draft.title || "Accepted Decision",
      status: "active",
      supersedes: draft.supersedes || [],
      supersededBy: null,
      date: draft.date || new Date().toISOString().slice(0, 10),
      sessionId: draft.sessionId || "manual-review",
      tags: draft.tags || [],
      paths: draft.paths || [],
      symbols: draft.symbols || [],
      packages: draft.packages || [],
      commit: draft.commit,
      verifiedBy: draft.verifiedBy,
      confidence: 1.0,
      origin: draft.origin || "extracted",
      context: draft.context || "",
      decision: draft.decision || "",
      rationale: draft.rationale || "",
      rejectedAlternatives: draft.rejectedAlternatives || [],
      consequences: draft.consequences || "",
    };

    const saved = await this.decisionManager.addDecision(finalRecord);

    // Remove from proposed inbox
    if (fs.existsSync(match.filePath)) {
      fs.unlinkSync(match.filePath);
    }

    return saved;
  }

  async reject(id: string, _reason?: string): Promise<void> {
    const items = await this.listProposed();
    const match = items.find(
      (item) =>
        item.draft.decisionId === id ||
        item.file.startsWith(`${id}-`) ||
        item.file === `${id}.md`
    );

    if (!match) {
      throw new Error(`Proposed decision "${id}" not found in ${this.proposedDir}`);
    }

    if (fs.existsSync(match.filePath)) {
      fs.unlinkSync(match.filePath);
    }
  }
}
