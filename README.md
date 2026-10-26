# MEX — Memory & Context Engine for AI Agents

Local GraphRAG memory engine combining **Obsidian Vaults (`.vault/*.md`)**, **Dual-Mode Embeddings (`local` Ollama or `online` OpenAI/Gemini)**, and **Local Qdrant** via CLI and MCP Server (`stdio`).

Prevents AI Coding Agent **context rot** (losing project goals during long runs) and **session amnesia** (forgetting prior architectural decisions across sessions).

---

## 1. Prerequisites & Setup

### 1.1. Start Local Qdrant
Run local Qdrant container on `:6333`:
```bash
docker compose up -d
```

### 1.2. Configure Embedding Provider (`.env`)
Copy `.env.example` to `.env` and select either **Local (Ollama)** or **Online (OpenAI / Gemini)** mode:

```bash
cp .env.example .env
```

#### Option A: Local Mode (Ollama — 100% Offline & Free)
```env
EMBEDDING_PROVIDER=ollama
OLLAMA_BASE_URL=http://localhost:11434
EMBEDDING_MODEL=nomic-embed-text
EMBEDDING_DIMENSIONS=768
QDRANT_URL=http://localhost:6333
QDRANT_COLLECTION=mex_knowledge
```
*(Ensure model is pulled: `ollama pull nomic-embed-text`)*

#### Option B: Online Mode (OpenAI — Low-Cost Cloud)
```env
EMBEDDING_PROVIDER=openai
EMBEDDING_API_KEY=sk-...
EMBEDDING_MODEL=text-embedding-3-small
EMBEDDING_DIMENSIONS=1536
QDRANT_URL=http://localhost:6333
QDRANT_COLLECTION=mex_knowledge
```

#### Option C: Online Mode (Google Gemini — Low-Cost Cloud)
```env
EMBEDDING_PROVIDER=gemini
EMBEDDING_API_KEY=AIza...
EMBEDDING_MODEL=text-embedding-004
EMBEDDING_DIMENSIONS=768
QDRANT_URL=http://localhost:6333
QDRANT_COLLECTION=mex_knowledge
```

---

## 2. CLI Usage

Run commands inside any target project directory (or set `MEX_PROJECT_ID`):

### Initialize `.vault/` in Project
```bash
bun run /path/to/mex/src/cli.ts init "Build high-throughput payment gateway"
```
Creates:
- `.vault/00-INDEX.md` (Project Hub, Core Goal, Active Open Tasks, Session History)
- `.vault/decisions.md` (Architectural Decision Records)
- `.vault/sessions/` (Compacted session nodes)

### Tier-1 Bootstrap (Start of Session)
Loads `00-INDEX.md` + `decisions.md` + latest compacted session node (< 5ms, zero network calls):
```bash
bun run /path/to/mex/src/cli.ts bootstrap
```

### Compact Session (End of Session)
Writes new `.vault/sessions/YYYY-MM-DD-sXX-<slug>.md` node, chains `prev_session` wikilink, updates `00-INDEX.md`, chunks by `##` headings with contextual prefix, and upserts vectors into Qdrant:
```bash
bun run /path/to/mex/src/cli.ts compact '{
  "title": "JWT Auth & Rate Limiting",
  "slug": "jwt-rate-limit",
  "summary": "Implemented token bucket rate limiter and HS256 JWT middleware.",
  "decisions": ["Limit 100 req/min per IP", "Store refresh tokens in Redis"],
  "open_tasks": ["Add Redis failover test"],
  "tags": ["auth", "security", "redis"],
  "files_touched": ["src/middleware/auth.ts", "src/middleware/ratelimit.ts"],
  "related_nodes": ["decisions"]
}'
```

### Tier-2 Semantic + Graph Recall (On-Demand Memory Search)
Embeds query, searches Qdrant filtered by `project_id`, and attaches 1-hop `[[wikilinks]]` summaries from `.vault/`:
```bash
bun run /path/to/mex/src/cli.ts recall "API throttling token bucket" 5
```

### Reindex Vault (After Manual Edits in Obsidian)
Scans `.vault/sessions/*.md` and embeds only modified chunks (checked via SHA-256 hash cache in `.vault/.mex-cache.json`):
```bash
bun run /path/to/mex/src/cli.ts reindex
```

---

## 3. MCP Server Integration (Claude Code / Cursor / OMP)

Add `mex` to your agent MCP configuration (`mcp.json` / `.mcp.json` / Claude Code settings):

```json
{
  "mcpServers": {
    "mex": {
      "command": "bun",
      "args": ["run", "/Users/irfhakeem/Documents/project/mex/src/mcp.ts"],
      "env": {
        "EMBEDDING_PROVIDER": "ollama",
        "OLLAMA_BASE_URL": "http://localhost:11434",
        "QDRANT_URL": "http://localhost:6333",
        "QDRANT_COLLECTION": "mex_knowledge"
      }
    }
  }
}
```

### Exposed MCP Tools
| Tool Name | Purpose |
| --- | --- |
| `mex_init` | Initialize `.vault/` directory (`00-INDEX.md`, `decisions.md`, `sessions/`) in current project. |
| `mex_bootstrap` | **Tier-1 Session Start**: Load project goal, active tasks, and latest session node. |
| `mex_compact` | **End-of-Session Compaction**: Write new session `.md` node, link graph edges, and sync vectors to Qdrant. |
| `mex_recall` | **Tier-2 Deep Memory**: Semantic vector search in Qdrant + 1-hop Obsidian wikilink expansion. |
| `mex_reindex` | Sync manual Obsidian `.md` edits to Qdrant with SHA-256 deduplication. |

---

## 4. Connecting Obsidian Graph View

1. Open **Obsidian** -> **Open folder as vault**.
2. Select your project's `.vault/` directory (or whole project directory).
3. Press `Cmd/Ctrl + G` to open **Graph View**:
   - `00-INDEX` sits at the center hub.
   - `decisions` links architectural decisions across sessions.
   - `YYYY-MM-DD-s01-*` -> `YYYY-MM-DD-s02-*` forms a chronological session chain.

---

## 5. Recommended `AGENTS.md` / `CLAUDE.md` Snippet for Target Projects

Drop this snippet into any project's `AGENTS.md` or `CLAUDE.md`:

```markdown
## Memory & Context Protocol (MEX)
1. **Session Start**: Call `mex_bootstrap` (or read `.vault/00-INDEX.md` + latest session in `.vault/sessions/`) before starting any task.
2. **Deep Context Lookup**: When touching unfamiliar modules or checking past rationale, call `mex_recall` with a semantic query.
3. **Session End / Compaction**: When finishing a milestone or asked to compact, call `mex_compact` with project-only summary, decisions, open tasks, tags, and touched files.
```

---

## 6. Running Tests

```bash
bun test
```
