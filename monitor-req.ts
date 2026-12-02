import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { deriveCommentCycle, parseDateOnlyDeadline, type ActiveDeadline } from "./deadline.js";
import type { ReqDetails } from "./req-details.js";
import { closureOutcome, closureOutcomeLabel } from "./closure-outcome.js";
import { operationsReviewerName } from "./operations-reviewer.js";

const PENDING_STATUS = "Pendiente de respuesta";
const DEFAULT_REQ_FILE = process.env.REQ_FILE ?? "reqs.txt";
const DEFAULT_RESULTS_FILE = "artifacts/monitor-results.json";
const DEFAULT_STATE_FILE = "artifacts/req-status.json";
const PORTAL_URL =
  "https://miasistencia360-dwp.claro.com.co/dwp/app/#/catalog";

type ConversationStatus =
  | "Finalizada"
  | "En validación"
  | "Respondida"
  | "Pendiente de respuesta"
  | "Sin comentario de operaciones";

type Comment = {
  author: string;
  date: string | null;
  text: string;
  attachments: Array<{
    name: string;
    url: string | null;
    size: string | null;
  }>;
};

type ReqResult = {
  req: string;
  checkedAt: string;
  conversationStatus: ConversationStatus;
  status: string | null;
  title: string | null;
  requester: string | null;
  description: string | null;
  projectName: string | null;
  instructions: string | null;
  requesterUserId: string | null;
  requesterEmail: string | null;
  requesterPhone: string | null;
  sentAt: string | null;
  updatedAt: string | null;
  requestDetails: ReqDetails["requestDetails"];
  microservices: string[];
  pullRequestUrls: string[];
  detailUrl: string | null;
  latestOperationsComment: Comment | null;
  requesterRepliesAfterOperations?: Comment[];
  comments?: Array<Comment & { isResponse: boolean }>;
  activeDeadline: ActiveDeadline | null;
  error?: string;
};

type StoredState = Record<
  string,
  {
    conversationStatus: ConversationStatus;
    lastChecked: string;
    lastNotified?: string;
    latestOperationsCommentKey?: string;
    operationsCommentOccurrence?: number;
    unnotifiedOperationsCommentKey?: string;
    lastReminder?: { sourceKey: string; day: string };
    lastProximity?: { sourceKey: string };
  }
>;

type Options = {
  file: string;
  reqs: string[];
  output: string;
  state: string;
  dryRun: boolean;
  testNotification: boolean;
};

function printHelp(): void {
  console.log(`
Uso:
  pnpm monitor-req
  pnpm monitor-req --file reqs.txt
  pnpm monitor-req --req REQ123 --req REQ456
  pnpm monitor-req --dry-run
  pnpm monitor-req --test-notification

Opciones:
  --file <ruta>          Archivo con una REQ por línea
  --req <número>         Monitorear solo esta REQ (repetible, sin --file)
  --output <ruta>        Resultado detallado de la consulta
  --state <ruta>         Estado usado para evitar alertas repetidas
  --dry-run              Mostrar alertas sin enviarlas ni guardar estado
  --test-notification    Enviar una notificación de prueba y salir
  --help                 Mostrar esta ayuda
`);
}

function parseArgs(args: string[]): Options {
  const options: Options = {
    file: DEFAULT_REQ_FILE,
    reqs: [],
    output: DEFAULT_RESULTS_FILE,
    state: DEFAULT_STATE_FILE,
    dryRun: false,
    testNotification: false,
  };

  let fileProvided = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--help") {
      printHelp();
      process.exit(0);
    }
    if (arg === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (arg === "--test-notification") {
      options.testNotification = true;
      continue;
    }
    if (["--file", "--req", "--output", "--state"].includes(arg)) {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`Falta el valor de ${arg}`);
      }
      index += 1;
      if (arg === "--file") { options.file = value; fileProvided = true; }
      if (arg === "--req") options.reqs.push(value.toUpperCase());
      if (arg === "--output") options.output = value;
      if (arg === "--state") options.state = value;
      continue;
    }
    throw new Error(`Opción desconocida: ${arg}`);
  }
  if (fileProvided && options.reqs.length) throw new Error("--file y --req no pueden combinarse");
  if (options.reqs.some((req) => !/^REQ\d+$/.test(req))) throw new Error("REQ inválida en --req");
  options.reqs = [...new Set(options.reqs)];
  return options;
}

