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

### Step 2: Per-Project Initialization (1 Command in Any Repo)
Inside any target project repository (or by typing `/mx init` inside your agent), run:
```bash
mx init "Build high-throughput payment gateway"
# or choose specific harnesses:
mx init "Build payment gateway" --harness omp,pi,claude,antigravity
```
`mx init` initializes `.vault/` (`00-INDEX.md`, `decisions.md`, `sessions/`) and safely scaffolds/merges harness adapters without overwriting existing project configs:

| Harness Target | Generated / Merged Files | Capabilities Added |
| --- | --- | --- |
| **`omp` (Oh My Pi)** | `.omp/settings.json` + `.omp/extensions/mex/index.ts` | Auto-injects `.vault/00-INDEX.md` + latest session into `systemPrompt`, displays `● 🧠 mex: sXX` badge, registers `/mx` and `/mex` slash commands, and hooks `session_compact` for auto-compaction. |
| **`pi` (Pi Harness)** | `.pi/settings.json` + `.pi/extensions/mex/index.ts` | Same auto-bootstrap hook, status bar indicator, `/mx` command, and auto-compaction. |
| **`claude` (Claude Code)** | `.mcp.json` + `.claude/commands/mex.md` + `CLAUDE.md` | Mounts MCP `stdio` server, adds `/mx` slash command, merges `<!-- MEX:START -->` protocol block. |
| **`antigravity` & Universal** | `.agents/skills/mex/SKILL.md` + `.agents/rules/mex.md` + `AGENTS.md` | Adds `/mx` skill and workspace memory rules (also read by Cursor, Codex, Gemini CLI, Zed). |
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
| `mx init [goal] [--harness ...]` | `/mx init [goal]` | Initialize `.vault/` + harness adapters (`omp,pi,claude,antigravity`). |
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
| `mx uninstall --global` | Removes `~/.local/bin/mx`, `~/.agents/skills/mx`, extensions, and removes MCP server. |
| `mx uninstall --project` | Cleans harness adapters, `.mcp.json`, and strips marker blocks from `AGENTS.md` and `CLAUDE.md`. |
| `mx uninstall --project --purge-vault` | Also permanently deletes the `.vault/` directory from the current project. |
| `mx uninstall --all` | Cleans both global setup and current project (without deleting `.vault/` unless `--purge-vault` is added). |

---

## 6. Running Tests

```bash
bun test
```
