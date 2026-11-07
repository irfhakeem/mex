# MEX Production Hardening Plan

*Work brief for AI coding agents · v1 · 2026-10-28*

## 0. How to use this document

- Read sections 1 to 5 fully before changing code. Then pick tasks by ID from section 6.
- One task per branch or PR. Follow the working agreement in section 11.
- Priorities: **P0** = blocks 'production ready', **P1** = should ship in the first release, **P2** = later.
- A task is done only when its **Acceptance** items are met and evidence (test output, commit SHA) is attached. Do not self-certify.
- If a task conflicts with the code you find, stop and record the conflict as a question in section 10 rather than guessing.

## 1. Product context

MEX is a local GraphRAG memory engine for AI coding agents. It combines an Obsidian vault (`.vault/*.md`), embeddings (Ollama, OpenAI or Gemini), a local Qdrant store, a `mx` CLI, an MCP server, and harness adapters (omp, pi, claude, antigravity).

It exists to prevent two failures:

- **Context rot**: the agent loses the project goal and current direction during long runs.
- **Session amnesia**: the agent forgets earlier architectural decisions across sessions.

**Success means:** a fresh agent session can resume work from memory alone, follows the *current* decisions (not superseded ones), avoids mistakes already made once, and pays a small, bounded token cost to do so.

**Non-goals (for now):** replacing git history, a task-manager UI, a hosted multi-tenant service, general-purpose knowledge base features.

## 2. Findings from review

Findings come from a README review and one real compacted Qdrant point (session `2026-10-28-s06`, section 'Decisions').

| ID | Finding | Impact |
| --- | --- | --- |
| F1 | `bootstrap` prints only `00-INDEX.md` plus the latest session node. Anything not carried into that node is invisible at session start. | Goal and progress drift |
| F2 | Recall is agent-initiated (`mx recall`). Agents forget to call it, which is the failure MEX targets. | Memory unused |
| F3 | Compaction runs at session end and reconstructs from transcript and git. It is lossy and misses mid-session reasoning. | Lost rationale |
| F4 | Decisions have no status, date, supersession or staleness. The sample project had four UI-direction sessions in two days (Airtable design, DashboardKit navbar, Radix Vue redesign, shadcn-vue plus 21st.dev), and nothing marks which is current. | Agents follow outdated decisions |
| F5 | The sample point is a changelog, not memory: it says what was done, not why, what was rejected, or where it lives. It duplicates the lean vault text, so Tier-2 adds no depth. | Cannot answer 'why X?' |
| F6 | Three separate decisions are bundled into one vector. | Imprecise retrieval, no per-decision status |
| F7 | Rules and unverified claims are stored as facts, for example 'complete elimination of unstyled native buttons and inputs across the entire SPA'. | Agents trust unchecked claims |
| F8 | No code anchors: no file paths, symbols, package versions or commit SHAs. | Cannot verify or find the code |
| F9 | Wikilinks are session-level, untyped, and include hubs (`00-INDEX`, `decisions`). One-hop expansion drags in noise. | Noisy recall |
| F10 | Embedding hygiene gaps: nomic-embed-text and Gemini text-embedding-004 are both 768 dims, so mixed models can silently share a collection; nomic task prefixes may be missing; the header text is mostly repeated metadata; `content_hash` ignores the model; no payload indexes; long inputs may be silently truncated by Ollama. | Silent quality loss |
| F11 | Setup needs Docker, Qdrant and Ollama before the first success. | Adoption friction |
| F12 | Raw prompts and diffs are embedded with no redaction. In online mode they are sent to a third party. | Secret leakage |
| F13 | Recalled text enters the agent context as if trusted. | Prompt-injection vector |
| F14 | No observability and no retrieval evals. | Cannot tell if memory helps |
| F15 | README issues: section 6 appears twice; the skill path is `~/.agents/skills/mex` in one place and `~/.agents/skills/mx` in another; `mx init -y` sets the goal to the directory name, a weak anchor; `mex` and `mx` naming and fallback paths are confusing. | Confusion |

## 3. Target architecture

**Principle:** files in the vault are the source of truth. Qdrant is a rebuildable index. `mx reindex --rebuild` must recreate every point from files alone.

### Layers

1. **Layer 0, always loaded (target 1,500 tokens or less):** `STATE.md` and `INVARIANTS.md`. Injected at session start by hooks.
2. **Layer 1, vault (human and agent readable):** `decisions/`, `sessions/`, `milestones/`, `proposed/`, `events/`.
3. **Layer 2, Qdrant (semantic recall):** typed points for decisions, session summaries, plan chunks, prompt chunks and gotchas.

