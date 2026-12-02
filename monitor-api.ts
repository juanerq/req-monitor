import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import Holidays from "date-holidays";
import { chromium } from "playwright";
import { authFilePath, loadAuthEnvironment, validateUsername } from "./auth-session.js";
import { listPortalAccounts, savePortalAccount } from "./portal-accounts.js";
import { PortalRouting } from "./portal-routing.js";
import { createAccessWarning, monitorAuthErrorDetector, savedSessionVersion } from "./monitor-auth.js";
import { mergeReqResults, postToTeams, teamsDestinations } from "./monitor-req.js";
import { readMonitorProgress } from "./monitor-progress.js";
import { eligibleReqs, isValidReviewTime, lockedReqs } from "./finalized-req-lock.js";
import { repositoryRequestMicroservices } from "./req-details.js";
import { closureOutcome } from "./closure-outcome.js";
import { createBackupApi } from "./backup-api.js";
import { DriveLink, GoogleDrive, type DriveStore } from "./backup-drive.js";
import { BackupService } from "./backup-service.js";
import { commentCalendarDate, deriveCommentCycle, parseDateOnlyDeadline, type CycleComment } from "./deadline.js";

loadAuthEnvironment();

const HOST = process.env.MONITOR_API_HOST ?? "127.0.0.1";
const PORT = Number(process.env.MONITOR_API_PORT ?? "8787");
const teamsDockerGateway = (() => {
  if (process.env.MONITOR_TEAMS_TRUST_DOCKER_GATEWAY !== "true") return undefined;
  try {
    const routes = fs.readFileSync("/proc/net/route", "utf8").split("\n").map((line) => line.trim().split(/\s+/));
    const defaults = routes.filter(([, destination, gateway, flags]) =>
      destination === "00000000" && /^[0-9a-f]{8}$/i.test(gateway) && (parseInt(flags, 16) & 3) === 3);
    if (defaults.length === 1) return defaults[0][2].match(/../g)!.reverse().map((octet) => parseInt(octet, 16)).join(".");
  } catch {
    // A missing or unreadable route must not enable gateway access.
  }
  return undefined;
})();
const REQ_FILE = path.resolve(process.env.REQ_FILE ?? "reqs.txt");
const ARTIFACTS_DIR = path.resolve(process.env.ARTIFACTS_DIR ?? "artifacts");
const LOG_FILE = path.join(ARTIFACTS_DIR, "monitor.log");
const PROGRESS_FILE = path.join(ARTIFACTS_DIR, "monitor-progress.jsonl");
const notifyAccessRequired = createAccessWarning(path.join(ARTIFACTS_DIR, "teams-access-warning"), () =>
  postToTeams("Mi Asistencia 360: renová la sesión\nEl monitor no puede consultar las REQ. Abrí el tablero y usá «Iniciar sesión» para recuperar el acceso.", false, null));
const RESULTS_FILE = path.join(ARTIFACTS_DIR, "monitor-results.json");
const WEB_DIR = path.resolve("web");
const FRONTEND_BUNDLE_DIR = path.resolve("dist");
const SETTINGS_FILE = path.resolve(
  process.env.MONITOR_SETTINGS_FILE ?? path.join(path.dirname(REQ_FILE), "settings.json"),
);
const LEGACY_API_TOKEN_FILE = path.join(path.dirname(REQ_FILE), "api-token");
const AUTH_FILE = authFilePath();
const portalRouting = new PortalRouting(AUTH_FILE);
const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR ?? path.join(path.dirname(REQ_FILE), "backups"));

const backupService = new BackupService({
  layout: { reqsFile: REQ_FILE, settingsFile: SETTINGS_FILE, artifactsDir: ARTIFACTS_DIR, authDir: path.dirname(AUTH_FILE) },
  directory: BACKUP_DIR,
  appVersion: (() => {
    try { return String(JSON.parse(fs.readFileSync("package.json", "utf8")).version ?? "unknown"); } catch { return "unknown"; }
  })(),
  remote: () => (driveLink.connected() ? drive : null),
  isBusy: () => Boolean(child || activeTask),
});
// Drive credentials live in the private backups directory, never inside the archives themselves.
const driveStore: DriveStore = {
  read: () => backupService.readConfig().drive,
  write: (next) => backupService.writeConfig({ ...backupService.readConfig(), drive: next }),
};
const drive = new GoogleDrive(driveStore);
const driveLink = new DriveLink(driveStore);

function portalAuthStatus() {
  const accounts = listPortalAccounts(AUTH_FILE);
  const status = { localSessionAvailable: accounts.length > 0, username: accounts[0]?.username ?? null };
  return accounts.some(({ id }) => id !== "legacy")
    ? { ...status, accounts: accounts.flatMap(({ username }) => username ? [username] : []) }
    : status;
}
const APP_URL = process.env.APP_URL ??
  "https://miasistencia360-dwp.claro.com.co/dwp/app/#/catalog";
const PORTAL_ORIGIN = new URL(APP_URL).origin;
const REQ_PATTERN = /^REQ\d+$/i;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_QUERY_REQS = 10;
const QUERY_REQ_BUDGET_MS = 180_000;
const QUERY_TIMEOUT_MESSAGE = "La consulta superó el tiempo límite. Intenta nuevamente.";

class QueryTimeoutError extends Error {
  constructor() { super(QUERY_TIMEOUT_MESSAGE); }
}
const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
const INTERVAL_MINUTES = Number(process.env.MONITOR_INTERVAL_MINUTES ?? "15");
const RUN_ON_START = process.env.MONITOR_RUN_ON_START !== "false";
const MONITOR_TIME_ZONE = process.env.MONITOR_TIME_ZONE ?? "America/Bogota";
const colombianHolidays = new Holidays("CO", {
  languages: ["es"],
  timezone: MONITOR_TIME_ZONE,
});
const holidayCache = new Map<number, Map<string, string>>();

type MonitorStatus = {
  running: boolean;
  selectedReqs: string[] | null;
  startedAt: string | null;
  finishedAt: string | null;
  exitCode: number | null;
  authRequired: boolean;
};

