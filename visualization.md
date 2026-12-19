# MEX Architecture & Data Flow Visualization

```mermaid
flowchart TB
    subgraph Harnesses["AI Coding Agent Harnesses"]
        OMP["Oh My Pi (omp)"]
        PI["Pi Agent"]
        CLAUDE["Claude Code"]
        AGENTS["Antigravity / Cursor / Codex"]
    end

    subgraph Hooks["Automated Lifecycle Hooks & MCP Interface"]
        H_START["Session Start Hook<br/>(Inject Layer 0)"]
        H_EDIT["Pre-Edit / Prompt Hook<br/>(Path-Scoped Recall)"]
        H_WAL["MCP Write Tools<br/>(record_decision, update_task, etc.)"]
        H_COMPACT["Pre-Compaction Hook<br/>(mx compact --from-events)"]
    end

    subgraph Layer1["Layer 1: Obsidian Vault (Source of Truth)"]
        STATE["STATE.md<br/>(<= 60 lines, Milestones with Evidence,<br/>executable Next Action)"]
        INV["INVARIANTS.md<br/>(Rules with check: verification commands)"]
        WAL["events/*.jsonl<br/>(Append-Only Write-Ahead Log)"]
        DEC["decisions/D-xxx-<slug>.md<br/>(ADR Lifecycle: active | superseded | rejected)"]
        SESS["sessions/*.md & milestones/"]
        INDEX["00-INDEX.md<br/>(<= 50 lines hub)"]
    end

    subgraph Layer2["Layer 2: Local Vector Store (Rebuildable Index)"]
        REDACT["Secret Redactor<br/>(Masks API keys, tokens, .env)"]
        CHUNK["Granular Chunker & Hasher<br/>(1 ADR = 1 Point, Overlapping Chunks,<br/>Model-Aware SHA-256 Hash)"]
        EMBED["Dual-Mode Embedder<br/>(Ollama nomic-embed-text / OpenAI / Gemini<br/>with search_document: & search_query: prefixes)"]
        V_STORE["Vector Store Port<br/>(Embedded bun:sqlite vector.db default<br/>or Qdrant container)"]
        HYBRID["Hybrid Search & RRF Engine<br/>(Dense Cosine + Sparse BM25 + ID Boosting)"]
        FENCE["Fenced Reference Envelope<br/>(<mex_reference_context> untrusted isolation)"]
    end

    %% Lifecycle Flows
    Harnesses -->|Start session| H_START
    H_START -->|Read Layer 0 <= 1500 tokens| STATE & INV
    H_START -.->|Inject into System Prompt| Harnesses

    Harnesses -->|Tool call / file edit| H_EDIT
    H_EDIT -->|Query paths in active decisions| DEC
    H_EDIT -->|Budgeted Path Recall| FENCE
    FENCE -.->|Inject active constraints| Harnesses

    Harnesses -->|Mid-session events| H_WAL
    H_WAL -->|Append structured JSONL| WAL

    Harnesses -->|Harness context compaction| H_COMPACT
    H_COMPACT -->|Consolidate WAL| WAL
    WAL -->|Rewrite state & decisions| STATE & DEC & SESS
    SESS -->|Prune history| INDEX

    %% Indexing & Retrieval Flow
    DEC & SESS & INV --> REDACT
    REDACT --> CHUNK
    CHUNK --> EMBED
    EMBED -->|Upsert typed vectors| V_STORE

    Harnesses -->|mx recall <query>| HYBRID
    HYBRID -->|Dense vector search| V_STORE
    HYBRID -->|Sparse BM25 & ID match| V_STORE
    V_STORE -->|Exclude superseded by default| HYBRID
    HYBRID --> FENCE
    FENCE -->|Safe reference citations| Harnesses
```

---

## Architecture Flow Breakdown

### 1. Layer 0: Always-Loaded Session Context
- **Rolling `STATE.md`**: Strictly capped at 60 lines. Rewritten on compaction (never appended). Contains confirmed project goals, milestones with verifiable evidence, in-flight work, blockers, and an exact executable next action.
- **`INVARIANTS.md`**: Project-wide conventions, constraints, and past agent mistakes with optional executable verification commands (`checkCmd`).
- **Session-Start Injection**: The harness hook executes `mx bootstrap --layer0 --budget 1500` to inject Layer 0 wrapped inside `<mex_layer_0>` tags into the system prompt. If the content exceeds 1,500 tokens, non-essential sections are progressively truncated.

### 2. Layer 1: Vault Source of Truth (Direct File I/O)
- **Granular Decision Records (`.vault/decisions/D-xxx-<slug>.md`)**: One file per decision with lifecycle tracking (`proposed | active | superseded | rejected`). Superseding a decision updates both records atomically.
- **Write-Ahead Event Log (`.vault/events/*.jsonl`)**: Append-only JSONL log with file locking. Agents record mid-session events (`decision_recorded`, `task_updated`, `attach_evidence`, etc.) via MCP tools in real time.
- **Compaction (`mx compact --from-events`)**: Consolidates the event log into updated decision files, state, and session nodes instead of lossy post-hoc reconstruction from git logs.
- **Hierarchical Rollup (`mx rollup`)**: Merges older session nodes into milestone rollups (`.vault/milestones/`), archiving old sessions and keeping `00-INDEX.md` under 50 lines.

### 3. Layer 2: Rebuildable Vector Store & Hybrid Search
- **Secret Redactor**: Automatically masks API keys (OpenAI, Anthropic, Gemini), private keys, Bearer headers, and `.env` credentials before text is embedded or stored.
- **Granular Chunker**: Emits one typed vector point per decision, embedding only title, context, decision, and rationale (no repeated header bloat). Chunks oversized sections with a 100-token sliding window overlap.
- **Embedding Hygiene**: Enforces task prefixes (`search_document:` / `search_query:`) on Nomic models. Content hash covers model name, text version, and status to force re-indexing on model or lifecycle changes.
- **Zero-Docker Default**: Persists points to local SQLite (`.vault/vector.db`) via `bun:sqlite` with cosine similarity search, with opt-in support for Qdrant containers.
- **Hybrid Search & RRF**: Combines dense vector similarity with sparse BM25 keyword matching via Reciprocal Rank Fusion ($k=60$) and boosts exact identifier matches (`D-xxx`, file paths).
- **Default Superseded Exclusion**: Non-active decisions are filtered out by default (0% leak rate).
- **Fenced Reference Envelopes**: Recalled context is wrapped in `<mex_reference_context>` XML blocks, neutralizing role markers and prompt injection attempts.
