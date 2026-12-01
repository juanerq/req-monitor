import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  applyArchive, BackupError, createArchive, FORMAT_VERSION, generateBackupKey, hasManagedData, normalizeBackupKey,
  openArchive, type BackupLayout, type Manifest,
} from "./backup.js";

/** An optional off-site copy. The service only needs to upload a file and trim old ones. */
export interface RemoteDestination {
  readonly name: string;
  upload(fileName: string, data: Buffer): Promise<void>;
  prune(keep: number): Promise<void>;
}

export type BackupKind = "manual" | "scheduled" | "preventive" | "imported";
export type BackupStatus = "ok" | "partial" | "error";

export type HistoryEntry = {
  id: string;
  createdAt: string;
  kind: BackupKind;
  status: BackupStatus;
  file: string | null;
  bytes: number;
  files: number;
  appVersion: string;
  formatVersion: number;
  remote: "off" | "ok" | "error";
  error?: string;
};

export type BackupConfig = {
  key?: string;
  keyAcknowledged?: boolean;
  schedule: { enabled: boolean; everyHours: number };
  retention: { keep: number };
  drive?: { clientId?: string; clientSecret?: string; refreshToken?: string; folderId?: string };
};

export const PREVENTIVE_KEEP = 3;
export const MAX_HISTORY = 100;
const RETRY_AFTER_FAILURE_MS = 60 * 60_000;
const DEFAULT_CONFIG: BackupConfig = { schedule: { enabled: false, everyHours: 24 }, retention: { keep: 7 } };

export type BackupServiceOptions = {
  layout: BackupLayout;
  directory: string;
  appVersion: string;
  now?: () => Date;
  remote?: () => RemoteDestination | null;
  /** Restores must not run while another task is rewriting the same files. */
  isBusy?: () => boolean;
};

function writePrivate(file: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temporary, content, { mode: 0o600, flag: "wx" });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

export function validateBackupSettings(value: unknown): Pick<BackupConfig, "schedule" | "retention"> {
  const input = value as { schedule?: { enabled?: unknown; everyHours?: unknown }; retention?: { keep?: unknown } };
  const { enabled, everyHours } = input?.schedule ?? {};
  const keep = input?.retention?.keep;
  if (typeof enabled !== "boolean") throw new Error("schedule.enabled inválido");
  if (typeof everyHours !== "number" || !Number.isInteger(everyHours) || everyHours < 1 || everyHours > 720) {
    throw new Error("La frecuencia debe ser un número entero de horas entre 1 y 720");
  }
  if (typeof keep !== "number" || !Number.isInteger(keep) || keep < 1 || keep > 100) {
    throw new Error("La retención debe ser un número entero de copias entre 1 y 100");
  }
  return { schedule: { enabled, everyHours }, retention: { keep } };
}

export class BackupService {
  private readonly options: BackupServiceOptions;
  private queue: Promise<unknown> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;

