import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";

test("dashboard recalculates a historical pull request approval without changing saved results", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "req-monitor-closure-outcome-"));
  const artifacts = path.join(dir, "artifacts");
  fs.mkdirSync(artifacts);
  const reqFile = path.join(dir, "reqs.txt");
  const resultsFile = path.join(artifacts, "monitor-results.json");
  fs.writeFileSync(reqFile, "REQ123\nREQ124\n");
  fs.writeFileSync(resultsFile, JSON.stringify([{
    req: "REQ123", status: "Finalizado", conversationStatus: "Finalizada", closureOutcome: "unknown",
    latestOperationsComment: { author: "Operations", date: null, isResponse: true,
      text: "Solución Dada: Después de las validaciones se realiza la aprobación del pull request del microservicio msdocument." },
  }, {
    req: "REQ124", status: "Finalizado", conversationStatus: "Finalizada", closureOutcome: "unknown",
    latestOperationsComment: { author: "Operations", date: null, isResponse: true,
      text: "Solución Dada: Se realizó el análisis de código estático. En el análisis no se identificó ninguna vulnerabilidad, por lo tanto, se puede dar continuidad al proceso. Score: 100" },
  }]));
  const before = fs.readFileSync(resultsFile);
  const listener = net.createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const address = listener.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => listener.close(resolve));
  const child = spawn(process.execPath, ["--import", "tsx", "monitor-api.ts"], {
    cwd: path.join(import.meta.dirname, ".."), stdio: "ignore",
    env: { ...process.env, HOME: dir, MONITOR_API_HOST: "127.0.0.1", MONITOR_API_PORT: String(address.port),
      MONITOR_RUN_ON_START: "false", MONITOR_INTERVAL_MINUTES: "0", TEAMS_WEBHOOK_URL: "",
      REQ_FILE: reqFile, ARTIFACTS_DIR: artifacts, MONITOR_SETTINGS_FILE: path.join(dir, "settings.json"),
      AUTH_FILE: path.join(dir, "auth.json") },
  });
  try {
    const base = `http://127.0.0.1:${address.port}`;
    let ready = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      try { ready = (await fetch(`${base}/health`)).ok; if (ready) break; } catch { await delay(50); }
    }
    assert.ok(ready, "isolated API must start without running the monitor");
    const response = await fetch(`${base}/api/dashboard`);
    assert.equal(response.status, 200);
    const dashboard = await response.json();
    assert.equal(dashboard.results[0].status, "Finalizado");
    assert.equal(dashboard.results[0].closureOutcome, "approved");
    assert.equal(dashboard.results[1].status, "Finalizado");
    assert.equal(dashboard.results[1].closureOutcome, "approved");
    assert.deepEqual(fs.readFileSync(resultsFile), before);
    assert.equal((await (await fetch(`${base}/api/monitor/status`)).json()).running, false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>((resolve) => child.once("exit", resolve));
      child.kill();
      await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
