import type {
  KnowledgeChunk,
  TypedPointPayload,
  VectorStorePort,
} from "../types";

export interface QdrantStoreOptions {
  url: string;
  collection: string;
  apiKey?: string;
}

type FullPointPayload = TypedPointPayload & {
  file_path?: string;
  contextual_text?: string;
  wikilinks?: string[];
};
function normalizeStatus(
  status?: string
): "active" | "superseded" | "rejected" | "none" {
  if (status === "active" || status === "superseded" || status === "rejected") {
    return status;
  }
  return "none";
}


export class QdrantVectorStore implements VectorStorePort {
  private readonly baseUrl: string;
  private readonly collection: string;
  private readonly apiKey?: string;
  private readonly fetchFn: typeof fetch;
  private collectionDimensions?: number;
  private collectionModel?: string;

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

  async ensureCollection(dimensions: number, model?: string): Promise<void> {
    const getRes = await this.fetchFn(
      `${this.baseUrl}/collections/${this.collection}`,
      {
        method: "GET",
        headers: this.headers(),
      }
    );

    if (getRes.ok) {
      const info = (await getRes.json()) as {
        result?: {
          config?: {
            params?: {
              vectors?: {
                size?: number;
              };
            };
          };
        };
      };
      const existingSize = info.result?.config?.params?.vectors?.size;
      if (existingSize !== undefined && existingSize !== dimensions) {
        throw new Error(
          `Collection dimension mismatch: collection "${this.collection}" has ${existingSize} dimensions, but active config expects ${dimensions}. Run migration to re-index collection.`
        );
      }

      if (model) {
        const scrollRes = await this.fetchFn(
          `${this.baseUrl}/collections/${this.collection}/points/scroll`,
          {
            method: "POST",
            headers: this.headers(),
            body: JSON.stringify({
              limit: 1,
              with_payload: true,
            }),
          }
        ).catch(() => null);

        if (scrollRes && scrollRes.ok) {
          const scrollJson = (await scrollRes.json()) as {
            result?: {
              points?: Array<{
                payload?: FullPointPayload;
              }>;
            };
          };
          const existingModel =
            scrollJson.result?.points?.[0]?.payload?.embedding_model;
          if (existingModel && existingModel !== model) {
            throw new Error(
              `Collection model mismatch: collection "${this.collection}" contains embeddings for model "${existingModel}", but active config specifies "${model}". Run migration to re-index collection.`
            );
          }
        }
      }
    } else {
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

    this.collectionDimensions = dimensions;
    if (model) this.collectionModel = model;

    await this.ensurePayloadIndexes();
  }

  async ensurePayloadIndexes(): Promise<void> {
    const fields = ["project_id", "type", "status", "tags", "paths", "date"];
    let existingIndexes: Set<string> | null = null;
    try {
      const getRes = await this.fetchFn(
        `${this.baseUrl}/collections/${this.collection}`,
        {
          method: "GET",
          headers: this.headers(),
        }
      );
      if (getRes.ok) {
        const info = (await getRes.json()) as {
          result?: {
            payload_schema?: Record<string, unknown>;
          };
        };
        if (info.result?.payload_schema) {
          existingIndexes = new Set(Object.keys(info.result.payload_schema));
        }
      }
    } catch {
      // ignore check error
    }

    for (const field of fields) {
      if (existingIndexes && existingIndexes.has(field)) {
        continue;
      }
      await this.fetchFn(
        `${this.baseUrl}/collections/${this.collection}/index`,
        {
          method: "PUT",
          headers: this.headers(),
          body: JSON.stringify({
            field_name: field,
            field_schema: "keyword",
          }),
        }
      ).catch(() => {});
    }
  }


  async upsertChunks(
    chunks: KnowledgeChunk[],
    vectors: number[][]
  ): Promise<void> {
    if (chunks.length === 0) return;

    if (this.collectionDimensions !== undefined) {
      for (const vec of vectors) {
        if (vec && vec.length !== this.collectionDimensions) {
          throw new Error(
            `Collection dimension mismatch: cannot upsert vector of dimension ${vec.length} into collection "${this.collection}" expecting ${this.collectionDimensions}. Run migration to re-index collection.`
          );
        }
      }
    }

    if (this.collectionModel !== undefined) {
      for (const chunk of chunks) {
        if (
          chunk.embeddingModel &&
          chunk.embeddingModel !== this.collectionModel
        ) {
          throw new Error(
            `Collection model mismatch: cannot upsert chunk with model "${chunk.embeddingModel}" into collection "${this.collection}" initialized for "${this.collectionModel}". Run migration to re-index collection.`
          );
        }
      }
    }
    const points = chunks.map((chunk, idx) => {
      const payload: FullPointPayload = {
        schema_version: 2,
        project_id: chunk.projectId,
        type: chunk.pointType ?? "session_summary",
        status: normalizeStatus(chunk.status),
        source_path: chunk.filePath,
        file_path: chunk.filePath,
        heading: chunk.heading,
        decision_id: chunk.decisionId,
        session_id: chunk.sessionId,
        date: chunk.date,
        tags: chunk.tags || [],
        paths: chunk.paths || [],
        supersedes: chunk.supersedes || [],
        origin: chunk.origin ?? "agent",
        confidence: chunk.confidence ?? 1.0,
        embedding_model: chunk.embeddingModel ?? "",
        embedding_dimensions: vectors[idx]?.length ?? 0,
        embed_text_version: chunk.embedTextVersion ?? 1,
        content_hash: chunk.contentHash,
        title: chunk.title,
        content: chunk.content,
        contextual_text: chunk.contextualText,
        wikilinks: chunk.wikilinks || [],
        rationale: chunk.rationale,
        rejected_alternatives: chunk.rejectedAlternatives,
      };

      return {
        id: chunk.id,
        vector: vectors[idx],
        payload,
      };
    });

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
    if (
      this.collectionDimensions !== undefined &&
      queryVector.length !== this.collectionDimensions
    ) {
      throw new Error(
        `Collection dimension mismatch: query vector has dimension ${queryVector.length}, but collection "${this.collection}" expects ${this.collectionDimensions}. Run migration to re-index collection.`
      );
    }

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
        payload: FullPointPayload;
      }>;
    };

