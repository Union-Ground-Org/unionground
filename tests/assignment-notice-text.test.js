// @vitest-environment node
// #15811: the page says who was told about an assignment from the server's
// answer, and says that nobody was when the database does not tell anybody.
import { expect, it } from "vitest";
import { assignmentNoticeText, assignmentNotToldText, assignmentUnknownText, bulkAssignmentNoticeText } from "../src/lib/assignmentNoticeText.js";

it("names the people who were told, in both languages", () => {
  const answer = { steward: "told", formerSteward: "told", member: "told" };
  expect(assignmentNoticeText("en", answer)).toBe("Told in Union Ground: the committee member, the committee member who had the issue, and the worker.");
  expect(assignmentNoticeText("es", answer)).toBe("Recibieron un aviso en Union Ground: miembro del comité, miembro del comité que tenía el asunto y trabajador.");
});

it("says who was not told and asks the reader to tell them, and leaves the reader out", () => {
  expect(assignmentNoticeText("en", { steward: "told", formerSteward: "not_told", coordinator: "self" }))
    .toBe("Told in Union Ground: the committee member. Not told: the committee member who had the issue. Tell them yourself.");
  expect(assignmentNoticeText("en", { coordinator: "self" })).toBe("");
  expect(assignmentNotToldText("en", { steward: "told", member: "not_told" })).toBe("Not told: the worker. Tell them yourself.");
});

it("never claims a notice the server did not report", () => {
  expect(assignmentNoticeText("en", {})).toBe("");
  for (const nothing of [null, undefined, ""]) {
    expect(assignmentNoticeText("en", nothing)).toMatch(/^The people on this issue were not told automatically\./);
    expect(assignmentNoticeText("es", nothing)).toMatch(/^Las personas a cargo del asunto no recibieron un aviso automático\./);
  }
});

it("claims neither that somebody was told nor that nobody was when the answer was lost", () => {
  expect(assignmentUnknownText("en")).toBe("The answer to your earlier save was lost, so it is not known who was told. Check with them yourself.");
  expect(assignmentUnknownText("es")).toBe("Se perdió la respuesta a lo que guardaste antes, así que no se sabe quién recibió un aviso. Compruébalo tú con esas personas.");
});

it("sums up a batch, and one unanswered case is enough to say that nobody was told", () => {
  expect(bulkAssignmentNoticeText("en", [])).toBe("");
  expect(bulkAssignmentNoticeText("en", [{}, {}])).toBe("");
  expect(bulkAssignmentNoticeText("en", [{ steward: "told", member: "told" }, {}])).toBe("Told in Union Ground about these issues: the committee member and the worker.");
  // Only the coordinator changed: nobody else is named as told.
  expect(bulkAssignmentNoticeText("en", [{ coordinator: "told" }, { coordinator: "told" }])).toBe("Told in Union Ground about these issues: the campaign lead.");
  expect(bulkAssignmentNoticeText("es", [{ coordinator: "told" }])).toBe("Recibieron un aviso en Union Ground sobre estos asuntos: líder de campaña.");
  expect(bulkAssignmentNoticeText("en", [{ coordinator: "self" }])).toBe("");
  expect(bulkAssignmentNoticeText("es", [null, { steward: "told" }])).toMatch(/^Las personas a cargo de estos asuntos no recibieron un aviso automático\./);
});
