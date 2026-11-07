import * as fs from "node:fs";
import * as path from "node:path";
import { installProjectHarnesses } from "../harness/installer";
import { buildAutoCompactInput } from "../vault/extractor";
import type {
  BootstrapOptions,
  BootstrapResult,
  CompactInput,
  DecisionRecord,
  DecisionRecordInput,
  EmbedderPort,
  HarnessTarget,
  KnowledgeChunk,
  Layer0Options,
  Layer0Result,
  PathRecallOptions,
  ProjectState,
  QdrantPointType,
  RecallHit,
  RecallQuery,
  RecallResult,
  SessionNode,
  VectorStorePort,
} from "../types";
import {
  chunkDecisionRecord,
  chunkOversizedText,
  chunkSessionMarkdown,
  deterministicUuid,
  sha256Hex,
} from "../vault/chunker";
import { computeContentHash } from "../vector/embedder";
import { VaultManager } from "../vault/manager";
import { filterExpansionLinks } from "../vault/frontmatter";
import { DecisionManager } from "../vault/decisions";
import { InvariantsManager } from "../vault/invariants";
import { EventLogManager } from "../vault/events";
import { estimateTokens } from "../vault/layer0";
import {
  boostExactIdentifiers,
  computeBm25Score,
  reciprocalRankFusion,
  tokenizeForBm25,
} from "../vector/hybrid";

export function normalizePath(p: string): string {
  return p
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
}

export function pathsMatch(pathA: string, pathB: string): boolean {
  const a = normalizePath(pathA);
  const b = normalizePath(pathB);
  if (!a || !b) return false;
  if (a === b) return true;
  if (b.startsWith(a + "/")) return true;
  if (a.startsWith(b + "/")) return true;
  if (b.endsWith("/" + a)) return true;
  if (a.endsWith("/" + b)) return true;
  return false;
}

export function normalizeRecallPointType(
  t?: string
): QdrantPointType | undefined {
  if (!t) return undefined;
  if (t === "summary" || t === "session_summary") return "session_summary";
  if (t === "plan" || t === "plan_chunk") return "plan_chunk";
  if (t === "prompt" || t === "prompt_chunk") return "prompt_chunk";
  if (t === "decision") return "decision";
  if (t === "gotcha") return "gotcha";
  if (t === "invariant") return "invariant";
  return t as QdrantPointType;
}

export function matchesRecallFilters(
  hit: RecallHit,
  query: RecallQuery
): boolean {
  const chunk = hit.chunk;

  // 1. Status / Superseded filtering
  if (query.status && query.status !== "all") {
    if (chunk.status !== query.status) return false;
  } else if (!query.includeSuperseded && query.status !== "all") {
    if (chunk.status === "superseded" || chunk.status === "rejected") {
      return false;
    }
  }

  // 2. Type filtering
  const expectedType = normalizeRecallPointType(query.type);
  if (expectedType) {
    if (chunk.pointType !== expectedType) return false;
  }

  // 3. Path filtering
  if (query.path) {
    const targetPath = query.path;
    const matchFile = chunk.filePath
      ? pathsMatch(chunk.filePath, targetPath)
      : false;
    const matchPaths = (chunk.paths || []).some((p) =>
      pathsMatch(p, targetPath)
    );
    if (!matchFile && !matchPaths) return false;
  }

  // 4. Since filtering
  if (query.since) {
    if (!chunk.date) return false;
    const chunkTime = new Date(chunk.date).getTime();
    const sinceTime = new Date(query.since).getTime();
    if (!Number.isNaN(chunkTime) && !Number.isNaN(sinceTime)) {
      if (chunkTime < sinceTime) return false;
    } else {
      if (chunk.date < query.since) return false;
    }
  }

  return true;
}

