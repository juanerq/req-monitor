import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { AppAccounts } from "../app-accounts.js";

async function start(t: import("node:test").TestContext, scheduled = false, portal?: string) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "multiuser-api-"));
  await fs.mkdir(path.join(root, "users"), { mode: 0o700 });
  const accounts = new AppAccounts(path.join(root, "users", "accounts"));
  await Promise.all(["alice", "bob", "carol"].map((name) => accounts.create(name, `${name} example password`)));
  const reservation = net.createServer().listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const address = reservation.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  const base = `http://127.0.0.1:${address.port}`;
  const origin = `https://monitor.example.test`;
  const legacy = path.join(root, "legacy-reqs.txt");
  await fs.writeFile(legacy, "REQ999\n");
  const authFile = path.join(root, "auth.json");
  await fs.writeFile(authFile, JSON.stringify({
    cookies: portal ? [{ name: "session", value: "synthetic", domain: new URL(portal).hostname, path: "/",
      expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }] : [],
    origins: [],
  }), { mode: 0o600 });
  await fs.chmod(root, 0o700);
  const preload = path.join(root, "capture-monitor.cjs");
  if (scheduled) {
    for (const [name, req] of [["alice", "REQ123"], ["bob", "REQ456"]]) {
      const directory = path.join(root, "users", "data", name);
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      await fs.writeFile(path.join(directory, "reqs.txt"), `${req}\n`);
      await fs.writeFile(path.join(directory, "settings.json"), JSON.stringify({
        teamsWebhookUrls: [`https://demo.webhook.office.com/${name}`],
      }));
    }
    await fs.writeFile(preload, `
const fs = require("node:fs");
const cp = require("node:child_process");
const originalSpawn = cp.spawn;
const NativeDate = Date;
const time = NativeDate.parse("2026-11-24T15:00:00Z");
global.Date = class extends NativeDate {
  constructor(...args) { super(...(args.length ? args : [time])); }
  static now() { return time; }
};
cp.spawn = (command, args, options) => {
  if (!args.includes("monitor-req.ts")) return originalSpawn(command, args, options);
  const value = (flag) => args[args.indexOf(flag) + 1];
  fs.appendFileSync(process.env.CAPTURE, JSON.stringify({
    file: value("--file"), output: value("--output"), state: value("--state"),
    input: fs.readFileSync(value("--file"), "utf8"),
    portal: options.env.AUTH_FILE, progress: options.env.MONITOR_PROGRESS_FILE,
    destinations: JSON.parse(options.env.REQ_MONITOR_TEAMS_DESTINATIONS),
  }) + "\\n");
  return originalSpawn(process.execPath, ["-e", ""], options);
};
require("node:module").syncBuiltinESMExports();
`);
  }
  const child = spawn(process.execPath, [...(scheduled ? ["--require", preload] : []), "--import", "tsx", "monitor-api.ts"], {
    stdio: ["ignore", "ignore", "pipe"], env: {
      ...process.env, HOME: root, MONITOR_USER_DATA_DIR: path.join(root, "users"), MONITOR_PUBLIC_ORIGIN: origin,
      MONITOR_API_HOST: "127.0.0.1", MONITOR_API_PORT: String(address.port),
      MONITOR_RUN_ON_START: String(scheduled), MONITOR_INTERVAL_MINUTES: "0", REQ_FILE: legacy,
      MONITOR_TIME_ZONE: "America/Bogota", CAPTURE: path.join(root, "monitor-capture.jsonl"),
      AUTH_FILE: authFile, ARTIFACTS_DIR: path.join(root, "artifacts"), TEAMS_WEBHOOK_URL: "",
      MONITOR_SETTINGS_FILE: path.join(root, "legacy-settings.json"),
      ...(portal ? { APP_URL: portal, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ??
        path.join(os.homedir(), ".cache", "ms-playwright") } : {}),
    },
  });
  let diagnostics = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { diagnostics += chunk; });
  const stopped = once(child, "exit");
  t.after(async () => {
    child.kill();
    await stopped;
    await fs.rm(root, { recursive: true, force: true });
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/health`).then((r) => r.ok, () => false)) break;
    if (i === 99) assert.fail("Monitor did not start");
    await delay(50);
  }
  const request = (route: string, method = "GET", cookie = "", body?: unknown, requestOrigin = origin) =>
    fetch(`${base}${route}`, { method, headers: { Origin: requestOrigin, Cookie: cookie, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  async function login(username: string) {
    const response = await request("/api/session", "POST", "", { username, password: `${username} example password` });
    assert.equal(response.status, 200);
    const cookie = response.headers.get("set-cookie");
    assert.match(cookie ?? "", /; Path=\/; HttpOnly; Secure; SameSite=Strict/);
    return cookie!.split(";")[0];
  }
  return { request, login, root, base, origin, diagnostics: () => diagnostics };
}

test("app sessions protect all data routes and logout leaves the shared portal session intact", async (t) => {
  const { request, login, root } = await start(t);
  const data = path.join(root, "users", "data");
  const before = await fs.readdir(data).catch(() => []);
  const protectedRoutes: Array<[string, string, unknown?]> = [
    ["/api/dashboard", "GET"],
    ["/api/reqs", "POST", { req: "REQ123" }],
    ["/api/reqs/REQ123/share", "PUT", { recipients: ["bob"] }],
    ["/api/reqs/REQ123/lock", "PUT", { locked: true }],
    ["/api/reqs/REQ123", "DELETE"],
    ["/api/reqs/query", "POST", { req: "REQ123" }],
    ["/api/attachments/download", "POST", { url: "https://example.test/file" }],
    ["/api/auth/renew", "POST", {}],
    ["/api/monitor/run", "POST", {}],
  ];
  for (const [route, method, body] of protectedRoutes) {
    assert.equal((await request(route, method, "", body)).status, 401, `${method} ${route}`);
  }
  assert.deepEqual(await fs.readdir(data).catch(() => []), before);
  assert.equal((await request("/api/session", "POST", "", { username: "alice", password: "incorrect password" })).status, 401);
  await delay(275);
  const alice = await login("alice");
  const bob = await login("bob");
  assert.equal((await request("/api/backups", "GET", alice)).status, 404);
  assert.equal((await request("/api/backups/restore", "POST", bob, {})).status, 404);
  assert.equal((await request("/api/reqs", "POST", alice, { req: "REQ888" }, "https://other.example")).status, 403);
  assert.equal((await request("/api/auth/status", "GET", alice)).status, 200);
  assert.equal((await (await request("/api/auth/status", "GET", alice)).json()).localSessionAvailable, true);
  assert.equal((await request("/api/session", "DELETE", alice)).status, 200);
  assert.equal((await request("/api/dashboard", "GET", alice)).status, 401);
  assert.equal((await (await request("/api/auth/status", "GET", bob)).json()).localSessionAvailable, true);
});

test("scheduled runs isolate each account's inputs and destinations but reuse one portal session", async (t) => {
  const { root } = await start(t, true);
  const capture = path.join(root, "monitor-capture.jsonl");
  const expected = [["alice", "REQ123"], ["bob", "REQ456"]].map(([name, req]) => {
    const directory = path.join(root, "users", "data", name);
    return {
      file: path.join(directory, "reqs.txt"), output: path.join(directory, "monitor-results.json"),
      state: path.join(directory, "req-status.json"), input: `${req}\n`, portal: path.join(root, "auth.json"),
      progress: path.join(directory, "monitor-progress.jsonl"), destinations: [`https://demo.webhook.office.com/${name}`],
    };
  });
  let runs: typeof expected = [];
  for (let i = 0; i < 100 && runs.length !== expected.length; i++) {
    const observed = await fs.readFile(capture, "utf8").catch(() => "");
    runs = observed.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    if (runs.length !== expected.length) await delay(50);
  }
  assert.deepEqual(runs.sort((a, b) => a.file.localeCompare(b.file)), expected);
});

