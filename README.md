# MEX — Memory & Context Engine for AI Agents

Local GraphRAG memory engine combining **Obsidian Vaults (`.vault/*.md`)**, **Dual-Mode Embeddings (`local` Ollama or `online` OpenAI/Gemini)**, **Local Qdrant**, and **One-Command Multi-Harness Setup (`omp`, `pi`, `claude`, `antigravity`)**.

Prevents AI Coding Agent **context rot** (losing project goals during long runs) and **session amnesia** (forgetting prior architectural decisions across sessions).

---

## 1. Quick Start (One-Command Setup)

### Step 1: One-Time Global Install (On Your Machine)
From the `mex` repository root, run:
```bash
./install.sh
# or: bun run src/cli.ts install
```
This automatically:
1. Installs the `mex` CLI wrapper at `~/.local/bin/mex`.
2. Installs the global `/mex` skill at `~/.agents/skills/mex/SKILL.md`.
3. Registers the `mex` MCP server inside `~/.omp/agent/mcp.json` (preserving existing MCP servers).

### Step 2: Per-Project Initialization (1 Command in Any Repo)
Inside any target project directory (or by typing `/mex init` inside your agent), run:
```bash
mex init "Build high-throughput payment gateway"
# or choose specific harnesses:
mex init "Build payment gateway" --harness omp,pi,claude,antigravity
```
`mex init` initializes `.vault/` (`00-INDEX.md`, `decisions.md`, `sessions/`) and safely scaffolds/merges harness adapters without overwriting existing project configs:

| Harness Target | Generated / Merged Files | Capabilities Added |
| --- | --- | --- |
| **`omp` (Oh My Pi)** | `.omp/settings.json` + `.omp/extensions/mex/index.ts` | Auto-injects `.vault/00-INDEX.md` + latest session into `systemPrompt` on session start, displays `● 🧠 mex: sXX` status bar badge, registers `/mex` slash command. |
| **`pi` (Pi Harness)** | `.pi/settings.json` + `.pi/extensions/mex/index.ts` | Same auto-bootstrap hook, status bar indicator, and `/mex` slash command. |
| **`claude` (Claude Code)** | `.mcp.json` + `.claude/commands/mex.md` + `CLAUDE.md` | Mounts `mex` MCP `stdio` server, adds `/mex` slash command, merges `<!-- MEX:START -->` protocol block. |
| **`antigravity` & Universal** | `.agents/skills/mex/SKILL.md` + `.agents/rules/mex.md` + `AGENTS.md` | Adds `/mex` skill and workspace memory rules (also read by Cursor, Codex, Gemini CLI, Zed). |

---

## 2. Configuration & Embedding Modes

MEX uses a 4-tier cascading configuration hierarchy:
1. **Environment Variables** (`process.env`) [Highest precedence]
2. **Project-Level Config** (`<project>/.vault/mex.json`)
3. **Global User Config** (`~/.config/mex/config.json` or `$XDG_CONFIG_HOME/mex/config.json`)
4. **Built-in Defaults** (`ollama`, localhost URLs) [Lowest precedence]

### 2.1. Global Configuration (`~/.config/mex/config.json`)
When you run `mex install`, MEX scaffolds a global configuration template at `~/.config/mex/config.json`. Any new project inherits these settings automatically without manual configuration.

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

## 3. CLI & Slash Commands

| Command | Agent Slash Equivalent | Description |
| --- | --- | --- |
| `mex install` | — | One-time global install (`~/.local/bin/mex`, `~/.agents/skills/mex`, `~/.omp/agent/mcp.json`). |
| `mex init [goal] [--harness ...]` | `/mex init [goal]` | Initialize `.vault/` + harness adapters (`omp,pi,claude,antigravity`). |
| `mex bootstrap` | `/mex bootstrap` | Tier-1 Session Start: print `00-INDEX.md` + latest session node. |
| `mex compact '<json>'` | `/mex compact` | Write new `.vault/sessions/YYYY-MM-DD-sXX-<slug>.md` node, link graph edges, and embed chunks to Qdrant. |
| `mex recall "<query>" [limit]` | `/mex recall <query>` | Tier-2 Semantic Search in Qdrant + 1-hop `[[wikilinks]]` summaries. |
| `mex reindex` | `/mex reindex` | Sync manual Obsidian `.md` edits to Qdrant (skips unchanged SHA-256 chunks). |
| `mex uninstall [options]` | — | Completely clean and remove MEX from system and/or project. |
| `mex config [path\|show]` | — | Inspect active global/project configuration paths or resolved settings. |
---

## 4. Connecting Obsidian Graph View

1. Open **Obsidian** -> **Open folder as vault**.
2. Select your project's `.vault/` directory.
3. Press `Cmd/Ctrl + G` to open **Graph View**:
   - `00-INDEX` sits at the center hub.
   - `decisions` links architectural decisions across sessions.
   - `YYYY-MM-DD-s01-*` -> `YYYY-MM-DD-s02-*` forms a chronological session chain.

---

## 5. Uninstallation (Clean All Related with MEX)

If you no longer need MEX and want to completely clean your machine and projects:

### Complete Clean (Machine + Project)
```bash
./uninstall.sh --all --purge-vault
# or: mex uninstall --all --purge-vault
```

### Options & Flags
| Command / Flag | What It Cleans |
| --- | --- |
| `mex uninstall --global` | Removes `~/.local/bin/mex`, `~/.agents/skills/mex`, and removes `mex` from `~/.omp/agent/mcp.json`. |
| `mex uninstall --project` | Cleans `.omp/extensions/mex`, `.pi/extensions/mex`, `.claude/commands/mex.md`, `.mcp.json`, `.agents/skills/mex`, `.agents/rules/mex.md`, and strips MEX marker blocks from `AGENTS.md` and `CLAUDE.md`. |
| `mex uninstall --project --purge-vault` | Also permanently deletes the `.vault/` directory from the current project. |
| `mex uninstall --all` | Cleans both global setup and current project (without deleting `.vault/` unless `--purge-vault` is added). |

---

## 6. Running Tests

```bash
bun test
```
