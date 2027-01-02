// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-DISABLED-BUTTONS-20261207 (#12834), admin pages.
// Measured in the preview (Admin hat, 1280 wide, Fern and Proxy, then 320):
// every disabled admin action was the action colour faded to 50 or 55 percent
// (white on pale green, under 3:1). jsdom has no layout or cascade, so the
// rules that make one readable disabled state are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const adminRows = read("../src/views/adminRows.css");

describe("disabled buttons: admin pages", () => {
  it("draws a disabled or reason-blocked admin action as the quiet fill button.css uses, never faded", () => {
    expect(adminRows).toContain(".xus-plane .xus-btn:is(:disabled, [data-blocked-reason]) { opacity: 1; border-color: var(--sg-light-line); background: var(--muted); color: var(--sg-light-placeholder); cursor: not-allowed; }");
    // The same fill and ink as the shared Button's own disabled state.
    expect(read("../src/components/button.css")).toMatch(/\.sg-button:disabled,\.sg-button\[aria-disabled="true"\]\{background:var\(--muted\);/u);
  });

  it("keeps a form's action as wide as its label and a search's reason under its field", () => {
    expect(adminRows).toContain(".xus-plane .xus-form > .xus-btn { align-self: flex-start; }");
    expect(adminRows).toContain(".xus-plane .xus-searchrow > .busy-reason { flex-basis: 100%; margin-top: 0; }");
  });

  it("keeps these rules in the admin view's lazy sheet, not the full sheet", () => {
    expect(read("../src/views/AdminView.jsx")).toContain('import "./adminRows.css";');
    expect(read("../src/styles.css")).not.toContain(".xus-plane .xus-btn:is(:disabled");
  });
});