type MonitorSettings = {
  teamsWebhookUrl?: string;
  teamsWebhookUrls?: string[];
  allowOutsideHoursRuns?: boolean;
  unlockedFinalizedReqs?: Record<string, string>;
  manuallyLockedReqs?: string[];
  intervalMinutes?: number;
};

type ScheduleDecision = {
  allowed: boolean;
  reason: string;
};

let child: ChildProcess | null = null;
let activeTask: "monitor" | "query" | "auth" | null = null;
const initialQueries = new Set<string>();
let initialQueryScheduled = false;
let shuttingDown = false;
let allowOutsideHoursRuns = false;
let intervalMinutes = INTERVAL_MINUTES;
let nextMonitorTimer: ReturnType<typeof setTimeout> | null = null;
const monitorStatus: MonitorStatus = {
  running: false,
  selectedReqs: null,
  startedAt: null,
  finishedAt: null,
  exitCode: null,
  authRequired: false,
};

function colombiaTime(date: Date): {
  date: string;
  year: number;
  weekday: string;
  minutes: number;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: MONITOR_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "";
  const year = Number(value("year"));
  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    year,
    weekday: value("weekday"),
    minutes: Number(value("hour")) * 60 + Number(value("minute")),
  };
}

function publicHolidays(year: number): Map<string, string> {
  const cached = holidayCache.get(year);
  if (cached) return cached;
  const holidays = new Map(
    colombianHolidays
      .getHolidays(year)
      .filter((holiday) => holiday.type === "public")
      .map((holiday) => [holiday.date.slice(0, 10), holiday.name]),
  );
  holidayCache.set(year, holidays);
  return holidays;
}

function estimatedBusinessDeadline(commentDate: string | null): string | null {
  const start = commentCalendarDate(commentDate);
  if (!start) return null;
  const day = new Date(`${start}T00:00:00.000Z`);
  for (let remaining = 3; remaining > 0;) {
    day.setUTCDate(day.getUTCDate() + 1);
    const calendarDay = day.toISOString().slice(0, 10);
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6 &&
      !publicHolidays(day.getUTCFullYear()).has(calendarDay)) remaining -= 1;
  }
  return day.toISOString().slice(0, 10);
}

function scheduleDecision(now = new Date()): ScheduleDecision {
  const local = colombiaTime(now);
  if (["Sat", "Sun"].includes(local.weekday)) {
    return { allowed: false, reason: "fin de semana" };
  }
  const holiday = publicHolidays(local.year).get(local.date);
  if (holiday) return { allowed: false, reason: `festivo: ${holiday}` };
  const morning = local.minutes >= 8 * 60 && local.minutes <= 12 * 60;
  const afternoon = local.minutes >= 14 * 60 && local.minutes <= 18 * 60;
  return (morning || afternoon)
    ? { allowed: true, reason: "horario laboral" }
    : { allowed: false, reason: "fuera del horario laboral" };
}

function effectiveScheduleDecision(now = new Date()): ScheduleDecision {
  const decision = scheduleDecision(now);
  return !decision.allowed && allowOutsideHoursRuns
    ? { allowed: true, reason: "fuera de horario habilitado" }
    : decision;
}

function scheduleError(decision: ScheduleDecision): string {
  return `Consulta no permitida: ${decision.reason}. Horario: lunes a viernes, 08:00-12:00 y 14:00-18:00, excepto festivos de Colombia`;
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(`${JSON.stringify(body)}\n`);
}

function serveWeb(response: ServerResponse, file: string, contentType: string, directory = WEB_DIR): void {
  const filePath = path.join(directory, file);
  if (!fs.existsSync(filePath)) {
    json(response, 404, { error: "Interfaz no encontrada" });
    return;
  }
  const nonce = file === "index.html" ? randomBytes(16).toString("base64") : null;
  response.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "Content-Security-Policy": `default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self'${nonce ? ` 'nonce-${nonce}'` : ""}; script-src 'self'; frame-ancestors 'none'`,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  });
  const body = fs.readFileSync(filePath);
  response.end(nonce ? body.toString("utf8").replace("__GRID_STYLE_NONCE__", nonce) : body);
}

function readReqs(): string[] {
  if (!fs.existsSync(REQ_FILE)) return [];
  return fs
    .readFileSync(REQ_FILE, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim().toUpperCase())
    .filter((line) => line && !line.startsWith("#"));
}

function validateReqs(values: unknown): string[] {
  if (!Array.isArray(values)) throw new Error("reqs debe ser un arreglo");
  const reqs = [...new Set(values.map((value) => String(value).trim().toUpperCase()))];
  const invalid = reqs.filter((req) => !REQ_PATTERN.test(req));
  if (invalid.length > 0) throw new Error(`REQ inválida: ${invalid.join(", ")}`);
  return reqs;
}

function writeReqs(reqs: string[]): void {
  fs.mkdirSync(path.dirname(REQ_FILE), { recursive: true });
  const temporary = `${REQ_FILE}.tmp`;
  fs.writeFileSync(temporary, reqs.length > 0 ? `${reqs.join("\n")}\n` : "", "utf8");
  fs.renameSync(temporary, REQ_FILE);
}

function mergeReqLists(current: string[], requested: string[]): string[] {
  return [...new Set([...current, ...requested])];
}

