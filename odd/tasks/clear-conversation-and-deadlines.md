# Clear conversation status, reviewer, and deadlines
Objective: Distinguish requester replies from Operations replies; display the actual Operations signer and an honest deadline or estimate without changing notification eligibility.
Branch: `feat/req-missing-tags`; delivery: local deployment of all requested changes after reviewable work-unit commits; runner: `node --import tsx --test` and `pnpm test`, `pnpm typecheck`.

## Specs
S1. "respondi esta req pero no me gusta como se ve en la tabla ya que confunde como si no la hubera respondido, en lugar de ver operaciones respondio deberia verse que ya se respondio para no confundir, necesito que reestructures la informacion de los estados para que sea mas claro". Scope: make confirmed requester reply the primary table state, keep the literal portal status separately visible, preserve uncertain message-order warnings and the distinction for a pending requester response. Check: rendered status states, portal status regression, grid order and filters.
S2. "tambien veo que se esta tomando el nombre de la persona de operaciones del perfil pero hay ocaciones en las que responde alguien mas que no es la persona dueña del usuariom en este caso si veas algo asi --Revisa: Cesar Carreño esa seria la persona de operaciones." Scope: present a valid `--Revisa: Cesar Carreño` signer from the Operations comment as the reviewer name even for stored results; preserve the raw author and notification deduplication keys, and fall back to the recorded author when no signer exists. Check: signer extraction, history/detail/table or notification display as applicable, safe escaping, existing-author regression.
S3. "en esta REQ000008122135 se idica que no hay plazo pero si hay, si no identificas el plazo pon por defecto 3 dias habiles". Exact example: "🔴Esperamos tu información antes del día 🕦 20/11/2026_ 72 horas 🕦". Scope: recognize the stated date despite a trailing underscore; display it without an invented hour. When no stated date or time is identifiable, show a clearly labeled three-Colombian-business-day estimate from a reliable Operations comment date for a pending response. Do not activate Teams reminders/proximity from a date-only or estimated deadline. Check: parser RED/GREEN, read-only API projection, dashboard, weekend/holiday and missing-date cases, persisted-results unchanged.
S4. Resume the previously authorized deployment of all local application changes after isolated reviewable commits. Do not initiate a portal request or a synthetic Teams send just to verify the release. Check: full tests and typecheck, Docker context, idle monitor and persisted-data backup, served assets/health readback.

## Tasks
- [x] T1 (S1): route inline, grid status presentation; RED then GREEN, browser-grid regression and full suite pass. Commit `a8f48a0`. Risk: none (UI only).
- [x] T2 (S2): route inline, signer display in history/manual result and new notifications; RED then GREEN, raw author preserved, previously saved signer verified without portal request. Commits `bf70e46`, `a8f48a0`. Risk: item 5 (Docker build allowlist; independently verified before the earlier notification commit).
- [x] T3 (S3): route inline, date parsing and display-only estimate; RED then GREEN, synthetic API verifies holiday and rejected inference, isolated saved REQ projects 2026-11-20 with no active deadline. Commits `a15a132`, `a8f48a0`. Risk: none (read-only projection).
- [x] T4 (S4): route inline, work units `e5f3a7a`, `bf70e46`, `a15a132`, `51e78ca`, `a8f48a0`; 157/157 isolated tests, typecheck, Docker build and local deployment passed. After explicit user authorization, refreshed only `REQ000008122526` with a user-renewed portal session and recovered its saved result without triggering Teams; independently checked the other 24 records against a private backup, verified both REQ rows in the served browser, and restored scheduler interval 15. Risk: item 5 (deployment) and item 1 (persisted recovery and possible outbound effects); independent read-only recovery verifier passed its bounded data checks.

## Log
L1 (2026-11-18), user's original request verbatim:
continua y revisa esto, respondi esta req pero no me gusta como se ve en la tabla ya que confunde como si no la hubera respondido, en lugar de ver operaciones respondio deberia verse que ya se respondio para no confundir, necesito que reestructures la informacion de los estados para que sea mas claro

tambien veo que se esta tomando el nombre de la persona de operaciones del perfil pero hay ocaciones en las que responde alguien mas que no es la persona dueña del usuariom en este caso si veas algo asi --Revisa: Cesar Carreño esa seria la persona de operaciones.

"👋 Cordial saludo.

🔍 Realizamos un análisis de tu caso e identificamos que, para dar continuidad a tu requerimiento, necesitamos su ayuda con lo siguiente:

1. No se evidencian consumos con exitoso en ambiente de QA con la información suministrada en .md,, el consumo arroja error 404 Not Found, favor validar respuesta del consumo. Por favor si se hace necesario enviar documento del área de pruebas donde se evidencia la cancelación y/o finalización de la sesión y una respuesta 200.

2. La url de Swagger indicada no está funcionando en DEV ni QA para realizar la validación, por favor validar funcionamiento por port-fortward. . Por favor si se hace necesario enviar documento del área de pruebas donde se evidencia la cancelación y/o finalización de la sesión y una respuesta 200.