test("accounts keep separate REQ lists and Teams destinations", async (t) => {
  const { request, login, root } = await start(t);
  const alice = await login("alice");
  const bob = await login("bob");
  const webhook = "https://demo.webhook.office.com/alice?sig=alice-secret";
  assert.equal((await request("/api/reqs", "POST", alice, { req: "REQ123" })).status, 201);
  assert.equal((await request("/api/settings/teams-webhook", "PUT", alice, { url: webhook })).status, 200);
  assert.equal(await fs.readFile(path.join(root, "legacy-reqs.txt"), "utf8"), "REQ999\n");
  assert.deepEqual(await (await request("/api/settings/teams-webhook/reveal", "POST", alice)).json(), { urls: [webhook] });
  const aliceDashboard = await (await request("/api/dashboard", "GET", alice)).json();
  assert.deepEqual(aliceDashboard.reqs, ["REQ123"]);
  assert.equal(aliceDashboard.settings.teamsWebhook.count, 1);
  const bobDashboard = await (await request("/api/dashboard", "GET", bob)).json();
  assert.deepEqual(bobDashboard.reqs, []);
  assert.equal(bobDashboard.settings.teamsWebhook.count, 0);
  assert.deepEqual(await (await request("/api/settings/teams-webhook/reveal", "POST", bob)).json(), { urls: [] });
  assert.equal((await request("/api/reqs/query", "POST", bob, { req: "REQ999" })).status, 404);
  assert.equal((await request("/api/reqs/query", "POST", bob, { req: "REQ123" })).status, 404);
  assert.equal((await request("/api/attachments/download", "POST", bob, { url: "https://somewhere.example/attachment" })).status, 404);
  assert.equal((await request("/api/settings/teams-webhook", "DELETE", bob, { slot: 0 })).status, 400);
  assert.deepEqual(await (await request("/api/settings/teams-webhook/reveal", "POST", alice)).json(), { urls: [webhook] });
  assert.equal((await request("/api/settings/teams-webhook", "DELETE", alice, { slot: 0 })).status, 200);
  assert.deepEqual(await (await request("/api/settings/teams-webhook/reveal", "POST", alice)).json(), { urls: [] });
});

