import assert from "node:assert/strict";
import { test } from "node:test";
import { closureOutcome } from "../closure-outcome.ts";

test("a confirmed SLA closure without a requester response or PR approval has observations", () => {
  const noReply = "Se da cierre al REQ de acuerdo con el SLA, debido a que no se recibió respuesta por parte del usuario.";
  const noApproval = "No se adjunta documento de cierre, ya que el Pull Request del servicio no fue aprobado.";
  assert.equal(closureOutcome("Finalizado", `Solución Dada:\nBuen día,\n${noReply} ${noApproval}`), "needs_correction");
  assert.equal(closureOutcome("Finalizado", noReply), "needs_correction");
  assert.equal(closureOutcome("Finalizado", noApproval), "needs_correction");
  assert.equal(closureOutcome("Pendiente", `${noReply} ${noApproval}`), null);
  assert.equal(closureOutcome("Finalizado", "Se da cierre al REQ de acuerdo con el SLA."), "unknown");
  assert.equal(closureOutcome("Finalizado", `El usuario escribió: «${noApproval}»`), "unknown");
  assert.equal(closureOutcome("Finalizado", "Si el Pull Request no fue aprobado, se cerrará el caso."), "unknown");
  assert.equal(closureOutcome("Finalizado", `Se aprobó el pull request. ${noApproval}`), "unknown");
});

test("only a final portal status and an explicit Operations closure explain the outcome", () => {
  const rejected = "Solución Dada: Se procede al cierre del caso debido a que no cuenta con la información necesaria para continuar. Favor incluir el SSD en formato .md y crear el caso nuevamente.";
  assert.equal(closureOutcome("Finalizado", rejected), "needs_correction");
  assert.equal(closureOutcome("Finalizado", "Validación aprobada. Documentación conforme a estándares."), "approved");
  assert.equal(closureOutcome("Finalizado", '"Validación aprobada. Documentación conforme a estándares."'), "approved");
  assert.equal(closureOutcome("Finalizado", "Se procede al cierre del caso."), "unknown");
  assert.equal(closureOutcome("Finalizado", null), "unknown");
  assert.equal(closureOutcome("En curso", rejected), null);
});

test("mixed, negated or merely quoted closure language never asserts approval", () => {
  assert.equal(closureOutcome("Finalizado", "No se aprueba la solicitud: falta documentación."), "needs_correction");
  assert.equal(closureOutcome("Finalizado", "No se aprobó la validación."), "needs_correction");
  assert.equal(closureOutcome("Finalizado", "Se aprobó la validación, pero no cumple con los requisitos."), "unknown");
  assert.equal(closureOutcome("Finalizado", "Si la validación es aprobada, se procede al cierre."), "unknown");
  assert.equal(closureOutcome("Finalizado", "El usuario pregunta si cumple con los requisitos."), "unknown");
  assert.equal(closureOutcome("Finalizado", "El usuario indica ‘solicitud aprobada’; aún falta revisión de Operaciones."), "unknown");
});

test("a finalized ticket recognizes an explicit pull request approval in the Operations solution", () => {
  const solution = "Solución Dada:\nBuen día,\nDespués de las validaciones se realiza la aprobación del pull request del microservicio msdocument del nm-whatsapp-prod\nCordialmente,\nYuly Hernandez.";
  assert.equal(closureOutcome("Finalizado", solution), "approved");
  assert.equal(closureOutcome("En curso", solution), null);
  assert.equal(closureOutcome("Finalizado", "Solución Dada: No se realiza la aprobación del pull request."), "unknown");
  assert.equal(closureOutcome("Finalizado", "Solución Dada: Si se realiza la aprobación del pull request, se cerrará el caso."), "unknown");
  assert.equal(closureOutcome("Finalizado", "Solución Dada: El usuario dijo ‘se realiza la aprobación del pull request’."), "unknown");
  assert.equal(closureOutcome("Finalizado", "Solución Dada: Se realiza la aprobación del pull request, pero falta documentación."), "unknown");
});

