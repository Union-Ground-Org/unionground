// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UG-AUDIT-WEB-PAGE-HEADER-STACK-20261207 (#12857), area 3, the
// staff desk home pages in Fern. Measured in the preview at 1440 wide: the
// section pickers on the Admin, President and Coordinator homes were 76px when a
// name wrapped beside 52px neighbours, and the President and Coordinator rows
// ended at x 1109 in a column that runs to 1370; now each is 52px across the
// column. The group directory sat above the desk's title at x 308 to 1398; it
// now follows the desk on the desk's column, 336 to 1370, as the page explainer.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("page header stack: staff desk homes", () => {
  it("puts one section picker per row across the column (U02-6, U04-127, U10-7)", () => {
    const css = read("../src/components/fernStaffHome.css");
    const rule = css.match(/\[data-fern-staff-home\] \.workspace-directory \{([^}]*)\}/u);
    expect(rule, "the staff home directory rule").not.toBeNull();
    expect(rule[1]).toContain("grid-template-columns: minmax(0, 1fr);");
    expect(rule[1]).not.toContain("auto-fit");
  });

  it("renders each desk before its group directory, so the page title comes first (U03-3, U04-124, U07-163)", () => {
    const app = read("../src/App.jsx");
    const desk = (name, view) => {
      const start = app.indexOf(`views.${name} = withPlaneGuides(<>`);
      expect(start, `${name} desk`).toBeGreaterThan(-1);
      const body = app.slice(start, app.indexOf("</>);", start));
      expect(body.indexOf(`<${view}`), `${name} opens with its desk`).toBe(`views.${name} = withPlaneGuides(<>`.length);
      return body;
    };
    for (const [name, view] of [["coordinator", "CoordinatorView"], ["vp", "VpView"], ["advisor", "AdvisorView"]]) {
      const body = desk(name, view);
      expect(body.indexOf("<PlaneGroupDirectory "), `${name} directory after the desk`).toBeGreaterThan(body.indexOf(`<${view}`));
    }
    const steward = desk("steward", "StewardView");
    expect(steward.indexOf("<StewardSharedAccessPanel "), "steward directory after the desk").toBeGreaterThan(steward.indexOf("<StewardView"));
  });

  it("sets the group directory on the desk's column, as the page explainer is", () => {
    const view = read("../src/features/chapterAccess/StewardGroupDirectory.jsx");
    expect(view).toContain('className="institutional-section chapter-access plane-group-directory"');
    const css = read("../src/features/chapterAccess/chapterAccess.css");
    expect(css).toContain(".app-column:not(.ugalt *) > * > .plane-group-directory { margin: 0 28px 20px; }");
    expect(css).toContain("@media (max-width: 720px) { .app-column:not(.ugalt *) > * > .plane-group-directory { margin-inline: 16px; } }");
    // The column it matches: the page explainer's own inset beside the desk.
    const explainer = read("../src/features/pageExplainers/pageExplainer.css");
    expect(explainer).toMatch(/\.app-column:not\(\.ugalt \*\) > \* > \.page-explainer \{[^}]*margin: 0 28px 20px/u);
  });
});
