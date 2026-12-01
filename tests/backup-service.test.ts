import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BackupService, validateBackupSettings, type RemoteDestination } from "../backup-service.ts";
import type { BackupLayout } from "../backup.ts";

const tmp = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

function layoutIn(root: string): BackupLayout {
  return {
    reqsFile: path.join(root, "runtime", "reqs.txt"),
    settingsFile: path.join(root, "runtime", "settings.json"),
    artifactsDir: path.join(root, "artifacts"),
    authDir: path.join(root, "auth"),
  };
}

function seed(layout: BackupLayout, reqs = "REQ000001\n"): void {
  for (const [file, content] of [
    [layout.reqsFile, reqs],
    [layout.settingsFile, JSON.stringify({ intervalMinutes: 15 })],
    [path.join(layout.artifactsDir, "monitor-results.json"), "[]"],
    [path.join(layout.authDir, "miasistencia.json"), JSON.stringify({ cookies: [{ value: "cookie-secret" }] })],
  ] as const) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, { mode: 0o600 });
  }
}

function clock(start = "2026-12-01T10:00:00.000Z") {
  let time = Date.parse(start);
  return { now: () => new Date(time), advance: (ms: number) => { time += ms; } };
}

function service(root: string, extra: Partial<ConstructorParameters<typeof BackupService>[0]> = {}) {
  return new BackupService({ layout: layoutIn(root), directory: path.join(root, "backups"), appVersion: "1.0.0", ...extra });
}

const HOUR = 3_600_000;

test("manual backups are recorded, encrypted, private and bounded by the retention policy", async () => {
  const root = tmp("service-retention");
  seed(layoutIn(root));
  const time = clock();
  const backups = service(root, { now: time.now });
  backups.updateSettings({ schedule: { enabled: false, everyHours: 24 }, retention: { keep: 2 } });
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    time.advance(60_000);
    const entry = await backups.run("manual");
    assert.equal(entry.status, "ok");
    ids.push(entry.id);
  }
  const history = backups.history();
  assert.equal(history.length, 4, "history keeps every attempt");
  assert.deepEqual(history.filter(({ file }) => file).map(({ id }) => id), [ids[3], ids[2]], "only the newest two files remain");
  const files = fs.readdirSync(path.join(root, "backups")).filter((name) => name.endsWith(".rmbk"));
  assert.equal(files.length, 2);
  for (const name of [...files, "config.json", "history.json"]) {
    assert.equal(fs.statSync(path.join(root, "backups", name)).mode & 0o077, 0, `${name} is private`);
  }
  assert.equal(fs.readFileSync(path.join(root, "backups", files[0])).includes("cookie-secret"), false);
  assert.equal(backups.lastSuccess()?.id, ids[3]);
  assert.equal(fs.readFileSync(path.join(root, "backups", "history.json"), "utf8").includes(backups.key()), false);
});

test("scheduled backups follow the configured frequency and retry sooner after a failure", async () => {
  const root = tmp("service-schedule");
  const time = clock();
  const backups = service(root, { now: time.now });
  assert.equal(await backups.tick(), null, "nothing runs while the schedule is off");
  backups.updateSettings({ schedule: { enabled: true, everyHours: 6 }, retention: { keep: 5 } });
  const failed = await backups.tick();
  assert.equal(failed?.status, "error", "an empty app has nothing to protect and says so");
  assert.match(failed?.error ?? "", /No hay datos/);
  time.advance(30 * 60_000);
  assert.equal(await backups.tick(), null, "a failed attempt is not retried within the hour");
  seed(layoutIn(root));
  time.advance(31 * 60_000);
  assert.equal((await backups.tick())?.status, "ok", "it is retried after an hour");
  time.advance(5 * HOUR);
  assert.equal(await backups.tick(), null, "not yet due");
  assert.equal(backups.nextDue(), new Date(Date.parse("2026-12-01T11:01:00.000Z") + 6 * HOUR).toISOString());
  time.advance(HOUR);
  assert.equal((await backups.tick())?.kind, "scheduled");
  assert.equal(backups.history().filter(({ kind }) => kind === "scheduled").length, 3);
  assert.throws(() => validateBackupSettings({ schedule: { enabled: true, everyHours: 0 }, retention: { keep: 1 } }), /entre 1 y 720/);
  assert.throws(() => validateBackupSettings({ schedule: { enabled: true, everyHours: 1 }, retention: { keep: 0 } }), /entre 1 y 100/);
});

