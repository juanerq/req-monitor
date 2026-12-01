import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { chromium, type Page } from "playwright";

const assets: Record<string, string> = { "/": "web/index.html", "/app.js": "dist/app.js",
  "/styles.css": "web/styles.css", "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" };

type Entry = { id: string; createdAt: string; kind: string; status: string; file: string | null; bytes: number; files: number;
  remote: string; downloadable: boolean; error?: string };

function fakeBackupServer() {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const state = {
    history: [] as Entry[],
    settings: { schedule: { enabled: false, everyHours: 24 }, retention: { keep: 7 } },
    key: { configured: false, acknowledged: false },
    drive: { clientId: "", secretSaved: false, connected: false, link: { status: "idle" } as Record<string, unknown> },
    runDelay: null as Promise<void> | null, failRun: false, failRestore: false,
  };
  const payload = () => ({ ...state, lastSuccess: state.history.find(({ status }) => status === "ok") ?? null,
    nextDue: state.settings.schedule.enabled ? new Date(Date.now() + 3_600_000).toISOString() : null });
  return { calls, state, payload };
}

async function open(page: Page, server: ReturnType<typeof fakeBackupServer>) {
  await page.route("http://grid.local/**", async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname === "/api/dashboard") return route.fulfill({ json: { reqs: ["REQ001"], results: [{ req: "REQ001", status: "En curso" }],
      monitor: { running: false }, auth: {}, schedule: { allowed: true } } });
    if (pathname.startsWith("/api/backups")) {
      const body = request.postDataJSON?.() ?? null;
      server.calls.push({ method: request.method(), path: pathname, body });
      const { state } = server;
      if (pathname === "/api/backups/run") {
        await state.runDelay;
        if (state.failRun) return route.fulfill({ status: 500, json: { error: "No hay datos para respaldar todavía" } });
        state.history.unshift({ id: `b${state.history.length + 1}`, createdAt: new Date().toISOString(), kind: "manual", status: "ok",
          file: "x.rmbk", bytes: 20_480, files: 4, remote: "off", downloadable: true });
      } else if (pathname === "/api/backups/settings") Object.assign(state.settings, body);
      else if (pathname === "/api/backups/key/reveal") return route.fulfill({ json: { key: "ABCD-EFGH-IJKL-MNOP-QRST-UVWX-2345-6723" } });
      else if (pathname === "/api/backups/key/acknowledge") state.key = { configured: true, acknowledged: true };
      else if (pathname === "/api/backups/drive-client") Object.assign(state.drive, { clientId: (body as { clientId: string }).clientId, secretSaved: true });
      else if (pathname === "/api/backups/drive/connect") state.drive.link = { status: "waiting", userCode: "WXYZ-1234", verificationUrl: "https://www.google.com/device" };
      else if (/restore$/.test(pathname)) {
        if (state.failRestore) return route.fulfill({ status: 400, json: { error: "Clave incorrecta o copia dañada" } });
        return route.fulfill({ json: { restored: "b1", preventive: { createdAt: new Date().toISOString() }, ...server.payload() } });
      }
      return route.fulfill({ json: { ...server.payload(), error: undefined } });
    }
    const file = assets[pathname];
    return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
      pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404, body: "" });
  });
  await page.goto("http://grid.local/");
  await page.getByRole("button", { name: "Configuración", exact: true }).click();
  await page.getByRole("tab", { name: /Copias de seguridad/ }).click();
  await page.locator("#settings-panel-backups").waitFor();
}

