import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { chromium, type Page } from "playwright";

const assets: Record<string, string> = { "/": "web/index.html", "/app.js": "dist/app.js",
  "/styles.css": "web/styles.css", "/ag-grid-community.min.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.js" };

const results = ["REQ001", "REQ002", "REQ003"].map((req, index) => ({
  req, status: "En curso", conversationStatus: index ? "Respondida" : "Pendiente de respuesta", checkedAt: new Date().toISOString(),
  projectName: `Project ${index % 2 ? "B" : "A"}`, microservices: [`service-${index}`], requestDetails: { requestType: `Type ${index % 2 ? "B" : "A"}` },
  sentAt: "24/11/2026, 2:00 p. m.", title: `Title ${index}`,
}));

type Fixture = { monitor?: object; schedule?: object; failDashboard?: boolean };

async function open(page: Page, fixture: Fixture = {}) {
  await page.route("http://grid.local/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/api/dashboard") {
      if (fixture.failDashboard) return route.fulfill({ status: 503, json: { error: "unavailable" } });
      return route.fulfill({ json: { reqs: results.map(({ req }) => req), results, monitor: { running: false, ...fixture.monitor },
        auth: {}, schedule: fixture.schedule ?? { allowed: true } } });
    }
    const file = assets[pathname];
    return file ? route.fulfill({ body: fs.readFileSync(file), contentType: pathname.endsWith(".js") ? "text/javascript" :
      pathname.endsWith(".css") ? "text/css" : "text/html" }) : route.fulfill({ status: 404, body: "" });
  });
  await page.goto("http://grid.local/");
}

const quickIds = (page: Page) => page.locator("#quick-filters > [data-filter-item]").evaluateAll((items) =>
  items.map((item) => (item as HTMLElement).dataset.filterItem));
const summaryIds = (page: Page) => page.locator(".triage-strip > button:not([hidden])").evaluateAll((items) =>
  items.map((item) => (item as HTMLElement).dataset.triage));

async function openView(page: Page) {
  await page.locator("#advanced-filters > summary").click();
  await page.getByRole("button", { name: "Personalizar filtros rápidos" }).click();
  await page.locator("#settings-panel-view").waitFor();
}

async function moveViewItem(page: Page, name: string, position: string) {
  await page.locator("#settings-dialog").getByRole("button", { name: `Reordenar ${name}`, exact: true }).click();
  const move = page.getByRole("dialog", { name: `Reordenar ${name}`, exact: true });
  await move.getByLabel("Nueva posición").selectOption(position);
  await move.getByRole("button", { name: "Mover", exact: true }).click();
}

test("quick filters can be pinned, ordered, restored and persist; applied ones are never lost", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await open(page);
    await page.locator("#req-grid .ag-row").first().waitFor();
    assert.deepEqual(await quickIds(page), ["conversation", "portal", "type"]);

    await page.locator("#filter-type").fill("Type A");
    await page.getByRole("button", { name: "Quitar filtro: Tipo de REQ" }).waitFor();
    await openView(page);
    const dialog = page.locator("#settings-dialog");
    const pin = (name: string) => dialog.getByRole("switch", { name, exact: true });
    assert.equal(await pin("Conversación").isChecked(), true);
    assert.equal(await pin("Proyecto").isChecked(), false);
    assert.equal(await pin("Tipo de REQ").isChecked(), true);

    await pin("Conversación").press("Space");
    await pin("Tipo de REQ").press("Space");
    await pin("Proyecto").press("Space");
    await moveViewItem(page, "Proyecto", "0");
    assert.deepEqual(await quickIds(page), ["project", "portal"]);
    assert.match(await dialog.locator("#view-status").innerText(), /Proyecto: de la posición \d+ a la 1 de \d+\./);
    assert.equal(await page.locator("#advanced-filter-list > [data-filter-item=\"type\"]").count(), 1,
      "unpinned filters stay available in the advanced filters");
    assert.equal(await page.locator("#filter-type").inputValue(), "Type A", "hiding a filter keeps its value");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Quitar filtro: Tipo de REQ" }).waitFor();
    await page.getByText(/^Mostrando 2 de 3/).waitFor();

    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("req-monitor:view:v1") ?? "null"));
    assert.deepEqual(saved.pinnedFilters.sort(), ["portal", "project"]);

    await page.reload();
    await page.locator("#req-grid .ag-row").first().waitFor();
    assert.deepEqual(await quickIds(page), ["project", "portal"]);
    assert.equal(await page.locator("#filter-project").getAttribute("placeholder"), "Proyecto");

    await openView(page);
    await page.locator("#view-reset").click();
    assert.deepEqual(await quickIds(page), ["conversation", "portal", "type"]);
    assert.equal(await page.evaluate(() => localStorage.getItem("req-monitor:view:v1")), null);
    assert.equal(await page.locator("#filter-project").getAttribute("placeholder"), "Buscar o elegir");
  } finally {
    await browser.close();
  }
});

