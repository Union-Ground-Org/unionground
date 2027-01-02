import { describe, expect, it } from "vitest";
import { explicitHatAllowsView } from "../src/App.jsx";

// The demo's Organizer opens every page on its own rail (Meetings, Messages,
// Search). That is the demo's only: a signed-in Organizer's gate is unchanged.
const RAIL_VIEWS = [["events", "/m/events"], ["messages", "/m/messages"], ["search", "/m/search"]];

describe("Organizer hat route scope", () => {
  it.each(RAIL_VIEWS)("keeps %s refused to a signed-in Organizer", (view, path) => {
    // "organizer" is the role that authorizes the organize hat (staffPlanes.js).
    expect(explicitHatAllowsView("organize", view, false, ["organizer"], false, path)).toBe(false);
    expect(explicitHatAllowsView("organize", view, false, ["organizer"], true, path)).toBe(false);
  });

  it.each(RAIL_VIEWS)("opens %s on the demo Organizer's rail", (view, path) => {
    expect(explicitHatAllowsView("organize", view, true, [], false, path)).toBe(true);
  });

  it("never admits a staff tool the Organizer rail does not offer", () => {
    expect(explicitHatAllowsView("organize", "tasks", true, [], false, "/m/tasks")).toBe(false);
    expect(explicitHatAllowsView("organize", "tasks", false, ["organizer"], false, "/m/tasks")).toBe(false);
  });
});