test("a completed static analysis with no vulnerabilities and permission to continue confirms success", () => {
  const result = "Solución Dada: Se realizó el análisis de código estático. En el análisis no se identificó ninguna vulnerabilidad, por lo tanto, se puede dar continuidad al proceso. Archivos escaneados: Score: 100";
  assert.equal(closureOutcome("Finalizado", result), "approved");
  assert.equal(closureOutcome("En curso", result), null);
  assert.equal(closureOutcome("Finalizado", "Análisis de código estático. Score: 100"), "unknown");
  assert.equal(closureOutcome("Finalizado", "Se realizó el análisis de código estático. No se identificó ninguna vulnerabilidad."), "unknown");
  assert.equal(closureOutcome("Finalizado", "Si se realizó el análisis de código estático y no se identificó ninguna vulnerabilidad, se puede dar continuidad al proceso."), "unknown");
  assert.equal(closureOutcome("Finalizado", "Se realizó el análisis de código estático. Si no se identificó ninguna vulnerabilidad, se puede dar continuidad al proceso."), "unknown");
  assert.equal(closureOutcome("Finalizado", "Se realizó el análisis de código estático. El usuario dijo ‘no se identificó ninguna vulnerabilidad’. Se puede dar continuidad al proceso."), "unknown");
  assert.equal(closureOutcome("Finalizado", "No se realizó el análisis de código estático. No se identificó ninguna vulnerabilidad. Se puede dar continuidad al proceso."), "unknown");
  assert.equal(closureOutcome("Finalizado", "Se realizó el análisis de código estático. No se identificó ninguna vulnerabilidad, pero no se puede dar continuidad al proceso."), "unknown");
  assert.equal(closureOutcome("Finalizado", `${result} Sin embargo, falta documentación.`), "unknown");
});
test("recognizes explicit past-tense PR approval in an Operations closure", () => {
  const approval = "Se aprobó el pull request 97785, que integra los cambios desde la rama qa hacia master.";
  const solution = `Solución Dada:\nBuenas tardes,\nSe revisó la documentación del microservicio de ejemplo.\nSegún lo anterior cumple con el estándar de operación\n${approval}\nAtentamente:\nOperaciones`;
  assert.equal(closureOutcome("Finalizado", solution), "approved");
  assert.equal(closureOutcome("En curso", solution), null);
  assert.equal(closureOutcome("Finalizado", "No se aprobó el pull request 97785."), "needs_correction");
  assert.equal(closureOutcome("Finalizado", `Si ${approval.toLowerCase()}`), "unknown");
  assert.equal(closureOutcome("Finalizado", `El usuario escribió: «${approval}»`), "unknown");
  assert.equal(closureOutcome("Finalizado", `${approval} Falta documentación.`), "unknown");
});
test("recognizes a successful documentation validation paired with a completed PR", () => {
  const validation = "Se realiza la validación correcta de la documentación del servicio solicitado.";
  const completed = "Nota: se completa el pull request solicitado 98586";
  const solution = `Solución Dada:\nBuen Día\n${validation}\n${completed}\n--Revisa: Operaciones`;
  assert.equal(closureOutcome("Finalizado", solution), "approved");
  assert.equal(closureOutcome("En curso", solution), null);
  assert.equal(closureOutcome("Finalizado", completed), "unknown");
  assert.equal(closureOutcome("Finalizado", solution.replace("98586", "42")), "approved");
  assert.equal(closureOutcome("Finalizado", solution.replace(" 98586", "")), "approved");
  assert.equal(closureOutcome("Finalizado", validation), "unknown");
  assert.equal(closureOutcome("Finalizado", `Si ${validation.toLowerCase()} ${completed}`), "unknown");
  assert.equal(closureOutcome("Finalizado", `${validation} No se completa el pull request solicitado 98586.`), "unknown");
  assert.equal(closureOutcome("Finalizado", `${validation} El usuario escribió: «${completed}».`), "unknown");
  assert.equal(closureOutcome("Finalizado", `${solution}\nFalta documentación.`), "unknown");
});
