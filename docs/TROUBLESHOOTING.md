# MEX Troubleshooting Guide

This guide covers common issues, diagnostic tools, and recovery steps for MEX.

---

## 1. Diagnostics & Health Checks

MEX includes automated diagnostic tools to detect vault and index issues:

### Run Diagnostic Audit
```bash
mx doctor
# or formatted JSON:
mx doctor --json
```
Checks:
- Active decisions referencing non-existent file paths.
- Invariant executable `checkCmd` verification failures.
- Milestone `done` status evidence reachability from `HEAD`.
- Unconfirmed project goals in `STATE.md`.

### Run Schema & Size Linter
```bash
mx lint
```
Checks:
- `STATE.md` <= 60 lines and presence of executable Next Action.
- `00-INDEX.md` <= 50 lines.
- Session frontmatter YAML integrity.

---

## 2. Vector Store Configuration

### Zero-Docker Embedded Default (SQLite)
By default, MEX operates with zero external services using local SQLite at `.vault/vector.db`.
If you do not have Docker running, MEX works out of the box.

### Switching to Qdrant
To use local Qdrant instead of SQLite:
```bash
export VECTOR_STORE=qdrant
export QDRANT_URL=http://localhost:6333
```
Or configure in `.vault/mex.json`:
```json
{
  "vectorBackend": "qdrant",
  "qdrantUrl": "http://localhost:6333"
}
```

---

## 3. Embedding Model & Dimension Mismatch

### Error: `SqliteVectorStore dimension mismatch` or `model mismatch`
**Cause**: The collection was initialized with one embedding model (e.g. `nomic-embed-text` with 768 dimensions), but the active config or environment specifies another (e.g. `openai` with 1536 dimensions).

**Resolution**: Rebuild the collection from vault markdown files:
```bash
mx reindex --rebuild
```
Because the Obsidian vault (`.vault/*.md`) is the absolute source of truth, rebuilding recreates vector points cleanly without data loss.

---

## 4. Session History & Vault Bloat

### Warning: `00-INDEX.md exceeds recommended 50 lines cap`
**Cause**: The session node history has grown past 10-15 sessions.

**Resolution**: Roll older sessions into a milestone archive:
```bash
mx rollup --keep 5
```
This archives older sessions into `.vault/milestones/M-xx.md` and `.vault/archive/sessions/`, keeping `00-INDEX.md` under 50 lines. Architectural decisions in `.vault/decisions/` remain untouched.
