import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { chromium, type Page } from "playwright";

async function closeAdvanced(page: Page) {
  if ((await page.locator("#advanced-filters").getAttribute("open")) !== null) await page.locator("#advanced-filters > summary").click();
}

async function openAdvanced(page: Page) {
  if ((await page.locator("#advanced-filters").getAttribute("open")) === null) await page.locator("#advanced-filters > summary").click();
}

test("typographic hierarchy and REQ details reflow across desktop, tablet and touch widths", async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, hasTouch: true });
    const page = await context.newPage();
    await page.addInitScript("globalThis.__name = (target) => target");
    const req = "REQ000008122135";
    const service = `MS${"LongServiceName".repeat(7)}`;
    const reviewer = "Reviewer with an intentionally long name";
    const filename = `Attachment-${"LongFilename".repeat(12)}.zip`;
    const link = `https://example.test/${"long-link".repeat(22)}`;
    const comment = { author: reviewer, date: "24/11/2026, 2:33 p. m.", isResponse: true,
      text: `First paragraph for review.\n\nSecond paragraph with ${link}`,
      attachments: [{ name: filename, url: "https://example.test/file.zip" }] };
    const results = Array.from({ length: 26 }, (_, i) => ({
      req: i === 0 ? req : `REQ${i + 100000000000}`, microservices: [i === 0 ? service : `Service${i}`],
      projectName: "Application project", status: "Pendiente", conversationStatus: "Pendiente de respuesta",
      checkedAt: new Date().toISOString(), sentAt: "24/11/2026, 2:00 p. m.",
      activeDeadline: { dueAt: new Date(Date.now() + (i % 2 ? -1 : 1) * 3600000).toISOString() },
      latestOperationsComment: comment, comments: [comment],
    }));
    const assets: Record<string, string> = { "/": "web/index.html", "/app.js": "dist/app.js",
      "/styles.css": "web/styles.css", "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" };
    await page.route("http://grid.local/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/dashboard") return route.fulfill({ json: { reqs: results.map((row) => row.req),
        results, monitor: { running: false }, auth: {}, schedule: { allowed: true } } });
      const file = assets[pathname];
      return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
        pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://grid.local/");
    await page.keyboard.press("Tab");
    assert.equal(await page.locator(".skip-link").evaluate((el) => el === document.activeElement), true);
    await page.keyboard.press("Enter");
    assert.equal(await page.locator("main").evaluate((el) => el === document.activeElement), true);
    const detail = page.getByRole("button", { name: `Ver detalles de ${req}` });
    await page.locator("#filter-search").fill(req);
    await detail.waitFor({ timeout: 4000 });
    const dialog = page.getByRole("dialog", { name: "Información de la REQ" });
    const fits = (el: Element) => el.scrollWidth <= el.clientWidth + 1;
    const contrast = await page.evaluate(() => {
      const css = getComputedStyle(document.documentElement);
      const luminance = (token: string) => {
        const value = css.getPropertyValue(`--${token}`).trim().replace("#", "");
        assertHex(value);
        const [r, g, b] = (value.length === 3 ? value.replace(/./g, "$&$&") : value).match(/../g)!
          .map((channel) => parseInt(channel, 16) / 255)
          .map((channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
        return .2126 * r + .7152 * g + .0722 * b;
      };
      function assertHex(value: string) {
        if (!/^(?:[\da-f]{3}|[\da-f]{6})$/i.test(value)) throw new Error(`Invalid color: ${value}`);
      }
      const ratio = (fg: string, bg: string) => {
        const a = luminance(fg);
        const b = luminance(bg);
        return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      };
      return Math.min(ratio("on-primary", "primary"), ...["text", "muted", "accent", "info", "warning", "danger", "success"]
        .flatMap((fg) => ["bg", "surface", "surface-raised", "hover", "selected"].map((bg) => ratio(fg, bg))));
    });
    assert.ok(contrast >= 4.5, `representative dark theme text contrast: ${contrast}`);
    for (const [width, height] of [[320, 568], [360, 800], [390, 844], [430, 932], [768, 1024],
      [1024, 768], [1366, 768], [1920, 1080], [2560, 1440], [1093, 614], [910, 512], [683, 384]]) {
      await page.setViewportSize({ width, height });
      assert.ok(await page.locator("html").evaluate(fits), `page reflow at ${width}px`);
      if (width <= 960) await page.locator(".compact-row-meta").first().waitFor();
    }
    await page.setViewportSize({ width: 320, height: 568 });
    assert.ok((await detail.boundingBox())!.height >= 44, "touch details target");
    assert.match(await page.locator(".compact-row-meta").first().innerText(), /Te toca responder[\s\S]*Pendiente[\s\S]*Vence/);
    await detail.tap();
    assert.equal(Math.round((await dialog.boundingBox())!.width), 320);
    assert.ok(await dialog.evaluate(fits));
    const size = (selector: string) => dialog.locator(selector).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    assert.equal(await size(".details-intro .req-number"), await size(".details-intro h3"));
    assert.ok(await size(".details-intro .req-number") >= 18);
    assert.ok(await size(".details-badges .badge") >= 14);
    assert.ok(await size(".conversation-entry p") >= 15);
    assert.ok(await size(".conversation-entry-header strong") > await size(".conversation-entry-header time"));
    const paragraph = dialog.locator(".conversation-entry p").first();
    const ratio = await paragraph.evaluate((el) => {
      const style = getComputedStyle(el);
      return parseFloat(style.lineHeight) / parseFloat(style.fontSize);
    });
    assert.ok(ratio >= 1.5 && ratio <= 1.65);
    assert.equal(await paragraph.getByRole("link").getAttribute("href"), link);
    assert.equal(await dialog.locator(".conversation-files .file-details strong").textContent(), filename);
    assert.ok(await dialog.locator(".conversation-entry").evaluate(fits));
    await page.setViewportSize({ width: 1024, height: 768 });
    assert.ok((await dialog.boundingBox())!.width < 1024, "tablet landscape keeps an overlay");
    assert.ok(await dialog.evaluate(fits));
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(Math.round((await dialog.boundingBox())!.width), 390);
    await page.keyboard.press("Escape");
    assert.equal(await dialog.isVisible(), false);
    assert.equal(await page.locator("#filter-search").inputValue(), req);
    assert.ok(await detail.evaluate((el) => el === document.activeElement));
  } finally {
    await browser.close();
  }
});

test("portal accounts list saved sessions and separate adding from renewal", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    let accounts = ["first.user", "second.user"];
    const saves: unknown[] = [];
    const assets: Record<string, string> = { "/": "web/index.html", "/app.js": "dist/app.js",
      "/styles.css": "web/styles.css", "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" };
    await page.route("http://grid.local/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/dashboard") return route.fulfill({ json: {
        reqs: [], results: [], monitor: { running: false }, auth: { localSessionAvailable: true, username: accounts[0], accounts },
      } });
      if (pathname === "/api/auth/renew") {
        const body = route.request().postDataJSON();
        saves.push(body);
        accounts = [...new Set([...accounts, body.username])];
        return route.fulfill({ json: { authenticated: true } });
      }
      const file = assets[pathname];
      return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
        pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404 });
    });
    await page.goto("http://grid.local/");
    const toggle = page.getByRole("button", { name: "Cuentas", exact: true });
    const overview = page.locator("#credentials-dialog");
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator("#auth-status").count(), 0, "no permanent session summary under the button");
    await toggle.click();
    await overview.waitFor();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    assert.deepEqual(await overview.locator("h2").allInnerTexts(), ["Cuentas"]);
    assert.equal(await overview.getByRole("button", { name: "Cerrar" }).count(), 0);
    assert.match(await overview.innerText(), /first\.user[\s\S]*second\.user/);
    assert.doesNotMatch(await overview.innerText(), /Se guardaron estas sesiones|activa|vigente/i);
    const box = await overview.boundingBox();
    const anchor = await toggle.boundingBox();
    assert.ok(box && anchor && box.y >= anchor.y + anchor.height - 1 && box.x >= 0 && box.x + box.width <= 1280 + 1,
      "the menu opens right below its button and stays on screen");
    await page.keyboard.press("Escape");
    await overview.waitFor({ state: "hidden" });
    await toggle.click();
    await overview.waitFor();
    await page.mouse.click(5, 400);
    await overview.waitFor({ state: "hidden" });
    await toggle.click();
    await overview.waitFor();
    await toggle.click();
    await overview.waitFor({ state: "hidden" });

    await toggle.click();
    await overview.getByRole("button", { name: "Renovar sesión de second.user" }).click();
    await overview.waitFor({ state: "hidden" });
    const editor = page.locator("#portal-account-editor");
    const user = editor.getByLabel("Usuario");
    const password = editor.getByLabel("Contraseña");
    assert.equal(await user.inputValue(), "second.user");
    assert.equal(await user.isEditable(), false);
    assert.equal(await password.inputValue(), "");
    await password.fill("synthetic renewal");
    await editor.getByRole("button", { name: "Guardar sesión" }).click();
    await editor.waitFor({ state: "hidden" });
    await toggle.click();
    assert.equal(await overview.getByText("Sesión guardada", { exact: true }).count(), 2);
    await overview.getByRole("button", { name: "Agregar cuenta" }).click();
    assert.equal(await user.inputValue(), "");
    assert.equal(await user.isEditable(), true);
    assert.equal(await password.inputValue(), "");
    await user.fill("third.user");
    await password.fill("synthetic addition");
    await editor.getByRole("button", { name: "Guardar sesión" }).click();
    await editor.waitFor({ state: "hidden" });
    await toggle.click();
    await overview.getByRole("button", { name: "Renovar sesión de third.user" }).waitFor();
    assert.deepEqual(saves, [
      { username: "second.user", password: "synthetic renewal" },
      { username: "third.user", password: "synthetic addition" },
    ]);
  } finally {
    await browser.close();
  }
});

