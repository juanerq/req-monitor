import type { BackupConfig, RemoteDestination } from "./backup-service.js";

/**
 * Google Drive destination. It uses the `drive.file` scope, so the app can only see the folder
 * and files it created itself, and the OAuth device flow, which needs no redirect address and
 * therefore works on a server nobody opens a browser on. Only encrypted archives are uploaded.
 */

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const FOLDER_NAME = "Mi Asistencia 360 - Copias de seguridad";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const BACKUP_FILE = /^req-monitor-.+-(manual|scheduled)\.rmbk$/;

type DriveSettings = NonNullable<BackupConfig["drive"]>;

export type DriveStore = {
  read(): DriveSettings | undefined;
  write(next: DriveSettings | undefined): void;
};

const oauthBase = (): string => process.env.GOOGLE_OAUTH_URL ?? "https://oauth2.googleapis.com";
const driveBase = (): string => process.env.GOOGLE_DRIVE_URL ?? "https://www.googleapis.com";

async function google(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<unknown> {
  const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(init.timeoutMs ?? 20_000) });
  const text = await response.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* Non-JSON bodies are summarised by status below. */ }
  if (!response.ok) {
    const error = (body as { error?: string | { message?: string }; error_description?: string } | null);
    const detail = typeof error?.error === "object" ? error.error?.message : error?.error_description ?? error?.error;
    throw new GoogleError(response.status, detail ? String(detail).slice(0, 200) : `HTTP ${response.status}`,
      typeof error?.error === "string" ? error.error : undefined);
  }
  return body;
}

class GoogleError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message);
  }
}

const form = (values: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(values).toString(),
});

export class GoogleDrive implements RemoteDestination {
  readonly name = "Google Drive";
  private token: { value: string; expiresAt: number } | null = null;

  constructor(private readonly store: DriveStore) {}

  private settings(): Required<Pick<DriveSettings, "clientId" | "clientSecret" | "refreshToken">> & DriveSettings {
    const { clientId, clientSecret, refreshToken } = this.store.read() ?? {};
    if (!clientId || !clientSecret || !refreshToken) throw new Error("Google Drive no está conectado");
    return { ...this.store.read(), clientId, clientSecret, refreshToken };
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const { clientId, clientSecret, refreshToken } = this.settings();
    try {
      const body = await google(`${oauthBase()}/token`, form({
        client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token",
      })) as { access_token: string; expires_in: number };
      this.token = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
      return body.access_token;
    } catch (error) {
      if (error instanceof GoogleError && error.code === "invalid_grant") {
        throw new Error("Google revocó el acceso: volvé a conectar Google Drive");
      }
      throw error;
    }
  }

  private async api(pathname: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<unknown> {
    const headers = { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${await this.accessToken()}` };
    return google(`${driveBase()}${pathname}`, { ...init, headers });
  }

  private async folder(): Promise<string> {
    const saved = this.store.read()?.folderId;
    if (saved) return saved;
    const query = encodeURIComponent(`name='${FOLDER_NAME}' and mimeType='${FOLDER_MIME}' and trashed=false`);
    const found = await this.api(`/drive/v3/files?q=${query}&fields=files(id)&pageSize=1`) as { files: { id: string }[] };
    const id = found.files[0]?.id ?? ((await this.api("/drive/v3/files?fields=id", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME }),
    })) as { id: string }).id;
    this.store.write({ ...this.settings(), folderId: id });
    return id;
  }

  async upload(fileName: string, data: Buffer): Promise<void> {
    const send = async (folderId: string): Promise<void> => {
      const boundary = `rmbk${Date.now().toString(16)}`;
      const metadata = JSON.stringify({ name: fileName, parents: [folderId] });
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
        data,
        Buffer.from(`\r\n--${boundary}--`),
      ]);
      await this.api("/upload/drive/v3/files?uploadType=multipart&fields=id", {
        method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body, timeoutMs: 120_000,
      });
    };
    try {
      await send(await this.folder());
    } catch (error) {
      // The remembered folder may have been deleted from Drive: look it up or create it again, once.
      if (!(error instanceof GoogleError) || error.status !== 404) throw error;
      this.store.write({ ...this.settings(), folderId: undefined });
      await send(await this.folder());
    }
  }

  async prune(keep: number): Promise<void> {
    const folderId = await this.folder();
    const query = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
    const listed = await this.api(`/drive/v3/files?q=${query}&orderBy=createdTime%20desc&fields=files(id,name)&pageSize=200`) as
      { files: { id: string; name: string }[] };
    for (const file of listed.files.filter(({ name }) => BACKUP_FILE.test(name)).slice(keep)) {
      await this.api(`/drive/v3/files/${encodeURIComponent(file.id)}`, { method: "DELETE" });
    }
  }
}

// ------------------------------------------------------------------ connecting

export type DriveLinkState =
  | { status: "idle" }
  | { status: "waiting"; userCode: string; verificationUrl: string; expiresAt: string }
  | { status: "error"; message: string };

/** Runs the Google device authorization in the background and stores the refresh token when approved. */
export class DriveLink {
  private state: DriveLinkState = { status: "idle" };
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly store: DriveStore, private readonly minIntervalMs = 5_000) {}

  current(): DriveLinkState {
    return this.state;
  }

  connected(): boolean {
    return Boolean(this.store.read()?.refreshToken);
  }

  async start(): Promise<DriveLinkState> {
    const { clientId, clientSecret } = this.store.read() ?? {};
    if (!clientId || !clientSecret) throw new Error("Guardá primero el ID y el secreto del cliente de Google");
    this.cancel();
    const code = await google(`${oauthBase()}/device/code`, form({ client_id: clientId, scope: SCOPE })) as {
      device_code: string; user_code: string; verification_url: string; expires_in: number; interval?: number;
    };
    const expiresAt = Date.now() + code.expires_in * 1000;
    this.state = { status: "waiting", userCode: code.user_code, verificationUrl: code.verification_url, expiresAt: new Date(expiresAt).toISOString() };
    const poll = async (intervalMs: number): Promise<void> => {
      if (Date.now() > expiresAt) { this.state = { status: "error", message: "El código venció: pedí uno nuevo" }; return; }
      try {
        const token = await google(`${oauthBase()}/token`, form({
          client_id: clientId, client_secret: clientSecret, device_code: code.device_code,
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        })) as { refresh_token?: string };
        if (!token.refresh_token) throw new Error("Google no devolvió un token de renovación");
        this.store.write({ ...this.store.read(), clientId, clientSecret, refreshToken: token.refresh_token, folderId: undefined });
        this.state = { status: "idle" };
      } catch (error) {
        const code = error instanceof GoogleError ? error.code : undefined;
        if (code === "authorization_pending" || code === "slow_down") {
          const next = code === "slow_down" ? intervalMs + 5_000 : intervalMs;
          this.timer = setTimeout(() => { void poll(next); }, next);
          this.timer.unref();
          return;
        }
        this.state = { status: "error", message: code === "access_denied" ? "Rechazaste el acceso en Google" :
          error instanceof Error ? error.message : String(error) };
      }
    };
    const interval = Math.max((code.interval ?? 5) * 1000, this.minIntervalMs);
    this.timer = setTimeout(() => { void poll(interval); }, interval);
    this.timer.unref();
    return this.state;
  }

  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.state = { status: "idle" };
  }

  disconnect(): void {
    this.cancel();
    const { clientId, clientSecret } = this.store.read() ?? {};
    this.store.write(clientId || clientSecret ? { clientId, clientSecret } : undefined);
  }
}
