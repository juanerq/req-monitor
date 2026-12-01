import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { authFilePath, localAuthStatus, saveAuthSession, validateUsername } from "./auth-session.js";

export type PortalAccount = {
  id: string;
  username: string | null;
  file: string;
};

const ACCOUNT_ID = /^[a-f0-9]{64}$/;

function accountId(username: string): string {
  return createHash("sha256").update(username).digest("hex");
}

function accountDirectory(legacy: string): string {
  return `${legacy}.accounts`;
}

function assertPrivateDirectory(directory: string): void {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid())) {
    throw new Error("Directorio de cuentas del portal no seguro");
  }
}

export function listPortalAccounts(legacy = authFilePath()): PortalAccount[] {
  const accounts: PortalAccount[] = [];
  const legacyStatus = localAuthStatus(legacy);
  if (legacyStatus.localSessionAvailable) accounts.push({ id: "legacy", username: legacyStatus.username, file: legacy });
  const directory = accountDirectory(legacy);
  let entries: fs.Dirent[];
  try {
    assertPrivateDirectory(directory);
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return accounts;
    throw error;
  }
  for (const entry of entries.filter((entry) => entry.isDirectory() && ACCOUNT_ID.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(directory, entry.name, "state.json");
    const status = localAuthStatus(file);
    if (!status.localSessionAvailable || !status.username || accountId(status.username) !== entry.name) continue;
    if (accounts.some(({ username }) => username === status.username)) continue;
    accounts.push({ id: entry.name, username: status.username, file });
  }
  return accounts;
}

export async function savePortalAccount(
  context: Parameters<typeof saveAuthSession>[0],
  value: string,
  legacy = authFilePath(),
): Promise<void> {
  const username = validateUsername(value);
  const previous = localAuthStatus(legacy);
  if (previous.username === username) {
    await saveAuthSession(context, username, legacy);
    return;
  }
  const directory = accountDirectory(legacy);
  // The existing saver enforces safe ancestors and private state/metadata files.
  const file = path.join(directory, accountId(username), "state.json");
  try {
    assertPrivateDirectory(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await saveAuthSession(context, username, file);
}