    return json.result.map((hit) => ({
      score: hit.score,
      chunk: {
        id: String(hit.id),
        projectId: hit.payload.project_id,
        sessionId: hit.payload.session_id,
        filePath: hit.payload.source_path || hit.payload.file_path || "",
        title: hit.payload.title,
        heading: hit.payload.heading || "",
        date: hit.payload.date,
        tags: hit.payload.tags || [],
        wikilinks: hit.payload.wikilinks || [],
        content: hit.payload.content,
        contextualText: hit.payload.contextual_text || hit.payload.content,
        embedText: hit.payload.contextual_text || hit.payload.content,
        contentHash: hit.payload.content_hash,
        pointType: hit.payload.type,
        status: hit.payload.status,
        decisionId: hit.payload.decision_id,
        paths: hit.payload.paths || [],
        supersedes: hit.payload.supersedes || [],
        origin: hit.payload.origin,
        confidence: hit.payload.confidence,
        rationale: hit.payload.rationale,
        rejectedAlternatives: hit.payload.rejected_alternatives,
        embeddingModel: hit.payload.embedding_model,
        embedTextVersion: hit.payload.embed_text_version,
      },
    }));
  }

  async scroll(
    projectId: string,
    limit: number = 100,
    tags?: string[]
  ): Promise<KnowledgeChunk[]> {
    const mustFilters: unknown[] = [
      { key: "project_id", match: { value: projectId } },
    ];
    if (tags && tags.length > 0) {
      for (const tag of tags) {
        mustFilters.push({ key: "tags", match: { value: tag } });
      }
    }

    const res = await this.fetchFn(
      `${this.baseUrl}/collections/${this.collection}/points/scroll`,
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          limit,
          with_payload: true,
          filter: { must: mustFilters },
        }),
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Qdrant scroll failed (HTTP ${res.status}): ${errText}`);
    }

    const json = (await res.json()) as {
      result?: {
        points?: Array<{
          id: string;
          payload: FullPointPayload;
        }>;
      };
    };

    const points = json.result?.points || [];
    return points.map((hit) => ({
      id: String(hit.id),
      projectId: hit.payload.project_id,
      sessionId: hit.payload.session_id,
      filePath: hit.payload.source_path || hit.payload.file_path || "",
      title: hit.payload.title,
      heading: hit.payload.heading || "",
      date: hit.payload.date,
      tags: hit.payload.tags || [],
      wikilinks: hit.payload.wikilinks || [],
      content: hit.payload.content,
      contextualText: hit.payload.contextual_text || hit.payload.content,
      embedText: hit.payload.contextual_text || hit.payload.content,
      contentHash: hit.payload.content_hash,
      pointType: hit.payload.type,
      status: hit.payload.status,
      decisionId: hit.payload.decision_id,
      paths: hit.payload.paths || [],
      supersedes: hit.payload.supersedes || [],
      origin: hit.payload.origin,
      confidence: hit.payload.confidence,
      rationale: hit.payload.rationale,
      rejectedAlternatives: hit.payload.rejected_alternatives,
      embeddingModel: hit.payload.embedding_model,
      embedTextVersion: hit.payload.embed_text_version,
    }));
  }
}
export async function ensurePayloadIndexes(
  qdrant: QdrantVectorStore
): Promise<void> {
  await qdrant.ensurePayloadIndexes();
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
    { chunk: KnowledgeChunk; vector: number[]; payload?: TypedPointPayload }
  >();
  private collectionDimensions?: number;
  private collectionModel?: string;

  async ensureCollection(dimensions: number, model?: string): Promise<void> {
    if (
      this.collectionDimensions !== undefined &&
      this.collectionDimensions !== dimensions
    ) {
      throw new Error(
        `Collection dimension mismatch: collection has ${this.collectionDimensions} dimensions, but active config expects ${dimensions}. Run migration to re-index collection.`
      );
    }
    if (
      this.collectionModel !== undefined &&
      model &&
      this.collectionModel !== model
    ) {
      throw new Error(
        `Collection model mismatch: collection was initialized with model "${this.collectionModel}", but active config specifies "${model}". Run migration to re-index collection.`
      );
    }

    for (const { payload, vector } of this.points.values()) {
      if (vector && vector.length !== dimensions) {
        throw new Error(
          `Collection dimension mismatch: collection points have ${vector.length} dimensions, but active config expects ${dimensions}. Run migration to re-index collection.`
        );
      }
      if (
        payload?.embedding_model &&
        model &&
        payload.embedding_model !== model
      ) {
        throw new Error(
          `Collection model mismatch: collection contains embeddings for model "${payload.embedding_model}", but active config specifies "${model}". Run migration to re-index collection.`
        );
      }
    }

    this.collectionDimensions = dimensions;
    if (model) this.collectionModel = model;
  }

  async upsertChunks(
    chunks: KnowledgeChunk[],
    vectors: number[][]
  ): Promise<void> {
    if (chunks.length === 0) return;

    if (this.collectionDimensions !== undefined) {
      for (const vec of vectors) {
        if (vec && vec.length !== this.collectionDimensions) {
          throw new Error(
            `Collection dimension mismatch: cannot upsert vector of dimension ${vec.length} into collection expecting ${this.collectionDimensions}. Run migration to re-index collection.`
          );
        }
      }
    }

    if (this.collectionModel !== undefined) {
      for (const chunk of chunks) {
        if (
          chunk.embeddingModel &&
          chunk.embeddingModel !== this.collectionModel
        ) {
          throw new Error(
            `Collection model mismatch: cannot upsert chunk with model "${chunk.embeddingModel}" into collection initialized for "${this.collectionModel}". Run migration to re-index collection.`
          );
        }
      }
    }
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const vector = vectors[i];
      const payload: TypedPointPayload = {
        schema_version: 2,
        project_id: chunk.projectId,
        type: chunk.pointType ?? "session_summary",
        status: normalizeStatus(chunk.status),
        source_path: chunk.filePath,
        heading: chunk.heading,
        decision_id: chunk.decisionId,
        session_id: chunk.sessionId,
        date: chunk.date,
        tags: chunk.tags || [],
        paths: chunk.paths || [],
        supersedes: chunk.supersedes || [],
        origin: chunk.origin ?? "agent",
        confidence: chunk.confidence ?? 1.0,
        embedding_model: chunk.embeddingModel ?? "",
        embedding_dimensions: vector?.length ?? 0,
        embed_text_version: chunk.embedTextVersion ?? 1,
        content_hash: chunk.contentHash,
        title: chunk.title,
        content: chunk.content,
        rationale: chunk.rationale,
        rejected_alternatives: chunk.rejectedAlternatives,
      };

      const normalizedChunk: KnowledgeChunk = {
        ...chunk,
        pointType: payload.type,
        status: payload.status,
        decisionId: payload.decision_id,
        tags: payload.tags || [],
        paths: payload.paths,
        supersedes: payload.supersedes,
        origin: payload.origin,
        confidence: payload.confidence,
        rationale: payload.rationale,
        rejectedAlternatives: payload.rejected_alternatives,
        embeddingModel: payload.embedding_model,
        embedTextVersion: payload.embed_text_version,
      };

      this.points.set(chunk.id, {
        chunk: normalizedChunk,
        vector,
        payload,
      });
    }
  }

  getPoint(
    id: string
  ): { chunk: KnowledgeChunk; vector: number[]; payload?: TypedPointPayload } | undefined {
    return this.points.get(id);
  }

  getAllPoints(): Array<{
    chunk: KnowledgeChunk;
    vector: number[];
    payload?: TypedPointPayload;
  }> {
    return Array.from(this.points.values());
  }

  async search(
    projectId: string,
    queryVector: number[],
    limit: number,
    tags?: string[]
  ): Promise<Array<{ score: number; chunk: KnowledgeChunk }>> {
    if (
      this.collectionDimensions !== undefined &&
      queryVector.length !== this.collectionDimensions
    ) {
      throw new Error(
        `Collection dimension mismatch: query vector has dimension ${queryVector.length}, but collection expects ${this.collectionDimensions}. Run migration to re-index collection.`
      );
    }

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

  async scroll(
    projectId: string,
    limit: number = 100,
    tags?: string[]
  ): Promise<KnowledgeChunk[]> {
    const results: KnowledgeChunk[] = [];
    for (const { chunk } of this.points.values()) {
      if (chunk.projectId !== projectId) continue;
      if (
        tags &&
        tags.length > 0 &&
        !tags.every((t) => chunk.tags?.includes(t))
      ) {
        continue;
      }
      results.push(chunk);
      if (results.length >= limit) break;
    }
    return results;
  }
}