test("the backups dialog shows the last success, creates copies once and reports errors", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const server = fakeBackupServer();
    let release!: () => void;
    server.state.runDelay = new Promise<void>((resolve) => { release = resolve; });
    await open(page, server);
    await page.getByText("Aún no hay copias", { exact: true }).waitFor();
    assert.equal(await page.locator("#backup-auto-summary").innerText(), "○ Desactivadas");
    assert.equal(await page.locator("#backup-destination").innerText(), "Solo este servidor");

    const run = page.locator("#backup-run");
    await run.click();
    assert.equal(await run.getAttribute("aria-busy"), "true");
    assert.equal(await run.isDisabled(), true, "a second click cannot start another copy");
    await run.click({ force: true, trial: true }).catch(() => undefined);
    release();
    await page.waitForFunction(() => document.querySelector("#backup-last")?.textContent !== "Aún no hay copias");
    assert.equal(server.calls.filter(({ path }) => path === "/api/backups/run").length, 1);
    assert.equal(await run.getAttribute("aria-busy"), "false");
    const row = page.locator("#backup-history li").first();
    assert.match(await row.innerText(), /Manual · ✓ Correcta · 20 KB/);
    assert.match(await row.getByRole("link", { name: /Descargar la copia/ }).getAttribute("href") ?? "", /^\/api\/backups\/b1\/download$/);

    server.state.failRun = true;
    await run.click();
    await page.locator("#backup-message.error").waitFor();
    assert.match(await page.locator("#backup-message").innerText(), /No hay datos para respaldar/);
    assert.equal(await run.getAttribute("aria-busy"), "false", "an error never leaves the loading state on");
    assert.equal(await run.isDisabled(), false);
  } finally {
    await browser.close();
  }
});

test("schedule changes stay pending until saved and are protected from being lost", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const server = fakeBackupServer();
    await open(page, server);
    const savebar = page.locator("#settings-savebar");
    assert.equal(await savebar.isHidden(), true);
    await page.locator("#backup-auto").check();
    await page.locator("#backup-hours").selectOption("12");
    await page.locator("#backup-keep").fill("3");
    await savebar.waitFor();
    assert.match(await savebar.innerText(), /Cambios en las copias sin guardar/);
    assert.equal(server.calls.some(({ path }) => path === "/api/backups/settings"), false, "nothing is saved before confirming");

    await page.getByRole("tab", { name: /Monitoreo/ }).click();
    assert.equal(await page.getByRole("tab", { name: /Copias de seguridad/ }).getAttribute("aria-selected"), "true", "leaving is blocked");
    assert.match(await savebar.innerText(), /Guarda o descarta los cambios para continuar/);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#settings-dialog").isVisible(), true, "Escape does not close the window with pending changes");
    await page.getByRole("button", { name: "Descartar" }).click();
    await savebar.waitFor({ state: "hidden" });
    assert.equal(await page.locator("#backup-auto").isChecked(), false, "discarding restores the saved value");

    await page.locator("#backup-auto").check();
    await page.locator("#backup-hours").selectOption("12");
    await page.locator("#backup-keep").fill("3");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await page.getByText("Configuración guardada.").waitFor();
    assert.deepEqual(server.calls.find(({ path }) => path === "/api/backups/settings")?.body,
      { schedule: { enabled: true, everyHours: 12 }, retention: { keep: 3 } });
    await savebar.waitFor({ state: "hidden" });
    assert.match(await page.locator("#backup-next").innerText(), /Próxima: /);
    assert.match(await page.getByRole("tab", { name: /Copias de seguridad/ }).innerText(), /Automáticas · cada 12 horas/);
  } finally {
    await browser.close();
  }
});

test("the recovery key is hidden until requested and its warning clears once confirmed", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const server = fakeBackupServer();
    server.state.key = { configured: true, acknowledged: false };
    await open(page, server);
    await page.locator("#backup-key-callout").waitFor();
    await page.getByRole("button", { name: "Ver clave" }).click();
    const reveal = page.locator("#backup-key-reveal");
    assert.equal(await page.locator("#backup-key-value").innerText(), "");
    await reveal.click();
    await page.locator("#backup-key-value").getByText("ABCD-EFGH-IJKL-MNOP-QRST-UVWX-2345-6723").waitFor();
    assert.equal(await reveal.getAttribute("aria-expanded"), "true");
    await reveal.click();
    assert.equal(await page.locator("#backup-key-value").innerText(), "", "hiding the key removes it from the page");
    await reveal.click();
    await page.getByRole("button", { name: "Ya la guardé" }).click();
    await page.locator("#backup-key-box").waitFor({ state: "hidden" });
    await page.locator("#backup-key-callout").waitFor({ state: "hidden" });
    assert.doesNotMatch(await page.locator("#backup-key-note").innerText(), /Guarda esta clave fuera/);
  } finally {
    await browser.close();
  }
});

