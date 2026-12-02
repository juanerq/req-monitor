import fs from "node:fs/promises";
import path from "node:path";
import { AppAccounts } from "./app-accounts.js";
import { loadAuthEnvironment } from "./auth-session.js";

const usage = "Usage: pnpm app-user add <username> (reads the password from standard input)";

async function main(): Promise<void> {
  const [command, username, ...extra] = process.argv.slice(2);
  if (command === "--help" && !username) {
    console.log(usage);
    return;
  }
  if (command !== "add" || !username || extra.length || process.stdin.isTTY) throw new Error(usage);
  loadAuthEnvironment();
  if (!process.env.MONITOR_USER_DATA_DIR) throw new Error("Set MONITOR_USER_DATA_DIR before provisioning accounts");
  const root = path.resolve(process.env.MONITOR_USER_DATA_DIR);
  await fs.mkdir(root, { mode: 0o700, recursive: true });
  const state = await fs.lstat(root);
  if (!state.isDirectory() || (state.mode & 0o077) !== 0 ||
      (process.getuid && state.uid !== process.getuid())) throw new Error("Unsafe user data directory");
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 1026) throw new Error("Password input is too long");
    chunks.push(bytes);
  }
  const password = Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
  console.log(`App account created: ${await new AppAccounts(path.join(root, "accounts")).create(username, password)}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
