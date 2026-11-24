// ==UserScript==
// @name         Mi Asistencia 360 — Preparar REQ de análisis estático
// @namespace    req-monitor
// @version      1.1.0
// @description  Completa el formulario de análisis estático para revisión manual.
// @match        https://miasistencia360-dwp.claro.com.co/dwp/app/
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

(() => {
  "use strict";
  const target = "#/srm/profile/SRGlbtarmdevapPEC4DMPDFU6NEGUJ/srm";
  const onTarget = () => location.hash.split("?")[0] === target;
  const normalize = (text) => (text ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase().replace(/\s*\(obligatorio\)\s*|\s*\*\s*$/g, "").replace(/\s+/g, " ").trim();
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible";
  // Keep this in sync with the default template in web/index.html.
  const description = `Cordial saludo,

Se solicita amablemente su colaboración con la validación de vulnerabilidad de los códigos compartidos en el siguiente adjunto, cualquier inquietud por favor comunicarse con,

Juan Sebastian Mendez T.
juan.mendez@vasscompany.com
usuario de red:   46075453`;
  const fields = [
    ["Sede", "1 - Trabajo desde Casa"],
    ["Tipo de Operación", "Transversal"],
    ["Servicio", "Análisis de código estático Checkmarx"],
    ["Tipo de Solicitud", "Solicitud análisis de código estático"],
    ["Tipo de Cliente", "Cliente Interno"],
  ];
  const labelText = (label) => {
    const copy = label.cloneNode(true);
    copy.querySelectorAll("input, select, textarea, button").forEach((control) => control.remove());
    return copy.textContent;
  };
  const labels = (el) => [
    ...(el.labels ? [...el.labels].map(labelText) : []),
    el.getAttribute("aria-label"),
    (el.getAttribute("aria-labelledby") ?? "").split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "").join(" "),
  ];

  function findField(label, selector) {
    const matches = [...document.querySelectorAll(selector)].filter((el) =>
      visible(el) && !el.matches(":disabled") && el.getAttribute("aria-disabled") !== "true" &&
      labels(el).some((text) => normalize(text) === normalize(label)));
    return matches.length === 1 ? matches[0] : null;
  }

  async function waitFor(read, label) {
    const end = Date.now() + 3500;
    while (onTarget()) {
      const value = read();
      if (value) return value;
      if (Date.now() >= end) break;
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    throw new Error(label);
  }

  function setValue(control, value) {
    control.value = value;
    control.dispatchEvent(new Event("input", { bubbles: true }));
    control.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function select(label, value) {
    const control = await waitFor(() => findField(label, "select, [role=combobox]"), label);
    const exact = (el) => normalize(el.textContent) === normalize(value);
    if (control instanceof HTMLSelectElement) {
      const option = await waitFor(() => {
        const matches = [...control.options].filter((item) => !item.disabled && exact(item));
        return matches.length === 1 ? matches[0] : null;
      }, `${label}: ${value}`);
      setValue(control, option.value);
      return;
    }
    if (exact(control) || normalize(control.value) === normalize(value)) return;
    control.click();
    const option = await waitFor(() => {
      const ids = (control.getAttribute("aria-controls") ?? control.getAttribute("aria-owns") ?? "").split(/\s+/).filter(Boolean);
      const lists = (ids.length ? ids.map((id) => document.getElementById(id)) :
        [...document.querySelectorAll("[role=listbox]")]).filter((el) => el && visible(el));
      if (lists.length !== 1) return null;
      const matches = [...lists[0].querySelectorAll("[role=option]")].filter((el) =>
        visible(el) && !el.matches(":disabled") && el.getAttribute("aria-disabled") !== "true" && exact(el));
      return matches.length === 1 ? matches[0] : null;
    }, `${label}: ${value}`);
    option.click();
  }

  const panel = document.createElement("section");
  panel.setAttribute("aria-label", "Preparar REQ de análisis estático");
  panel.style.cssText = "position:fixed;right:1rem;bottom:1rem;z-index:10000;width:min(22rem,calc(100vw - 2rem));box-sizing:border-box;padding:1rem;background:#fff;color:#222;border:1px solid #888;border-radius:.5rem;font:14px/1.4 system-ui";
  panel.innerHTML = '<button type="button">Completar formulario</button><div role="status"></div>';
  const button = panel.querySelector("button");
  const status = panel.querySelector("[role=status]");
  button.addEventListener("click", async () => {
    if (!onTarget() || button.disabled) return;
    button.disabled = true;
    status.textContent = "Completando campos…";
    try {
      for (const [label, value] of fields) await select(label, value);
      for (const [label, selector, value] of [
        ["Dirección IP del Equipo", "input[type=text], input:not([type])", "0"],
        ["Cantidad de Usuarios que Requieren la Solicitud", "input[type=number], input[role=spinbutton]", "1"],
        ["Descripción Detallada de la Solicitud", "textarea", description],
      ]) setValue(await waitFor(() => findField(label, selector), label), value);
      status.textContent = "Formulario preparado. Revisá los datos, adjuntá el .7z y enviá la petición manualmente.";
    } catch (error) {
      status.textContent = `No se pudo completar: ${error.message}. Revisá los campos ya cargados y completá el resto manualmente.`;
    } finally {
      button.disabled = false;
    }
  });

  function syncPanel() {
    if (onTarget()) document.body.append(panel);
    else panel.remove();
  }
  window.addEventListener("hashchange", syncPanel);
  syncPanel();
})();