function readResults(): unknown[] {
  if (!fs.existsSync(RESULTS_FILE)) return [];
  try {
    const value = JSON.parse(fs.readFileSync(RESULTS_FILE, "utf8")) as unknown;
    if (!Array.isArray(value)) return [];
    return value.map((item: unknown) => {
      if (!item || typeof item !== "object") return item;
      const result = item as Record<string, unknown>;
      const comment = result.latestOperationsComment;
      const operationsText = comment && typeof comment === "object" && !Array.isArray(comment)
        ? (comment as Record<string, unknown>).text : null;
      const statedDeadlineDate = typeof operationsText === "string" ? parseDateOnlyDeadline(operationsText) : null;
      const savedComments = result.comments;
      const validComments = Array.isArray(savedComments) && savedComments.length > 0 && savedComments.every((entry) =>
        entry && typeof entry === "object" && typeof entry.author === "string" &&
        typeof entry.text === "string" && (typeof entry.date === "string" || entry.date === null) &&
        typeof entry.isResponse === "boolean");
      const cycle = validComments ? deriveCommentCycle(savedComments as CycleComment[], false) : null;
      const deadlineOrderKnown = Boolean(cycle?.orderKnown && cycle.latestOperationsComment?.text === operationsText);
      const commentDate = comment && typeof comment === "object" && !Array.isArray(comment) &&
        typeof (comment as Record<string, unknown>).date === "string"
        ? (comment as Record<string, string>).date : null;
      const estimatedDeadlineDate = !statedDeadlineDate && !result.activeDeadline &&
        result.conversationStatus === "Pendiente de respuesta" && deadlineOrderKnown
        ? estimatedBusinessDeadline(commentDate) : null;
      const withOutcome = { ...result, ...(statedDeadlineDate ? { statedDeadlineDate, deadlineOrderKnown } : {}),
        ...(estimatedDeadlineDate ? { estimatedDeadlineDate } : {}), closureOutcome: closureOutcome(
        typeof result.status === "string" ? result.status : null,
        typeof operationsText === "string" ? operationsText : null,
      ) };
      if (result.error || typeof result.description !== "string" ||
          !Array.isArray(result.microservices) || result.microservices.length) return withOutcome;
      const details = result.requestDetails;
      const requestType = details && typeof details === "object" && !Array.isArray(details)
        ? (details as Record<string, unknown>).requestType : null;
      const names = repositoryRequestMicroservices(result.description,
        typeof requestType === "string" ? requestType : null);
      return names.length ? { ...withOutcome, microservices: names } : withOutcome;
    });
  } catch {
    return [];
  }
}

function readLockResults(): { req: string; status?: string | null; checkedAt?: string | null }[] {
  if (!fs.existsSync(RESULTS_FILE)) return [];
  const value = JSON.parse(fs.readFileSync(RESULTS_FILE, "utf8")) as unknown;
  if (!Array.isArray(value) || value.some((result) => !result || typeof result !== "object" ||
    typeof result.req !== "string" || !REQ_PATTERN.test(result.req) ||
    (result.status != null && typeof result.status !== "string") ||
    (result.checkedAt != null && typeof result.checkedAt !== "string"))) {
    throw new Error("Resultados guardados inválidos; no se iniciará el monitor");
  }
  return value as { req: string; status?: string | null; checkedAt?: string | null }[];
}

function currentLockedReqs(configured = readReqs()): string[] {
  let results: ReturnType<typeof readLockResults>;
  try {
    results = readLockResults();
  } catch {
    // Keep the dashboard readable without making any REQ selectable from corrupt results.
    return configured;
  }
  const settings = readSettings();
  return lockedReqs(configured, results, settings.unlockedFinalizedReqs ?? {}, settings.manuallyLockedReqs ?? []);
}

function currentEligibleReqs(configured = readReqs()): string[] {
  const settings = readSettings();
  return eligibleReqs(configured, readLockResults(), settings.unlockedFinalizedReqs ?? {}, settings.manuallyLockedReqs ?? []);
}

function removeManualStateForRemovedReqs(reqs: string[]): void {
  const settings = readSettings();
  const saved = settings.unlockedFinalizedReqs;
  const kept = saved && Object.fromEntries(Object.entries(saved).filter(([req]) => reqs.includes(req)));
  const savedLocks = settings.manuallyLockedReqs;
  const keptLocks = savedLocks?.filter((req) => reqs.includes(req));
  if ((kept && Object.keys(kept).length !== Object.keys(saved).length) ||
      (keptLocks && keptLocks.length !== savedLocks?.length)) {
    writeSettings({ ...settings, unlockedFinalizedReqs: kept, manuallyLockedReqs: keptLocks });
  }
}

function readSettings(): MonitorSettings {
  if (!fs.existsSync(SETTINGS_FILE)) return {};
  const value = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")) as unknown;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Configuración inválida en ${SETTINGS_FILE}`);
  }
  const settings = value as MonitorSettings;
  if (settings.intervalMinutes !== undefined) validateIntervalMinutes(settings.intervalMinutes);
  if (settings.unlockedFinalizedReqs !== undefined &&
    (!settings.unlockedFinalizedReqs || typeof settings.unlockedFinalizedReqs !== "object" ||
      Array.isArray(settings.unlockedFinalizedReqs) || Object.entries(settings.unlockedFinalizedReqs).some(([req, checkedAt]) =>
        !REQ_PATTERN.test(req) || req !== req.toUpperCase() || !isValidReviewTime(checkedAt)))) {
    throw new Error("unlockedFinalizedReqs inválido en configuración");
  }
  if (settings.manuallyLockedReqs !== undefined &&
    (!Array.isArray(settings.manuallyLockedReqs) ||
      settings.manuallyLockedReqs.some((req) => typeof req !== "string" || !REQ_PATTERN.test(req) || req !== req.toUpperCase()) ||
      new Set(settings.manuallyLockedReqs).size !== settings.manuallyLockedReqs.length)) {
    throw new Error("manuallyLockedReqs inválido en configuración");
  }
  return settings;
}

function validateIntervalMinutes(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 1440) {
    throw new Error("intervalMinutes debe ser un número entero entre 0 y 1440");
  }
  return value;
}

function validateTeamsWebhook(value: unknown): string {
  if (typeof value !== "string" || value.length > 8_192) {
    throw new Error("TEAMS_WEBHOOK_URL inválida");
  }
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("TEAMS_WEBHOOK_URL inválida");
  }
  if (url.protocol !== "https:") {
    throw new Error("URL de Teams inválida: debe usar HTTPS");
  }
  return url.href;
}

function validateNewTeamsWebhook(value: unknown): string {
  const url = new URL(validateTeamsWebhook(value));
  const teamsHost = /^(?:[a-z0-9-]+\.)+(?:webhook\.office\.com|logic\.azure\.com|environment\.api\.powerplatform\.com)$/i;
  if (!teamsHost.test(url.hostname) || url.username || url.password || url.hash || url.port) {
    throw new Error("URL de Teams inválida: usá un webhook de Microsoft Teams o Workflows");
  }
  return url.href;
}

