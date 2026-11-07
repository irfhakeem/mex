import * as fs from "node:fs";
import * as path from "node:path";
import type { DecisionRecord, DecisionStatus, MexConfig } from "../types";

export type { DecisionRecord, DecisionStatus };

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function getDecisionFilename(record: { decisionId: string; title: string }): string {
  const slug = slugify(record.title);
  return slug ? `${record.decisionId}-${slug}.md` : `${record.decisionId}.md`;
}

async function writeAtomic(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.promises.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  await fs.promises.writeFile(tmpPath, content, "utf8");
  await fs.promises.rename(tmpPath, filePath);
}

function unquote(val: string): string {
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    if (trimmed.startsWith('"')) {
      try {
        return JSON.parse(trimmed);
      } catch {
        return trimmed.slice(1, -1);
      }
    }
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseYamlValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "null" || trimmed === "~") return null;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      return inner.split(",").map((s) => unquote(s.trim()));
    }
  }
  if (!isNaN(Number(trimmed)) && !trimmed.startsWith("0x") && trimmed !== "") {
    return Number(trimmed);
  }
  return unquote(trimmed);
}

function parseFrontmatter(raw: string): { data: Record<string, unknown>; body: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { data: {}, body: normalized };
  }
  const yaml = match[1];
  const body = match[2];
  const data: Record<string, unknown> = {};

  const lines = yaml.split("\n");
  let currentKey: string | null = null;
  let currentList: string[] | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const listMatch = line.match(/^\s*-\s+(.*)$/);
    if (listMatch && currentKey && currentList) {
      let val = listMatch[1].trim();
      val = unquote(val);
      currentList.push(val);
      continue;
    }

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue;

    if (currentKey && currentList) {
      data[currentKey] = currentList;
      currentKey = null;
      currentList = null;
    }

    const key = trimmed.slice(0, colonIdx).trim();
    const rawVal = trimmed.slice(colonIdx + 1).trim();

    if (rawVal === "") {
      currentKey = key;
      currentList = [];
      data[key] = currentList;
    } else {
      data[key] = parseYamlValue(rawVal);
    }
  }

  if (currentKey && currentList) {
    data[currentKey] = currentList;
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
      if (item && !item.match(/^none\.?$/i)) {
        items.push(item);
      }
    }
  }
  return items;
}

export function serializeDecisionMarkdown(record: DecisionRecord): string {
  const frontmatterLines = [
    "---",
    `schema: ${record.schema ?? 2}`,
    `schema_version: ${record.schema ?? 2}`,
    `decisionId: ${JSON.stringify(record.decisionId)}`,
    `title: ${JSON.stringify(record.title)}`,
    `status: ${JSON.stringify(record.status)}`,
    `supersedes: ${JSON.stringify(record.supersedes || [])}`,
    `supersededBy: ${record.supersededBy ? JSON.stringify(record.supersededBy) : "null"}`,
    `date: ${JSON.stringify(record.date)}`,
    `sessionId: ${JSON.stringify(record.sessionId)}`,
    `tags: ${JSON.stringify(record.tags || [])}`,
    `paths: ${JSON.stringify(record.paths || [])}`,
    `symbols: ${JSON.stringify(record.symbols || [])}`,
    `packages: ${JSON.stringify(record.packages || [])}`,
  ];

  if (record.commit) {
    frontmatterLines.push(`commit: ${JSON.stringify(record.commit)}`);
  }
  if (record.verifiedBy) {
    frontmatterLines.push(`verifiedBy: ${JSON.stringify(record.verifiedBy)}`);
  }
  const buildsOn = record.builds_on || record.buildsOn;
  if (buildsOn && buildsOn.length > 0) {
    frontmatterLines.push(`builds_on: ${JSON.stringify(buildsOn)}`);
  }
  const relatesTo = record.relates_to || record.relatesTo;
  if (relatesTo && relatesTo.length > 0) {
    frontmatterLines.push(`relates_to: ${JSON.stringify(relatesTo)}`);
  }

  frontmatterLines.push(`confidence: ${record.confidence ?? 1.0}`);
  frontmatterLines.push(`origin: ${JSON.stringify(record.origin || "agent")}`);
  frontmatterLines.push("---");

  const sections: string[] = [];
  sections.push(`# ${record.decisionId}: ${record.title}`);
  sections.push(`## Context\n${(record.context || "").trim()}`);
  sections.push(`## Decision\n${(record.decision || "").trim()}`);
  sections.push(`## Rationale\n${(record.rationale || "").trim()}`);

  const rejected = (record.rejectedAlternatives || []).filter(Boolean);
  const rejectedText =
    rejected.length > 0 ? rejected.map((alt) => `- ${alt}`).join("\n") : "- None";
  sections.push(`## Rejected Alternatives\n${rejectedText}`);

  sections.push(`## Consequences\n${(record.consequences || "").trim()}`);

  return `${frontmatterLines.join("\n")}\n\n${sections.join("\n\n")}\n`;
}

