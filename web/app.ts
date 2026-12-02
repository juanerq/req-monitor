import { operationsReviewerName } from "../operations-reviewer.js";
import staticAnalysisScript from "../userscripts/static-analysis-req.user.js?raw";
import ssdScript from "../userscripts/ssd-code-req.user.js?raw";

const document: any = globalThis.document;
declare const agGrid: any;

type StoredAttachment = { name?: string | null; size?: string | null; url?: string | null };
type StoredResult = {
  req: string;
  status?: string | null;
  conversationStatus?: string | null;
  comments?: Array<{ author?: string | null; date?: string | null; text?: string | null; isResponse?: boolean;
    attachments?: StoredAttachment[] | null }> | null;
  attachments?: StoredAttachment[] | null;
  closureOutcome?: "approved" | "needs_correction" | "unknown" | null;
  latestOperationsComment?: { author: string; date: string | null; text: string } | null;
  title?: string | null;
  description?: string | null;
  instructions?: string | null;
  projectName?: string | null;
  microservices?: string[] | null;
  checkedAt?: string | null;
  detailUrl?: string | null;
  pullRequestUrls?: string[] | null;
  error?: string | null;
  refreshError?: { message: string; at?: string | null } | null;
  activeDeadline?: { dueAt?: string | null } | null;
  statedDeadlineDate?: string | null;
  estimatedDeadlineDate?: string | null;
  deadlineOrderKnown?: boolean;
  requestDetails?: Record<string, string | null> | null;
  requester?: string | null;
  requesterUserId?: string | null;
  requesterEmail?: string | null;
  requesterPhone?: string | null;
  sentAt?: string | null;
  updatedAt?: string | null;
};

type DashboardPayload = {
  reqs: string[];
  results: StoredResult[];
  lockedReqs?: string[];
  projectOverrides?: Record<string, string>;
  monitor: {
    running: boolean;
    activeTask?: "monitor" | "query" | "auth" | null;
    selectedReqs?: string[] | null;
    startedAt?: string | null;
    finishedAt?: string | null;
    exitCode?: number | null;
    authRequired?: boolean;
  };
  progress?: { startedAt: string | null; items?: Record<string, string> } | null;
  schedule?: { allowed: boolean; reason?: string; intervalMinutes?: number } | null;
  settings?: { allowOutsideHoursRuns?: boolean; intervalMinutes?: number; teamsWebhook?: { count: number } };
  auth?: { localSessionAvailable?: boolean; username?: string | null; accounts?: string[] };
  sharedReqs?: Array<{ req: string; owner: string; result: StoredResult | null }>;
  sharedWith?: Record<string, string[]>;
};

type DashboardState = {
  dashboard: DashboardPayload | null;
  resultsByReq: Map<string, StoredResult>;
  accessPromptedRun: string | null;
  alertedMonitorRun: string | null;
  outsideHoursSaving: boolean;
  runRequestPending: boolean;
  runKind: "all" | "selected" | null;
  monitorUnavailable: boolean;
  queryPendingReq: string | null;
};

const state: DashboardState = {
  dashboard: null, resultsByReq: new Map<string, StoredResult>(),
  accessPromptedRun: null, alertedMonitorRun: null,
  outsideHoursSaving: false,
  runRequestPending: false,
  runKind: null,
  monitorUnavailable: false,
  queryPendingReq: null,
};
let dashboardRequestSequence = 0;
let queryResultReq: string | undefined;
let multiuser = false;
let appUsername = "";
let progressPollTimer: number | null = null;
let toastTimeout: number | null = null;
let gridApi: any = null;
const dateSortDirections = new Map<string, "asc" | "desc">();
let activeDateSortControl = "date";

const elements = {
  list: document.querySelector("#req-grid"),
  empty: document.querySelector("#empty-state"),
  run: document.querySelector("#run-button"),
  runAll: document.querySelector("#run-all-button"),
  selectionCount: document.querySelector("#selection-count"),
  selectionBar: document.querySelector("#selection-bar"),
  clearSelection: document.querySelector("#clear-selection-button"),
  addForm: document.querySelector("#add-form"),
  queryForm: document.querySelector("#query-form"),
  queryResult: document.querySelector("#query-result"),
  detailsDialog: document.querySelector("#req-details-dialog"),
  detailsContent: document.querySelector("#req-details-content"),
  filterCount: document.querySelector("#filter-count"),
  clearFilters: document.querySelector("#clear-filters-button"),
  tableFilters: Object.fromEntries(["project", "microservice", "type", "blocked", "reviewedDate", "createdDate"]
    .map((field) => [field, document.querySelector(`#filter-${field === "reviewedDate" ? "reviewed-date" : field === "createdDate" ? "created-date" : field}`)])),
  filterOptions: Object.fromEntries(["project", "microservice", "type"]
    .map((field) => [field, document.querySelector(`#filter-${field}-options`)])),
  sortDate: document.querySelector("#sort-date"),
  liveProgress: document.querySelector("#live-progress"),
  credentialsButton: document.querySelector("#credentials-button"),
  credentialsDialog: document.querySelector("#credentials-dialog"),
  credentialsForm: document.querySelector("#credentials-form"),
  toast: document.querySelector("#toast"),
  createReqButton: document.querySelector("#create-req-button"),
  createReqDialog: document.querySelector("#create-req-dialog"),
  createReqChoices: document.querySelector("#create-req-choices"),
  staticAnalysisGuide: document.querySelector("#static-analysis-guide"),
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? escapeHtml(url.href) : "#";
  } catch {
    return "#";
  }
}

const actionIcons = {
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0V5"/>',
  details: '<path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6Z"/><circle cx="12" cy="12" r="2.5"/>',
  query: '<path d="M20 11a8 8 0 0 0-14-4L4 9m0-5v5h5M4 13a8 8 0 0 0 14 4l2-2m0 5v-5h-5"/>',
  delete: '<path d="M4 7h16M10 4h4M6 7l1 13h10l1-13M10 11v6m4-6v6"/>',
  portal: '<path d="M13 5h6v6m0-6-9 9m9-1v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  warning: '<path d="M12 4 3 20h18L12 4Z"/><path d="M12 10v4m0 3h.01"/>',
  grip: '<path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01" stroke-width="3"/>',
};