test("summary indicators can be hidden and reordered without changing the data", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await open(page);
    await page.locator("#req-grid .ag-row").first().waitFor();
    assert.deepEqual(await summaryIds(page), ["all", "pending", "recent", "due"]);
    const count = await page.locator("#filter-count").innerText();
    await openView(page);
    const dialog = page.locator("#settings-dialog");
    await dialog.getByRole("switch", { name: "Plazos en riesgo", exact: true }).press("Space");
    await moveViewItem(page, "Pendientes de respuesta", "0");
    assert.deepEqual(await summaryIds(page), ["pending", "all", "recent"]);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#filter-count").innerText(), count);
    await page.reload();
    await page.locator("#req-grid .ag-row").first().waitFor();
    assert.deepEqual(await summaryIds(page), ["pending", "all", "recent"]);
    assert.equal(await page.locator('[data-triage="due"] output').innerText(), "0", "a hidden indicator still computes its value");
  } finally {
    await browser.close();
  }
});

test("redundant filters are gone, old saved preferences are cleaned and applied filters stay visible", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => localStorage.setItem("req-monitor:view:v1", JSON.stringify({
      filterOrder: ["req", "status", "project", "conversation"], pinnedFilters: ["req", "status", "project", "type"],
      indicatorOrder: ["all"], visibleIndicators: ["all"],
    })));
    await open(page);
    await page.locator("#req-grid .ag-row").first().waitFor();
    for (const removed of ["#filter-req", "#filter-status"]) assert.equal(await page.locator(removed).count(), 0, `${removed} duplicated the search`);
    assert.equal(await page.locator("#req-grid .ag-header-cell-filter-button").count(), 0, "column filters duplicated the toolbar");
    assert.deepEqual(await quickIds(page), ["project", "type"], "stale ids are dropped, valid ones kept in order");
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("req-monitor:view:v1") ?? "null"));
    assert.ok(saved === null || !JSON.stringify(saved).match(/"req"|"status"/), "nothing refers to removed filters");
    await page.locator("#filter-search").fill("REQ002");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 3"));
    assert.equal(await page.locator("#advanced-count").isHidden(), false, "the advanced filters flag what is applied in them");
    await page.locator("#advanced-filters > summary").click();
    const panel = page.locator("#advanced-filter-list");
    const before = await page.locator("#req-grid").boundingBox();
    assert.equal(await panel.isVisible(), true);
    assert.equal((await page.locator("#req-grid").boundingBox())?.y, before?.y, "opening the panel never pushes the table");
    assert.equal(await page.locator('label[for="filter-project"]').isVisible(), true, "advanced controls keep their labels");
    await page.keyboard.press("Escape");
    assert.equal(await panel.isVisible(), false);
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), "SUMMARY", "focus returns to the toggle");
    await page.locator("#advanced-filters > summary").click();
    await page.mouse.click(5, 5);
    assert.equal(await panel.isVisible(), false, "clicking outside closes it");
  } finally {
    await browser.close();
  }
});

test("Limpiar filtros appears only while a filter is applied", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await open(page);
    const clear = page.getByRole("button", { name: "Limpiar filtros" });
    await clear.waitFor();
    await clear.click();
    await clear.waitFor({ state: "hidden" });
    await page.locator("#filter-search").fill("service-1");
    await clear.waitFor();
    await page.getByRole("button", { name: "Quitar filtro: Buscar" }).click();
    await clear.waitFor({ state: "hidden" });
  } finally {
    await browser.close();
  }
});

test("monitor status shows only real states, with a shape and a label, and details on demand", async () => {
  const browser = await chromium.launch();
  try {
    const cases: Array<[Fixture, string, string]> = [
      [{}, "Monitor activo", "ready"],
      [{ monitor: { activeTask: "monitor", running: true } }, "Monitor en revisión", "running"],
      [{ monitor: { authRequired: true } }, "Sesión vencida", "error"],
      [{ monitor: { exitCode: 1, finishedAt: "2026-12-01T15:00:00.000Z" } }, "Revisión con errores", "error"],
      [{ schedule: { allowed: false, reason: "fuera del horario laboral" } }, "Fuera de horario", "off"],
      [{ failDashboard: true }, "Monitor no disponible", "error"],
    ];
    for (const [fixture, label, tone] of cases) {
      const page = await browser.newPage();
      await open(page, fixture);
      await page.waitForFunction((expected) => document.querySelector("#monitor-label")?.textContent === expected, label);
      assert.equal(await page.locator("#status-dot").getAttribute("class"), `status-dot ${tone}`, label);
      await page.close();
    }
    const page = await browser.newPage();
    await open(page, { monitor: { finishedAt: "2026-12-01T15:00:00.000Z" } });
    const details = page.locator("#monitor-time");
    const pill = page.locator("#monitor-toggle");
    await page.waitForFunction(() => document.querySelector("#monitor-label")?.textContent === "Monitor activo");
    assert.equal(await details.evaluate((el) => getComputedStyle(el).visibility), "hidden", "no permanent space for the time");
    await pill.hover();
    await page.waitForFunction(() => getComputedStyle(document.querySelector("#monitor-time")!).visibility === "visible");
    assert.match(await details.innerText(), /Última revisión del monitor: 2026-12-01 10:00/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => getComputedStyle(document.querySelector("#monitor-time")!).visibility === "hidden");
    await page.mouse.move(600, 600);
    await pill.focus();
    await page.keyboard.press("Enter");
    assert.equal(await pill.getAttribute("aria-expanded"), "true");
    await page.waitForFunction(() => getComputedStyle(document.querySelector("#monitor-time")!).visibility === "visible");
    await page.mouse.click(600, 650);
    assert.equal(await pill.getAttribute("aria-expanded"), "false");
  } finally {
    await browser.close();
  }
});

