import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

/**
 * Backup archive: every data file of the app, compressed and encrypted as one blob.
 * Nothing here talks to the network or to the database; it only maps the app's files
 * to and from a self-describing, authenticated archive.
 */

export const FORMAT_NAME = "req-monitor-backup";
export const FORMAT_VERSION = 1;
const MAGIC = Buffer.from("RMBK");
const HEADER_BYTES = MAGIC.length + 1 + 16 + 12;
const TAG_BYTES = 16;
const SKIPPED_ARTIFACTS = new Set(["monitor.log", "monitor-progress.jsonl"]);
const REQ_LINE = /^REQ\d+$/i;

export type BackupLayout = {
  reqsFile: string;
  settingsFile: string;
  artifactsDir: string;
  /** Directory holding the portal sessions, the per-account sessions and the routing preferences. */
  authDir: string;
};

export type ArchiveFile = { name: string; mode: number; data: Buffer };

export type Manifest = {
  format: typeof FORMAT_NAME;
  formatVersion: number;
  createdAt: string;
  appVersion: string;
  files: { name: string; size: number; sha256: string; mode: number }[];
};

type BackupErrorCode = "bad-key" | "corrupt" | "unsupported-version" | "invalid-content";

export class BackupError extends Error {
  constructor(readonly code: BackupErrorCode, message: string) {
    super(message);
  }
}

// ---------------------------------------------------------------- recovery key

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** 160 random bits, shown as eight groups of four characters so it is easy to copy by hand. */
export function generateBackupKey(): string {
  const bytes = randomBytes(20);
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return output.match(/.{4}/g)!.join("-");
}

export function normalizeBackupKey(value: unknown): string {
  if (typeof value !== "string") throw new BackupError("bad-key", "Falta la clave de recuperación");
  const key = value.replace(/[\s-]/g, "").toUpperCase();
  if (key.length < 16 || key.length > 128) throw new BackupError("bad-key", "Clave de recuperación inválida");
  return key;
}

// ----------------------------------------------------------------- file mapping

function validName(name: string): boolean {
  if (!/^(reqs\.txt|settings\.json|artifacts\/.+|auth\/.+)$/.test(name)) return false;
  return name.split("/").every((part) => part !== "" && part !== "." && part !== ".." && !part.includes("\\") && !part.includes("\0"));
}

function walk(root: string, accept: (relative: string) => boolean): { relative: string; absolute: string; mode: number }[] {
  const found: { relative: string; absolute: string; mode: number }[] = [];
  const visit = (directory: string, prefix: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const absolute = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) visit(absolute, relative);
      else if (entry.isFile() && !entry.name.endsWith(".tmp") && accept(relative)) {
        found.push({ relative, absolute, mode: fs.statSync(absolute).mode & 0o777 });
      }
    }
  };
  visit(root, "");
  return found;
}

function managedFiles(layout: BackupLayout): { name: string; absolute: string; mode: number }[] {
  const files: { name: string; absolute: string; mode: number }[] = [];
  for (const [name, absolute] of [["reqs.txt", layout.reqsFile], ["settings.json", layout.settingsFile]] as const) {
    if (fs.existsSync(absolute) && fs.statSync(absolute).isFile()) {
      files.push({ name, absolute, mode: fs.statSync(absolute).mode & 0o777 });
    }
  }
  for (const file of walk(layout.artifactsDir, (relative) => !SKIPPED_ARTIFACTS.has(relative))) {
    files.push({ name: `artifacts/${file.relative}`, absolute: file.absolute, mode: file.mode });
  }
  for (const file of walk(layout.authDir, () => true)) {
    files.push({ name: `auth/${file.relative}`, absolute: file.absolute, mode: file.mode });
  }
  return files;
}

export function hasManagedData(layout: BackupLayout): boolean {
  return managedFiles(layout).length > 0;
}

function targetPath(layout: BackupLayout, name: string): string {
  if (!validName(name)) throw new BackupError("invalid-content", `Nombre de archivo inválido en la copia: ${name}`);
  if (name === "reqs.txt") return layout.reqsFile;
  if (name === "settings.json") return layout.settingsFile;
  const [root, relative] = name.startsWith("artifacts/")
    ? [layout.artifactsDir, name.slice("artifacts/".length)]
    : [layout.authDir, name.slice("auth/".length)];
  const target = path.resolve(root, relative);
  if (!target.startsWith(`${path.resolve(root)}${path.sep}`)) {
    throw new BackupError("invalid-content", `Ruta fuera del almacenamiento en la copia: ${name}`);
  }
  return target;
}

// ------------------------------------------------------------------- encryption

