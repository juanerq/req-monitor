// ==UserScript==
// @name         Mi Asistencia 360 — Validación de SSD y Código
// @namespace    req-monitor
// @version      1.3.0
// @match        https://miasistencia360-dwp.claro.com.co/dwp/app/
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

(() => {
  "use strict";
  const target = "#/srm/profile/SRGlbtarmdevapPFNGCDPEQKQ2WYY4/srm";
  const onTarget = () => location.hash.split("?")[0] === target;
  const normalize = (value) => (value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase().replace(/\s*\(obligatorio\)\s*|\s*\*\s*$/g, "").replace(/\s+/g, " ").trim();
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible";
  const enabled = (el) => !el.matches(":disabled") && el.getAttribute("aria-disabled") !== "true";
  const fields = [
    ["Sede", "1 - Trabajo desde Casa"],
    ["Tipo de Operación", "Transversal"],
    ["Aplicación", "Openshift::On - Premise"],
    ["Tipo de Solicitud", "Validación de SSD & Código"],
    ["Tipo de Cliente", "Cliente Interno"],
  ];

  function unique(items, matches) {
    const found = [...items].filter(matches);
    return found.length === 1 ? found[0] : null;
  }

  function field(label, selector) {
    return unique(document.querySelectorAll(selector), (el) => {
      if (!visible(el) || !enabled(el)) return false;
      const labels = [...(el.labels ?? [])].map((item) => {
        const copy = item.cloneNode(true);
        copy.querySelectorAll("input, select, textarea, button").forEach((child) => child.remove());
        return copy.textContent;
      });
      labels.push(el.getAttribute("aria-label"));
      labels.push((el.getAttribute("aria-labelledby") ?? "").split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "").join(" "));
      return labels.some((text) => normalize(text) === normalize(label));
    });
  }

  async function waitFor(find, label) {
    const end = Date.now() + 3500;
    while (onTarget() && Date.now() < end) {
      const result = find();
      if (result) return result;
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    throw new Error(label);
  }

  function setValue(el, value) {
    if (!onTarget()) throw new Error("El formulario ya no está abierto");
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function choose(label, value) {
    const clientTrigger = 'button[type="button"][aria-haspopup="listbox"][aria-controls]';
    const control = await waitFor(() => field(label, "select, [role=combobox]") ||
      (label === "Tipo de Cliente" && field(label, clientTrigger)), label);
    const exact = (el) => normalize(el.textContent) === normalize(value);
    if (control instanceof HTMLSelectElement) {
      const option = await waitFor(() => unique(control.options, (el) => enabled(el) && exact(el)), `${label}: ${value}`);
      setValue(control, option.value);
      return;
    }
    if (exact(control) || normalize(control.value) === normalize(value)) return;
    const portalClient = label === "Tipo de Cliente" && control.id &&
      control.matches('adapt-rx-select button[adaptdropdownanchor][role="combobox"]');
    const selectable = (el) => visible(el) && enabled(el) && exact(el) &&
      !el.matches("button[type=submit], input[type=submit]");
    if (control.getAttribute("aria-expanded") !== "true") control.click();
    const option = await waitFor(() => {
      // The portal pairs each option ID with its trigger ID, even without aria-controls.
      if (portalClient) {
        const prefix = `${control.id}_popup-`;
        return unique(document.querySelectorAll('button[type="button"][role="option"][id]'), (el) =>
          el.id.startsWith(prefix) && /^\d+$/.test(el.id.slice(prefix.length)) && selectable(el));
      }
      const ids = (control.getAttribute("aria-controls") ?? control.getAttribute("aria-owns") ?? "").split(/\s+/).filter(Boolean);
      const lists = ids.length ? ids.map((id) => document.getElementById(id)) : document.querySelectorAll("[role=listbox]");
      const list = unique(lists, (el) => el && visible(el));
      return list && unique(list.querySelectorAll('[role="option"]'), selectable);
    }, `${label}: ${value}`);
    if (!onTarget()) throw new Error(label);
    option.click();
    if (portalClient || control.matches(clientTrigger)) {
      await waitFor(() => {
        const current = portalClient ? document.getElementById(control.id) : field(label, clientTrigger);
        const display = portalClient ? current?.querySelector(".rx-select__search-button-title") ?? current : current;
        return display && current.getAttribute("aria-expanded") !== "true" && exact(display);
      }, `${label}: no se confirmó ${value}`);
    }
  }

  const panel = document.createElement("section");
  panel.setAttribute("aria-label", "Preparar REQ de SSD y Código");
  panel.style.cssText = "position:fixed;right:1rem;bottom:1rem;z-index:10000;width:min(23rem,calc(100vw - 2rem));box-sizing:border-box;padding:1rem;background:#fff;color:#222;border:1px solid #888;border-radius:.5rem;font:14px/1.4 system-ui";
  panel.innerHTML = `<label>Descripción copiada del tablero
    <textarea rows="5" style="display:block;width:100%;box-sizing:border-box"></textarea></label>
    <button type="button">Completar formulario SSD</button><div role="status"></div>`;
  const input = panel.querySelector("textarea");
  const button = panel.querySelector("button");
  const status = panel.querySelector("[role=status]");
  button.addEventListener("click", async () => {
    if (!onTarget() || button.disabled) return;
    const description = input.value.trim();
    if (!description) {
      status.textContent = "Pegá primero la descripción copiada del tablero.";
      return;
    }
    button.disabled = true;
    status.textContent = "Completando campos…";
    try {
      for (const [label, value] of fields) await choose(label, value);
      const label = "Descripción Detallada de la Solicitud";
      setValue(await waitFor(() => field(label, "textarea"), label), description);
      status.textContent = "Formulario preparado. Adjuntá el HLS y, si corresponde, los avales de consumo a legados. Revisá y enviá la solicitud manualmente.";
    } catch (error) {
      status.textContent = `No se pudo completar: ${error.message}. Revisá lo cargado y completá lo que falte manualmente.`;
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