function loadState(file: string): StoredState {
  if (!fs.existsSync(file)) return {};
  return JSON.parse(fs.readFileSync(file, "utf8")) as StoredState;
}

function saveState(file: string, state: StoredState): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, file);
}

export function mergeReqResults<T extends { req: string }>(existing: T[], results: T[]): T[] {
  const updated = new Map(results.map((result) => [result.req, result]));
  const known = new Set(existing.map((result) => result.req));
  const merged = existing.map((result) => updated.get(result.req) ?? result);
  for (const result of updated.values()) if (!known.has(result.req)) merged.push(result);
  return merged;
}

/**
 * A failed query must not erase what the last good query found: the row keeps its previous
 * data and records the failure separately. Rows with no earlier valid data keep their error.
 */
export function retainLastValid<T extends { req: string; error?: string; checkedAt?: string }>(
  existing: T[], results: T[],
): Array<T & { refreshError?: { message: string; at: string | null } }> {
  const previous = new Map(existing.filter((item) => item && !item.error).map((item) => [item.req, item]));
  return results.map((result) => {
    const valid = previous.get(result.req);
    if (!result.error || !valid) return result;
    return { ...valid, refreshError: { message: result.error, at: result.checkedAt ?? null } };
  });
}

function readSavedResults(file: string): ReqResult[] {
  if (!fs.existsSync(file)) return [];
  try {
    const value: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(value) ? value.filter((item) => item && typeof item.req === "string") : [];
  } catch {
    return [];
  }
}

