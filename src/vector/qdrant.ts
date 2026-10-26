import type { KnowledgeChunk, VectorStorePort } from "../types";

export interface QdrantStoreOptions {
  url: string;
  collection: string;
  apiKey?: string;
}

interface QdrantPointPayload {
  project_id: string;
  session_id: string;
  file_path: string;
  title: string;
  heading: string;
  date: string;
  tags: string[];
  wikilinks: string[];
  content: string;
  contextual_text: string;
  content_hash: string;
}

export class QdrantVectorStore implements VectorStorePort {
  private readonly baseUrl: string;
  private readonly collection: string;
  private readonly apiKey?: string;
  private readonly fetchFn: typeof fetch;

  constructor(
    opts: QdrantStoreOptions,
    fetchFn: typeof fetch = globalThis.fetch
  ) {
    this.baseUrl = opts.url.replace(/\/+$/, "");
    this.collection = opts.collection;
    this.apiKey = opts.apiKey;
    this.fetchFn = fetchFn;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey) h["api-key"] = this.apiKey;
    return h;
  }

  async ensureCollection(dimensions: number): Promise<void> {
    const getRes = await this.fetchFn(
      `${this.baseUrl}/collections/${this.collection}`,
      {
        method: "GET",
        headers: this.headers(),
      }
    );

    if (getRes.ok) return;

    const createRes = await this.fetchFn(
      `${this.baseUrl}/collections/${this.collection}`,
      {
        method: "PUT",
        headers: this.headers(),
        body: JSON.stringify({
          vectors: {
            size: dimensions,
            distance: "Cosine",
          },
        }),
      }
    );

    if (!createRes.ok) {
      const errText = await createRes.text();
      throw new Error(
        `Qdrant ensureCollection failed (HTTP ${createRes.status}): ${errText}`
      );
    }
  }

  async upsertChunks(
    chunks: KnowledgeChunk[],
    vectors: number[][]
  ): Promise<void> {
    if (chunks.length === 0) return;

    const points = chunks.map((chunk, idx) => ({
      id: chunk.id,
      vector: vectors[idx],
      payload: {
        project_id: chunk.projectId,
        session_id: chunk.sessionId,
        file_path: chunk.filePath,
        title: chunk.title,
        heading: chunk.heading,
        date: chunk.date,
        tags: chunk.tags,
        wikilinks: chunk.wikilinks,
        content: chunk.content,
        contextual_text: chunk.contextualText,
        content_hash: chunk.contentHash,
      } satisfies QdrantPointPayload,
    }));

    const res = await this.fetchFn(
      `${this.baseUrl}/collections/${this.collection}/points?wait=true`,
      {
        method: "PUT",
        headers: this.headers(),
        body: JSON.stringify({ points }),
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(
        `Qdrant upsertChunks failed (HTTP ${res.status}): ${errText}`
      );
    }
  }

  async search(
    projectId: string,
    queryVector: number[],
    limit: number,
    tags?: string[]
  ): Promise<Array<{ score: number; chunk: KnowledgeChunk }>> {
    const mustFilters: unknown[] = [
      { key: "project_id", match: { value: projectId } },
    ];
    if (tags && tags.length > 0) {
      for (const tag of tags) {
        mustFilters.push({ key: "tags", match: { value: tag } });
      }
    }

    const res = await this.fetchFn(
      `${this.baseUrl}/collections/${this.collection}/points/search`,
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          vector: queryVector,
          limit,
          with_payload: true,
          filter: { must: mustFilters },
        }),
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Qdrant search failed (HTTP ${res.status}): ${errText}`);
    }

    const json = (await res.json()) as {
      result: Array<{
        id: string;
        score: number;
        payload: QdrantPointPayload;
      }>;
    };

    return json.result.map((hit) => ({
      score: hit.score,
      chunk: {
        id: String(hit.id),
        projectId: hit.payload.project_id,
        sessionId: hit.payload.session_id,
        filePath: hit.payload.file_path,
        title: hit.payload.title,
        heading: hit.payload.heading,
        date: hit.payload.date,
        tags: hit.payload.tags || [],
        wikilinks: hit.payload.wikilinks || [],
        content: hit.payload.content,
        contextualText: hit.payload.contextual_text,
        contentHash: hit.payload.content_hash,
      },
    }));
  }
}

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

export class InMemoryVectorStore implements VectorStorePort {
  private readonly points = new Map<
    string,
    { chunk: KnowledgeChunk; vector: number[] }
  >();

  async ensureCollection(_dimensions: number): Promise<void> {}

  async upsertChunks(
    chunks: KnowledgeChunk[],
    vectors: number[][]
  ): Promise<void> {
    for (let i = 0; i < chunks.length; i++) {
      this.points.set(chunks[i].id, {
        chunk: chunks[i],
        vector: vectors[i],
      });
    }
  }

  async search(
    projectId: string,
    queryVector: number[],
    limit: number,
    tags?: string[]
  ): Promise<Array<{ score: number; chunk: KnowledgeChunk }>> {
    const results: Array<{ score: number; chunk: KnowledgeChunk }> = [];
    for (const { chunk, vector } of this.points.values()) {
      if (chunk.projectId !== projectId) continue;
      if (
        tags &&
        tags.length > 0 &&
        !tags.every((t) => chunk.tags.includes(t))
      ) {
        continue;
      }
      results.push({
        score: cosineSimilarity(queryVector, vector),
        chunk,
      });
    }
    return results.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}
