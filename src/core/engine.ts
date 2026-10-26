import * as fs from "node:fs";
import * as path from "node:path";
import type {
  BootstrapResult,
  CompactInput,
  EmbedderPort,
  KnowledgeChunk,
  RecallHit,
  RecallQuery,
  RecallResult,
  SessionNode,
  VectorStorePort,
} from "../types";
import { chunkSessionMarkdown } from "../vault/chunker";
import { VaultManager } from "../vault/manager";

export interface MexEngineDeps {
  cwd: string;
  projectId: string;
  embedder: EmbedderPort;
  vectorStore: VectorStorePort;
}

export class MexEngine {
  readonly vault: VaultManager;
  readonly projectId: string;
  private readonly embedder: EmbedderPort;
  private readonly vectorStore: VectorStorePort;
  private readonly cachePath: string;

  constructor(deps: MexEngineDeps) {
    this.projectId = deps.projectId;
    this.vault = new VaultManager(deps.cwd, deps.projectId);
    this.embedder = deps.embedder;
    this.vectorStore = deps.vectorStore;
    this.cachePath = path.join(this.vault.vaultDir, ".mex-cache.json");
  }

  private loadHashCache(): Record<string, string> {
    if (!fs.existsSync(this.cachePath)) return {};
    try {
      return JSON.parse(fs.readFileSync(this.cachePath, "utf8"));
    } catch {
      return {};
    }
  }

  private saveHashCache(cache: Record<string, string>): void {
    fs.mkdirSync(this.vault.vaultDir, { recursive: true });
    fs.writeFileSync(this.cachePath, JSON.stringify(cache, null, 2), "utf8");
  }

  private async indexChunksWithCache(chunks: KnowledgeChunk[]): Promise<{
    indexed: number;
    skippedUnchanged: number;
  }> {
    const cache = this.loadHashCache();
    const changed = chunks.filter((c) => cache[c.id] !== c.contentHash);
    const skippedUnchanged = chunks.length - changed.length;

    if (changed.length === 0) {
      return { indexed: 0, skippedUnchanged };
    }

    await this.vectorStore.ensureCollection(this.embedder.dimensions);
    const vectors = await this.embedder.embedBatch(
      changed.map((c) => c.contextualText)
    );
    await this.vectorStore.upsertChunks(changed, vectors);

    for (const c of changed) {
      cache[c.id] = c.contentHash;
    }
    this.saveHashCache(cache);

    return { indexed: changed.length, skippedUnchanged };
  }

  async init(
    projectGoal?: string
  ): Promise<{ vaultPath: string; indexPath: string }> {
    return this.vault.initVault(projectGoal);
  }

  async bootstrap(): Promise<BootstrapResult> {
    return this.vault.bootstrap();
  }

  async compact(
    input: CompactInput,
    now?: Date
  ): Promise<{
    node: SessionNode;
    indexedChunks: number;
    skippedUnchanged: number;
  }> {
    const node = await this.vault.writeCompactedSession(input, now);
    const chunks = chunkSessionMarkdown(node.meta, node.body, node.filePath);
    const { indexed, skippedUnchanged } =
      await this.indexChunksWithCache(chunks);

    return {
      node,
      indexedChunks: indexed,
      skippedUnchanged,
    };
  }

  async reindex(): Promise<{
    sessionsScanned: number;
    indexedChunks: number;
    skippedUnchanged: number;
  }> {
    const nodes = await this.vault.listSessionNodes();
    const allChunks: KnowledgeChunk[] = [];
    for (const node of nodes) {
      allChunks.push(
        ...chunkSessionMarkdown(node.meta, node.body, node.filePath)
      );
    }

    const { indexed, skippedUnchanged } =
      await this.indexChunksWithCache(allChunks);

    return {
      sessionsScanned: nodes.length,
      indexedChunks: indexed,
      skippedUnchanged,
    };
  }

  async recall(query: RecallQuery): Promise<RecallResult> {
    const limit = query.limit ?? 5;
    await this.vectorStore.ensureCollection(this.embedder.dimensions);
    const [queryVector] = await this.embedder.embedBatch([query.query]);
    const rawHits = await this.vectorStore.search(
      this.projectId,
      queryVector,
      limit,
      query.tags
    );

    const hits: RecallHit[] = [];
    for (const raw of rawHits) {
      const neighborSummaries: Record<string, string> = {};
      for (const link of raw.chunk.wikilinks) {
        const summary = await this.vault.readNodeSummary(link);
        if (summary) {
          neighborSummaries[link] = summary;
        }
      }
      hits.push({
        score: raw.score,
        chunk: raw.chunk,
        neighborSummaries,
      });
    }

    return {
      projectId: this.projectId,
      query: query.query,
      hits,
    };
  }
}