function runReqCheck(options: Options): ReqResult[] {
  if (!options.reqs.length && !fs.existsSync(options.file)) {
    throw new Error(`No existe ${options.file}. Usa reqs.txt.example como referencia`);
  }
  fs.mkdirSync(path.dirname(options.output), { recursive: true });
  const temporaryOutput = `${options.output}.tmp`;
  fs.rmSync(temporaryOutput, { force: true });

  const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const result = spawnSync(
    pnpm,
    ["check-req", ...(options.reqs.length ? options.reqs.flatMap((req) => ["--req", req]) : ["--file", options.file]), "--output", temporaryOutput],
    { stdio: "inherit", env: process.env },
  );

  if (result.error) throw result.error;
  if (!fs.existsSync(temporaryOutput)) {
    throw new Error(`La consulta no generó ${temporaryOutput}`);
  }

  const results = JSON.parse(fs.readFileSync(temporaryOutput, "utf8")) as ReqResult[];
  if (options.reqs.length) {
    if (!Array.isArray(results) || results.some((result) => !options.reqs.includes(result.req))) {
      throw new Error("Resultado de selección inválido");
    }
    const existing = fs.existsSync(options.output)
      ? JSON.parse(fs.readFileSync(options.output, "utf8")) as ReqResult[] : [];
    if (!Array.isArray(existing) || existing.some((result) => !result || typeof result.req !== "string")) {
      throw new Error("Resultados guardados inválidos; no se reemplazarán");
    }
    const merged = mergeReqResults(existing, retainLastValid(existing, results));
    fs.writeFileSync(temporaryOutput, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
  } else if (Array.isArray(results)) {
    const retained = retainLastValid(readSavedResults(options.output), results);
    fs.writeFileSync(temporaryOutput, `${JSON.stringify(retained, null, 2)}\n`, "utf8");
  }
  fs.renameSync(temporaryOutput, options.output);
  if (result.status !== 0) {
    console.warn("La consulta terminó con errores; se procesarán solo las REQ válidas");
  }
  return results;
}

function trimToTeamsLimit(message: string): string {
  const suffix = "\n\n[Mensaje recortado por límite de Teams]";
  let trimmed = message;
  while (Buffer.byteLength(trimmed + suffix, "utf8") > 27_000) {
    trimmed = trimmed.slice(0, Math.floor(trimmed.length * 0.9));
  }
  return trimmed === message ? message : `${trimmed}${suffix}`;
}

function buildNotification(result: ReqResult, newOperationsComment = false, deadlineAt?: string,
  deadlineNotice?: "proximity" | "reminder", dueToday?: string): string {
  const finalized = result.conversationStatus === "Finalizada";
  const answered = result.conversationStatus === "Respondida" && !newOperationsComment && !deadlineNotice;
  const comment = answered
    ? result.requesterRepliesAfterOperations?.at(-1) ?? null
    : result.latestOperationsComment;
  const outcome = finalized ? closureOutcome(result.status, comment?.text) ?? "unknown" : null;
  const attachments = comment?.attachments
    .map((attachment) =>
      attachment.url
        ? `- ${attachment.name}${attachment.size ? ` (${attachment.size})` : ""}: ${attachment.url}`
        : `- ${attachment.name}${attachment.size ? ` (${attachment.size})` : ""}`,
    )
    .join("\n");

  return trimToTeamsLimit(
    [
      deadlineNotice === "proximity"
        ? `Plazo próximo: ${result.req}`
        : deadlineNotice === "reminder"
        ? `Recordatorio: REQ pendiente de respuesta: ${result.req}`
        : newOperationsComment
        ? `Nuevo comentario de Operaciones: ${result.req}`
        : finalized
        ? `REQ finalizada: ${result.req}`
        : answered
          ? `REQ respondida por el solicitante: ${result.req}`
        : `REQ pendiente de respuesta: ${result.req}`,
      result.title ? `Título: ${result.title}` : null,
      result.projectName?.trim() ? `Proyecto: ${result.projectName}` : null,
      result.microservices.length > 0
        ? `${result.microservices.length === 1 ? "Microservicio" : "Microservicios"}: ${result.microservices.join(", ")}`
        : null,
      result.pullRequestUrls.length > 0
        ? `${result.pullRequestUrls.length === 1 ? "Pull Request" : "Pull Requests"}:\n${result.pullRequestUrls.map((url) => `- ${url}`).join("\n")}`
        : null,
      `Estado del portal: ${result.status ?? "Desconocido"}`,
      outcome ? `Resultado del cierre: ${closureOutcomeLabel(outcome)}` : null,
      answered
        ? comment?.author ? `Solicitante: ${comment.author}` : null
        : comment
        ? `${finalized ? "Última respuesta de Operaciones" : "Operaciones"}: ${operationsReviewerName(comment)}`
        : null,
      comment?.date ? `Fecha: ${comment.date}` : null,
      deadlineAt ? `Plazo indicado: ${new Intl.DateTimeFormat("es-CO", {
         timeZone: "America/Bogota", dateStyle: "short", timeStyle: "short",
       }).format(new Date(deadlineAt))}` : null,
      deadlineAt && deadlineNotice !== "reminder" ? "El plazo vence en menos de 24 horas." : null,
      dueToday ? `Plazo indicado: ${dueToday.split("-").reverse().join("/")}` : null,
      dueToday ? "Vence hoy" : null,
      comment?.text ? `\nComentario:\n${comment.text}` : null,
      attachments ? `\nAdjuntos:\n${attachments}` : null,
      `\nAbrir REQ: ${result.detailUrl ?? PORTAL_URL}`,
    ]
      .filter((line): line is string => Boolean(line))
      .join("\n"),
  );
}

function operationsCommentKey(comment: Comment | null): string | undefined {
  if (!comment) return undefined;
  return [comment.author, comment.date ?? "", comment.text].join("|");
}

function operationsCommentOccurrence(result: ReqResult): number | undefined {
  const comment = result.latestOperationsComment;
  if (!comment || !result.comments) return undefined;
  return result.comments.filter((item) => item.isResponse &&
    item.author === comment.author && item.text === comment.text).length;
}

/** Compare legacy date-bearing keys without mistaking a recovered timestamp for a new comment. */
function sameOperationsComment(previous: string | undefined, comment: Comment | null,
  previousOccurrence?: number, currentOccurrence?: number): boolean {
  if (!previous || !comment) return false;
  const first = previous.indexOf("|");
  const second = previous.indexOf("|", first + 1);
  if (first < 0 || second < 0 || previous.slice(0, first) !== comment.author ||
    previous.slice(second + 1) !== comment.text) return false;
  if (previousOccurrence !== undefined && currentOccurrence !== undefined &&
    previousOccurrence !== currentOccurrence) return false;
  const oldDate = previous.slice(first + 1, second);
  return !oldDate || !comment.date || oldDate === comment.date;
}

function colombianPublicHolidays(year: number): Set<string> {
  const holidays = new Set<string>();
  const date = (month: number, day: number) => new Date(Date.UTC(year, month - 1, day));
  const add = (value: Date, moveToMonday = false) => {
    const day = new Date(value);
    if (moveToMonday) day.setUTCDate(day.getUTCDate() + (8 - day.getUTCDay()) % 7);
    holidays.add(day.toISOString().slice(0, 10));
  };
  for (const [month, day] of [[1, 1], [5, 1], [7, 20], [8, 7], [12, 8], [12, 25]]) {
    add(date(month, day));
  }
  for (const [month, day] of [[1, 6], [3, 19], [6, 29], [8, 15], [10, 12], [11, 1], [11, 11]]) {
    add(date(month, day), true);
  }
  // Gregorian Easter determines Holy Week and the three moved Colombian observances.
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const easterMonth = Math.floor((h + l - 7 * m + 114) / 31);
  const easterDay = (h + l - 7 * m + 114) % 31 + 1;
  const easter = date(easterMonth, easterDay);
  for (const offset of [-3, -2, 39, 60, 68]) {
    const observance = new Date(easter);
    observance.setUTCDate(observance.getUTCDate() + offset);
    add(observance, offset > 0);
  }
  return holidays;
}

/** Only 08:00–11:59 in Colombia qualifies; UTC dates must never control deduplication. */
export function reminderDay(now: Date): string | null {
  if (Number.isNaN(now.valueOf())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (name: string) => parts.find((item) => item.type === name)?.value ?? "";
  const hour = Number(part("hour"));
  if (hour < 8 || hour >= 12 || ["Sat", "Sun"].includes(part("weekday"))) return null;
  const day = `${part("year")}-${part("month")}-${part("day")}`;
  return colombianPublicHolidays(Number(part("year"))).has(day) ? null : day;
}

function colombianCalendarDay(now: Date): string | null {
  if (Number.isNaN(now.valueOf())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const part = (name: string) => parts.find((item) => item.type === name)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

type ReqState = StoredState[string];

function dateOnlyDeadlineToday(result: ReqResult, localDay: string | null) {
  if (!localDay || result.activeDeadline || result.conversationStatus !== PENDING_STATUS ||
    !result.latestOperationsComment || !result.comments?.length) return null;
  const cycle = deriveCommentCycle(result.comments, false);
  const latest = cycle.latestOperationsComment;
  if (!cycle.orderKnown || !latest || cycle.requesterRepliesAfterOperations.length ||
    operationsCommentKey(latest) !== operationsCommentKey(result.latestOperationsComment) ||
    parseDateOnlyDeadline(latest.text) !== localDay) return null;
  return { date: localDay, sourceKey: JSON.stringify(["date-only", localDay,
    operationsCommentKey(latest), operationsCommentOccurrence(result)]) };
}

/** Send one alert at most per run; only accepted deliveries advance deduplication state. */
export async function processReqResult(
  result: ReqResult,
  previous: ReqState | undefined,
  now: Date,
  dryRun: boolean,
  send: (message: string, actionUrl: string, pullRequestUrls: string[]) => Promise<void>,
  notificationsEnabled = true,
): Promise<ReqState> {
  const currentCommentKey = operationsCommentKey(result.latestOperationsComment);
  const currentOccurrence = operationsCommentOccurrence(result);
  const sameComment = sameOperationsComment(previous?.latestOperationsCommentKey,
    result.latestOperationsComment, previous?.operationsCommentOccurrence, currentOccurrence);
  const pendingAlert = result.conversationStatus === PENDING_STATUS &&
    (previous?.conversationStatus !== PENDING_STATUS || !sameComment || !previous?.lastNotified);
  const finalizedAlert = result.conversationStatus === "Finalizada" &&
    (previous?.conversationStatus !== "Finalizada" || !previous?.lastNotified);
  const answeredAlert = result.conversationStatus === "Respondida" &&
    previous?.conversationStatus === PENDING_STATUS && Boolean(previous.lastNotified);
  const operationsAlert = Boolean(currentCommentKey && previous?.latestOperationsCommentKey &&
    (!sameComment || (previous.unnotifiedOperationsCommentKey &&
      sameOperationsComment(previous.unnotifiedOperationsCommentKey, result.latestOperationsComment))) &&
    !pendingAlert && !finalizedAlert);
  const day = reminderDay(now);
  const localDay = colombianCalendarDay(now);
  const dateOnly = dateOnlyDeadlineToday(result, localDay);
  const coversDateOnly = dateOnly && previous?.lastProximity?.sourceKey !== dateOnly.sourceKey ? dateOnly : null;
  const dateProximity = coversDateOnly && !pendingAlert && !operationsAlert;
  const deadline = result.activeDeadline;
  const awaitingDeadline = result.conversationStatus === PENDING_STATUS && deadline && day;
  const remaining = deadline ? Date.parse(deadline.dueAt) - now.valueOf() : NaN;
  const nearDeadline = result.conversationStatus === PENDING_STATUS && deadline &&
    remaining > 0 && remaining <= 24 * 60 * 60 * 1000;
  const proximity = !pendingAlert && !finalizedAlert && !operationsAlert &&
    nearDeadline &&
    !(localDay && previous?.lastReminder?.sourceKey === deadline.sourceKey && previous.lastReminder.day === localDay) &&
    previous?.lastProximity?.sourceKey !== deadline.sourceKey;
  const coversProximity = nearDeadline && (pendingAlert || operationsAlert || proximity) &&
    previous?.lastProximity?.sourceKey !== deadline.sourceKey;
  const reminder = !pendingAlert && !finalizedAlert && !operationsAlert && awaitingDeadline &&
    !proximity &&
    (previous?.lastReminder?.sourceKey !== deadline.sourceKey || previous?.lastReminder?.day !== day);
  const next: ReqState = {
    conversationStatus: result.conversationStatus,
    lastChecked: result.checkedAt,
    ...(previous?.lastNotified ? { lastNotified: previous.lastNotified } : {}),
    ...(currentCommentKey ? { latestOperationsCommentKey: currentCommentKey } : {}),
    ...(currentOccurrence !== undefined ? { operationsCommentOccurrence: currentOccurrence } : {}),
    ...(previous?.unnotifiedOperationsCommentKey
      ? { unnotifiedOperationsCommentKey: previous.unnotifiedOperationsCommentKey } : {}),
    ...(previous?.lastReminder ? { lastReminder: previous.lastReminder } : {}),
    ...(previous?.lastProximity ? { lastProximity: previous.lastProximity } : {}),
  };

  if (!notificationsEnabled && !dryRun) {
    if (operationsAlert && currentCommentKey) next.unnotifiedOperationsCommentKey = currentCommentKey;
    if (pendingAlert || finalizedAlert || answeredAlert || operationsAlert) delete next.lastNotified;
    console.log(`${result.req}: ${result.conversationStatus}, notificaciones desactivadas`);
    return next;
  }

  if (pendingAlert || finalizedAlert || answeredAlert || operationsAlert || proximity || dateProximity || reminder) {
    const message = buildNotification(result, operationsAlert,
      (proximity || reminder || coversProximity) && deadline ? deadline.dueAt : undefined,
      proximity || dateProximity ? "proximity" : reminder ? "reminder" : undefined, coversDateOnly?.date);
    await send(message, result.detailUrl ?? PORTAL_URL, result.pullRequestUrls);
    if (!dryRun) {
      next.lastNotified = now.toISOString();
      delete next.unnotifiedOperationsCommentKey;
      if (deadline && (coversProximity || awaitingDeadline) && localDay) {
        next.lastReminder = { sourceKey: deadline.sourceKey, day: localDay };
      }
      if (coversProximity && deadline) next.lastProximity = { sourceKey: deadline.sourceKey };
      if (coversDateOnly) next.lastProximity = { sourceKey: coversDateOnly.sourceKey };
    }
    console.log(`${result.req}: ${proximity || dateProximity ? "plazo próximo" : reminder ? "recordatorio" : "alerta"} ${dryRun ? "simulada" : "enviada"}`);
  } else {
    console.log(`${result.req}: ${result.conversationStatus}, sin alerta nueva`);
  }
  return next;
}

export function buildTeamsPayload(
  message: string,
  actionUrl: string | null,
  pullRequestUrls: string[],
): Record<string, unknown> {
  const [title, ...details] = message.split("\n");
  const isTest = title.startsWith("Prueba de notificación");
  const isFinalized = title.startsWith("REQ finalizada");
  const closure = details.find((line) => line.startsWith("Resultado del cierre: "))?.slice("Resultado del cierre: ".length);
  const approved = isFinalized && closure === "Cierre aprobado";
  const needsCorrection = isFinalized && closure === "Cerrada con observaciones";
  const isAnswered = title.startsWith("REQ respondida por el solicitante");
  const isOperationsComment = title.startsWith("Nuevo comentario de Operaciones");
  const isProximity = title.startsWith("Plazo próximo:");
  const style = isTest || isOperationsComment || isAnswered ? "accent" : approved ? "good" :
    needsCorrection ? "warning" : isFinalized ? "emphasis" : "attention";
  const color = isTest || isOperationsComment || isAnswered ? "Accent" : approved ? "Good" :
    needsCorrection ? "Warning" : isFinalized ? "Default" : "Attention";
  const banner = isTest
    ? "✓ Integración activa"
    : isOperationsComment
      ? "Nuevo comentario de Operaciones"
    : isProximity
      ? "⚠ Plazo próximo"
    : isFinalized
      ? needsCorrection ? "Cerrada con observaciones" : approved ? "Cierre aprobado" : "Cierre sin resultado claro"
      : isAnswered
        ? "REQ respondida"
      : "⚠ Acción requerida";
  const facts: { title: string; value: string }[] = [];
  const paragraphs: string[] = [];
  const links: string[] = [];
  const headings = /^(Título|Proyecto|Microservicios?|Estado del portal|Resultado del cierre|Operaciones|Última respuesta de Operaciones|Fecha|Plazo indicado):\s*(.+)$/;
  for (const section of details.join("\n").split(/\n(?=Comentario:|Adjuntos:|Abrir REQ:)/)) {
    if (section.startsWith("Abrir REQ:")) continue;
    if (section.startsWith("Comentario:") || section.startsWith("Adjuntos:")) {
      paragraphs.push(section.trim());
      continue;
    }
    const leftover: string[] = [];
    let readingLinks = false;
    for (const line of section.split("\n")) {
      if (/^Pull Requests?:$/.test(line)) {
        readingLinks = true;
        continue;
      }
      if (readingLinks && /^- https?:\/\//.test(line)) {
        links.push(line);
        continue;
      }
      readingLinks = false;
      const match = (isAnswered ? line.match(/^(Solicitante):\s*(.+)$/) : null) ?? line.match(headings);
      if (match) facts.push({ title: match[1], value: match[2] });
      else if (line.trim()) leftover.push(line);
    }
    if (leftover.length) paragraphs.push(leftover.join("\n"));
  }
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        contentUrl: null,
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.2",
          body: [
            {
              type: "Container",
              style,
              bleed: true,
              items: [
                {
                  type: "TextBlock",
                  text: banner,
                  weight: "Bolder",
                  size: "Medium",
                },
              ],
            },
            {
              type: "TextBlock",
              text: title,
              color,
              weight: "Bolder",
              size: "Large",
              wrap: true,
              spacing: "Large",
            },
            ...(facts.length ? [{ type: "FactSet", facts, spacing: "Medium" }] : []),
            ...(isFinalized ? [{
              type: "TextBlock",
              text: needsCorrection ? "Revise las observaciones de Operaciones antes de crear otra solicitud." :
                approved ? "Operaciones indicó una aprobación en su último comentario." :
                  "No se pudo confirmar una aprobación. Revise el comentario de cierre en el portal.",
              wrap: true,
              spacing: "Medium",
            }] : []),
            ...(links.length ? [
              { type: "TextBlock", text: links.length === 1 ? "Pull Request" : "Pull Requests",
                weight: "Bolder", spacing: "Medium", separator: true },
              { type: "TextBlock", text: links.join("\n"), wrap: true },
            ] : []),
            ...paragraphs.flatMap<Record<string, unknown>>((text) => text.startsWith("Comentario:") ? [{
              type: "Container", style: "emphasis", spacing: "Medium", separator: true,
              items: [
                { type: "TextBlock", text: isAnswered ? "Mensaje del solicitante" : "Mensaje de Operaciones", weight: "Bolder", size: "Small" },
                {
                  type: "TextBlock",
                  text: text.slice("Comentario:".length).trim().replace(/\r?\n(?:[ \t]*\r?\n)*/g, "\n\n"),
                  wrap: true,
                  spacing: "Medium",
                },
              ],
            }] : text.startsWith("Adjuntos:") ? [
              { type: "TextBlock", text: "Adjuntos", weight: "Bolder", spacing: "Medium", separator: true },
              { type: "TextBlock", text: text.slice("Adjuntos:".length).trim(), wrap: true },
            ] : [{ type: "TextBlock", text, wrap: true, spacing: "Medium", separator: true }]),
            {
              type: "TextBlock",
              text: "MiAsistencia360 · Monitor automático de REQ",
              size: "Small",
              isSubtle: true,
              separator: true,
              spacing: "Large",
            },
          ],
          actions: [
            ...(actionUrl ? [{
              type: "Action.OpenUrl",
              title: "Abrir REQ",
              url: actionUrl,
            }] : []),
            ...pullRequestUrls.slice(0, 4).map((url, index) => ({
              type: "Action.OpenUrl",
              title: pullRequestUrls.length === 1 ? "Abrir Pull Request" : `Abrir PR ${index + 1}`,
              url,
            })),
          ],
        },
      },
    ],
  };
}

