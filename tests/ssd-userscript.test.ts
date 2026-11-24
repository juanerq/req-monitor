import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

for (const clientControl of ["select", "listbox button", "portal dropdown"]) test(`SSD userscript fills the form with a ${clientControl} without submitting`, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const portal = "https://miasistencia360-dwp.claro.com.co/dwp/app/";
    await page.route(`${portal}**`, (route) => route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<form onsubmit="event.preventDefault(); this.dataset.submitted = 'yes'">
        <label>Sede <select><option></option><option>1 - Trabajo desde Casa</option></select></label>
        <label>Tipo de Operación <select onchange="document.querySelector('#application').disabled = false"><option></option><option>Transversal</option></select></label>
        <label>Aplicación <select id="application" disabled><option></option><option>Openshift::On - Premise</option></select></label>
        <label>Tipo de Solicitud <select><option></option><option>Validación de SSD &amp; Código</option></select></label>
        ${clientControl === "portal dropdown" ? `
        <adapt-rx-select><div adaptdropdown>
          <button id="client" adaptdropdownanchor type="button" role="combobox" aria-label="Tipo de Cliente"
            aria-haspopup="listbox" aria-expanded="false" onclick="
              document.getElementById('client-popup').hidden = false;
              this.setAttribute('aria-expanded', 'true')">
            <div class="rx-select__search-button-title">Seleccionar</div>
          </button>
        </div></adapt-rx-select>` : clientControl === "select" ? `<label>Tipo de Cliente <select><option></option><option>Cliente Interno</option></select></label>` : `
        <label id="client-label" for="client">Tipo de Cliente (obligatorio)</label>
        <button id="client" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="clients"
          onclick="document.getElementById('clients').hidden = false; this.setAttribute('aria-expanded', 'true')">Seleccionar</button>
        <div id="clients" role="listbox" hidden>
          <button type="button" role="option">Cliente Empresa</button>
          <button type="button" role="option" onclick="
            const client = document.getElementById('client');
            client.textContent = this.textContent;
            client.setAttribute('aria-expanded', 'false');
            this.parentElement.hidden = true">Cliente Interno</button>
        </div>`}
        <label>Descripción Detallada de la Solicitud (obligatorio)<textarea></textarea></label>
        <label>Número de Contacto <input value="0000000000"></label>
        <input type="file"><button>Enviar</button></form>
        ${clientControl === "portal dropdown" ? `
        <div role="listbox">
          <button type="button" id="other_popup-1" role="option" onclick="this.dataset.clicked = 'yes'">Cliente Interno</button>
        </div>
        <div id="client-popup" hidden>
          <button type="button" id="client_popup-0" role="option">Cliente Empresa</button>
          <button type="button" id="client_popup-1" role="option" aria-selected="false" onclick="
            const client = document.getElementById('client');
            client.querySelector('.rx-select__search-button-title').textContent = this.textContent.trim();
            client.setAttribute('aria-expanded', 'false');
            this.setAttribute('aria-selected', 'true');
            this.parentElement.hidden = true"><adapt-highlight>Cliente Interno</adapt-highlight></button>
        </div>` : ""}`,
    }));
    await page.goto(`${portal}#/catalog`);
    await page.addScriptTag({ path: "userscripts/ssd-code-req.user.js" });
    assert.equal(await page.getByRole("button", { name: "Completar formulario SSD" }).count(), 0);
    await page.evaluate(() => { location.hash = "#/srm/profile/SRGlbtarmdevapPFNGCDPEQKQ2WYY4/srm"; });
    const message = "Buenos días,\n\nNombre de microservicio: example-api\n\nNota: Revisar el cambio.";
    await page.getByLabel("Descripción copiada del tablero").fill(message);
    await page.getByRole("button", { name: "Completar formulario SSD" }).click();
    await page.getByRole("status").getByText(/Formulario preparado|No se pudo completar/).waitFor({ timeout: 5000 });
    assert.match(await page.getByRole("status").innerText(), /^Formulario preparado/);
    for (const [label, value] of [["Sede", "1 - Trabajo desde Casa"], ["Tipo de Operación", "Transversal"],
      ["Aplicación", "Openshift::On - Premise"], ["Tipo de Solicitud", "Validación de SSD & Código"]]) {
      assert.equal(await page.getByRole("combobox").filter({ has: page.locator("option").getByText(value, { exact: true }) }).inputValue(), value, label);
    }
    if (clientControl === "select") {
      assert.equal(await page.getByRole("combobox").filter({ has: page.locator("option").getByText("Cliente Interno", { exact: true }) }).inputValue(), "Cliente Interno");
    } else {
      assert.equal(await page.locator("#client").innerText(), "Cliente Interno");
    }
    if (clientControl === "portal dropdown") {
      assert.equal(await page.locator("#client_popup-1").getAttribute("aria-selected"), "true");
      assert.equal(await page.locator("#other_popup-1").getAttribute("data-clicked"), null);
    }
    assert.equal(await page.getByLabel(/Descripción Detallada/).inputValue(), message);
    assert.equal(await page.getByLabel("Número de Contacto").inputValue(), "0000000000");
    assert.equal(await page.locator("input[type=file]").inputValue(), "");
    assert.equal(await page.locator("form").getAttribute("data-submitted"), null);
  } finally {
    await browser.close();
  }
});