export function parseDecisionMarkdown(raw: string): DecisionRecord {
  const { data, body } = parseFrontmatter(raw);
  const sections = parseSections(body);

  let title = String(data.title || "");
  if (!title) {
    const h1Match = body.match(/^#\s+(?:[A-Za-z0-9_-]+:\s+)?(.+)$/m);
    if (h1Match) {
      title = h1Match[1].trim();
    }
  }

  const rejectedAlternativesRaw =
    sections.get("rejected alternatives") ||
    sections.get("rejected-alternatives") ||
    sections.get("rejected alternatives:") ||
    "";

  const statusVal = typeof data.status === "string" ? data.status : undefined;
  const status: DecisionStatus =
    statusVal === "active" ||
    statusVal === "superseded" ||
    statusVal === "rejected" ||
    statusVal === "proposed"
      ? statusVal
      : "proposed";

  const originVal = typeof data.origin === "string" ? data.origin : undefined;
  const origin: DecisionRecord["origin"] =
    originVal === "human" || originVal === "extracted" || originVal === "agent"
      ? originVal
      : "agent";
  const rawBuildsOn = data.builds_on ?? data.buildsOn;
  const buildsOn = Array.isArray(rawBuildsOn) ? rawBuildsOn.map(String) : undefined;
  const rawRelatesTo = data.relates_to ?? data.relatesTo;
  const relatesTo = Array.isArray(rawRelatesTo) ? rawRelatesTo.map(String) : undefined;
  return {
    schema: Number(data.schema || data.schema_version || 1),
    decisionId: String(data.decisionId || data.decision_id || data.id || ""),
    title,
    status,
    supersedes: Array.isArray(data.supersedes) ? data.supersedes.map(String) : [],
    supersededBy: data.supersededBy ? String(data.supersededBy) : null,
    date: String(data.date || ""),
    ...(buildsOn !== undefined ? { builds_on: buildsOn, buildsOn } : {}),
    ...(relatesTo !== undefined ? { relates_to: relatesTo, relatesTo } : {}),
    sessionId: String(data.sessionId || data.session_id || ""),
    tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    paths: Array.isArray(data.paths) ? data.paths.map(String) : [],
    symbols: Array.isArray(data.symbols) ? data.symbols.map(String) : [],
    packages: Array.isArray(data.packages) ? data.packages.map(String) : [],
    ...(data.commit ? { commit: String(data.commit) } : {}),
    ...(data.verifiedBy ? { verifiedBy: String(data.verifiedBy) } : {}),
    confidence:
      typeof data.confidence === "number"
        ? data.confidence
        : Number(data.confidence ?? 1.0),
    origin,
    context: sections.get("context") || "",
    decision: sections.get("decision") || "",
    rationale: sections.get("rationale") || "",
    rejectedAlternatives: extractListItems(rejectedAlternativesRaw),
    consequences: sections.get("consequences") || "",
  };
}

export class DecisionManager {
  readonly vaultDir: string;
  readonly decisionsDir: string;

  constructor(vaultDirOrConfig: string | MexConfig) {
    if (typeof vaultDirOrConfig === "string") {
      this.vaultDir =
        vaultDirOrConfig.endsWith(".vault") || path.basename(vaultDirOrConfig) === ".vault"
          ? vaultDirOrConfig
          : path.join(vaultDirOrConfig, ".vault");
    } else {
      this.vaultDir = path.join(vaultDirOrConfig.cwd, ".vault");
    }
    this.decisionsDir = path.join(this.vaultDir, "decisions");
  }

  private async findDecisionFilePath(id: string): Promise<string | null> {
    if (!fs.existsSync(this.decisionsDir)) return null;
    const entries = await fs.promises.readdir(this.decisionsDir);

    // Fast check by filename prefix
    for (const file of entries) {
      if (!file.endsWith(".md") || file.includes(".tmp.")) continue;
      if (file === `${id}.md` || file.startsWith(`${id}-`)) {
        return path.join(this.decisionsDir, file);
      }
    }

    // Fallback: parse files to check decisionId
    for (const file of entries) {
      if (!file.endsWith(".md") || file.includes(".tmp.")) continue;
      const fullPath = path.join(this.decisionsDir, file);
      try {
        const raw = await fs.promises.readFile(fullPath, "utf8");
        const parsed = parseDecisionMarkdown(raw);
        if (parsed.decisionId === id) {
          return fullPath;
        }
      } catch {
        // ignore unparseable files
      }
    }

    return null;
  }

  async saveDecision(record: DecisionRecord): Promise<void> {
    const existingPath = await this.findDecisionFilePath(record.decisionId);
    const expectedFilename = getDecisionFilename(record);
    const expectedPath = path.join(this.decisionsDir, expectedFilename);

    const content = serializeDecisionMarkdown(record);

    if (existingPath && existingPath !== expectedPath) {
      await writeAtomic(expectedPath, content);
      try {
        await fs.promises.unlink(existingPath);
      } catch {
        // ignore unlink error
      }
    } else {
      await writeAtomic(existingPath || expectedPath, content);
    }
  }

  async addDecision(input: Omit<DecisionRecord, "schema">): Promise<DecisionRecord> {
    const buildsOn = input.builds_on || input.buildsOn;
    const relatesTo = input.relates_to || input.relatesTo;
    const record: DecisionRecord = {
      schema: 2,
      decisionId: input.decisionId,
      title: input.title,
      status: input.status || "proposed",
      supersedes: input.supersedes ? [...input.supersedes] : [],
      supersededBy: input.supersededBy ?? null,
      date: input.date,
      ...(buildsOn ? { builds_on: [...buildsOn], buildsOn: [...buildsOn] } : {}),
      ...(relatesTo ? { relates_to: [...relatesTo], relatesTo: [...relatesTo] } : {}),
      sessionId: input.sessionId,
      tags: input.tags ? [...input.tags] : [],
      paths: input.paths ? [...input.paths] : [],
      symbols: input.symbols ? [...input.symbols] : [],
      packages: input.packages ? [...input.packages] : [],
      ...(input.commit ? { commit: input.commit } : {}),
      ...(input.verifiedBy ? { verifiedBy: input.verifiedBy } : {}),
      confidence: input.confidence ?? 1.0,
      origin: input.origin || "agent",
      context: input.context || "",
      decision: input.decision || "",
      rationale: input.rationale || "",
      rejectedAlternatives: input.rejectedAlternatives
        ? [...input.rejectedAlternatives]
        : [],
      consequences: input.consequences || "",
    };

    await this.saveDecision(record);
    return record;
  }

  async supersedeDecision(
    oldId: string,
    newId: string
  ): Promise<{ old: DecisionRecord; new: DecisionRecord }> {
    const oldRecord = await this.getDecision(oldId);
    if (!oldRecord) {
      throw new Error(`Decision with id ${oldId} not found`);
    }
    const newRecord = await this.getDecision(newId);
    if (!newRecord) {
      throw new Error(`Decision with id ${newId} not found`);
    }

    oldRecord.status = "superseded";
    oldRecord.supersededBy = newId;

    if (!newRecord.supersedes.includes(oldId)) {
      newRecord.supersedes.push(oldId);
    }

    await this.saveDecision(oldRecord);
    await this.saveDecision(newRecord);

    return { old: oldRecord, new: newRecord };
  }

  async rejectDecision(id: string, reason: string): Promise<DecisionRecord> {
    const record = await this.getDecision(id);
    if (!record) {
      throw new Error(`Decision with id ${id} not found`);
    }

    record.status = "rejected";
    if (reason) {
      record.rationale = record.rationale
        ? `${record.rationale}\n\nRejection reason: ${reason}`
        : `Rejection reason: ${reason}`;
    }

    await this.saveDecision(record);
    return record;
  }

  async getDecision(id: string): Promise<DecisionRecord | null> {
    const filePath = await this.findDecisionFilePath(id);
    if (!filePath) return null;
    const raw = await fs.promises.readFile(filePath, "utf8");
    return parseDecisionMarkdown(raw);
  }

  async listDecisions(filter?: { status?: DecisionStatus }): Promise<DecisionRecord[]> {
    if (!fs.existsSync(this.decisionsDir)) return [];
    const entries = await fs.promises.readdir(this.decisionsDir);
    const records: DecisionRecord[] = [];

    for (const file of entries) {
      if (!file.endsWith(".md") || file.includes(".tmp.")) continue;
      const fullPath = path.join(this.decisionsDir, file);
      try {
        const raw = await fs.promises.readFile(fullPath, "utf8");
        const record = parseDecisionMarkdown(raw);
        if (!filter?.status || record.status === filter.status) {
          records.push(record);
        }
      } catch {
        // ignore unparseable files
      }
    }

    records.sort((a, b) =>
      a.decisionId.localeCompare(b.decisionId, undefined, { numeric: true })
    );

    return records;
  }

  async getTypedLinks(id: string): Promise<{
    supersedes: string[];
    supersededBy: string | null;
    builds_on: string[];
    relates_to: string[];
  } | null> {
    const record = await this.getDecision(id);
    if (!record) return null;
    return {
      supersedes: record.supersedes || [],
      supersededBy: record.supersededBy ?? null,
      builds_on: record.builds_on || record.buildsOn || [],
      relates_to: record.relates_to || record.relatesTo || [],
    };
  }

  async linkDecision(
    sourceId: string,
    relation: "supersedes" | "builds_on" | "relates_to",
    targetId: string
  ): Promise<DecisionRecord> {
    const record = await this.getDecision(sourceId);
    if (!record) {
      throw new Error(`Decision with id ${sourceId} not found`);
    }
    if (relation === "supersedes") {
      const set = new Set(record.supersedes || []);
      set.add(targetId);
      record.supersedes = Array.from(set);
    } else if (relation === "builds_on") {
      const existing = record.builds_on || record.buildsOn || [];
      const set = new Set(existing);
      set.add(targetId);
      const arr = Array.from(set);
      record.builds_on = arr;
      record.buildsOn = arr;
    } else if (relation === "relates_to") {
      const existing = record.relates_to || record.relatesTo || [];
      const set = new Set(existing);
      set.add(targetId);
      const arr = Array.from(set);
      record.relates_to = arr;
      record.relatesTo = arr;
    }
    await this.saveDecision(record);
    return record;
  }
}