function actionIcon(name) {
  return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${actionIcons[name]}</svg>`;
}

function setLoading(button, loading) {
  button?.setAttribute?.("aria-busy", String(loading));
}

function statusClass(status) {
  return {
    "Pendiente de respuesta": "pending",
    Respondida: "answered",
    "En validación": "validation",
    Finalizada: "finished",
  }[status] || "";
}

function formatDate(value) {
  if (!value) return "Sin revisión";
  const date = new Date(typeof value === "string" ? value.replace(" at ", " ") : value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" });
}

function formatActivityDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "Fecha no disponible";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date).map(({ type, value: part }) => [type, part]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

function statedDeadline(result, tableDateOnly = false) {
  if (result?.conversationStatus === "Finalizada") return "Plazo inactivo";
  const dateOnly = result?.statedDeadlineDate;
  if (typeof dateOnly === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) {
    const [year, month, day] = dateOnly.split("-");
    if (!result.deadlineOrderKnown) {
      return tableDateOnly ? dateOnly : `${day}/${month}/${year} (vigencia sin confirmar; sin hora)`;
    }
    if (result.conversationStatus === "Pendiente de respuesta" || result.conversationStatus === "En validación") {
      return tableDateOnly ? dateOnly : `${day}/${month}/${year} (sin hora)`;
    }
  }
  if (result && result.conversationStatus !== "Pendiente de respuesta" && result.conversationStatus !== "En validación") {
    return "Plazo inactivo";
  }
  const dueAt = result?.activeDeadline?.dueAt;
  if (!dueAt || Number.isNaN(new Date(dueAt).valueOf())) {
    const estimate = result?.estimatedDeadlineDate;
    if (typeof estimate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(estimate)) {
      if (tableDateOnly) return `Estimado: ${estimate} (3 días hábiles)`;
      const [year, month, day] = estimate.split("-");
      return `${day}/${month}/${year} (estimado: 3 días hábiles)`;
    }
    return "Sin plazo indicado";
  }
  if (tableDateOnly) return formatActivityDate(dueAt);
  return new Intl.DateTimeFormat("es-CO", {
    timeZone: "America/Bogota", day: "numeric", month: "numeric", year: "numeric",
    ...(tableDateOnly ? {} : { hour: "numeric", minute: "2-digit", hourCycle: "h12" }),
  }).format(new Date(dueAt));
}

function deadlineSignal(result, now = Date.now()) {
  const dateOnly = result?.statedDeadlineDate;
  if (result?.deadlineOrderKnown === false && typeof dateOnly === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) {
    const nextDay = Date.parse(`${dateOnly}T00:00:00-05:00`) + 24 * 60 * 60 * 1000;
    return Number.isFinite(nextDay) && now >= nextDay ? "date-past-unconfirmed" : null;
  }
  if (result?.conversationStatus !== "Pendiente de respuesta") return null;
  const dueAt = result.activeDeadline?.dueAt;
  if (!dueAt && result.deadlineOrderKnown === true && dateOnly === colombiaDate(now)) return "today";
  if (!dueAt || !Number.isFinite(Date.parse(dueAt))) return null;
  const remaining = Date.parse(dueAt) - now;
  if (remaining <= 0) return "overdue";
  return remaining <= 24 * 60 * 60 * 1000 ? "near" : null;
}

function parseCommentTimestamp(value) {
  const months = { ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5, jul: 6, ago: 7, sep: 8, oct: 9, nov: 10, dic: 11 };
  const slash = value?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}),\s*(\d{1,2}):(\d{2})\s*([ap])\.\s*m\.$/i);
  const match = value?.match(/^(\d{1,2})\s+([a-záéíóú]+)\s+(\d{4}),\s*(\d{1,2}):(\d{2})$/i);
  if (!slash && !match) return null;
  const month = slash ? Number(slash[2]) - 1 : months[match[2].slice(0, 3).toLowerCase()];
  const day = Number(slash?.[1] ?? match[1]);
  const year = Number(slash?.[3] ?? match[3]);
  const minute = Number(slash?.[5] ?? match[5]);
  let hour = Number(slash?.[4] ?? match[4]);
  if (slash) hour = hour % 12 + (slash[6].toLowerCase() === "p" ? 12 : 0);
  const time = Date.UTC(year, month, day, hour, minute);
  const parsed = new Date(time);
  if (month === undefined || month < 0 || month > 11 || parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month ||
    parsed.getUTCDate() !== day || hour > 23 || minute > 59 || (slash && (Number(slash[4]) < 1 || Number(slash[4]) > 12))) return null;
  return { time, value: `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}` };
}

function latestRequesterReplyTime(result) {
  const comments = Array.isArray(result?.comments) ? result.comments : [];
  const requester = result?.requester?.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!requester) return "Fecha no disponible";
  const replies = comments.filter((comment) => comment?.isResponse === false &&
    comment.author?.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase() === requester);
  if (!replies.length) return "Sin respuesta registrada";
  const dated = replies.map((comment) => parseCommentTimestamp(comment.date));
  if (dated.some((entry) => !entry)) return "Fecha no disponible";
  return dated.reduce((latest, entry) => entry.time > latest.time ? entry : latest).value;
}

function latestOperationsReplyTime(result) {
  if (!result?.latestOperationsComment) return "Sin respuesta registrada";
  return parseCommentTimestamp(result.latestOperationsComment.date)?.value ?? "Fecha no disponible";
}

function mostRecentReply(result, requesterLabel, operationsLabel) {
  const requesterTime = sortTimestamp(requesterLabel);
  const operationsTime = sortTimestamp(operationsLabel);
  if (!requesterTime && !operationsTime) return { time: 0, label: "Sin respuesta con fecha", author: null };
  return operationsTime >= requesterTime
    ? { time: operationsTime, label: operationsLabel, author: operationsReviewerName(result?.latestOperationsComment) }
    : { time: requesterTime, label: requesterLabel, author: result?.requester ?? null };
}

function normalizeReq(value) {
  return value.trim().toUpperCase();
}

function parseReqList(value) {
  return [...new Set(value.split(/[\s,;]+/).map(normalizeReq).filter(Boolean))];
}

function fileType(name) {
  const extension = String(name).split(".").pop();
  return extension && extension !== name ? extension.toUpperCase().slice(0, 5) : "FILE";
}

function attachmentsWithDates(result, attachments) {
  const dates = new Map();
  for (const comment of result.comments || []) {
    for (const attachment of comment.attachments || []) {
      const key = attachment.url || attachment.name;
      if (!dates.has(key)) dates.set(key, comment.date);
    }
  }
  return attachments.map((attachment) => ({
    ...attachment,
    uploadedAt: dates.get(attachment.url || attachment.name) || null,
  }));
}

function toast(message) {
  const dialogs = document.querySelectorAll?.("dialog[open]");
  const activeDialog = dialogs?.length
    ? [...dialogs].find((dialog) => dialog.contains(document.activeElement)) ?? dialogs[dialogs.length - 1]
    : null;
  if (activeDialog) activeDialog.append(elements.toast);
  else document.body?.append(elements.toast);
  elements.toast.textContent = message;
  elements.toast.classList.add("visible");
  if (toastTimeout !== null) window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => elements.toast.classList.remove("visible"), 3500);
}

async function copyReq(req) {
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(req);
      copied = true;
    }
  } catch { /* Fall back for browsers without clipboard permission. */ }
  if (!copied && typeof document.execCommand === "function") {
    const source = document.createElement("textarea");
    const previousFocus = document.activeElement;
    source.className = "clipboard-source";
    source.value = req;
    document.body.append(source);
    source.select();
    try { copied = document.execCommand("copy"); } catch { /* Report the failure below. */ }
    finally {
      source.remove();
      previousFocus?.focus?.();
    }
  }
  toast(copied ? `${req} copiada al portapapeles` : `No se pudo copiar ${req}. Revisá los permisos del navegador.`);
}

function isAccessError(message) {
  const text = String(message ?? "").trim();
  return /(?:^|[\r\n])(?:Error: |REQ\d+: )?La sesión expiró\.(?:[\r\n]|$)/i.test(text) ||
    /(?:^|[\r\n])(?:Error: )?No existe [^\r\n]+\. Ejecuta: pnpm run auth(?:[\r\n]|$)/i.test(text) ||
    /^(?:No existe sesión MiAsistencia360|Sesión MiAsistencia360 expirada); usa Acceso$/i.test(text);
}

function isPopoverOpen(element) {
  try { return Boolean(element?.matches?.(":popover-open")); } catch { return false; }
}

function openCredentialsDialog() {
  if (isPopoverOpen(elements.credentialsDialog)) return;
  elements.credentialsDialog.showPopover({ source: elements.credentialsButton });
}

function handleAccessError(message) {
  if (!isAccessError(message)) return false;
  openCredentialsDialog();
  toast("Renová el acceso a MiAsistencia360 para continuar");
  return true;
}

/** Short, readable text for the table; the full diagnostic stays available in the details. */
function friendlyError(message) {
  const technical = String(message ?? "").trim();
  if (!technical) return { short: "", technical: "" };
  if (isAccessError(technical)) return { short: "Sesión vencida", technical };
  if (/\bTimeout \d+\s*ms exceeded\b/i.test(technical)) return { short: "Tiempo de espera agotado", technical };
  const looksTechnical = technical.includes("\n") || technical.length > 90 ||
    /Call log|locator\.|page\.\w+:|browserContext\.|\bat \S+:\d+|ERR_|ECONN|Error:/i.test(technical);
  return { short: looksTechnical ? "No se pudo consultar la REQ" : technical, technical };
}

function webError(message) {
  return friendlyError(message).short;
}

/** The problem a saved result carries: a failed query row or a stale row whose refresh failed. */
function resultProblem(result) {
  const stale = Boolean(result?.refreshError);
  const source = stale ? result.refreshError.message : result?.error;
  if (typeof source !== "string" || !source.trim()) return null;
  return { ...friendlyError(source), stale, at: stale ? result.refreshError.at ?? null : result?.checkedAt ?? null };
}

function errorMessage(error: unknown): string {
  return error && typeof error === "object" && "message" in error
    ? String(error.message) : String(error);
}

async function api<T = unknown>(url: string, options: { method?: string; body?: string; headers?: Record<string, string> } = {}): Promise<T> {
  const headers = { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers };
  const response = await fetch(url, { ...options, headers });
  const body = await response.json().catch(() => ({}));
  if (multiuser && appUsername && response.status === 401 && url !== "/api/session") window.location.reload();
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body as T;
}

/** Maps only states the server really reports; the tone drives both the shape and the color of the dot. */
function monitorIndicator(monitor, schedule) {
  if (monitor?.activeTask === "query") return { tone: "running", label: "Consultando REQ" };
  if (monitor?.activeTask === "monitor") return { tone: "running", label: "Monitor en revisión" };
  if (monitor?.activeTask === "auth") return { tone: "running", label: "Renovando sesión" };
  if (monitor?.authRequired) return { tone: "error", label: "Sesión vencida" };
  if (monitor && monitor.running === false && typeof monitor.exitCode === "number" && monitor.exitCode !== 0) {
    return { tone: "error", label: "Revisión con errores" };
  }
  if (schedule?.allowed) {
    return { tone: "ready", label: schedule.reason === "fuera de horario habilitado" ? "Fuera de horario habilitado" : "Monitor activo" };
  }
  if (schedule && schedule.allowed === false) return { tone: "off", label: "Fuera de horario" };
  return { tone: "unknown", label: "Estado desconocido" };
}

function setMonitorIndicator({ tone, label }) {
  document.querySelector("#monitor-label").textContent = label;
  document.querySelector("#status-dot").className = `status-dot ${tone}`;
}

function markMonitorUnavailable() {
  state.monitorUnavailable = true;
  setMonitorIndicator({ tone: "error", label: "Monitor no disponible" });
}

function updateMonitor(monitor, schedule, progress, reqs) {
  const busy = Boolean(monitor.activeTask);
  state.monitorUnavailable = false;
  setMonitorIndicator(monitorIndicator(monitor, schedule));
  const currentProgress = monitor?.running && progress?.startedAt === monitor.startedAt;
  const runReqs = monitor.selectedReqs ?? reqs;
  const analyzed = currentProgress ? runReqs.filter((req) => progress?.items?.[req] === "success").length : 0;
  const activeReq = currentProgress ? runReqs.find((req) => progress?.items?.[req] === "running") : null;
  const monitorTime = currentProgress
    ? `Analizadas ${analyzed} de ${runReqs.length}${activeReq ? ` · Ahora: ${activeReq}` : ""}`
    : !busy && schedule && !schedule.allowed
      ? schedule.reason
      : "";
  const lastReview = monitor.finishedAt
    ? `Última revisión del monitor: ${formatActivityDate(monitor.finishedAt)}` : "Aún sin ejecución registrada";
  const timeElement = document.querySelector("#monitor-time");
  const timeLabel = monitorTime ? `${monitorTime} · ${lastReview}` : lastReview;
  if (timeElement.textContent !== timeLabel) timeElement.textContent = timeLabel;
  updateRunSelection();
  elements.queryForm.querySelector("button").disabled = busy || Boolean(state.queryPendingReq);
}

function selectedReqs() {
  const selected = new Set(gridApi?.getSelectedRows?.().map((row) => row.req) ?? []);
  return eligibleDashboardReqs().filter((req) => selected.has(req));
}

function eligibleDashboardReqs() {
  const locked = new Set(state.dashboard?.lockedReqs ?? []);
  return state.dashboard?.reqs.filter((req) => !locked.has(req)) ?? [];
}

function setRunLabel(button, text) {
  const label = button.querySelector?.(".run-label");
  if (label) label.textContent = text; else button.textContent = text;
}

function updateRunSelection() {
  const count = selectedReqs().length;
  const total = eligibleDashboardReqs().length;
  const monitor = state.dashboard?.monitor;
  const unavailable = Boolean(monitor?.activeTask) || state.dashboard?.schedule?.allowed === false || state.runRequestPending;
  const monitorRunning = monitor?.activeTask === "monitor" || monitor?.running === true;
  // The loading mark belongs only to the action this browser started, and ends with the run.
  if (!state.runRequestPending && !monitorRunning) state.runKind = null;
  // The selection area keeps its size and place; it only becomes visible when something is selected.
  elements.selectionBar?.setAttribute?.("data-active", String(count > 0));
  elements.selectionCount.textContent = count ? `${count} ${count === 1 ? "seleccionada" : "seleccionadas"}` : "";
  elements.run.disabled = !count || unavailable;
  setRunLabel(elements.run, count ? `Ejecutar selección (${count})` : "Ejecutar selección");
  elements.run.title = count
    ? `Ejecuta solo las ${count} REQ seleccionadas, aunque haya filtros aplicados.`
    : "Marca REQ en la tabla para ejecutar solo esas.";
  elements.runAll.disabled = !gridApi || !total || unavailable;
  setRunLabel(elements.runAll, total ? `Ejecutar todas (${total})` : "Ejecutar todas");
  elements.runAll.title = total
    ? `Ejecuta las ${total} REQ monitoreadas y desbloqueadas, sin importar los filtros ni la selección.`
    : state.dashboard?.reqs.length ? "Todas las REQ están bloqueadas." : "No hay REQ monitoreadas.";
  setLoading(elements.run, state.runKind === "selected");
  setLoading(elements.runAll, state.runKind === "all");
}

async function runManualMonitor(reqs, kind: "all" | "selected" = "selected") {
  if (!reqs.length) { toast("Seleccioná al menos una REQ"); return; }
  if (state.runRequestPending || state.dashboard?.monitor?.activeTask || state.dashboard?.schedule?.allowed === false) return;
  state.runRequestPending = true;
  state.runKind = kind;
  updateRunSelection();
  try {
    await api("/api/monitor/run", { method: "POST", body: JSON.stringify({ reqs }) });
    await loadDashboard();
    toast("Monitor iniciado");
  } catch (error) { state.runKind = null; toast(errorMessage(error)); }
  finally { state.runRequestPending = false; updateRunSelection(); }
}

/** Runs every monitored, unblocked REQ without touching the table selection or its filters. */
async function runAllReqs() {
  const reqs = eligibleDashboardReqs();
  if (!gridApi || !reqs.length) return;
  await runManualMonitor(reqs, "all");
}

function portalStatusLabel(result) {
  return result?.status?.trim() ? result.status : "Estado no disponible";
}

function portalStatusTone(result) {
  const status = result?.status?.trim().toLowerCase();
  if (!status) return "unavailable";
  if (result?.conversationStatus === "Finalizada" && result?.closureOutcome === "needs_correction") return "warning";
  if (result?.conversationStatus === "Finalizada" && result?.closureOutcome !== "approved") return "neutral";
  if (/^(pendiente|pending)(\b|$)/.test(status)) return "warning";
  if (/^(rechazad[oa]|rejected|cancelad[oa]|cancelled)(\b|$)/.test(status)) return "danger";
  if (/^(finalizad[oa]|completad[oa]|completed|closed|cerrad[oa])(\b|$)/.test(status)) return "success";
  if (/^(en curso|in progress|asignad[oa]|assigned)(\b|$)/.test(status)) return "info";
  return "neutral";
}

function closureLabel(result) {
  if (result?.conversationStatus !== "Finalizada") return null;
  if (result.closureOutcome === "approved") return "Cierre aprobado";
  if (result.closureOutcome === "needs_correction") return "Cerrada con observaciones";
  return "Cierre sin resultado claro";
}

function closureBadge(result) {
  const label = closureLabel(result);
  if (!label) return "";
  const tone = result.closureOutcome === "approved" ? "success" :
    result.closureOutcome === "needs_correction" ? "warning" : "neutral";
  return `<span class="badge closure-outcome ${tone}">${escapeHtml(label)}</span>`;
}

function updateFilterCount(total, shown) {
  // When the table is narrowed, say what "Ejecutar todas" will still include.
  if (elements.filterCount) {
    elements.filterCount.textContent = `Mostrando ${shown} de ${total}${shown < total ? " · «Ejecutar todas» ignora los filtros" : ""}`;
  }
}

function sortTimestamp(value) {
  if (!value) return 0;
  const local = parseCommentTimestamp(value);
  if (local) return local.time;
  const portalTime = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value);
  const iso = portalTime ? Date.parse(`${value.replace(" ", "T")}-05:00`) :
    /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value) ? Date.parse(value) : NaN;
  return Number.isFinite(iso) ? iso : 0;
}

function colombiaDate(timestamp) {
  if (!timestamp) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(timestamp)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function compareDateSort(a, b, _first, _second, descending) {
  if (!a || !b) return a === b ? 0 : (a ? -1 : 1) * (descending ? -1 : 1);
  return a - b;
}

const dateSortFields = ["sentAt", "requesterReply", "operationsReply", "checkedAt", "deadline", "activity"];

const triageLabels = { pending: "Pendientes de respuesta", recent: "Respuesta reciente", due: "Plazos en riesgo" };
const filterLabels = {
  search: "Buscar", conversation: "Conversación", portal: "Portal", project: "Proyecto",
  latestReq: "Última REQ por microservicio y tipo",
  microservice: "Microservicio", req: "REQ", type: "Tipo de REQ", status: "Estado del portal",
  blocked: "REQ bloqueadas", reviewedDate: "Fecha de revisión", createdDate: "Fecha de creación",
};
const primaryFilters = {
  search: document.querySelector("#filter-search"),
  conversation: document.querySelector("#filter-conversation"),
  portal: document.querySelector("#filter-portal"),
};
let selectedTriage = "all";
const latestReqFilter = document.querySelector("#filter-latest-req") as HTMLInputElement | null;

function matchesTriage(data, group, now = Date.now()) {
  if (group === "pending") return data.conversationStatus === "Pendiente de respuesta";
  if (group === "due") return dueSoon(data.deadlineSignal) || data.deadlineSignal === "overdue";
  if (group === "recent") {
    const time = data.activity.time;
    return time > 0 && time <= now && now - time <= 7 * 24 * 60 * 60 * 1000;
  }
  return true;
}

function renderTriage(rows) {
  const now = Date.now();
  for (const button of document.querySelectorAll?.("[data-triage]") ?? []) {
    const group = button.dataset.triage;
    button.querySelector("output").textContent = String(rows.filter((row) => matchesTriage(row, group, now)).length);
  }
  for (const [field, property] of [["conversation", "conversationStatus"], ["portal", "status"]] as const) {
    const input = primaryFilters[field];
    if (!input?.options) continue;
    const selected = input.value;
    const values = [...new Set<string>(rows.map((row) => row[property]))];
    if (selected && !values.includes(selected)) values.push(selected);
    values.sort((a, b) => a.localeCompare(b, "es-CO"));
    const options = values.map((value) => `<option>${escapeHtml(value)}</option>`).join("");
    const markup = `<option value="">${field === "portal" ? "Todo estado del portal" : "Toda conversación"}</option>${options}`;
    if (input.dataset.options !== markup) {
      input.innerHTML = markup;
      input.dataset.options = markup;
      input.value = selected;
    }
  }
}

// --- Personal view: which quick filters and summary indicators are shown, and in what order. ---
const viewFilterDefs = [
  { id: "conversation", label: "Conversación" }, { id: "portal", label: "Estado del portal" },
  { id: "type", label: "Tipo de REQ" }, { id: "project", label: "Proyecto" },
  { id: "microservice", label: "Microservicio" }, { id: "blocked", label: "REQ bloqueadas" },
  { id: "reviewedDate", label: "Fecha de revisión" }, { id: "createdDate", label: "Fecha de creación" },
];
const viewIndicatorDefs = [
  { id: "all", label: "Total monitoreadas" }, { id: "pending", label: "Pendientes de respuesta" },
  { id: "recent", label: "Respuesta reciente" }, { id: "due", label: "Plazos en riesgo" },
];
const VIEW_PREFS_KEY = "req-monitor:view:v1";

function defaultViewPrefs() {
  return {
    filterOrder: viewFilterDefs.map(({ id }) => id),
    pinnedFilters: ["conversation", "portal", "type"],
    indicatorOrder: viewIndicatorDefs.map(({ id }) => id),
    visibleIndicators: viewIndicatorDefs.map(({ id }) => id),
  };
}

/** Accepts only known ids, drops duplicates and appends anything missing, so stale storage never breaks the view. */
function normalizeViewPrefs(raw: any) {
  const defaults = defaultViewPrefs();
  const list = (value: unknown, known: string[]) =>
    Array.isArray(value) ? [...new Set(value.filter((id) => typeof id === "string" && known.includes(id)))] : null;
  const order = (value: unknown, known: string[]) => {
    const kept = list(value, known) ?? [];
    return [...kept, ...known.filter((id) => !kept.includes(id))];
  };
  const filterIds = viewFilterDefs.map(({ id }) => id);
  const indicatorIds = viewIndicatorDefs.map(({ id }) => id);
  return {
    filterOrder: order(raw?.filterOrder, filterIds),
    pinnedFilters: list(raw?.pinnedFilters, filterIds) ?? defaults.pinnedFilters,
    indicatorOrder: order(raw?.indicatorOrder, indicatorIds),
    visibleIndicators: list(raw?.visibleIndicators, indicatorIds) ?? defaults.visibleIndicators,
  };
}

let viewPrefs = defaultViewPrefs();

function loadViewPrefs() {
  try {
    const stored = localStorage.getItem(VIEW_PREFS_KEY);
    const prefs = normalizeViewPrefs(JSON.parse(stored ?? "null"));
    // Preferences that still name a removed filter are rewritten once, so nothing stale lingers.
    if (stored !== null && stored !== JSON.stringify(prefs)) localStorage.setItem(VIEW_PREFS_KEY, JSON.stringify(prefs));
    return prefs;
  } catch { return defaultViewPrefs(); }
}

function saveViewPrefs() {
  try { localStorage.setItem(VIEW_PREFS_KEY, JSON.stringify(viewPrefs)); }
  catch { /* The view keeps working for this page when browser storage is unavailable. */ }
}

function resetViewPrefs() {
  viewPrefs = defaultViewPrefs();
  try { localStorage.removeItem(VIEW_PREFS_KEY); } catch { /* Same as above. */ }
}

/** Pinned filters live in the main bar in the chosen order; the rest stay in the advanced filters. */
function applyViewLayout() {
  const quick = document.querySelector("#quick-filters");
  const advanced = document.querySelector("#advanced-filter-list");
  const anchor = document.querySelector("#advanced-sort-control");
  if (!quick?.append || !advanced?.insertBefore) return;
  closeSearchOptions();
  const item = (id: string) => document.querySelector(`[data-filter-item="${id}"]`);
  for (const id of viewPrefs.filterOrder) {
    const element = item(id);
    if (!element) continue;
    const pinned = viewPrefs.pinnedFilters.includes(id);
    if (pinned) quick.append(element); else advanced.insertBefore(element, anchor);
    element.dataset.pinned = String(pinned);
    const input = element.querySelector('input[type="search"]');
    if (input) {
      input.dataset.placeholder ??= input.getAttribute("placeholder") ?? "";
      input.setAttribute("placeholder", pinned
        ? viewFilterDefs.find((def) => def.id === id)?.label.replace(/ \(.*\)$/, "") ?? "" : input.dataset.placeholder);
    }
  }
}

function applyIndicatorLayout() {
  const strip = document.querySelector(".triage-strip");
  if (!strip?.append) return;
  let visible = 0;
  for (const id of viewPrefs.indicatorOrder) {
    const button = strip.querySelector(`[data-triage="${id}"]`);
    if (!button) continue;
    const shown = viewPrefs.visibleIndicators.includes(id);
    button.hidden = !shown;
    if (shown) visible++;
    strip.append(button);
  }
  strip.hidden = visible === 0;
  strip.style?.setProperty?.("--triage-columns", String(Math.max(visible, 1)));
}

const viewGroups = {
  filter: { defs: viewFilterDefs, order: "filterOrder", active: "pinnedFilters", apply: applyViewLayout },
  indicator: { defs: viewIndicatorDefs, order: "indicatorOrder", active: "visibleIndicators", apply: applyIndicatorLayout },
} as const;
type ViewKind = keyof typeof viewGroups;

function viewRow(kind: ViewKind, def: { id: string; label: string }, active: boolean) {
  const row = document.createElement("li");
  row.dataset.viewId = def.id;
  const handle = document.createElement("button");
  handle.type = "button";
  handle.className = "view-handle";
  handle.draggable = true;
  handle.setAttribute("aria-label", `Reordenar ${def.label}`);
  handle.setAttribute("aria-haspopup", "dialog");
  handle.title = `Reordenar ${def.label}`;
  handle.innerHTML = actionIcon("grip");
  const name = document.createElement("label");
  name.className = "view-name";
  name.textContent = def.label;
  const toggle = document.createElement("input");
  toggle.id = `view-${kind}-${def.id}`;
  toggle.type = "checkbox";
  toggle.setAttribute("role", "switch");
  toggle.setAttribute("aria-describedby", `view-${kind}-hint`);
  toggle.checked = active;
  name.htmlFor = toggle.id;
  const control = document.createElement("span");
  control.className = "switch";
  const track = document.createElement("span");
  track.className = "switch-track";
  track.setAttribute("aria-hidden", "true");
  control.append(toggle, track);
  row.append(handle, name, control);
  return row;
}

function updateViewCount(kind: ViewKind) {
  const group = viewGroups[kind];
  const count = document.querySelector(`#view-${kind}-count`);
  count.textContent = `${viewPrefs[group.active].length} de ${group.defs.length}`;
}

function renderViewDialog() {
  for (const kind of ["filter", "indicator"] as const) {
    const group = viewGroups[kind];
    const list = document.querySelector(`#view-${kind}-list`);
    if (!list?.replaceChildren) continue;
    list.replaceChildren(...viewPrefs[group.order].map((id) =>
      viewRow(kind, group.defs.find((def) => def.id === id)!, viewPrefs[group.active].includes(id))));
    updateViewCount(kind);
  }
}

function moveViewRow(kind: ViewKind, row: HTMLElement, to: number) {
  const group = viewGroups[kind];
  const order = viewPrefs[group.order];
  const id = row.dataset.viewId!;
  const from = order.indexOf(id);
  const list = row.parentElement;
  if (!list || from < 0 || !Number.isInteger(to) || to < 0 || to >= order.length || from === to) return;
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, id);
  viewPrefs[group.order] = next;
  saveViewPrefs();
  group.apply();
  list.insertBefore(row, list.children[to + (from < to ? 1 : 0)] ?? null);
  row.querySelector<HTMLButtonElement>(".view-handle")?.focus();
  const label = group.defs.find((def) => def.id === id)?.label ?? id;
  document.querySelector("#view-status").textContent = `${label}: de la posición ${from + 1} a la ${to + 1} de ${order.length}.`;
}

function renderFilterChips() {
  const container = document.querySelector("#active-filters");
  if (!container?.dataset) return;
  const filters = Object.entries({ ...primaryFilters, ...elements.tableFilters })
    .flatMap(([key, input]: [string, any]) => {
      if (!input?.value || input.value === "all") return [];
      return [[key, filterLabels[key], input.selectedOptions?.[0]?.textContent || input.value]];
    });
  if (latestReqFilter?.checked) filters.push(["latestReq", "Última REQ por microservicio y tipo", ""]);
  if (selectedTriage !== "all") filters.unshift(["triage", triageLabels[selectedTriage], ""]);
  // Clearing only makes sense when something is applied, wherever its control currently lives.
  if (elements.clearFilters) elements.clearFilters.hidden = filters.length === 0;
  const hiddenCount = filters.filter(([key]) => key === "latestReq" ||
    document.querySelector(`[data-filter-item="${key}"]`)?.closest?.("#advanced-filter-list")).length;
  const badge = document.querySelector("#advanced-count");
  if (badge) {
    badge.hidden = hiddenCount === 0;
    badge.textContent = String(hiddenCount);
    badge.setAttribute?.("aria-label", `${hiddenCount} ${hiddenCount === 1 ? "filtro aplicado" : "filtros aplicados"}`);
  }
  const markup = filters.map(([key, label, value]) =>
    `<button type="button" class="filter-chip" data-remove-filter="${key}" aria-label="Quitar filtro: ${escapeHtml(label)}">${escapeHtml(label)}${value ? `: <span>${escapeHtml(value)}</span>` : ""}<b aria-hidden="true">×</b></button>`).join("");
  if (container.dataset.markup !== markup) {
    container.innerHTML = markup;
    container.dataset.markup = markup;
  }
  for (const button of document.querySelectorAll("[data-triage]")) {
    button.setAttribute("aria-pressed", String(button.dataset.triage === selectedTriage));
  }
}

function matchesTableFilters(data) {
  const filters = elements.tableFilters;
  const includes = (field, value) => String(value ?? "").toLocaleLowerCase("es-CO")
    .includes(String(filters[field]?.value ?? "").trim().toLocaleLowerCase("es-CO"));
  const blocked = filters.blocked?.value;
  const search = String(primaryFilters.search?.value ?? "").trim().toLocaleLowerCase("es-CO");
  return (!latestReqFilter?.checked || !data.supersededByCreationDate) &&
    (!search || [data.req, data.project, data.microservices].some((value) => String(value ?? "").toLocaleLowerCase("es-CO").includes(search))) &&
    (!primaryFilters.conversation?.value || primaryFilters.conversation.value === data.conversationStatus) &&
    (!primaryFilters.portal?.value || primaryFilters.portal.value === data.status) && matchesTriage(data, selectedTriage) &&
    includes("project", data.project) && includes("microservice", data.microservices) &&
    includes("type", data.requestType) &&
    (!filters.reviewedDate?.value || colombiaDate(data.dateSort.checkedAt) === filters.reviewedDate.value) &&
    (!filters.createdDate?.value || colombiaDate(data.dateSort.sentAt) === filters.createdDate.value) &&
    (blocked !== "only" || data.locked) && (blocked !== "hide" || !data.locked);
}

elements.tableFilters.reviewedDate.value = colombiaDate(Date.now());
let reviewDateFollowsToday = true;

const searchableFilterFields = ["project", "microservice", "type"];
const searchChoices: Record<string, string[]> = {};
const visibleSearchChoices: Record<string, string[]> = {};
let availableFilterRows = [];
let openSearchField: string | null = null;
let activeSearchIndex = -1;