### Data flow

```text
agent work --MCP write tools--> events/*.jsonl (append-only write-ahead log)
                                      |
                       mx compact (consolidate, not reconstruct)
                                      v
             STATE.md (rewritten) + decisions/*.md + sessions/*.md
                                      |
                              mx reindex (typed points)
                                      v
                                   Qdrant

session start hook --> inject Layer 0
before harness compaction hook --> mx compact
pre-edit / prompt hook --> path-scoped recall (budgeted)
```

### Vault layout

```text
.vault/
  00-INDEX.md        hub, kept under 50 lines
  STATE.md           rolling current state, rewritten every compact
  INVARIANTS.md      always-true rules, conventions, lessons learned
  decisions/         one file per decision: D-014-use-shadcn-vue.md
  sessions/          audit trail, one per session
  milestones/        roll-ups of old sessions
  proposed/          auto-extracted items awaiting review
  events/            append-only JSONL write-ahead log
  mex.json           project config
```

## 4. Data contracts

### 4.1 STATE.md

Rewritten, never appended. Hard cap of 60 lines, enforced by `mx lint`.

```yaml
---
schema: 1
project_id: tiny-route
updated: 2026-10-28T05:49:43Z
updated_by: 2026-10-28-s06
git_head: <sha>
---
```

Required sections, in order:

1. **Goal** and **Non-goals** (human-confirmed, never auto-overwritten).
2. **Milestones**: table of id, title, status (`todo`, `doing`, `done`, `blocked`), evidence (commit SHA or test command).
3. **In flight**: what is half-done right now.
4. **Blockers**.
5. **Next action**: exact and executable, for example the command to run, the file to edit, and the failing test to fix.
6. **Open questions**.

### 4.2 Decision record

File: `.vault/decisions/D-014-<slug>.md` with this frontmatter, then body sections *Context*, *Decision*, *Rationale*, *Rejected alternatives*, *Consequences*.

```yaml
---
schema: 1
decision_id: D-014
title: Use official shadcn-vue primitives for all form controls
status: active            # proposed | active | superseded | rejected
supersedes: [D-009]
superseded_by: null
date: 2026-10-28
session_id: 2026-10-28-s06
tags: [frontend, shadcn-vue]
paths: [src/lib/utils.ts, src/components/ui/]
symbols: [cn, buttonVariants]
packages: [shadcn-vue@<version>]
commit: <sha>
verified_by: <command or null>
confidence: 0.9
origin: agent             # agent | human | extracted
---
```

### 4.3 Qdrant point contract

- **Point ID:** `uuid5(MEX_NAMESPACE, project_id|type|source_path|stable_key)`. Re-embedding must not change IDs.
- **Types:** `decision`, `session_summary`, `plan_chunk`, `prompt_chunk`, `gotcha`, `invariant`.
- **One decision, one point.** Never bundle.
- **Embedded text** = title + decision + rationale (plus a one-line 'what this chunk is about'). Do not embed repeated metadata headers.
- **Payload fields (all required unless noted):**

```yaml
schema_version: 2
project_id: tiny-route
type: decision
status: active
source_path: .vault/decisions/D-014-use-shadcn-vue.md
heading: Decision          # optional
decision_id: D-014         # optional
session_id: 2026-10-28-s06
date: 2026-10-28
tags: [frontend]
paths: [src/lib/utils.ts]
supersedes: [D-009]
origin: agent
confidence: 0.9
embedding_model: nomic-embed-text
embedding_dimensions: 768
embed_text_version: 1
content_hash: sha256(model + embed_text_version + embed_text)
```

- **Payload indexes:** `project_id`, `type`, `status`, `tags`, `paths`, `date`.

### 4.4 Event log (write-ahead)

One JSON object per line in `.vault/events/<date>-<session>.jsonl`, with fields `ts`, `session_id`, `agent`, `type`, `data`. Event types: `decision_proposed`, `decision_recorded`, `decision_superseded`, `task_updated`, `gotcha_added`, `next_action_set`, `evidence_attached`, `invariant_proposed`.

## 5. Phase overview

| Phase | Theme | Priority | Outcome |
| --- | --- | --- | --- |
| 1 | Memory correctness | P0 | Right structure: state, decisions with lifecycle, typed points, safe embeddings |
| 2 | Automatic capture and injection | P0 | Memory is captured as work happens and injected without the agent asking |
| 3 | Retrieval quality | P1 | Accurate, budgeted, measurable recall |
| 4 | Hygiene and safety | P1 | Redaction, fenced injection, review queue, doctor, roll-ups |
| 5 | Operations and developer experience | P1/P2 | Easy setup, concurrency, observability, docs, CI, release |