3. No se evidencian consumos con exitoso en ambiente de QA con la información suministrada en .md, En la validación del consumo del servicio, En los Logs de Openshift no se evidencio el consumo del microservicio configurado en a variable "RES_MSPOEXPOIAGENTSTATE": favor validar el flujo completo para las transacciones (timeline), si va a un Microservicio mspoexpoiagentstate debe ser visible en orden de ejecución en los Logs y en el APM.
Si es el caso, Por favor enviar documento del área de pruebas donde se evidencia la cancelación y/o finalización de la sesión y una respuesta 200.

4. Favor validar el APM, se presenta la duplicidad en el registro de transacciones en APM.
Debe realizarse el registro de la operación (GET- POST) y dentro del registro el flujo completo para las transacciones (timeline) de cada consumo, debe ser visible en orden de ejecución en el APM.



Nota: se adjunta archivo con las Observaciones (Observaciones.pdf)

--Revisa: Cesar Carreño

🔴Esperamos tu información antes del día 🕦 20/11/2026 05:00 p.m. 🕦

Recuerda adjuntar la información faltante seleccionando tu requerimiento en MyIT en el siguiente enlace: https://myit.claro.com.co:8443/dwp/app/#/activity, antes del tiempo indicado.

¡Estamos aquí para mejorar su experiencia y brindarte la mejor ayuda posible! 👍🏻"

en esta REQ000008122135 se idica que no hay plazo pero si hay, si no identificas el plazo pon por defecto 3 dias habiles

👋 Buen día,
Realizamos un análisis de tu caso e identificamos que, para dar continuidad a tu requerimiento, necesitamos tu ayuda con lo siguiente:

🔍 De acuerdo a las validaciones, se adjunta documento con las observaciones para su revision.

🔴Esperamos tu información antes del día 🕦 20/11/2026_ 72 horas 🕦
Cordial saludo
Edwin Amaguaña Vega
L2 (2026-11-18): Local results show `REQ000008122526` already has `conversationStatus: Respondida` and a requester reply; the unconditional Operations badge hides that fact. `REQ000008122135` contains the stated date but the `\b` regex rejects the underscore suffix. Decision: keep date-only and fallback estimate display-only to avoid creating unrequested Teams alerts or changing stored records. The first isolated commit `e5f3a7a` was reviewed and acknowledged before this request.
L3 (2026-11-18): Focused RED/GREEN observed for status, signer and date/estimate rules. Full local suite 157/157, typecheck, build and diff check passed. An isolated API with copies of the two saved REQ results read the date-only `2026-11-20` for `REQ000008122135`; `REQ000008122526` stayed `Respondida`. Neither real results nor alert state changed. Reviewer signature renders as Cesar Carreño from existing saved text without changing the recorded author Edwin Amaguaña. Work-unit commits, native review of new slices and Docker deployment remain pending.
L4 (2026-11-19): Committed independently runnable Create REQ dialog `51e78ca` (138 tests, typecheck), then cohesive dashboard status/filter/history UI `a8f48a0` (157 tests, typecheck). Both native committed-range assessments were medium/under_budget, so no additional review transaction was due. Built image and deployed local container with startup monitoring suppressed for this recreation only. Health, HTML, JS, CSS and API all returned HTTP 200. Backup at `/tmp/opencode/req-deploy-backup.9UzDVT` was created before replacement; mounted REQ file, private settings and monitoring results match backup hashes after deployment. The scheduler had run at 2026-11-19 12:30 UTC before deployment and saved an expired-session error for `REQ000008122526`, replacing the previously observed conversation. This was confirmed in the pre-deploy backup. Do not assert that this REQ currently shows the completed requester reply; resolving expired authentication and recovering that response requires a separately authorized portal operation or a verified older local snapshot. `REQ000008122135` still projects 2026-11-20 without activating a timed deadline. Local tooling files under `.atl/`, `.agents/`, and `skills-lock.json` remain untouched and are excluded from the Docker build.
L5 (2026-11-19): The user authorized a user-initiated interactive session and one limited query for `REQ000008122526`. That query confirmed Respondida, one requester reply and three comments, but the query endpoint did not persist its result. The user separately authorized temporarily pausing the scheduler, repeating the single-REQ query, and replacing only that saved result with a private backup. Paused interval from 15 to 0 via the API; saved backup `/tmp/opencode/req-recovery-backup.UPT65m`. The second and final query returned Respondida without error. Replaced only the expired-session row atomically in the mounted monitoring results; an independent read-only verifier and parent spot check confirmed the other 24 rows unchanged in count, order and content, while the dashboard projects Respondida for the recovered REQ. Browser runtime displayed «Ya respondiste», the separate portal status, and the indicated 2026-11-20 date for `REQ000008122135`. Restored interval 15; monitor idle. No synthetic Teams send or full monitor run was invoked for recovery. Native browser MCP was unavailable; a local installed Playwright browser performed the read-only visual check instead.