function renderSearchOptions(field, query = "") {
  const list = elements.filterOptions[field];
  if (!list) return;
  const matches = (searchChoices[field] ?? []).filter((value) =>
    value.toLocaleLowerCase("es-CO").includes(query.trim().toLocaleLowerCase("es-CO")));
  visibleSearchChoices[field] = matches;
  list.innerHTML = matches.length ? matches.map((value, index) =>
    `<div id="filter-${field}-option-${index}" role="option" data-index="${index}" aria-selected="${value === elements.tableFilters[field]?.value}">${escapeHtml(value)}</div>`).join("") :
    '<div class="search-filter-empty">Sin coincidencias</div>';
}

function closeSearchOptions() {
  if (!openSearchField) return;
  const input = elements.tableFilters[openSearchField];
  elements.filterOptions[openSearchField].hidden = true;
  input.setAttribute("aria-expanded", "false");
  input.removeAttribute("aria-activedescendant");
  openSearchField = null;
  activeSearchIndex = -1;
}

function showSearchOptions(field) {
  if (openSearchField && openSearchField !== field) closeSearchOptions();
  const input = elements.tableFilters[field];
  renderSearchOptions(field, input.value);
  elements.filterOptions[field].hidden = false;
  input.setAttribute("aria-expanded", "true");
  openSearchField = field;
  activeSearchIndex = -1;
}

function updateFilterOptions(rows) {
  availableFilterRows = rows;
  const projectQuery = (elements.tableFilters.project?.value ?? "").trim().toLocaleLowerCase("es-CO");
  const projectRows = projectQuery ? rows.filter((row) =>
    row.project.toLocaleLowerCase("es-CO").includes(projectQuery)) : rows;
  const values: Record<string, string[]> = {
    project: rows.map((row) => row.project.replace(/ \(inferido\)$/, "")),
    microservice: projectRows.flatMap((row) => Array.isArray(row.result?.microservices)
      ? row.result.microservices.filter((name) => typeof name === "string" && name.trim()).map((name) => name.trim()) : []),
    type: projectRows.map((row) => row.requestType),
  };
  for (const [field, options] of Object.entries(values)) {
    searchChoices[field] = [...new Set(options.filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, "es-CO", { numeric: true }));
    renderSearchOptions(field, openSearchField === field ? elements.tableFilters[field].value : "");
  }
  if (openSearchField) {
    activeSearchIndex = -1;
    elements.tableFilters[openSearchField].removeAttribute("aria-activedescendant");
  }
}

const narrowGrid = globalThis.matchMedia?.("(max-width: 960px)");
const secondaryGridColumns = ["conversationStatus", "status", "deadline", "activity"];
function azurePrUrl(value: string): string | null {
  try {
    const pr = new URL(value);
    return pr.protocol === "https:" && !pr.username && !pr.password && !pr.port &&
      /^(?:dev\.azure\.com|[a-z0-9-]+\.visualstudio\.com)$/.test(pr.hostname) &&
      /\/pullrequest\/\d+\/?$/i.test(pr.pathname) ? pr.href : null;
  } catch { return null; }
}

function prOverrideKey(req: string) {
  if (multiuser) return `req-monitor:pr-links:v2:${appUsername}:${req}`;
  return `req-monitor:pr-links:v1:${req}`;
}

function savedPrLinks(req: string): string[] {
  try {
    const urls: unknown = JSON.parse(localStorage.getItem(prOverrideKey(req)) ?? "null");
    if (Array.isArray(urls) && urls.every((url) => typeof url === "string" && azurePrUrl(url))) return urls;
  } catch { /* Use the monitored links when browser storage is unavailable. */ }
  return [];
}

