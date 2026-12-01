import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { DriveLink, GoogleDrive, type DriveStore } from "../backup-drive.ts";
import type { BackupConfig } from "../backup-service.ts";

type Settings = NonNullable<BackupConfig["drive"]>;

async function fakeGoogle() {
  const log: { method: string; url: string; auth?: string; body: string }[] = [];
  const files: { id: string; name: string; parents?: string[]; createdTime: number }[] = [];
  const state = { polls: 0, folderId: "folder-1", denyDevice: false, revoked: false, folderGone: false, accessTokens: 0 };
  let clock = 0;
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const raw = Buffer.concat(chunks);
      const url = new URL(request.url!, "http://fake");
      log.push({ method: request.method!, url: url.pathname + url.search, auth: request.headers.authorization, body: raw.toString("latin1") });
      const reply = (status: number, body: unknown) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(JSON.stringify(body)); };
      if (url.pathname === "/device/code") return reply(200, { device_code: "dev", user_code: "ABCD-EFGH", verification_url: "https://google.com/device", expires_in: 600, interval: 0 });
      if (url.pathname === "/token") {
        const form = new URLSearchParams(raw.toString());
        if (form.get("grant_type") === "refresh_token") {
          if (state.revoked) return reply(400, { error: "invalid_grant" });
          state.accessTokens++;
          return reply(200, { access_token: `access-${state.accessTokens}`, expires_in: 3600 });
        }
        if (state.denyDevice) return reply(403, { error: "access_denied" });
        return ++state.polls < 3 ? reply(428, { error: "authorization_pending" }) : reply(200, { refresh_token: "refresh-secret", access_token: "a" });
      }
      if (url.pathname === "/drive/v3/files" && request.method === "GET") {
        const q = url.searchParams.get("q") ?? "";
        if (q.includes("mimeType")) return reply(200, { files: [] });
        return reply(200, { files: [...files].sort((a, b) => b.createdTime - a.createdTime).map(({ id, name }) => ({ id, name })) });
      }
      if (url.pathname === "/drive/v3/files" && request.method === "POST") return reply(200, { id: state.folderId });
      if (url.pathname === "/upload/drive/v3/files") {
        if (state.folderGone) { state.folderGone = false; return reply(404, { error: { message: "File not found: folder" } }); }
        const name = /"name":"([^"]+)"/.exec(raw.toString("latin1"))![1];
        files.push({ id: `file-${files.length + 1}`, name, createdTime: ++clock });
        return reply(200, { id: `file-${files.length}` });
      }
      const del = /^\/drive\/v3\/files\/(.+)$/.exec(url.pathname);
      if (del && request.method === "DELETE") { files.splice(files.findIndex(({ id }) => id === del[1]), 1); response.writeHead(204); return response.end(); }
      return reply(404, { error: "unexpected" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env.GOOGLE_OAUTH_URL = base;
  process.env.GOOGLE_DRIVE_URL = base;
  return { log, files, state, close: () => server.close() };
}

function memoryStore(initial?: Settings): DriveStore & { value: () => Settings | undefined } {
  let value = initial;
  return { read: () => value, write: (next) => { value = next; }, value: () => value };
}

const waitFor = async (condition: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(condition(), "condition not reached in time");
};

test("connecting through the device flow stores a refresh token and nothing else sensitive in the state", async (t) => {
  const google = await fakeGoogle();
  t.after(() => google.close());
  const store = memoryStore({ clientId: "client", clientSecret: "client-secret" });
  const link = new DriveLink(store, 1);
  const started = await link.start();
  assert.deepEqual(started.status === "waiting" && [started.userCode, started.verificationUrl], ["ABCD-EFGH", "https://google.com/device"]);
  assert.equal(JSON.stringify(link.current()).includes('"dev"'), false, "the device code stays internal");
  assert.equal(link.connected(), false);
  await waitFor(() => link.connected());
  assert.equal(store.value()?.refreshToken, "refresh-secret");
  assert.equal(link.current().status, "idle");
  const scope = google.log.find(({ url }) => url === "/device/code")!.body;
  assert.match(decodeURIComponent(scope), /scope=https:\/\/www\.googleapis\.com\/auth\/drive\.file$/, "only the app's own files are requested");
  link.disconnect();
  assert.deepEqual(store.value(), { clientId: "client", clientSecret: "client-secret" });
  assert.equal(link.connected(), false);
});

test("a refused authorization and missing client settings are reported clearly", async (t) => {
  const google = await fakeGoogle();
  t.after(() => google.close());
  await assert.rejects(new DriveLink(memoryStore(), 1).start(), /Guardá primero/);
  google.state.denyDevice = true;
  const link = new DriveLink(memoryStore({ clientId: "client", clientSecret: "s" }), 1);
  await link.start();
  await waitFor(() => link.current().status === "error");
  assert.deepEqual(link.current(), { status: "error", message: "Rechazaste el acceso en Google" });
});

test("uploads go to an app-created folder, reuse the token and keep only the newest copies", async (t) => {
  const google = await fakeGoogle();
  t.after(() => google.close());
  const store = memoryStore({ clientId: "client", clientSecret: "s", refreshToken: "refresh-secret" });
  const drive = new GoogleDrive(store);
  for (let i = 1; i <= 4; i++) await drive.upload(`req-monitor-2026120${i}T100000-aaaa-manual.rmbk`, Buffer.from(`ENCRYPTED-${i}`));
  assert.equal(store.value()?.folderId, "folder-1", "the folder is created once and remembered");
  assert.equal(google.state.accessTokens, 1, "the access token is reused");
  const upload = google.log.find(({ url }) => url.startsWith("/upload"))!;
  assert.equal(upload.auth, "Bearer access-1");
  assert.match(upload.body, /"parents":\["folder-1"\]/);
  assert.match(upload.body, /ENCRYPTED-1/);
  await drive.prune(2);
  assert.deepEqual(google.files.map(({ name }) => name).sort(), [
    "req-monitor-20261203T100000-aaaa-manual.rmbk", "req-monitor-20261204T100000-aaaa-manual.rmbk",
  ], "the two newest remain");
  assert.equal(google.files.length, 2);
});

test("a folder removed from Drive is recreated and a revoked grant asks to reconnect", async (t) => {
  const google = await fakeGoogle();
  t.after(() => google.close());
  const store = memoryStore({ clientId: "client", clientSecret: "s", refreshToken: "refresh-secret", folderId: "stale-folder" });
  const drive = new GoogleDrive(store);
  google.state.folderGone = true;
  await drive.upload("req-monitor-20261201T100000-aaaa-manual.rmbk", Buffer.from("x"));
  assert.equal(store.value()?.folderId, "folder-1");
  assert.equal(google.files.length, 1);

  google.state.revoked = true;
  const revoked = new GoogleDrive(store);
  await assert.rejects(revoked.upload("req-monitor-20261201T100001-aaaa-manual.rmbk", Buffer.from("x")), /volvé a conectar/);
  await assert.rejects(new GoogleDrive(memoryStore()).upload("a", Buffer.from("x")), /no está conectado/);
});
