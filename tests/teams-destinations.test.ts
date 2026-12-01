import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { postToTeams } from "../monitor-req.js";

test("Teams attempts every configured destination and redacts partial failures", async (t) => {
  const first = "https://prod-01.eastus.logic.azure.com/workflows/a?sig=secret-one";
  const second = "https://demo.environment.api.powerplatform.com/workflows/b?sig=secret-two";
  const old = process.env.REQ_MONITOR_TEAMS_DESTINATIONS;
  process.env.REQ_MONITOR_TEAMS_DESTINATIONS = JSON.stringify([first, second]);
  t.after(() => {
    if (old === undefined) delete process.env.REQ_MONITOR_TEAMS_DESTINATIONS;
    else process.env.REQ_MONITOR_TEAMS_DESTINATIONS = old;
  });
  const requests: { url: string; options: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, options: RequestInit) => {
    requests.push({ url: url.href, options });
    return url.href === first ? new Response("secret-one", { status: 403 }) : new Response(null, { status: 200 });
  });
  await assert.rejects(postToTeams("Test alert", false, null), /^Error: 1 de 2 destinos de Teams no aceptaron la notificación$/);
  assert.deepEqual(requests.map(({ url }) => url), [first, second]);
  assert.equal(requests[0].options.body, requests[1].options.body);
  assert.ok(requests.every(({ options }) => options.redirect === "error"));
});