function dashboardPrLinks(req: string, result?: StoredResult): Set<string> {
  const saved = savedPrLinks(req);
  const links = new Set<string>();
  for (const value of saved.length ? saved : result?.pullRequestUrls ?? []) {
    const pr = azurePrUrl(value);
    if (pr) links.add(pr);
  }
  if (!links.size && !result?.error && typeof result?.description === "string") {
    const lines = result.description.split(/\r?\n/);
    const repos = lines.flatMap((line) => /^\s*Url azure\s*:\s*(\S+)\s*$/i.exec(line)?.[1] ?? []);
    const ids = lines.flatMap((line) => /^\s*C[oó]digo de pull\s*request\s*:\s*(\d+)\s*$/i.exec(line)?.[1] ?? []);
    if (repos.length === 1 && ids.length === 1) {
      const repo = /^https:\/\/dev\.azure\.com(\/[^/?#\\]+\/[^/?#\\]+\/_git\/[^/?#\\]+)\/?$/i.exec(repos[0]);
      if (repo && repo[1].slice(1).split("/").every((segment) => !/^(?:\.|%2e){1,2}$/i.test(segment))) {
        links.add(new URL(`https://dev.azure.com${repo[1]}/pullrequest/${ids[0]}`).href);
      }
    }
  }
  return links;
}

const gridOptions = {
  styleNonce: document.querySelector('meta[name="ag-grid-style-nonce"]')?.getAttribute?.("content"),
  theme: typeof agGrid !== "undefined" ? agGrid.themeQuartz.withParams({
    accentColor: "var(--accent)", backgroundColor: "var(--surface)", foregroundColor: "var(--text)",
    headerBackgroundColor: "var(--surface-raised)", headerTextColor: "var(--muted)", borderColor: "var(--line)",
    rowHoverColor: "var(--hover)", selectedRowBackgroundColor: "color-mix(in srgb, var(--accent) 8%, var(--surface))",
    fontFamily: "inherit", fontSize: 14, spacing: 6,
  }) : undefined,
  postSortRows: ({ nodes }) => {
    const group = (node) => node.data?.locked ? 2 : node.data?.operationsComment ? 0 : 1;
    nodes.sort((a, b) => group(a) - group(b));
  },
  columnDefs: [
    { headerName: "REQ / Microservicio", field: "req", minWidth: 118, flex: 2, autoHeight: true,
      filterValueGetter: ({ data }) => data ? [data.req, data.project, data.microservices, data.detail].join(" ") : "",
      cellRenderer: ({ data }) => {
        if (!data) return "";
        const metadata = [data.project, data.requestType].filter(Boolean).join(" · ");
        const services = escapeHtml(data.microservices);
        const serviceLabel = data.microservices.includes(",") ? "Copiar microservicios" : "Copiar microservicio";
        const service = services
          ? `<button class="req-service service-copy" data-copy="${services}" type="button" aria-label="${serviceLabel}: ${services}" title="${serviceLabel}: ${services}"><span>${services}</span>${actionIcon("copy")}</button>`
          : `<span class="req-service" title="${escapeHtml(data.detail)}">${escapeHtml(data.detail)}</span>`;
        return `<div class="req-identity"><div class="req-id-line"><button class="req-number req-copy" data-copy="${escapeHtml(data.req)}" type="button" aria-label="Copiar ${escapeHtml(data.req)}" title="Copiar número de REQ">${escapeHtml(data.req)}</button>${data.locked ? `<span class="locked-mark" role="img" aria-label="Bloqueada" title="Bloqueada">${actionIcon("lock")}</span>` : ""}</div>${service}<span class="req-title" title="${escapeHtml(metadata)}">${escapeHtml(metadata)}</span>
        ${data.refreshFailure ? `<span class="refresh-warning" title="${escapeHtml(data.refreshFailure)}">${actionIcon("warning")}No se pudo actualizar · ${escapeHtml(data.refreshFailure)}</span>` : ""}
        ${narrowGrid?.matches ? `<div class="compact-row-meta">
          <div><span class="compact-field-label">Conversación</span>${conversationCell(data)}</div>
          <div><span class="compact-field-label">Portal</span>${portalCell(data)}</div>
          <div><span class="compact-field-label">Plazo</span>${deadlineCell(data)}</div>
          <div><span class="compact-field-label">Última actividad</span>${activityCell(data)}</div>
        </div>` : ""}</div>`;
      } },
    { headerName: "Conversación", field: "conversationStatus", hide: narrowGrid?.matches, minWidth: 168, flex: 1.2,
      cellRenderer: ({ data }) => data ? conversationCell(data) : "" },
    { headerName: "Portal", field: "status", hide: narrowGrid?.matches, minWidth: 146, flex: 1,
      cellRenderer: ({ data }) => data ? portalCell(data) : "" },
    { headerName: "Plazo", colId: "deadline", hide: narrowGrid?.matches, minWidth: 160, flex: 1,
      valueGetter: ({ data }) => data?.dateSort.deadline ?? 0, comparator: compareDateSort,
      filterValueGetter: ({ data }) => data ? [data.deadline, deadlineAlert(data)].join(" ") : "",
      cellRenderer: ({ data }) => data ? deadlineCell(data) : "" },
    { headerName: "Última actividad", colId: "activity", hide: narrowGrid?.matches, minWidth: 164, flex: 1,
      valueGetter: ({ data }) => data?.activity.time ?? 0, comparator: compareDateSort,
      filterValueGetter: ({ data }) => data ? [data.activity.label, data.activity.author, data.requesterReplyTime, data.operationsReplyTime].join(" ") : "",
      cellRenderer: ({ data }) => data ? activityCell(data) : "" },
    ...dateSortFields.filter((field) => field !== "deadline" && field !== "activity").map((field) => ({ colId: field, hide: true, filter: false,
      sort: field === "sentAt" ? "desc" : undefined,
      valueGetter: ({ data }) => data?.dateSort?.[field] ?? 0, comparator: compareDateSort })),
    { headerName: "Acciones", colId: "actions", width: 98, minWidth: 98, sortable: false, filter: false, resizable: false,
      cellRenderer: ({ data }) => {
        if (!data) return "";
        const req = escapeHtml(data.req);
        const menuId = `actions-${req}`;
        const url = data.result?.detailUrl ? safeUrl(data.result.detailUrl) : "#";
        const portal = url === "#"
          ? `<button class="menu-item" type="button" aria-label="Enlace de MiAsistencia360 no disponible" disabled>${actionIcon("portal")} Portal no disponible</button>`
          : `<a class="menu-item" href="${url}" target="_blank" rel="noopener noreferrer" aria-label="Abrir ${req} en MiAsistencia360">${actionIcon("portal")} Abrir en el portal</a>`;
        const azureLinks = Array.from(dashboardPrLinks(data.req, data.result), (pr) =>
          `<a class="menu-item" href="${escapeHtml(pr)}" target="_blank" rel="noopener noreferrer">${actionIcon("portal")} Abrir pull request</a>`).join("");
        return `<div class="row-actions">
          <button class="icon-action" data-details="${req}" type="button" aria-label="Ver detalles de ${req}" title="Ver detalles">${actionIcon("details")}</button>
          <button class="icon-action" type="button" aria-label="Más acciones para ${req}" title="Más acciones" popovertarget="${menuId}">${actionIcon("more")}</button>
          <div class="row-menu" id="${menuId}" popover aria-label="Acciones para ${req}">
            <button class="menu-item" data-query="${req}" type="button" aria-label="Consultar ${req}" aria-busy="${state.queryPendingReq === data.req}" ${state.queryPendingReq === data.req ? "disabled" : ""}>${actionIcon("query")} Consultar ahora</button>
            ${portal}
            ${azureLinks}
            ${multiuser ? `<button class="menu-item" data-share-req="${req}" type="button">Compartir REQ</button>` : ""}
            <button class="menu-item" data-lock="${req}" data-locked="${data.locked}" type="button" aria-label="${data.locked ? "Desbloquear" : "Bloquear"} ${req}" ${data.lockActionDisabled ? "disabled" : ""}>${actionIcon(data.locked ? "lock" : "unlock")} ${data.locked ? "Desbloquear" : "Bloquear"}</button>
            <button class="menu-item menu-danger" data-delete="${req}" type="button" aria-label="Borrar ${req}">${actionIcon("delete")} Eliminar del monitoreo</button>
          </div>
        </div>`;
      } },
  ],
  // Filtering lives in the toolbar only: header filters repeated the same criteria with a second, hidden UI.
  defaultColDef: { sortable: true, filter: false, resizable: true, suppressKeyboardEvent: ({ event }) =>
    event.target instanceof HTMLElement && Boolean(event.target.closest("button, a, [popover]")) },
  onCellKeyDown: ({ event }) => {
    if (event.key !== "Enter" || !event.target.matches(".ag-cell")) return;
    const control = event.target.querySelector("button:not(:disabled), a[href]");
    if (control) {
      event.preventDefault();
      control.focus();
    }
  },
  isExternalFilterPresent: () => Boolean(latestReqFilter?.checked) || selectedTriage !== "all" || Object.values({ ...primaryFilters, ...elements.tableFilters }).some((input: any) =>
    input?.value && input.value !== "all"),
  doesExternalFilterPass: ({ data }) => Boolean(data && matchesTableFilters(data)),
  rowSelection: { mode: "multiRow", checkboxes: ({ node }) => !node.data?.locked,
    isRowSelectable: (node) => Boolean(node.data && !node.data.locked), headerCheckbox: true,
    selectAll: "all", enableClickSelection: false },
  selectionColumnDef: { width: 42, pinned: "left", headerTooltip: "Seleccionar REQ para ejecución manual" },
  onSelectionChanged: () => updateRunSelection(),
  rowClassRules: {
    "req-active": ({ data }) => data?.active === true,
    "req-due-soon": ({ data }) => dueSoon(data?.deadlineSignal),
    "req-overdue": ({ data }) => data?.deadlineSignal === "overdue",
  },
  getRowId: ({ data }) => data.req,
  pagination: true,
  paginationPageSize: 15,
  paginationPageSizeSelector: [10, 15, 25, 50],
  animateRows: false,
  domLayout: "autoHeight",
  rowHeight: 61,
  localeText: { noRowsToShow: "No hay REQ para mostrar", page: "Página", of: "de", to: "a", filterOoo: "Filtrar...", contains: "Contiene", equals: "Igual a" },
  onModelUpdated: () => updateGridCount(),
};

function conversationCell(data) {
  const label = data.operationsOrderUnknown ? "Orden de mensajes sin confirmar" :
    data.operationsComment && data.conversationStatus === "Respondida" ? "Ya respondiste" :
    data.operationsComment && data.conversationStatus === "Pendiente de respuesta" ? "Te toca responder" :
    data.conversationStatus;
  return `<div class="status-stack">
        <span class="conversation-status ${statusClass(data.conversationStatus)}" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
      </div>`;
}

function portalCell(data) {
  return `<div class="status-stack"><span class="badge portal-status ${portalStatusTone(data.result)}" title="${escapeHtml(data.status)}">${escapeHtml(data.status)}</span>${closureBadge(data.result)}</div>`;
}

function dueSoon(signal) {
  return signal === "near" || signal === "today";
}

function deadlineAlert(data) {
  return data.deadlineSignal === "near" ? "Vence en menos de 24 horas" :
    data.deadlineSignal === "today" ? "Vence hoy" :
    data.deadlineSignal === "overdue" ? "Plazo vencido" :
    data.deadlineSignal === "date-past-unconfirmed" ? "Fecha indicada ya pasó · vigencia sin confirmar" : "";
}

function deadlineCell(data) {
  const alert = deadlineAlert(data);
  return `<div class="cell-stack"><span class="req-review-date" title="${escapeHtml(data.deadline)}">${escapeHtml(data.deadline)}</span>
    ${alert ? `<span class="deadline-note ${escapeHtml(data.deadlineSignal)}" title="${escapeHtml(alert)}">${dueSoon(data.deadlineSignal) ? actionIcon("clock") : ""}${escapeHtml(alert)}</span>` : ""}</div>`;
}

function activityCell(data) {
  const { label, author } = data.activity;
  return `<div class="cell-stack"><span class="activity-date" title="${escapeHtml(label)}">${escapeHtml(label)}${data.progressLabel
    ? `<span class="review-indicator ${data.progressClass}" role="img" aria-label="Monitoreo: ${escapeHtml(data.progressLabel)}" title="Monitoreo: ${escapeHtml(data.progressLabel)}"></span>` : ""}</span>
    ${author ? `<span class="activity-author" title="${escapeHtml(author)}">${escapeHtml(author)}</span>` : ""}</div>`;
}

gridApi = typeof agGrid !== "undefined" && agGrid.createGrid
  ? agGrid.createGrid(elements.list, gridOptions) : null;

function updateGridCount() {
  if (!gridApi || !state.dashboard) return;
  let shown = 0;
  gridApi.forEachNodeAfterFilter((node) => {
    if (node.data) shown++;
  });
  updateFilterCount(state.dashboard.reqs.length, shown);
  renderFilterChips();
  elements.empty.hidden = state.dashboard.reqs.length > 0 && shown > 0;
  elements.empty.textContent = state.dashboard.reqs.length ? "Sin coincidencias para los filtros aplicados." : "No hay REQ configuradas.";
}

function clearTableFilters() {
  if (!gridApi) return;
  reviewDateFollowsToday = false;
  closeSearchOptions();
  selectedTriage = "all";
  if (latestReqFilter) latestReqFilter.checked = false;
  for (const input of Object.values(primaryFilters)) if (typeof input?.value === "string") input.value = "";
  for (const [field, input] of Object.entries(elements.tableFilters)) {
    if (input) (input as HTMLInputElement).value = field === "blocked" ? "all" : "";
  }
  gridApi.setFilterModel(null);
  gridApi.setGridOption("quickFilterText", "");
  updateFilterOptions(availableFilterRows);
  gridApi.onFilterChanged();
}

function inferredProject(result: StoredResult | null, configuredReqs: string[], byReq: Map<string, StoredResult>): string | null {
  if (!result || result.projectName?.trim() || !Array.isArray(result.microservices)) return null;
  const names = new Set(result.microservices.filter((name) => typeof name === "string")
    .map((name) => name.trim().toLowerCase()).filter(Boolean));
  if (!names.size) return null;
  let project: string | null = null;
  for (const req of configuredReqs) {
    if (req === result.req) continue;
    const donor = byReq.get(req);
    if (donor?.error || !donor?.projectName?.trim() || !Array.isArray(donor.microservices) ||
      !donor.microservices.some((name) => typeof name === "string" && names.has(name.trim().toLowerCase()))) continue;
    const candidate = donor.projectName.trim();
    if (project && project.toLowerCase() !== candidate.toLowerCase()) return null;
    project = candidate;
  }
  return project;
}

function latestMicroserviceKeys(result: StoredResult | null | undefined): string[] {
  const type = result?.requestDetails?.requestType?.trim().toLocaleLowerCase("es-CO");
  if (!type) return [];
  return Array.isArray(result?.microservices)
    ? result.microservices.filter((name) => typeof name === "string")
      .map((name) => name.trim().toLocaleLowerCase("es-CO")).filter(Boolean)
      .map((name) => JSON.stringify([name, type]))
    : [];
}

function renderRows(reqs: string[], results: StoredResult[], progress: DashboardPayload["progress"] = null, monitor: DashboardPayload["monitor"] | null = null) {
  const byReq = new Map<string, StoredResult>(results.map((result) => [result.req, result]));
  state.resultsByReq = byReq;
  const currentProgress = monitor?.running && progress?.startedAt === monitor.startedAt;
  const runReqs = monitor?.selectedReqs ?? reqs;
  const activeReq = currentProgress ? runReqs.find((req) => progress?.items?.[req] === "running") : null;
  const analyzed = currentProgress ? runReqs.filter((req) => progress?.items?.[req] === "success").length : 0;
  elements.liveProgress.hidden = !currentProgress;
  const liveMessage = currentProgress
    ? `${activeReq ? `Monitoreando ahora: ${activeReq}` : "Preparando siguiente REQ"} · ${analyzed} de ${runReqs.length} revisadas`
    : "";
  if (elements.liveProgress.textContent !== liveMessage) elements.liveProgress.textContent = liveMessage;
  if (!gridApi) {
    elements.empty.hidden = false;
    elements.empty.textContent = "Tabla no disponible. Actualizá la página para volver a cargar AG Grid.";
    updateFilterCount(reqs.length, 0);
    return;
  }
  const latestByMicroservice = new Map<string, number>();
  const createdAt = new Map<string, number>();
  for (const req of reqs) {
    const result = byReq.get(req);
    const time = sortTimestamp(result?.sentAt);
    createdAt.set(req, time);
    if (time) for (const key of latestMicroserviceKeys(result)) {
      latestByMicroservice.set(key, Math.max(time, latestByMicroservice.get(key) ?? time));
    }
  }
  const rowData = [...reqs].reverse().map((req) => {
    const result = byReq.get(req) || null;
    const comments = result?.comments ?? [];
    const inferred = inferredProject(result, reqs, byReq);
    const inRun = progress?.startedAt && progress.startedAt === monitor?.startedAt;
    const inScope = !monitor?.selectedReqs || monitor.selectedReqs.includes(req);
    const checked = inRun && inScope ? progress?.items?.[req] : null;
    const requesterReplyTime = latestRequesterReplyTime(result);
    const operationsReplyTime = latestOperationsReplyTime(result);
    const requesterTime = sortTimestamp(requesterReplyTime);
    const operationsTime = sortTimestamp(operationsReplyTime);
    const activity = mostRecentReply(result, requesterReplyTime, operationsReplyTime);
    const sentAt = createdAt.get(req) ?? 0;
    const keys = latestMicroserviceKeys(result);
    return {
      req, result,
      supersededByCreationDate: Boolean(sentAt && keys.length &&
        keys.every((key) => (latestByMicroservice.get(key) ?? sentAt) > sentAt)),
      locked: Boolean(state.dashboard?.lockedReqs?.includes(req)),
      lockActionDisabled: Boolean(state.dashboard?.monitor?.activeTask),
      project: state.dashboard?.projectOverrides?.[req] || result?.projectName?.trim() ||
        (inferred ? `${inferred} (inferido)` : "Proyecto no disponible"),
      microservices: Array.isArray(result?.microservices)
        ? result.microservices.filter(Boolean).join(", ").replace(/,\s*/g, ", ") : "",
      status: portalStatusLabel(result), conversationStatus: result?.conversationStatus || "Sin datos de conversación",
      operationsComment: Boolean(result?.latestOperationsComment),
      operationsOrderUnknown: Boolean(result?.latestOperationsComment && comments.length > 1 &&
        comments.some((comment) => !comment.date)),
       deadline: statedDeadline(result, true), deadlineSignal: deadlineSignal(result), requesterReplyTime,
       operationsReplyTime, activity,
       sentAt: result?.sentAt || "Fecha no disponible",
       requestType: result?.requestDetails?.requestType || "Tipo no disponible",
       dateSort: {
         sentAt, requesterReply: requesterTime,
         operationsReply: operationsTime,
         checkedAt: sortTimestamp(result?.checkedAt),
         deadline: statedDeadline(result, true) === "Plazo inactivo" ? 0 :
            sortTimestamp(result?.activeDeadline?.dueAt || result?.statedDeadlineDate || result?.estimatedDeadlineDate),
       },
      detail: webError(result?.error) || result?.title || "Información no disponible",
      refreshFailure: result?.refreshError ? resultProblem(result)?.short ?? "No se pudo actualizar" : "",
      checkedAt: result?.checkedAt || null,
      active: Boolean(monitor?.running && checked === "running"),
      progressLabel: checked === "running" ? "En revisión" :
        checked === "success" ? "Revisada" : checked === "error" ? "Error de revisión" : "",
      progressClass: checked === "running" ? "running" : checked === "success" ? "success" :
        checked === "error" ? "error" : "waiting",
    };
  });
  renderTriage(rowData);
  updateFilterOptions(rowData);
  gridApi.setGridOption("rowData", rowData);
  gridApi.refreshCells({ force: true, columns: ["req", "conversationStatus", "status", "deadline", "activity", "actions"] });
  updateRunSelection();
  updateGridCount();
}

function available(value) {
  return value == null || String(value).trim() === "" ? "No disponible" : String(value);
}

function formatOperationsMessage(value) {
  let text = String(value).trim();
  if ((text.startsWith('"') && text.endsWith('"')) ||
      (text.startsWith("“") && text.endsWith("”")) ||
      (text.startsWith("«") && text.endsWith("»"))) text = text.slice(1, -1).trim();
  return text.replace(/\r\n?/g, "\n").replace(/([^\n])\n(?=[^\n])/g, "$1\n\n");
}

function renderMessageLinks(text: string) {
  return text.split(/(https?:\/\/[^\s<>"']+)/g).map((part, index) => {
    if (!(index % 2)) return escapeHtml(part);
    const link = part.replace(/[.,;!?)]+$/, "");
    const url = safeUrl(link);
    return url === "#" ? escapeHtml(part) : `<a href="${url}" target="_blank" rel="noopener noreferrer">${escapeHtml(link)}</a>${escapeHtml(part.slice(link.length))}`;
  }).join("");
}

function renderDetailsAttachment(attachment) {
  const name = available(attachment?.name);
  const size = attachment?.size || "Tamaño no disponible";
  const file = `<span class="file-type" aria-hidden="true">${escapeHtml(fileType(name))}</span><span class="file-details"><strong title="${escapeHtml(name)}">${escapeHtml(name)}</strong><small>${escapeHtml(size)}</small></span>`;
  return typeof attachment?.url === "string" && /^https?:\/\//i.test(attachment.url) && safeUrl(attachment.url) !== "#"
    ? `<button class="attachment-card" type="button" data-download-url="${escapeHtml(attachment.url)}" data-download-name="${escapeHtml(name)}">${file}<span class="file-action">Descargar</span></button>`
    : `<div class="attachment-card">${file}</div>`;
}

function renderStoredConversation(result) {
  const comments = Array.isArray(result?.comments)
    ? result.comments.filter((comment) => comment && typeof comment === "object") : null;
  return `<section class="details-section details-conversation">
    <h3>Historial de la conversación</h3>
    ${comments === null ? `<p class="conversation-empty">Historial no disponible en los datos guardados.</p>`
      : comments.length === 0 ? `<p class="conversation-empty">No hay comentarios guardados para esta REQ.</p>`
      : `<ul class="conversation-list">${comments.map((comment) => {
        const attachments = Array.isArray(comment.attachments) ? comment.attachments : [];
        return `<li class="conversation-entry ${comment.isResponse === true ? "from-operations" : "from-requester"}">
          <div class="conversation-entry-header">
            <div><span class="conversation-role">${comment.isResponse === true ? "Operaciones" : "Solicitante"}</span>
            <strong>${escapeHtml(available(comment.isResponse === true ? operationsReviewerName(comment) : comment.author))}</strong></div>
            <time>${escapeHtml(comment.date || "Fecha no disponible")}</time>
          </div>
          <p${comment.isResponse === true ? ' class="operations-message"' : ""}>${renderMessageLinks(comment.isResponse === true
            ? formatOperationsMessage(available(comment.text)) : available(comment.text))}</p>
          ${attachments.length ? `<div class="conversation-files"><span>Adjuntos</span><ul>
            ${attachments.map((attachment) => `<li>${renderDetailsAttachment(attachment)}</li>`).join("")}
          </ul></div>` : ""}
        </li>`;
      }).join("")}</ul>`}
  </section>`;
}

function errorDetailMarkup(problem) {
  if (!problem?.technical) return "";
  return `<details class="details-section details-disclosure error-detail">
      <summary>Ver detalle del error</summary>
      ${problem.stale ? `<p class="conversation-empty">Se muestra la última información válida; la actualización${problem.at ? ` del ${escapeHtml(formatDate(problem.at))}` : ""} no se completó.</p>` : ""}
      <pre>${escapeHtml(problem.technical)}</pre>
    </details>`;
}

function renderStoredDetails(result, readOnly = false) {
  const problem = resultProblem(result);
  const inferred = inferredProject(result, state.dashboard?.reqs ?? [], state.resultsByReq);
  const manualProject = readOnly ? undefined : state.dashboard?.projectOverrides?.[result.req];
  const project = manualProject || result?.projectName?.trim() || inferred;
  const reviewer = operationsReviewerName(result?.latestOperationsComment);
  const statusFields = [
    ["Estado del portal", result?.status],
    ["Estado de conversación (calculado)", result?.conversationStatus],
    ...(closureLabel(result) ? [["Resultado del cierre (calculado)", closureLabel(result)]] : []),
  ];
  const requestFields = [
    [manualProject ? "Proyecto (manual)" : inferred ? "Proyecto (inferido de otras REQ)" : "Proyecto", project],
    ["Microservicios detectados", result?.microservices?.length ? result.microservices.join(", ") : null],
    ["Tipo de operación", result?.requestDetails?.operationType],
    ["Aplicación", result?.requestDetails?.application],
    ["Tipo de solicitud", result?.requestDetails?.requestType],
    ["Tipo de cliente", result?.requestDetails?.clientType],
  ];
  const requesterFields = [
    ["Solicitante", result?.requester, "person-name"],
    ["ID de usuario", result?.requesterUserId],
    ["Correo electrónico", result?.requesterEmail],
    ["Teléfono", result?.requesterPhone],
  ];
  const trackingFields = [
    ["Enviado", result?.sentAt],
    ["Última actualización", result?.updatedAt],
    ["Última revisión", result?.checkedAt ? formatDate(result.checkedAt) : null],
    ["Última respuesta del usuario", latestRequesterReplyTime(result)],
    ["Última respuesta de Operaciones", latestOperationsReplyTime(result)],
    ...(reviewer ? [["Revisor de Operaciones", reviewer, "person-name"]] : []),
    [result?.estimatedDeadlineDate ? "Plazo estimado" : "Plazo indicado", statedDeadline(result)],
    ...(problem ? [[problem.stale ? "No se pudo actualizar" : "Error de consulta", problem.short]] : []),
  ];
  const pullRequestField = !readOnly && dashboardPrLinks(result.req, result).size
    ? `<div class="req-pr-field"><dt>Pull request</dt><dd><button class="secondary" type="button" data-edit-pr>Editar enlace del PR</button></dd></div>`
    : "";
  const detailsSection = (heading, fields, extraFields = "") => `<details class="details-section details-disclosure">
    <summary>${heading}</summary>
    <dl class="result-grid">${fields.map(([label, value, role]) => `<div${role === "person-name" ? ' class="person-field"' : ""}><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(available(value))}</dd></div>`).join("")}${extraFields}</dl>
  </details>`;
  const service = result?.microservices?.filter(Boolean).join(", ") || result?.title;
  const summaryBits = [project, result?.requestDetails?.requestType].filter(Boolean);
  const activity = mostRecentReply(result, latestRequesterReplyTime(result), latestOperationsReplyTime(result));
  const signal = deadlineSignal(result);
  const alert = deadlineAlert({ deadlineSignal: signal });
  const attachments = [...new Map<string, StoredAttachment>(
    [...(result.attachments ?? []), ...(result.comments ?? []).flatMap((comment) => comment?.attachments ?? [])]
      .filter((file) => file?.url || file?.name).map((file) => [file.url || file.name, file]),
  ).values()];
  return `<div class="stored-details" aria-label="Detalles de la REQ">
    <div class="details-intro">
      <button type="button" class="req-number req-copy" data-copy="${escapeHtml(result.req)}" title="Copiar número de REQ">${escapeHtml(result.req)}</button>
      <h3>${escapeHtml(available(service))}</h3>
      ${summaryBits.length ? `<p>${escapeHtml(summaryBits.join(" · "))}</p>` : ""}
      <div class="details-badges"><span class="badge ${statusClass(result?.conversationStatus)}">${escapeHtml(available(result?.conversationStatus))}</span><span class="badge portal-status ${portalStatusTone(result)}">Portal: ${escapeHtml(portalStatusLabel(result))}</span>${closureBadge(result)}</div>
      <dl class="detail-highlights">
        <div><dt>Plazo</dt><dd>${escapeHtml(statedDeadline(result))}${alert ? `<span class="deadline-note ${signal}">${escapeHtml(alert)}</span>` : ""}</dd></div>
        <div><dt>Última actividad</dt><dd>${escapeHtml(activity.label)}${activity.author ? `<span class="activity-author">${escapeHtml(activity.author)}</span>` : ""}</dd></div>
      </dl>
    </div>
    ${readOnly ? "" : `<details class="details-section details-disclosure">
      <summary>Editar proyecto</summary>
      <form data-project-editor>
        <label for="req-project-name">Nombre del proyecto</label>
        <input id="req-project-name" name="projectName" maxlength="200" value="${escapeHtml(project)}" aria-describedby="req-project-hint">
        <p id="req-project-hint">Deja el campo vacío para volver al proyecto automático.</p>
        <div class="dialog-actions"><button type="submit" class="primary">Guardar proyecto</button></div>
        <p role="alert" data-project-error></p>
      </form>
    </details>`}
    <details class="details-section details-disclosure">
      <summary>Archivos adjuntos (${attachments.length})</summary>
      ${attachments.length ? `<div class="attachment-grid compact">${attachments.map(renderDetailsAttachment).join("")}</div>` :
        '<p class="conversation-empty">No hay archivos adjuntos en los datos guardados.</p>'}
    </details>
    ${detailsSection("Seguimiento y plazos", [...statusFields, ...trackingFields])}
    ${errorDetailMarkup(problem)}
    ${detailsSection("Datos de la solicitud", [["Título", result?.title], ...requestFields], pullRequestField)}
    ${detailsSection("Solicitante", requesterFields)}
    ${renderStoredConversation(result)}
    <details class="details-section details-narrative details-disclosure">
      <summary>Descripción e instrucciones</summary>
      <div class="detail-text"><h4>Descripción detallada de la solicitud</h4><p>${escapeHtml(available(result?.description))}</p></div>
      <div class="detail-text"><h4>Instrucciones</h4><p>${escapeHtml(available(result?.instructions))}</p></div>
    </details>
  </div>`;
}

function toggleDetails(button) {
  const req = button.dataset.details;
  const result = state.resultsByReq.get(req) ?? { req };
  elements.detailsDialog.dataset.req = req;
  delete elements.detailsDialog.dataset.sharedOwner;
  elements.detailsContent.innerHTML = renderStoredDetails(result);
  elements.detailsDialog.showModal();
}

/** Set once the settings panels exist, so rendering the table never depends on them. */
let settingsRenderHook: ((data: DashboardPayload) => void) | null = null;

function renderDashboard(data: DashboardPayload) {
  if (reviewDateFollowsToday) elements.tableFilters.reviewedDate.value = colombiaDate(Date.now());
  state.dashboard = data;
  renderAuthStatus(data.auth);
  updateMonitor(data.monitor, data.schedule, data.progress, data.reqs);
  settingsRenderHook?.(data);
  renderRows(data.reqs, data.results, data.progress, data.monitor);
  if (multiuser) renderSharedReqs(data);
  updateProgressPolling(Boolean(data.monitor?.running));
  const monitor = data.monitor;
  if (monitor?.startedAt && !monitor.running && monitor.exitCode !== null &&
    data.progress?.startedAt === monitor.startedAt && state.alertedMonitorRun !== monitor.startedAt) {
    state.alertedMonitorRun = monitor.startedAt;
    const runReqs = monitor.selectedReqs ?? data.reqs;
    const total = runReqs.length;
    const notReviewed = runReqs.filter((req) => data.progress!.items?.[req] !== "success").length;
    if (total && notReviewed === total) toast("No se pudo revisar ninguna REQ en esta ejecución");
    else if (notReviewed) toast(`No se pudieron revisar ${notReviewed} de ${total} REQ`);
    else if (monitor.exitCode !== 0) toast("El monitoreo terminó con errores");
  }
  if (data.monitor?.authRequired && !data.monitor.running && data.monitor.startedAt &&
    state.accessPromptedRun !== data.monitor.startedAt) {
    state.accessPromptedRun = data.monitor.startedAt;
    handleAccessError("La sesión expiró.");
  }
}

function renderSharedReqs(data: DashboardPayload) {
  const list = document.querySelector("#shared-request-list");
  list.replaceChildren();
  for (const shared of data.sharedReqs ?? []) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary";
    button.textContent = `${shared.req} — ${shared.owner}${shared.result?.title ? `: ${shared.result.title}` : ""}`;
    if (!shared.result) button.disabled = true;
    button.addEventListener("click", () => {
      const current = state.dashboard?.sharedReqs?.find((entry) => entry.req === shared.req && entry.owner === shared.owner);
      if (!current?.result) return;
      elements.detailsDialog.dataset.req = current.req;
      elements.detailsDialog.dataset.sharedOwner = current.owner;
      elements.detailsContent.innerHTML = renderStoredDetails(current.result, true);
      elements.detailsDialog.showModal();
    });
    item.append(button);
    list.append(item);
  }
  document.querySelector("#shared-requests").hidden = !list.childElementCount;
  const owner = elements.detailsDialog.dataset.sharedOwner;
  if (owner && !data.sharedReqs?.some((entry) => entry.owner === owner && entry.req === elements.detailsDialog.dataset.req)) {
    elements.detailsDialog.close();
    elements.detailsContent.replaceChildren();
    delete elements.detailsDialog.dataset.sharedOwner;
  }
}

