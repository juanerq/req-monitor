# Backups (Copias de seguridad)
Objective: encrypted, restorable backups of all app data with local history/retention/schedule and optional Google Drive destination.
Branch: feat/backups (from feat/multiple-portal-accounts). Delivery: ask-on-risk. Runner: `node --import tsx --test`, `pnpm typecheck && pnpm build`.

## Specs
- S1: Generate backups manually. "Permitir generar respaldos manualmente."
- S2: Scheduled backups with configurable frequency. "Permitir programar respaldos automáticos, configurando su frecuencia."
- S3: Show date/time of last successful backup. "Mostrar la fecha y hora del último respaldo exitoso."
- S4: Backup history with status. "Permitir consultar el historial de respaldos y su estado."
- S5: Restore from a backup. "Implementar un mecanismo para restaurar la información desde una copia de seguridad."
- S6: Validate integrity and compatibility before restoring. "Validar la integridad y compatibilidad del respaldo antes de restaurarlo."
- S7: Preventive backup before any restore. "Generar un respaldo preventivo antes de realizar una restauración."
- S8: Configurable retention. "Evitar la acumulación innecesaria de copias antiguas mediante una política de retención configurable."
- S9: Sensitive data never stored or sent unencrypted. "evitar almacenar o enviar credenciales sin cifrar."
- S10: Forward compatibility. "Contemplar futuros cambios en la estructura de los datos sin perder compatibilidad con respaldos anteriores, cuando sea posible."
- S11: UI section "Copias de seguridad" inside settings; destination config, automatic on/off, manual backup, restore; integrations optional. "Las integraciones externas deben ser opcionales y fáciles de configurar."
- S12: Tests proving recovery "incluso si se pierde por completo el almacenamiento original de la aplicación."
- S13: Destination chosen by the user: Google Drive ("Mejor por drive ya que no tengo mas servidores"); no email, no OneDrive; no new dependencies.

## Tasks
- T1 (S1,S6,S9,S10,S12) core: archive, AES-256-GCM, manifest, validation, restore — inline — pending
- T2 (S2,S3,S4,S7,S8) history, retention, scheduler, preventive backup — inline — pending
- T3 (S1-S6,S8) API endpoints and download/upload — inline — pending
- T4 (S11) UI dialog — inline — pending
- T5 (S13) Google Drive destination (device flow, upload, retention) — inline — pending
- T6 (S12) total-loss end-to-end test, README — inline — pending

## Log
- L1 (2026-12-01): Necesito implementar un sistema de respaldo de información para la aplicación de gestión de recursos de My Assistant. [...] Crea un apartado llamado Copias de seguridad dentro de la configuración de la aplicación. [...] Divide la implementación en tareas pequeñas y realiza pruebas que permitan comprobar que la información puede recuperarse correctamente, incluso si se pierde por completo el almacenamiento original de la aplicación.
- L2 (2026-12-01): "Mejor por drive ya que no tengo mas servidores"
- Design: data = reqs file, settings.json, artifacts (minus monitor.log/progress), whole auth dir (sessions, accounts, routing). Backup config (key, schedule, Drive tokens) lives in backups/config.json (0600) and is NOT inside archives.