  constructor(options: BackupServiceOptions) {
    this.options = options;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private path(name: string): string {
    return path.join(this.options.directory, name);
  }

  /** Operations never overlap: a restore cannot run while a backup reads the same files. */
  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => undefined);
    return next;
  }

  // ------------------------------------------------------------------ config

  readConfig(): BackupConfig {
    try {
      const value = JSON.parse(fs.readFileSync(this.path("config.json"), "utf8")) as Partial<BackupConfig>;
      return {
        ...DEFAULT_CONFIG,
        ...value,
        schedule: { ...DEFAULT_CONFIG.schedule, ...value.schedule },
        retention: { ...DEFAULT_CONFIG.retention, ...value.retention },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return structuredClone(DEFAULT_CONFIG);
      throw new Error("Configuración de copias de seguridad inválida");
    }
  }

  writeConfig(config: BackupConfig): void {
    writePrivate(this.path("config.json"), `${JSON.stringify(config, null, 2)}\n`);
  }

  updateSettings(value: unknown): BackupConfig {
    const config = { ...this.readConfig(), ...validateBackupSettings(value) };
    this.writeConfig(config);
    return config;
  }

  /** The recovery key is created on first use and kept only in the private backups directory. */
  key(): string {
    const config = this.readConfig();
    if (config.key) return config.key;
    const key = generateBackupKey();
    this.writeConfig({ ...config, key });
    return key;
  }

  acknowledgeKey(): void {
    this.key();
    this.writeConfig({ ...this.readConfig(), keyAcknowledged: true });
  }

  // ----------------------------------------------------------------- history

  history(): HistoryEntry[] {
    try {
      const value = JSON.parse(fs.readFileSync(this.path("history.json"), "utf8")) as HistoryEntry[];
      return Array.isArray(value) ? value : [];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new Error("Historial de copias de seguridad inválido");
    }
  }

  private record(entry: HistoryEntry): HistoryEntry {
    const entries = [entry, ...this.history()].slice(0, MAX_HISTORY);
    writePrivate(this.path("history.json"), `${JSON.stringify(entries, null, 2)}\n`);
    return entry;
  }

  private update(id: string, patch: Partial<HistoryEntry>): void {
    const entries = this.history().map((entry) => entry.id === id ? { ...entry, ...patch } : entry);
    writePrivate(this.path("history.json"), `${JSON.stringify(entries, null, 2)}\n`);
  }

  entry(id: string): HistoryEntry {
    const entry = this.history().find((candidate) => candidate.id === id);
    if (!entry) throw new Error("Copia de seguridad inexistente");
    return entry;
  }

  lastSuccess(): HistoryEntry | null {
    return this.history().find((entry) => entry.status === "ok" && entry.kind !== "preventive") ?? null;
  }

  nextDue(): string | null {
    const { schedule } = this.readConfig();
    if (!schedule.enabled) return null;
    const last = this.history().find((entry) => entry.kind === "scheduled");
    if (!last) return this.now().toISOString();
    const wait = last.status === "error" ? Math.min(schedule.everyHours * 3_600_000, RETRY_AFTER_FAILURE_MS) : schedule.everyHours * 3_600_000;
    return new Date(Date.parse(last.createdAt) + wait).toISOString();
  }

  // ------------------------------------------------------------------ create

  run(kind: Exclude<BackupKind, "imported"> = "manual"): Promise<HistoryEntry> {
    return this.exclusive(() => this.create(kind));
  }

  private async create(kind: Exclude<BackupKind, "imported">): Promise<HistoryEntry> {
    const createdAt = this.now();
    const id = `${createdAt.toISOString().replace(/[-:.]/g, "").slice(0, 15)}-${randomBytes(3).toString("hex")}`;
    const file = `req-monitor-${id}-${kind}.rmbk`;
    const base = { id, createdAt: createdAt.toISOString(), kind, appVersion: this.options.appVersion, formatVersion: FORMAT_VERSION };
    const remote = this.options.remote?.() ?? null;
    try {
      if (!hasManagedData(this.options.layout)) throw new Error("No hay datos para respaldar todavía");
      const { buffer, manifest } = createArchive(this.options.layout, this.key(), { appVersion: this.options.appVersion, now: createdAt });
      writePrivate(this.path(file), buffer);
      let remoteState: HistoryEntry["remote"] = "off";
      let error: string | undefined;
      if (remote && kind !== "preventive") {
        try {
          await remote.upload(file, buffer);
          remoteState = "ok";
        } catch (failure) {
          remoteState = "error";
          error = `No se pudo subir a ${remote.name}: ${failure instanceof Error ? failure.message : String(failure)}`;
        }
      }
      const entry = this.record({
        ...base, status: remoteState === "error" ? "partial" : "ok", file, bytes: buffer.length,
        files: manifest.files.length, remote: remoteState, ...(error ? { error } : {}),
      });
      await this.enforceRetention(remote);
      return entry;
    } catch (failure) {
      return this.record({
        ...base, status: "error", file: null, bytes: 0, files: 0, remote: "off",
        error: failure instanceof Error ? failure.message : String(failure),
      });
    }
  }

  /** Keeps the newest N regular copies and a small fixed number of preventive ones. */
  private async enforceRetention(remote: RemoteDestination | null): Promise<void> {
    const { retention } = this.readConfig();
    const seen = { regular: 0, preventive: 0 };
    for (const entry of this.history()) {
      if (!entry.file || entry.status === "error") continue;
      const group = entry.kind === "preventive" ? "preventive" : "regular";
      seen[group]++;
      if (seen[group] > (group === "preventive" ? PREVENTIVE_KEEP : retention.keep)) {
        fs.rmSync(this.path(entry.file), { force: true });
        this.update(entry.id, { file: null });
      }
    }
    if (remote) {
      try {
        await remote.prune(retention.keep);
      } catch {
        // Trimming the remote folder is best effort and never fails a backup that was stored.
      }
    }
  }

  // ------------------------------------------------------------- import / get

  download(id: string): { name: string; data: Buffer } {
    const entry = this.entry(id);
    if (!entry.file) throw new Error("El archivo de esta copia ya no está disponible");
    return { name: entry.file, data: fs.readFileSync(this.path(entry.file)) };
  }

  /** Accepts a downloaded backup (for example on a brand new server), checking it with the given key first. */
  importFile(buffer: Buffer, key: unknown): Promise<HistoryEntry> {
    return this.exclusive(async () => {
      const { manifest } = openArchive(buffer, normalizeBackupKey(key));
      const id = `${manifest.createdAt.replace(/[-:.]/g, "").slice(0, 15)}-${randomBytes(3).toString("hex")}`;
      const file = `req-monitor-${id}-imported.rmbk`;
      writePrivate(this.path(file), buffer);
      return this.record({
        id, createdAt: manifest.createdAt, kind: "imported", status: "ok", file, bytes: buffer.length,
        files: manifest.files.length, appVersion: manifest.appVersion, formatVersion: manifest.formatVersion, remote: "off",
      });
    });
  }

  /** Validation only: decrypts and checks a stored copy without touching any data. */
  inspect(id: string, key?: unknown): Manifest {
    const { data } = this.download(id);
    return openArchive(data, key === undefined || key === "" ? this.key() : normalizeBackupKey(key)).manifest;
  }

  // ----------------------------------------------------------------- restore

  restore(id: string, key?: unknown): Promise<{ restored: HistoryEntry; preventive: HistoryEntry | null }> {
    return this.exclusive(async () => {
      if (this.options.isBusy?.()) throw new Error("Hay una tarea en curso: esperá a que termine para restaurar");
      const restored = this.entry(id);
      const { data } = this.download(id);
      // Everything is validated before the first byte of live data changes.
      const { files } = openArchive(data, key === undefined || key === "" ? this.key() : normalizeBackupKey(key));
      let preventive: HistoryEntry | null = null;
      if (hasManagedData(this.options.layout)) {
        preventive = await this.create("preventive");
        if (preventive.status === "error") throw new Error(`No se pudo crear la copia preventiva: ${preventive.error}`);
      }
      try {
        applyArchive(this.options.layout, files);
      } catch (failure) {
        if (preventive?.file) {
          const previous = openArchive(fs.readFileSync(this.path(preventive.file)), this.key());
          applyArchive(this.options.layout, previous.files);
        }
        throw new Error(`La restauración falló y se recuperó el estado anterior: ${failure instanceof Error ? failure.message : String(failure)}`);
      }
      return { restored, preventive };
    });
  }

  // --------------------------------------------------------------- scheduler

  /** Runs a scheduled backup when one is due. Safe to call often. */
  async tick(): Promise<HistoryEntry | null> {
    const due = this.nextDue();
    if (!due || Date.parse(due) > this.now().getTime()) return null;
    return this.run("scheduled");
  }

  start(intervalMs = 5 * 60_000, firstDelayMs = 30_000): void {
    this.stop();
    const check = (): void => { this.tick().catch(() => undefined); };
    this.timer = setInterval(check, intervalMs);
    this.timer.unref();
    setTimeout(check, firstDelayMs).unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

export { BackupError };