let renderedPortalAccounts = "";
function renderAuthStatus(auth: DashboardPayload["auth"]) {
  const accounts = auth?.localSessionAvailable
    ? [...new Set([auth.username ?? null, ...(auth.accounts ?? [])])]
    : [];
  // Saving a session does not prove the portal still accepts it, so it is never shown as active.
  const needsRenewal = state.dashboard?.monitor?.authRequired === true;
  const signature = JSON.stringify([accounts, needsRenewal]);
  if (signature === renderedPortalAccounts) return;
  renderedPortalAccounts = signature;
  const rows = accounts.map((username) => {
    const row = document.createElement("li");
    const identity = document.createElement("span");
    identity.className = "account-identity";
    const label = document.createElement("strong");
    label.textContent = username ?? "Cuenta sin nombre guardado";
    const status = document.createElement("small");
    status.className = needsRenewal ? "account-status needs-renewal" : "account-status";
    status.textContent = needsRenewal ? "Requiere renovar" : "Sesión guardada";
    identity.append(label, status);
    row.append(identity);
    if (username) {
      const renew = document.createElement("button");
      renew.type = "button";
      renew.className = "ghost";
      renew.textContent = "Renovar sesión";
      renew.setAttribute("aria-label", `Renovar sesión de ${username}`);
      renew.addEventListener("click", () => openPortalAccountEditor(username));
      row.append(renew);
    }
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement("li");
    empty.className = "account-empty";
    empty.textContent = "Sin cuentas guardadas";
    rows.push(empty);
  }
  document.querySelector("#portal-account-list").replaceChildren(...rows);
}

function openPortalAccountEditor(username?: string) {
  const editor = document.querySelector("#portal-account-editor");
  const user = document.querySelector("#credentials-username");
  const password = document.querySelector("#credentials-password");
  const submit = elements.credentialsForm.querySelector('button[type="submit"]');
  if (editor.open || submit.disabled) return;
  if (isPopoverOpen(elements.credentialsDialog)) elements.credentialsDialog.hidePopover();
  document.querySelector("#portal-account-editor-title").textContent = username ? "Renovar sesión" : "Agregar cuenta";
  user.value = username ?? "";
  user.readOnly = Boolean(username);
  password.value = "";
  editor.showModal();
  (username ? password : user).focus();
}

async function loadDashboard(silent = false) {
  const request = ++dashboardRequestSequence;
  try {
    const data = await api<DashboardPayload>("/api/dashboard");
    if (request === dashboardRequestSequence) renderDashboard(data);
  } catch (error) {
    if (request === dashboardRequestSequence) markMonitorUnavailable();
    if (!silent && request === dashboardRequestSequence) toast(errorMessage(error));
  }
}

function updateProgressPolling(running) {
  if (!running) {
    if (progressPollTimer !== null) window.clearTimeout(progressPollTimer);
    progressPollTimer = null;
    return;
  }
  if (progressPollTimer !== null) return;
  progressPollTimer = window.setTimeout(async () => {
    progressPollTimer = null;
    await loadDashboard(true);
    if (state.dashboard?.monitor?.running) updateProgressPolling(true);
  }, 2_000);
}

function renderQueryResult(result) {
  queryResultReq = result.req;
  const comment = result.latestOperationsComment;
  const attachments = attachmentsWithDates(
    result,
    result.attachments || comment?.attachments || [],
  );
  const parseAttachmentDate = (value) => {
    if (!value) return Number.NaN;
    const parsed = new Date(String(value).replace(" at ", " "));
    return parsed.valueOf();
  };
  const downloadableAttachments = attachments
    .filter((attachment) => attachment.url)
    .sort((left, right) => {
      const leftTime = parseAttachmentDate(left.uploadedAt);
      const rightTime = parseAttachmentDate(right.uploadedAt);
      if (Number.isNaN(leftTime) && Number.isNaN(rightTime)) return 0;
      if (Number.isNaN(leftTime)) return 1;
      if (Number.isNaN(rightTime)) return -1;
      return rightTime - leftTime;
    });
  const latestAttachment = downloadableAttachments[0] || null;
  const olderAttachments = downloadableAttachments.slice(1);
  const links = [
    ...(result.detailUrl ? [{ label: "Abrir REQ", url: result.detailUrl }] : []),
    ...(result.pullRequestUrls || []).map((url, index) => ({ label: `Pull Request ${index + 1}`, url })),
  ];
  elements.queryResult.hidden = false;
  elements.queryResult.innerHTML = `
    <div class="lookup-result-heading"><span class="req-number">${escapeHtml(result.req)}</span>
    <h3>${escapeHtml(result.microservices?.filter(Boolean).join(", ") || result.title || "Resultado de consulta")}</h3></div>
    ${result.error ? `<p>${escapeHtml(webError(result.error))}</p>${errorDetailMarkup(resultProblem(result))}` : `
      <dl class="result-grid">
        <div><dt>Estado de conversación (calculado)</dt><dd><span class="badge ${statusClass(result.conversationStatus)}">${escapeHtml(available(result.conversationStatus))}</span></dd></div>
        <div><dt>Estado del portal</dt><dd>${escapeHtml(result.status?.trim() ? result.status : "Estado no disponible")}</dd></div>
        ${closureLabel(result) ? `<div><dt>Resultado del cierre (calculado)</dt><dd>${closureBadge(result)}</dd></div>` : ""}
        <div><dt>Consultada</dt><dd>${escapeHtml(formatDate(result.checkedAt))}</dd></div>
        <div><dt>Título</dt><dd>${escapeHtml(result.title || "Sin título")}</dd></div>
        <div><dt>Proyecto</dt><dd>${escapeHtml(result.projectName?.trim() ? result.projectName : "Proyecto no disponible")}</dd></div>
        <div><dt>Microservicios</dt><dd>${escapeHtml((result.microservices || []).join(", ") || "No disponibles")}</dd></div>
        <div><dt>Operaciones</dt><dd>${escapeHtml(operationsReviewerName(comment) || "Sin comentario")}</dd></div>
      </dl>
      ${comment?.text ? `<section class="result-comment" aria-label="Último comentario de Operaciones">
        <h3>Último comentario de Operaciones</h3>
         <p>${escapeHtml(formatOperationsMessage(comment.text))}</p>
      </section>` : ""}
      <div class="result-resources">
        <div class="external-links">
          <span class="resource-label">Enlaces externos</span>
          <div>${links.map((link) => `<a class="external-link" href="${safeUrl(link.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.label)}</a>`).join("")}</div>
        </div>
        ${attachments.some((attachment) => attachment.url) ? `
          <div class="attachment-section">
            <span class="resource-label">Archivos adjuntos <b>${downloadableAttachments.length}</b></span>
            ${latestAttachment ? `
              <div class="latest-attachment">
                <span class="latest-attachment-label">Ultimo adjunto</span>
                <button class="attachment-card" type="button" data-download-url="${escapeHtml(latestAttachment.url)}" data-download-name="${escapeHtml(latestAttachment.name)}">
                  <span class="file-type">${escapeHtml(fileType(latestAttachment.name))}</span>
                  <span class="file-details">
                    <strong>${escapeHtml(latestAttachment.name)}</strong>
                    <small>${escapeHtml(latestAttachment.size || "Tamaño no disponible")}</small>
                    <small class="file-date">Subido: ${escapeHtml(latestAttachment.uploadedAt ? formatDate(latestAttachment.uploadedAt) : "Fecha no disponible")}</small>
                  </span>
                  <span class="file-action">Descargar</span>
                </button>
              </div>
            ` : ""}
            ${olderAttachments.length > 0 ? `
              <details class="older-attachments">
                <summary>Ver ${olderAttachments.length} adjunto${olderAttachments.length === 1 ? "" : "s"} anterior${olderAttachments.length === 1 ? "" : "es"}</summary>
                <div class="attachment-grid compact">
                  ${olderAttachments.map((attachment) => `
                    <button class="attachment-card" type="button" data-download-url="${escapeHtml(attachment.url)}" data-download-name="${escapeHtml(attachment.name)}">
                      <span class="file-type">${escapeHtml(fileType(attachment.name))}</span>
                      <span class="file-details">
                        <strong>${escapeHtml(attachment.name)}</strong>
                        <small>${escapeHtml(attachment.size || "Tamaño no disponible")}</small>
                        <small class="file-date">Subido: ${escapeHtml(attachment.uploadedAt ? formatDate(attachment.uploadedAt) : "Fecha no disponible")}</small>
                      </span>
                      <span class="file-action">Descargar</span>
                    </button>
                  `).join("")}
                </div>
              </details>
            ` : ""}
          </div>
        ` : ""}
      </div>
    `}`;
  elements.queryResult.scrollIntoView({ block: "nearest" });
}

async function downloadAttachment(url, name, button, req?: string) {
  button.disabled = true;
  setLoading(button, true);
  const action = button.querySelector(".file-action");
  const originalText = action?.textContent;
  if (action) action.textContent = "Descargando...";
  try {
    const headers = { "Content-Type": "application/json" };
    const response = await fetch("/api/attachments/download", {
      method: "POST",
      headers,
      body: JSON.stringify({ url, req }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || `HTTP ${response.status}`);
    }
    const blobUrl = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = name || "adjunto";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1_000);
    toast("Descarga iniciada");
  } catch (error) {
    if (!handleAccessError(errorMessage(error))) toast(errorMessage(error));
  } finally {
    button.disabled = false;
    setLoading(button, false);
    if (action) action.textContent = originalText;
  }
}

function renderQueryFailure(req: string, message: string, accessError: boolean) {
  elements.queryResult.innerHTML = `<div class="lookup-result-heading"><span class="req-number">${escapeHtml(req)}</span>
    <h3>No se pudo consultar la REQ</h3></div>
    <p>${escapeHtml(webError(message))}</p>
    <button type="button" class="secondary" ${accessError ? "data-query-renew" : "data-query-retry"}>${accessError ? "Renovar acceso" : "Reintentar"}</button>`;
  elements.queryResult.hidden = false;
  elements.queryResult.scrollIntoView?.({ block: "nearest" });
}

async function queryReq(req, rowButton: any = null) {
  if (state.queryPendingReq || state.dashboard?.monitor?.activeTask) return;
  state.queryPendingReq = req;
  queryResultReq = req;
  elements.queryResult.hidden = true;
  elements.queryResult.innerHTML = "";
  const button = elements.queryForm.querySelector("button");
  button.disabled = true;
  setLoading(button, true);
  if (rowButton) {
    rowButton.disabled = true;
    setLoading(rowButton, true);
  }
  button.textContent = "Consultando…";
  try {
    const data = await api<{ results: StoredResult[] }>("/api/reqs/query", { method: "POST", body: JSON.stringify({ req }) });
    const result = data.results?.[0];
    if (!result) throw new Error("La consulta no devolvió un resultado. Intenta nuevamente.");
    if (result.error) {
      const accessError = handleAccessError(result.error);
      if (accessError) renderQueryFailure(req, result.error, true);
      else {
        renderQueryResult(result);
        elements.queryResult.insertAdjacentHTML("beforeend", '<button type="button" class="secondary" data-query-retry>Reintentar</button>');
      }
    } else {
      renderQueryResult(result);
      toast("Consulta completada");
    }
    elements.queryResult.scrollIntoView?.({ block: "nearest" });
  } catch (error) {
    const message = errorMessage(error);
    renderQueryFailure(req, message, handleAccessError(message));
  } finally {
    state.queryPendingReq = null;
    button.disabled = Boolean(state.dashboard?.monitor?.activeTask);
    setLoading(button, false);
    if (rowButton) {
      rowButton.disabled = false;
      setLoading(rowButton, false);
    }
    gridApi?.refreshCells?.({ force: true, columns: ["actions"] });
    button.textContent = "Consultar REQ";
    await loadDashboard(true);
  }
}

// Clicking toggles the popover natively; the arrow key also opens it, as users expect from a menu button.
elements.credentialsButton.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown") {
    event.preventDefault();
    openCredentialsDialog();
  }
});
elements.credentialsDialog.addEventListener("toggle", (event) => {
  const open = event.newState === "open";
  elements.credentialsButton.setAttribute("aria-expanded", String(open));
  if (open) elements.credentialsDialog.querySelector("button")?.focus();
});

const monitorState = document.querySelector(".monitor-state");
const monitorToggle = document.querySelector("#monitor-toggle");
monitorToggle.addEventListener("click", () => {
  const expanded = monitorToggle.getAttribute("aria-expanded") === "true";
  monitorState.removeAttribute("data-dismissed");
  monitorToggle.setAttribute("aria-expanded", String(!expanded));
});
// WCAG 1.4.13: the extra content can be dismissed without moving the pointer or focus.
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !monitorState.matches(":hover, :focus-within, :has([aria-expanded='true'])")) return;
  monitorToggle.setAttribute("aria-expanded", "false");
  monitorState.setAttribute("data-dismissed", "");
});
for (const type of ["pointerenter", "focusin"]) monitorState.addEventListener(type, () => monitorState.removeAttribute("data-dismissed"));
document.addEventListener("pointerdown", (event) => {
  if (!monitorState.contains(event.target)) monitorToggle.setAttribute("aria-expanded", "false");
});

const copyStatus = document.querySelector("#create-req-copy-status");
const messagePreview = document.querySelector("#static-analysis-guide .creation-message");
const messageEditor = document.querySelector("#creation-message-editor");
const messageInput = document.querySelector("#creation-message-input");
const messageActions = document.querySelector("#creation-message-actions");
const defaultMessage = messagePreview.textContent.trim();
const messageStorageKey = "req-monitor:static-analysis-message:v1";
const userMessageStorageKey = () => multiuser ? `${messageStorageKey}:${appUsername}` : messageStorageKey;
const ssdGuide = document.querySelector("#ssd-guide");
const ssdForm = document.querySelector("#ssd-form") as HTMLFormElement;
const ssdPreview = document.querySelector("#ssd-description");
const ssdCopyStatus = document.querySelector("#ssd-copy-status");
const ssdChoice = document.querySelector("#ssd-choice");

for (const [script, filename, source] of [
  ["static-analysis-script", "static-analysis-req.user.js", staticAnalysisScript],
  ["ssd-script", "ssd-code-req.user.js", ssdScript],
]) {
  const status = document.getElementById(`${script}-status`);
  document.getElementById(`copy-${script}`).addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(source);
      status.dataset.state = "success";
      status.textContent = "Script copiado";
    } catch {
      status.dataset.state = "error";
      status.textContent = "No se pudo copiar el script. Podés descargarlo.";
    }
  });
  elements.createReqDialog.addEventListener("close", () => {
    status.textContent = "";
    delete status.dataset.state;
  });
  document.getElementById(`download-${script}`).addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([source], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  });
}

function renderSsdDescription() {
  const fields = new FormData(ssdForm);
  const value = (name: string) => String(fields.get(name) ?? "").trim();
  const service = value("service");
  const organization = value("organization");
  const azureUrl = service && organization
    ? `https://dev.azure.com/OrgClaroColombia/${encodeURIComponent(organization)}/_git/${encodeURIComponent(service)}`
    : "";
  const hour = Number(new Intl.DateTimeFormat("en", {
    timeZone: "America/Bogota", hour: "numeric", hourCycle: "h23",
  }).format(new Date()));
  const preset = value("notePreset") === "environment-only"
    ? "Solo se modificaron variables de entorno. Si corresponde, solicitamos enfocar la revisión en este cambio y aplicar los controles requeridos."
    : "";
  const note = [preset, value("note")].filter(Boolean).join("\n");
  const description = [
    hour < 12 ? "Buenos días," : "Buenas tardes,",
    "",
    "Solicito amablemente la validación de la documentación de estándares del microservicio.",
    "",
    `Nombre de microservicio: ${service}`,
    `Tecnología de compilación: ${value("technology")}`,
    `Url azure: ${azureUrl}`,
    "Rama: qa",
    `Código de pullrequest: ${value("pullRequest")}`,
    "",
    `Proyecto: ${value("project")}`,
    ...(note ? ["", `Nota: ${note}`] : []),
  ].join("\n");
  ssdPreview.textContent = description;
  return description;
}

ssdChoice.addEventListener("click", () => {
  elements.createReqChoices.hidden = true;
  ssdGuide.hidden = false;
  renderSsdDescription();
  document.querySelector("#ssd-service").focus();
});
document.querySelector("#ssd-back").addEventListener("click", () => {
  ssdGuide.hidden = true;
  elements.createReqChoices.hidden = false;
  ssdChoice.focus();
});
ssdForm.addEventListener("input", () => {
  ssdCopyStatus.textContent = "";
  renderSsdDescription();
});
ssdForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!ssdForm.reportValidity()) return;
  try {
    await navigator.clipboard.writeText(renderSsdDescription());
    ssdCopyStatus.textContent = "Descripción copiada";
  } catch {
    ssdCopyStatus.textContent = "No se pudo copiar la descripción";
  }
});

function closeMessageEditor() {
  messageEditor.hidden = true;
  messagePreview.hidden = false;
  messageActions.hidden = false;
}

elements.createReqButton.addEventListener("click", () => {
  try {
    const saved = localStorage.getItem(userMessageStorageKey());
    messagePreview.textContent = saved?.trim() ? saved : defaultMessage;
  } catch { messagePreview.textContent = defaultMessage; }
  elements.createReqDialog.showModal();
});
document.querySelector("#create-req-close").addEventListener("click", () => elements.createReqDialog.close());
document.querySelector("#create-req-edit").addEventListener("click", () => {
  messageInput.value = messagePreview.textContent.trim();
  messagePreview.hidden = true;
  messageActions.hidden = true;
  messageEditor.hidden = false;
  copyStatus.textContent = "";
  delete copyStatus.dataset.state;
  messageInput.setSelectionRange(0, 0);
  messageInput.focus({ preventScroll: true });
});
document.querySelector("#create-req-cancel-edit").addEventListener("click", () => {
  closeMessageEditor();
  copyStatus.textContent = "";
  document.querySelector("#create-req-edit").focus();
});
document.querySelector("#create-req-save").addEventListener("click", () => {
  const message = messageInput.value.trim();
  if (!message) {
    copyStatus.dataset.state = "error";
    copyStatus.textContent = "Ingresa un mensaje antes de guardar";
    return;
  }
  try {
    localStorage.setItem(userMessageStorageKey(), message);
    messagePreview.textContent = message;
    closeMessageEditor();
    copyStatus.dataset.state = "success";
    copyStatus.textContent = "Plantilla guardada";
    document.querySelector("#create-req-edit").focus();
  } catch {
    copyStatus.dataset.state = "error";
    copyStatus.textContent = "No se pudo guardar la plantilla";
  }
});
document.querySelector("#create-req-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(messagePreview.textContent.trim());
    copyStatus.dataset.state = "success";
    copyStatus.textContent = "Mensaje copiado";
  } catch {
    copyStatus.dataset.state = "error";
    copyStatus.textContent = "No se pudo copiar el mensaje";
  }
});
document.querySelector("#static-analysis-choice").addEventListener("click", () => {
  elements.createReqChoices.hidden = true;
  elements.staticAnalysisGuide.hidden = false;
  document.querySelector("#create-req-back").focus();
});
document.querySelector("#create-req-back").addEventListener("click", () => {
  copyStatus.textContent = "";
  delete copyStatus.dataset.state;
  closeMessageEditor();
  elements.staticAnalysisGuide.hidden = true;
  elements.createReqChoices.hidden = false;
  document.querySelector("#static-analysis-choice").focus();
});
elements.createReqDialog.addEventListener("close", () => {
  copyStatus.textContent = "";
  delete copyStatus.dataset.state;
  closeMessageEditor();
  elements.staticAnalysisGuide.hidden = true;
  ssdGuide.hidden = true;
  ssdCopyStatus.textContent = "";
  elements.createReqChoices.hidden = false;
  elements.createReqButton.focus();
});

document.querySelector("#req-details-close").addEventListener("click", () => elements.detailsDialog.close());

const portalAccountEditor = document.querySelector("#portal-account-editor");
document.querySelector("#portal-account-add").addEventListener("click", () => openPortalAccountEditor());
document.querySelector("#credentials-cancel").addEventListener("click", () => portalAccountEditor.close());
portalAccountEditor.addEventListener("close", () => {
  document.querySelector("#credentials-password").value = "";
  elements.credentialsButton.focus();
});

elements.credentialsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const username = document.querySelector("#credentials-username");
  const password = document.querySelector("#credentials-password");
  const submit = elements.credentialsForm.querySelector('button[type="submit"]');
  if (submit.disabled) return;
  const renewing = username.readOnly;
  submit.disabled = true;
  setLoading(submit, true);
  submit.textContent = "Guardando...";
  try {
    await api("/api/auth/renew", {
      method: "POST",
      body: JSON.stringify({ username: username.value.trim(), password: password.value }),
    });
    password.value = "";
    portalAccountEditor.close();
    toast(renewing ? "Sesión renovada" : "Cuenta guardada");
    await loadDashboard(true);
  } catch (error) {
    toast(errorMessage(error));
  } finally {
    password.value = "";
    submit.disabled = false;
    setLoading(submit, false);
    submit.textContent = "Guardar sesión";
  }
});