export async function postToTeams(
  message: string,
  dryRun: boolean,
  actionUrl: string | null = PORTAL_URL,
  pullRequestUrls: string[] = [],
  configuredDestinations?: string[],
): Promise<void> {
  if (dryRun) {
    console.log(`\n[DRY RUN]\n${message}\n`);
    return;
  }

  const destinations = configuredDestinations ?? teamsDestinations();
  if (!destinations.length) throw new Error("Falta TEAMS_WEBHOOK_URL; configúralo para usar --test-notification");
  const body = JSON.stringify(buildTeamsPayload(message, actionUrl, pullRequestUrls));
  const delivery = await Promise.allSettled(destinations.map((destination) => sendTeamsDestination(destination, body)));
  const failures = delivery.filter(({ status }) => status === "rejected").length;
  if (failures) throw new Error(`${failures} de ${destinations.length} destinos de Teams no aceptaron la notificación`);
}

export function teamsDestinations(): string[] {
  const configured = process.env.REQ_MONITOR_TEAMS_DESTINATIONS;
  if (configured !== undefined) {
    try {
      const urls: unknown = JSON.parse(configured);
      if (Array.isArray(urls) && urls.every((url) => typeof url === "string" && url.trim())) {
        return [...new Set(urls)];
      }
    } catch {}
    throw new Error("Configuración de destinos de Teams inválida");
  }
  const legacy = process.env.TEAMS_WEBHOOK_URL?.trim();
  return legacy ? [legacy] : [];
}

