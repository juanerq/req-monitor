import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { listPortalAccounts, savePortalAccount } from "../portal-accounts.js";

test("saves separate private portal accounts and renews only the matching one", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "portal-accounts-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const legacy = path.join(root, "miasistencia.json");
  const context = (marker: string) => ({ storageState: async () => ({ cookies: [], origins: [], marker }) });
  assert.deepEqual(listPortalAccounts(legacy), []);
  await savePortalAccount(context("one"), "alice", legacy);
  await savePortalAccount(context("two"), "bob", legacy);
  const accounts = listPortalAccounts(legacy);
  assert.deepEqual(accounts.map(({ username }) => username).sort(), ["alice", "bob"]);
  const [alice, bob] = ["alice", "bob"].map((name) => accounts.find((account) => account.username === name)!);
  assert.notEqual(alice.file, bob.file);
  assert.equal((await fs.stat(alice.file)).mode & 0o777, 0o600);
  assert.equal((await fs.stat(path.dirname(alice.file))).mode & 0o777, 0o700);
  const before = await fs.readFile(bob.file, "utf8");
  await savePortalAccount(context("renewed"), "alice", legacy);
  assert.equal((await fs.readFile(alice.file, "utf8")).includes("renewed"), true);
  assert.equal(await fs.readFile(bob.file, "utf8"), before);
});

test("legacy portal state remains the default and is renewed without duplicate accounts", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "portal-legacy-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const legacy = path.join(root, "miasistencia.json");
  const context = { storageState: async () => ({ cookies: [], origins: [] }) };
  const { saveAuthSession } = await import("../auth-session.js");
  await saveAuthSession(context, "primary", legacy);
  assert.deepEqual(listPortalAccounts(legacy), [{ id: "legacy", username: "primary", file: legacy }]);
  await savePortalAccount(context, "primary", legacy);
  assert.deepEqual(listPortalAccounts(legacy), [{ id: "legacy", username: "primary", file: legacy }]);
});