elements.addForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = document.querySelector("#add-req");
  const reqs = parseReqList(input.value);
  if (!reqs.length) { toast("Ingresa al menos una REQ"); return; }
  const button = elements.addForm.querySelector('button[type="submit"]');
  if (button?.disabled) return;
  button.disabled = true;
  setLoading(button, true);
  try {
    await api("/api/reqs", { method: "POST", body: JSON.stringify({ reqs }) });
    input.value = "";
    document.querySelector("#add-dialog")?.close?.();
    await loadDashboard();
    toast(`Lista actualizada: ${reqs.length} REQ procesadas. Las REQ nuevas se consultarán automáticamente.`);
  } catch (error) { toast(errorMessage(error)); }
  finally { button.disabled = false; setLoading(button, false); }
});

elements.queryForm.addEventListener("submit", (event) => {
  event.preventDefault();
  queryReq(normalizeReq(document.querySelector("#query-req").value));
});

elements.queryResult.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  if (target.closest("[data-query-renew]")) openCredentialsDialog();
  if (target.closest("[data-query-retry]") && queryResultReq) {
    document.querySelector("#query-req").value = queryResultReq;
    document.querySelector("#query-req").focus();
    void queryReq(queryResultReq);
  }
});

for (const container of [elements.queryResult, elements.detailsContent]) {
  container.addEventListener("click", (event) => {
    const button = event.target.closest("[data-download-url]");
    if (button) downloadAttachment(button.dataset.downloadUrl, button.dataset.downloadName, button,
      container === elements.queryResult ? queryResultReq : elements.detailsDialog.dataset.req);
    const copy = event.target.closest("[data-copy]");
    if (copy) copyReq(copy.dataset.copy);
  });
}

const prEditor = document.querySelector("#pr-link-dialog") as HTMLDialogElement;
const prEditorForm = document.querySelector("#pr-link-form") as HTMLFormElement;
const prEditorInput = document.querySelector("#pr-link-urls") as HTMLTextAreaElement;
const prEditorError = document.querySelector("#pr-link-error") as HTMLElement;
let editingPr: string | null = null;
prEditorForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!editingPr) return;
  const urls = prEditorInput.value.split(/\r?\n/).map((url) => url.trim()).filter(Boolean).map(azurePrUrl);
  if (!urls.length || urls.some((url) => !url)) {
    prEditorError.textContent = "Ingresa una URL válida de pull request de Azure DevOps por línea.";
    return;
  }
  try {
    localStorage.setItem(prOverrideKey(editingPr), JSON.stringify([...new Set(urls)]));
  } catch {
    prEditorError.textContent = "No se pudieron guardar los enlaces en este navegador.";
    return;
  }
  prEditor.close();
  gridApi?.refreshCells({ force: true, columns: ["actions"] });
});

elements.detailsContent.addEventListener("click", (event) => {
  if (!event.target.closest("[data-edit-pr]")) return;
  const req = elements.detailsDialog.dataset.req;
  const result = state.resultsByReq.get(req);
  if (!result) return;
  editingPr = req;
  prEditorInput.value = Array.from(dashboardPrLinks(req, result)).join("\n");
  prEditorError.textContent = "";
  prEditor.showModal();
});

elements.detailsContent.addEventListener("submit", async (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.matches("[data-project-editor]")) return;
  event.preventDefault();
  const req = elements.detailsDialog.dataset.req;
  if (!req || elements.detailsDialog.dataset.sharedOwner) return;
  const button = form.querySelector("button");
  const errorOutput = form.querySelector("[data-project-error]");
  const input = form.querySelector<HTMLInputElement>("[name=projectName]");
  if (!button || button.disabled || !errorOutput || !input) return;
  button.disabled = true;
  errorOutput.textContent = "";
  try {
    const saved = await api<{ projectName: string | null }>(`/api/reqs/${encodeURIComponent(req)}/project`, {
      method: "PUT", body: JSON.stringify({ projectName: input.value.trim() || null }),
    });
    const refresh = loadDashboard(true);
    const dashboard = state.dashboard;
    if (dashboard?.reqs.includes(req)) {
      const overrides = dashboard.projectOverrides ??= {};
      if (saved.projectName === null) delete overrides[req];
      else overrides[req] = saved.projectName;
      renderRows(dashboard.reqs, dashboard.results, dashboard.progress, dashboard.monitor);
    }
    if (form.isConnected) {
      elements.detailsContent.innerHTML = renderStoredDetails(state.resultsByReq.get(req) ?? { req });
      elements.detailsContent.querySelector("[data-project-editor]")?.closest("details")?.querySelector("summary")?.focus();
    }
    toast("Proyecto guardado");
    await refresh;
  } catch (error) {
    errorOutput.textContent = errorMessage(error);
  } finally {
    button.disabled = false;
  }
});

elements.list.addEventListener("click", async (event) => {
  const copyButton = event.target.closest("[data-copy]");
  if (copyButton) {
    await copyReq(copyButton.dataset.copy);
    return;
  }
  const detailsButton = event.target.closest("[data-details]");
  if (detailsButton) {
    toggleDetails(detailsButton);
    return;
  }
  const queryButton = event.target.closest("[data-query]");
  const shareButton = event.target.closest("[data-share-req]");
  if (shareButton) {
    shareButton.closest("[popover]")?.hidePopover();
    openSharing(shareButton.dataset.shareReq);
    return;
  }
  if (queryButton) {
    queryButton.closest("[popover]")?.hidePopover();
    const lookup = document.querySelector("#lookup-dialog");
    if (!lookup.open) lookup.showModal();
    document.querySelector("#query-req").value = queryButton.dataset.query;
    queryReq(queryButton.dataset.query, queryButton);
    return;
  }
  const lockButton = event.target.closest("[data-lock]");
  if (lockButton) {
    if (state.runRequestPending || state.dashboard?.monitor?.activeTask) return;
    lockButton.disabled = true;
    setLoading(lockButton, true);
    state.runRequestPending = true;
    updateRunSelection();
    try {
      const locked = lockButton.dataset.locked !== "true";
      await api(`/api/reqs/${encodeURIComponent(lockButton.dataset.lock)}/lock`, {
        method: "PUT", body: JSON.stringify({ locked }),
      });
      await loadDashboard();
      toast(locked ? "REQ bloqueada" : "REQ desbloqueada");
    } catch (error) { toast(errorMessage(error)); }
    finally { state.runRequestPending = false; updateRunSelection(); lockButton.disabled = false; setLoading(lockButton, false); }
    return;
  }
  const deleteButton = event.target.closest("[data-delete]");
  if (!deleteButton || !window.confirm(`¿Dejar de monitorear ${deleteButton.dataset.delete}?`)) return;
  deleteButton.disabled = true;
  setLoading(deleteButton, true);
  try {
    await api(`/api/reqs/${encodeURIComponent(deleteButton.dataset.delete)}`, { method: "DELETE" });
    await loadDashboard();
    toast("REQ eliminada del monitoreo");
  } catch (error) { toast(errorMessage(error)); }
  finally { deleteButton.disabled = false; setLoading(deleteButton, false); }
});

elements.run.addEventListener("click", () => runManualMonitor(selectedReqs(), "selected"));
elements.runAll.addEventListener("click", runAllReqs);
elements.clearSelection.addEventListener("click", () => {
  gridApi?.deselectAll();
  elements.runAll.focus();
});

elements.clearFilters.addEventListener("click", clearTableFilters);
narrowGrid?.addEventListener("change", ({ matches }) => {
  gridApi?.setColumnsVisible(secondaryGridColumns, !matches);
  gridApi?.refreshCells({ force: true, columns: ["req"] });
  gridApi?.resetRowHeights();
});
for (const input of Object.values(primaryFilters)) input?.addEventListener("input", () => gridApi?.onFilterChanged());
latestReqFilter?.addEventListener("change", () => gridApi?.onFilterChanged());
for (const button of document.querySelectorAll("[data-triage]")) {
  button.addEventListener("click", () => {
    const group = button.dataset.triage;
    selectedTriage = selectedTriage === group ? "all" : group;
    if (reviewDateFollowsToday) {
      reviewDateFollowsToday = false;
      elements.tableFilters.reviewedDate.value = "";
    }
    gridApi?.onFilterChanged();
  });
}
document.querySelector("#active-filters").addEventListener("click", async (event) => {
  const key = event.target.closest("[data-remove-filter]")?.dataset.removeFilter;
  if (!key) return;
  if (key === "triage") selectedTriage = "all";
  else if (key === "latestReq" && latestReqFilter) latestReqFilter.checked = false;
  else {
    const input = primaryFilters[key] ?? elements.tableFilters[key];
    if (!input) return;
    input.value = key === "blocked" ? "all" : "";
    if (key === "reviewedDate") reviewDateFollowsToday = false;
    if (key === "project") updateFilterOptions(availableFilterRows);
  }
  gridApi?.onFilterChanged();
  primaryFilters.search?.focus();
});
for (const field of searchableFilterFields) {
  const input = elements.tableFilters[field];
  const list = elements.filterOptions[field];
  input.addEventListener("focus", () => { if (openSearchField !== field) showSearchOptions(field); });
  input.addEventListener("click", () => { if (openSearchField !== field) showSearchOptions(field); });
  input.addEventListener("input", () => {
    if (openSearchField === field) {
      renderSearchOptions(field, input.value);
      activeSearchIndex = -1;
      input.removeAttribute("aria-activedescendant");
    }
    if (field === "project") updateFilterOptions(availableFilterRows);
    gridApi?.onFilterChanged();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { closeSearchOptions(); return; }
    if (event.key === "Tab") { closeSearchOptions(); return; }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Enter") return;
    if (openSearchField !== field) showSearchOptions(field);
    const choices = visibleSearchChoices[field] ?? [];
    if (!choices.length) return;
    event.preventDefault();
    if (event.key === "Enter") {
      if (activeSearchIndex < 0) return;
      input.value = choices[activeSearchIndex];
      closeSearchOptions();
      if (field === "project") updateFilterOptions(availableFilterRows);
      gridApi?.onFilterChanged();
      return;
    }
    activeSearchIndex = event.key === "ArrowDown"
      ? (activeSearchIndex + 1) % choices.length : (activeSearchIndex + choices.length - 1) % choices.length;
    const option = list.querySelector(`[data-index="${activeSearchIndex}"]`);
    list.querySelector(".is-active")?.classList.remove("is-active");
    option.classList.add("is-active");
    input.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  });
  list.addEventListener("pointerdown", (event) => {
    if (event.target.closest("[data-index]")) event.preventDefault();
  });
  list.addEventListener("click", (event) => {
    const option = event.target.closest("[data-index]");
    if (!option || !list.contains(option)) return;
    input.value = visibleSearchChoices[field][Number(option.dataset.index)];
    input.focus({ preventScroll: true });
    closeSearchOptions();
    if (field === "project") updateFilterOptions(availableFilterRows);
    gridApi?.onFilterChanged();
  });
  document.querySelector(`[data-filter-toggle="${field}"]`).addEventListener("click", () => {
    if (openSearchField === field) closeSearchOptions();
    else {
      showSearchOptions(field);
      input.focus({ preventScroll: true });
    }
  });
}
elements.tableFilters.blocked.addEventListener("change", () => gridApi?.onFilterChanged());
for (const field of ["reviewedDate", "createdDate"]) {
  const onDateChange = () => {
    if (field === "reviewedDate") reviewDateFollowsToday = false;
    gridApi?.onFilterChanged();
  };
  elements.tableFilters[field].addEventListener("input", onDateChange);
  elements.tableFilters[field].addEventListener("change", onDateChange);
}
document.addEventListener("pointerdown", (event) => {
  if (openSearchField && !event.target.closest(`.search-filter[data-filter="${openSearchField}"]`)) closeSearchOptions();
});
function updateDateSort() {
  updateDateSortButtons();
  if (!gridApi) return;
  const field = elements.sortDate.value;
  if (!dateSortFields.includes(field)) return;
  gridApi.applyColumnState({ state: [{ colId: field, sort: dateSortDirections.get(`${activeDateSortControl}:${field}`) ?? "desc" }],
    defaultState: { sort: null } });
}
const dateSortButtons = Array.from(document.querySelectorAll("[data-date-order]") as NodeListOf<HTMLButtonElement>);
function updateDateSortButtons() {
  const date = elements.sortDate.selectedOptions?.[0]?.textContent?.trim() ?? "fecha elegida";
  const field = elements.sortDate.value;
  for (const button of dateSortButtons) {
    const filter = button.closest(".search-filter, .filter-sort-control")?.querySelector("label")?.textContent?.trim() ?? "filtro";
    const direction = dateSortDirections.get(`${button.dataset.dateOrder}:${field}`) ?? "desc";
    const next = direction === "desc" ? "más antigua primero" : "más reciente primero";
    button.textContent = direction === "desc" ? "↓" : "↑";
    button.setAttribute("aria-label", `Ordenar REQ por ${date} desde ${filter}: cambiar a ${next}`);
    button.title = `Ordenar por ${date}: ${next}`;
    button.setAttribute("aria-pressed", String(button.dataset.dateOrder === activeDateSortControl));
  }
}
elements.sortDate.addEventListener("change", updateDateSort);
for (const button of dateSortButtons) button.addEventListener("click", () => {
  const field = elements.sortDate.value;
  const control = button.dataset.dateOrder ?? "date";
  const key = `${control}:${field}`;
  dateSortDirections.set(key, (dateSortDirections.get(key) ?? "desc") === "desc" ? "asc" : "desc");
  activeDateSortControl = control;
  updateDateSort();
});
updateDateSortButtons();

// --- Settings: categories with their own panels, pending changes and a guard against losing them. ---
type SettingsPanel = {
  dirty(): boolean;
  /** Returns true when everything was saved. */
  save(): Promise<boolean>;
  discard(): void;
  saveLabel?: string;
  dirtyText?: string;
  /** Panels with their own buttons hide the shared save bar and explain a blocked exit themselves. */
  ownControls?: boolean;
  block?(): void;
  open?(): void;
  leave?(): void;
};

const settingsDialog = document.querySelector("#settings-dialog") as HTMLDialogElement;
const settingsTabs = [...document.querySelectorAll("[data-settings-tab]")];
const settingsSavebar = document.querySelector("#settings-savebar") as HTMLElement;
const settingsSavebarText = document.querySelector("#settings-savebar-text") as HTMLElement;
const settingsSave = document.querySelector("#settings-save") as HTMLButtonElement;
const settingsPanels: Record<string, SettingsPanel> = {};
let activeSettingsTab = "view";

function registerSettingsPanel(id: string, panel: SettingsPanel) {
  settingsPanels[id] = panel;
}

function updateSavebar() {
  const panel = settingsPanels[activeSettingsTab];
  const dirty = Boolean(panel?.dirty());
  settingsSavebar.hidden = !dirty || Boolean(panel?.ownControls);
  settingsSavebar.classList.remove("attention");
  settingsSavebarText.textContent = dirty ? `● ${panel.dirtyText ?? "Tienes cambios sin guardar"}` : "";
  settingsSave.textContent = panel?.saveLabel ?? "Guardar cambios";
  for (const tab of settingsTabs) tab.dataset.dirty = String(dirty && tab.dataset.settingsTab === activeSettingsTab);
}

/** Leaving with pending changes is blocked and the way to resolve them is pointed out. */
function canLeaveSettings(): boolean {
  const panel = settingsPanels[activeSettingsTab];
  if (!panel?.dirty()) return true;
  if (panel.block) panel.block();
  else {
    settingsSavebar.hidden = false;
    settingsSavebar.classList.add("attention");
    settingsSavebarText.textContent = "⚠ Guarda o descarta los cambios para continuar";
    settingsSave.focus();
  }
  return false;
}

function selectSettingsTab(id: string): boolean {
  if (!settingsTabs.some((tab) => !tab.hidden && tab.dataset.settingsTab === id)) id = "view";
  if (id !== activeSettingsTab && !canLeaveSettings()) return false;
  if (id !== activeSettingsTab) settingsPanels[activeSettingsTab]?.leave?.();
  activeSettingsTab = id;
  for (const tab of settingsTabs) {
    const selected = tab.dataset.settingsTab === id;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    const panel = document.querySelector(`[data-settings-panel="${tab.dataset.settingsTab}"]`);
    if (panel) panel.hidden = !selected;
  }
  document.querySelector("#settings-content").scrollTop = 0;
  settingsPanels[id]?.open?.();
  updateSavebar();
  return true;
}

function openSettings(tab?: string) {
  if (!settingsDialog.open) settingsDialog.showModal();
  selectSettingsTab(tab ?? activeSettingsTab);
  void loadBackups();
  settingsTabs.find((candidate) => candidate.getAttribute("aria-selected") === "true")?.focus();
}

function closeSettings() {
  if (canLeaveSettings()) settingsDialog.close();
}

function refreshSettingsStatus() {
  const set = (id: string, text: string) => { document.querySelector(`#settings-status-${id}`).textContent = text; };
  set("view", `${viewPrefs.pinnedFilters.length} filtros fijados`);
  if (monitoringSaved.known) {
    set("monitoring", monitoringSaved.enabled
      ? `● Activo · cada ${monitoringSaved.interval} min · ${monitoringSaved.outside ? "cualquier horario" : "horario laboral"}`
      : "○ Pausado");
  }
  if (teamsState.known) set("notifications", teamsState.count ? `● ${teamsState.count} ${teamsState.count === 1 ? "destino" : "destinos"}` : "⚠ Sin configurar");
  if (backupData) {
    set("backups", backupData.settings.schedule.enabled
      ? `● Automáticas · ${backupFrequencyLabel(backupData.settings.schedule.everyHours).toLowerCase()}` : "○ Solo manuales");
  }
}

for (const tab of settingsTabs) {
  tab.addEventListener("click", () => {
    if (selectSettingsTab(tab.dataset.settingsTab!)) tab.focus();
  });
}
document.querySelector("#settings-tabs").addEventListener("keydown", (event: KeyboardEvent) => {
  const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>;
  const visibleTabs = settingsTabs.filter((tab) => !tab.hidden);
  const current = visibleTabs.indexOf(document.activeElement as HTMLElement);
  if (current < 0 || (!(event.key in keys) && event.key !== "Home" && event.key !== "End")) return;
  event.preventDefault();
  const next = event.key === "Home" ? 0 : event.key === "End" ? visibleTabs.length - 1
    : (current + keys[event.key] + visibleTabs.length) % visibleTabs.length;
  if (selectSettingsTab(visibleTabs[next].dataset.settingsTab!)) visibleTabs[next].focus();
});

document.querySelector("#settings-button").addEventListener("click", () => openSettings());
document.querySelector("#customize-view-button").addEventListener("click", () => {
  (document.querySelector("#advanced-filters") as HTMLDetailsElement).open = false;
  openSettings("view");
});

