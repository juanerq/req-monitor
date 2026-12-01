import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

test("adding REQs queues only new IDs behind a busy lookup, then saves their results", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "req-initial-query-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const artifacts = path.join(root, "artifacts");
  const capture = path.join(root, "queries.jsonl");
  const release = path.join(root, "release");
  const reqFile = path.join(root, "reqs.txt");
  const auth = path.join(root, "auth.json");
  const previous = { req: "REQ1", title: "Existing result" };
  const notificationState = '{"REQ1":{"lastNotified":"synthetic"}}\n';
  await fs.mkdir(artifacts);
  await fs.writeFile(reqFile, "REQ1\n");
  await fs.writeFile(auth, JSON.stringify({ cookies: [], origins: [] }), { mode: 0o600 });
  await fs.writeFile(path.join(artifacts, "monitor-results.json"), JSON.stringify([previous]));
  await fs.writeFile(path.join(artifacts, "req-status.json"), notificationState);
  const preload = path.join(root, "fixture.cjs");
  await fs.writeFile(preload, `
    const cp = require("node:child_process");
    const original = cp.spawn;
    cp.spawn = (command, args, options) => {
      if (!args.includes("check-req.ts")) return original(command, args, options);
      const reqs = args.flatMap((arg, index) => arg === "--req" ? [args[index + 1]] : []);
      const output = args[args.indexOf("--output") + 1];
      const script = \`
        const fs = require("node:fs");
        const [reqsJson, output] = process.argv.slice(1);
        const reqs = JSON.parse(reqsJson);
        fs.appendFileSync(process.env.CAPTURE, reqsJson + "\\\\n");
        const finish = () => fs.writeFileSync(output, JSON.stringify(reqs.map(req => ({ req, title: "Found " + req }))));
        if (reqs.includes("REQ999")) {
          const timer = setInterval(() => {
            if (!fs.existsSync(process.env.RELEASE)) return;
            clearInterval(timer);
            finish();
          }, 30);
        } else finish();
      \`;
      return original(process.execPath, ["-e", script, JSON.stringify(reqs), output], options);
    };
    require("node:module").syncBuiltinESMExports();
  `);
  const socket = net.createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const address = socket.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  const base = `http://127.0.0.1:${address.port}`;
  const child = spawn(process.execPath, ["--require", preload, "--import", "tsx", "monitor-api.ts"], {
    stdio: "ignore", env: {
      ...process.env, CAPTURE: capture, RELEASE: release, AUTH_FILE: auth,
      MONITOR_API_HOST: "127.0.0.1", MONITOR_API_PORT: String(address.port), REQ_FILE: reqFile,
      ARTIFACTS_DIR: artifacts, HOME: root, MONITOR_INTERVAL_MINUTES: "0", MONITOR_RUN_ON_START: "false",
    },
  });
  const stopped = once(child, "exit");
  t.after(async () => { child.kill(); await stopped; });
  async function until(predicate: () => Promise<boolean>) {
    for (let i = 0; i < 100; i++) {
      if (await predicate()) return;
      await delay(30);
    }
    assert.fail("Timed out waiting for monitor state");
  }
  await until(() => fetch(`${base}/health`).then((response) => response.ok, () => false));
  function send(route: string, body: unknown, method = "POST") {
    return fetch(`${base}${route}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }
  const recorded = () => fs.readFile(capture, "utf8").then((text) =>
    text.trim().split("\n").map((line) => JSON.parse(line)), () => []);
  const busy = send("/api/reqs/query", { req: "REQ999" });
  await until(async () => (await recorded()).length === 1);
  const added = await send("/api/reqs", { reqs: ["REQ1", "REQ2", "REQ3", "REQ2"] });
  assert.equal(added.status, 201);
  assert.deepEqual(await added.json(), { reqs: ["REQ1", "REQ2", "REQ3"] });
  const updated = await send("/api/reqs", { reqs: ["REQ1", "REQ2", "REQ3", "REQ4"] }, "PUT");
  assert.equal(updated.status, 200);
  assert.equal((await send("/api/reqs", { req: "REQ5" })).status, 201);
  assert.equal((await fetch(`${base}/api/reqs/REQ5`, { method: "DELETE" })).status, 200);
  assert.deepEqual(await recorded(), [["REQ999"]]);
  assert.equal(await fs.readFile(reqFile, "utf8"), "REQ1\nREQ2\nREQ3\nREQ4\n");
  await fs.writeFile(release, "");
  assert.equal((await busy).status, 200);
  await until(async () => {
    const dashboard = await (await fetch(`${base}/api/dashboard`)).json();
    return dashboard.results.some(({ req, title }: { req: string; title: string }) =>
      req === "REQ4" && title === "Found REQ4");
  });
  assert.deepEqual(await recorded(), [["REQ999"], ["REQ2", "REQ3", "REQ4"]]);
  const results = JSON.parse(await fs.readFile(path.join(artifacts, "monitor-results.json"), "utf8"));
  assert.deepEqual(results, [previous, ...["REQ2", "REQ3", "REQ4"].map((req) => ({ req, title: `Found ${req}` }))]);
  assert.equal(await fs.readFile(path.join(artifacts, "req-status.json"), "utf8"), notificationState);
  assert.deepEqual((await fs.readdir(artifacts)).sort(), ["monitor-results.json", "req-status.json"]);
});
