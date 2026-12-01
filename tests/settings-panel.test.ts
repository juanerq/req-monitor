import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { chromium, type Page } from "playwright";

const assets: Record<string, string> = { "/": "web/index.html", "/app.js": "dist/app.js",
  "/styles.css": "web/styles.css", "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" };

function fixture(settings = { intervalMinutes: 15, allowOutsideHoursRuns: false }) {
  const calls: { path: string; body: unknown }[] = [];
  const state = { settings: { ...settings }, activeTask: null as string | null };
  return { calls, state };
}

async function open(page: Page, server: ReturnType<typeof fixture>) {
  await page.route("http://grid.local/**", (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname === "/api/dashboard") return route.fulfill({ json: { reqs: ["REQ001"], results: [{ req: "REQ001", status: "En curso", checkedAt: new Date().toISOString() }],
      monitor: { running: false, activeTask: server.state.activeTask }, auth: {}, schedule: { allowed: true },
      settings: { ...server.state.settings, teamsWebhook: { count: 0, destinations: [] } } } });
    if (pathname === "/api/settings/interval" || pathname === "/api/settings/outside-hours") {
      const body = request.postDataJSON() as Record<string, number | boolean>;
      server.calls.push({ path: pathname, body });
      Object.assign(server.state.settings, body);
      return route.fulfill({ json: body });
    }
    if (pathname === "/api/backups") return route.fulfill({ json: { settings: { schedule: { enabled: false, everyHours: 24 }, retention: { keep: 7 } },
      key: { configured: false, acknowledged: false }, drive: { clientId: "", secretSaved: false, connected: false, link: { status: "idle" } },
      history: [], lastSuccess: null, nextDue: null } });
    const file = assets[pathname];
    return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
      pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404, body: "" });
  });
  await page.goto("http://grid.local/");
  await page.locator("#req-grid .ag-row").first().waitFor();
  await page.getByRole("button", { name: "Configuración", exact: true }).click();
}

test("settings is one window with categories, shows only the selected one and supports the keyboard", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await open(page, fixture());
    const dialog = page.getByRole("dialog", { name: "Configuración", exact: true });
    await dialog.waitFor();
    assert.equal(await page.getByRole("heading", { name: "Configuración del monitoreo" }).count(), 0);
    const tabs = dialog.getByRole("tab");
    assert.deepEqual(await tabs.evaluateAll((items) => items.map((item) => item.querySelector(".tab-label")?.textContent)),
      ["Apariencia y vista", "Monitoreo", "Notificaciones", "Copias de seguridad"]);
    assert.equal(await tabs.evaluateAll((items) => items.every((item) => item.querySelector("svg"))), true, "every category has an icon");
    assert.equal(await dialog.getByRole("tablist").getAttribute("aria-orientation"), "vertical");
    const visiblePanels = () => dialog.locator('[role="tabpanel"]:not([hidden])').evaluateAll((items) => items.map((item) => item.id));
    assert.deepEqual(await visiblePanels(), ["settings-panel-view"]);
    assert.match(await tabs.nth(1).innerText(), /Activo · cada 15 min · horario laboral/);
    assert.match(await tabs.nth(2).innerText(), /Sin configurar/);

    await tabs.nth(0).focus();
    await page.keyboard.press("ArrowDown");
    assert.deepEqual(await visiblePanels(), ["settings-panel-monitoring"]);
    assert.equal(await page.evaluate(() => document.activeElement?.id), "settings-tab-monitoring");
    await page.keyboard.press("End");
    assert.deepEqual(await visiblePanels(), ["settings-panel-backups"]);
    await page.keyboard.press("Home");
    assert.deepEqual(await visiblePanels(), ["settings-panel-view"]);
    assert.equal(await tabs.evaluateAll((items) => items.filter((item) => item.tabIndex === 0).length), 1, "one tab stop for the list");
    const labelled = await dialog.locator('[role="tabpanel"]').evaluateAll((panels) =>
      panels.every((panel) => document.getElementById(panel.getAttribute("aria-labelledby")!)?.getAttribute("aria-controls") === panel.id));
    assert.equal(labelled, true);

    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.id), "settings-button", "focus returns to the gear");
    await page.locator("#advanced-filters > summary").click();
    await page.getByRole("button", { name: "Personalizar filtros rápidos" }).click();
    assert.equal(await page.locator("#settings-panel-view").isVisible(), true, "the filters shortcut lands on Appearance");
    assert.equal(await page.locator("dialog[open]").count(), 1);
  } finally {
    await browser.close();
  }
});

