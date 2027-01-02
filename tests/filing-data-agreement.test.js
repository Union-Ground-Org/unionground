// @vitest-environment node
// #15633: Where to file (agencies.json) and the case filing deadlines
// (filing-jurisdictions.json) must give a member the same answer in a state.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (name) => JSON.parse(readFileSync(new URL(`../data/reference/labor-rights/${name}`, import.meta.url), "utf8"));
const directory = read("agencies.json").referral_routes;
const deadlines = read("filing-jurisdictions.json").jurisdictions;
const period = (value) => (value ? `${value.value} ${value.unit}` : "none");
const shown = (entry) => (entry?.verified === true ? entry.period : null);

// Each difference here is deliberate and explained on the card or the row.
const EXPLAINED = {
  "GA discrimination": ["180 day", "none"], // the card gives the federal EEOC period; the state row covers public employees only
  "NC discrimination": ["180 day", "none"], // the card gives the federal EEOC period
  "OH wages (court)": ["3 year", "2 year"], // both periods are stated; reminders count the shorter one
};

it("states the same period in the directory and in the deadline data, in every state", () => {
  expect(directory).toHaveLength(51);
  const differences = {};
  for (const { subdivision, routes } of directory) {
    const place = deadlines.find((row) => row.subdivision === subdivision);
    const compare = (what, card, kind) => {
      const row = place.rules.find((rule) => rule.kind === kind);
      const [left, right] = [period(card), period(row?.verification_status === "verified" ? row.period : null)];
      if (left !== right) differences[`${subdivision} ${what}`] = [left, right];
    };
    compare("wages", shown(routes.wages.filing_window), "wage_agency");
    if (routes.wages.court_action) compare("wages (court)", shown(routes.wages.court_action), "wage_court");
    compare("retaliation", shown(routes.retaliation.filing_window) ?? shown(routes.retaliation.court_action), "labor_retaliation");
    compare("discrimination", shown(routes.discrimination.filing_window), "fair_employment");
  }
  expect(differences).toEqual(EXPLAINED);
});