test("the owner can set, replace and clear a monitored REQ project without changing monitor results", async (t) => {
  const { request, login, root } = await start(t);
  const alice = await login("alice");
  const bob = await login("bob");
  const req = "REQ123";
  const route = `/api/reqs/${req}/project`;
  const dashboard = async (cookie: string) => (await request("/api/dashboard", "GET", cookie)).json();
  assert.equal((await request("/api/reqs", "POST", alice, { req })).status, 201);
  assert.equal((await request(route, "PUT", bob, { projectName: "Other" })).status, 404);
  assert.equal((await request(route, "PUT", alice, { projectName: 42 })).status, 400);
  const assigned = await request(route, "PUT", alice, { projectName: "  Proyecto Águila  " });
  assert.equal(assigned.status, 200);
  assert.deepEqual(await assigned.json(), { req, projectName: "Proyecto Águila" });
  assert.deepEqual((await dashboard(alice)).projectOverrides, { [req]: "Proyecto Águila" });
  assert.deepEqual((await dashboard(bob)).projectOverrides, {});
  const accountDir = path.join(root, "users", "data", "alice");
  const settings = path.join(accountDir, "settings.json");
  assert.deepEqual(JSON.parse(await fs.readFile(settings, "utf8")).projectOverrides, { [req]: "Proyecto Águila" });
  assert.equal((await request(`/api/reqs/${req}/lock`, "PUT", alice, { locked: true })).status, 200);
  const updated = await request(route, "PUT", alice, { projectName: "Proyecto Nuevo" });
  assert.equal(updated.status, 200);
  assert.deepEqual(await updated.json(), { req, projectName: "Proyecto Nuevo" });
  assert.deepEqual((await dashboard(alice)).lockedReqs, [req]);
  assert.deepEqual((await dashboard(alice)).results, []);
  const cleared = await request(route, "PUT", alice, { projectName: null });
  assert.equal(cleared.status, 200);
  assert.deepEqual(await cleared.json(), { req, projectName: null });
  assert.deepEqual((await dashboard(alice)).projectOverrides, {});
  assert.equal((await request(route, "PUT", alice, { projectName: "Proyecto Temporal" })).status, 200);
  assert.equal((await request(`/api/reqs/${req}`, "DELETE", alice)).status, 200);
  assert.equal((await request("/api/reqs", "POST", alice, { req })).status, 201);
  assert.deepEqual((await dashboard(alice)).projectOverrides, {});
});