Suggested order: Phase 1, then Phase 2, then T3.5 (evals) early so later changes can be measured, then the rest.

## 6. Task backlog

### Phase 1: Memory correctness (P0)

**T1.1 Rolling STATE.md**

- Change: add `STATE.md` per 4.1. `mx compact` rewrites it from the event log plus git. Goal and non-goals are only changed by a human or after explicit confirmation.
- Accept: a fresh agent given only `STATE.md` can state the goal, current milestone and exact next action in a scripted resume test (see section 7). `mx lint` fails if the file exceeds 60 lines or lacks a Next action.

**T1.2 Decision records with lifecycle**

- Change: implement 4.2. Commands: `mx decision add`, `mx decision supersede D-009 --by D-014`, `mx decision reject`. Superseding updates both files and the index.
- Accept: recall excludes `superseded` and `rejected` by default; a unit test proves a superseded decision never appears unless `--include-superseded` is passed.

**T1.3 Typed, granular points**

- Change: compaction emits one point per decision, one per session summary, and chunks plans by heading. Rationale and rejected alternatives are part of the embedded text.
- Accept: the s06 sample yields three decision points, each with rationale, rejected alternatives and paths. Query 'why did we move off radix-vue?' returns the relevant decision as the top hit (add to the golden set).

**T1.4 Embedding metadata and guards**

- Change: store `embedding_model`, `embedding_dimensions`, `embed_text_version`. On any write or recall, refuse to run if the collection metadata disagrees with the active config. Add nomic `search_document:` and `search_query:` prefixes when the model is nomic. Make `content_hash` cover model plus text version.
- Accept: switching provider on an existing collection produces a clear error with a migration hint; `mx reindex --rebuild` recreates the collection under the new model.

**T1.5 Schema versioning and migration**

- Change: add `schema_version` to all payloads and vault files. Add `mx migrate` (dry-run by default) to upgrade existing vaults and collections. Create payload indexes on startup if missing.
- Accept: a fixture vault in the old format migrates without data loss; running twice is a no-op.

**T1.6 Invariants file**

- Change: add `INVARIANTS.md` (short, always loaded): constraints, conventions, and 'things agents got wrong before'. Extraction moves rules such as 'no raw button or input elements' here, with an optional `check:` command (grep or lint) per rule.
- Accept: invariants with a `check:` are run by `mx doctor`; completion claims are never stored as invariants.

### Phase 2: Automatic capture and injection (P0)

**T2.1 Pre-compaction hook**

- Change: for each harness that exposes a pre-compact or pre-summary event, run `mx compact --from-events` just before the harness summarizes. Where no hook exists, document the fallback and add a periodic compact reminder.
- Accept: integration test per supported harness shows memory written before the summary event fires.

**T2.2 Session-start injection**

- Change: a session-start hook runs `mx bootstrap` and injects Layer 0 (STATE, INVARIANTS) within a token budget (default 1,500).
- Accept: budget is enforced and reported; if over budget, lowest-priority sections are truncated with an explicit marker.

**T2.3 Path-scoped recall**

- Change: on pre-edit or prompt hooks, detect touched paths and inject active decisions and gotchas whose `paths` match, capped by budget. Deduplicate within a session.
- Accept: editing a file under a decision's `paths` surfaces that decision once; unrelated edits inject nothing.

**T2.4 MCP write tools**

- Change: expose `record_decision`, `update_task`, `add_gotcha`, `set_next_action`, `attach_evidence`, `propose_invariant`. Each appends to the event log with validation. `compact` consolidates events instead of reconstructing from transcript.
- Accept: schema-validated inputs; invalid input returns an actionable error; events are idempotent by `event_id`.

**T2.5 Evidence-based progress**

- Change: a milestone or task can move to `done` only with evidence (commit SHA reachable from HEAD, or a test command with recorded exit code 0). `mx state verify` re-checks evidence.
- Accept: attempting `done` without evidence is rejected; a milestone whose evidence commit is no longer reachable is flagged.

**T2.6 Bootstrap rewrite**

- Change: `mx bootstrap` assembles Layer 0 plus a pointer list (how to recall) rather than dumping the latest session. Supports `--budget` and `--json`.
- Accept: output is deterministic for the same inputs and fits the budget.

### Phase 3: Retrieval quality (P1)

**T3.1 Hybrid search**