function loadRuntimeSettings(): void {
  const settings = readSettings();
  delete process.env.REQ_MONITOR_TEAMS_DESTINATIONS;
  if (settings.allowOutsideHoursRuns !== undefined && typeof settings.allowOutsideHoursRuns !== "boolean") {
    throw new Error("allowOutsideHoursRuns debe ser booleano");
  }
  allowOutsideHoursRuns = settings.allowOutsideHoursRuns === true;
  intervalMinutes = settings.intervalMinutes ?? validateIntervalMinutes(INTERVAL_MINUTES);
  if (settings.teamsWebhookUrls !== undefined) {
    if (!Array.isArray(settings.teamsWebhookUrls) || settings.teamsWebhookUrls.length > 10) throw new Error("Lista de destinos de Teams inválida");
    process.env.REQ_MONITOR_TEAMS_DESTINATIONS = JSON.stringify(settings.teamsWebhookUrls.map(validateTeamsWebhook));
  } else if (settings.teamsWebhookUrl !== undefined) {
    process.env.TEAMS_WEBHOOK_URL = validateTeamsWebhook(settings.teamsWebhookUrl);
  }
}

function writeSettings(settings: MonitorSettings): void {
  fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
  const temporary = `${SETTINGS_FILE}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  fs.renameSync(temporary, SETTINGS_FILE);
}

function saveTeamsWebhook(value: unknown, slot: unknown = 0): void {
  const url = validateNewTeamsWebhook(value);
  const urls = teamsDestinations();
  const index = slot === "append" ? urls.length : slot;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index > urls.length || index >= 10) {
    throw new Error("Posición de destino inválida");
  }
  if (urls.some((existing, i) => i !== index && validateTeamsWebhook(existing) === url)) {
    throw new Error("URL de Teams inválida: ese destino ya está configurado");
  }
  urls[index] = url;
  const { teamsWebhookUrl: _legacy, ...settings } = readSettings();
  writeSettings({ ...settings, teamsWebhookUrls: urls });
  process.env.REQ_MONITOR_TEAMS_DESTINATIONS = JSON.stringify(urls);
}

/** An explicit empty list keeps a deleted destination from coming back through the container environment. */
function deleteTeamsWebhook(slot: unknown): void {
  const urls = teamsDestinations();
  if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 0 || slot >= urls.length) {
    throw new Error("Posición de destino inválida");
  }
  urls.splice(slot, 1);
  const { teamsWebhookUrl: _legacy, ...settings } = readSettings();
  writeSettings({ ...settings, teamsWebhookUrls: urls });
  process.env.REQ_MONITOR_TEAMS_DESTINATIONS = JSON.stringify(urls);
}

function saveOutsideHoursRuns(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("allowOutsideHoursRuns debe ser booleano");
  writeSettings({ ...readSettings(), allowOutsideHoursRuns: value });
  allowOutsideHoursRuns = value;
  return value;
}

function saveIntervalMinutes(value: unknown): number {
  const minutes = validateIntervalMinutes(value);
  writeSettings({ ...readSettings(), intervalMinutes: minutes });
  intervalMinutes = minutes;
  scheduleNextMonitor();
  return minutes;
}

function webhookHost(value: string): string {
  try { return new URL(value).hostname; } catch { return ""; }
}

function webhookStatus(): {
  configured: boolean; count: number; destinations: { host: string }[]; source: "runtime" | "environment" | "none";
} {
  const settings = readSettings();
  const urls = teamsDestinations();
  const count = urls.length;
  return {
    configured: count > 0,
    count,
    destinations: urls.map((url) => ({ host: webhookHost(url) })),
    source: settings.teamsWebhookUrls || settings.teamsWebhookUrl
      ? "runtime"
      : count
        ? "environment"
        : "none",
  };
}

function validateAttachmentUrl(value: unknown): URL {
  if (typeof value !== "string") throw new Error("URL de adjunto inválida");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("URL de adjunto inválida");
  }
  const attachmentPath = /^\/dwp\/rest\/v2\/service_request\/activity_log\/srm\/[^/]+\/file\/[^/]+$/;
  if (url.origin !== PORTAL_ORIGIN || !attachmentPath.test(url.pathname)) {
    throw new Error("URL de adjunto no permitida");
  }
  return url;
}

async function downloadAttachment(value: unknown, response: ServerResponse, req?: unknown): Promise<void> {
  const url = validateAttachmentUrl(value);
  const accounts = listPortalAccounts(AUTH_FILE);
  const normalizedReq = typeof req === "string" ? req.toUpperCase() : "";
  const preferred = REQ_PATTERN.test(normalizedReq) ? portalRouting.preferred(normalizedReq) : null;
  const account = accounts.find(({ id }) => id === preferred) ?? accounts[0];
  if (!account) {
    throw new Error("No existe sesión MiAsistencia360; usa Acceso");
  }

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ storageState: account.file });
    const page = await context.newPage();
    await page.goto(APP_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });

    const deadline = Date.now() + 60_000;
    let upstream = await context.request.get(url.href, { failOnStatusCode: false });
    while (upstream.status() === 401 && Date.now() < deadline) {
      await upstream.dispose();
      if (
        page.url().includes("-rsso.") ||
        await page.locator('input[type="password"]:visible').count() > 0
      ) {
        throw new Error("Sesión MiAsistencia360 expirada; usa Acceso");
      }
      await page.waitForTimeout(500);
      upstream = await context.request.get(url.href, { failOnStatusCode: false });
    }
    if (upstream.status() === 401) {
      throw new Error("Sesión MiAsistencia360 expirada; usa Acceso");
    }
    const contentType = upstream.headers()["content-type"] ?? "application/octet-stream";
    const contentLength = Number(upstream.headers()["content-length"] ?? "0");
    const returnedToSso = new URL(upstream.url()).origin !== PORTAL_ORIGIN;
    if (returnedToSso || contentType.includes("text/html")) {
      throw new Error("Sesión MiAsistencia360 expirada; usa Acceso");
    }
    if (!upstream.ok()) {
      throw new Error(`MiAsistencia360 respondió HTTP ${upstream.status()}`);
    }
    if (contentLength > MAX_ATTACHMENT_BYTES) {
      throw new Error("Adjunto demasiado grande; límite 50 MB");
    }
    const body = await upstream.body();
    if (body.length > MAX_ATTACHMENT_BYTES) {
      throw new Error("Adjunto demasiado grande; límite 50 MB");
    }
    if (
      body.length < 4_096 &&
      body.toString("utf8").includes("MOBILITY_ERROR_SESSION_EXPIRED")
    ) {
      throw new Error("Sesión MiAsistencia360 expirada; usa Acceso");
    }
    response.writeHead(200, {
      "Content-Type": contentType,
      "Content-Disposition": upstream.headers()["content-disposition"] ?? "attachment",
      "Content-Length": body.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(body);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

async function renewPortalSession(usernameValue: unknown, passwordValue: unknown): Promise<void> {
  const username = typeof usernameValue === "string" ? usernameValue.trim() : "";
  const password = typeof passwordValue === "string" ? passwordValue : "";
  if (!username || !password) throw new Error("Usuario y contraseña son obligatorios");
  if (username.length > 256 || password.length > 1_024) {
    throw new Error("Credenciales inválidas");
  }
  try {
    validateUsername(username);
  } catch {
    throw new Error("Credenciales inválidas");
  }
  if (child || activeTask) throw new Error("Monitor ocupado; intenta nuevamente al finalizar");

  activeTask = "auth";
  const browser = await chromium.launch({ headless: true }).catch((error: unknown) => {
    activeTask = null;
    throw error;
  });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(APP_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const usernameInput = page.locator("#user_login");
    const passwordInput = page.locator("#login_user_password");
    await usernameInput.waitFor({ state: "visible", timeout: 30_000 });
    await usernameInput.fill(username);
    await passwordInput.fill(password);
    await page.getByRole("button", { name: /log in|iniciar sesi[oó]n|ingresar/i }).click();
    try {
      await page.waitForURL(
        (url) => url.origin === PORTAL_ORIGIN && !url.hostname.includes("-rsso."),
        { timeout: 60_000 },
      );
      await page.waitForLoadState("domcontentloaded", { timeout: 30_000 });
    } catch {
      throw new Error("No fue posible iniciar sesión; verifica usuario y contraseña");
    }
    if (page.url().includes("-rsso.") || await passwordInput.isVisible().catch(() => false)) {
      throw new Error("No fue posible iniciar sesión; verifica usuario y contraseña");
    }
    await savePortalAccount(context, username, AUTH_FILE);
    monitorStatus.authRequired = false;
  } finally {
    await browser.close().catch(() => undefined);
    activeTask = null;
  }
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new Error("Cuerpo demasiado grande");
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("JSON inválido");
  }
}

function runMonitor(source = "manual", selectedReqs: string[] | null = null): boolean {
  if (child || activeTask) return false;
  let sessionVersion: string | undefined;
  if (teamsDestinations().length) {
    try {
      const accounts = listPortalAccounts(AUTH_FILE);
      sessionVersion = accounts.length ? accounts.map(({ file }) => savedSessionVersion(file)).join("|") : "missing";
    }
    catch { console.error("No se pudo identificar la sesión para el aviso a Teams."); }
  }
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  fs.writeFileSync(PROGRESS_FILE, "", { mode: 0o600 });
  fs.chmodSync(PROGRESS_FILE, 0o600);
  const log = fs.createWriteStream(LOG_FILE, { flags: "a" });
  const tsxCli = path.resolve("node_modules/tsx/dist/cli.mjs");

  monitorStatus.running = true;
  monitorStatus.selectedReqs = selectedReqs;
  monitorStatus.startedAt = new Date().toISOString();
  monitorStatus.finishedAt = null;
  monitorStatus.exitCode = null;
  monitorStatus.authRequired = false;
  activeTask = "monitor";
  log.write(`\n[${monitorStatus.startedAt}] Inicio ${source}\n`);

  child = spawn(process.execPath, [tsxCli, "monitor-req.ts", ...(selectedReqs?.flatMap((req) => ["--req", req]) ?? [])], {
    cwd: process.cwd(),
    env: { ...process.env, MONITOR_PROGRESS_FILE: PROGRESS_FILE },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.pipe(log, { end: false });
  child.stderr?.pipe(log, { end: false });
  child.stderr?.on("data", monitorAuthErrorDetector(() => { monitorStatus.authRequired = true; }));
  child.on("error", (error) => log.write(`Error iniciando monitor: ${error.message}\n`));
  child.on("close", (code) => {
    if (monitorStatus.authRequired && sessionVersion !== undefined) {
      void notifyAccessRequired(sessionVersion).catch(() => {
        console.error("No se pudo completar el aviso de sesión a Teams.");
      });
    }
    monitorStatus.running = false;
    monitorStatus.finishedAt = new Date().toISOString();
    monitorStatus.exitCode = code;
    log.end(`[${monitorStatus.finishedAt}] Fin, código ${code}\n`);
    child = null;
    activeTask = null;
    scheduleInitialQueries();
  });
  return true;
}

function runScheduledMonitor(logSkipped = false): void {
  const decision = effectiveScheduleDecision();
  if (!decision.allowed) {
    if (logSkipped) console.log(`Ciclo inicial omitido: ${decision.reason}`);
    return;
  }
  let configured: string[];
  let eligible: string[];
  try {
    configured = readReqs();
    eligible = currentEligibleReqs(configured);
  } catch {
    console.error("Ciclo omitido: no se pudo verificar el bloqueo de REQ");
    return;
  }
  if (!eligible.length) {
    if (logSkipped) console.log("Ciclo omitido: no hay REQ desbloqueadas para monitorear");
    return;
  }
  if (!runMonitor("programado", eligible.length === configured.length ? null : eligible)) {
    console.log("Ciclo omitido: monitor todavía ejecutándose");
  }
}

function scheduleNextMonitor(): void {
  if (nextMonitorTimer) clearTimeout(nextMonitorTimer);
  nextMonitorTimer = null;
  if (intervalMinutes === 0) return;
  const intervalMs = intervalMinutes * 60_000;
  const now = Date.now();
  const next = Math.floor(now / intervalMs + 1) * intervalMs;
  nextMonitorTimer = setTimeout(() => {
    nextMonitorTimer = null;
    runScheduledMonitor();
    scheduleNextMonitor();
  }, next - now);
}

async function queryReqs(reqs: string[]): Promise<unknown[]> {
  if (child || activeTask) throw new Error("El monitor está ocupado");
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  const output = path.join(ARTIFACTS_DIR, `manual-query-${Date.now()}-${randomBytes(8).toString("hex")}.json`);
  const args = ["--import", "tsx", "check-req.ts", ...reqs.flatMap((req) => ["--req", req]), "--output", output];
  let stderr = "";
  activeTask = "query";

  return new Promise((resolve, reject) => {
    const query = spawn(process.execPath, args, {
      cwd: process.cwd(),
      env: { ...process.env, MONITOR_QUERY_DIAGNOSTICS: "1" },
      stdio: ["ignore", "ignore", "pipe"],
    });
    child = query;
    let timedOut = false;
    let escalation: ReturnType<typeof setTimeout> | undefined;
    let forceExit: ReturnType<typeof setTimeout> | undefined;
    const watchdog = setTimeout(() => {
      timedOut = true;
      query.kill("SIGTERM");
      // Playwright handles SIGTERM in this worker. A second SIGTERM forces its browser
      // process tree to close before the API resorts to killing the worker itself.
      escalation = setTimeout(() => {
        query.kill("SIGTERM");
        forceExit = setTimeout(() => query.kill("SIGKILL"), 5_000);
      }, 5_000);
    }, QUERY_REQ_BUDGET_MS * reqs.length);
    query.stderr?.on("data", (chunk: Buffer | string) => {
      stderr = (stderr + chunk.toString()).slice(-16_384);
    });
    let spawnError: Error | undefined;
    query.on("error", (error) => { spawnError = error; });
    query.on("close", () => {
      clearTimeout(watchdog);
      if (escalation) clearTimeout(escalation);
      if (forceExit) clearTimeout(forceExit);
      child = null;
      activeTask = null;
      try {
        if (timedOut) throw new QueryTimeoutError();
        if (spawnError) throw spawnError;
        if (!fs.existsSync(output)) {
          if (/^(?:Error: )?No existe [^\r\n]+\. Ejecuta: pnpm run auth$/m.test(stderr)) {
            throw new Error("No existe sesión MiAsistencia360; usa Acceso");
          }
          throw new Error("La consulta no produjo resultados");
        }
        const value = JSON.parse(fs.readFileSync(output, "utf8")) as unknown;
        if (!Array.isArray(value)) throw new Error("Resultado de consulta inválido");
        for (const [, stage] of stderr.matchAll(/^\[query-stage:(search|detail|read)\]$/gm)) {
          console.warn(`[consulta] resultado con error; etapa=${stage}`);
        }
        resolve(value);
      } catch (error) {
        console.warn(`[consulta] no completada; causa=${timedOut ? "timeout" : "worker"}`);
        reject(error);
      } finally {
        fs.rmSync(output, { force: true });
        scheduleInitialQueries();
      }
    });
  });
}

function scheduleInitialQueries(): void {
  if (shuttingDown || initialQueryScheduled || !initialQueries.size) return;
  initialQueryScheduled = true;
  setImmediate(() => {
    initialQueryScheduled = false;
    void runInitialQueries().catch(() => {
      console.error("No se pudo guardar la consulta inicial de las REQ agregadas.");
    });
  });
}

function queueNewReqs(previous: string[], next: string[]): void {
  const known = new Set(previous);
  for (const req of next) if (!known.has(req)) initialQueries.add(req);
  scheduleInitialQueries();
}

async function runInitialQueries(): Promise<void> {
  if (shuttingDown || child || activeTask || !initialQueries.size || !listPortalAccounts(AUTH_FILE).length) return;
  const monitored = new Set(readReqs());
  for (const req of initialQueries) if (!monitored.has(req)) initialQueries.delete(req);
  const reqs = [...initialQueries].slice(0, MAX_QUERY_REQS);
  if (!reqs.length) return;
  for (const req of reqs) initialQueries.delete(req);
  const selected = new Set(reqs);
  let results: unknown[];
  try {
    results = await queryReqs(reqs);
  } catch (error) {
    const message = error instanceof QueryTimeoutError ? QUERY_TIMEOUT_MESSAGE : "No se pudo completar la consulta inicial";
    results = reqs.map((req) => ({ req, checkedAt: new Date().toISOString(), error: message }));
  }
  if (shuttingDown) return;

  // Check the latest list after the child exits: a deleted REQ must not be reintroduced.
  const remaining = new Set(readReqs());
  const existing = readLockResults();
  const known = new Set(existing.map(({ req }) => req));
  const byReq = new Map<string, { req: string; error?: unknown }>();
  for (const result of results) {
    if (result && typeof result === "object" && "req" in result && typeof result.req === "string" &&
        selected.has(result.req) && remaining.has(result.req)) {
      byReq.set(result.req, { ...result, req: result.req });
    }
  }
  const checkedAt = new Date().toISOString();
  const updates = reqs.filter((req) => remaining.has(req)).flatMap((req) => {
    const result = byReq.get(req);
    if (result && !result.error) return [result];
    if (known.has(req)) return [];
    return [result ?? { req, checkedAt, error: "No se pudo completar la consulta inicial" }];
  });
  if (!updates.length) return;
  const temporary = `${RESULTS_FILE}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(mergeReqResults(existing, updates), null, 2)}\n`, {
      mode: 0o600, flag: "wx",
    });
    fs.renameSync(temporary, RESULTS_FILE);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function isDashboardRequest(request: IncomingMessage): boolean {
  const host = request.headers.host ?? "";
  const origin = request.headers.origin;
  const peer = request.socket.remoteAddress?.replace(/^::ffff:/, "");
  const trustedPeer = peer && (peer === "127.0.0.1" || peer === "::1" || peer === teamsDockerGateway);
  if (!trustedPeer || !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host)) return false;
  return request.method === "GET" || origin === `http://${host}` || origin === `https://${host}`;
}