test("shared REQs remain read-only and rejected edits preserve owner data", async (t) => {
  const { request, login, root } = await start(t);
  const alice = await login("alice");
  const bob = await login("bob");
  const req = "REQ123";

  assert.equal((await request("/api/reqs", "POST", alice, { req })).status, 201);
  assert.equal((await request(`/api/reqs/${req}/project`, "PUT", alice,
    { projectName: "Proyecto Águila" })).status, 200);
  assert.equal((await request(`/api/reqs/${req}/share`, "PUT", alice,
    { recipients: ["bob"] })).status, 200);

  const settings = path.join(root, "users", "data", "alice", "settings.json");
  const before = createHash("sha256").update(await fs.readFile(settings)).digest("hex");
  assert.equal((await request(`/api/reqs/${req}/project`, "PUT", bob, { projectName: "Hijack" })).status, 404);
  assert.equal((await request(`/api/reqs/${req}/lock`, "PUT", bob, { locked: true })).status, 404);
  assert.equal((await request(`/api/reqs/${req}`, "DELETE", bob)).status, 404);
  const after = createHash("sha256").update(await fs.readFile(settings)).digest("hex");
  assert.equal(after, before);
});

test("an account removed or recreated cannot use its previous application sessions", async (t) => {
  const { request, login, root } = await start(t);
  const old = await login("alice");
  const unseen = await login("alice");
  const dir = path.join(root, "users", "accounts");
  const record = path.join(dir, "alice.json");

  assert.equal((await request("/api/dashboard", "GET", old)).status, 200);
  await fs.unlink(record);
  assert.equal((await request("/api/dashboard", "GET", old)).status, 401);
  await new AppAccounts(dir).create("alice", "alice example password");
  assert.equal((await request("/api/dashboard", "GET", unseen)).status, 401);
  const fresh = await login("alice");
  assert.equal((await request("/api/dashboard", "GET", fresh)).status, 200);
});

test("unexpected account errors are logged without exposing private request data", async (t) => {
  const { request, login, root, diagnostics } = await start(t);
  const alice = await login("alice");
  assert.equal((await request("/api/reqs", "POST", alice, { req: "REQ123" })).status, 201);
  await fs.writeFile(path.join(root, "users", "data", "alice", "settings.json"),
    JSON.stringify({ sharedWith: { REQ123: "private-test-marker" } }));
  const response = await request("/api/dashboard?private-test-marker", "GET", alice);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "No se pudo completar la solicitud" });
  for (let i = 0; i < 30 && !diagnostics().includes("[api]"); i++) await delay(10);
  assert.match(diagnostics(), /\[api\] Unexpected server error: GET dashboard \(INVALID_REQ_GRANTS\)/);
  assert.doesNotMatch(diagnostics(), /private-test-marker|__Host-req-monitor/);
});