test("Teams settings list destinations masked and let you add, edit, reveal and delete them", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const calls: { method: string; body: unknown }[] = [];
    const savedUrl = "https://team.webhook.office.com/current?sig=mock-secret";
    let destinations = [{ host: "team.webhook.office.com" }];
    let revealRequests = 0;
    await page.route("http://grid.local/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/dashboard") return route.fulfill({ json: {
        reqs: [], results: [], monitor: { running: false }, auth: {}, schedule: { allowed: true },
        settings: { teamsWebhook: { count: destinations.length, destinations } },
      } });
      if (pathname === "/api/settings/teams-webhook") {
        const body = route.request().postDataJSON() as { slot: number | string };
        calls.push({ method: route.request().method(), body });
        if (route.request().method() === "DELETE") destinations = destinations.filter((_, index) => index !== body.slot);
        else if (body.slot === "append") destinations = [...destinations, { host: "new.webhook.office.com" }];
        return route.fulfill({ json: { teamsWebhook: { count: destinations.length, destinations } } });
      }
      if (pathname === "/api/settings/teams-webhook/reveal") {
        assert.equal(route.request().method(), "POST");
        revealRequests++;
        return route.fulfill({ json: { urls: [savedUrl] } });
      }
      const file = ({ "/": "web/index.html", "/app.js": "dist/app.js", "/styles.css": "web/styles.css",
        "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" } as Record<string, string>)[pathname];
      return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
        pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://grid.local/");
    await page.getByRole("button", { name: "Configuración", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Configuración", exact: true });
    await dialog.getByRole("tab", { name: /Notificaciones/ }).click();
    await dialog.getByText("1 de 10 destinos configurados").waitFor();
    assert.match(await dialog.getByRole("tab", { name: /Notificaciones/ }).innerText(), /1 destino/);
    const row = dialog.locator('#teams-list li[data-slot="0"]');
    assert.match(await row.innerText(), /Destino 1[\s\S]*team\.webhook\.office\.com[\s\S]*Configurado/);
    assert.equal(await dialog.getByText(savedUrl, { exact: true }).count(), 0, "the full URL is hidden by default");
    assert.equal(revealRequests, 0);
    await row.getByRole("button", { name: "Mostrar la URL de destino 1" }).click();
    await dialog.getByText(savedUrl, { exact: true }).waitFor();
    assert.equal(revealRequests, 1);
    await row.getByRole("button", { name: "Ocultar la URL de destino 1" }).click();
    assert.equal(await dialog.getByText(savedUrl, { exact: true }).count(), 0);
    await row.getByRole("button", { name: "Mostrar la URL de destino 1" }).click();
    await dialog.getByText(savedUrl, { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Cerrar configuración" }).click();
    await page.getByRole("button", { name: "Configuración", exact: true }).click();
    await dialog.getByRole("tab", { name: /Notificaciones/ }).click();
    assert.equal(await dialog.getByText(savedUrl, { exact: true }).count(), 0, "revealed URLs are hidden again after closing");

    await dialog.getByRole("button", { name: "Agregar destino" }).click();
    const input = dialog.getByLabel("URL del webhook");
    assert.equal(await input.getAttribute("type"), "password");
    await dialog.getByRole("button", { name: "Guardar destino" }).click();
    await dialog.getByText("Pega la URL del webhook para guardar el destino").waitFor();
    const url = "https://team.webhook.office.com/new?sig=mock-token";
    await input.fill(url);
    await dialog.getByRole("tab", { name: "Monitoreo" }).click({ trial: true }).catch(() => undefined);
    await dialog.getByRole("tab", { name: /Monitoreo/ }).click();
    await dialog.getByText("Guarda o cancela este destino para continuar").waitFor();
    assert.equal(await dialog.getByRole("tab", { name: /Notificaciones/ }).getAttribute("aria-selected"), "true", "pending changes block leaving");
    await dialog.getByRole("button", { name: "Guardar destino" }).click();
    await dialog.getByText("2 de 10 destinos configurados").waitFor();
    await page.getByText("Destino de Teams guardado", { exact: true }).waitFor();

    await dialog.getByRole("button", { name: "Editar destino 1" }).click();
    await dialog.getByRole("heading", { name: "Editar destino 1" }).waitFor();
    const replacement = "https://team.webhook.office.com/replacement?sig=mock-token";
    await input.fill(replacement);
    await dialog.getByRole("button", { name: "Guardar destino" }).click();
    await dialog.locator("#teams-settings-form").waitFor({ state: "hidden" });

    await dialog.getByRole("button", { name: "Eliminar destino 2" }).click();
    await dialog.getByText("¿Eliminar este destino?").waitFor();
    await dialog.getByRole("button", { name: "Cancelar la eliminación de destino 2" }).click();
    assert.equal(calls.filter(({ method }) => method === "DELETE").length, 0, "nothing is deleted without confirming");
    await dialog.getByRole("button", { name: "Eliminar destino 2" }).click();
    await dialog.getByRole("button", { name: "Confirmar eliminación de destino 2" }).click();
    await dialog.getByText("1 de 10 destinos configurados").waitFor();
    assert.deepEqual(calls, [
      { method: "PUT", body: { slot: "append", url } },
      { method: "PUT", body: { slot: 0, url: replacement } },
      { method: "DELETE", body: { slot: 1 } },
    ]);
    await dialog.getByRole("button", { name: "Eliminar destino 1" }).click();
    await dialog.getByRole("button", { name: "Confirmar eliminación de destino 1" }).click();
    await dialog.getByText(/Pendiente de configurar/).waitFor();
    assert.match(await dialog.getByRole("tab", { name: /Notificaciones/ }).innerText(), /Sin configurar/);
  } finally {
    await browser.close();
  }
});


test("the dashboard defaults to the newest created REQ for each microservice and request type", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const results = [
      { req: "REQ101", microservices: ["Payments"], requestDetails: { requestType: "SSD" }, sentAt: "4/11/2026, 4:30 p. m." },
      { req: "REQ102", microservices: ["payments", "shipping"], requestDetails: { requestType: "ssd" }, sentAt: "5/11/2026, 4:30 p. m." },
      { req: "REQ103", microservices: ["shipping"], requestDetails: { requestType: "SSD" }, sentAt: "6/11/2026, 4:30 p. m." },
      { req: "REQ104", microservices: ["payments"], requestDetails: { requestType: "SSD" } },
      { req: "REQ105", microservices: [] },
      { req: "REQ106", microservices: ["payments"], requestDetails: { requestType: "Análisis estático" }, sentAt: "3/11/2026, 4:30 p. m." },
      { req: "REQ107", microservices: ["payments"], sentAt: "2/11/2026, 4:30 p. m." },
    ];
    await page.route("http://grid.local/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/dashboard") return route.fulfill({ json: {
        reqs: results.map(({ req }) => req), results, monitor: { running: false }, auth: {}, schedule: { allowed: true },
      } });
      const file = ({ "/": "web/index.html", "/app.js": "dist/app.js", "/styles.css": "web/styles.css",
        "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" } as Record<string, string>)[pathname];
      return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
        pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://grid.local/");
    const latest = page.getByRole("checkbox", { name: "Solo la última REQ por microservicio y tipo", exact: true });
    assert.equal(await latest.isVisible(), false);
    await page.locator("#advanced-filters > summary").click();
    await latest.waitFor({ timeout: 2000 });
    assert.equal(await latest.isChecked(), true);
    const visibleReqs = () => page.locator("#req-grid .req-copy").allTextContents().then((reqs) => reqs.sort());
    await page.getByRole("button", { name: "Quitar filtro: Fecha de revisión" }).click();
    await page.getByText(/^Mostrando 6 de 7(?!\d)/).waitFor({ timeout: 2000 });
    assert.deepEqual(await visibleReqs(), ["REQ102", "REQ103", "REQ104", "REQ105", "REQ106", "REQ107"]);
    await openAdvanced(page);
    await latest.uncheck();
    await page.getByText(/^Mostrando 7 de 7(?!\d)/).waitFor();
    assert.deepEqual(await visibleReqs(), ["REQ101", "REQ102", "REQ103", "REQ104", "REQ105", "REQ106", "REQ107"]);
    await openAdvanced(page);
    await latest.check();
    await page.getByText(/^Mostrando 6 de 7(?!\d)/).waitFor();
  } finally {
    await browser.close();
  }
});