// The advanced filters float over the table instead of pushing it down; they close like any popover.
const advancedFilters = document.querySelector("#advanced-filters") as HTMLDetailsElement;
document.addEventListener("pointerdown", (event) => {
  if (advancedFilters.open && !advancedFilters.contains(event.target as Node)) advancedFilters.open = false;
});
advancedFilters.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || openSearchField) return;
  advancedFilters.open = false;
  (advancedFilters.querySelector("summary") as HTMLElement).focus();
}, true);
document.querySelector("#settings-close").addEventListener("click", closeSettings);
settingsDialog.addEventListener("cancel", (event) => { if (!canLeaveSettings()) event.preventDefault(); });
settingsDialog.addEventListener("close", () => {
  // A second Escape can still close the dialog; whatever was not saved is dropped, never half-applied.
  for (const panel of Object.values(settingsPanels)) {
    if (panel.dirty()) panel.discard();
    panel.leave?.();
  }
  for (const help of settingsDialog.querySelectorAll(".help-text") as NodeListOf<HTMLElement>) help.hidden = true;
  for (const button of settingsDialog.querySelectorAll("button.help")) button.setAttribute("aria-expanded", "false");
  updateSavebar();
  document.querySelector("#settings-button").focus();
});
document.querySelector("#settings-discard").addEventListener("click", () => {
  settingsPanels[activeSettingsTab]?.discard();
  updateSavebar();
});
settingsSave.addEventListener("click", async () => {
  const panel = settingsPanels[activeSettingsTab];
  if (!panel || settingsSave.getAttribute("aria-busy") === "true") return;
  setLoading(settingsSave, true);
  settingsSave.disabled = true;
  try {
    await panel.save();
  } finally {
    setLoading(settingsSave, false);
    settingsSave.disabled = false;
    updateSavebar();
  }
});

// Help icons show their explanation in place, so nothing extra opens on top of the settings.
settingsDialog.addEventListener("click", (event: MouseEvent) => {
  const button = (event.target as HTMLElement).closest("button.help") as HTMLButtonElement | null;
  if (!button) return;
  const target = document.getElementById(button.dataset.help!);
  const open = button.getAttribute("aria-expanded") !== "true";
  button.setAttribute("aria-expanded", String(open));
  if (target) target.hidden = !open;
});

// ----- Appearance and view: every change applies and is saved immediately. -----
const viewPositionDialog = document.querySelector("#view-position-dialog") as HTMLDialogElement;
const viewPosition = document.querySelector("#view-position") as HTMLSelectElement;
let positionSource: { kind: ViewKind; row: HTMLElement } | null = null;
let draggedRow: HTMLElement | null = null;
let dropRow: HTMLElement | null = null;

function clearViewDrop() {
  dropRow?.removeAttribute("data-drop-edge");
  dropRow = null;
}

for (const kind of ["filter", "indicator"] as const) {
  const list = document.querySelector(`#view-${kind}-list`) as HTMLOListElement;
  const group = viewGroups[kind];
  const rowOf = (event: Event) => (event.target as Element).closest<HTMLElement>("[data-view-id]");
  const handleOf = (event: Event) => (event.target as Element).closest<HTMLButtonElement>(".view-handle");
  const edgeOf = (event: DragEvent, row: HTMLElement) => {
    const bounds = row.getBoundingClientRect();
    return event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
  };

  list.addEventListener("change", (event) => {
    const toggle = event.target as HTMLInputElement;
    const id = rowOf(event)?.dataset.viewId;
    if (!id || toggle.type !== "checkbox") return;
    const active = viewPrefs[group.active];
    viewPrefs[group.active] = toggle.checked ? [...active, id] : active.filter((entry) => entry !== id);
    saveViewPrefs();
    group.apply();
    updateViewCount(kind);
    refreshSettingsStatus();
  });
  list.addEventListener("click", (event) => {
    const handle = handleOf(event);
    const row = rowOf(event);
    if (!handle || !row) return;
    const order = viewPrefs[group.order];
    const current = order.indexOf(row.dataset.viewId!);
    const label = group.defs.find(({ id }) => id === row.dataset.viewId)?.label;
    positionSource = { kind, row };
    document.querySelector("#view-position-title").textContent = `Reordenar ${label}`;
    viewPosition.replaceChildren(...order.map((_, index) => new Option(`${index + 1} de ${order.length}`, String(index))));
    viewPosition.selectedIndex = current;
    handle.focus({ preventScroll: true });
    viewPositionDialog.showModal();
  });
  list.addEventListener("dragstart", (event) => {
    const row = rowOf(event);
    if (!handleOf(event) || !row || !event.dataTransfer) return;
    draggedRow = row;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", row.dataset.viewId!);
  });
  list.addEventListener("dragover", (event) => {
    const row = rowOf(event);
    clearViewDrop();
    if (!row || draggedRow?.parentElement !== list || row === draggedRow) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    dropRow = row;
    row.dataset.dropEdge = edgeOf(event, row);
  });
  list.addEventListener("dragleave", (event) => {
    if (!list.contains(event.relatedTarget as Node | null)) clearViewDrop();
  });
  list.addEventListener("drop", (event) => {
    const target = rowOf(event);
    const source = draggedRow;
    clearViewDrop();
    if (!source || source.parentElement !== list || !target || target === source) return;
    event.preventDefault();
    const rows = Array.from(list.children);
    const from = rows.indexOf(source);
    const insertion = rows.indexOf(target) + (edgeOf(event, target) === "after" ? 1 : 0);
    moveViewRow(kind, source, insertion - (from < insertion ? 1 : 0));
    draggedRow = null;
  });
  list.addEventListener("dragend", () => {
    clearViewDrop();
    draggedRow = null;
  });
}
document.querySelector("#view-position-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const source = positionSource;
  viewPositionDialog.close();
  if (source) moveViewRow(source.kind, source.row, Number(viewPosition.value));
});
document.querySelector("#view-position-cancel").addEventListener("click", () => viewPositionDialog.close());
viewPositionDialog.addEventListener("close", () => {
  if (!viewPositionDialog.open) positionSource = null;
});
document.querySelector("#view-reset").addEventListener("click", () => {
  resetViewPrefs();
  applyViewLayout();
  applyIndicatorLayout();
  renderViewDialog();
  refreshSettingsStatus();
  document.querySelector("#view-status").textContent = "Vista restablecida a los valores predeterminados";
  document.querySelector("#view-reset").focus();
});
registerSettingsPanel("view", { dirty: () => false, save: async () => true, discard() {}, open: () => renderViewDialog() });

// ----- Monitoring: switch for the automatic monitor, its interval and the schedule. -----
const monitorEnabled = document.querySelector("#monitor-enabled") as HTMLInputElement;
const intervalInput = document.querySelector("#interval-minutes") as HTMLInputElement;
const intervalRow = document.querySelector("#monitor-interval-row") as HTMLElement;
const intervalError = document.querySelector("#interval-error") as HTMLElement;
const scheduleRadios = [...document.querySelectorAll('input[name="schedule"]')];
const monitoringSaved = { known: false, enabled: true, interval: 15, outside: false };
let lastActiveInterval = 15;

function monitoringValues() {
  return {
    enabled: monitorEnabled.checked,
    interval: Number(intervalInput.value),
    outside: scheduleRadios.find((radio) => radio.checked)?.value === "any",
  };
}

function monitoringDirty() {
  if (!monitoringSaved.known) return false;
  const value = monitoringValues();
  return value.enabled !== monitoringSaved.enabled || (value.enabled && value.interval !== monitoringSaved.interval) ||
    value.outside !== monitoringSaved.outside;
}

function syncMonitoringControls() {
  intervalRow.hidden = !monitorEnabled.checked;
  document.querySelector("#monitor-enabled-hint").textContent = monitorEnabled.checked
    ? "Revisa las REQ por su cuenta con la frecuencia elegida." : "Pausado: las REQ solo se revisan manualmente.";
}

function writeMonitoringControls(value: { enabled: boolean; interval: number; outside: boolean }) {
  monitorEnabled.checked = value.enabled;
  intervalInput.value = String(value.interval);
  for (const radio of scheduleRadios) radio.checked = (radio.value === "any") === value.outside;
  intervalError.textContent = "";
  syncMonitoringControls();
}

function renderMonitoring(data: DashboardPayload) {
  const interval = data.settings?.intervalMinutes ?? data.schedule?.intervalMinutes ?? 15;
  if (interval > 0) lastActiveInterval = interval;
  const editing = monitoringDirty();
  Object.assign(monitoringSaved, { known: true, enabled: interval > 0, interval: interval > 0 ? interval : lastActiveInterval,
    outside: data.settings?.allowOutsideHoursRuns === true });
  if (!editing) writeMonitoringControls(monitoringSaved);
  const busy = Boolean(data.monitor?.activeTask);
  for (const radio of scheduleRadios) radio.disabled = busy;
  document.querySelector("#schedule-group").toggleAttribute("data-busy", busy);
  refreshSettingsStatus();
  updateSavebar();
}

for (const control of [monitorEnabled, intervalInput, ...scheduleRadios]) {
  control.addEventListener(control === intervalInput ? "input" : "change", () => {
    intervalError.textContent = "";
    syncMonitoringControls();
    updateSavebar();
  });
}

registerSettingsPanel("monitoring", {
  dirty: monitoringDirty,
  discard: () => writeMonitoringControls(monitoringSaved),
  async save() {
    const value = monitoringValues();
    if (value.enabled && (!Number.isInteger(value.interval) || value.interval < 1 || value.interval > 1440)) {
      intervalError.textContent = "El intervalo debe ser un número entero entre 1 y 1440 minutos";
      intervalInput.focus();
      return false;
    }
    try {
      if (value.enabled !== monitoringSaved.enabled || (value.enabled && value.interval !== monitoringSaved.interval)) {
        await api("/api/settings/interval", { method: "PUT", body: JSON.stringify({ intervalMinutes: value.enabled ? value.interval : 0 }) });
      }
      if (value.outside !== monitoringSaved.outside) {
        await api("/api/settings/outside-hours", { method: "PUT", body: JSON.stringify({ allowOutsideHoursRuns: value.outside }) });
      }
      await loadDashboard(true);
      toast("Monitoreo actualizado");
      return true;
    } catch (error) {
      await loadDashboard(true);
      toast(errorMessage(error));
      return false;
    }
  },
  saveLabel: "Guardar cambios",
  dirtyText: "Cambios de monitoreo sin guardar",
});

// ----- Notifications: Teams destinations as a list with add, edit, delete and on-demand reveal. -----
const teamsForm = document.querySelector("#teams-settings-form") as HTMLFormElement;
const teamsInput = document.querySelector("#teams-destination-url") as HTMLInputElement;
const teamsList = document.querySelector("#teams-list") as HTMLElement;
const teamsEmpty = document.querySelector("#teams-empty") as HTMLElement;
const teamsAdd = document.querySelector("#teams-add") as HTMLButtonElement;
const teamsFormError = document.querySelector("#teams-form-error") as HTMLElement;
const TEAMS_LIMIT = 10;
const teamsState = { known: false, count: 0, destinations: [] as { host: string }[] };
let teamsEditing: "append" | number | null = null;
let teamsDeleting: number | null = null;
const teamsRevealed = new Map<number, string>();
let teamsRevealRequest: AbortController | undefined;

function hideTeamsUrls() {
  teamsRevealRequest?.abort();
  teamsRevealRequest = undefined;
  teamsRevealed.clear();
}

function renderTeamsList() {
  const { count, destinations } = teamsState;
  document.querySelector("#teams-destination-count").textContent = count
    ? `${count} de ${TEAMS_LIMIT} destinos configurados` : "Ninguno configurado";
  teamsEmpty.hidden = count > 0;
  teamsAdd.disabled = count >= TEAMS_LIMIT || teamsEditing !== null;
  teamsAdd.title = count >= TEAMS_LIMIT ? "Alcanzaste el máximo de destinos" : "";
  teamsList.replaceChildren(...Array.from({ length: count }, (_, index) => {
    const row = document.createElement("li");
    row.dataset.slot = String(index);
    const name = `Destino ${index + 1}`;
    const main = document.createElement("div");
    main.className = "destination-main";
    main.innerHTML = `<strong>${name}</strong><small>${escapeHtml(destinations[index]?.host || "Microsoft Teams")}</small>`;
    const status = document.createElement("span");
    status.className = "status-chip ok";
    status.textContent = "✓ Configurado";
    const actions = document.createElement("div");
    actions.className = "row-controls";
    const make = (action: string, label: string, aria = `${label} ${name.toLowerCase()}`) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = action === "delete-confirm" ? "danger" : "ghost";
      button.dataset.teamsAction = action;
      button.textContent = label;
      button.setAttribute("aria-label", aria);
      return button;
    };
    if (teamsDeleting === index) {
      const ask = document.createElement("span");
      ask.className = "confirm-text";
      ask.textContent = "¿Eliminar este destino?";
      actions.append(ask, make("delete-cancel", "Cancelar", `Cancelar la eliminación de ${name.toLowerCase()}`),
        make("delete-confirm", "Eliminar", `Confirmar eliminación de ${name.toLowerCase()}`));
    } else {
      const reveal = make("reveal", teamsRevealed.has(index) ? "Ocultar URL" : "Mostrar URL",
        `${teamsRevealed.has(index) ? "Ocultar" : "Mostrar"} la URL de ${name.toLowerCase()}`);
      reveal.setAttribute("aria-expanded", String(teamsRevealed.has(index)));
      actions.append(reveal, make("edit", "Editar"), make("delete", "Eliminar"));
    }
    row.append(main, status, actions);
    if (teamsRevealed.has(index)) {
      const url = document.createElement("code");
      url.className = "destination-url";
      url.textContent = teamsRevealed.get(index)!;
      row.append(url);
    }
    return row;
  }));
}

function renderTeams(webhook: { count: number; destinations?: { host: string }[] }) {
  const signature = JSON.stringify([webhook.count, webhook.destinations]);
  if (teamsState.known && signature === JSON.stringify([teamsState.count, teamsState.destinations])) return;
  Object.assign(teamsState, { known: true, count: webhook.count, destinations: webhook.destinations ?? [] });
  hideTeamsUrls();
  teamsDeleting = null;
  renderTeamsList();
  refreshSettingsStatus();
}

function openTeamsForm(slot: "append" | number) {
  teamsEditing = slot;
  teamsDeleting = null;
  teamsInput.value = "";
  teamsFormError.textContent = "";
  document.querySelector("#teams-form-title").textContent = slot === "append" ? "Agregar destino" : `Editar destino ${Number(slot) + 1}`;
  teamsForm.hidden = false;
  renderTeamsList();
  teamsInput.focus();
}

function closeTeamsForm(focus?: HTMLElement | null) {
  teamsEditing = null;
  teamsInput.value = "";
  teamsFormError.textContent = "";
  teamsForm.hidden = true;
  renderTeamsList();
  focus?.focus();
}

teamsAdd.addEventListener("click", () => openTeamsForm("append"));
document.querySelector("#teams-cancel").addEventListener("click", () => {
  const slot = teamsEditing;
  closeTeamsForm(typeof slot === "number" ? teamsList.querySelector(`[data-slot="${slot}"] [data-teams-action="edit"]`) : teamsAdd);
});
teamsInput.addEventListener("input", () => { teamsFormError.textContent = ""; });
teamsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = document.querySelector("#teams-save") as HTMLButtonElement;
  if (button.getAttribute("aria-busy") === "true" || teamsEditing === null) return;
  if (!teamsInput.value.trim()) {
    teamsFormError.textContent = "Pega la URL del webhook para guardar el destino";
    teamsInput.focus();
    return;
  }
  button.disabled = true;
  setLoading(button, true);
  try {
    const { teamsWebhook } = await api<{ teamsWebhook: { count: number; destinations?: { host: string }[] } }>("/api/settings/teams-webhook", {
      method: "PUT", body: JSON.stringify({ slot: teamsEditing, url: teamsInput.value }),
    });
    teamsState.known = false;
    closeTeamsForm(teamsAdd);
    renderTeams(teamsWebhook);
    updateSavebar();
    toast("Destino de Teams guardado");
  } catch (error) {
    teamsFormError.textContent = errorMessage(error);
    teamsInput.focus();
  } finally {
    button.disabled = false;
    setLoading(button, false);
  }
});

teamsList.addEventListener("click", async (event) => {
  const button = (event.target as HTMLElement).closest("[data-teams-action]") as HTMLButtonElement | null;
  const slot = Number((button?.closest("[data-slot]") as HTMLElement | null)?.dataset.slot);
  if (!button || Number.isNaN(slot)) return;
  const action = button.dataset.teamsAction;
  if (action === "edit") return openTeamsForm(slot);
  if (action === "delete") {
    teamsDeleting = slot;
    renderTeamsList();
    return (teamsList.querySelector(`[data-slot="${slot}"] [data-teams-action="delete-cancel"]`) as HTMLElement | null)?.focus();
  }
  if (action === "delete-cancel") {
    teamsDeleting = null;
    renderTeamsList();
    return (teamsList.querySelector(`[data-slot="${slot}"] [data-teams-action="delete"]`) as HTMLElement | null)?.focus();
  }
  if (action === "delete-confirm") {
    button.disabled = true;
    setLoading(button, true);
    try {
      const { teamsWebhook } = await api<{ teamsWebhook: { count: number; destinations?: { host: string }[] } }>("/api/settings/teams-webhook", {
        method: "DELETE", body: JSON.stringify({ slot }),
      });
      teamsState.known = false;
      renderTeams(teamsWebhook);
      toast("Destino de Teams eliminado");
      teamsAdd.focus();
    } catch (error) {
      teamsDeleting = null;
      renderTeamsList();
      toast(errorMessage(error));
    }
    return;
  }
  if (action === "reveal") {
    if (teamsRevealed.has(slot)) {
      teamsRevealed.delete(slot);
      renderTeamsList();
      return (teamsList.querySelector(`[data-slot="${slot}"] [data-teams-action="reveal"]`) as HTMLElement | null)?.focus();
    }
    const request = new AbortController();
    teamsRevealRequest = request;
    button.disabled = true;
    try {
      const response = await fetch("/api/settings/teams-webhook/reveal", { method: "POST", signal: request.signal });
      if (!response.ok) throw new Error("No se pudo mostrar la URL de Teams");
      const { urls } = await response.json() as { urls: string[] };
      if (teamsRevealRequest !== request || !settingsDialog.open) return;
      teamsRevealed.set(slot, urls[slot] ?? "");
      renderTeamsList();
      (teamsList.querySelector(`[data-slot="${slot}"] [data-teams-action="reveal"]`) as HTMLElement | null)?.focus();
    } catch (error) {
      if (!request.signal.aborted) toast("No se pudo mostrar la URL de Teams");
      button.disabled = false;
    }
  }
});

registerSettingsPanel("notifications", {
  dirty: () => !teamsForm.hidden && teamsInput.value.trim() !== "",
  discard: () => closeTeamsForm(),
  async save() { teamsForm.requestSubmit(); return true; },
  ownControls: true,
  block() {
    teamsFormError.textContent = "⚠ Guarda o cancela este destino para continuar";
    teamsInput.focus();
  },
  leave() { hideTeamsUrls(); if (teamsDeleting !== null) { teamsDeleting = null; } if (teamsState.known) renderTeamsList(); },
});
teamsInput.addEventListener("input", updateSavebar);