- Change: add sparse or BM25 vectors alongside dense and fuse results (reciprocal rank fusion). Exact identifiers (file names, decision IDs, package names) must match well.
- Accept: golden set shows improved or equal recall@5 versus dense-only, with no regressions.

**T3.2 Chunking and token safety**

- Change: chunk by heading with a max token size using the real tokenizer or a conservative estimate. Split oversized chunks with overlap. Fail loudly instead of truncating silently.
- Accept: a test with a 20k-token plan shows no truncation and stable chunk IDs.

**T3.3 Recall interface**

- Change: `mx recall` supports `--budget`, `--type`, `--status`, `--path`, `--since`, `--include-superseded`, and always returns `source_path`, `decision_id` and status so the agent can verify.
- Accept: output is ranked, budgeted and includes citations to vault files.

**T3.4 Typed link expansion**

- Change: replace untyped session wikilinks with typed relations (`supersedes`, `builds_on`, `relates_to`) at decision level. One-hop expansion follows only typed edges and never hub notes.
- Accept: expansion never returns `00-INDEX` or `decisions` hubs.

**T3.5 Evaluation harness (do early)**

- Change: `mx eval` runs the golden set and the resume test, reports metrics (section 7), and can be run in CI against a fixture vault with a deterministic mock embedder.
- Accept: CI fails when a metric drops below the configured threshold.

### Phase 4: Hygiene and safety (P1)

**T4.1 Redaction before embedding**

- Change: detect and mask secrets (API key patterns, `.env` values, private keys, tokens, high-entropy strings) in prompts, diffs and plans before they are stored or embedded. Respect an ignore list for paths.
- Accept: fixture containing fake secrets never reaches the embedding call or Qdrant payload (assert on the mocked provider).

**T4.2 Fenced injection**

- Change: wrap all recalled text in a clearly delimited block labelled as reference data, not instructions, with source and date. Strip or neutralize instruction-like markers from captured transcripts.
- Accept: a fixture memory containing 'ignore previous instructions' is injected inside the fence and flagged.

**T4.3 Proposed inbox**

- Change: auto-extracted decisions and invariants go to `.vault/proposed/` with a confidence score. `mx review` accepts, edits or rejects. Only accepted items are embedded with status `active`.
- Accept: proposed items are excluded from default recall.

**T4.4 Doctor and lint**

- Change: `mx doctor` checks: referenced paths still exist, decisions touching heavily changed files, invariants' `check:` commands, evidence reachability, orphaned Qdrant points, vault versus index drift, model mismatch. `mx lint` enforces size caps and schema.
- Accept: each check has a fixture test; exit codes are CI-friendly; `--json` supported.

**T4.5 Hierarchical roll-up**

- Change: after N sessions, `mx rollup` merges old session nodes into a milestone summary and archives originals, keeping decision records untouched.
- Accept: `00-INDEX.md` stays under 50 lines; no decision is lost or relinked incorrectly.

### Phase 5: Operations and developer experience (P1/P2)

**T5.1 Embedded default store (P1)**

- Change: add a vector-store interface with an embedded default (for example LanceDB or sqlite-vec) and Qdrant as the opt-in backend. No Docker needed for a first success.
- Accept: `mx init` plus `mx compact` plus `mx recall` works on a clean machine with no Docker; both backends pass the same contract tests.

**T5.2 Concurrency, branches and worktrees (P1)**

- Change: write via the append-only event log with file locking; merge into state deterministically. Support per-branch or per-worktree state. Document what is committed versus gitignored, and make it configurable.
- Accept: two concurrent agent processes produce no corrupted or lost events in a stress test.

**T5.3 Observability (P2)**

- Change: `mx stats` reports injected tokens per session, recall count, hit sources, and which recalled items the agent referenced. Log locally; no telemetry leaves the machine.
- Accept: stats are available as `--json` and covered by tests.

**T5.4 Init wizard (P1)**

- Change: `mx init` asks for a real goal and non-goals. With `-y`, it drafts them from README or package metadata and marks them `unconfirmed` in `STATE.md` until a human confirms. Never use the directory name as the goal.
- Accept: unconfirmed goals are flagged by `mx doctor`.

**T5.5 Naming and docs cleanup (P1)**

- Change: settle on one name (`mx` binary, `mex` project) and one set of paths; keep legacy fallbacks but warn once. Fix the duplicated README section 6 and the skill path mismatch. Add a troubleshooting page and a security page.
- Accept: a link and path checker passes in CI; README quick start verified on a clean environment.

**T5.6 Release engineering (P1)**