test("dashboard filters, date ordering and blocked visibility preserve monitored REQs", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.clock.install({ time: new Date("2026-11-14T03:30:00Z") }); // November 13 in Bogotá.
    const reqs = ["REQ101", "REQ102", "REQ103"];
    const results = [
      { req: "REQ101", projectName: "Alpha", microservices: ["payments"], status: "Pending", requestDetails: { requestType: "Static" }, sentAt: "4/11/2026, 4:30 p. m.", checkedAt: "2026-11-12T12:00:00Z", requester: "Ana", comments: [{ author: "Ana", date: "4/11/2026, 3:00 p. m.", isResponse: false }], activeDeadline: { dueAt: "2026-11-15T12:00:00Z" }, conversationStatus: "Pendiente de respuesta" },
      { req: "REQ102", projectName: "Beta", microservices: ["shipping"], status: "Completed", requestDetails: { requestType: "Validation" }, sentAt: "5/11/2026, 4:30 p. m.", checkedAt: "2026-11-13T12:00:00Z", latestOperationsComment: { author: "Ops", date: "12/11/2026, 2:00 p. m.", text: "Respuesta" }, activeDeadline: { dueAt: "2026-11-25T12:00:00Z" }, conversationStatus: "Finalizada" },
      { req: "REQ103", projectName: null, microservices: ["payments", "analytics"], status: "Pending", requestDetails: { requestType: "Static" }, sentAt: "6/11/2026, 4:30 p. m.", checkedAt: "2026-11-14T02:30:00Z" }, // Still November 13 in Bogotá.
    ];
    await page.route("http://grid.local/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/dashboard") return route.fulfill({ json: {
        reqs, results, lockedReqs: ["REQ102"], monitor: { running: false }, auth: {}, schedule: { allowed: true },
      } });
      const file = ({ "/": "web/index.html", "/app.js": "dist/app.js", "/styles.css": "web/styles.css",
        "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" } as Record<string, string>)[pathname];
      return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
        pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://grid.local/");
    const rows = page.locator("#req-grid .ag-center-cols-container .ag-row:visible");
    const firstRow = page.locator('#req-grid .ag-center-cols-container .ag-row[row-index="0"]');
    assert.equal(await page.locator("body").evaluate((el) => getComputedStyle(el).fontSize), "15px");
    assert.equal(await page.locator("#req-grid .ag-header-cell-text").first().evaluate((el) => getComputedStyle(el).fontSize), "14px");
    assert.equal(await page.locator("#req-grid .req-id-line .req-number").first().evaluate((el) => getComputedStyle(el).fontSize), "15px");
    assert.equal(await page.locator("#filter-blocked").inputValue(), "all");
    assert.equal(await page.locator("#filter-reviewed-date").inputValue(), "2026-11-13");
    assert.equal(await page.locator("#filter-created-date").inputValue(), "");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("2 de 3"));
    assert.match(await rows.allInnerTexts().then((text) => text.join(" ")), /REQ102/);
    assert.doesNotMatch(await rows.allInnerTexts().then((text) => text.join(" ")), /REQ101/);
    await page.clock.fastForward("24:00:00");
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#filter-reviewed-date")?.value === "2026-11-14");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("0 de 3"));
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    assert.equal(await page.locator("#filter-reviewed-date").inputValue(), "");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("3 de 3"));
    const copied: string[] = [];
    await page.exposeFunction("recordClipboard", (text: string) => { copied.push(text); });
    await page.evaluate(`Object.defineProperty(navigator, "clipboard", {
      configurable: true, value: { writeText: (text) => window.recordClipboard(text) },
    })`);
    await page.getByRole("button", { name: "Copiar microservicio: payments", exact: true }).press("Enter", { timeout: 2000 });
    await page.getByRole("button", { name: "Copiar microservicios: payments, analytics", exact: true }).click();
    await page.getByRole("button", { name: "Copiar REQ101", exact: true }).click();
    assert.deepEqual(copied, ["payments", "payments, analytics", "REQ101"]);
    assert.equal(await page.locator('[data-triage="all"] output').innerText(), "3");
    assert.equal(await page.locator('[data-triage="pending"] output').innerText(), "1");
    await page.locator('[data-triage="pending"]').click();
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 3"));
    await page.getByRole("button", { name: "Quitar filtro: Pendientes de respuesta" }).click();
    assert.equal(await page.locator('[data-triage="recent"] output').innerText(), "1");
    await page.locator('[data-triage="recent"]').click();
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 3"));
    assert.match(await firstRow.innerText(), /REQ102/);
    await page.getByRole("button", { name: "Quitar filtro: Respuesta reciente" }).click();
    assert.equal(await page.locator('[data-triage="due"] output').innerText(), "1");
    await page.locator('[data-triage="due"]').click();
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 3"));
    assert.match(await firstRow.innerText(), /Vence en menos de 24 horas/);
    assert.equal(await firstRow.locator(".deadline-note.near svg").count(), 1);
    assert.match(await firstRow.getAttribute("class") ?? "", /\breq-due-soon\b/);
    await page.getByRole("button", { name: "Quitar filtro: Plazos en riesgo" }).click();
    assert.equal(await rows.filter({ hasText: "REQ102" }).locator(".deadline-note.near").count(), 0);
    await page.locator("#filter-search").fill("ship");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 3"));
    assert.match(await rows.allInnerTexts().then((text) => text.join(" ")), /REQ102/);
    await page.getByRole("button", { name: "Quitar filtro: Buscar" }).click();
    await page.locator("#filter-portal").selectOption("Completed");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 3"));
    await page.getByRole("button", { name: "Quitar filtro: Portal" }).click();
    await page.locator("#filter-conversation").selectOption("Finalizada");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 3"));
    await page.getByRole("button", { name: "Quitar filtro: Conversación" }).click();
    assert.equal(await page.locator("#advanced-filters").getAttribute("open"), null);
    const quickType = page.getByRole("combobox", { name: "Tipo de REQ" });
    assert.equal(await quickType.isVisible(), true);
    await page.getByRole("button", { name: "Mostrar tipos de REQ" }).click();
    await page.getByRole("option", { name: "Validation", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 3"));
    assert.match(await firstRow.innerText(), /REQ102/);
    await page.getByRole("button", { name: "Quitar filtro: Tipo de REQ" }).click();
    assert.equal(await quickType.inputValue(), "");
    await page.locator("#advanced-filters > summary").click();
    assert.equal(await page.locator("#sort-direction").count(), 0);
    assert.deepEqual(await page.locator("[data-date-order]").evaluateAll((buttons) =>
      buttons.map((button) => (button as HTMLElement).dataset.dateOrder)), ["project", "microservice", "date"]);
    for (const field of ["req", "type", "status", "blocked"]) {
      assert.equal(await page.locator(`[data-date-order="${field}"]`).count(), 0);
    }
    const controlStyles = await page.evaluate(() => {
      const fields = ["filter-project", "filter-microservice", "filter-type", "filter-blocked", "sort-date"];
      return fields.map((id) => {
        const element = document.getElementById(id)!;
        const wrapper = element.parentElement!;
        const arrow = wrapper.classList.contains("filter-sort-field")
          ? getComputedStyle(wrapper, "::after") : getComputedStyle(wrapper.querySelector(".search-filter-toggle")!, "::after");
        const button = wrapper.querySelector(".date-sort-button");
        const bounds = element.getBoundingClientRect();
        return { id, height: bounds.height, appearance: getComputedStyle(element).appearance,
          arrowWidth: arrow.width, arrowHeight: arrow.height,
          buttonInside: !button || button.getBoundingClientRect().right <= bounds.right };
      });
    });
    assert.equal(new Set(controlStyles.map(({ height }) => height)).size, 1, "all filter fields have the same height");
    assert.deepEqual(controlStyles.slice(3).map(({ appearance }) => appearance), ["none", "none"]);
    assert.deepEqual(controlStyles.map(({ arrowWidth, arrowHeight }) => [arrowWidth, arrowHeight]),
      Array.from({ length: 5 }, () => ["8px", "8px"]), "all filters use the same dropdown chevron");
    assert.ok(controlStyles.every(({ buttonInside }) => buttonInside), "sort controls stay within their fields");
    for (const id of ["filter-reviewed-date", "filter-created-date"]) {
      assert.equal(await page.locator(`#${id}`).getAttribute("type"), "date");
      assert.equal(await page.locator(`#${id}`).evaluate((element) => element.getBoundingClientRect().height), controlStyles[0].height);
    }
    await openAdvanced(page);
    await page.locator("#filter-blocked").selectOption("all");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("3 de 3"));
    for (const [field, expected] of [
      ["project", ["Alpha", "Beta"]], ["microservice", ["analytics", "payments", "shipping"]],
      ["type", ["Static", "Validation"]],
    ] as const) {
      const input = page.locator(`#filter-${field}`);
      assert.equal(await input.getAttribute("role"), "combobox");
      assert.equal(await input.getAttribute("aria-controls"), `filter-${field}-options`);
      await input.click();
      assert.equal(await input.getAttribute("aria-expanded"), "true");
      assert.deepEqual(await page.locator(`#filter-${field}-options [role=option]`).allInnerTexts(), [...expected]);
      const size = await page.locator(`#filter-${field}-options`).boundingBox();
      assert.ok(size && size.height <= 260, "suggestions must not cover the table");
      await input.press("Escape");
      assert.equal(await input.getAttribute("aria-expanded"), "false");
    }
    const project = page.locator("#filter-project");
    await openAdvanced(page);
    await project.click();
    await openAdvanced(page);
    await project.fill("sin-coincidencias");
    assert.equal(await page.locator("#filter-project-options .search-filter-empty").innerText(), "Sin coincidencias");
    await project.press("Escape");
    await openAdvanced(page);
    await project.fill("");
    await openAdvanced(page);
    await project.click();
    await project.press("ArrowDown");
    assert.ok(await project.getAttribute("aria-activedescendant"));
    await project.press("Enter");
    assert.equal(await project.inputValue(), "Alpha");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("2 de 3"));
    for (const [field, expected] of [
      ["microservice", ["analytics", "payments"]], ["type", ["Static"]],
    ] as const) {
      await page.locator(`#filter-${field}`).click();
      assert.deepEqual(await page.locator(`#filter-${field}-options [role="option"]`).allInnerTexts(), [...expected]);
      await page.locator(`#filter-${field}`).press("Escape");
    }
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    assert.equal(await page.locator("#filter-blocked").inputValue(), "all");
    await openAdvanced(page);
    await page.locator("#filter-microservice").click();
    assert.deepEqual(await page.locator('#filter-microservice-options [role="option"]').allInnerTexts(), ["analytics", "payments", "shipping"]);
    await openAdvanced(page);
    await page.locator("#filter-microservice").press("Escape");
    await openAdvanced(page);
    await page.locator("#filter-blocked").selectOption("all");
    await openAdvanced(page);
    await project.click();
    await page.locator('#filter-project-options [role="option"]', { hasText: "Beta" }).click();
    assert.equal(await project.inputValue(), "Beta");
    assert.equal(await project.getAttribute("aria-expanded"), "false");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 3"));
    for (const [field, expected] of [
      ["microservice", ["shipping"]], ["type", ["Validation"]],
    ] as const) {
      await page.locator(`#filter-${field}`).click();
      assert.deepEqual(await page.locator(`#filter-${field}-options [role="option"]`).allInnerTexts(), [...expected]);
      await page.locator(`#filter-${field}`).press("Escape");
    }
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    await openAdvanced(page);
    await page.locator("#filter-blocked").selectOption("all");
    const lastRow = page.locator('#req-grid .ag-center-cols-container .ag-row[row-index="2"]');
    await closeAdvanced(page);
    await lastRow.getByRole("button", { name: "Ver detalles de REQ102" }).click();
    await page.getByText("Seguimiento y plazos", { exact: true }).click();
    assert.match(await page.locator("#req-details-dialog").innerText(), /Enviado\s+5\/11\/2026/);
    await page.keyboard.press("Escape");
    const check = async (selector: string, value: string, expected: string) => {
      if (selector !== "#filter-search" && selector !== "#filter-type") await openAdvanced(page);
      await page.locator(selector).fill(value);
      await page.waitForFunction((count) => document.querySelector("#filter-count")?.textContent?.includes(count), expected);
      assert.match(await firstRow.innerText(), /REQ102/);
      await closeAdvanced(page);
      await page.getByRole("button", { name: "Limpiar filtros" }).click();
      await openAdvanced(page);
      await page.locator("#filter-blocked").selectOption("all");
      await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("3 de 3"));
    };
    for (const [selector, value] of [["#filter-project", "Beta"], ["#filter-microservice", "shipping"],
      ["#filter-search", "REQ102"], ["#filter-type", "Validation"]]) {
      await check(selector, value, "1 de 3");
      assert.equal(await page.locator(selector).inputValue(), "");
    }
    await openAdvanced(page);
    await page.locator("#filter-blocked").selectOption("only");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 3"));
    assert.match(await firstRow.innerText(), /REQ102/);
    await openAdvanced(page);
    await page.locator("#filter-blocked").selectOption("hide");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("2 de 3"));
    assert.doesNotMatch(await rows.allInnerTexts().then((text) => text.join(" ")), /REQ102/);
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    assert.equal(await page.locator("#filter-blocked").inputValue(), "all");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("3 de 3"));
    await openAdvanced(page);
    await page.locator("#filter-reviewed-date").fill("2026-11-13");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("2 de 3"));
    assert.match(await rows.allInnerTexts().then((text) => text.join(" ")), /REQ102/);
    await openAdvanced(page);
    await page.locator("#filter-created-date").fill("2026-11-05");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 3"));
    assert.match(await firstRow.innerText(), /REQ102/);
    await openAdvanced(page);
    await page.locator("#filter-reviewed-date").fill("2026-11-12");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("0 de 3"));
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    assert.equal(await page.locator("#filter-created-date").inputValue(), "");
    assert.equal(await page.locator("#filter-reviewed-date").inputValue(), "");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("3 de 3"));
    await openAdvanced(page);
    await page.locator("#filter-blocked").selectOption("all");
    await openAdvanced(page);
    await page.locator("#sort-date").selectOption("checkedAt");
    await page.waitForFunction(() => document.querySelector('#req-grid .ag-center-cols-container .ag-row[row-index="0"]')?.textContent?.includes("REQ103"));
    assert.match(await firstRow.innerText(), /REQ103/);
    await openAdvanced(page);
    await page.locator("#sort-date").selectOption("sentAt");
    await firstRow.locator("[data-copy=REQ103]").waitFor();
    await openAdvanced(page);
    await page.locator("#sort-date").selectOption("operationsReply");
    await lastRow.locator("[data-copy=REQ102]").waitFor();
    for (const [field, req] of [["requesterReply", "REQ101"],
      ["deadline", "REQ101"]]) {
      await openAdvanced(page);
      await page.locator("#sort-date").selectOption(field);
      await page.waitForFunction((expected) => document.querySelector('#req-grid .ag-center-cols-container .ag-row[row-index="0"]')?.textContent?.includes(expected), req);
    }
    await openAdvanced(page);
    await page.locator("#sort-date").selectOption("sentAt");
    await openAdvanced(page);
    await page.locator('[data-date-order="project"]').click();
    await page.waitForFunction(() => document.querySelector('#req-grid .ag-center-cols-container .ag-row[row-index="0"]')?.textContent?.includes("REQ101"));
    assert.match(await firstRow.innerText(), /REQ101/);
    await openAdvanced(page);
    await page.locator('[data-date-order="microservice"]').click();
    assert.equal(await page.locator('[data-date-order="project"]').innerText(), "↑");
    assert.equal(await page.locator('[data-date-order="microservice"]').innerText(), "↑");
    assert.match(await firstRow.innerText(), /REQ101/, "microservice starts with its own direction");
    await openAdvanced(page);
    await page.locator('[data-date-order="project"]').click();
    await firstRow.locator("[data-copy=REQ103]").waitFor();
    assert.equal(await page.locator('[data-date-order="microservice"]').innerText(), "↑", "other order stays independent");
    await openAdvanced(page);
    await page.locator("#sort-date").selectOption("checkedAt");
    await page.waitForFunction(() => document.querySelector('#req-grid .ag-center-cols-container .ag-row[row-index="0"]')?.textContent?.includes("REQ103"));
    await openAdvanced(page);
    await page.locator('[data-date-order="date"]').click();
    await page.waitForFunction(() => document.querySelector('#req-grid .ag-center-cols-container .ag-row[row-index="0"]')?.textContent?.includes("REQ101"));
    assert.equal(await page.locator('[data-date-order="project"]').innerText(), "↓", "each date keeps its own direction");
    await openAdvanced(page);
    await page.locator("#sort-date").selectOption("sentAt");
    await firstRow.locator("[data-copy=REQ103]").waitFor();
    await openAdvanced(page);
    await page.locator('[data-date-order="project"]').click();
    await page.waitForFunction(() => document.querySelector('#req-grid .ag-center-cols-container .ag-row[row-index="0"]')?.textContent?.includes("REQ101"));
    await page.setViewportSize({ width: 390, height: 844 });
    await openAdvanced(page);
    await project.click();
    const mobileMenu = await page.locator("#filter-project-options").boundingBox();
    assert.ok(mobileMenu && mobileMenu.width <= 390 && mobileMenu.x >= 0 && mobileMenu.x + mobileMenu.width <= 390);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.locator("#theme-button").count(), 0);
    await page.evaluate(() => localStorage.setItem("req-workspace-theme", "light"));
    await page.emulateMedia({ colorScheme: "light" });
    await page.reload();
    assert.equal(await page.locator("html").evaluate((el) => getComputedStyle(el).colorScheme), "dark");
    const settings = page.locator("#settings-dialog");
    const lookup = page.locator("#lookup-dialog");
    assert.equal(await settings.isVisible(), false, "closed settings must not render behind the workspace");
    assert.equal(await lookup.isVisible(), false, "closed lookup must not render behind the workspace");
    await page.getByRole("button", { name: "Agregar REQ" }).click();
    await page.getByRole("dialog", { name: "Agregar REQ" }).waitFor();
    await page.keyboard.press("Escape");
    const gear = page.getByRole("button", { name: "Configuración", exact: true });
    assert.equal((await gear.innerText()).trim(), "");
    assert.equal(await gear.locator("svg").count(), 1);
    assert.equal(await gear.evaluate((button) => button.previousElementSibling?.id), "credentials-button");
    await gear.press("Enter");
    await page.getByRole("dialog", { name: "Configuración", exact: true }).waitFor();
    assert.equal(await lookup.isVisible(), false);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Consulta directa" }).click();
    await page.getByRole("dialog", { name: "Consulta directa" }).waitFor();
    assert.equal(await settings.isVisible(), false);
    await page.keyboard.press("Escape");
    assert.equal(await lookup.isVisible(), false);
  } finally { await browser.close(); }
});

