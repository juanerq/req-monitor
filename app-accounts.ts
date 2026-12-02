import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

const USERNAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SESSION_MS = 8 * 60 * 60_000;
const MAX_SESSIONS = 10_000;
const DUMMY_SALT = randomBytes(16);
const DUMMY_HASH = randomBytes(32);

function normalizeUsername(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 64 || !/^[\x00-\x7f]+$/.test(value)) return null;
  const normalized = value.toLowerCase();
  return USERNAME.test(normalized) ? normalized : null;
}

function validPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && Buffer.byteLength(value) <= 1024;
}

function passwordHash(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, result) => error ? reject(error) : resolve(result));
  });
}

export class AppAccounts {
  constructor(readonly directory: string) {}

  private async ensurePrivateDirectory(create: boolean): Promise<void> {
    if (create) await fs.mkdir(this.directory, { mode: 0o700, recursive: true });
    const state = await fs.lstat(this.directory);
    if (!state.isDirectory() || (state.mode & 0o077) !== 0 ||
        (process.getuid && state.uid !== process.getuid())) {
      throw new Error("Unsafe app accounts directory");
    }
  }

  async create(value: unknown, password: unknown): Promise<string> {
    const username = normalizeUsername(value);
    if (!username) throw new Error("Invalid username");
    if (!validPassword(password)) throw new Error("Invalid password: use at least 12 characters and at most 1024 bytes");
    await this.ensurePrivateDirectory(true);
    const salt = randomBytes(16);
    const hash = await passwordHash(password, salt);
    const temporary = path.join(this.directory, `.${randomBytes(16).toString("hex")}.tmp`);
    const record = { salt: salt.toString("hex"), hash: hash.toString("hex") };
    await fs.writeFile(temporary, `${JSON.stringify(record)}\n`, { flag: "wx", mode: 0o600 });
    try {
      await fs.link(temporary, path.join(this.directory, `${username}.json`));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("App account already exists");
      throw error;
    } finally {
      await fs.unlink(temporary);
    }
    return username;
  }

  private async credentials(username: string): Promise<{ salt: Buffer; hash: Buffer } | null> {
    try {
      await this.ensurePrivateDirectory(false);
      const file = await fs.open(path.join(this.directory, `${username}.json`),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const state = await file.stat();
        if (!state.isFile() || state.size > 256 || (state.mode & 0o077) !== 0 ||
            (process.getuid && state.uid !== process.getuid())) throw new Error("Unsafe app account file");
        const record = JSON.parse(await file.readFile("utf8")) as { salt?: unknown; hash?: unknown } | null;
        if (typeof record?.salt !== "string" || !/^[a-f0-9]{32}$/.test(record.salt) ||
            typeof record.hash !== "string" || !/^[a-f0-9]{64}$/.test(record.hash)) {
          throw new Error("Invalid app account file");
        }
        return { salt: Buffer.from(record.salt, "hex"), hash: Buffer.from(record.hash, "hex") };
      } finally {
        await file.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async verify(value: unknown, password: unknown): Promise<string | null> {
    return (await this.authenticate(value, password))?.username ?? null;
  }

  async authenticate(value: unknown, password: unknown): Promise<{ username: string; accountVersion: string } | null> {
    const username = normalizeUsername(value);
    if (!username || !validPassword(password)) return null;
    const record = await this.credentials(username);
    const hash = await passwordHash(password, record?.salt ?? DUMMY_SALT);
    return timingSafeEqual(hash, record?.hash ?? DUMMY_HASH) && record
      ? { username, accountVersion: record.salt.toString("hex") } : null;
  }

  async accountVersion(value: unknown): Promise<string | null> {
    const username = normalizeUsername(value);
    if (!username) return null;
    return (await this.credentials(username))?.salt.toString("hex") ?? null;
  }
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class AppSessions {
  private readonly sessions = new Map<string, { username: string; expiresAt: number; accountVersion?: string }>();

  issue(username: string, now = Date.now(), accountVersion?: string): string {
    if (this.sessions.size >= MAX_SESSIONS) {
      for (const [key, session] of this.sessions) {
        if (session.expiresAt <= now) this.sessions.delete(key);
      }
      if (this.sessions.size >= MAX_SESSIONS) throw new Error("App session limit reached");
    }
    const token = randomBytes(32).toString("base64url");
    this.sessions.set(tokenHash(token), { username, expiresAt: now + SESSION_MS, accountVersion });
    return token;
  }

  user(token: string | undefined, now = Date.now()): string | null {
    return this.session(token, now)?.username ?? null;
  }

  session(token: string | undefined, now = Date.now()): { username: string; accountVersion?: string } | null {
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const key = tokenHash(token);
    const session = this.sessions.get(key);
    if (!session) return null;
    if (session.expiresAt > now) return session;
    this.sessions.delete(key);
    return null;
  }

  revoke(token: string | undefined): void {
    if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) this.sessions.delete(tokenHash(token));
  }
}
