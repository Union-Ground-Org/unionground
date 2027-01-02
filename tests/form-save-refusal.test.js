// Tooling ledger 665 follow-up (#12692): App holds the "saved
// elsewhere" notice of a form save the editor may still recover, and shows it
// only when the editor's recovery fails.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { refusalNoticeHold } from "../src/lib/formSaveRefusal.js";

describe("refusalNoticeHold", () => {
  it("keeps a failure notice while holding and shows it once on release", () => {
    const publish = vi.fn();
    const hold = refusalNoticeHold(publish, true);
    hold.publish("Saved elsewhere", null, { failure: true });
    hold.publish("Step-up needed");
    expect(publish.mock.calls).toEqual([["Step-up needed", undefined, undefined]]);
    hold.release();
    hold.release();
    expect(publish.mock.calls).toEqual([["Step-up needed", undefined, undefined], ["Saved elsewhere", null, { failure: true }]]);
  });

  it("drops a kept notice, and passes every notice straight through when not holding", () => {
    const publish = vi.fn();
    const held = refusalNoticeHold(publish, true);
    held.publish("Saved elsewhere", null, { failure: true });
    held.drop();
    held.release();
    expect(publish).not.toHaveBeenCalled();
    const open = refusalNoticeHold(publish, false);
    expect(open.publish).toBe(publish);
  });

  it("is what App's form save publishes through, releasing the notice and the forms read only through the editor", () => {
    const app = readFileSync(resolve(process.cwd(), "src/App.jsx"), "utf8");
    const save = app.slice(app.indexOf("async function handleSaveDraft(fields)"), app.indexOf("async function handleSubmitForm("));
    expect(save).toContain('const refusalHold = refusalNoticeHold(setNotice, fields.refusalMayRecover === true);');
    expect(save).toContain("null, null, false, refusalHold.publish,");
    expect(save).toMatch(/if \(fields\.refusalMayRecover === true && isFormSavedElsewhere\(error\)\) \{[\s\S]*?error\.publishHeldRefusal = async \(\) => \{\s*refusalHold\.release\(\);\s*await refresh\(/);
    expect(save).toContain("refusalMayRecover: undefined");
  });
});