test("edited static-analysis message is saved locally and remains the copied template", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.route("http://grid.local/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/dashboard") return route.fulfill({ json: {
        reqs: [], results: [], monitor: { running: false }, auth: {}, schedule: { allowed: false },
      } });
      const file = ({ "/": "web/index.html", "/app.js": "dist/app.js", "/styles.css": "web/styles.css",
        "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" } as Record<string, string>)[pathname];
      return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
        pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://grid.local/");
    await page.getByRole("button", { name: "Crear REQ" }).click();
    let dialog = page.getByRole("dialog", { name: "Crear REQ" });
    await dialog.getByRole("button", { name: "Análisis de código estático" }).click();
    const original = await dialog.locator(".creation-message").innerText();
    await dialog.getByRole("button", { name: "Editar plantilla" }).click();
    const editor = dialog.getByRole("textbox", { name: "Mensaje para la REQ" });
    assert.equal(await editor.inputValue(), original);
    await editor.fill("Cambio sin guardar");
    await dialog.getByRole("button", { name: "Cancelar edición" }).click();
    assert.equal(await dialog.locator(".creation-message").innerText(), original);
    await dialog.getByRole("button", { name: "Editar plantilla" }).click();
    const revised = "Mensaje personalizado\nSegunda línea <script>alert(1)</script>";
    await editor.fill(revised);
    await dialog.getByRole("button", { name: "Guardar plantilla" }).click();
    assert.equal(await dialog.locator(".creation-message").innerText(), revised);
    assert.equal(await dialog.locator(".creation-message script").count(), 0);
    await dialog.getByRole("status").getByText("Plantilla guardada").waitFor();
    await page.reload();
    await page.evaluate("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: function(value) { window.copiedMessage = value; return Promise.resolve(); } } })");
    await page.getByRole("button", { name: "Crear REQ" }).click();
    dialog = page.getByRole("dialog", { name: "Crear REQ" });
    await dialog.getByRole("button", { name: "Análisis de código estático" }).click();
    assert.equal(await dialog.locator(".creation-message").innerText(), revised);
    await dialog.getByRole("button", { name: "Copiar mensaje" }).click();
    assert.equal(await page.evaluate(() => (window as typeof window & { copiedMessage?: string }).copiedMessage), revised);
    await dialog.getByRole("button", { name: "Editar plantilla" }).click();
    await editor.fill("\n  ");
    await dialog.getByRole("button", { name: "Guardar plantilla" }).click();
    await dialog.getByRole("status").getByText("Ingresa un mensaje antes de guardar").waitFor();
    assert.equal(await dialog.locator(".creation-message").innerText(), revised);
    await editor.fill("No debe guardarse");
    await page.evaluate("Storage.prototype.setItem = function() { throw new Error('storage unavailable'); }");
    await dialog.getByRole("button", { name: "Guardar plantilla" }).click();
    await dialog.getByRole("status").getByText("No se pudo guardar la plantilla").waitFor();
    assert.equal(await dialog.locator(".creation-message").innerText(), revised);
    await dialog.getByRole("button", { name: "Cerrar" }).click();
    await page.getByRole("button", { name: "Crear REQ" }).click();
    await dialog.getByRole("button", { name: "Análisis de código estático" }).click();
    assert.equal(await dialog.locator(".creation-message").innerText(), revised);
  } finally {
    await browser.close();
  }
});

