// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-ALIGNMENT-GRIDS-20261207 (#12848), area 4: Admin,
// integrations and automations. Measured in the preview at 1440 wide (Admin
// hat, Fern); pages the fixture can't load were measured with their real
// markup and the page's CSS. jsdom has no layout, so the causes are pinned.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const adminRows = read("../src/views/adminRows.css");

describe("alignment: Admin pages", () => {
  it("loads the admin rows stylesheet from the admin view, not the full sheet", () => {
    expect(read("../src/views/AdminView.jsx")).toContain('import "./adminRows.css";');
    const styles = read("../src/styles.css");
    for (const selector of [".xus-plane .xus-row > .xus-av", "#admin-lifecycle .xus-row", ".procedure-holiday", "retention-policy--fixed"]) {
      expect(styles).not.toContain(selector);
    }
  });

  it("puts the avatar on the name's line and the chips at the row's end (U02-R2-20, U02-R2-24, U02-R2-26, U02-50, U04-171)", () => {
    // Directory rows were 72px without a chip and 107px with one, the avatar
    // 19px below the name; all 50 are now 72px with the avatar at the name.
    // The VP member directory shows the same card outside the admin plane.
    expect(adminRows).toContain(".xus-plane .xus-row > .xus-av, .xus-directory .xus-row > .xus-av { align-self: flex-start; }");
    expect(adminRows).toContain(":is(.xus-plane, .xus-directory) .xus-rowmain:has(> .xus-chiprow) { display: grid; grid-template-columns: minmax(0, 1fr) auto;");
    const directory = read("../src/components/AdminCommandCenter.jsx");
    expect(directory).toContain('import "../views/adminRows.css";');
    expect(directory).toContain("xus-card xus-directory role-section-target");
    expect(adminRows).toMatch(/> \.xus-chiprow \{ grid-column: 2; grid-row: 1 \/ span 2;/u);
  });

  it("sets the roster's role chips under the name, left-aligned (U02-33, U02-41; advisor and VP leadership U07-177, U04-R2-23)", () => {
    const css = read("../src/components/StaffRoster.css");
    expect(css).toContain(".ach-roster__grid > .ach-roster__row { display: grid; grid-template-columns: auto minmax(0, 1fr);");
    expect(css).toContain(".ach-roster__grid > .ach-roster__row > .ach-roster__chips { justify-content: flex-start; margin-inline-start: 0; }");
    expect(read("../src/components/StaffRoster.jsx")).toContain('import "./StaffRoster.css";');
  });

  it("keeps the own two-step row's chips on the name's line and the recovery link unruled (U02-84, U02-89)", () => {
    expect(adminRows).toContain(".xus-plane .xus-row:has(> .xus-rowact--wrap) > .xus-rowact { align-self: flex-start; }");
    expect(adminRows).toContain(".xus-plane a.xus-btn { text-decoration: none; }");
  });

  it("pins Manage event to the row's edge and centres the Event tools chevron (U02-109, U02-114, U02-112)", () => {
    expect(adminRows).toContain(".xus-plane .xus-etop--event > .xus-action-menu { margin-inline-start: auto; }");
    expect(adminRows).toContain(".xus-plane .xus-event-tools > summary::after { translate: 0 -3px; }");
  });

  it("gives Lifecycle's actions one fixed-width column (U01-78)", () => {
    expect(adminRows).toContain("#admin-lifecycle .xus-row > .xus-btn { flex: 0 0 15rem;");
  });

  it("insets Job health's rows and Handshake documents' rows like their neighbours (U01-R2-13, U01-24)", () => {
    expect(adminRows).toContain('#admin-job-health > .xus-arow { margin-inline: 24px; padding-inline: 11px; }');
    expect(adminRows).toContain('#admin-handshake-documents > .xus-row { margin-inline: 20px; }');
  });

  it("lays Configuration rows on two fixed tracks with the controls at the track's start (U01-31, U01-40, U01-41)", () => {
    expect(adminRows).toContain(".xus-plane .xus-config-row { display: grid; grid-template-columns: minmax(15rem, 1fr) minmax(0, 33rem); }");
    expect(adminRows).toContain(".xus-plane .xus-config-row > .xus-config-control { justify-content: flex-start; }");
  });

  it("aligns the retention rules and lists the platform's own deletions last (U01-80, U01-R2-12, U01-83)", () => {
    const css = read("../src/features/retention/retentionEngine.css");
    expect(css).toContain(".retention-policy-list .retention-policy__head { align-items: baseline; }");
    expect(css).toContain(".retention-policy-list > .retention-policy > .retention-policy__controls { margin-top: auto; }");
    expect(css).toMatch(/\.retention-policy-list > \.retention-policy\.retention-policy--fixed \{ grid-column: 1 \/ -1;/u);
    const panel = read("../src/features/retention/RetentionEnginePanel.jsx");
    expect(panel).toContain('import "./retentionEngine.css";');
    expect(panel).toContain('className="retention-policy retention-policy--fixed"');
    expect(panel).toMatch(/\.\.\.policies\.filter\(\(policy\) => !Object\.hasOwn\(PLATFORM_ENFORCED_RETENTION_CLASSES[\s\S]*?\.\.\.policies\.filter\(\(policy\) => Object\.hasOwn\(PLATFORM_ENFORCED_RETENTION_CLASSES/u);
  });

  it("lays the bulk member update out as one row (U01-114)", () => {
    expect(read("../src/features/memberOperations/member-operations.css")).toContain(".member-operations-bulk { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; align-items: end; }");
  });

  it("shows the appointments report's time zone as a chip with an icon (U02-R2-57)", () => {
    const panel = read("../src/components/ChapterAppointmentsPanel.jsx");
    expect(panel).toMatch(/<p className="chapter-appts__timezone">\s*<Globe size=\{14\} aria-hidden="true" \/>/u);
    expect(read("../src/components/ChapterAppointmentsPanel.css")).toMatch(/\.chapter-appts__timezone \{ display: inline-flex;[^}]*border-radius: var\(--sg-radius-pill\);/u);
  });
});

describe("alignment: integrations and automations", () => {
  it("stacks a full-width integrations field's label above its input (U09-110, U09-113, U09-101, U09-106)", () => {
    expect(read("../src/features/integrations/integrations.css")).toContain(".xus-form > label.setin-quiet-wide { display: grid; gap: 6px; }");
  });

  it("gives automation cards one height with the action at the foot (U03-92, U03-87, U03-R2-22)", () => {
    const fern = read("../src/views/fern-operations-tools.css");
    expect(fern).toMatch(/\.automation-pages__list \{\n {2}display: grid;\n {2}grid-template-columns: repeat\(auto-fit, minmax\(min\(100%, 17rem\), 1fr\)\);\n {2}align-items: stretch;/u);
    expect(fern).toMatch(/\.automation-pages__list > li > :last-child \{\n {2}margin-top: auto;/u);
    const pages = read("../src/features/automation/automationPages.css");
    expect(pages).toContain(".automation-discover__opportunities > li { display: flex; flex-direction: column; }");
    expect(pages).toContain(".automation-discover__opportunities > li > :last-child { margin-top: auto; }");
  });
});