function afterBackupRestore(): void {
  loadRuntimeSettings();
  const settings = readSettings();
  if (settings.intervalMinutes !== undefined) intervalMinutes = settings.intervalMinutes;
  scheduleNextMonitor();
}

const backupApi = createBackupApi({
  service: backupService, link: driveLink, json, readJson: readBody, isDashboardRequest, afterRestore: afterBackupRestore,
});

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? "/", `http://${HOST}:${PORT}`);
  if (await backupApi(request, response, url)) return;
  if (request.method === "GET" && url.pathname === "/") {
    serveWeb(response, "index.html", "text/html; charset=utf-8");
    return;
  }
  if (request.method === "GET" && url.pathname === "/app.js") {
    serveWeb(response, "app.js", "text/javascript; charset=utf-8", FRONTEND_BUNDLE_DIR);
    return;
  }
  if (request.method === "GET" && url.pathname === "/ag-grid-community.min.js") {
    const asset = path.resolve("node_modules/ag-grid-community/dist/ag-grid-community.min.js");
    if (!fs.existsSync(asset)) {
      json(response, 404, { error: "Biblioteca de tabla no disponible" });
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
      "Content-Security-Policy": "default-src 'self'; script-src 'self'",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(fs.readFileSync(asset));
    return;
  }
  if (request.method === "GET" && url.pathname === "/styles.css") {
    serveWeb(response, "styles.css", "text/css; charset=utf-8");
    return;
  }
  if (request.method === "GET" && url.pathname === "/health") {
    json(response, 200, { status: "ok" });
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/config") {
    json(response, 200, { localOnly: true });
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/auth/status") {
    json(response, 200, portalAuthStatus());
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/reqs") {
    json(response, 200, { reqs: readReqs() });
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/dashboard") {
    const schedule = effectiveScheduleDecision();
    const reqs = readReqs();
    json(response, 200, {
      reqs,
      results: readResults(),
      lockedReqs: currentLockedReqs(reqs),
      monitor: { ...monitorStatus, activeTask },
      progress: monitorStatus.startedAt
        ? { startedAt: monitorStatus.startedAt, items: readMonitorProgress(PROGRESS_FILE) }
        : null,
      schedule: {
        ...schedule,
        timeZone: MONITOR_TIME_ZONE,
        intervalMinutes,
      },
      settings: { teamsWebhook: webhookStatus(), allowOutsideHoursRuns, intervalMinutes },
      auth: portalAuthStatus(),
    });
    return;
  }
  const revealTeamsWebhooks = request.method === "POST" && url.pathname === "/api/settings/teams-webhook/reveal";
  const changeTeamsWebhook = (request.method === "PUT" || request.method === "DELETE") && url.pathname === "/api/settings/teams-webhook";
  if (revealTeamsWebhooks || changeTeamsWebhook) {
    const host = request.headers.host ?? "";
    const origin = request.headers.origin;
    const peer = request.socket.remoteAddress?.replace(/^::ffff:/, "");
    const trustedPeer = peer && (peer === "127.0.0.1" || peer === "::1" || peer === teamsDockerGateway);
    if (!trustedPeer || !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host) ||
        (origin !== `http://${host}` && origin !== `https://${host}`)) {
      json(response, 403, { error: "La configuración de Teams solo está disponible desde el tablero local" });
      return;
    }
    if (revealTeamsWebhooks) {
      json(response, 200, { urls: teamsDestinations() });
      return;
    }
    const body = await readBody(request) as { url?: unknown; slot?: unknown } | null;
    if (request.method === "DELETE") deleteTeamsWebhook(body?.slot);
    else saveTeamsWebhook(body?.url, body?.slot);
    json(response, 200, { teamsWebhook: webhookStatus() });
    return;
  }
  if (request.method === "PUT" && url.pathname === "/api/settings/outside-hours") {
    const body = await readBody(request) as { allowOutsideHoursRuns?: unknown };
    json(response, 200, { allowOutsideHoursRuns: saveOutsideHoursRuns(body.allowOutsideHoursRuns) });
    return;
  }
  if (request.method === "PUT" && url.pathname === "/api/settings/interval") {
    const body = await readBody(request) as { intervalMinutes?: unknown };
    json(response, 200, { intervalMinutes: saveIntervalMinutes(body.intervalMinutes) });
    return;
  }
  if (request.method === "PUT" && url.pathname === "/api/reqs") {
    const body = await readBody(request) as { reqs?: unknown };
    const currentReqs = readReqs();
    const requestedReqs = validateReqs(body.reqs);
    const forceReplace = url.searchParams.get("replace") === "true";
    const wouldShrink = requestedReqs.length < currentReqs.length;
    const reqs = forceReplace || !wouldShrink
      ? requestedReqs
      : mergeReqLists(currentReqs, requestedReqs);
    removeManualStateForRemovedReqs(reqs);
    writeReqs(reqs);
    queueNewReqs(currentReqs, reqs);
    json(response, 200, {
      reqs,
      replaced: forceReplace,
      protectedFromShrink: !forceReplace && wouldShrink,
    });
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/reqs") {
    const body = await readBody(request) as { req?: unknown; reqs?: unknown };
    const additions = validateReqs(body.reqs ?? [body.req]);
    const currentReqs = readReqs();
    const reqs = mergeReqLists(currentReqs, additions);
    writeReqs(reqs);
    queueNewReqs(currentReqs, reqs);
    json(response, 201, { reqs });
    return;
  }
  const lockRoute = url.pathname.match(/^\/api\/reqs\/([^/]+)\/lock$/);
  if (request.method === "PUT" && lockRoute) {
    if (child || activeTask) {
      json(response, 409, { error: "Monitor ocupado; intenta nuevamente al finalizar" });
      return;
    }
    const req = decodeURIComponent(lockRoute[1]).toUpperCase();
    if (!REQ_PATTERN.test(req) || !readReqs().includes(req)) {
      json(response, 404, { error: "REQ no monitoreada" });
      return;
    }
    const body = await readBody(request) as { locked?: unknown } | null;
    if (child || activeTask) {
      json(response, 409, { error: "Monitor ocupado; intenta nuevamente al finalizar" });
      return;
    }
    if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.locked !== "boolean") {
      json(response, 400, { error: "locked debe ser booleano" });
      return;
    }
    const result = readLockResults().find((item) => item.req === req);
    const finalized = result?.status?.trim() === "Finalizado";
    if (!body.locked && finalized && !isValidReviewTime(result.checkedAt)) {
      json(response, 409, { error: "No se puede desbloquear una REQ sin fecha de revisión válida" });
      return;
    }
    const settings = readSettings();
    const unlocked = { ...settings.unlockedFinalizedReqs };
    const manuallyLocked = new Set(settings.manuallyLockedReqs ?? []);
    if (body.locked) {
      if (finalized) {
        delete unlocked[req];
        manuallyLocked.delete(req);
      } else manuallyLocked.add(req);
    } else {
      manuallyLocked.delete(req);
      if (finalized) unlocked[req] = result.checkedAt!;
    }
    writeSettings({ ...settings, unlockedFinalizedReqs: unlocked, manuallyLockedReqs: [...manuallyLocked] });
    json(response, 200, { req, locked: body.locked });
    return;
  }
  if (request.method === "DELETE" && url.pathname.startsWith("/api/reqs/")) {
    const req = decodeURIComponent(url.pathname.slice("/api/reqs/".length)).toUpperCase();
    if (!REQ_PATTERN.test(req)) throw new Error(`REQ inválida: ${req}`);
    const reqs = readReqs().filter((item) => item !== req);
    removeManualStateForRemovedReqs(reqs);
    writeReqs(reqs);
    json(response, 200, { reqs });
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/monitor/run") {
    const decision = effectiveScheduleDecision();
    if (!decision.allowed) {
      json(response, 409, { error: scheduleError(decision) });
      return;
    }
    const body = await readBody(request) as { reqs?: unknown } | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      json(response, 400, { error: "Solicitud de monitoreo inválida" });
      return;
    }
    const selectedReqs = body.reqs === undefined ? null : validateReqs(body.reqs);
    if (selectedReqs && selectedReqs.length === 0) {
      json(response, 400, { error: "Selecciona al menos una REQ" });
      return;
    }
    if (selectedReqs) {
      const configured = new Set(readReqs());
      if (selectedReqs.some((req) => !configured.has(req))) {
        json(response, 400, { error: "La selección contiene REQ no monitoreadas" });
        return;
      }
    }
    const configuredReqs = readReqs();
    const eligible = currentEligibleReqs(configuredReqs);
    if (selectedReqs?.some((req) => !eligible.includes(req))) {
      json(response, 409, { error: "La selección contiene REQ bloqueadas" });
      return;
    }
    const requested = selectedReqs ?? eligible;
    if (!requested.length) {
      json(response, 409, { error: "No hay REQ desbloqueadas para monitorear" });
      return;
    }
    const started = runMonitor("manual desde API", selectedReqs ?? (eligible.length === configuredReqs.length ? null : eligible));
    json(response, started ? 202 : 409, {
      started,
      ...(started ? {} : { error: "El monitor ya está ejecutándose" }),
    });
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/reqs/query") {
    if (child || activeTask) {
      json(response, 409, { error: "Monitor ocupado; intenta nuevamente al finalizar" });
      return;
    }
    const body = await readBody(request) as { req?: unknown; reqs?: unknown };
    const reqs = validateReqs(body.reqs ?? [body.req]);
    if (reqs.length === 0) throw new Error("Debes indicar al menos una REQ");
    if (reqs.length > MAX_QUERY_REQS) {
      throw new Error(`Puedes consultar máximo ${MAX_QUERY_REQS} REQ a la vez`);
    }
    try {
      json(response, 200, { results: await queryReqs(reqs) });
    } catch (error) {
      if (!(error instanceof QueryTimeoutError)) throw error;
      json(response, 504, { error: error.message });
    }
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/attachments/download") {
    const body = await readBody(request) as { url?: unknown; req?: unknown };
    await downloadAttachment(body.url, response, body.req);
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/auth/renew") {
    if (child || activeTask) {
      json(response, 409, { error: "Monitor ocupado; intenta nuevamente al finalizar" });
      return;
    }
    const body = await readBody(request) as { username?: unknown; password?: unknown };
    try {
      await renewPortalSession(body.username, body.password);
    } finally {
      scheduleInitialQueries();
    }
    json(response, 200, { authenticated: true });
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/monitor/status") {
    json(response, 200, { ...monitorStatus, activeTask });
    return;
  }
  json(response, 404, { error: "Ruta no encontrada" });
}

