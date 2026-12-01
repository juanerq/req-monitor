import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PortalLookupError, PortalRouting } from "../portal-routing.js";

const accounts = [
  { id: "legacy", username: "primary", file: "primary.json" },
  { id: "b".repeat(64), username: "secondary", file: "secondary.json" },
];

test("falls back after a miss, persists the account per REQ, and replaces it after expiry", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "portal-routing-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const legacy = path.join(root, "state.json");
  let routing = new PortalRouting(legacy);
  const attempts: string[] = [];
  assert.equal(await routing.search("REQ123", accounts, async (account) => {
    attempts.push(account.id);
    if (account === accounts[0]) throw new PortalLookupError("not-found", "Not found");
    return account.username;
  }), "secondary");
  assert.deepEqual(attempts, accounts.map((account) => account.id));
  routing = new PortalRouting(legacy);
  attempts.length = 0;
  assert.equal(await routing.search("REQ123", accounts, async (account) => {
    attempts.push(account.id);
    if (account === accounts[1]) throw new PortalLookupError("expired", "Session expired");
    return account.username;
  }), "primary");
  assert.deepEqual(attempts, accounts.map((account) => account.id).reverse());
  assert.equal(routing.preferred("REQ123"), "legacy");
  assert.equal(routing.preferred("REQ456"), null);
});

test("an unrelated portal failure is not retried and an all-account miss is not persisted", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "portal-routing-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const routing = new PortalRouting(path.join(root, "state.json"));
  let attempts = 0;
  await assert.rejects(routing.search("REQ123", accounts, async () => {
    attempts++;
    throw new Error("Extraction failed");
  }), /Extraction failed/);
  assert.equal(attempts, 1);
  await assert.rejects(routing.search("REQ123", accounts, async () => {
    throw new PortalLookupError("not-found", "Not found");
  }), /Not found/);
  assert.equal(routing.preferred("REQ123"), null);
});
