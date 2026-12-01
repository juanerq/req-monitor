# Multiple MiAsistencia360 accounts
Objective: Search REQs across saved portal sessions and reuse the successful account.
Branch: `feat/multiple-portal-accounts` (base `198937c`) · Delivery: `ask-on-risk` · Runner: `pnpm test` · Forecast: over 400 authored changed lines.

## Specs

- S1 — “que se pueda agregar mas de un usuario que ingrese al miasisteace”: keep separately saved MiAsistencia360 sessions.
- S2 — “que el buscados use los dos usuarios para buscar las req”: use another configured portal account when the first does not find the REQ or its session has expired.
- S3 — “cuando detecte con que usuario encontro la req siga usando ese usuario”: remember a successful account per REQ and try it first on future searches.
- S4 — “en otra rama, lo de multiusuario monitor dejalo aparte”: base the new branch on `main`; do not integrate or edit `feat/multiuser-monitor`.

## Tasks

- T1 — S1, S4 — Private portal session registry and backwards-compatible account renewal. Inline; depends on mapping. Risk item 2. Functional and independent checks passed; commit `b6f7426`.
- T2 — S2, S3 — Search fallback, durable account preference, and check/monitor integration. Inline; depends on T1. Risk items 2 and 4. Functional and independent checks passed; commit `b6f7426`.
- T3 — S1–S3 — Account management UI, attachment account routing and local end-to-end fixtures. Inline; depends on T1 and T2. Risk item 2. Synthetic browser query and attachment checks passed; commit `b6f7426`.

## Log

- L1 — “necesito que se pueda agregar mas de un usuario que ingrese al miasisteace y que el buscados use los dos usuarios para buscar las req, cuando detecte con que usuario encontro la req siga usando ese usuario”
- L2 — “en otra rama, lo de multiusuario monitor dejalo aparte”
- Worktree created apart from the app multi-user feature. Its branch was fast-forwarded to the completed local integration of `main`; that advancement added only historical notes. Verification uses synthetic local portal fixtures, not real accounts.
- Registry and routing tests observed missing-module RED before implementation. Typecheck and 31 focused checks passed, including a Chromium loopback case with a second account, an exact REQ match with a similarly numbered distractor, affinity across separate API calls, and an attachment only the successful account can read. Full suite and independent verification pending.
- Full suite: 192/192, exit 0. Two legacy CLI probes matched prior stdout, stderr, and exit code exactly. Independent verification pending.
- Independent verification: S1–S4 met; 5/5 focused checks plus private-file, exact lookup, skipped fallback on unclassified failures, persisted preference and branch isolation probes passed. The suggested no-fallback regression is already covered by `tests/portal-routing.test.ts`.
- One integrated feature commit keeps account persistence, selection, lookup, and downloads usable together. Native assessment: high risk, review due. Preflight offered START; no native transaction was started because this runtime cannot run the required concurrent foreground reviewer group. No credentials, live portal, push, or deployment.
