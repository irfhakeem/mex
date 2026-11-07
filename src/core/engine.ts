import * as fs from "node:fs";
import * as path from "node:path";
import { installProjectHarnesses } from "../harness/installer";
import { buildAutoCompactInput } from "../vault/extractor";
import type {
  BootstrapResult,
  CompactInput,
  EmbedderPort,
  HarnessTarget,
  KnowledgeChunk,
  Layer0Options,
  Layer0Result,
  ProjectState,
  RecallHit,
  RecallQuery,
  RecallResult,
  SessionNode,
  VectorStorePort,
} from "../types";
import {
  chunkDecisionRecord,
  chunkSessionMarkdown,
  deterministicUuid,
  sha256Hex,
} from "../vault/chunker";
import { computeContentHash } from "../vector/embedder";
import { VaultManager } from "../vault/manager";
import { DecisionManager } from "../vault/decisions";
import { InvariantsManager } from "../vault/invariants";
import { EventLogManager } from "../vault/events";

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
  private readonly deepChunksPath: string;

  constructor(deps: MexEngineDeps) {
    this.projectId = deps.projectId;
    this.vault = new VaultManager(deps.cwd, deps.projectId);
    this.embedder = deps.embedder;
    this.vectorStore = deps.vectorStore;
    this.cachePath = path.join(this.vault.vaultDir, ".mex-cache.json");
    this.deepChunksPath = path.join(this.vault.vaultDir, ".deep-chunks.json");
  }

  get decisionManager(): DecisionManager {
    return this.vault.decisionManager;
  }

  get invariantsManager(): InvariantsManager {
    return this.vault.invariantsManager;
  }
  get eventLogManager(): EventLogManager {
    return this.vault.eventLogManager;
  }


  private loadHashCache(): Record<string, string> {
    if (!fs.existsSync(this.cachePath)) return {};
    try {
      return JSON.parse(fs.readFileSync(this.cachePath, "utf8"));
    } catch {
      return {};
    }
  }

  private loadDeepChunks(): Record<string, KnowledgeChunk> {
    if (!fs.existsSync(this.deepChunksPath)) return {};
    try {
      return JSON.parse(fs.readFileSync(this.deepChunksPath, "utf8"));
    } catch {
      return {};
    }
  }

  private saveDeepChunks(chunks: Record<string, KnowledgeChunk>): void {
    fs.mkdirSync(this.vault.vaultDir, { recursive: true });
    fs.writeFileSync(
      this.deepChunksPath,
      JSON.stringify(chunks, null, 2),
      "utf8"
    );
  }

  private saveHashCache(cache: Record<string, string>): void {
    fs.mkdirSync(this.vault.vaultDir, { recursive: true });
    fs.writeFileSync(this.cachePath, JSON.stringify(cache, null, 2), "utf8");
  }

  private async indexChunksWithCache(chunks: KnowledgeChunk[]): Promise<{
    indexed: number;
    skippedUnchanged: number;
  }> {
    await this.vectorStore.ensureCollection(
      this.embedder.dimensions,
      this.embedder.model
    );

    const cache = this.loadHashCache();
    const changed = chunks.filter((c) => cache[c.id] !== c.contentHash);
    const skippedUnchanged = chunks.length - changed.length;

    if (changed.length === 0) {
      return { indexed: 0, skippedUnchanged };
    }
    const vectors = await this.embedder.embedBatch(
      changed.map((c) => c.embedText || c.contextualText),
      "document"
    );
    await this.vectorStore.upsertChunks(changed, vectors);

    for (const c of changed) {
      cache[c.id] = c.contentHash;
    }
    this.saveHashCache(cache);

    return { indexed: changed.length, skippedUnchanged };
  }

  async init(
    projectGoal?: string,
    harnesses?: HarnessTarget[],
    opts?: {
      standalone?: boolean;
      collection?: string;
      provider?: string;
      model?: string;
      dimensions?: number;
      apiKey?: string;
    }
  ): Promise<{
    vaultPath: string;
    indexPath: string;
    harnessesInstalled?: HarnessTarget[];
    filesWritten?: string[];
  }> {
    const vaultRes = await this.vault.initVault(projectGoal);

    // Save project configuration to .vault/mex.json
    const mexJsonPath = path.join(this.vault.vaultDir, "mex.json");
    let existingConfig: Record<string, unknown> = {};
    if (fs.existsSync(mexJsonPath)) {
      try {
        existingConfig = JSON.parse(fs.readFileSync(mexJsonPath, "utf8"));
      } catch {}
    }
    const sanitizedId =
      this.projectId
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_")
        .replace(/^_+|_+$/g, "") || "knowledge";
    const collectionName =
      (opts?.collection
        ? opts.collection
            .toLowerCase()
            .replace(/[^a-z0-9_]+/g, "_")
            .replace(/^_+|_+$/g, "")
        : undefined) ||
      (typeof existingConfig.qdrantCollection === "string" &&
      existingConfig.qdrantCollection
        ? existingConfig.qdrantCollection
        : `mex_${sanitizedId}`);

    const projectConfig = {
      ...existingConfig,
      projectId: this.projectId,
      qdrantCollection: collectionName,
      ...(opts?.provider ? { embeddingProvider: opts.provider } : {}),
      ...(opts?.model ? { embeddingModel: opts.model } : {}),
      ...(opts?.dimensions ? { embeddingDimensions: opts.dimensions } : {}),
      ...(opts?.apiKey ? { embeddingApiKey: opts.apiKey } : {}),
    };
    fs.writeFileSync(
      mexJsonPath,
      `${JSON.stringify(projectConfig, null, 2)}\n`,
      "utf8"
    );

    if (!harnesses || harnesses.length === 0) {
      return vaultRes;
    }
    const harnessRes = installProjectHarnesses({
      cwd: this.vault.cwd,
      projectId: this.projectId,
      harnesses,
      standalone: opts?.standalone,
    });
    return {
      ...vaultRes,
      harnessesInstalled: harnessRes.harnessesInstalled,
      filesWritten: harnessRes.filesWritten,
    };
  }

  async bootstrap(): Promise<BootstrapResult> {
    return this.vault.bootstrap();
  }

  async bootstrapLayer0(options?: Layer0Options): Promise<Layer0Result> {
    return this.vault.bootstrapLayer0(options);
  }

  async getState(): Promise<ProjectState> {
    return this.vault.getState();
  }

  async saveState(state: ProjectState): Promise<void> {
    return this.vault.saveState(state);
  }
  async findSemanticRelatedSessions(
    text: string,
    minSimilarity: number = 0.25,
    limit: number = 3
  ): Promise<string[]> {
    try {
      await this.vectorStore.ensureCollection(
        this.embedder.dimensions,
        this.embedder.model
      );
      const [queryVector] = await this.embedder.embedBatch([text], "query");
      const hits = await this.vectorStore.search(
        this.projectId,
        queryVector,
        limit * 3
      );
      const related = new Set<string>();
      for (const hit of hits) {
        if (hit.score >= minSimilarity) {
          const stem = path.basename(hit.chunk.filePath, ".md");
          if (stem) {
            related.add(stem);
          }
        }
      }
      return Array.from(related).slice(0, limit);
    } catch {
      return [];
    }
  }

  async compact(
    input?: Partial<CompactInput>,
    now?: Date
  ): Promise<{
    node: SessionNode;
    indexedChunks: number;
    skippedUnchanged: number;
  }> {
    const baseInput: CompactInput =
      input && input.title && input.summary
        ? {
            decisions: [],
            open_tasks: [],
            tags: [],
            files_touched: [],
            ...input,
          }
        : {
            ...buildAutoCompactInput({ cwd: this.vault.cwd }),
            ...input,
          };
    // Consolidate mid-session write-ahead events if present
    const requestedSessionId = input?.sessionId || input?.session_id;
    let targetSessionId = requestedSessionId;
    if (requestedSessionId) {
      const events = await this.vault.eventLogManager.getEvents(requestedSessionId);
      if (events.length === 0) {
        targetSessionId = undefined;
      }
    } else {
      const existing = await this.vault.listSessionNodes();
      const seqNum = String(existing.length + 1).padStart(2, "0");
      const datePrefix = (now || new Date()).toISOString().slice(0, 10);
      const computedLong = `${datePrefix}-s${seqNum}`;
      const computedShort = `s${seqNum}`;

      const longEvents = await this.vault.eventLogManager.getEvents(computedLong);
      if (longEvents.length > 0) {
        targetSessionId = computedLong;
      } else {
        const shortEvents = await this.vault.eventLogManager.getEvents(computedShort);
        if (shortEvents.length > 0) {
          targetSessionId = computedShort;
        } else {
          targetSessionId = undefined;
        }
      }
    }
    if (targetSessionId) {
      const consolidated = await this.vault.eventLogManager.consolidateEvents(targetSessionId);
      if (consolidated.newDecisions.length > 0) {
        const existingDecisions = baseInput.decisions || [];
        for (const dec of consolidated.newDecisions) {
          const decSummary = `${dec.decisionId}: ${dec.title} — ${dec.decision}`;
          if (!existingDecisions.some((d) => d.includes(dec.decisionId))) {
            existingDecisions.push(decSummary);
          }
        }
        baseInput.decisions = existingDecisions;
      }
    }


    // Discover semantic related sessions from prior vector knowledge
    const queryText = `${baseInput.title} ${baseInput.summary} ${(baseInput.decisions || []).join(" ")}`;
    const semanticRelated = await this.findSemanticRelatedSessions(
      queryText,
      0.25,
      3
    );

    // Merge with user-supplied related_nodes (if any), deduplicating
    const mergedRelated = Array.from(
      new Set([...(baseInput.related_nodes || []), ...semanticRelated])
    );
    const enrichedInput: CompactInput = {
      ...baseInput,
      related_nodes: mergedRelated,
    };

    const node = await this.vault.writeCompactedSession(enrichedInput, now);
    const chunks = chunkSessionMarkdown(
      node.meta,
      node.body,
      node.filePath,
      { model: this.embedder.model, embedTextVersion: 1 }
    );

    const headerPrefix = `[Project: ${node.meta.project} | Session: ${node.meta.session_id} (${node.meta.title}) | Date: ${node.meta.date} | Tags: ${node.meta.tags.join(", ")}]`;

    const deepStore = this.loadDeepChunks();
    let deepChanged = false;

    if (
      enrichedInput.user_prompt &&
      enrichedInput.user_prompt.trim().length > 0
    ) {
      const promptContent = enrichedInput.user_prompt.trim().slice(0, 4000);
      const contextualText = `${headerPrefix}\nSection: User Prompt & Context\n\n${promptContent}`;
      const promptChunk: KnowledgeChunk = {
        id: deterministicUuid(
          `${node.meta.project}:${node.meta.session_id}:prompt`
        ),
        projectId: node.meta.project,
        sessionId: node.meta.session_id,
        filePath: node.filePath,
        title: node.meta.title,
        heading: "User Prompt & Context",
        date: node.meta.date,
        tags: [...node.meta.tags, "prompt"],
        wikilinks: ["[[00-INDEX]]"],
        content: promptContent,
        contextualText,
        embedText: contextualText,
        contentHash: computeContentHash(
          this.embedder.model || "default",
          1,
          contextualText
        ),
        embeddingModel: this.embedder.model,
        embedTextVersion: 1,
        pointType: "prompt_chunk",
        status: "none",
        paths: [],
        supersedes: [],
        origin: "agent",
        confidence: 1.0,
      };
      chunks.push(promptChunk);
      deepStore[promptChunk.id] = promptChunk;
      deepChanged = true;
    }

    if (
      enrichedInput.plan_detail &&
      enrichedInput.plan_detail.trim().length > 0
    ) {
      const planContent = enrichedInput.plan_detail.trim().slice(0, 4000);
      const contextualText = `${headerPrefix}\nSection: Implementation Plan & Architecture Approach\n\n${planContent}`;
      const planChunk: KnowledgeChunk = {
        id: deterministicUuid(
          `${node.meta.project}:${node.meta.session_id}:plan`
        ),
        projectId: node.meta.project,
        sessionId: node.meta.session_id,
        filePath: node.filePath,
        title: node.meta.title,
        heading: "Implementation Plan & Architecture Approach",
        date: node.meta.date,
        tags: [...node.meta.tags, "plan"],
        wikilinks: ["[[00-INDEX]]", "[[decisions]]"],
        content: planContent,
        contextualText,
        embedText: contextualText,
        contentHash: computeContentHash(
          this.embedder.model || "default",
          1,
          contextualText
        ),
        embeddingModel: this.embedder.model,
        embedTextVersion: 1,
        pointType: "plan_chunk",
        status: "none",
        paths: [],
        supersedes: [],
        origin: "agent",
        confidence: 1.0,
      };
      chunks.push(planChunk);
      deepStore[planChunk.id] = planChunk;
      deepChanged = true;
    }

    if (deepChanged) {
      this.saveDeepChunks(deepStore);
    }
    const decisions = await this.decisionManager.listDecisions();
    const embedModel =
      "model" in this.embedder && typeof this.embedder.model === "string"
        ? this.embedder.model
        : "nomic-embed-text";
    for (const decision of decisions) {
      chunks.push(
        chunkDecisionRecord(decision, {
          model: embedModel,
          dimensions: this.embedder.dimensions,
          projectId: this.projectId,
        })
      );
    }
    let indexed = 0;
    let skippedUnchanged = 0;
    try {
      const res = await this.indexChunksWithCache(chunks);
      indexed = res.indexed;
      skippedUnchanged = res.skippedUnchanged;
    } catch (err) {
      console.warn(
        `[mex] Vector indexing skipped (${err instanceof Error ? err.message : String(err)}). Vault Markdown saved. Run 'mex reindex' when embedding provider is reachable.`
      );
    }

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
    await this.vectorStore.ensureCollection(
      this.embedder.dimensions,
      this.embedder.model
    );
    const nodes = await this.vault.listSessionNodes();
    const allChunks: KnowledgeChunk[] = [];
    for (const node of nodes) {
      allChunks.push(
        ...chunkSessionMarkdown(node.meta, node.body, node.filePath, {
          model: this.embedder.model,
          embedTextVersion: 1,
        })
      );
    }

    const deepChunks = Object.values(this.loadDeepChunks());
    allChunks.push(...deepChunks);
    const decisions = await this.decisionManager.listDecisions();
    const embedModel =
      "model" in this.embedder && typeof this.embedder.model === "string"
        ? this.embedder.model
        : "nomic-embed-text";
    for (const decision of decisions) {
      allChunks.push(
        chunkDecisionRecord(decision, {
          model: embedModel,
          dimensions: this.embedder.dimensions,
          projectId: this.projectId,
        })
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
    await this.vectorStore.ensureCollection(
      this.embedder.dimensions,
      this.embedder.model
    );
    const [queryVector] = await this.embedder.embedBatch([query.query], "query");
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
