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
    const pin = (name: string) => dialog.getByRole("button", { name: `Fijar «${name}» en la barra principal` });
    assert.equal(await pin("Conversación").getAttribute("aria-pressed"), "true");
    assert.equal(await pin("Proyecto").getAttribute("aria-pressed"), "false");
    assert.match(await dialog.locator('[data-view-id="type"]').innerText(), /Fijado/);

    await pin("Conversación").click();
    await pin("Tipo de REQ").click();
    await pin("Proyecto").click();
    await dialog.getByRole("button", { name: "Subir Proyecto" }).click();
    assert.deepEqual(await quickIds(page), ["project", "portal"]);
    assert.match(await dialog.locator("#view-status").innerText(), /Proyecto en la posición 1 de 2/);
    assert.equal(await page.locator("#advanced-filter-list > [data-filter-item=\"type\"]").count(), 1,
      "unpinned filters stay available in the advanced filters");
    assert.equal(await page.locator("#filter-type").inputValue(), "Type A", "hiding a filter keeps its value");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Quitar filtro: Tipo de REQ" }).waitFor();
    await page.getByText("Mostrando 2 de 3", { exact: true }).waitFor();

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
    await dialog.getByRole("button", { name: "Mostrar «Plazos en riesgo» en el resumen" }).click();
    await dialog.getByRole("button", { name: "Subir Pendientes de respuesta" }).click();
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

test("the selection bar appears with a selection and execution actions live in the table toolbar", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await open(page);
    await page.locator("#req-grid .ag-row").first().waitFor();
    assert.equal(await page.locator("#selection-bar").isVisible(), false);
    assert.equal(await page.locator("#run-button").isVisible(), false, "no selection action without a selection");
    const runAll = page.getByRole("button", { name: "Ejecutar todas" });
    assert.match(await runAll.innerText(), /Ejecutar todas \(3\)/);
    assert.match(await runAll.getAttribute("title") ?? "", /sin importar los filtros ni la selección/);
    assert.equal(await page.locator(".section-heading #run-all-button").count(), 0);
    assert.equal(await page.locator(".table-filter-actions #run-all-button").count(), 1);
    await page.locator("#req-grid .ag-row .ag-selection-checkbox").first().click();
    await page.locator("#selection-bar").waitFor();
    assert.match(await page.locator("#selection-bar").innerText(), /1 seleccionada[\s\S]*Ejecutar selección/);
    await page.getByRole("button", { name: "Quitar selección" }).click();
    await page.locator("#selection-bar").waitFor({ state: "hidden" });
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
