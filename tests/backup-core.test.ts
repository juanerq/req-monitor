import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  applyArchive, BackupError, createArchive, generateBackupKey, openArchive, type BackupLayout, type Migration,
} from "../backup.ts";

function layoutIn(root: string): BackupLayout {
  return {
    reqsFile: path.join(root, "runtime", "reqs.txt"),
    settingsFile: path.join(root, "runtime", "settings.json"),
    artifactsDir: path.join(root, "artifacts"),
    authDir: path.join(root, "playwright", ".auth"),
  };
}

function write(file: string, content: string, mode = 0o600): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, content, { mode });
  fs.chmodSync(file, mode);
}

function seed(layout: BackupLayout): Record<string, string> {
  const files: Record<string, string> = {
    [layout.reqsFile]: "REQ000001\nREQ000002\n",
    [layout.settingsFile]: JSON.stringify({ teamsWebhookUrls: ["https://x.logic.azure.com/secret-sig"], intervalMinutes: 15 }),
    [path.join(layout.artifactsDir, "monitor-results.json")]: JSON.stringify([{ req: "REQ000001", title: "Título ñ" }]),
    [path.join(layout.artifactsDir, "req-status.json")]: JSON.stringify({ REQ000001: { alerted: true } }),
    [path.join(layout.authDir, "miasistencia.json")]: JSON.stringify({ cookies: [{ name: "session", value: "cookie-secret" }] }),
    [path.join(layout.authDir, "username.json")]: JSON.stringify({ username: "first.user" }),
    [path.join(layout.authDir, "miasistencia.json.accounts", "a".repeat(64), "state.json")]: JSON.stringify({ cookies: [] }),
    [path.join(layout.authDir, "miasistencia.json.routing", "b".repeat(64) + ".txt")]: "a".repeat(64),
  };
  for (const [file, content] of Object.entries(files)) write(file, content);
  write(path.join(layout.artifactsDir, "monitor.log"), "noisy log\n".repeat(50), 0o644);
  write(path.join(layout.artifactsDir, "monitor-progress.jsonl"), "{}\n");
  return files;
}

const tmp = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
const options = { appVersion: "test" };

test("a backup recovers everything after the original storage is lost completely", () => {
  const source = tmp("backup-source");
  const key = generateBackupKey();
  const originals = seed(layoutIn(source));
  const { buffer } = createArchive(layoutIn(source), key, options);
  fs.rmSync(source, { recursive: true });

  const fresh = tmp("backup-fresh");
  const layout = layoutIn(fresh);
  const { files } = openArchive(buffer, key);
  applyArchive(layout, files);
  for (const [original, content] of Object.entries(originals)) {
    const restored = path.join(fresh, path.relative(source, original));
    assert.equal(fs.readFileSync(restored, "utf8"), content, restored);
    assert.equal(fs.statSync(restored).mode & 0o777, 0o600, `${restored} keeps its private mode`);
  }
  assert.equal(fs.existsSync(path.join(layout.artifactsDir, "monitor.log")), false, "logs are not part of a backup");
  assert.equal(fs.statSync(path.join(layout.authDir, "miasistencia.json.accounts")).mode & 0o077, 0, "new auth directories are private");
});

test("the archive never contains readable secrets and rejects a wrong or missing key", () => {
  const source = tmp("backup-secrets");
  const key = generateBackupKey();
  seed(layoutIn(source));
  const { buffer } = createArchive(layoutIn(source), key, options);
  for (const secret of ["cookie-secret", "secret-sig", "REQ000001", Buffer.from("cookie-secret").toString("base64")]) {
    assert.equal(buffer.includes(secret), false, `${secret} must not appear in the archive`);
  }
  assert.throws(() => openArchive(buffer, generateBackupKey()), (error) => error instanceof BackupError && error.code === "bad-key");
  assert.throws(() => openArchive(buffer, ""), (error) => error instanceof BackupError && error.code === "bad-key");
  assert.doesNotThrow(() => openArchive(buffer, key.toLowerCase().replaceAll("-", " ")), "key typing is forgiving");
});

