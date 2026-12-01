import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";

async function freePort(): Promise<number> {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as net.AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

type Server = { base: string; port: number; stop(): Promise<void> };

async function startServer(dir: string, extraEnv: Record<string, string> = {}): Promise<Server> {
  const port = await freePort();
  const child = spawn(process.execPath, ["--import", "tsx", "monitor-api.ts"], {
    stdio: "ignore",
    env: {
      ...process.env, HOME: dir, MONITOR_API_HOST: "0.0.0.0", MONITOR_API_PORT: String(port),
      MONITOR_TEAMS_TRUST_DOCKER_GATEWAY: "false", MONITOR_RUN_ON_START: "false", MONITOR_INTERVAL_MINUTES: "0",
      TEAMS_WEBHOOK_URL: "", REQ_MONITOR_TEAMS_DESTINATIONS: "[]",
      REQ_FILE: path.join(dir, "runtime", "reqs.txt"), ARTIFACTS_DIR: path.join(dir, "artifacts"),
      MONITOR_SETTINGS_FILE: path.join(dir, "runtime", "settings.json"), AUTH_FILE: path.join(dir, "auth", "miasistencia.json"),
      ...extraEnv,
    },
  });
  const done = once(child, "exit");
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fetch(`${base}/health`).then((response) => response.ok, () => false)) {
      return { base, port, stop: async () => { child.kill(); await done; } };
    }
    await delay(50);
  }
  child.kill();
  throw new Error("Local monitor did not start");
}