async function main(): Promise<void> {
  fs.rmSync(LEGACY_API_TOKEN_FILE, { force: true });
  loadRuntimeSettings();
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65_535) {
    throw new Error(`Puerto inválido: ${PORT}`);
  }
  if (!Number.isInteger(INTERVAL_MINUTES) || INTERVAL_MINUTES < 0 || INTERVAL_MINUTES > 1440) {
    throw new Error(`MONITOR_INTERVAL_MINUTES inválido: ${INTERVAL_MINUTES}`);
  }

  const server = http.createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      json(response, /inválida|arreglo|grande|JSON|intervalMinutes/i.test(message) ? 400 : 500, {
        error: message,
      });
    });
  });
  server.listen(PORT, HOST, () => {
    console.log(`Monitor API disponible en http://${HOST}:${PORT}`);
    if (intervalMinutes > 0) {
      console.log(
        `Monitor programado cada ${intervalMinutes} minutos, lunes a viernes 08:00-12:00 y 14:00-18:00 (${MONITOR_TIME_ZONE}), excepto festivos de Colombia`,
      );
      scheduleNextMonitor();
    }
    if (RUN_ON_START) setTimeout(() => runScheduledMonitor(true), 2_000);
    backupService.start();
  });

  const shutdown = (): void => {
    shuttingDown = true;
    if (nextMonitorTimer) clearTimeout(nextMonitorTimer);
    backupService.stop();
    child?.kill("SIGTERM");
    server.close(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
