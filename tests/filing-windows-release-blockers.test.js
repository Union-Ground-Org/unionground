// BUG-UNIONGROUND-FILING-WINDOWS-HELD-SWITCH-RELEASE-BLOCKERS-20261222 (#15384):
// member-visible filing-window text carries no research-log wording, the
// unsupported Nebraska retaliation window schedules nothing, and the
// Massachusetts public-employee safety card names its court route.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { validateDocument } from "../scripts/lib/provenance.mjs";

const read = (file) => JSON.parse(readFileSync(resolve(import.meta.dirname, "..", file), "utf8"));
const filing = read("data/reference/labor-rights/filing-jurisdictions.json");
const agencies = read("data/reference/labor-rights/agencies.json");

// SourceLine shows the publisher and title in its <cite>; both are member text.
// Covers the #14575 phrases and the transport notes found beside them.
const RESEARCH_LOG = /http\s*\d{3}|\b(?:waf|spa shell|curl|urllib|bot challenge|ssl(?: cert)?(?: chain)? error|direct (?:http|fetch)|fetched|search-verified|re-checked|in repo|filing-jurisdictions\.json|not verified)\b/i;

describe("filing windows members can see (#15384)", () => {
  it("keeps research-log wording out of every source title and publisher", () => {
    const offenders = [];
    for (const place of filing.jurisdictions) {
      for (const rule of place.rules) {
        const { title = "", publisher = "" } = rule.provenance.source;
        for (const text of [title, publisher]) {
          if (RESEARCH_LOG.test(text)) offenders.push(`${place.subdivision ?? "US"}/${rule.kind}: ${text}`);
        }
      }
    }
    expect(offenders).toEqual([]);
    expect(validateDocument(filing).errors).toEqual([]);
  });

  it("schedules nothing from the Nebraska retaliation period and states the Oregon and Virginia scope", () => {
    const rule = (state, kind) => filing.jurisdictions.find((place) => place.subdivision === state).rules.find((row) => row.kind === kind);
    expect(rule("NE", "labor_retaliation")).toMatchObject({ period: null, verification_status: "not_verified" });
    expect(rule("NE", "labor_retaliation").en).toContain("300 days");
    expect(rule("NE", "labor_retaliation").es).toContain("300 días");
    expect(rule("OR", "fair_employment")).toMatchObject({ period: { value: 5, unit: "year" }, verification_status: "verified" });
    expect(rule("OR", "fair_employment").en).toContain("within 1 year (ORS 659A.820(2))");
    expect(rule("OR", "fair_employment").es).toContain("dentro de 1 año (ORS 659A.820(2))");
    expect(rule("VA", "fair_employment").en).toContain("Va. Code § 2.2-3907(A)");
    expect(rule("VA", "fair_employment").en).toContain("A lawsuit has its own deadline.");
  });

  it("gives the Massachusetts public-employee safety card its period source and the two-year court action", () => {
    const ma = agencies.referral_routes.find((row) => row.subdivision === "MA").routes.safety;
    expect(ma.filing_window.statute.startsWith("29 CFR 1977.15(d), applied by 454 CMR 25.07(2)")).toBe(true);
    expect(ma.court_action).toMatchObject({
      period: { value: 2, unit: "year" },
      statute: "M.G.L. c.149, s.185(d), (f)",
      waives_other_remedies: true,
      verified: true,
    });
    const cited = agencies.agencies.flatMap((agency) => agency.deadlines ?? []).find((row) => row.provenance?.provenance_id === ma.court_action.provenance_id);
    expect(cited?.statute).toBe("M.G.L. c.149, s.185(d), (f)");
    expect(cited?.period).toEqual({ value: 2, unit: "year" });
  });
});