test("monitoring uses a switch and clear schedule options, and changes stay pending until saved", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const server = fixture();
    await open(page, server);
    await page.getByRole("tab", { name: /Monitoreo/ }).click();
    const monitor = page.getByRole("switch", { name: "Monitor automático" });
    assert.equal(await monitor.isChecked(), true);
    assert.equal(await page.locator("#interval-minutes").inputValue(), "15");
    assert.equal(await page.getByRole("radio", { name: /Solo en horario laboral/ }).isChecked(), true, "the current schedule is selected");
    assert.equal(await page.locator("#settings-savebar").isHidden(), true);

    await monitor.uncheck();
    assert.equal(await page.locator("#monitor-interval-row").isHidden(), true, "the interval only shows while the monitor is on");
    await page.getByRole("radio", { name: /En cualquier horario/ }).check();
    await page.locator("#settings-savebar").waitFor();
    assert.match(await page.getByRole("tab", { name: /Monitoreo/ }).innerText(), /●/, "the category flags pending changes");
    assert.equal(server.calls.length, 0, "nothing is saved until confirmed");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await page.getByText("Monitoreo actualizado").waitFor();
    assert.deepEqual(server.calls, [
      { path: "/api/settings/interval", body: { intervalMinutes: 0 } },
      { path: "/api/settings/outside-hours", body: { allowOutsideHoursRuns: true } },
    ]);
    assert.match(await page.getByRole("tab", { name: /Monitoreo/ }).innerText(), /Pausado/);
    assert.equal(await page.getByRole("radio", { name: /En cualquier horario/ }).isChecked(), true);

    await monitor.check();
    assert.equal(await page.locator("#interval-minutes").inputValue(), "15", "turning it back on restores the last interval");
    await page.locator("#interval-minutes").fill("0");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await page.getByText("El intervalo debe ser un número entero entre 1 y 1440 minutos").waitFor();
    assert.equal(server.calls.length, 2, "an invalid interval is not sent");
    await page.locator("#interval-minutes").fill("30");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await page.waitForFunction(() => document.querySelector("#settings-savebar")?.hasAttribute("hidden"));
    assert.deepEqual(server.calls.at(-1), { path: "/api/settings/interval", body: { intervalMinutes: 30 } });
    assert.match(await page.getByRole("tab", { name: /Monitoreo/ }).innerText(), /cada 30 min · cualquier horario/);
  } finally {
    await browser.close();
  }
});

test("closing or switching category with pending changes is blocked; discarding keeps the saved values", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const server = fixture();
    await open(page, server);
    await page.getByRole("tab", { name: /Monitoreo/ }).click();
    await page.locator("#interval-minutes").fill("45");
    await page.getByRole("button", { name: "Cerrar configuración" }).click();
    assert.equal(await page.locator("#settings-dialog").isVisible(), true, "the close button respects pending changes");
    assert.match(await page.locator("#settings-savebar").innerText(), /Guarda o descarta los cambios para continuar/);
    assert.equal(await page.evaluate(() => document.activeElement?.id), "settings-save", "focus goes to the way out");
    await page.getByRole("tab", { name: /Notificaciones/ }).click();
    assert.equal(await page.locator("#settings-panel-monitoring").isVisible(), true);
    await page.getByRole("button", { name: "Descartar" }).click();
    assert.equal(await page.locator("#interval-minutes").inputValue(), "15");
    await page.getByRole("tab", { name: /Notificaciones/ }).click();
    assert.equal(await page.locator("#settings-panel-notifications").isVisible(), true);
    assert.equal(server.calls.length, 0);
    // The click on the backdrop does not close the window either.
    await page.mouse.click(4, 400);
    assert.equal(await page.locator("#settings-dialog").isVisible(), true);
  } finally {
    await browser.close();
  }
});

test("help icons explain in place and the window fits small screens without horizontal scroll", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 780 } });
    await open(page, fixture());
    await page.getByRole("tab", { name: /Monitoreo/ }).click();
    const help = page.getByRole("button", { name: "Ayuda sobre el horario de ejecución" });
    assert.equal(await help.getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator("#help-schedule").isHidden(), true);
    await help.click();
    assert.equal(await help.getAttribute("aria-expanded"), "true");
    assert.match(await page.locator("#help-schedule").innerText(), /lunes a viernes/);
    assert.equal(await page.locator("dialog[open]").count(), 1, "help never opens another window");
    for (const tab of ["view", "monitoring", "notifications", "backups"]) {
      await page.locator(`#settings-tab-${tab}`).click();
      const overflow = await page.evaluate(() => {
        const content = document.querySelector("#settings-content")!;
        const dialog = document.querySelector("#settings-dialog")!.getBoundingClientRect();
        return [content.scrollWidth > content.clientWidth, dialog.width <= innerWidth, document.documentElement.scrollWidth <= innerWidth];
      });
      assert.deepEqual(overflow, [false, true, true], `${tab} fits a 390px screen`);
    }
    const header = await page.locator(".settings-header").boundingBox();
    const nav = await page.locator(".settings-nav").boundingBox();
    assert.ok(header && nav && header.y >= 0 && nav.y >= header.y + header.height - 1, "header and categories stay in view");
    await page.locator("#settings-content").evaluate((element) => { element.scrollTop = element.scrollHeight; });
    assert.equal(await page.locator(".settings-header").isVisible(), true);
    assert.equal(await page.locator("#settings-tab-view").isVisible(), true);
  } finally {
    await browser.close();
  }
});