const call = (server: Server, method: string, endpoint: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(`${server.base}${endpoint}`, {
    method, headers: { Origin: server.base, "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

function seed(dir: string): void {
  for (const [file, content] of [
    ["runtime/reqs.txt", "REQ000001\nREQ000002\n"],
    ["runtime/settings.json", JSON.stringify({ intervalMinutes: 0, allowOutsideHoursRuns: true })],
    ["artifacts/monitor-results.json", JSON.stringify([{ req: "REQ000001", title: "Respuesta pendiente" }])],
    ["auth/miasistencia.json", JSON.stringify({ cookies: [{ name: "session", value: "cookie-secret" }] })],
    ["auth/username.json", JSON.stringify({ username: "first.user" })],
  ]) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, file), content, { mode: 0o600 });
  }
}

test("backups through the API: create, download, lose everything, upload to a new server and restore", async () => {
  const oldDir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-api-old-"));
  seed(oldDir);
  const original = await startServer(oldDir);
  let archive: Buffer;
  let key: string;
  try {
    const initial = await (await call(original, "GET", "/api/backups")).json();
    assert.equal(initial.lastSuccess, null);
    assert.equal(initial.key.configured, false);
    assert.deepEqual(initial.settings, { schedule: { enabled: false, everyHours: 24 }, retention: { keep: 7 } });

    const created = await call(original, "POST", "/api/backups/run");
    assert.equal(created.status, 200);
    const { entry, lastSuccess, history } = await created.json();
    assert.equal(entry.status, "ok");
    assert.equal(lastSuccess.id, entry.id);
    assert.equal(history.length, 1);
    assert.ok(Date.parse(lastSuccess.createdAt) > Date.now() - 60_000);

    key = (await (await call(original, "POST", "/api/backups/key/reveal")).json()).key;
    assert.match(key, /^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/);
    const download = await fetch(`${original.base}/api/backups/${entry.id}/download`);
    assert.equal(download.status, 200);
    assert.match(download.headers.get("content-disposition") ?? "", /^attachment; filename="req-monitor-.*\.rmbk"$/);
    archive = Buffer.from(await download.arrayBuffer());
    for (const secret of ["cookie-secret", "REQ000001", "first.user"]) assert.equal(archive.includes(secret), false);
    const status = JSON.stringify(await (await call(original, "GET", "/api/backups")).json());
    assert.equal(status.includes(key), false, "the status never exposes the recovery key");

    const bad = await call(original, "PUT", "/api/backups/settings", { schedule: { enabled: true, everyHours: 0 }, retention: { keep: 3 } });
    assert.equal(bad.status, 400);
    const saved = await (await call(original, "PUT", "/api/backups/settings", { schedule: { enabled: true, everyHours: 12 }, retention: { keep: 3 } })).json();
    assert.deepEqual(saved.settings, { schedule: { enabled: true, everyHours: 12 }, retention: { keep: 3 } });
    assert.ok(saved.nextDue);
  } finally {
    await original.stop();
  }
  fs.rmSync(oldDir, { recursive: true });

  const newDir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-api-new-"));
  const fresh = await startServer(newDir);
  try {
    const wrong = await call(fresh, "POST", "/api/backups/upload", undefined, { "X-Backup-Key": "AAAA-BBBB-CCCC-DDDD-EEEE" });
    assert.equal(wrong.status, 400);
    const upload = (header: string) => fetch(`${fresh.base}/api/backups/upload`, {
      method: "POST", headers: { Origin: fresh.base, "X-Backup-Key": header }, body: new Uint8Array(archive),
    });
    assert.equal((await upload("AAAA-BBBB-CCCC-DDDD-EEEE")).status, 400);
    assert.equal((await (await call(fresh, "GET", "/api/backups")).json()).history.length, 0);
    const uploaded = await upload(key);
    assert.equal(uploaded.status, 200);
    const { entry } = await uploaded.json();
    assert.equal(entry.kind, "imported");

    const inspect = await call(fresh, "POST", `/api/backups/${entry.id}/inspect`, { key });
    assert.equal((await inspect.json()).files, 5);
    assert.equal((await call(fresh, "POST", `/api/backups/${entry.id}/restore`, { key })).status, 400, "restoring needs explicit confirmation");
    const restored = await call(fresh, "POST", `/api/backups/${entry.id}/restore`, { key, confirm: true });
    assert.equal(restored.status, 200);
    assert.equal(fs.readFileSync(path.join(newDir, "runtime", "reqs.txt"), "utf8"), "REQ000001\nREQ000002\n");
    assert.equal(JSON.parse(fs.readFileSync(path.join(newDir, "auth", "miasistencia.json"), "utf8")).cookies[0].value, "cookie-secret");
    assert.equal(fs.statSync(path.join(newDir, "auth", "miasistencia.json")).mode & 0o777, 0o600);
    const dashboard = await (await fetch(`${fresh.base}/api/reqs`)).json();
    assert.deepEqual(dashboard.reqs ?? dashboard, ["REQ000001", "REQ000002"]);
  } finally {
    await fresh.stop();
  }
});

test("backup endpoints refuse anything that does not come from the local dashboard", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-api-guard-"));
  seed(dir);
  const server = await startServer(dir);
  try {
    const lan = Object.values(os.networkInterfaces()).flat().find((entry) => entry?.family === "IPv4" && !entry.internal)?.address;
    assert.ok(lan, "fixture requires a non-loopback address on this machine");
    const forged = (method: string, endpoint: string, host: string, origin?: string) => new Promise<number | undefined>((resolve, reject) => {
      const request = http.request({ hostname: lan, port: server.port, method, path: endpoint,
        headers: { Host: host, "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) } }, (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on("error", reject);
      request.end(method === "GET" ? undefined : "{}");
    });
    for (const [method, endpoint] of [["GET", "/api/backups"], ["POST", "/api/backups/run"], ["POST", "/api/backups/key/reveal"]]) {
      assert.equal(await forged(method, endpoint, `localhost:${server.port}`, `http://localhost:${server.port}`), 403, `${method} ${endpoint} from the network`);
    }
    assert.equal((await fetch(`${server.base}/api/backups/run`, { method: "POST", headers: { Origin: "https://evil.example" } })).status, 403);
    assert.equal((await fetch(`${server.base}/api/backups/run`, { method: "POST" })).status, 403, "a missing origin cannot trigger changes");
    assert.equal((await fetch(`${server.base}/api/backups`)).status, 200);
    assert.equal(fs.existsSync(path.join(dir, "runtime", "backups", "history.json")), false, "refused requests change nothing");
  } finally {
    await server.stop();
  }
});