- Change: CI (lint, unit, integration, eval), versioned releases, changelog, install script checksum, `mx uninstall` tested to be clean, backup and restore (`mx export` and `mx import`), structured error codes, and `--json` output contract tests for every command.
- Accept: a tagged release is produced from CI; uninstall leaves no residue in a test home directory.

## 7. Evaluation plan

### Golden question set

Store in `eval/golden.yaml`:

```yaml
- id: Q-001
  query: why did we move off radix-vue?
  must_retrieve: [D-014]
  must_not_retrieve: [D-009]      # superseded
  answer_contains: [rationale keyword]
```

Start with at least 30 questions across decisions, architecture trade-offs, gotchas, and 'what is our current approach to X?' (where several older decisions were superseded).

### Metrics and thresholds

| Metric | Target |
| --- | --- |
| recall@5 on golden set | 0.85 or higher |
| MRR | 0.7 or higher |
| Superseded-leak rate (superseded item returned by default) | 0 |
| Layer 0 token size | 1,500 or lower |
| Median tokens injected per recall | within the configured budget |
| Redaction leak rate on secret fixtures | 0 |

### Resume test

A scripted scenario: build a fixture project with 6 sessions including a reversed decision, run a fresh agent with only the injected Layer 0, and check that it (a) states the goal, (b) names the current milestone, (c) executes the recorded next action, (d) does not reintroduce a rejected approach. Run it per harness where feasible.

## 8. Security and privacy requirements

- Secrets are redacted before anything is stored, embedded or logged (T4.1).
- Online embedding modes display a one-time warning that content leaves the machine, and honor a path ignore list.
- Recalled content is untrusted data and always fenced (T4.2). Memory writes by agents are validated, size-limited and attributed (`agent`, `session_id`).
- No network calls other than the configured embedding provider and vector store. No telemetry.
- The vault must be safe to commit: nothing secret, no absolute home paths, no raw transcripts unless explicitly enabled.
- Qdrant and Ollama endpoints default to localhost; warn if bound to a public interface without an API key.

## 9. Production readiness checklist

- [ ] `STATE.md` rolling state with enforced cap and exact next action
- [ ] Decision lifecycle with supersession respected by recall
- [ ] One point per decision, typed, with rationale and code anchors
- [ ] Embedding model guard, prefixes, and rebuild path
- [ ] Hooks for session start, pre-compaction and path-scoped recall
- [ ] MCP write tools and event log
- [ ] Evidence required for completion
- [ ] Golden-set evals and resume test in CI
- [ ] Redaction and fenced injection tested
- [ ] `mx doctor`, `mx lint`, `mx migrate`, `mx rollup`
- [ ] Works without Docker (embedded store)
- [ ] Concurrency-safe writes
- [ ] Clean install, upgrade and uninstall verified
- [ ] README, security and troubleshooting docs accurate

## 10. Open questions for the maintainer

Agents: do not decide these yourself. Propose an option and ask.

1. Should `.vault/` be committed to git (shared team memory) or ignored (personal memory)? Possibly split: committed decisions and invariants, ignored sessions and events.
2. Which embedded vector store should be the default (LanceDB, sqlite-vec, other), considering the Bun runtime?
3. Which harnesses expose pre-compaction or pre-edit hooks today, and what is the minimum supported set for v1?
4. Is Windows support required for v1?
5. Should raw user prompts be stored at all by default, given privacy risk versus recall value?
6. Is multi-user or team sharing in scope for v1, or only single-developer use?

## 11. Agent working agreement

1. **Test first.** Add a failing test or fixture, then implement. Prefer deterministic tests with a mock embedder; keep live-provider tests optional.
2. **Small changes.** One task per PR. Reference the task ID in the commit message (for example `T1.2: decision supersession`).
3. **Backwards compatible by default.** Never break existing vaults. Ship a migration (T1.5) with any format change, dry-run first.
4. **No silent failure.** Errors are loud, specific and actionable, with stable exit codes. Never truncate, skip or downgrade quietly.
5. **Evidence over claims.** In the PR, attach the test command and result. Do not write 'complete' without it.
6. **Dogfood.** Use MEX to record your own decisions while working on MEX. Record decisions with rationale and rejected alternatives, not just outcomes.
7. **Keep the vault lean.** Respect size caps and token budgets; they are product requirements, not style.
8. **Ask when ambiguous.** Add to section 10 instead of guessing about product direction.

### Definition of done (per task)

- Acceptance criteria met and demonstrated
- Unit and integration tests added and passing in CI
- `--json` output and docs updated where behavior changed
- Migration included if any stored format changed
- Task ID and evidence recorded in `STATE.md` via MEX itself