test("Create REQ shows static-analysis instructions before the portal link", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.route("http://grid.local/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/dashboard") return route.fulfill({ json: {
        reqs: [], results: [], monitor: { running: false }, auth: {}, schedule: { allowed: false },
      } });
      const file = ({ "/": "web/index.html", "/app.js": "dist/app.js", "/styles.css": "web/styles.css",
        "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" } as Record<string, string>)[pathname];
      return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
        pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://grid.local/");
    await page.evaluate("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: function(value) { window.copiedMessage = value; return Promise.resolve(); } } })");
    assert.equal(await page.getByRole("link", { name: "Abrir formulario en MiAsistencia360" }).count(), 0);
    await page.getByRole("button", { name: "Crear REQ" }).click();
    const dialog = page.getByRole("dialog", { name: "Crear REQ" });
    await dialog.waitFor();
    const staticDownload = "Descargar script de análisis estático";
    const ssdDownload = "Descargar script de SSD y Código";
    const downloadButton = (name: string) => dialog.getByRole("button", { name, exact: true });
    assert.equal(await downloadButton(staticDownload).count(), 0);
    assert.equal(await downloadButton(ssdDownload).count(), 0);
    const copyScript = dialog.getByRole("button", { name: "Copiar script", exact: true });
    assert.equal(await copyScript.count(), 0);
    async function assertScriptActions(guide: string, label: string, filename: string) {
      const section = dialog.locator(guide).getByRole("region", { name: "Tampermonkey" });
      const source = fs.readFileSync(`userscripts/${filename}`);
      assert.equal(await copyScript.count(), 1);
      await section.getByRole("button", { name: "Copiar script", exact: true }).click({ timeout: 2000 });
      await section.getByRole("status").getByText("Script copiado", { exact: true }).waitFor({ timeout: 2000 });
      assert.equal(await page.evaluate("window.copiedMessage"), source.toString("utf8"));
      const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: 3000 }),
        section.getByRole("button", { name: label, exact: true }).click({ timeout: 2000 }),
      ]);
      assert.equal(download.suggestedFilename(), filename);
      assert.deepEqual(fs.readFileSync((await download.path())!), source);
    }
    assert.equal(await dialog.getByRole("button", { name: "Validación de SSD & Código" }).locator("svg[aria-hidden=true]").count(), 1);
    assert.equal(await dialog.getByText("Parámetros de configuración").isVisible(), false);
    assert.equal(await dialog.getByRole("link", { name: "Abrir formulario en MiAsistencia360" }).count(), 0);
    await dialog.getByRole("button", { name: "Validación de SSD & Código" }).click();
    assert.equal(await downloadButton(staticDownload).count(), 0);
    await assertScriptActions("#ssd-guide", ssdDownload, "ssd-code-req.user.js");
    await page.clock.setFixedTime(new Date("2026-11-20T16:59:00Z"));
    await dialog.getByLabel("Nombre de microservicio").fill("example-api");
    const organization = dialog.getByLabel("Organización de Azure");
    await organization.selectOption("API MANAGEMENT", { timeout: 2000 });
    await dialog.getByLabel("Código de pull request").fill("97785");
    const projectField = dialog.getByLabel("Proyecto", { exact: true });
    assert.equal(await projectField.inputValue({ timeout: 2000 }), "");
    assert.equal(await projectField.getAttribute("required"), "");
    assert.match(await dialog.locator("#ssd-guide").innerText(), /Adjuntá el HLS[\s\S]*avales de consumo a legados/);
    assert.match(await dialog.locator("#ssd-guide").innerText(), /Tipo de Cliente\s+Cliente Interno/);
    const technology = dialog.getByLabel("Tecnología de compilación");
    assert.equal(await technology.inputValue({ timeout: 2000 }), "NestJS");
    const ssd = dialog.locator("#ssd-description");
    assert.match(await ssd.innerText(), /Url azure: https:\/\/dev\.azure\.com\/OrgClaroColombia\/API%20MANAGEMENT\/_git\/example-api/);
    await organization.selectOption("SALESFORCE_MS");
    assert.match(await ssd.innerText(), /\/SALESFORCE_MS\/_git\/example-api/);
    await organization.selectOption("WHATSAPP");
    await dialog.getByLabel("Nombre de microservicio").fill("example api");
    assert.match(await ssd.innerText(), /\/WHATSAPP\/_git\/example%20api/);
    await dialog.getByLabel("Nombre de microservicio").fill("example-api");
    assert.match(await ssd.innerText(), /^Buenos días,\n/);
    assert.match(await ssd.innerText(), /Nombre de microservicio: example-api\nTecnología de compilación: NestJS\n/);
    assert.match(await ssd.innerText(), /Rama: qa\nCódigo de pullrequest: 97785\n\nProyecto:\s*$/);
    assert.doesNotMatch(await ssd.innerText(), /Nota:/);
    const notePreset = dialog.getByLabel("Nota predefinida");
    await notePreset.selectOption("environment-only", { timeout: 2000 });
    assert.match(await ssd.innerText(), /Nota: Solo se modificaron variables de entorno/);
    await notePreset.selectOption("");
    assert.doesNotMatch(await ssd.innerText(), /Nota:/);
    await notePreset.selectOption("environment-only");
    await projectField.fill("Proyecto de prueba");
    assert.match(await ssd.innerText(), /Proyecto: Proyecto de prueba/);
    await technology.selectOption("Go");
    assert.match(await ssd.innerText(), /Tecnología de compilación: Go\n/);
    await technology.selectOption("Quarkus");
    await page.clock.setFixedTime(new Date("2026-11-20T17:00:00Z"));
    await dialog.getByLabel("Nota (opcional)").fill("Revisar cambios recientes.");
    await dialog.getByRole("button", { name: "Copiar descripción" }).click();
    assert.match(await page.evaluate("window.copiedMessage"), /^Buenas tardes,[\s\S]*Tecnología de compilación: Quarkus\n[\s\S]*Proyecto: Proyecto de prueba\n\nNota: Solo se modificaron variables de entorno\.[^\n]*\nRevisar cambios recientes\.$/);
    assert.equal(await dialog.getByRole("link", { name: "Abrir formulario SSD en MiAsistencia360" }).getAttribute("href"),
      "https://miasistencia360-dwp.claro.com.co/dwp/app/#/srm/profile/SRGlbtarmdevapPFNGCDPEQKQ2WYY4/srm");
    await dialog.getByRole("button", { name: "Volver a tipos de solicitud" }).click();
    await dialog.getByRole("button", { name: "Análisis de código estático" }).click();
    assert.equal(await downloadButton(ssdDownload).count(), 0);
    await assertScriptActions("#static-analysis-guide", staticDownload, "static-analysis-req.user.js");
    await dialog.getByText("Parámetros de configuración", { exact: true }).waitFor();
    assert.ok(await dialog.locator("#creation-message-title").evaluate((heading) =>
      !!(heading.compareDocumentPosition(document.querySelector("#creation-config-title")) & Node.DOCUMENT_POSITION_FOLLOWING)),
    "message and copy action should appear before the long configuration list");
    const expectedConfiguration = [
      ["Tipo de Operación", "Transversal"],
      ["Servicio", "Análisis de código estático Checkmarx"],
      ["Tipo de Solicitud", "Solicitud análisis de código estático"],
      ["Sede", "1 - Trabajo desde Casa"],
      ["Tipo de Cliente", "Cliente Interno"],
      ["Dirección IP del Equipo", "0"],
      ["Cantidad de Usuarios que Requieren la Solicitud", "1"],
    ];
    const staticGuide = dialog.locator("#static-analysis-guide");
    await dialog.getByText("Todos los parámetros son obligatorios.", { exact: true }).waitFor();
    assert.deepEqual(await staticGuide.locator(".creation-config").evaluateAll((groups) =>
      groups.map((group) => group.getAttribute("aria-describedby"))), ["creation-config-required", "creation-config-required"]);
    assert.deepEqual(await staticGuide.locator(".creation-config dt").allInnerTexts(),
      expectedConfiguration.map(([label]) => label));
    assert.deepEqual(await staticGuide.locator(".creation-config dd").allInnerTexts(),
      expectedConfiguration.map(([, value]) => value));
    const message = await dialog.locator(".creation-message").innerText();
    const expectedMessage = "Cordial saludo,\n\nSe solicita amablemente su colaboración con la validación de vulnerabilidad de los códigos compartidos en el siguiente adjunto, cualquier inquietud por favor comunicarse con,\n\nJuan Sebastian Mendez T.\njuan.mendez@vasscompany.com\nusuario de red:   46075453";
    assert.equal(message, expectedMessage);
    const back = dialog.getByRole("button", { name: "Volver a tipos de solicitud" });
    assert.equal((await back.innerText()).trim(), "", "back button is an icon with an accessible name");
    assert.equal(await back.locator("svg").count(), 1);
    assert.ok(await back.evaluate((button) => button.getBoundingClientRect().width >= 44 && button.getBoundingClientRect().height >= 44));
    assert.ok(await staticGuide.locator(".creation-config").evaluateAll((lists) =>
      lists.reduce((height, list) => height + list.getBoundingClientRect().height, 0) < 560 &&
      lists.every((list) => list.scrollWidth <= list.clientWidth)),
    "configuration should be compact without horizontal overflow on mobile");
    await page.setViewportSize({ width: 1280, height: 900 });
    assert.ok(await staticGuide.locator(".creation-config").evaluateAll((lists) =>
      lists.reduce((height, list) => height + list.getBoundingClientRect().height, 0) < 380),
      "configuration should remain compact on desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => typeof navigator.clipboard?.writeText), "function");
    await dialog.getByRole("button", { name: "Copiar mensaje" }).click();
    assert.equal(await dialog.locator("#create-req-copy-status").innerText(), "Mensaje copiado");
    assert.equal(await page.evaluate(() => (window as typeof window & { copiedMessage?: string }).copiedMessage), expectedMessage);
    await page.evaluate("navigator.clipboard.writeText = function() { return Promise.reject(new Error('denied')); }");
    await dialog.getByRole("button", { name: "Copiar mensaje" }).click();
    await dialog.getByRole("status").getByText("No se pudo copiar el mensaje").waitFor();
    await dialog.getByText("Adjuntar archivo en 7zip", { exact: true }).waitFor();
    const link = dialog.getByRole("link", { name: "Abrir formulario en MiAsistencia360" });
    assert.equal(await link.locator("xpath=..").getAttribute("class"), "creation-guide-heading");
    assert.equal((await link.innerText()).trim(), "", "portal link should be icon-only with an accessible name");
    assert.equal(await link.locator("svg[aria-hidden=true]").count(), 1);
    assert.ok(await link.evaluate((element) => element.getBoundingClientRect().width >= 44 && element.getBoundingClientRect().height >= 44));
    assert.equal(await dialog.locator("#creation-attachment-title").locator("xpath=..").getByRole("link").count(), 0);
    assert.equal(await link.getAttribute("href"), "https://miasistencia360-dwp.claro.com.co/dwp/app/#/srm/profile/SRGlbtarmdevapPEC4DMPDFU6NEGUJ/srm");
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.match(await link.getAttribute("rel") ?? "", /noopener/);
    assert.match(await link.getAttribute("rel") ?? "", /noreferrer/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const headerPosition = await dialog.evaluate((element) => {
        element.scrollTop = 460;
        return { dialogTop: element.getBoundingClientRect().top,
          headerTop: element.querySelector(".details-dialog-header").getBoundingClientRect().top };
      });
      assert.ok(headerPosition.headerTop <= headerPosition.dialogTop + 2,
        `sticky modal header must cover scrolled content at ${width}px`);
    }
    await back.click();
    assert.equal(await dialog.locator("#create-req-copy-status").innerText(), "");
    assert.equal(await dialog.getByText("Parámetros de configuración").isVisible(), false);
    assert.equal(await dialog.getByRole("link", { name: "Abrir formulario en MiAsistencia360" }).count(), 0);
    assert.equal(await dialog.getByRole("button", { name: "Análisis de código estático" }).count(), 1);
    await dialog.getByRole("button", { name: "Análisis de código estático" }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Crear REQ" }).click();
    assert.equal(await dialog.getByRole("link", { name: "Abrir formulario en MiAsistencia360" }).count(), 0);
    await dialog.getByRole("button", { name: "Análisis de código estático" }).waitFor();
  } finally {
    await browser.close();
  }
});

