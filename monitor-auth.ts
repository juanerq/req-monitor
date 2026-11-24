// Only classify known portal access failures; other monitor errors need their own handling.
const accessFailure = /(?:^|[\r\n])(?:Error: No existe [^\r\n]+\. Ejecuta: pnpm run auth|REQ\d+: La sesión expiró\.)/i;

export function monitorAuthErrorDetector(onAccessFailure: () => void): (chunk: Buffer | string) => void {
  let tail = "";
  let detected = false;
  return (chunk) => {
    if (detected) return;
    const text = `${tail}${chunk.toString()}`;
    if (accessFailure.test(text)) {
      detected = true;
      onAccessFailure();
    }
    tail = text.slice(-256);
  };
}
import fs from "node:fs";
import { randomUUID } from "node:crypto";

export function savedSessionVersion(file: string): string {
  try {
    const stat = fs.statSync(file, { bigint: true });
    return `${stat.dev}:${stat.ino}:${stat.mtimeNs}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return "missing";
  }
}

/** The marker tracks delivery for a session version, without storing session contents. */
export function createAccessWarning(marker: string, send: () => Promise<void>) {
  let queued = Promise.resolve();
  return (version: string): Promise<void> => {
    const attempt = queued.then(async () => {
      try {
        if (fs.readFileSync(marker, "utf8") === version) return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      await send();
      const temporary = `${marker}.${randomUUID()}.tmp`;
      try {
        fs.writeFileSync(temporary, version, { mode: 0o600, flag: "wx" });
        fs.renameSync(temporary, marker);
      } finally {
        fs.rmSync(temporary, { force: true });
      }
    });
    queued = attempt.catch(() => {});
    return attempt;
  };
}
