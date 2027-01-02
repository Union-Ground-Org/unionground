// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UG-AUDIT-WEB-PAGE-HEADER-STACK-20261207 (#12857), area 2, Admin
// pages, in Fern. Measured in the preview (Admin hat, 1440 wide): Job health and
// Organization audit now show one dark page hero (133px) each, and their card
// heads are card heads. The welcome and imports notes start on the section's
// content edge (x 355, as the heading) at 14px instead of 18px in at the body
// size. jsdom has no layout, so the causes are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("page header stack: Admin pages", () => {
  it("gives Job health the Fern tool header like the other Admin pages (U01-97)", () => {
    const admin = read("../src/views/AdminView.jsx");
    const exclusion = admin.match(/const fernTool = usesFernLayout\(theme\) && section\s+&& !(\[[^\]]*\])\.includes\(section\)/u);
    expect(exclusion, "the Fern tool exclusion list").not.toBeNull();
    expect(exclusion[1]).toBe('["overview", "admin-automation-control"]');
  });

  it("keeps the Job health and Organization audit card heads out of the page-hero style (U01-53, U01-97)", () => {
    const css = read("../src/views/fern-operations-tools.css");
    expect(css).not.toContain("#admin-organization-audit, #admin-job-health) > .xus-cardhead");
    // The two pages that keep a hero of their own still have it.
    expect(css).toContain('.fern-operations-tool[data-mi1-surface="integrations"] > .phead\n)');
    expect(css).toContain('.fern-operations-tool[data-mi1-surface="automation-control-room"] .automation-pages__masthead,');
  });

  it("sets the welcome and imports notes on the section's content edge at body size (U01-127, U01-137)", () => {
    const css = read("../src/features/memberOperations/member-operations.css");
    expect(css).toMatch(/^\.member-operations-section > \.member-operations-note \{ margin: 0 0 14px; font-size: 14px; \}$/mu);
    const view = read("../src/features/memberOperations/MemberOperations.jsx");
    // Both notes the audit marked sit directly in a section.
    expect(view).toMatch(/<section className="member-operations-section"[^>]*>\s*<div className="member-operations-heading">[\s\S]*?<\/div>\s*<p className="member-operations-note">\{t\("memberOperations\.welcome\.note"/u);
    expect(view).toContain('<p className="member-operations-note">{t("memberOperations.imports.note")}</p>');
  });
});