test("Operations conversation message fills its card without losing inner quotes", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    await page.route("http://grid.local/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/dashboard") return route.fulfill({ json: {
        reqs: ["REQ001"], results: [{ req: "REQ001", projectName: "Alpha", comments: [
          { author: "Operations", isResponse: true, date: null, text: '"Greeting\n1. Check "quoted" value\n2. Confirm"', attachments: [] },
        ] }], lockedReqs: [], monitor: { running: false }, auth: {}, schedule: { allowed: true },
      } });
      const file = ({ "/": "web/index.html", "/app.js": "dist/app.js", "/styles.css": "web/styles.css",
        "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" } as Record<string, string>)[pathname];
      return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
        pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://grid.local/");
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    await page.locator("#req-grid [data-details=REQ001]").click();
    const message = page.locator("#req-details-dialog .operations-message");
    await message.waitFor();
    assert.equal(await message.innerText(), 'Greeting\n\n1. Check "quoted" value\n\n2. Confirm');
    const layout = await message.evaluate((paragraph) => {
      const card = paragraph.closest(".conversation-entry")!;
      const style = getComputedStyle(card);
      const contentWidth = card.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
      return { paragraphWidth: paragraph.getBoundingClientRect().width, contentWidth,
        whiteSpace: getComputedStyle(paragraph).whiteSpace };
    });
    assert.ok(Math.abs(layout.paragraphWidth - layout.contentWidth) < 2, "message fills the card width");
    assert.equal(layout.whiteSpace, "pre-wrap");
  } finally {
    await browser.close();
  }
});

test("stored conversation links and attachments remain safe and use the existing download action", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const url = "https://portal.invalid/files/report.pdf";
    const payloads: unknown[] = [];
    await page.route("http://grid.local/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/dashboard") return route.fulfill({ json: {
        reqs: ["REQ001"], results: [{ req: "REQ001", comments: [{
          author: "Operations", isResponse: true, text: "See https://example.invalid/notes. <b>plain text</b>\njavascript:alert(1)",
          attachments: [{ name: "report.pdf", size: "42 KB", url },
            { name: "invalid.html", url: "javascript:alert(1)" }],
        }] }], monitor: { running: false }, auth: {}, schedule: { allowed: true },
      } });
      if (pathname === "/api/attachments/download") {
        payloads.push(route.request().postDataJSON());
        return route.fulfill({ body: "synthetic attachment", contentType: "application/pdf" });
      }
      const file = ({ "/": "web/index.html", "/app.js": "dist/app.js", "/styles.css": "web/styles.css",
        "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" } as Record<string, string>)[pathname];
      return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
        pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404 });
    });
    await page.goto("http://grid.local/");
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    await closeAdvanced(page);
    await page.getByRole("button", { name: "Ver detalles de REQ001" }).click();
    const dialog = page.getByRole("dialog", { name: "Información de la REQ" });
    const message = dialog.locator(".operations-message");
    assert.equal(await message.locator("a").getAttribute("href"), "https://example.invalid/notes");
    assert.match(await message.innerText(), /<b>plain text<\/b>/);
    assert.equal(await message.locator("b").count(), 0);
    await dialog.getByText("Archivos adjuntos (2)", { exact: true }).click();
    const files = dialog.locator("details[open]");
    assert.match(await files.innerText(), /report\.pdf\s+42 KB/);
    assert.equal(await files.getByRole("button").count(), 1, "invalid URLs are displayed without a download action");
    const [download] = await Promise.all([page.waitForEvent("download"), files.getByRole("button").click()]);
    assert.equal(download.suggestedFilename(), "report.pdf");
    assert.deepEqual(payloads, [{ url, req: "REQ001" }]);
  } finally {
    await browser.close();
  }
});