test("only named recipients see a shared REQ and only its owner can manage it", async (t) => {
  const attachmentPath = "/dwp/rest/v2/service_request/activity_log/srm/req123/file/report";
  const portal = http.createServer((request, response) => {
    if (request.url === "/") return response.end("Synthetic portal");
    if (request.url !== attachmentPath || request.headers.cookie !== "session=synthetic") {
      response.writeHead(403).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/octet-stream" }).end("attachment bytes");
  });
  portal.listen(0, "127.0.0.1");
  await once(portal, "listening");
  t.after(() => new Promise<void>((resolve, reject) => portal.close((error) => error ? reject(error) : resolve())));
  const address = portal.address();
  assert.ok(address && typeof address !== "string");
  const portalUrl = `http://127.0.0.1:${address.port}`;
  const url = `${portalUrl}${attachmentPath}`;
  const { request, login, root } = await start(t, false, portalUrl);
  const alice = await login("alice");
  const bob = await login("bob");
  const carol = await login("carol");
  const req = "REQ123";
  assert.equal((await request("/api/reqs", "POST", alice, { req })).status, 201);
  const result = { req, title: "Alice's request", attachments: [{ name: "report", url }] };
  await fs.writeFile(path.join(root, "users", "data", "alice", "monitor-results.json"), JSON.stringify([result]));
  assert.equal((await request(`/api/reqs/${req}/share`, "PUT", alice, { recipients: ["bob"] })).status, 200);
  const bobDashboard = await (await request("/api/dashboard", "GET", bob)).json();
  assert.deepEqual(bobDashboard.reqs, []);
  assert.deepEqual(bobDashboard.sharedReqs, [{ req, owner: "alice", result: { ...result, closureOutcome: null } }]);
  assert.deepEqual((await (await request("/api/dashboard", "GET", carol)).json()).sharedReqs, []);
  assert.equal((await request("/api/attachments/download", "POST", carol, { url })).status, 404);
  const download = await request("/api/attachments/download", "POST", bob, { url });
  const attachmentBody = await download.text();
  assert.equal(download.status, 200, attachmentBody);
  assert.equal(attachmentBody, "attachment bytes");
  assert.equal((await request("/api/reqs", "POST", bob, { req })).status, 409);
  assert.equal((await request(`/api/reqs/${req}/share`, "PUT", bob, { recipients: ["carol"] })).status, 404);
  assert.equal((await request(`/api/reqs/${req}/share`, "PUT", alice, { recipients: ["missing"] })).status, 400);
  assert.equal((await (await request("/api/dashboard", "GET", bob)).json()).sharedReqs.length, 1);
  assert.equal((await request(`/api/reqs/${req}/lock`, "PUT", bob, { locked: true })).status, 404);
  assert.equal((await request(`/api/reqs/${req}`, "DELETE", bob)).status, 404);
  assert.equal((await request(`/api/reqs/${req}/share`, "PUT", alice, { recipients: [] })).status, 200);
  assert.deepEqual((await (await request("/api/dashboard", "GET", bob)).json()).sharedReqs, []);
  assert.equal((await request("/api/attachments/download", "POST", bob, { url })).status, 404);
  assert.equal((await request(`/api/reqs/${req}/share`, "PUT", alice, { recipients: ["bob"] })).status, 200);
  assert.equal((await request(`/api/reqs/${req}`, "DELETE", alice)).status, 200);
  assert.equal((await request("/api/reqs", "POST", alice, { req })).status, 201);
  assert.deepEqual((await (await request("/api/dashboard", "GET", bob)).json()).sharedReqs, []);
});

test("the dashboard signs in, shares a REQ with a named account and opens its read-only details", async (t) => {
  const { request, login, root, base, origin } = await start(t);
  const alice = await login("alice");
  const req = "REQ123";
  assert.equal((await request("/api/reqs", "POST", alice, { req })).status, 201);
  await fs.writeFile(path.join(root, "users", "data", "alice", "monitor-results.json"),
    JSON.stringify([{ req, title: "Shared example", checkedAt: new Date().toISOString() }]));

  const browser = await chromium.launch();
  try {
    const signIn = async (name: string) => {
      const context = await browser.newContext();
      const page = await context.newPage();
      // Route the synthetic HTTPS site through the loopback server without sending external requests.
      await page.route(`${origin}/**`, async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const upstream = await route.fetch({ url: `${base}${url.pathname}${url.search}`, maxRedirects: 0 });
        await route.fulfill({ response: upstream });
      });
      await page.goto(origin);
      const dialog = page.getByRole("dialog", { name: "Acceso al monitor" });
      await dialog.getByLabel("Usuario").fill(name);
      await dialog.getByLabel("Contraseña").fill(`${name} example password`);
      await dialog.getByRole("button", { name: "Iniciar sesión" }).click();
      await page.getByRole("button", { name: `Cerrar sesión (${name})` }).waitFor({ timeout: 5000 });
      return page;
    };
    const owner = await signIn("alice");
    await owner.getByRole("button", { name: `Más acciones para ${req}` }).click({ timeout: 5000 });
    await owner.getByRole("button", { name: "Compartir REQ" }).click({ timeout: 5000 });
    await owner.getByLabel("Usuarios con acceso de solo lectura").fill("bob");
    await owner.getByRole("button", { name: "Guardar acceso" }).click({ timeout: 5000 });
    await owner.getByText("Acceso actualizado").waitFor({ timeout: 5000 });

    const recipient = await signIn("bob");
    await recipient.getByRole("button", { name: `${req} — alice: Shared example` }).click({ timeout: 5000 });
    const details = recipient.getByRole("dialog", { name: "Información de la REQ" });
    await details.getByRole("heading", { name: "Shared example" }).waitFor({ timeout: 5000 });
    assert.equal(await details.getByRole("button", { name: "Editar enlace del PR" }).count(), 0);
    assert.equal(await recipient.getByRole("button", { name: `Más acciones para ${req}` }).count(), 0);
    await recipient.keyboard.press("Escape");
    await recipient.getByRole("button", { name: "Cerrar sesión (bob)" }).click({ timeout: 5000 });
    await recipient.getByRole("dialog", { name: "Acceso al monitor" }).waitFor({ timeout: 5000 });
  } finally {
    await browser.close();
  }
});
