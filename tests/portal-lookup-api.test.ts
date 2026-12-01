import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { saveAuthSession } from "../auth-session.js";
import { savePortalAccount } from "../portal-accounts.js";

test("API search uses a second portal session, keeps it for the next search, and uses it for attachments", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "portal-lookup-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const requests: string[] = [];
  const attachmentPath = "/dwp/rest/v2/service_request/activity_log/srm/req123/file/report";
  const portal = http.createServer((request, response) => {
    const url = new URL(request.url!, "http://localhost");
    const account = request.headers.cookie?.split("=")[1];
    if (url.pathname === attachmentPath) {
      response.writeHead(account === "secondary" ? 200 : 403, { "Content-Type": "application/octet-stream" });
      response.end("synthetic attachment");
      return;
    }
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    if (url.pathname === "/details") {
      response.end("<h1>REQ123</h1><h2>Comentarios</h2>");
      return;
    }
    if (url.pathname === "/search") {
      assert.equal(url.searchParams.get("req"), "REQ123");
      requests.push(account ?? "missing");
      if (account === "primary") {
        response.end("<p>No se encontraron resultados</p>");
      } else {
        response.end(`<table><tr><td>REQ1234</td><td><a href="/wrong">Detalles</a></td></tr>
          <tr><td>REQ123</td><td><a href="/details">Detalles</a></td></tr></table>`);
      }
      return;
    }
    response.end('<input type="search" hidden><form action="/search"><input type="text" name="req" aria-label="Solicitud"><button>Buscar</button></form>');
  });
  portal.listen(0, "127.0.0.1");
  await once(portal, "listening");
  t.after(() => new Promise<void>((resolve, reject) => portal.close((error) => error ? reject(error) : resolve())));
  const portalAddress = portal.address();
  assert.ok(portalAddress && typeof portalAddress !== "string");
  const portalUrl = `http://127.0.0.1:${portalAddress.port}`;
  const cookieState = (value: string) => ({
    storageState: async () => ({
      cookies: [{ name: "account", value, domain: "127.0.0.1", path: "/", expires: -1,
        httpOnly: true, secure: false, sameSite: "Lax" }],
      origins: [],
    }),
  });
  const auth = path.join(root, "session.json");
  await saveAuthSession(cookieState("primary"), "primary", auth);
  await savePortalAccount(cookieState("secondary"), "secondary", auth);

  const reservation = http.createServer().listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const address = reservation.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  const base = `http://127.0.0.1:${address.port}`;
  const child = spawn(process.execPath, ["--import", "tsx", "monitor-api.ts"], {
    stdio: "ignore", env: {
      ...process.env, HOME: root, APP_URL: portalUrl, AUTH_FILE: auth,
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? path.join(os.homedir(), ".cache", "ms-playwright"),
      MONITOR_API_HOST: "127.0.0.1", MONITOR_API_PORT: String(address.port), MONITOR_RUN_ON_START: "false",
      MONITOR_INTERVAL_MINUTES: "0", ARTIFACTS_DIR: path.join(root, "artifacts"),
      REQ_FILE: path.join(root, "reqs.txt"), MONITOR_SETTINGS_FILE: path.join(root, "settings.json"),
    },
  });
  const stopped = once(child, "exit");
  t.after(async () => { child.kill(); await stopped; });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fetch(`${base}/health`).then((response) => response.ok, () => false)) break;
    if (attempt === 99) assert.fail("Monitor did not start");
    await delay(50);
  }
  const status = await (await fetch(`${base}/api/auth/status`)).json();
  assert.deepEqual(status, { localSessionAvailable: true, username: "primary", accounts: ["primary", "secondary"] });
  const post = (route: string, body: unknown) => fetch(`${base}${route}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const query = await post("/api/reqs/query", { req: "REQ123" });
    const body = await query.json();
    assert.equal(query.status, 200, JSON.stringify(body));
    assert.equal(body.results[0].req, "REQ123");
    assert.equal(body.results[0].error, undefined);
  }
  assert.deepEqual(requests, ["primary", "secondary", "secondary"]);
  const download = await post("/api/attachments/download", { url: `${portalUrl}${attachmentPath}`, req: "REQ123" });
  assert.equal(download.status, 200);
  assert.equal(await download.text(), "synthetic attachment");
});