test("Operations replies stay first and blocked REQs stay last across sorts, filters, and pages", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const reqs = Array.from({ length: 12 }, (_, index) => `REQ${String(index + 1).padStart(3, "0")}`);
    const results = reqs.map((req, index) => ({ req, projectName: `Project ${index + 1}`,
      status: "Pending", requestDetails: { requestType: "Static" },
      sentAt: `${index + 1}/11/2026, 9:00 a. m.`,
      latestOperationsComment: [0, 1, 11].includes(index) ? { author: "Operations", text: "Answered", date: null } : null }));
    await page.route("http://grid.local/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/dashboard") return route.fulfill({ json: {
        reqs, results, lockedReqs: ["REQ012"], monitor: { running: false }, auth: {}, schedule: { allowed: true },
      } });
      const file = ({ "/": "web/index.html", "/app.js": "dist/app.js", "/styles.css": "web/styles.css",
        "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" } as Record<string, string>)[pathname];
      return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
        pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://grid.local/");
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    await page.locator("#advanced-filters > summary").click();
    await openAdvanced(page);
    await page.locator("#filter-blocked").selectOption("hide");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("11 de 12"));
    const visibleReqs = () => page.locator("#req-grid .ag-center-cols-container .ag-row:visible").evaluateAll((rows) =>
      rows.map((row) => ({ index: Number(row.getAttribute("row-index")), req: row.querySelector(".req-copy")?.textContent?.trim() }))
        .sort((a, b) => a.index - b.index).map(({ req }) => req));
    await page.getByRole("combobox", { name: "Page Size" }).click();
    await page.getByRole("option", { name: "10", exact: true }).click();
    assert.deepEqual((await visibleReqs()).slice(0, 2), ["REQ002", "REQ001"]);
    await page.getByRole("button", { name: "Next Page" }).click();
    assert.deepEqual(await visibleReqs(), ["REQ003"], "replies occupy the first page before pagination");
    await page.getByRole("button", { name: "Previous Page" }).click();
    await page.waitForFunction(() => document.querySelector("#req-grid .ag-paging-row-summary-panel")?.textContent?.includes("1 a 10"));
    await openAdvanced(page);
    await page.locator("#filter-blocked").selectOption("all");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("12 de 12"));
    await page.locator('#req-grid .ag-center-cols-container .ag-row[row-index="2"] .req-copy').waitFor();
    assert.deepEqual((await visibleReqs()).slice(0, 2), ["REQ002", "REQ001"],
      "a locked reply must not be promoted");
    assert.equal((await visibleReqs())[2], "REQ011", "unblocked rows without a reply keep their date order");
    await page.getByRole("button", { name: "Next Page" }).click();
    await page.locator('#req-grid .ag-center-cols-container .ag-row[row-index="11"] .req-copy').waitFor();
    assert.deepEqual(await visibleReqs(), ["REQ003", "REQ012"], "blocked rows follow all unblocked rows before pagination");
    await page.getByRole("button", { name: "Previous Page" }).click();
    await openAdvanced(page);
    await page.locator('[data-date-order="date"]').click();
    await page.waitForFunction(() => document.querySelector('#req-grid .ag-center-cols-container .ag-row[row-index="0"]')?.textContent?.includes("REQ001"));
    assert.deepEqual((await visibleReqs()).slice(0, 2), ["REQ001", "REQ002"],
      "ascending date changes order within the priority group");
    await openAdvanced(page);
    await page.locator("#filter-blocked").selectOption("only");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 12"));
    assert.deepEqual(await visibleReqs(), ["REQ012"], "the blocked-only filter still works");
    await openAdvanced(page);
    await page.locator("#filter-blocked").selectOption("all");
    await page.locator('#req-grid .ag-center-cols-container .ag-row[row-index="1"] .req-copy').waitFor();
    await page.locator('#req-grid .ag-header-cell-text').filter({ hasText: "REQ / Microservicio" }).click();
    assert.deepEqual((await visibleReqs()).slice(0, 2), ["REQ001", "REQ002"],
      "column sorting must also keep unlocked replies first");
    await page.locator("#filter-search").fill("REQ011");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 12"));
    assert.deepEqual(await visibleReqs(), ["REQ011"], "priority must not bypass filtering");
  } finally {
    await browser.close();
  }
});

test("AG Grid sorts and pages REQs without losing row actions or literal status", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const reqs = Array.from({ length: 18 }, (_, index) => `REQ${String(index + 1).padStart(3, "0")}`);
    const results = reqs.map((req, index) => ({ req, status: index === 0 ? "Pending" : "Finalizada",
      conversationStatus: index === 0 ? "Respondida" : "Finalizada",
      latestOperationsComment: index === 0 ? { author: "Operations", date: null, text: "Review", attachments: [] } : null,
      projectName: index === 0 ? "Special Project" : `Project ${index + 1}`,
      title: `Synthetic ${index + 1}`, description: "Synthetic details", microservices: [] }));
    await page.route("http://grid.local/**", async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/dashboard") {
        await route.fulfill({ json: { reqs, results, monitor: { running: false, finishedAt: null }, auth: {}, schedule: { allowed: true } } });
        return;
      }
      const files: Record<string, string> = {
        "/": "web/index.html", "/app.js": "dist/app.js", "/styles.css": "web/styles.css",
        "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js",
      };
      const file = files[pathname];
      if (!file) return route.fulfill({ status: 404, body: "" });
      await route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" : pathname.endsWith(".css") ? "text/css" : "text/html" });
    });
    await page.goto("http://grid.local/");
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    await page.locator("#req-grid .ag-center-cols-container .ag-row").first().waitFor();
    assert.match(await page.locator("#req-grid .ag-paging-row-summary-panel").innerText(), /1 a 15 de 18/);
    assert.equal(await page.locator('#req-grid .ag-header-cell[col-id="detail"]').count(), 0);
    await page.locator("#req-grid .ag-header-cell-text", { hasText: "REQ / Microservicio" }).click();
    await page.locator("#req-grid").getByText("REQ001", { exact: true }).first().waitFor();
    assert.equal(await page.locator('#req-grid .ag-row', { hasText: "REQ001" }).locator('.req-identity .req-service').innerText(), "Synthetic 1");
    assert.equal(await page.locator("#req-grid .portal-status.warning").count(), 1);
    const pendingPortalRow = page.locator("#req-grid .ag-row", { has: page.locator(".portal-status.warning") });
    assert.equal(await pendingPortalRow.locator(".conversation-status").innerText(), "Ya respondiste");
    assert.equal(await pendingPortalRow.locator('[col-id="conversationStatus"]').innerText(), "Ya respondiste");
    await page.locator("#req-grid [data-details=REQ001]").click();
    assert.equal(await page.locator("#req-grid [data-details=REQ001] span").count(), 0);
    await page.locator("#req-details-dialog[open]").waitFor();
    assert.equal(await page.locator("#req-details-dialog").evaluate((dialog) => Math.round(dialog.getBoundingClientRect().right)), 1280);
    await page.getByText("Descripción e instrucciones", { exact: true }).click();
    await page.getByText("Synthetic details", { exact: true }).waitFor();
    assert.equal(await page.locator("#req-grid [data-query=REQ001]").count(), 1);
    assert.equal(await page.locator("#req-grid [data-delete=REQ001]").count(), 1);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Next Page" }).click();
    await page.waitForFunction(() => document.querySelectorAll("#req-grid .ag-center-cols-container .ag-row").length === 3);
    assert.equal(await page.locator("#req-grid .ag-center-cols-container .ag-row").count(), 3);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true,
      "grid columns must scroll inside the table, not widen the page");
    const mobileScroll = await page.evaluate(() => {
      const container = document.querySelector("#req-grid .ag-body-horizontal-scroll-viewport");
      container.scrollLeft = container.scrollWidth;
      return { available: container.scrollWidth > container.clientWidth, moved: container.scrollLeft > 0 };
    });
    assert.equal(mobileScroll.available, false, "mobile rows adapt instead of forcing a horizontal scroll");
    assert.equal(await page.locator(".compact-row-meta").first().isVisible(), true);
    await page.setViewportSize({ width: 1280, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    const completed = { startedAt: "run-1", running: false, finishedAt: "2026-11-05T15:00:00Z", exitCode: 0 };
    await page.route("http://grid.local/api/dashboard", (route) => route.fulfill({ json: {
      reqs, results, monitor: completed, auth: {}, schedule: { allowed: true },
      progress: { startedAt: "run-1", items: Object.fromEntries(reqs.map((req) => [req, "success"])) },
    } }));
    await page.waitForFunction(() => document.querySelector("#monitor-time")?.textContent?.includes("Última revisión del monitor"),
      null, { timeout: 20_000 });
    assert.equal(await page.locator("#req-grid .ag-header-cell-filter-button").count(), 0, "filters live in the toolbar only");
    await page.locator("#filter-portal").selectOption({ label: "Pending" });
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 18"));
    assert.equal(await page.locator("#req-grid .ag-center-cols-container .ag-row:visible").count(), 1);
    assert.equal(await page.locator("#req-grid .ag-center-cols-container .ag-row:visible").first().innerText().then((s) => s.includes("REQ001")), true);
  } finally {
    await browser.close();
  }
});

