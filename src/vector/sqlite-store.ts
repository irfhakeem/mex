import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import * as path from "node:path";
import type { KnowledgeChunk, VectorStorePort } from "../types";

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * (b[i] || 0);
    normA += a[i] * a[i];
    normB += (b[i] || 0) * (b[i] || 0);
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export class SqliteVectorStore implements VectorStorePort {
  readonly dbPath: string;
  private readonly db: Database;
  private dimensions?: number;
  private model?: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new Database(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT
      );
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS points (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        session_id TEXT,
        file_path TEXT,
        title TEXT,
        heading TEXT,
        date TEXT,
        tags_json TEXT,
        wikilinks_json TEXT,
        content TEXT,
        contextual_text TEXT,
        content_hash TEXT,
        point_type TEXT,
        status TEXT,
        decision_id TEXT,
        paths_json TEXT,
        supersedes_json TEXT,
        origin TEXT,
        confidence REAL,
        embedding_model TEXT,
        embedding_dimensions INTEGER,
        embed_text_version INTEGER,
        vector_blob BLOB
      );
    `);

    this.db.run(`
      CREATE INDEX IF NOT EXISTS idx_points_project ON points (project_id);
      CREATE INDEX IF NOT EXISTS idx_points_type ON points (point_type);
      CREATE INDEX IF NOT EXISTS idx_points_status ON points (status);
    `);
  }

  async ensureCollection(dimensions: number, model?: string): Promise<void> {
    const existingDimRow = this.db
      .query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?")
      .get("dimensions");
    const existingModelRow = this.db
      .query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?")
      .get("model");

    if (existingDimRow) {
      const storedDim = Number.parseInt(existingDimRow.value, 10);
      if (storedDim !== dimensions) {
        throw new Error(
          `SqliteVectorStore dimension mismatch: collection expects ${storedDim} dims but config specifies ${dimensions} dims. Run 'mx reindex --rebuild' or update config.`
        );
      }
    } else {
      this.db.run("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", [
        "dimensions",
        String(dimensions),
      ]);
    }

    if (existingModelRow && model && existingModelRow.value !== model) {
      throw new Error(
        `SqliteVectorStore model mismatch: collection initialized with '${existingModelRow.value}' but active config specifies '${model}'. Run 'mx reindex --rebuild'.`
      );
    } else if (model) {
      this.db.run("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", [
        "model",
        model,
      ]);
    }

    this.dimensions = dimensions;
    this.model = model;
  }

  async upsertChunks(chunks: KnowledgeChunk[], vectors: number[][]): Promise<void> {
    const insertStmt = this.db.prepare(`
      INSERT OR REPLACE INTO points (
        id, project_id, session_id, file_path, title, heading, date,
        tags_json, wikilinks_json, content, contextual_text, content_hash,
        point_type, status, decision_id, paths_json, supersedes_json,
        origin, confidence, embedding_model, embedding_dimensions,
        embed_text_version, vector_blob
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?
      )
    `);

    const transaction = this.db.transaction(() => {
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        const v = vectors[i];
        const f32 = new Float32Array(v);
        const blob = Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);

        insertStmt.run(
          c.id,
          c.projectId,
          c.sessionId,
          c.filePath,
          c.title,
          c.heading,
          c.date,
          JSON.stringify(c.tags || []),
          JSON.stringify(c.wikilinks || []),
          c.content,
          c.contextualText,
          c.contentHash,
          c.pointType || "session_summary",
          c.status || "none",
          c.decisionId || null,
          JSON.stringify(c.paths || []),
          JSON.stringify(c.supersedes || []),
          c.origin || "agent",
          c.confidence ?? 1.0,
          c.embeddingModel || this.model || "unknown",
          c.embeddingDimensions || this.dimensions || v.length,
          c.embedTextVersion || 1,
          blob
        );
      }
    });

    transaction();
  }

  async search(
    projectId: string,
    queryVector: number[],
    limit: number,
    tags?: string[]
  ): Promise<Array<{ score: number; chunk: KnowledgeChunk }>> {
    const rows = this.db
      .query<any, [string]>("SELECT * FROM points WHERE project_id = ?")
      .all(projectId);

    const results: Array<{ score: number; chunk: KnowledgeChunk }> = [];

    for (const row of rows) {
      const parsedTags: string[] = JSON.parse(row.tags_json || "[]");
      if (tags && tags.length > 0 && !tags.every((t) => parsedTags.includes(t))) {
        continue;
      }

      const f32 = new Float32Array(
        row.vector_blob.buffer,
        row.vector_blob.byteOffset,
        row.vector_blob.byteLength / 4
      );
      const vector = Array.from(f32);
      const score = cosineSimilarity(queryVector, vector);

      const chunk: KnowledgeChunk = {
        id: row.id,
        projectId: row.project_id,
        sessionId: row.session_id,
        filePath: row.file_path,
        title: row.title,
        heading: row.heading,
        date: row.date,
        tags: parsedTags,
        wikilinks: JSON.parse(row.wikilinks_json || "[]"),
        content: row.content,
        contextualText: row.contextual_text,
        contentHash: row.content_hash,
        pointType: row.point_type,
        status: row.status,
        decisionId: row.decision_id || undefined,
        paths: JSON.parse(row.paths_json || "[]"),
        supersedes: JSON.parse(row.supersedes_json || "[]"),
        origin: row.origin,
        confidence: row.confidence,
        embeddingModel: row.embedding_model,
        embeddingDimensions: row.embedding_dimensions,
        embedTextVersion: row.embed_text_version,
      };

      results.push({ score, chunk });
    }

    return results.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  async scroll(projectId: string, limit: number = 50, tags?: string[]): Promise<KnowledgeChunk[]> {
    const rows = this.db
      .query<any, [string, number]>("SELECT * FROM points WHERE project_id = ? LIMIT ?")
      .all(projectId, limit * 2);

    const chunks: KnowledgeChunk[] = [];
    for (const row of rows) {
      const parsedTags: string[] = JSON.parse(row.tags_json || "[]");
      if (tags && tags.length > 0 && !tags.every((t) => parsedTags.includes(t))) {
        continue;
      }

      chunks.push({
        id: row.id,
        projectId: row.project_id,
        sessionId: row.session_id,
        filePath: row.file_path,
        title: row.title,
        heading: row.heading,
        date: row.date,
        tags: parsedTags,
        wikilinks: JSON.parse(row.wikilinks_json || "[]"),
        content: row.content,
        contextualText: row.contextual_text,
        contentHash: row.content_hash,
        pointType: row.point_type,
        status: row.status,
        decisionId: row.decision_id || undefined,
        paths: JSON.parse(row.paths_json || "[]"),
        supersedes: JSON.parse(row.supersedes_json || "[]"),
        origin: row.origin,
        confidence: row.confidence,
        embeddingModel: row.embedding_model,
        embeddingDimensions: row.embedding_dimensions,
        embedTextVersion: row.embed_text_version,
      });

      if (chunks.length >= limit) break;
    }

    return chunks;
  }

  close(): void {
    this.db.close();
  }
}
