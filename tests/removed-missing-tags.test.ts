import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";

test("retired missing-tag API does not expose tags or mutate stored settings", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "req-monitor-retired-tags-"));
  const artifacts = path.join(dir, "artifacts");
  fs.mkdirSync(artifacts);
  const reqFile = path.join(dir, "reqs.txt");
  const resultsFile = path.join(artifacts, "monitor-results.json");
  const settingsFile = path.join(dir, "settings.json");
  fs.writeFileSync(reqFile, "REQ101\n");
  fs.writeFileSync(resultsFile, '[{"req":"REQ101","status":"En curso"}]\n');
  // An older installation may retain tags, but retired behavior must not read or rewrite them.
  fs.writeFileSync(settingsFile, '{"intervalMinutes":0,"missingTags":{"REQ101":["documentation_md"]},"unlockedFinalizedReqs":{"REQ101":"2026-11-05T10:00:00.000Z"}}\n');
  const listener = net.createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const address = listener.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => listener.close(resolve));
  const child = spawn(process.execPath, ["--import", "tsx", "monitor-api.ts"], {
    cwd: path.join(import.meta.dirname, ".."), stdio: "ignore",
    env: { ...process.env, HOME: dir, MONITOR_API_HOST: "127.0.0.1", MONITOR_API_PORT: String(address.port),
      MONITOR_RUN_ON_START: "false", MONITOR_INTERVAL_MINUTES: "0", TEAMS_WEBHOOK_URL: "",
      REQ_FILE: reqFile, ARTIFACTS_DIR: artifacts, MONITOR_SETTINGS_FILE: settingsFile,
      AUTH_FILE: path.join(dir, "auth.json") },
  });
  try {
    const base = `http://127.0.0.1:${address.port}`;
    let ready = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      try { ready = (await fetch(`${base}/health`)).ok; if (ready) break; } catch { await delay(50); }
    }
    assert.ok(ready, "isolated API must start without running the monitor");
    const settingsBefore = fs.readFileSync(settingsFile, "utf8");
    const resultsBefore = fs.readFileSync(resultsFile, "utf8");
    const dashboard = await (await fetch(`${base}/api/dashboard`)).json();
    assert.equal("missingTags" in dashboard, false);
    const retired = await fetch(`${base}/api/reqs/REQ101/missing-tags`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tags: ["documentation_md"] }),
    });
    assert.equal(retired.status, 404);
    assert.equal(fs.readFileSync(settingsFile, "utf8"), settingsBefore);
    assert.equal(fs.readFileSync(resultsFile, "utf8"), resultsBefore);
    assert.equal((await (await fetch(`${base}/api/monitor/status`)).json()).running, false);
    const interval = await fetch(`${base}/api/settings/interval`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intervalMinutes: 15 }),
    });
    assert.equal(interval.status, 200, "ordinary settings writes must continue working");
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, "utf8")).missingTags,
      { REQ101: ["documentation_md"] });
    const removed = await fetch(`${base}/api/reqs/REQ101`, { method: "DELETE" });
    assert.equal(removed.status, 200, "existing REQ removal behavior must still work");
    const updatedSettings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    assert.deepEqual(updatedSettings.unlockedFinalizedReqs, {});
    assert.equal(updatedSettings.intervalMinutes, 15);
    assert.deepEqual(updatedSettings.missingTags, { REQ101: ["documentation_md"] },
      "retired legacy data must not be silently deleted by an unrelated settings write");
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>((resolve) => child.once("exit", resolve));
      child.kill();
      await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
