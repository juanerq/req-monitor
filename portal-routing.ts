import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PortalAccount } from "./portal-accounts.js";

export class PortalLookupError extends Error {
  constructor(readonly reason: "expired" | "not-found", message: string) {
    super(message);
  }
}

function validAccountId(value: string): boolean {
  return /^(?:legacy|[a-f0-9]{64})$/.test(value);
}

export class PortalRouting {
  private readonly directory: string;

  constructor(legacyFile: string) {
    this.directory = `${path.resolve(legacyFile)}.routing`;
  }

  private assertSafeDirectory(start = this.directory): void {
    let directory = start;
    while (true) {
      const stat = fs.lstatSync(directory);
      if (!stat.isDirectory() || (directory === this.directory &&
        ((stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid())))) {
        throw new Error("Directorio de preferencias del portal no seguro");
      }
      const parent = path.dirname(directory);
      if (parent === directory) return;
      directory = parent;
    }
  }

  private file(req: string): string {
    if (!/^REQ\d+$/.test(req)) throw new Error("REQ inválida");
    return path.join(this.directory, `${createHash("sha256").update(req).digest("hex")}.txt`);
  }

  preferred(req: string): string | null {
    const file = this.file(req);
    try {
      this.assertSafeDirectory();
      const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size > 65 || (stat.mode & 0o077) !== 0 ||
          (process.getuid && stat.uid !== process.getuid())) throw new Error("Preferencia del portal no segura");
        const id = fs.readFileSync(fd, "utf8").trim();
        return validAccountId(id) ? id : null;
      } finally {
        fs.closeSync(fd);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  private remember(req: string, id: string): void {
    if (!validAccountId(id)) throw new Error("Cuenta del portal inválida");
    const file = this.file(req);
    this.assertSafeDirectory(path.dirname(this.directory));
    fs.mkdirSync(this.directory, { mode: 0o700, recursive: true });
    this.assertSafeDirectory();
    const temporary = path.join(this.directory, `.${randomUUID()}.tmp`);
    fs.writeFileSync(temporary, `${id}\n`, { mode: 0o600, flag: "wx" });
    try {
      fs.renameSync(temporary, file);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }

  async search<T>(req: string, accounts: PortalAccount[], inspect: (account: PortalAccount) => Promise<T>): Promise<T> {
    const preferred = this.preferred(req);
    const account = accounts.find(({ id }) => id === preferred);
    const order = account ? [account, ...accounts.filter((candidate) => candidate !== account)] : accounts;
    let failure: PortalLookupError | undefined;
    for (const candidate of order) {
      let result: T;
      try {
        result = await inspect(candidate);
      } catch (error) {
        if (!(error instanceof PortalLookupError)) throw error;
        if (!failure || error.reason === "expired") failure = error;
        continue;
      }
      if (preferred !== candidate.id && (candidate.id !== "legacy" || accounts.length > 1 || preferred)) {
        this.remember(req, candidate.id);
      }
      return result;
    }
    throw failure ?? new PortalLookupError("expired", "No hay sesiones guardadas del portal");
  }
}
