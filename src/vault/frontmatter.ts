import type { SessionFrontmatter, SessionStatus } from "../types";

export function serializeSessionMarkdown(
  meta: SessionFrontmatter,
  body: string
): string {
  const lines = [
    "---",
    "schema_version: 2",
    `project: ${JSON.stringify(meta.project)}`,
    `session_id: ${JSON.stringify(meta.session_id)}`,
    `title: ${JSON.stringify(meta.title)}`,
    `date: ${JSON.stringify(meta.date)}`,
    `prev_session: ${JSON.stringify(meta.prev_session)}`,
    `hub: ${JSON.stringify(meta.hub)}`,
    `tags: ${JSON.stringify(meta.tags)}`,
    `files_touched: ${JSON.stringify(meta.files_touched)}`,
    `status: ${JSON.stringify(meta.status)}`,
    "---",
    "",
    body.trimStart(),
  ];
  return lines.join("\n");
}

function parseScalar(rawVal: string): string {
  const trimmed = rawVal.trim();
  if (!trimmed) return "";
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

function parseArray(rawVal: string): string[] {
  const trimmed = rawVal.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      const inner = trimmed.slice(1, -1).trim();
      if (!inner) return [];
      return inner.split(",").map((s) => parseScalar(s));
    }
  }
  return [parseScalar(trimmed)];
}

export function parseSessionMarkdown(raw: string): {
  meta: SessionFrontmatter;
  body: string;
} {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    throw new Error("Invalid session markdown: missing YAML frontmatter block");
  }

  const yamlBlock = match[1];
  const body = match[2].replace(/^\n/, "");

  const record: Record<string, string | string[]> = {};
  let currentListKey: string | null = null;

  for (const line of yamlBlock.split("\n")) {
    const listMatch = line.match(/^\s*-\s+(.*)$/);
    if (listMatch && currentListKey) {
      const arr = (record[currentListKey] as string[]) || [];
      arr.push(parseScalar(listMatch[1]));
      record[currentListKey] = arr;
      continue;
    }

    const kvMatch = line.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
    if (kvMatch) {
      const key = kvMatch[1];
      const val = kvMatch[2].trim();
      if (key === "tags" || key === "files_touched") {
        if (!val) {
          record[key] = [];
          currentListKey = key;
        } else {
          record[key] = parseArray(val);
          currentListKey = null;
        }
      } else {
        record[key] = parseScalar(val);
        currentListKey = null;
      }
    }
  }

  const statusRaw = String(record.status || "completed");
  const status: SessionStatus =
    statusRaw === "in-progress" || statusRaw === "blocked"
      ? statusRaw
      : "completed";

  const meta: SessionFrontmatter = {
    project: String(record.project || ""),
    session_id: String(record.session_id || ""),
    title: String(record.title || ""),
    date: String(record.date || ""),
    prev_session: String(record.prev_session || "none"),
    hub: String(record.hub || "[[00-INDEX]]"),
    tags: Array.isArray(record.tags) ? record.tags : [],
    files_touched: Array.isArray(record.files_touched)
      ? record.files_touched
      : [],
    status,
  };

  return { meta, body };
}

export function extractWikilinks(markdown: string): string[] {
  const seen = new Set<string>();
  const regex = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    const target = match[1].trim();
    if (target && target !== "none") {
      seen.add(target);
    }
  }
  return Array.from(seen);
}

export const HUB_NOTE_NAMES: Record<string, true> = {
  "00-index": true,
  index: true,
  decisions: true,
  state: true,
  invariants: true,
  events: true,
  gotchas: true,
  proposed: true,
  none: true,
};

export function isHubNote(target: string): boolean {
  if (!target) return true;
  const clean = target
    .replace(/^\[\[|\]\]$/g, "")
    .replace(/\.md$/, "")
    .trim()
    .toLowerCase();
  if (!clean || clean === "none") return true;
  const base = clean.split("/").pop() || clean;
  return Boolean(HUB_NOTE_NAMES[base]);
}

export function filterExpansionLinks(links: string[]): string[] {
  if (!Array.isArray(links)) return [];
  return links.filter((link) => !isHubNote(link));
}
