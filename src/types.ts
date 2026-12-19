export type EmbeddingProvider = "ollama" | "openai" | "gemini";
export type EmbeddingMode = "local" | "online";
export type SessionStatus = "completed" | "in-progress" | "blocked";
export type HarnessTarget = "omp" | "pi" | "claude" | "antigravity";

export type MexEventType =
  | "decision_proposed"
  | "decision_recorded"
  | "decision_superseded"
  | "task_updated"
  | "gotcha_added"
  | "next_action_set"
  | "evidence_attached"
  | "invariant_proposed";

export interface MexEvent {
  eventId: string;
  ts: string;
  sessionId: string;
  agent: string;
  type: MexEventType;
  data: Record<string, unknown>;
}

export interface MexConfig {
  projectId: string;
  cwd: string;
  embeddingProvider: EmbeddingProvider;
  embeddingMode: EmbeddingMode;
  embeddingApiKey: string;
  embeddingModel: string;
  embeddingDimensions: number;
  ollamaBaseUrl: string;
  qdrantUrl: string;
  qdrantCollection: string;
  qdrantApiKey?: string;
  vectorBackend?: "sqlite" | "qdrant";
}

export interface MexConfigFile {
  projectId?: string;
  embeddingProvider?: EmbeddingProvider;
  embeddingApiKey?: string;
  embeddingModel?: string;
  embeddingDimensions?: number;
  ollamaBaseUrl?: string;
  qdrantUrl?: string;
  qdrantCollection?: string;
  qdrantApiKey?: string;
  vectorBackend?: "sqlite" | "qdrant";
}

export interface SessionFrontmatter {
  project: string;
  session_id: string;
  title: string;
  date: string;
  prev_session: string;
  hub: string;
  tags: string[];
  files_touched: string[];
  status: SessionStatus;
}

export interface CompactInput {
  title: string;
  slug: string;
  summary: string;
  decisions: string[];
  open_tasks: string[];
  tags: string[];
  files_touched: string[];
  related_nodes?: string[];
  status?: SessionStatus;
  user_prompt?: string;
  plan_detail?: string;
  sessionId?: string;
  session_id?: string;
}

export interface SessionNode {
  meta: SessionFrontmatter;
  body: string;
  rawMarkdown: string;
  filePath: string;
  fileStem: string;
}

export type QdrantPointType =
  | "decision"
  | "session_summary"
  | "plan_chunk"
  | "prompt_chunk"
  | "gotcha"
  | "invariant";

export interface TypedPointPayload {
  schema_version: number;
  project_id: string;
  type: QdrantPointType;
  status: "active" | "superseded" | "rejected" | "none";
  source_path: string;
  heading?: string;
  decision_id?: string;
  session_id: string;
  date: string;
  tags: string[];
  paths: string[];
  supersedes: string[];
  origin: string;
  confidence: number;
  embedding_model: string;
  embedding_dimensions: number;
  embed_text_version: number;
  content_hash: string;
  title: string;
  content: string;
  rationale?: string;
  rejected_alternatives?: string[];
}

export interface KnowledgeChunk {
  id: string;
  projectId: string;
  sessionId: string;
  filePath: string;
  title: string;
  heading: string;
  date: string;
  tags: string[];
  wikilinks: string[];
  content: string;
  contextualText: string;
  contentHash: string;
  pointType?: QdrantPointType;
  status?: DecisionStatus | "none";
  decisionId?: string;
  embedText?: string;
  paths?: string[];
  packages?: string[];
  tokenCount?: number;
  supersedes?: string[];
  embeddingModel?: string;
  embedTextVersion?: number;
  origin?: string;
  confidence?: number;
  rationale?: string;
  rejectedAlternatives?: string[];
}

export interface BootstrapOptions {
  budgetTokens?: number;
  pointers?: string[];
}

export interface BootstrapResult {
  projectId: string;
  content: string;
  tokenCount: number;
  pointers: string[];
  indexMarkdown: string;
  decisionsMarkdown: string;
  latestSession: SessionNode | null;
  stateMarkdown?: string;
  invariantsMarkdown?: string;
  truncated?: boolean;
}

export interface Layer0Options {
  budgetTokens?: number;
}

export interface Layer0Result {
  content: string;
  tokenCount: number;
  truncated?: boolean;
}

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
  paths?: string[];
}

export interface InvariantVerificationResult {
  rule: InvariantRule;
  passed: boolean;
  output: string;
}
export interface StateMilestone {
  id: string;
  title: string;
  status: "todo" | "doing" | "done" | "blocked";
  evidence?: string;
}

export interface ProjectState {
  schema: number;
  projectId: string;
  updated: string;
  updatedBy: string;
  gitHead?: string;
  goal: string;
  nonGoals: string[];
  milestones: StateMilestone[];
  inFlight: string[];
  blockers: string[];
  nextAction: string;
  openQuestions: string[];
}

export type DecisionStatus = "proposed" | "active" | "superseded" | "rejected";

export interface DecisionRecord {
  schema: number;
  decisionId: string;
  title: string;
  status: DecisionStatus;
  supersedes: string[];
  supersededBy: string | null;
  builds_on?: string[];
  buildsOn?: string[];
  relates_to?: string[];
  relatesTo?: string[];
  date: string;
  sessionId: string;
  tags: string[];
  paths: string[];
  symbols: string[];
  packages: string[];
  commit?: string;
  verifiedBy?: string;
  confidence: number;
  origin: "agent" | "human" | "extracted";
  context: string;
  decision: string;
  rationale: string;
  rejectedAlternatives: string[];
  consequences: string;
}

export interface RecallQuery {
  query: string;
  tags?: string[];
  limit?: number;
  hybrid?: boolean;
  type?: QdrantPointType;
  status?: DecisionStatus | "all";
  path?: string;
  since?: string;
  budget?: number;
  includeSuperseded?: boolean;
}

export interface RecallHit {
  score: number;
  chunk: KnowledgeChunk;
  neighborSummaries: Record<string, string>;
  decisionId?: string;
  ruleId?: string;
}

export interface RecallResult {
  projectId: string;
  query: string;
  hits: RecallHit[];
  totalTokens?: number;
}

export interface PathRecallOptions {
  budgetTokens?: number;
  force?: boolean;
  includeAllStatuses?: boolean;
}

export type DecisionRecordInput = Partial<DecisionRecord> & {
  decisionId: string;
  title: string;
};


export interface EmbedderPort {
  readonly dimensions: number;
  readonly model?: string;
  embedBatch(
    texts: string[],
    purpose?: "document" | "query"
  ): Promise<number[][]>;
}

export interface VectorStorePort {
  ensureCollection(dimensions: number, model?: string): Promise<void>;
  upsertChunks(chunks: KnowledgeChunk[], vectors: number[][]): Promise<void>;
  search(
    projectId: string,
    queryVector: number[],
    limit: number,
    tags?: string[]
  ): Promise<Array<{ score: number; chunk: KnowledgeChunk }>>;
  scroll?(
    projectId: string,
    limit?: number,
    tags?: string[]
  ): Promise<KnowledgeChunk[]>;
}
