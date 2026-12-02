# Multi-user REQ Monitor
Objective: Isolate app accounts and their monitoring data while reusing one server-side portal session.
Branch: `feat/multiuser-monitor` (base `b6b4247`) · Delivery: `ask-on-risk` · Runner: `pnpm test` · Forecast: over 400 authored changed lines.

## Specs

- S1 — “que sea por usuario y contraseña”: individual dashboard accounts and authenticated app sessions.
- S2 — “cada usuario tenga sus req y webhook de teams”: each account owns its tracked REQs and private Teams configuration.
- S3 — “pero que se puedan compartir informacion entre usuarios” / “para usuarios especificos”: owners choose specific accounts for read-only REQ access.
- S4 — “para todos va ser el mismo usaario de req asi que si uno hicia secion los otros usararan la misma sesion”: one server-side portal session reused across app accounts, without sending portal session state to app clients.

## Tasks

- T1 — S1 — Account provisioning, password verification, and revocable app sessions. Inline: no independent implementation unit; high risk item 2. Functional checks and independent verification passed; commit `44eeae9`; native review unavailable in this runtime after consent (foreground reviewer group unsupported).
- T2 — S2, S4 — Wire account checks through the API; isolate REQ lists, results, monitoring and Teams while reusing the portal session. Inline: depends on T1; high risk items 2 and 4. Functional and independent verification passed; commit `c68b62b`.
- T3 — S3 — Enforce explicit read-only grants across REQ data access. Inline: depends on T2; high risk item 2. Functional and independent verification passed; commit `c68b62b`.
- T4 — S1–S4 — Dashboard login, sharing controls, and operator documentation. Inline: depends on T2 and T3. Typecheck, account CLI, end-to-end browser flow and full suite passed; commit `c68b62b`.

## Log

- L1 — Original request:

  > necesito que me ayudar a implemnatar un feature para tener usuarios en la aplicacion, que sea por usuario y contraseña y cada usuario tenga sus req y webhook de teams, pero que se puedan compartir informacion entre usuarios, para todos va ser el mismo usaario de req asi que si uno hicia secion los otros usararan la misma sesion

- L2 — “para usuarios especificos”
- Baseline: API is local-only and legacy data is global. Keep legacy mode and data unchanged; use an explicit multi-user configuration and do not silently assign legacy data to an account. Public ingress and deployment are not in scope.
- T1: observed missing-module RED, then 2/2 focused tests, typecheck, and 186/186 suite. Independent probes passed and were folded into the focused tests, which passed again.
- T2–T3: supervised RED (`200` instead of `401`, and `404` on login/sharing), then focused verification 5/5 including account isolation, private Teams settings, portal session reuse from a synthetic saved file, share revocation and re-enrollment. No live portal or Teams operations were authorized.
- First integrated suite: 185/189. Restored legacy browser startup without requesting an extra endpoint and kept shared-state cleanup in the portal renewal handler. Focused recheck passed for responsive dashboard details, portal auth renewal, and a new browser flow covering sign-in, grant creation, recipient details and sign-out.
- Differential: 10 legacy API responses (including new sharing/session paths used without multi-user mode) and persisted REQ bytes matched baseline `b6b4247`.
- Second integrated suite: 189/190. Kept the normal dialog dismissal behavior in local mode and made only the open sign-in dialog non-dismissible in multi-user mode. The failing row actions test and the multi-user browser flow both passed after the fix; typecheck also passed.
- Final integrated suite: 190/190, exit 0. Independent verification pending.
- Independent verifier's first scratch setup did not execute the probes. Added its suggested route-coverage probe and a deterministic scheduled-run fixture asserting both accounts' distinct REQ and webhook inputs with the same portal auth file. Focused integration suite passed 5/5; prepared a validated scratch environment for the recheck.
- Independent recheck passed S1, S2, and S4. S3 grant/revocation passed, but its first attachment fixture returned 500. The corrected loopback browser fixture sends the saved synthetic portal cookie and proved 200 with exact bytes for a named recipient, 404 for other accounts, and 404 after revocation. Attachment-only independent recheck and final expanded suite are running.
- Final expanded suite: 191/191, exit 0. Attachment-only independent recheck: 1/1, exit 0; S3 met. All specs have independent verification or direct UI proof. The integrated slice keeps its server authorization boundaries, account workflows, tests, and documentation together; splitting at a partial account boundary would make an incomplete authorization mode available.
- Native assessment through `c68b62b`: high risk, review due. The consented T1 lineage remains unresolved because this runtime does not support the required foreground reviewer group. No successor lineage or native approval was created. No deployment, remote portal login, or Teams delivery was performed.