// ----- Backups: status, schedule, history, Google Drive, key and guided restore. -----
const backupFrequencies: [number, string][] = [[1, "Cada hora"], [6, "Cada 6 horas"], [12, "Cada 12 horas"],
  [24, "Una vez al día"], [48, "Cada 2 días"], [168, "Una vez por semana"], [720, "Cada 30 días"]];
const backupKinds = { manual: "Manual", scheduled: "Automática", preventive: "Preventiva", imported: "Importada" };
const backupStates = { ok: "✓ Correcta", partial: "⚠ Solo local", error: "✕ Con error" };
const driveStates = { ok: "Drive: subida correcta", error: "Drive: no se pudo subir", off: "" };
type BackupStatusPayload = any;
let backupData: BackupStatusPayload = null;
let backupTimer: number | null = null;
let restoringBackup: string | null = null;
let restoreOrigin: HTMLElement | null = null;

function backupFrequencyLabel(hours: number) {
  return backupFrequencies.find(([value]) => value === hours)?.[1] ?? `Cada ${hours} horas`;
}

const backupAuto = document.querySelector("#backup-auto") as HTMLInputElement;
const backupHours = document.querySelector("#backup-hours") as HTMLSelectElement;
const backupKeep = document.querySelector("#backup-keep") as HTMLInputElement;
const restorePanel = document.querySelector("#backup-restore-panel") as HTMLElement;

function backupMessage(text: string, isError = false) {
  const element = document.querySelector("#backup-message");
  element.textContent = text;
  element.className = isError ? "backup-message error" : "backup-message";
}

function backupSize(bytes: number) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

let backupControlsWritten = false;

function backupDirty() {
  if (!backupData || !backupControlsWritten) return false;
  const saved = backupData.settings;
  return backupAuto.checked !== saved.schedule.enabled || Number(backupHours.value) !== saved.schedule.everyHours ||
    Number(backupKeep.value) !== saved.retention.keep;
}

function writeBackupControls() {
  if (!backupData) return;
  const { schedule, retention } = backupData.settings;
  const options = backupFrequencies.some(([value]) => value === schedule.everyHours)
    ? backupFrequencies : [...backupFrequencies, [schedule.everyHours, backupFrequencyLabel(schedule.everyHours)] as [number, string]];
  backupHours.replaceChildren(...options.map(([value, label]) => new Option(label, String(value))));
  backupHours.value = String(schedule.everyHours);
  backupAuto.checked = schedule.enabled;
  backupKeep.value = String(retention.keep);
  backupControlsWritten = true;
}

function renderBackups() {
  const data = backupData;
  if (!data) return;
  const editing = backupDirty();
  const lastEntry = data.lastSuccess;
  document.querySelector("#backup-last").textContent = lastEntry ? formatDate(lastEntry.createdAt) : "Aún no hay copias";
  const auto = data.settings.schedule;
  document.querySelector("#backup-auto-summary").textContent = auto.enabled ? `● ${backupFrequencyLabel(auto.everyHours)}` : "○ Desactivadas";
  document.querySelector("#backup-next").textContent = auto.enabled && data.nextDue
    ? `Próxima: ${Date.parse(data.nextDue) <= Date.now() ? "en unos minutos" : formatDate(data.nextDue)}` : "";
  document.querySelector("#backup-destination").textContent = data.drive.connected ? "Este servidor y Google Drive" : "Solo este servidor";
  if (!editing) writeBackupControls();
  backupHours.disabled = !backupAuto.checked;
  document.querySelector("#backup-key-callout").hidden = !data.key.configured || data.key.acknowledged;
  document.querySelector("#backup-key-summary").textContent = !data.key.configured ? "Se crea con la primera copia"
    : data.key.acknowledged ? "✓ Guardada" : "⚠ Sin confirmar";
  document.querySelector("#backup-key-note").textContent = data.key.acknowledged
    ? "Las copias están cifradas con una clave guardada en este servidor. La necesitas para abrirlas en otro."
    : "Guarda esta clave fuera de este servidor. Sin ella no se puede abrir ninguna copia si el servidor se pierde.";
  const link = data.drive.link;
  document.querySelector("#drive-status").textContent = data.drive.connected ? "Conectado: cada copia también se sube a tu Drive."
    : link.status === "error" ? `No se pudo conectar: ${link.message}` : link.status === "waiting" ? "Esperando tu autorización en Google…" : "No conectado";
  document.querySelector("#drive-summary").textContent = data.drive.connected ? "✓ Conectado" : link.status === "waiting" ? "Esperando autorización" : "○ No conectado";
  if (link.status === "waiting" || link.status === "error") (document.querySelector("#backup-drive-section") as HTMLDetailsElement).open = true;
  document.querySelector("#drive-connect").hidden = data.drive.connected;
  document.querySelector("#drive-disconnect").hidden = !data.drive.connected;
  const clientId = document.querySelector("#drive-client-id") as HTMLInputElement;
  const secret = document.querySelector("#drive-client-secret") as HTMLInputElement;
  if (document.activeElement !== clientId && !clientId.value) clientId.value = data.drive.clientId;
  secret.placeholder = data.drive.secretSaved ? "Guardado (déjalo vacío para conservarlo)" : "";
  secret.required = !data.drive.secretSaved;
  const code = document.querySelector("#drive-code") as HTMLElement;
  code.hidden = link.status !== "waiting";
  if (link.status === "waiting") {
    document.querySelector("#drive-code-value").textContent = link.userCode;
    (document.querySelector("#drive-code-link") as HTMLAnchorElement).href = link.verificationUrl;
  }
  const rows = data.history.map((entry) => {
    const row = document.createElement("li");
    row.dataset.backupId = entry.id;
    row.className = `backup-row ${entry.status}`;
    const title = document.createElement("div");
    title.className = "backup-row-title";
    const date = document.createElement("strong");
    date.textContent = formatDate(entry.createdAt);
    const meta = document.createElement("span");
    meta.className = "backup-row-meta";
    meta.textContent = [backupKinds[entry.kind], backupStates[entry.status], entry.bytes ? backupSize(entry.bytes) : "",
      driveStates[entry.remote]].filter(Boolean).join(" · ");
    title.append(date, meta);
    row.append(title);
    if (entry.error) {
      const error = document.createElement("small");
      error.className = "backup-row-error";
      error.textContent = entry.error;
      row.append(error);
    }
    if (entry.downloadable) {
      const actions = document.createElement("div");
      actions.className = "backup-row-actions";
      const download = document.createElement("a");
      download.className = "button-link";
      download.href = `/api/backups/${entry.id}/download`;
      download.textContent = "Descargar";
      download.setAttribute("aria-label", `Descargar la copia del ${formatDate(entry.createdAt)}`);
      const restore = document.createElement("button");
      restore.type = "button";
      restore.className = "ghost";
      restore.dataset.restore = entry.id;
      restore.textContent = "Restaurar";
      restore.setAttribute("aria-label", `Restaurar la copia del ${formatDate(entry.createdAt)}`);
      actions.append(download, restore);
      row.append(actions);
    }
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement("li");
    empty.className = "backup-empty";
    empty.textContent = "Sin copias todavía";
    rows.push(empty);
  }
  document.querySelector("#backup-history").replaceChildren(...rows);
  const waiting = link.status === "waiting" && settingsDialog.open;
  if (waiting && backupTimer === null) backupTimer = window.setInterval(() => { void loadBackups(); }, 3000);
  if (!waiting && backupTimer !== null) { window.clearInterval(backupTimer); backupTimer = null; }
  refreshSettingsStatus();
  updateSavebar();
}

async function loadBackups() {
  if (multiuser) return;
  try {
    backupData = await api<BackupStatusPayload>("/api/backups");
    renderBackups();
  } catch (error) {
    if (activeSettingsTab === "backups") backupMessage(errorMessage(error), true);
  }
}

async function backupAction(button: HTMLElement, task: () => Promise<BackupStatusPayload | void | null>) {
  if (button.getAttribute("aria-busy") === "true") return;
  setLoading(button, true);
  (button as HTMLButtonElement).disabled = true;
  try {
    const data = await task();
    if (data?.history) { backupData = data; renderBackups(); }
    return data;
  } catch (error) {
    backupMessage(errorMessage(error), true);
    await loadBackups();
  } finally {
    setLoading(button, false);
    (button as HTMLButtonElement).disabled = false;
  }
}

for (const control of [backupAuto, backupHours, backupKeep]) {
  control.addEventListener(control === backupKeep ? "input" : "change", () => {
    backupHours.disabled = !backupAuto.checked;
    updateSavebar();
  });
}

registerSettingsPanel("backups", {
  dirty: backupDirty,
  discard() { writeBackupControls(); backupHours.disabled = !backupAuto.checked; },
  async save() {
    const keep = Number(backupKeep.value);
    if (!Number.isInteger(keep) || keep < 1 || keep > 100) {
      backupMessage("Las copias que se conservan deben ser un número entero entre 1 y 100", true);
      backupKeep.focus();
      return false;
    }
    try {
      backupData = await api<BackupStatusPayload>("/api/backups/settings", { method: "PUT", body: JSON.stringify({
        schedule: { enabled: backupAuto.checked, everyHours: Number(backupHours.value) }, retention: { keep },
      }) });
      backupMessage("Configuración guardada.");
      renderBackups();
      return true;
    } catch (error) {
      backupMessage(errorMessage(error), true);
      return false;
    }
  },
  dirtyText: "Cambios en las copias sin guardar",
  open() { backupMessage(""); void loadBackups(); },
  leave() {
    if (backupTimer !== null) { window.clearInterval(backupTimer); backupTimer = null; }
    closeRestore();
    document.querySelector("#backup-key-box").hidden = true;
    document.querySelector("#backup-key-value").textContent = "";
    document.querySelector("#backup-key-reveal").setAttribute("aria-expanded", "false");
    document.querySelector("#backup-key-reveal").textContent = "Mostrar clave";
  },
});

document.querySelector("#backup-run").addEventListener("click", (event) => {
  void backupAction(event.currentTarget as HTMLElement, async () => {
    backupMessage("");
    const data = await api<BackupStatusPayload>("/api/backups/run", { method: "POST" });
    backupMessage("Copia creada correctamente.");
    return data;
  });
});

document.querySelector("#backup-key-open").addEventListener("click", () => {
  (document.querySelector("#backup-key-section") as HTMLDetailsElement).open = true;
  document.querySelector("#backup-key-reveal").focus();
});
document.querySelector("#backup-key-reveal").addEventListener("click", (event) => {
  const button = event.currentTarget as HTMLElement;
  const box = document.querySelector("#backup-key-box") as HTMLElement;
  if (!box.hidden) {
    box.hidden = true;
    document.querySelector("#backup-key-value").textContent = "";
    button.setAttribute("aria-expanded", "false");
    button.textContent = "Mostrar clave";
    return;
  }
  void backupAction(button, async () => {
    const { key } = await api<{ key: string }>("/api/backups/key/reveal", { method: "POST" });
    document.querySelector("#backup-key-value").textContent = key;
    box.hidden = false;
    button.setAttribute("aria-expanded", "true");
    button.textContent = "Ocultar clave";
    await loadBackups();
  });
});
document.querySelector("#backup-key-ack").addEventListener("click", (event) => {
  void backupAction(event.currentTarget as HTMLElement, async () => {
    const data = await api<BackupStatusPayload>("/api/backups/key/acknowledge", { method: "POST" });
    document.querySelector("#backup-key-box").hidden = true;
    document.querySelector("#backup-key-value").textContent = "";
    document.querySelector("#backup-key-reveal").setAttribute("aria-expanded", "false");
    document.querySelector("#backup-key-reveal").textContent = "Mostrar clave";
    backupMessage("Gracias: la clave quedó marcada como guardada.");
    return data;
  });
});

async function saveDriveClient() {
  return api<BackupStatusPayload>("/api/backups/drive-client", { method: "PUT", body: JSON.stringify({
    clientId: (document.querySelector("#drive-client-id") as HTMLInputElement).value,
    clientSecret: (document.querySelector("#drive-client-secret") as HTMLInputElement).value,
  }) });
}
document.querySelector("#drive-client-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void backupAction(document.querySelector("#drive-save"), async () => {
    const data = await saveDriveClient();
    document.querySelector("#drive-client-secret").value = "";
    backupMessage("Credenciales de Google guardadas.");
    return data;
  });
});
document.querySelector("#drive-connect").addEventListener("click", (event) => {
  void backupAction(event.currentTarget as HTMLElement, async () => {
    if (!(document.querySelector("#drive-client-form") as HTMLFormElement).reportValidity()) return null;
    await saveDriveClient();
    document.querySelector("#drive-client-secret").value = "";
    return api<BackupStatusPayload>("/api/backups/drive/connect", { method: "POST" });
  });
});
document.querySelector("#drive-disconnect").addEventListener("click", (event) => {
  void backupAction(event.currentTarget as HTMLElement, async () => {
    const data = await api<BackupStatusPayload>("/api/backups/drive/disconnect", { method: "POST" });
    backupMessage("Google Drive desconectado. Las copias existentes en Drive no se borran.");
    return data;
  });
});

document.querySelector("#backup-import-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const file = (document.querySelector("#backup-file") as HTMLInputElement).files?.[0];
  if (!file) return;
  void backupAction((event.currentTarget as HTMLElement).querySelector("button") as HTMLElement, async () => {
    const response = await fetch("/api/backups/upload", { method: "POST", body: file,
      headers: { "X-Backup-Key": (document.querySelector("#backup-import-key") as HTMLInputElement).value } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
    document.querySelector("#backup-import-key").value = "";
    document.querySelector("#backup-file").value = "";
    backupMessage("Copia verificada y agregada al historial. Ya puedes restaurarla.");
    return body;
  });
});

function closeRestore(focusOrigin = false) {
  restorePanel.hidden = true;
  restoringBackup = null;
  document.querySelector("#backup-restore-key").value = "";
  document.querySelector("#backup-restore-error").textContent = "";
  if (focusOrigin && restoreOrigin?.isConnected) restoreOrigin.focus();
  restoreOrigin = null;
}

document.querySelector("#backup-history").addEventListener("click", (event) => {
  const trigger = (event.target as HTMLElement).closest("[data-restore]") as HTMLElement | null;
  const entry = backupData?.history.find((candidate) => candidate.id === trigger?.dataset.restore);
  if (!entry) return;
  restoringBackup = entry.id;
  restoreOrigin = trigger;
  document.querySelector("#backup-restore-summary").textContent =
    `Copia ${backupKinds[entry.kind].toLowerCase()} del ${formatDate(entry.createdAt)}.`;
  document.querySelector("#backup-restore-key").value = "";
  document.querySelector("#backup-restore-error").textContent = "";
  restorePanel.hidden = false;
  restorePanel.scrollIntoView?.({ block: "nearest" });
  document.querySelector("#backup-restore-title").focus();
});
document.querySelector("#backup-restore-cancel").addEventListener("click", () => closeRestore(true));
document.querySelector("#backup-restore-confirm").addEventListener("click", async () => {
  const button = document.querySelector("#backup-restore-confirm") as HTMLButtonElement;
  if (!restoringBackup || button.getAttribute("aria-busy") === "true") return;
  setLoading(button, true);
  button.disabled = true;
  try {
    const data = await api<BackupStatusPayload>(`/api/backups/${restoringBackup}/restore`, { method: "POST", body: JSON.stringify({
      confirm: true, key: (document.querySelector("#backup-restore-key") as HTMLInputElement).value || undefined,
    }) });
    backupData = data;
    closeRestore();
    renderBackups();
    backupMessage(data.preventive
      ? `Restauración completa. La copia preventiva del ${formatDate(data.preventive.createdAt)} permite deshacerla.`
      : "Restauración completa.");
    await loadDashboard(true);
  } catch (error) {
    document.querySelector("#backup-restore-error").textContent = errorMessage(error);
  } finally {
    setLoading(button, false);
    button.disabled = false;
  }
});

settingsRenderHook = (data) => {
  renderMonitoring(data);
  if (data.settings?.teamsWebhook) renderTeams(data.settings.teamsWebhook);
  refreshSettingsStatus();
};

function openSharing(req: string) {
  const dialog = document.querySelector("#req-sharing-dialog");
  dialog.dataset.req = req;
  document.querySelector("#req-sharing-title").textContent = `Compartir ${req}`;
  document.querySelector("#req-sharing-recipients").value = state.dashboard?.sharedWith?.[req]?.join(", ") ?? "";
  document.querySelector("#req-sharing-error").textContent = "";
  dialog.showModal();
}

function setupSharing() {
  const dialog = document.querySelector("#req-sharing-dialog");
  const form = document.querySelector("#req-sharing-form");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    const error = document.querySelector("#req-sharing-error");
    const recipients = document.querySelector("#req-sharing-recipients").value.split(/[\s,]+/).filter(Boolean);
    error.textContent = "";
    submit.disabled = true;
    try {
      await api(`/api/reqs/${encodeURIComponent(dialog.dataset.req)}/share`,
        { method: "PUT", body: JSON.stringify({ recipients }) });
      dialog.close();
      await loadDashboard();
      toast("Acceso actualizado");
    } catch (failure) { error.textContent = errorMessage(failure); }
    finally { submit.disabled = false; }
  });
}

function showAppLogin() {
  const dialog = document.querySelector("#app-login-dialog");
  const form = document.querySelector("#app-login-form");
  dialog.setAttribute("closedby", "none");
  dialog.addEventListener("cancel", (event) => event.preventDefault());
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    const password = document.querySelector("#app-login-password");
    const error = document.querySelector("#app-login-error");
    error.textContent = "";
    submit.disabled = true;
    try {
      await api("/api/session", { method: "POST", body: JSON.stringify({
        username: document.querySelector("#app-login-username").value, password: password.value,
      }) });
      window.location.reload();
    } catch (failure) { error.textContent = errorMessage(failure); }
    finally {
      password.value = "";
      submit.disabled = false;
    }
  });
  dialog.showModal();
}

async function start() {
  viewPrefs = loadViewPrefs();
  applyViewLayout();
  applyIndicatorLayout();
  try {
    multiuser = document.body.dataset.monitorMode === "multiuser";
    if (multiuser) {
      const session = await fetch("/api/session");
      if (session.status === 401) {
        showAppLogin();
        return;
      }
      if (!session.ok) throw new Error("No se pudo comprobar el acceso a la aplicación");
      appUsername = (await session.json()).username;
      const logout = document.querySelector("#app-logout");
      logout.textContent = `Cerrar sesión (${appUsername})`;
      logout.hidden = false;
      logout.addEventListener("click", async () => {
        logout.disabled = true;
        try {
          await api("/api/session", { method: "DELETE" });
          window.location.replace("/");
        } catch (failure) {
          toast(errorMessage(failure));
          logout.disabled = false;
        }
      });
      for (const setting of document.querySelectorAll("[data-local-monitor-setting]")) setting.hidden = true;
      for (const tab of document.querySelectorAll('[data-settings-tab="monitoring"], [data-settings-tab="backups"]')) {
        tab.hidden = true;
        tab.disabled = true;
      }
      document.querySelector("#credentials-button span").textContent = "Acceso al portal";
      setupSharing();
    }
    await loadDashboard();
  } catch (error) {
    toast(errorMessage(error));
  }
}

start();
window.setInterval(() => {
  if ((!multiuser || appUsername) && !state.dashboard?.monitor?.running) loadDashboard(true);
}, 15_000);

export {};