test("local settings add and replace destinations without exposing webhooks", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "teams-settings-"));
  const file = path.join(dir, "settings.json");
  const initial = "https://demo.webhook.office.com/legacy?sig=legacy-secret";
  const added = "https://demo.environment.api.powerplatform.com/workflows/add?sig=added-secret";
  const replaced = "https://prod-01.eastus.logic.azure.com/workflows/replace?sig=replaced-secret";
  fs.writeFileSync(file, JSON.stringify({ teamsWebhookUrl: initial, intervalMinutes: 0 }), { mode: 0o600 });
  const reservation = net.createServer().listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const address = reservation.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  const base = `http://127.0.0.1:${address.port}`;
  const lan = Object.values(os.networkInterfaces()).flat().find((entry) => entry?.family === "IPv4" && !entry.internal)?.address;
  assert.ok(lan, "fixture requires a non-loopback address on this machine");
  async function start() {
    const child = spawn(process.execPath, ["--import", "tsx", "monitor-api.ts"], {
      stdio: "ignore", env: {
        ...process.env, HOME: dir, MONITOR_API_HOST: "0.0.0.0", MONITOR_API_PORT: String(address.port),
        MONITOR_TEAMS_TRUST_DOCKER_GATEWAY: "false",
        MONITOR_RUN_ON_START: "false", MONITOR_INTERVAL_MINUTES: "0", TEAMS_WEBHOOK_URL: "",
        REQ_MONITOR_TEAMS_DESTINATIONS: "[]", REQ_FILE: path.join(dir, "reqs.txt"),
        ARTIFACTS_DIR: dir, MONITOR_SETTINGS_FILE: file, AUTH_FILE: path.join(dir, "auth.json"),
      },
    });
    const done = once(child, "exit");
    const stop = async () => { child.kill(); await done; };
    for (let attempt = 0; attempt < 80; attempt++) {
      if (await fetch(`${base}/health`).then((response) => response.ok, () => false)) return stop;
      await delay(50);
    }
    await stop();
    throw new Error("Local monitor did not start");
  }
  const put = (url: string, slot: string | number, origin = base) =>
    fetch(`${base}/api/settings/teams-webhook`, {
      method: "PUT", headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ url, slot }),
    });
  const dashboard = async () => {
    const response = await fetch(`${base}/api/dashboard`);
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.doesNotMatch(text, /legacy-secret|added-secret|replaced-secret/);
    return JSON.parse(text).settings.teamsWebhook;
  };
  let stop: (() => Promise<void>) | undefined;
  try {
    stop = await start();
    assert.deepEqual(await dashboard(), { configured: true, count: 1, destinations: [{ host: "demo.webhook.office.com" }], source: "runtime" });
    const before = fs.readFileSync(file, "utf8");
    const reveal = "/api/settings/teams-webhook/reveal";
    const forgedRequest = (method: string, endpoint: string, origin?: string) => new Promise<number | undefined>((resolve, reject) => {
      const request = http.request({ hostname: lan, port: address.port, method, path: endpoint,
        headers: { Host: `localhost:${address.port}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(JSON.stringify({ url: added, slot: "append" })), ...(origin ? { Origin: origin } : {}) } }, (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on("error", reject);
      request.end(JSON.stringify({ url: added, slot: "append" }));
    });
    assert.equal(await forgedRequest("PUT", "/api/settings/teams-webhook"), 403);
    assert.equal(await forgedRequest("PUT", "/api/settings/teams-webhook", `http://localhost:${address.port}`), 403);
    assert.equal(await forgedRequest("POST", reveal, `http://localhost:${address.port}`), 403);
    const revealFrom = (origin?: string) => fetch(`${base}${reveal}`, {
      method: "POST", headers: origin ? { Origin: origin } : {},
    });
    assert.equal((await revealFrom()).status, 403);
    assert.equal((await revealFrom("https://other.example")).status, 403);
    const revealed = await revealFrom(base);
    assert.equal(revealed.status, 200);
    assert.equal(revealed.headers.get("cache-control"), "no-store");
    assert.deepEqual(await revealed.json(), { urls: [initial] });
    assert.equal((await put(added, "append", "https://other.example")).status, 403);
    assert.equal((await put("https://localhost/not-teams", "append")).status, 400);
    assert.equal(fs.readFileSync(file, "utf8"), before);
    const append = await put(added, "append");
    assert.equal(append.status, 200);
    assert.deepEqual(await append.json(), { teamsWebhook: { configured: true, count: 2, destinations: [{ host: "demo.webhook.office.com" }, { host: "demo.environment.api.powerplatform.com" }], source: "runtime" } });
    assert.equal((await put(added, "append")).status, 400);
    assert.equal((await put(replaced, 0)).status, 200);
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.deepEqual(saved.teamsWebhookUrls, [replaced, added]);
    assert.equal("teamsWebhookUrl" in saved, false);
    assert.doesNotMatch(fs.readFileSync(file, "utf8"), /legacy-secret/);
    assert.equal(saved.intervalMinutes, 0);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    await stop();
    stop = undefined;
    stop = await start();
    assert.deepEqual((await dashboard()).count, 2);
    assert.deepEqual(await (await revealFrom(base)).json(), { urls: [replaced, added] });

    const remove = (slot: unknown, origin = base) => fetch(`${base}/api/settings/teams-webhook`, {
      method: "DELETE", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ slot }),
    });
    assert.equal(await forgedRequest("DELETE", "/api/settings/teams-webhook", `http://localhost:${address.port}`), 403);
    assert.equal((await remove(0, "https://other.example")).status, 403);
    assert.equal((await remove(5)).status, 400);
    assert.equal((await remove("0")).status, 400);
    assert.equal((await dashboard()).count, 2, "refused or invalid deletions change nothing");
    const afterFirst = await remove(0);
    assert.equal(afterFirst.status, 200);
    assert.equal((await afterFirst.json()).teamsWebhook.count, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).teamsWebhookUrls, [added]);
    assert.equal((await remove(0)).status, 200);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).teamsWebhookUrls, [], "an explicit empty list is kept");
    await stop();
    stop = await start();
    assert.deepEqual(await dashboard(), { configured: false, count: 0, destinations: [], source: "runtime" });
    assert.equal((await put(added, "append")).status, 200, "a destination can be added again after deleting them all");
  } finally {
    await stop?.();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