test("a failed upload keeps the local copy, is reported as partial and does not count as success", async () => {
  const root = tmp("service-remote");
  seed(layoutIn(root));
  const uploads: string[] = [];
  const pruned: number[] = [];
  let failing = true;
  const remote: RemoteDestination = {
    name: "Google Drive",
    async upload(name) { if (failing) throw new Error("sin conexión"); uploads.push(name); },
    async prune(keep) { pruned.push(keep); },
  };
  const backups = service(root, { remote: () => remote });
  const partial = await backups.run("manual");
  assert.equal(partial.status, "partial");
  assert.equal(partial.remote, "error");
  assert.match(partial.error ?? "", /Google Drive: sin conexión/);
  assert.ok(partial.file && fs.existsSync(path.join(root, "backups", partial.file)));
  assert.equal(backups.lastSuccess(), null);
  failing = false;
  const ok = await backups.run("manual");
  assert.equal(ok.remote, "ok");
  assert.deepEqual(uploads, [ok.file]);
  assert.deepEqual(pruned, [7, 7]);
  assert.equal(backups.lastSuccess()?.id, ok.id);
});

test("restore validates first, takes a preventive copy and replaces the data", async () => {
  const root = tmp("service-restore");
  const layout = layoutIn(root);
  seed(layout, "REQ000001\nREQ000002\n");
  const backups = service(root);
  const original = await backups.run("manual");
  fs.writeFileSync(layout.reqsFile, "REQ000777\n");
  fs.writeFileSync(path.join(layout.artifactsDir, "extra.json"), "{}");

  await assert.rejects(backups.restore(original.id, "AAAA-BBBB-CCCC-DDDD-EEEE"), /Clave incorrecta/);
  assert.equal(fs.readFileSync(layout.reqsFile, "utf8"), "REQ000777\n", "a bad key changes nothing");
  assert.equal(backups.history().filter(({ kind }) => kind === "preventive").length, 0, "no preventive copy for a rejected restore");

  const result = await backups.restore(original.id);
  assert.equal(result.preventive?.kind, "preventive");
  assert.equal(fs.readFileSync(layout.reqsFile, "utf8"), "REQ000001\nREQ000002\n");
  assert.equal(fs.existsSync(path.join(layout.artifactsDir, "extra.json")), false);

  // The preventive copy holds the state from just before the restore and can undo it.
  await backups.restore(result.preventive!.id);
  assert.equal(fs.readFileSync(layout.reqsFile, "utf8"), "REQ000777\n");
  assert.ok(fs.existsSync(path.join(layout.artifactsDir, "extra.json")));
});

test("a restore that fails halfway puts the previous state back", async () => {
  const root = tmp("service-rollback");
  const layout = layoutIn(root);
  seed(layout);
  const backups = service(root);
  const original = await backups.run("manual");
  // Make the results file impossible to replace: its path is now a directory holding data.
  fs.rmSync(path.join(layout.artifactsDir, "monitor-results.json"));
  fs.mkdirSync(path.join(layout.artifactsDir, "monitor-results.json"));
  fs.writeFileSync(path.join(layout.artifactsDir, "monitor-results.json", "inner.json"), "{\"keep\":true}");
  fs.writeFileSync(layout.reqsFile, "REQ000555\n");
  await assert.rejects(backups.restore(original.id), /se recuperó el estado anterior/);
  assert.equal(fs.readFileSync(layout.reqsFile, "utf8"), "REQ000555\n", "data written before the failure is rolled back");
  assert.equal(fs.readFileSync(path.join(layout.artifactsDir, "monitor-results.json", "inner.json"), "utf8"), "{\"keep\":true}");
});

test("restores wait for running tasks", async () => {
  const root = tmp("service-busy");
  seed(layoutIn(root));
  let busy = false;
  const backups = service(root, { isBusy: () => busy });
  const entry = await backups.run("manual");
  busy = true;
  await assert.rejects(backups.restore(entry.id), /tarea en curso/);
});

test("a copy downloaded earlier restores a brand new server that lost everything", async () => {
  const oldRoot = tmp("service-old-server");
  seed(layoutIn(oldRoot), "REQ000010\nREQ000011\n");
  const oldService = service(oldRoot);
  const key = oldService.key();
  const entry = await oldService.run("manual");
  const downloaded = oldService.download(entry.id);
  fs.rmSync(oldRoot, { recursive: true });

  const newRoot = tmp("service-new-server");
  const fresh = service(newRoot);
  await assert.rejects(fresh.importFile(downloaded.data, "AAAA-BBBB-CCCC-DDDD-EEEE"), /Clave incorrecta/);
  assert.equal(fresh.history().length, 0, "a copy that cannot be opened is not stored");
  const imported = await fresh.importFile(downloaded.data, key);
  assert.equal(imported.kind, "imported");
  assert.equal(fresh.inspect(imported.id, key).files.length, 4);
  const result = await fresh.restore(imported.id, key);
  assert.equal(result.preventive, null, "an empty server has nothing to protect with a preventive copy");
  const layout = layoutIn(newRoot);
  assert.equal(fs.readFileSync(layout.reqsFile, "utf8"), "REQ000010\nREQ000011\n");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(layout.authDir, "miasistencia.json"), "utf8")), { cookies: [{ value: "cookie-secret" }] });
  assert.equal(fs.statSync(path.join(layout.authDir, "miasistencia.json")).mode & 0o777, 0o600);
});
