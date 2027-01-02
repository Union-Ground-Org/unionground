// @vitest-environment node
// #16739: what a form that several people share takes for a refusal. A refused save is
// forgotten, so a code that can come after the save has landed must not count as one: the
// person's own stored change would be called somebody else's. The forms themselves are in
// the *-keep-newer-* tests ("lost with 57P01").
import { describe, expect, it } from "vitest";
import { isServerRefusal, rememberSent, startEdit } from "../src/lib/sharedFormEdit.js";
import { saveMayHaveLanded } from "../src/lib/lostReply.js";

const remembered = (error) => {
  const kept = { sent: [] };
  const sent = rememberSent(kept);
  sent.add(startEdit({ hours: "Old" }), { hours: "Old" }, { hours: "New" });
  sent.refused(error);
  return kept.sent.length === 1;
};

describe("a shared form's save that failed", () => {
  it.each(["08000", "08003", "08006", "57P01", "57P02", "57P03", "PGRST001"])("may be stored after %s, with any status or none", (code) => {
    for (const status of [undefined, 500, 503]) {
      expect([isServerRefusal({ code, status }), remembered({ code, status })]).toEqual([false, true]);
      expect(saveMayHaveLanded({ code, status })).toBe(true);
    }
  });

  it.each([0, 502, 503, 504])("may be stored when status %s carries a code of the database", (status) => {
    for (const code of ["42501", "55000", "57014"]) expect(isServerRefusal({ code, status })).toBe(false);
  });

  it("may be stored after an answer without a code", () => {
    for (const error of [null, undefined, {}, { code: "" }, { code: null, status: 504 }, new TypeError("Failed to fetch")]) expect(isServerRefusal(error)).toBe(false);
  });

  // 55000: a document changed state. 57014 and 55P03: the database took the save back.
  it.each(["PT409", "40001", "42501", "22023", "23505", "P0001", "P0002", "28000", "54000", "55000", "55P03", "57014", "PGRST202", "PGRST204"])("is refused, and forgotten, after %s", (code) => {
    for (const status of [undefined, 400, 403, 409, 500]) expect([isServerRefusal({ code, status }), remembered({ code, status })]).toEqual([true, false]);
  });
});