function derive(key: string, salt: Buffer): Buffer {
  return scryptSync(normalizeBackupKey(key), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
}

const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

export function createArchive(
  layout: BackupLayout,
  key: string,
  options: { appVersion: string; now?: Date },
): { buffer: Buffer; manifest: Manifest } {
  const files: ArchiveFile[] = managedFiles(layout).map(({ name, absolute, mode }) => ({ name, mode, data: fs.readFileSync(absolute) }));
  const manifest: Manifest = {
    format: FORMAT_NAME,
    formatVersion: FORMAT_VERSION,
    createdAt: (options.now ?? new Date()).toISOString(),
    appVersion: options.appVersion,
    files: files.map(({ name, mode, data }) => ({ name, mode, size: data.length, sha256: sha256(data) })),
  };
  const document = { manifest, files: files.map(({ name, data }) => ({ name, data: data.toString("base64") })) };
  const plain = gzipSync(Buffer.from(JSON.stringify(document), "utf8"));
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const header = Buffer.concat([MAGIC, Buffer.from([FORMAT_VERSION]), salt, iv]);
  const cipher = createCipheriv("aes-256-gcm", derive(key, salt), iv);
  cipher.setAAD(header);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { buffer: Buffer.concat([header, cipher.getAuthTag(), body]), manifest };
}

export type Migration = (document: { manifest: Manifest; files: { name: string; data: string }[] }) => typeof document;
/** Maps a format version to the function that upgrades its document to the next one. */
export const MIGRATIONS: Record<number, Migration> = {};

export function openArchive(
  buffer: Buffer,
  key: string,
  migrations: Record<number, Migration> = MIGRATIONS,
  currentVersion = FORMAT_VERSION,
): { manifest: Manifest; files: ArchiveFile[] } {
  if (buffer.length < HEADER_BYTES + TAG_BYTES || !buffer.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new BackupError("corrupt", "El archivo no es una copia de seguridad de este sistema");
  }
  const version = buffer[MAGIC.length];
  if (version > currentVersion) {
    throw new BackupError("unsupported-version",
      `La copia usa un formato más nuevo (v${version}) que esta versión (v${currentVersion}). Actualizá la aplicación para restaurarla`);
  }
  const header = buffer.subarray(0, HEADER_BYTES);
  const salt = buffer.subarray(MAGIC.length + 1, MAGIC.length + 17);
  const iv = buffer.subarray(MAGIC.length + 17, HEADER_BYTES);
  const tag = buffer.subarray(HEADER_BYTES, HEADER_BYTES + TAG_BYTES);
  let plain: Buffer;
  try {
    const decipher = createDecipheriv("aes-256-gcm", derive(key, salt), iv);
    decipher.setAAD(header);
    decipher.setAuthTag(tag);
    plain = Buffer.concat([decipher.update(buffer.subarray(HEADER_BYTES + TAG_BYTES)), decipher.final()]);
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError("bad-key", "Clave incorrecta o copia dañada");
  }
  let document: { manifest: Manifest; files: { name: string; data: string }[] };
  try {
    document = JSON.parse(gunzipSync(plain).toString("utf8"));
  } catch {
    throw new BackupError("corrupt", "El contenido de la copia está dañado");
  }
  for (let current = version; current < currentVersion; current++) {
    const migrate = migrations[current];
    if (!migrate) throw new BackupError("unsupported-version", `No hay migración desde el formato v${current}`);
    document = migrate(document);
  }
  const files = verifyContent(document);
  return { manifest: document.manifest, files };
}

// ------------------------------------------------------------------ validation

function verifyContent(document: { manifest: Manifest; files: { name: string; data: string }[] }): ArchiveFile[] {
  const { manifest } = document;
  if (!manifest || manifest.format !== FORMAT_NAME || !Array.isArray(manifest.files) || !Array.isArray(document.files)) {
    throw new BackupError("corrupt", "Estructura de la copia inválida");
  }
  if (manifest.files.length === 0) throw new BackupError("invalid-content", "La copia no contiene archivos");
  const seen = new Set<string>();
  const files: ArchiveFile[] = [];
  for (const entry of manifest.files) {
    const stored = document.files.find((file) => file.name === entry.name);
    if (!validName(entry.name) || seen.has(entry.name) || !stored || typeof stored.data !== "string") {
      throw new BackupError("invalid-content", `Archivo inválido en la copia: ${String(entry.name)}`);
    }
    seen.add(entry.name);
    const data = Buffer.from(stored.data, "base64");
    if (data.length !== entry.size || sha256(data) !== entry.sha256) {
      throw new BackupError("corrupt", `Falló la verificación de integridad de ${entry.name}`);
    }
    if (typeof entry.mode !== "number" || entry.mode < 0 || entry.mode > 0o777) {
      throw new BackupError("invalid-content", `Permisos inválidos para ${entry.name}`);
    }
    files.push({ name: entry.name, mode: entry.mode, data });
  }
  if (document.files.length !== files.length) throw new BackupError("corrupt", "La copia contiene archivos no declarados");
  for (const file of files) validateFileContent(file);
  return files;
}

function validateFileContent({ name, data }: ArchiveFile): void {
  const text = data.toString("utf8");
  if (name === "reqs.txt") {
    const bad = text.split(/\r?\n/).map((line) => line.trim()).find((line) => line && !REQ_LINE.test(line));
    if (bad) throw new BackupError("invalid-content", `reqs.txt contiene una REQ inválida: ${bad.slice(0, 40)}`);
    return;
  }
  if (!name.endsWith(".json")) return;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new BackupError("invalid-content", `${name} no es JSON válido`);
  }
  if (name === "settings.json" && (!value || typeof value !== "object" || Array.isArray(value))) {
    throw new BackupError("invalid-content", "settings.json inválido");
  }
}

// --------------------------------------------------------------------- restore

/**
 * Replaces the app's data with the archive contents. Files are written atomically one by one;
 * managed files that the archive does not contain are removed so the result matches the backup.
 * Directories are overwritten in place because they may be bind mounts that cannot be renamed.
 */
export function applyArchive(layout: BackupLayout, files: ArchiveFile[]): void {
  const planned = files.map((file) => ({ file, target: targetPath(layout, file.name) }));
  const keep = new Set(planned.map(({ target }) => target));
  for (const { file, target } of planned) {
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: file.name.startsWith("auth/") ? 0o700 : 0o755 });
    const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      fs.writeFileSync(temporary, file.data, { mode: file.mode, flag: "wx" });
      fs.chmodSync(temporary, file.mode);
      fs.renameSync(temporary, target);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }
  for (const { absolute } of managedFiles(layout)) {
    if (!keep.has(absolute)) fs.rmSync(absolute, { force: true });
  }
}
