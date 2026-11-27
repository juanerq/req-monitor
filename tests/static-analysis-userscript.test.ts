import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright";

test("userscript fills the static-analysis form without submitting or attaching files", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("https://miasistencia360-dwp.claro.com.co/**", (route) => route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<form id="request" onsubmit="event.preventDefault(); document.body.dataset.submitted = 'yes'">
        <label>Sede <select><option></option><option>1 - Trabajo desde Casa</option></select></label>
        <button type="button" role="combobox" aria-label="Tipo de Operacion (obligatorio)"
          onclick="document.querySelector('[role=listbox]').hidden = false">Elegir</button>
        <div hidden role="listbox"><button type="button" role="option" onclick="
          document.querySelector('[role=combobox]').textContent = this.textContent;
          this.parentElement.hidden = true; document.querySelector('#service').disabled = false
        ">Transversal</button></div>
        <label>Servicio <select id="service" disabled><option></option><option>Análisis de código estático Checkmarx</option></select></label>
        <label>Tipo de Solicitud <select><option></option><option>Solicitud análisis de código estático</option></select></label>
        <label>Tipo de Cliente <select><option></option><option>Cliente Interno</option></select></label>
        <label>Direccion IP del Equipo <input></label>
        <label>Cantidad de Usuarios que Requieren la Solicitud <input type="number"></label>
        <label>Descripcion Detallada de la Solicitud <textarea></textarea></label>
        <input type="file"><button type="submit">Enviar petición</button></form>`,
    }));
    await page.goto("https://miasistencia360-dwp.claro.com.co/dwp/app/#/srm/profile/SRGlbtarmdevapPEC4DMPDFU6NEGUJ/srm");
    await page.addScriptTag({ path: "userscripts/static-analysis-req.user.js" });
    assert.equal(await page.getByLabel("Descripción para preparar la REQ").count(), 0);
    await page.getByRole("button", { name: "Completar formulario" }).click();
    const status = page.getByText(/Formulario preparado|No se pudo completar/);
    await status.waitFor({ timeout: 6000 });
    assert.match(await status.innerText(), /Formulario preparado/);
    assert.equal(await page.locator("#service").inputValue(), "Análisis de código estático Checkmarx");
    assert.equal(await page.getByLabel("Direccion IP del Equipo").inputValue(), "0");
    assert.equal(await page.getByLabel("Cantidad de Usuarios que Requieren la Solicitud").inputValue(), "1");
    const template = fs.readFileSync("web/index.html", "utf8").match(/<pre class="creation-message">([\s\S]*?)<\/pre>/);
    assert.ok(template, "the dashboard must provide a default description");
    assert.equal(await page.getByLabel("Descripcion Detallada de la Solicitud").inputValue(), template[1]);
    assert.equal(await page.locator("input[type=file]").inputValue(), "");
    assert.equal(await page.locator("body").getAttribute("data-submitted"), null);
  } finally {
    await browser.close();
  }
});
