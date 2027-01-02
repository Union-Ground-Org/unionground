// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UG-AUDIT-WEB-PAGE-HEADER-STACK-20261207 (#12857), area 9,
// Steward and President pages. Measured in the preview at 1440 wide (Fern):
// - U10-181: the Collective actions hero stopped at x 1116 while its figures
//   and cards ran to 1350; it now spans 356 to 1350 like them.
// - U06-106: on the Events desk "New event" sat alone in a band at the top of
//   the events card; it is now in the page header's actions (x 1235, inside
//   the hero), and the band is gone.
// - U03-R2-23: Automations (and Integrations and Organization analytics,
//   which shared the rule) drew a gradient hero where every other Fern page
//   draws flat brand-deep; all are flat now, and "Shared staff workspace" is
//   sentence case like every Fern eyebrow (it was only in Spanish).
// - U04-189 (VP priorities) did not reproduce on Main: the About card ends at
//   274 and the hero starts at 294, both at x 336, the same 20px as the
//   other leadership pages.
// jsdom has no layout, so the causes are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("page header stack: Steward and President pages", () => {
  it("lets the Fern Collective actions hero span the column (U10-181)", () => {
    expect(read("../src/views/fern-campaign-workspaces.css")).toContain('.sg-app[data-fern-layout] [data-fern-campaign-workspace] .oi-hero--action { max-width: none; }');
  });

  it("puts New event in the Events desk header (U06-106)", () => {
    const desk = read("../src/views/EventsDeskView.jsx");
    expect(desk).toContain('{!refused && <span ref={setActionSlot} className="events-desk__header-action" />}');
    expect(desk).toContain("headerActionSlot={actionSlot}");
    const card = read("../src/components/EventAuthoringCard.jsx");
    expect(card).toContain("const newEventInHeader = !showHeading && Boolean(headerActionSlot);");
    expect(card).toContain("{newEventInHeader ? (newEventButton && createPortal(newEventButton, headerActionSlot)) : (");
  });

  it("draws one flat Fern hero and sentence-case eyebrows on Automations (U03-R2-23)", () => {
    for (const path of ["../src/views/fern-operations-tools.css", "../src/features/analytics/fern-analytics-desk.css"]) {
      const css = read(path);
      expect(css, path).not.toContain("linear-gradient(150deg, var(--sg-light-brand-2), var(--sg-light-brand-deep))");
      expect(css, path).toContain("background: var(--sg-light-brand-deep);");
    }
    const tools = read("../src/views/fern-operations-tools.css");
    expect(tools).toMatch(/\.fern-operations-tool :is\(\.automation-discover__eyebrow, \.xus-eyebrow\) \{\s*letter-spacing: normal;\s*text-transform: none;/u);
  });
});