test("tampering, truncation and foreign files are detected before anything is restored", () => {
  const source = tmp("backup-tamper");
  const key = generateBackupKey();
  seed(layoutIn(source));
  const { buffer } = createArchive(layoutIn(source), key, options);
  const flipped = Buffer.from(buffer);
  flipped[flipped.length - 20] ^= 0xff;
  assert.throws(() => openArchive(flipped, key), BackupError);
  assert.throws(() => openArchive(buffer.subarray(0, buffer.length - 40), key), BackupError);
  assert.throws(() => openArchive(Buffer.from("not a backup at all, just text"), key),
    (error) => error instanceof BackupError && error.code === "corrupt");
});

test("a backup from a newer format is refused and older ones are upgraded through migrations", () => {
  const source = tmp("backup-versions");
  const key = generateBackupKey();
  seed(layoutIn(source));
  const { buffer } = createArchive(layoutIn(source), key, options);
  assert.throws(() => openArchive(buffer, key, {}, 0),
    (error) => error instanceof BackupError && error.code === "unsupported-version" && /más nuevo/.test(error.message));
  // The format version is authenticated: editing it cannot downgrade the check.
  const edited = Buffer.from(buffer);
  edited[4] = 9;
  assert.throws(() => openArchive(edited, key), (error) => error instanceof BackupError && error.code === "unsupported-version");

  const calls: number[] = [];
  const upgrade: Migration = (document) => { calls.push(1); return document; };
  assert.doesNotThrow(() => openArchive(buffer, key, { 1: upgrade }, 2));
  assert.deepEqual(calls, [1]);
  assert.throws(() => openArchive(buffer, key, {}, 2),
    (error) => error instanceof BackupError && /migración/.test(error.message));
});

test("content is validated and restore replaces the data so it matches the backup exactly", () => {
  const source = tmp("backup-restore-source");
  const key = generateBackupKey();
  seed(layoutIn(source));
  const { buffer } = createArchive(layoutIn(source), key, options);

  const target = tmp("backup-restore-target");
  const layout = layoutIn(target);
  seed(layout);
  write(layout.reqsFile, "REQ000099\n");
  write(path.join(layout.artifactsDir, "monitor-results.json"), "[]");
  write(path.join(layout.artifactsDir, "stray-after-backup.json"), "{}");
  write(path.join(layout.authDir, "miasistencia.json.accounts", "c".repeat(64), "state.json"), "{}");
  write(path.join(layout.artifactsDir, "monitor.log"), "keep this log", 0o644);
  const { files } = openArchive(buffer, key);
  applyArchive(layout, files);
  assert.equal(fs.readFileSync(layout.reqsFile, "utf8"), "REQ000001\nREQ000002\n");
  assert.equal(fs.existsSync(path.join(layout.artifactsDir, "stray-after-backup.json")), false);
  assert.equal(fs.existsSync(path.join(layout.authDir, "miasistencia.json.accounts", "c".repeat(64), "state.json")), false);
  assert.equal(fs.readFileSync(path.join(layout.artifactsDir, "monitor.log"), "utf8"), "keep this log", "logs are never touched");

  // A syntactically valid archive with unusable content is refused.
  const bad = tmp("backup-bad");
  seed(layoutIn(bad));
  write(layoutIn(bad).reqsFile, "REQ000001\nnot-a-req\n");
  const invalid = createArchive(layoutIn(bad), key, options).buffer;
  assert.throws(() => openArchive(invalid, key), (error) => error instanceof BackupError && error.code === "invalid-content");
  write(layoutIn(bad).reqsFile, "REQ000001\n");
  write(layoutIn(bad).settingsFile, "[not an object]");
  assert.throws(() => openArchive(createArchive(layoutIn(bad), key, options).buffer, key),
    (error) => error instanceof BackupError && error.code === "invalid-content");
});

test("symbolic links are never followed and an empty data set is not a valid backup", () => {
  const source = tmp("backup-links");
  const key = generateBackupKey();
  const layout = layoutIn(source);
  seed(layout);
  const outside = tmp("backup-outside");
  write(path.join(outside, "secret.txt"), "outside secret");
  fs.symlinkSync(outside, path.join(layout.artifactsDir, "link"));
  const { buffer } = createArchive(layout, key, options);
  const { manifest } = openArchive(buffer, key);
  assert.equal(manifest.files.some(({ name }) => name.includes("link")), false);
  assert.equal(buffer.includes("outside secret"), false);
  const empty = tmp("backup-empty");
  assert.throws(() => openArchive(createArchive(layoutIn(empty), key, options).buffer, key),
    (error) => error instanceof BackupError && error.code === "invalid-content");
});
