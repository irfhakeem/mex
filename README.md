# MEX — Memory & Context Engine for AI Agents

Local GraphRAG memory engine combining **Obsidian Vaults (`.vault/*.md`)**, **Dual-Mode Embeddings (`local` Ollama or `online` OpenAI/Gemini)**, **Local Qdrant**, and **One-Command Multi-Harness Setup (`omp`, `pi`, `claude`, `antigravity`)**.

Prevents AI Coding Agent **context rot** (losing project goals during long runs) and **session amnesia** (forgetting prior architectural decisions across sessions).

---

## 1. Quick Start (One-Command Setup)
### Step 1: One-Time Global Install (On Your Machine)
From the repository root, run:
```bash
./install.sh
# or: bun run src/cli.ts install
```
This one-time setup automatically installs all skills, harness adapters, and tools:
1. Installs the **`mx`** CLI binary at `~/.local/bin/mx` (named `mx` to avoid collisions with TeX Live's `/Library/TeX/texbin/mex`).
2. Installs the global `/mx` skill at `~/.agents/skills/mex/SKILL.md` (with auto-compaction guidelines).
3. Installs global OMP and Pi harness extensions at `~/.omp/extensions/mex` and `~/.pi/extensions/mex`.
4. Registers the `mex` MCP server inside `~/.omp/agent/mcp.json`.
5. Scaffolds global user configuration template at `~/.config/mex/config.json`.

### Step 2: Per-Project Initialization (Zero Clutter)
Inside any target project repository, run:
```bash
mx init
```
In an interactive terminal, `mx init` launches a Next.js-style wizard that prompts for project goal, dedicated Qdrant collection name (defaulting to `mex_<project_id>`), embedding provider, and model with live global config hints.

To initialize silently with defaults (e.g. in CI or automated scripts), pass `-y`:
```bash
mx init -y
# or specify a dedicated Qdrant collection directly:
mx init --collection custom_gateway
```
When `-y` is passed without arguments, MEX automatically uses your current directory name (with all spaces replaced by underscores `_`) as the project goal.

`mx init` produces **zero repository clutter**:
- Creates `.vault/` (`00-INDEX.md`, `decisions.md`, `sessions/`) — your project memory graph.
- Injects the protocol rules block (`<!-- MEX:START -->`) into `AGENTS.md` and `CLAUDE.md`.
- Updates `.gitignore` to ignore local vault caches.
- Saves the project's dedicated collection to `.vault/mex.json`.

All AI coding agents (OMP, Pi, Claude Code, Cursor, Antigravity) automatically share the machine's global `mex` skill, MCP server, and extensions. If you need local `.mcp.json` and local harness adapters committed into a repository for team portability, add `--standalone`:
```bash
mx init --standalone
```
---

## 2. Configuration & Embedding Modes

MEX uses a 4-tier cascading configuration hierarchy:
1. **Environment Variables** (`process.env`) [Highest precedence]
2. **Project-Level Config** (`<project>/.vault/mex.json` with fallback to `.vault/mx.json`)
3. **Global User Config** (`~/.config/mex/config.json` with fallback to `~/.config/mx/config.json`)
4. **Built-in Defaults** (`ollama`, localhost URLs) [Lowest precedence]

### 2.1. Global Configuration (`~/.config/mex/config.json`)
When you run `mx install`, MEX scaffolds a global configuration template at `~/.config/mex/config.json`. Any new project inherits these settings automatically without manual configuration.
```json
{
  "$schema": "https://raw.githubusercontent.com/irfhakeem/mex/main/mex.schema.json",
  "embeddingProvider": "ollama",
  "embeddingApiKey": "",
  "embeddingModel": "nomic-embed-text",
  "embeddingDimensions": 768,
  "ollamaBaseUrl": "http://localhost:11434",
  "qdrantUrl": "http://localhost:6333",
  "qdrantCollection": "mex_knowledge"
}
```

To override settings for a specific repository, create `.vault/mex.json` in that repository.

### 2.2. Start Local Qdrant
```bash
docker compose up -d
```

### 2.3. Embedding Provider Modes
Configure your provider in `~/.config/mex/config.json`, `.vault/mex.json`, or environment variables:

#### Option A: Local Mode (Ollama — 100% Offline & Free)
```env
EMBEDDING_PROVIDER=ollama
OLLAMA_BASE_URL=http://localhost:11434
EMBEDDING_MODEL=nomic-embed-text
EMBEDDING_DIMENSIONS=768
QDRANT_URL=http://localhost:6333
QDRANT_COLLECTION=mex_knowledge
```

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

## 3. Dual-Layer Architecture: Lean Vault + Deep Qdrant Context

MEX splits context into two specialized tiers to prevent agent context rot while preserving complete architectural rationale:

1. **Tier-1: Lean Obsidian Vault (`.vault/*.md`)**
   - **Purpose**: Fast human browsing and lightweight agent bootstrap (`mx bootstrap`).
   - **Contents**: Concise `## Intent` (1-2 sentence problem statement), `## Summary`, `## Decisions`, and `## Open Tasks`.
   - **Footprint**: Kept strictly under 50 lines to minimize context window consumption when agents auto-bootstrap.

2. **Tier-2: Deep Semantic Memory (Qdrant Vector Store)**
   - **Purpose**: On-demand semantic recall (`mx recall "<query>"`).
   - **Contents**: Full, raw user prompts extracted from `history.db`, complete implementation plans and architecture specs from `docs/superpowers/plans/` or `PLAN.md`, and code diff context.
   - **Semantic Search**: Allows agents to ask "why did we choose X?" or "what was the architecture trade-off for Y?" and retrieve exact rationale vectors.

---

## 4. CLI & Slash Commands

| Command | Agent Slash Equivalent | Description |
| --- | --- | --- |
| `mx install` | — | One-time global setup (`~/.local/bin/mx`, skills, extensions, MCP). |
| `mx init [options]` | `/mx init` | Initialize `.vault/` (interactive wizard in TTY; `-y` uses directory name as goal). |
| `mx bootstrap` | `/mx bootstrap` | Tier-1 Session Start: print `00-INDEX.md` + latest session node. |
| `mx compact [payload]` | `/mx compact` | Auto-extracts from Git & OMP history (zero args), writes `.vault/sessions/` node, and embeds to Qdrant. |
| `mx recall "<query>" [limit]` | `/mx recall <query>` | Tier-2 Semantic Search in Qdrant + 1-hop `[[wikilinks]]` summaries. |
| `mx reindex` | `/mx reindex` | Sync manual Obsidian `.md` edits to Qdrant (skips unchanged SHA-256 chunks). |
| `mx uninstall [options]` | — | Completely clean and remove MEX from system and/or project. |
| `mx config [path\|show]` | — | Inspect active global/project configuration paths or resolved settings. |
| `mx <command> --json` | — | Global flag: output structured JSON instead of human-friendly text. |
---

All CLI commands output human-friendly terminal cards by default. For CI/CD, scripting, or automated pipelines, pass `--json` to any command (e.g. `mx config show --json` or `mx compact --json`) to receive raw structured JSON.


## 5. Connecting Obsidian Graph View

1. Open **Obsidian** -> **Open folder as vault**.
2. Select your project's `.vault/` directory.
3. Press `Cmd/Ctrl + G` to open **Graph View**:
   - `00-INDEX` sits at the center hub.
   - `decisions` links architectural decisions across sessions.
   - `YYYY-MM-DD-s01-*` -> `YYYY-MM-DD-s02-*` forms a chronological session chain.

---

## 6. Uninstallation (Clean All Related with MEX)

If you no longer need MEX and want to completely clean your machine and projects:

### Complete Clean (Machine + Project)
```bash
./uninstall.sh --all --purge-vault
# or: mx uninstall --all --purge-vault
```

### Options & Flags
| Command / Flag | What It Cleans |
| --- | --- |
| `mx uninstall --global` | Removes `~/.local/bin/mx`, `~/.agents/skills/mex`, extensions, and removes MCP server. |
| `mx uninstall --project` | Cleans harness adapters, `.mcp.json`, and strips marker blocks from `AGENTS.md` and `CLAUDE.md`. |
| `mx uninstall --project --purge-vault` | Also permanently deletes the `.vault/` directory from the current project. |
| `mx uninstall --all` | Cleans both global setup and current project (without deleting `.vault/` unless `--purge-vault` is added). |

---

## 7. Running Tests

```bash
bun test
```
