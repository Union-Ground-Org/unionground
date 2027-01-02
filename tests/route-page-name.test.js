import { describe, expect, it } from "vitest";
import { t } from "../src/lib/i18n.js";
import { routePageName } from "../src/lib/routePageName.js";

// #12799: an in-app navigation's wait names the page it opens, from the
// page's own navigation label, in the visitor's language.
const en = (key, vars) => t("en", key, vars);
const es = (key, vars) => t("es", key, vars);

describe("routePageName", () => {
  it.each([
    ["/m/automations", "automations", "steward", "Automations"],
    ["/m/automations/history", "automations", "steward", "Automations"],
    ["/m/steward/requests", "steward", "steward", "Worker requests"],
    ["/m/integrations", "integrations", "admin", "Connected services"],
    ["/m/admin/access", "admin", "admin", "Organization roles & access"],
    ["/m/rewards", "rewards", "member", "Contributions"],
    ["/m/forms/", "forms", "member", "Forms"],
    ["/m/settings/security", "settings", "member", "Security"],
  ])("names %s under the %s view for a %s hat", (location, view, hat, name) => {
    expect(routePageName(en, location, view, hat)).toBe(name);
  });

  it("names the page in Spanish", () => {
    expect(routePageName(es, "/m/rewards", "rewards", "member")).toBe(es("nav.rewards"));
    expect(routePageName(es, "/m/rewards", "rewards", "member")).not.toBe("Contributions");
  });

  it("returns null when nothing names the page, so the wait keeps its generic line", () => {
    expect(routePageName(en, "/m/no-such-page", "notFound", "member")).toBeNull();
    expect(routePageName(en, "", null, "member")).toBeNull();
  });

  it("never matches every address through a staff hat's home entry", () => {
    expect(routePageName(en, "/m/no-such-page", "notFound", "steward")).toBeNull();
  });

  it("builds the wait's line from the page name in both languages", () => {
    expect(en("app.openingPage", { page: "Contributions" })).toBe("Opening Contributions…");
    expect(es("app.openingPage", { page: "Contribuciones" })).toBe("Abriendo Contribuciones…");
  });
});
