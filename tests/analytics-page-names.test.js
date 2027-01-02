import { describe, expect, it } from "vitest";
import { analyticsPageName } from "../src/features/analytics/pageNames.js";
import { t } from "../src/lib/i18n.js";

// Record 12881 (U06-92, U06-95): the analytics usage table names pages the way
// the rail and shortcuts do, never as a raw address it can name.
describe("analytics usage page names", () => {
  const en = (key) => t("en", key);

  it("names the pages the navigation names", () => {
    expect(analyticsPageName("/m", en)).toBe("Home");
    expect(analyticsPageName("/m/workload", en)).toBe("Workplace log");
    expect(analyticsPageName("/m/analytics", en)).toBe("Organization analytics");
    expect(analyticsPageName("/m/workload/", en)).toBe("Workplace log");
  });

  it("keeps the address of a page no navigation entry names, and of an empty name", () => {
    expect(analyticsPageName("/m/not-a-page", en)).toBe("/m/not-a-page");
    expect(analyticsPageName("unknown", en)).toBe("unknown");
    expect(analyticsPageName("/m", (key) => key)).toBe("/m");
  });
});