test("Google Drive is optional, shows the authorization code and can be disconnected", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const server = fakeBackupServer();
    await open(page, server);
    await page.locator("#backup-drive-section > summary").click();
    assert.equal(await page.locator("#drive-status").innerText(), "No conectado");
    assert.equal(await page.locator("#drive-disconnect").isHidden(), true);
    await page.locator("#drive-client-id").fill("1234567890-abc.apps.googleusercontent.com");
    await page.locator("#drive-client-secret").fill("GOCSPX-secret");
    await page.locator("#drive-connect").click();
    await page.locator("#drive-code-value").getByText("WXYZ-1234").waitFor();
    assert.equal(await page.locator("#drive-code-link").getAttribute("href"), "https://www.google.com/device");
    assert.equal(await page.locator("#drive-code-link").getAttribute("rel"), "noopener noreferrer");
    assert.equal(await page.locator("#drive-client-secret").inputValue(), "", "the secret is cleared from the form after saving");
    assert.deepEqual(server.calls.filter(({ path }) => path.startsWith("/api/backups/drive")).map(({ path }) => path),
      ["/api/backups/drive-client", "/api/backups/drive/connect"]);
    server.state.drive.connected = true;
    server.state.drive.link = { status: "idle" };
    await page.locator("#backup-run").click();
    await page.getByText("Conectado: cada copia también se sube a tu Drive.").waitFor();
    assert.equal(await page.locator("#backup-destination").innerText(), "Este servidor y Google Drive");
    assert.equal(await page.locator("#drive-connect").isHidden(), true);
    await page.locator("#drive-disconnect").click();
  } finally {
    await browser.close();
  }
});

test("restoring asks for confirmation, sends it with the key and shows server errors", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const server = fakeBackupServer();
    server.state.history.push({ id: "b1", createdAt: "2026-12-01T15:00:00.000Z", kind: "manual", status: "ok", file: "x.rmbk",
      bytes: 2048, files: 4, remote: "ok", downloadable: true });
    server.state.history.push({ id: "b0", createdAt: "2026-11-30T15:00:00.000Z", kind: "scheduled", status: "partial", file: "y.rmbk",
      bytes: 2048, files: 4, remote: "error", downloadable: true, error: "No se pudo subir a Google Drive: sin conexión" });
    await open(page, server);
    assert.match(await page.locator('[data-backup-id="b0"]').innerText(), /Automática · ⚠ Solo local[\s\S]*sin conexión/);
    const trigger = page.getByRole("button", { name: /Restaurar la copia del/ }).first();
    await trigger.click();
    const panel = page.locator("#backup-restore-panel");
    await panel.waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 1, "restoring opens no extra window");
    assert.match(await panel.innerText(), /Antes se guarda una copia preventiva/);
    assert.equal(server.calls.some(({ path }) => path.endsWith("/restore")), false, "nothing is restored before confirming");

    server.state.failRestore = true;
    await panel.getByLabel(/Clave/).fill("WRONG-KEY-WRONG-KEY");
    await panel.getByRole("button", { name: "Restaurar", exact: true }).click();
    await panel.getByText("Clave incorrecta o copia dañada").waitFor();
    assert.equal(await panel.isVisible(), true, "a failed restore keeps the panel open to correct the key");

    server.state.failRestore = false;
    await panel.getByRole("button", { name: "Restaurar", exact: true }).click();
    await panel.waitFor({ state: "hidden" });
    await page.getByText(/Restauración completa\. La copia preventiva/).waitFor();
    const restores = server.calls.filter(({ path }) => path.endsWith("/restore"));
    assert.deepEqual(restores.at(-1)?.body, { confirm: true, key: "WRONG-KEY-WRONG-KEY" });

    await trigger.click();
    await panel.getByRole("button", { name: "Cancelar" }).click();
    await panel.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Restaurar", "focus returns to the row that opened it");
    assert.equal(server.calls.filter(({ path }) => path.endsWith("/restore")).length, restores.length);
  } finally {
    await browser.close();
  }
});
