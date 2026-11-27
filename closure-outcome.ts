export type ClosureOutcome = "approved" | "needs_correction" | "unknown";

/** A closed portal ticket is not evidence that the work was approved. */
export function closureOutcome(status: string | null | undefined, operationsText: string | null | undefined): ClosureOutcome | null {
  if (!/^(?:finalizad[oa]|completad[oa]|completed|finalized|closed|cerrad[oa])$/i.test(status?.trim() ?? "")) return null;
  if (!operationsText?.trim()) return "unknown";

  const text = operationsText.replace(/\s+/g, " ").trim();
  const approvalText = text.replace(/“[^”]{1,180}”|«[^»]{1,180}»|‘[^’]{1,180}’|"[^"]{1,180}"/g,
    (quoted, offset: number) => offset === 0 && quoted.length === text.length ? quoted.slice(1, -1) : " ");
  const negativeReason = /\b(?:no cuenta con|falta (?:de )?(?:informaci[oó]n|documentaci[oó]n|requisitos?)|informaci[oó]n (?:insuficiente|incompleta)|no cumple|observaciones encontradas)\b/i;
  const rejected = /\bno se (?:aprueba|aprob[oó])(?=\s|[.,;:!?]|$)/i.test(text) ||
    /\b(?:se procede al cierre|se cierra|cerramos (?:el )?caso|cierre del caso)\b.{0,180}/i.test(text) &&
    negativeReason.test(text);
  const closedWithoutReply = /(?:^|[.!?:,]\s+)se da cierre (?:al|a la) req\b[^.!?]{0,100}\bsla\b[^.!?]{0,100}\bdebido a que no se recibi[oó] respuesta por parte del (?:usuario|solicitante)\b/i.test(approvalText);
  const pullRequestNotApproved = /(?:^|[.!?:]\s+|\bya que\s+)el pull request(?: del servicio)? no fue aprobado(?=[.,;:!?]|$)/i.test(approvalText);
  const hasObservations = rejected || closedWithoutReply || pullRequestNotApproved;
  const approved = /\b(?:validaci[oó]n (?:aprobada|exitosa|satisfactoria)|(?<!no )se aprob[oó] (?:(?:la )?(?:validaci[oó]n|solicitud)|el pull request)|solicitud aprobada|se realiza la aprobaci[oó]n del pull request|sin observaciones)\b/i.test(approvalText);
  const staticAnalysisApproved = /\bse realiz[oó] el an[aá]lisis de c[oó]digo est[aá]tico\b/i.test(approvalText) &&
    /\bno se identific[oó] ninguna vulnerabilidad\b/i.test(approvalText) &&
    /\bse puede dar continuidad al proceso\b/i.test(approvalText) &&
    !/\b(?:no|si) se realiz[oó] el an[aá]lisis de c[oó]digo est[aá]tico\b|\bsi no se identific[oó] ninguna vulnerabilidad\b|\b(?:no|si) se puede dar continuidad al proceso\b/i.test(text);
  const documentationApproved = /(?:^|[.!?:]\s+|\b(?:buen d[ií]a|buenas tardes)\s+)se realiza la validaci[oó]n correcta de la documentaci[oó]n del servicio solicitado\.\s+(?:nota:\s+)?se completa el pull request solicitado(?: #?\d+)?(?=[.,;:!?]|$|\s+--\s*revisa:)/i.test(approvalText);
  if ((approved || staticAnalysisApproved || documentationApproved) && (hasObservations || negativeReason.test(text))) return "unknown";
  if (hasObservations) return "needs_correction";
  if (approved && !/\b(?:no|sin|si)\s+(?:se\s+)?(?:aprob[oó]|aprueba|validaci[oó]n aprobada|realiza la aprobaci[oó]n del pull request)(?=\s|[.,;:!?]|$)/i.test(text)) return "approved";
  if (staticAnalysisApproved || documentationApproved) return "approved";
  return "unknown";
}

export function closureOutcomeLabel(outcome: ClosureOutcome): string {
  if (outcome === "approved") return "Cierre aprobado";
  if (outcome === "needs_correction") return "Cerrada con observaciones";
  return "Cierre sin resultado claro";
}