export function applyRecallBudgetAndLimit(
  hits: RecallHit[],
  limit: number,
  budget?: number
): { hits: RecallHit[]; totalTokens: number } {
  const selected: RecallHit[] = [];
  let totalTokens = 0;

  for (const hit of hits) {
    if (selected.length >= limit) break;

    const hitText = hit.chunk.contextualText || hit.chunk.content;
    const itemTokens = estimateTokens(hitText);

    if (budget !== undefined && budget > 0) {
      if (selected.length > 0 && totalTokens + itemTokens > budget) {
        break;
      }
      if (selected.length === 0 && itemTokens > budget) {
        const maxChars = Math.max(0, budget * 4 - 1);
        hit.chunk.content = hit.chunk.content.slice(0, maxChars) + "…";
        hit.chunk.contextualText =
          (hit.chunk.contextualText || "").slice(0, maxChars) + "…";
        totalTokens = estimateTokens(
          hit.chunk.contextualText || hit.chunk.content
        );
        selected.push(hit);
        break;
      }
    }

    selected.push(hit);
    totalTokens += itemTokens;
  }

  return { hits: selected, totalTokens };
}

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
  private readonly sessionInjectedIds = new Set<string>();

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

  async bootstrap(options?: BootstrapOptions): Promise<BootstrapResult> {
    return this.vault.bootstrap(options);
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
      const promptText = enrichedInput.user_prompt.trim();
      const promptSubChunks = chunkOversizedText(promptText, {
        maxTokens: 1000,
        overlapTokens: 100,
      });
      for (const sub of promptSubChunks) {
        const contextualText = `${headerPrefix}\nSection: User Prompt & Context\n\n${sub.text}`;
        const promptChunkId =
          promptSubChunks.length === 1
            ? deterministicUuid(
                `${node.meta.project}:${node.meta.session_id}:prompt`
              )
            : deterministicUuid(
                `${node.meta.project}:${node.meta.session_id}:prompt:${sub.subIndex}`
              );
        const promptChunk: KnowledgeChunk = {
          id: promptChunkId,
          projectId: node.meta.project,
          sessionId: node.meta.session_id,
          filePath: node.filePath,
          title: node.meta.title,
          heading: "User Prompt & Context",
          date: node.meta.date,
          tags: [...node.meta.tags, "prompt"],
          wikilinks: ["[[00-INDEX]]"],
          content: sub.text,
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
          packages: [],
          tokenCount: sub.tokenCount,
          supersedes: [],
          origin: "agent",
          confidence: 1.0,
        };
        chunks.push(promptChunk);
        deepStore[promptChunk.id] = promptChunk;
        deepChanged = true;
      }
    }

    if (
      enrichedInput.plan_detail &&
      enrichedInput.plan_detail.trim().length > 0
    ) {
      const planText = enrichedInput.plan_detail.trim();
      const planSubChunks = chunkOversizedText(planText, {
        maxTokens: 1000,
        overlapTokens: 100,
      });
      for (const sub of planSubChunks) {
        const contextualText = `${headerPrefix}\nSection: Implementation Plan & Architecture Approach\n\n${sub.text}`;
        const planChunkId =
          planSubChunks.length === 1
            ? deterministicUuid(
                `${node.meta.project}:${node.meta.session_id}:plan`
              )
            : deterministicUuid(
                `${node.meta.project}:${node.meta.session_id}:plan:${sub.subIndex}`
              );
        const planChunk: KnowledgeChunk = {
          id: planChunkId,
          projectId: node.meta.project,
          sessionId: node.meta.session_id,
          filePath: node.filePath,
          title: node.meta.title,
          heading: "Implementation Plan & Architecture Approach",
          date: node.meta.date,
          tags: [...node.meta.tags, "plan"],
          wikilinks: ["[[00-INDEX]]", "[[decisions]]"],
          content: sub.text,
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
          packages: [],
          tokenCount: sub.tokenCount,
          supersedes: [],
          origin: "agent",
          confidence: 1.0,
        };
        chunks.push(planChunk);
        deepStore[planChunk.id] = planChunk;
        deepChanged = true;
      }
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
    const isHybrid = query.hybrid !== false;

    await this.vectorStore.ensureCollection(
      this.embedder.dimensions,
      this.embedder.model
    );
    const [queryVector] = await this.embedder.embedBatch([query.query], "query");

    if (!isHybrid) {
      const candidateLimit = Math.max(limit * 4, 30);
      const rawHits = await this.vectorStore.search(
        this.projectId,
        queryVector,
        candidateLimit,
        query.tags
      );

      const candidateHits: RecallHit[] = rawHits.map((raw) => ({
        score: raw.score,
        chunk: raw.chunk,
        neighborSummaries: {},
        decisionId: raw.chunk.decisionId,
      }));

      const filtered = candidateHits.filter((h) =>
        matchesRecallFilters(h, query)
      );
      const { hits: finalHits, totalTokens } = applyRecallBudgetAndLimit(
        filtered,
        limit,
        query.budget
      );

      await this.populateNeighborSummaries(finalHits);

      return {
        projectId: this.projectId,
        query: query.query,
        hits: finalHits,
        totalTokens,
      };
    }

    // Hybrid Search:
    // 1. Dense retrieval (oversample candidate pool)
    const candidateLimit = Math.max(limit * 4, 30);
    const rawDenseHits = await this.vectorStore.search(
      this.projectId,
      queryVector,
      candidateLimit,
      query.tags
    );

    const denseHits: RecallHit[] = rawDenseHits.map((raw) => ({
      score: raw.score,
      chunk: raw.chunk,
      neighborSummaries: {},
      decisionId: raw.chunk.decisionId,
    }));

    // 2. Sparse retrieval (BM25 keyword search across candidates)
    const candidateChunks = new Map<string, KnowledgeChunk>();
    for (const h of denseHits) {
      candidateChunks.set(h.chunk.id, h.chunk);
    }

    if (typeof this.vectorStore.scroll === "function") {
      try {
        const scrolled = await this.vectorStore.scroll(
          this.projectId,
          100,
          query.tags
        );
        for (const c of scrolled) {
          candidateChunks.set(c.id, c);
        }
      } catch {
        // Fallback to dense hits if scroll is unavailable/fails
      }
    }

    const queryTokens = tokenizeForBm25(query.query);
    const allChunks = Array.from(candidateChunks.values());
    const tokenizedDocs = allChunks.map((c) => {
      const fullText = [
        c.title,
        c.heading,
        c.decisionId,
        ...(c.tags || []),
        ...(c.paths || []),
        c.content,
      ]
        .filter(Boolean)
        .join(" ");
      return { chunk: c, tokens: tokenizeForBm25(fullText) };
    });

    const avgDocLength =
      tokenizedDocs.length > 0
        ? tokenizedDocs.reduce((acc, d) => acc + d.tokens.length, 0) /
          tokenizedDocs.length
        : 50;

    const scoredSparse: Array<{ chunk: KnowledgeChunk; score: number }> = [];
    for (const doc of tokenizedDocs) {
      const bm25Score = computeBm25Score(queryTokens, doc.tokens, avgDocLength);
      if (bm25Score > 0) {
        scoredSparse.push({ chunk: doc.chunk, score: bm25Score });
      }
    }

    scoredSparse.sort((a, b) => b.score - a.score);
    const sparseHits: RecallHit[] = scoredSparse
      .slice(0, candidateLimit)
      .map((s) => ({
        score: s.score,
        chunk: s.chunk,
        neighborSummaries: {},
        decisionId: s.chunk.decisionId,
      }));

    // 3. Reciprocal Rank Fusion
    const fused = reciprocalRankFusion(denseHits, sparseHits);

    // 4. Exact Identifier Match Boosting
    const boosted = boostExactIdentifiers(query.query, fused);

    // 5. Filter & Enforce budget / limit
    const filtered = boosted.filter((h) => matchesRecallFilters(h, query));
    const { hits: finalHits, totalTokens } = applyRecallBudgetAndLimit(
      filtered,
      limit,
      query.budget
    );

    await this.populateNeighborSummaries(finalHits);

    return {
      projectId: this.projectId,
      query: query.query,
      hits: finalHits,
      totalTokens,
    };
  }
  private async populateNeighborSummaries(hits: RecallHit[]): Promise<void> {
    for (const hit of hits) {
      let linksToExpand: string[] = [];
      const decId = hit.decisionId || hit.chunk.decisionId;
      if (decId) {
        linksToExpand = await this.vault.expandTypedLinks(decId);
      } else if (hit.chunk.wikilinks) {
        linksToExpand = filterExpansionLinks(hit.chunk.wikilinks);
      }

      for (const link of linksToExpand) {
        const summary = await this.vault.readNodeSummary(link);
        if (summary) {
          hit.neighborSummaries[link] = summary;
        }
      }
    }
  }

  async expandTypedLinks(sourceId: string): Promise<string[]> {
    return this.vault.expandTypedLinks(sourceId);
  }

  async readNodeSummary(wikilinkTarget: string): Promise<string | null> {
    return this.vault.readNodeSummary(wikilinkTarget);
  }


  async recordDecision(input: DecisionRecordInput): Promise<DecisionRecord> {
    const fullInput: Omit<DecisionRecord, "schema"> = {
      decisionId: input.decisionId,
      title: input.title,
      status: input.status ?? "active",
      supersedes: input.supersedes ? [...input.supersedes] : [],
      supersededBy: input.supersededBy ?? null,
      ...(input.builds_on || input.buildsOn
        ? {
            builds_on: input.builds_on || input.buildsOn,
            buildsOn: input.builds_on || input.buildsOn,
          }
        : {}),
      ...(input.relates_to || input.relatesTo
        ? {
            relates_to: input.relates_to || input.relatesTo,
            relatesTo: input.relates_to || input.relatesTo,
          }
        : {}),
      date: input.date || new Date().toISOString().slice(0, 10),
      sessionId: input.sessionId || "default",
      tags: input.tags ? [...input.tags] : [],
      paths: input.paths ? [...input.paths] : [],
      symbols: input.symbols ? [...input.symbols] : [],
      packages: input.packages ? [...input.packages] : [],
      confidence: input.confidence ?? 1.0,
      origin: input.origin || "agent",
      context: input.context || "",
      decision: input.decision || "",
      rationale: input.rationale || "",
      rejectedAlternatives: input.rejectedAlternatives
        ? [...input.rejectedAlternatives]
        : [],
      consequences: input.consequences || "",
      ...(input.commit ? { commit: input.commit } : {}),
      ...(input.verifiedBy ? { verifiedBy: input.verifiedBy } : {}),
    };

    const record = await this.vault.decisionManager.addDecision(fullInput);

    try {
      const embedModel =
        "model" in this.embedder && typeof this.embedder.model === "string"
          ? this.embedder.model
          : "nomic-embed-text";
      const chunk = chunkDecisionRecord(record, {
        model: embedModel,
        dimensions: this.embedder.dimensions,
        projectId: this.projectId,
      });
      await this.indexChunksWithCache([chunk]);
    } catch {
      // Best-effort index into vector store
    }

    return record;
  }

  clearSessionRecallCache(): void {
    this.sessionInjectedIds.clear();
  }

  markSessionInjected(ids: string[]): void {
    for (const id of ids) {
      this.sessionInjectedIds.add(id);
    }
  }

  async recallByPaths(
    paths: string[],
    opts?: PathRecallOptions
  ): Promise<RecallResult> {
    const budgetTokens = opts?.budgetTokens ?? 1000;
    const force = opts?.force ?? false;
    const includeAllStatuses = opts?.includeAllStatuses ?? false;

    const targetPaths = paths.map(normalizePath).filter(Boolean);
    if (targetPaths.length === 0) {
      return {
        projectId: this.projectId,
        query: paths.join(", "),
        hits: [],
        totalTokens: 0,
      };
    }

    const allDecisions = await this.vault.decisionManager.listDecisions();
    const matchingDecisions = allDecisions.filter((d) => {
      if (!includeAllStatuses && d.status !== "active") return false;
      const dPaths = d.paths || [];
      return dPaths.some((dp) => targetPaths.some((tp) => pathsMatch(dp, tp)));
    });

    const invariants = await this.vault.invariantsManager.loadInvariants();
    const matchingGotchas = invariants.filter((inv) => {
      if (inv.category !== "gotcha") return false;
      const invPaths = inv.paths || [];
      return invPaths.some((ip) => targetPaths.some((tp) => pathsMatch(ip, tp)));
    });

    const sessionNodes = await this.vault.listSessionNodes();
    const matchingSessionGotchas: KnowledgeChunk[] = [];
    for (const node of sessionNodes) {
      const chunks = chunkSessionMarkdown(node.meta, node.body, node.filePath);
      for (const c of chunks) {
        if (
          c.pointType === "gotcha" &&
          (c.paths || []).some((cp) => targetPaths.some((tp) => pathsMatch(cp, tp)))
        ) {
          matchingSessionGotchas.push(c);
        }
      }
    }

    interface Candidate {
      id: string;
      hit: RecallHit;
      content: string;
    }

    let candidates: Candidate[] = [];

    const embedModel =
      "model" in this.embedder && typeof this.embedder.model === "string"
        ? this.embedder.model
        : "nomic-embed-text";

    for (const dec of matchingDecisions) {
      const chunk = chunkDecisionRecord(dec, {
        model: embedModel,
        dimensions: this.embedder.dimensions,
        projectId: this.projectId,
      });
      candidates.push({
        id: dec.decisionId,
        hit: {
          score: 1.0,
          chunk,
          decisionId: dec.decisionId,
          neighborSummaries: {},
        },
        content: chunk.contextualText || chunk.content,
      });
    }

    for (const gotcha of matchingGotchas) {
      const chunk: KnowledgeChunk = {
        id: deterministicUuid(`${this.projectId}:gotcha:${gotcha.id}`),
        projectId: this.projectId,
        sessionId: gotcha.originSession || "global",
        filePath: ".vault/invariants.md",
        title: `Gotcha: ${gotcha.id}`,
        heading: "Gotchas",
        date: gotcha.addedDate,
        tags: ["gotcha"],
        wikilinks: ["[[invariants]]"],
        content: gotcha.rule,
        contextualText: `[Gotcha: ${gotcha.id}]\n${gotcha.rule}`,
        contentHash: sha256Hex(gotcha.rule),
        pointType: "gotcha",
        paths: gotcha.paths || [],
        origin: "invariant",
        confidence: 1.0,
      };
      candidates.push({
        id: gotcha.id,
        hit: {
          score: 1.0,
          chunk,
          ruleId: gotcha.id,
          neighborSummaries: {},
        },
        content: chunk.contextualText,
      });
    }

    for (const chunk of matchingSessionGotchas) {
      candidates.push({
        id: chunk.id,
        hit: {
          score: 1.0,
          chunk,
          neighborSummaries: {},
        },
        content: chunk.contextualText,
      });
    }

    if (!force) {
      candidates = candidates.filter((c) => !this.sessionInjectedIds.has(c.id));
    }

    const selectedHits: RecallHit[] = [];
    let totalTokens = 0;

    for (const c of candidates) {
      const itemTokens = estimateTokens(c.content);
      if (selectedHits.length > 0 && totalTokens + itemTokens > budgetTokens) {
        break;
      }
      if (selectedHits.length === 0 && itemTokens > budgetTokens) {
        const maxChars = Math.max(0, budgetTokens * 4 - 1);
        c.hit.chunk.content = c.hit.chunk.content.slice(0, maxChars) + "…";
        c.hit.chunk.contextualText = (c.hit.chunk.contextualText || "").slice(0, maxChars) + "…";
        totalTokens = estimateTokens(c.hit.chunk.contextualText || c.hit.chunk.content);
        selectedHits.push(c.hit);
        this.sessionInjectedIds.add(c.id);
        break;
      }
      selectedHits.push(c.hit);
      totalTokens += itemTokens;
      this.sessionInjectedIds.add(c.id);
    }

    return {
      projectId: this.projectId,
      query: paths.join(", "),
      hits: selectedHits,
      totalTokens,
    };
  }
}
