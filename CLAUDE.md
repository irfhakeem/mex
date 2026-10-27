<!-- MEX:START -->
## Memory & Context Protocol — MEX (`mex`)

1. **Tier-1 Session Start (`mex_bootstrap`)**: Read `.vault/00-INDEX.md`, `.vault/decisions.md`, and latest session in `.vault/sessions/` before executing tasks.
2. **Tier-2 Semantic Recall (`mex_recall`)**: Query Qdrant via `mex_recall` (or `mx recall "<query>"`) when checking past architectural rationale.
3. **Session Compaction (`mex_compact`)**: At milestone completion or session end, compact project-only summary, decisions, open tasks, tags, and touched files into `.vault/sessions/` and Qdrant (or run `mx compact`).
<!-- MEX:END -->
