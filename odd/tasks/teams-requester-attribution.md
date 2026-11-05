# Teams requester attribution and readable cards
Objective: Stop false action-required alerts from requester-authored comments and make Teams REQ cards scannable.
Branch: feature/teams-attribution-card; delivery: ask-on-risk; runner: node --test via local Docker image, pnpm typecheck; forecast: under 350 authored lines.

## Specs
S1. "hay un error en las tarjetas, me indica que accion requerida pero no es cierto, el ultimo comnetario fue de la cuenta del usuario, no de operaciones" Scope: correct requester-vs-Operations attribution for the reported case; acceptance: requester-only comments do not trigger action-required alerts while genuine Operations comments still do.
S2. Sanitized observation: one requester-authored comment with an attachment; the requester field includes an avatar initial, display name, user ID and email. Scope: do not persist identifying portal data; acceptance: this comment is not identified as Operations.
S3. "si y mejora la estructura de la tarjeta para distingir propiedades, titulos, cosas importantes de una vez sin tener que analizar mucho el textp" Scope: authorized narrow logic fix and improved Teams Adaptive Card hierarchy; acceptance: the card separates status, key facts, comments and links without changing notification triggers unrelated to requester attribution.

## Tasks
T1 [S1-S2] inline — checking; commit: pending — extract requester name from structured portal field, prove requester-only versus Operations comments.
T2 [S3] inline — checking; commit: pending — improve card visual hierarchy and test payload while preserving delivery shape.

## Log
L1: hay un error en las tarjetas, me indica que accion requerida pero no es cierto, el ultimo comnetario fue de la cuenta del usuario, no de operaciones. [Identifying excerpt omitted: one requester-authored comment with an attachment.]
L2: si y mejora la estructura de la tarjeta para distingir propiedades, titulos, cosas importantes de una vez sin tener que analizar mucho el textp
L3: Earlier user instruction "no modifiques la logica" is superseded only for correcting this classification; other Teams alert triggers remain unchanged. Local read-only shape checks (no names or tokens printed) found five single-comment attachment results where requester value contains avatar initial, display name, ID and email on separate lines while comment author matches the display-name line. Existing exact-string comparison marks them all as Operations and pending. No portal or Teams calls were made. Separate worktree based on main avoids the unfinished web-dashboard and SSH edits in the original worktree. Route: inline, no writer trigger. Risk: item 3 (shared requester field and Teams card contract).
L4: RED observed in synthetic requester and card tests. GREEN: 15 focused tests and typecheck in offline container. Independent verifier checked S1-S3, baseline-vs-candidate requester behavior, all card variants and immutable scratch probe; no blockers. Full-suite baseline browser errors still under classification. No webhook traffic or production deploy.
L5: Native review found that the original task file contained an identifiable excerpt; it has been scrubbed before delivery. Native review also treated the card as missing from the first isolated commit, so the correction candidate includes both feature work units. Full suite: 83 tests, 70 passed, 13 baseline browser-evaluation failures (`__name is not defined`), no new failures.