test("row actions link directly to recorded Azure pull requests beside the portal", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const portal = "https://portal.example/requests/REQ001";
    const azure = [
      "https://dev.azure.com/example/API%20MANAGEMENT/_git/example-api/pullrequest/97785",
      "https://example.visualstudio.com/project/_git/service/pullrequest/12",
    ];
    await page.route("http://grid.local/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/dashboard") return route.fulfill({ json: {
        reqs: ["REQ001", "REQ002", "REQ003", "REQ004"], monitor: { running: false }, auth: {}, schedule: { allowed: true },
        results: [
          { req: "REQ001", detailUrl: portal, pullRequestUrls: [...azure, azure[0], "https://dev.azure.com.evil.example/pullrequest/5", "javascript:alert(1)"] },
          { req: "REQ002", detailUrl: "https://portal.example/requests/REQ002" },
          { req: "REQ003", detailUrl: portal, description: "Url azure: https://dev.azure.com/example/API%20MANAGEMENT/_git/example-api\nCódigo de pullrequest: 97785" },
          { req: "REQ004", detailUrl: portal, description: "Url azure: https://dev.azure.com/example/API%20MANAGEMENT/_git/example-api\nCódigo de pullrequest: 97785\nCódigo de pullrequest: 123" },
        ],
      } });
      const file = ({ "/": "web/index.html", "/app.js": "dist/app.js", "/styles.css": "web/styles.css",
        "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" } as Record<string, string>)[pathname];
      return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
        pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://grid.local/");
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    await page.getByRole("button", { name: "Más acciones para REQ001" }).click();
    const menu = page.locator("#actions-REQ001");
    const links = await menu.getByRole("link").evaluateAll((items) => items.map((item) =>
      [item.getAttribute("href"), item.getAttribute("target"), item.getAttribute("rel")]));
    assert.deepEqual(links, [portal, ...azure].map((url) => [url, "_blank", "noopener noreferrer"]));
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Más acciones para REQ002" }).click();
    assert.equal(await page.locator("#actions-REQ002").getByRole("link", { name: "Abrir REQ002 en MiAsistencia360" }).count(), 1);
    assert.equal(await page.locator("#actions-REQ002").getByRole("link", { name: "Abrir pull request", exact: true }).count(), 0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Más acciones para REQ003" }).click();
    const derived = page.locator("#actions-REQ003").getByRole("link", { name: "Abrir pull request", exact: true });
    assert.equal(await derived.getAttribute("href", { timeout: 2000 }), azure[0]);
    assert.equal((await derived.innerText()).trim(), "Abrir pull request");
    assert.equal(await page.locator("#actions-REQ003").getByRole("button", { name: "Editar enlace del PR" }).count(), 0);
    await page.keyboard.press("Escape");
    await closeAdvanced(page);
    await page.getByRole("button", { name: "Ver detalles de REQ003" }).click();
    const info = page.getByRole("dialog", { name: "Información de la REQ" });
    const editLink = info.getByRole("button", { name: "Editar enlace del PR" });
    assert.equal(await editLink.count(), 0);
    await info.getByText("Datos de la solicitud", { exact: true }).click();
    assert.equal(await editLink.evaluate((button) => button.closest("details")?.querySelector("summary")?.textContent), "Datos de la solicitud");
    await editLink.click({ timeout: 2000 });
    const editor = page.getByRole("dialog", { name: "Editar enlace del pull request" });
    assert.deepEqual(await page.locator("dialog:not(#settings-dialog)").evaluateAll((dialogs) =>
      [...new Set(dialogs.map((dialog) => dialog.getAttribute("closedby")))]), ["any"]);
    assert.equal(await page.locator("#settings-dialog").getAttribute("closedby"), "closerequest",
      "settings only closes on purpose so pending changes are never lost by a stray click");
    await page.mouse.click(2, 12);
    await editor.waitFor({ state: "hidden", timeout: 2000 });
    assert.equal(await info.isVisible(), true);
    await editLink.click();
    const urls = editor.getByLabel("URLs de pull requests");
    assert.equal(await urls.inputValue(), azure[0]);
    await urls.fill("https://dev.azure.com.evil.example/pullrequest/5");
    await editor.getByRole("button", { name: "Guardar enlaces" }).click();
    await editor.getByRole("alert").getByText(/Azure DevOps/).waitFor();
    const corrected = azure[0].replace("97785", "123");
    await urls.fill(corrected);
    await editor.getByRole("button", { name: "Guardar enlaces" }).click();
    assert.equal(await editor.count(), 0);
    assert.equal(await info.isVisible(), true);
    const bounds = await info.boundingBox();
    assert.ok(bounds && bounds.x > 1);
    await page.mouse.click(bounds.x + 3, bounds.y + 3);
    assert.equal(await info.isVisible(), true);
    await page.mouse.click(bounds.x - 2, bounds.y + 12);
    await info.waitFor({ state: "hidden", timeout: 2000 });
    await page.reload();
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    await page.getByRole("button", { name: "Más acciones para REQ003" }).click();
    assert.equal(await derived.getAttribute("href"), corrected);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Más acciones para REQ004" }).click();
    assert.equal(await page.locator("#actions-REQ004").getByRole("link", { name: "Abrir pull request", exact: true }).count(), 0);
  } finally {
    await browser.close();
  }
});

test("query arrows and monitor buttons show busy feedback until their work finishes", async () => {
  const browser = await chromium.launch({ headless: true });
  let finishQuery: (() => void) | undefined;
  let finishRun: (() => void) | undefined;
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(3_000);
    let activeTask: string | null = null;
    await page.route("http://grid.local/**", async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/dashboard") return route.fulfill({ json: {
        reqs: ["REQ001"], results: [{ req: "REQ001", status: "En curso" }],
        monitor: { running: activeTask === "monitor", activeTask }, auth: {}, schedule: { allowed: true },
      } });
      if (pathname === "/api/reqs/query") {
        await new Promise<void>((resolve) => { finishQuery = resolve; });
        return route.fulfill({ json: { results: [{ req: "REQ001", status: "En curso" }] } });
      }
      if (pathname === "/api/monitor/run") {
        await new Promise<void>((resolve) => { finishRun = resolve; });
        activeTask = "monitor";
        return route.fulfill({ json: { started: true } });
      }
      const file = ({ "/": "web/index.html", "/app.js": "dist/app.js", "/styles.css": "web/styles.css",
        "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" } as Record<string, string>)[pathname];
      return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
        pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://grid.local/");
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    await page.getByRole("button", { name: "Más acciones para REQ001" }).click();
    const query = page.locator("#req-grid [data-query=REQ001]");
    await query.click();
    await page.waitForFunction(() => Boolean(document.querySelector("#req-grid [data-query=REQ001][aria-busy=true]")));
    assert.equal(await page.locator("#query-form button").getAttribute("aria-busy"), "true");
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await page.locator("#query-form button").evaluate((button) => getComputedStyle(button, "::after").animationDuration), "1e-05s");
    finishQuery?.();
    await page.waitForFunction(() => !document.querySelector("#req-grid [data-query=REQ001][aria-busy=true]"));
    await page.keyboard.press("Escape");

    const run = page.locator("#run-all-button");
    await run.click();
    await page.waitForFunction(() => document.querySelector("#run-all-button")?.getAttribute("aria-busy") === "true");
    finishRun?.();
    await page.waitForFunction(() => document.querySelector("#monitor-label")?.textContent === "Monitor en revisión");
    assert.equal(await run.getAttribute("aria-busy"), "true", "busy feedback persists throughout the monitor run");
    activeTask = null;
    await page.reload();
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    await page.waitForFunction(() => document.querySelector("#run-all-button")?.getAttribute("aria-busy") !== "true");
  } finally {
    finishQuery?.();
    finishRun?.();
    await browser.close();
  }
});

test("the served AG Grid keeps columns aligned under the application's CSP", async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "req-grid-csp-"));
  const listener = net.createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const address = listener.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => listener.close(resolve));
  const child = spawn(process.execPath, ["--import", "tsx", "monitor-api.ts"], {
    cwd: path.join(import.meta.dirname, ".."), stdio: "ignore",
    env: { ...process.env, MONITOR_API_HOST: "127.0.0.1", MONITOR_API_PORT: String(address.port),
      MONITOR_RUN_ON_START: "false", MONITOR_INTERVAL_MINUTES: "0", REQ_FILE: path.join(scratch, "reqs.txt"),
      MONITOR_SETTINGS_FILE: path.join(scratch, "settings.json"), ARTIFACTS_DIR: path.join(scratch, "artifacts"),
      AUTH_FILE: path.join(scratch, "auth.json") },
  });
  const browser = await chromium.launch({ headless: true });
  try {
    const origin = `http://127.0.0.1:${address.port}`;
    let response: Response | undefined;
    for (let attempt = 0; attempt < 80; attempt++) {
      try { response = await fetch(origin); break; } catch { await delay(50); }
    }
    assert.ok(response, "isolated API must start");
    const policy = response.headers.get("content-security-policy") || "";
    const html = await response.text();
    const nonce = html.match(/name="ag-grid-style-nonce" content="([^"]+)"/)?.[1];
    assert.ok(nonce && policy.includes(`style-src 'self' 'nonce-${nonce}'`));
    assert.doesNotMatch(policy, /unsafe-inline/);
    const second = await fetch(origin);
    const secondNonce = (await second.text()).match(/name="ag-grid-style-nonce" content="([^"]+)"/)?.[1];
    assert.ok(secondNonce && secondNonce !== nonce && second.headers.get("content-security-policy")?.includes(`'nonce-${secondNonce}'`));
    const appAsset = await fetch(`${origin}/app.js`);
    assert.equal(appAsset.status, 200);
    assert.equal(await appAsset.text(), fs.readFileSync("dist/app.js", "utf8"), "API must serve the Vite bundle");
    assert.match(appAsset.headers.get("content-security-policy") ?? "", /script-src 'self'/);

    const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
    await page.route(`${origin}/api/dashboard`, (route) => route.fulfill({ json: {
      reqs: ["REQ001"], results: [{ req: "REQ001", projectName: "Synthetic project", status: "Pending", title: "Synthetic title" }],
      monitor: { running: false }, auth: {}, schedule: { allowed: false },
    } }));
    await page.goto(origin);
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    const row = page.locator("#req-grid .ag-center-cols-container .ag-row").first();
    await row.waitFor();
    const positions = await row.locator(".ag-cell").evaluateAll((cells) => cells.map((cell) => {
      const rect = cell.getBoundingClientRect();
      return { left: rect.left, top: rect.top, position: getComputedStyle(cell).position };
    }));
    assert.equal(positions.length, 6, "center columns separate conversation, portal, deadline and activity");
    assert.ok(positions.every((cell) => cell.position === "absolute" && cell.top === positions[0].top));
    assert.ok(positions[1].left > positions[0].left, "columns must be beside each other, not stacked");
    assert.equal(await page.locator("#req-grid style:not([nonce])").count(), 0);
  } finally {
    await browser.close();
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>((resolve) => child.once("exit", resolve));
      child.kill();
      await exited;
    }
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