test("the run area keeps its size and place whatever is selected and says what each action runs", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await open(page);
    await page.locator("#req-grid .ag-row").first().waitFor();
    const layout = () => page.evaluate(() => ["#req-grid", ".table-filter-actions", "#run-button", "#run-all-button", "#selection-bar", ".filter-bar"]
      .map((selector) => { const r = document.querySelector(selector)!.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); }));
    const none = await layout();
    assert.equal(await page.locator("#selection-bar").isVisible(), false);
    const run = page.locator("#run-button");
    assert.equal(await run.isVisible(), true, "the selection action is always in place");
    assert.equal(await run.isDisabled(), true, "and disabled until something is selected");
    assert.match(await run.getAttribute("title") ?? "", /Marca REQ en la tabla/);
    const runAll = page.getByRole("button", { name: /Ejecutar todas/ });
    assert.match(await runAll.innerText(), /Ejecutar todas \(3\)/);
    assert.match(await runAll.getAttribute("title") ?? "", /sin importar los filtros ni la selección/);
    assert.equal(await page.locator(".table-filter-actions #run-all-button").count(), 1);

    await page.locator("#req-grid .ag-row .ag-selection-checkbox").first().click();
    await page.locator("#selection-bar").waitFor();
    assert.equal(await page.locator("#selection-count").innerText(), "1 seleccionada");
    assert.match(await run.innerText(), /Ejecutar selección \(1\)/);
    assert.match(await run.getAttribute("title") ?? "", /solo las 1 REQ seleccionadas, aunque haya filtros/);
    const afterSelect = await layout();
    assert.deepEqual(afterSelect, none, `selecting changes nothing about where or how big things are ${JSON.stringify(none)} vs ${JSON.stringify(afterSelect)}`);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("#selection-bar")!).backgroundColor), "rgba(0, 0, 0, 0)",
      "no colored background groups the selection actions");
    const clear = page.getByRole("button", { name: "Quitar selección" });
    assert.equal(await clear.innerText(), "", "an icon, named for assistive technology");
    assert.equal(await clear.getAttribute("title"), "Quitar selección");
    await page.locator("#req-grid .ag-row .ag-selection-checkbox").nth(1).click();
    assert.deepEqual(await layout(), none);
    await clear.click();
    await page.locator("#selection-bar").waitFor({ state: "hidden" });
    assert.equal(await run.isDisabled(), true);
    assert.deepEqual(await layout(), none, "clearing the selection leaves the layout untouched");

    await page.locator("#filter-search").fill("service-1");
    await page.waitForFunction(() => document.querySelector("#filter-count")?.textContent?.includes("1 de 3"));
    assert.match(await page.locator("#filter-count").innerText(), /«Ejecutar todas» ignora los filtros/);
    assert.match(await runAll.innerText(), /Ejecutar todas \(3\)/, "run-all still covers every monitored REQ");
    const filtered = await layout();
    assert.equal(filtered[1][3], none[1][3], "the toolbar keeps its height when filters apply");
    assert.equal(filtered[2][0], none[2][0]);
    assert.equal(await page.locator(".ag-row-selected").count(), 0);
    await page.locator("#req-grid .ag-row .ag-selection-checkbox").first().click();
    const background = await page.locator("#req-grid .ag-row-selected").first().evaluate((row) => getComputedStyle(row).backgroundColor);
    assert.doesNotMatch(background, /^rgb\(48, 41, 81\)$/, "selected rows no longer use the strong purple");
    const add = await page.locator("#add-button").boundingBox();
    const direct = await page.locator("#lookup-button").boundingBox();
    assert.ok(add && direct && Math.abs(add.y - direct.y) < 4, "direct lookup sits next to Agregar REQ");
    for (const name of ["Cuentas", "Configuración"]) {
      const button = page.getByRole("button", { name, exact: true });
      assert.ok(await button.getAttribute("title"), `${name} has a tooltip`);
    }
  } finally {
    await browser.close();
  }
});