async function sendTeamsDestination(webhook: string, body: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(webhook);
  } catch {
    throw new Error("TEAMS_WEBHOOK_URL no es una URL válida");
  }
  if (url.protocol !== "https:") {
    throw new Error("TEAMS_WEBHOOK_URL debe usar HTTPS");
  }

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    await response.body?.cancel();
    if (response.ok) return;

    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt === 3) {
      throw new Error(`Teams respondió HTTP ${response.status}`);
    }
    const retryAfter = Number(response.headers.get("retry-after"));
    const delay = Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.min(retryAfter * 1_000, 15_000)
      : 1_000 * 2 ** (attempt - 1);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

async function main(): Promise<void> {
  if (fs.existsSync(".env")) process.loadEnvFile(".env");
  const options = parseArgs(process.argv.slice(2));
  if (options.testNotification) {
    await postToTeams(
      `Prueba de notificación MiAsistencia360 (${new Date().toISOString()})`,
      options.dryRun,
    );
    console.log(
      options.dryRun
        ? "Notificación de prueba simulada"
        : "Notificación de prueba aceptada por workflow",
    );
    return;
  }

  const previous = loadState(options.state);
  const next: StoredState = { ...previous };
  const results = runReqCheck(options);
  let failed = false;

  for (const result of results) {
    if (result.error) {
      failed = true;
      console.error(`${result.req}: ${result.error}`);
      continue;
    }

    try {
      next[result.req] = await processReqResult(result, previous[result.req], new Date(), options.dryRun,
        (message, actionUrl, urls) => postToTeams(message, options.dryRun, actionUrl, urls),
        options.dryRun || teamsDestinations().length > 0);
    } catch (error) {
      failed = true;
      console.error(`${result.req}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (!options.dryRun) saveState(options.state, next);
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && path.basename(process.argv[1]) === "monitor-req.ts") {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
