import assert from "node:assert/strict";
import { test } from "node:test";
import { parseReqDetails } from "../req-details.ts";
import { conversationStatus, deriveCommentCycle } from "../deadline.ts";

test("requester identity excludes avatar initial and contact details from a structured requester value", () => {
  const fields = [{ label: "Petición para", value: "A\nAlex Rivera\nID de usuario 123456\nalex@example.test" }];
  const details = parseReqDetails({ fields, headlineRequester: "Alex Rivera" });
  assert.equal(details.requester, "Alex Rivera");
  assert.equal(parseReqDetails({ fields }).requester, null);
  assert.equal(parseReqDetails({ fields, headlineRequester: "ID de usuario 123456" }).requester, null);
  assert.equal(parseReqDetails({ fields: [{ label: "Petición para", value: "Operations Team" }] }).requester,
    "Operations Team");
  assert.equal(parseReqDetails({ fields: [{ label: "Petición para", value: "A\nAlex Rivera\nOther Person" }] }).requester,
    null, "ambiguous requester values must not be guessed");
});

test("attachment-only requester comment does not become an Operations reply", () => {
  const requester = parseReqDetails({ headlineRequester: "Alex Rivera", fields: [{ label: "Petición para", value:
    "A\nAlex Rivera\nID de usuario 123456\nalex@example.test" }] }).requester;
  const comments = [{ author: "Alex Rivera", date: "4 nov 2026, 15:14",
    text: "Attachment from Request Entry", isResponse: requester !== "Alex Rivera" }];
  const cycle = deriveCommentCycle(comments, false);
  assert.equal(cycle.latestOperationsComment, null);
  assert.equal(conversationStatus(cycle, false, false), "Sin comentario de operaciones");
  const operations = deriveCommentCycle([{ ...comments[0], author: "Operations Team", isResponse: true }], false);
  assert.equal(conversationStatus(operations, false, false), "Pendiente de respuesta");
});
