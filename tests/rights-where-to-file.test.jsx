// REQ-UG-WHERE-TO-FILE-REFERRAL-ROUTES-20261214 (#14378):
// Nationwide agency and official state-bar lawyer referral directory under
// Rights → "Pay and proof" → "Where to file", gated behind features.rights.where_to_file
// (held with release_at = 'infinity' until owner release), reachable from Rights
// cards and Cases, complete in English and Spanish.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { RightsView } from "../src/views/RightsView.jsx";
import { CasesView } from "../src/views/CasesView.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { WhereToFileSection } from "../src/features/rightsLibrary/WhereToFileSection.jsx";
import {
  RIGHTS_LIBRARY_SWITCH,
  WHERE_TO_FILE_CATEGORIES,
  WHERE_TO_FILE_SWITCH,
  resolveRouteProvenance,
  whereToFileAgencies,
  whereToFileCategoryForCase,
  whereToFileCategoryForContext,
  whereToFileEnabled,
  whereToFilePath,
} from "../src/features/rightsLibrary/rightsLawLibrary.js";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { rightsLibraryCatalogue } from "../src/lib/i18n/rightsLibrary.js";
import { fingerprint } from "../scripts/lib/provenance.mjs";
import { referralDirectoryOf, withReferralDirectory } from "../scripts/lib/rights-referral-directory.mjs";

const agencies = JSON.parse(readFileSync(resolve(process.cwd(), "data/reference/labor-rights/agencies.json"), "utf8"));
const plainLook = ({ children }) => <WorkspaceThemeContext.Provider value={null}>{children}</WorkspaceThemeContext.Provider>;

const inUS = (configuration) => ({ regionalFormats: { country: "US" }, ...configuration });
// The directory opens with no state; the person picks one.
const pick = async (state) => fireEvent.change(await screen.findByRole("combobox"), { target: { value: state } });

function renderRights({ on, desktop = true, lang = "en", organizationConfiguration = null, rights = fallbackData.rights, onMessageSteward = vi.fn() }) {
  const config = inUS(organizationConfiguration ?? { switches: { [WHERE_TO_FILE_SWITCH]: on } });
  const data = { ...fallbackData, rights, organizationConfiguration: config };
  return render(
    <WorkspaceThemeContext.Provider value={null}>
      <LanguageProvider lang={lang}>
        <RightsView
          data={data}
          desktop={desktop}
          stewardRequests={[]}
          onAssistant={vi.fn()}
          onMessageSteward={onMessageSteward}
          onSaveProgress={vi.fn().mockResolvedValue(undefined)}
          onRequestSteward={vi.fn().mockResolvedValue(undefined)}
        />
      </LanguageProvider>
    </WorkspaceThemeContext.Provider>,
  );
}

describe("where-to-file nationwide agencies data", () => {
  it("covers federal agencies plus all 50 states and DC with official state bars only", () => {
    expect(agencies.referral_routes).toHaveLength(51);
    const codes = new Set(agencies.referral_routes.map((row) => row.subdivision));
    expect(codes.size).toBe(51);
    expect(codes.has("DC")).toBe(true);
    expect(codes.has("CA")).toBe(true);
    expect(codes.has("MA")).toBe(true);
    expect(codes.has("WY")).toBe(true);

    // Legacy agencies array stays isolated to the 11 reviewed entries while where_to_file is held;
    // directory-only agencies live under referral_agencies and are combined only by the held reader.
    expect(agencies.agencies).toHaveLength(11);
    expect(agencies.referral_agencies.length).toBeGreaterThan(100);
    const legacyIds = new Set(agencies.agencies.map((a) => a.id));
    for (const agency of agencies.referral_agencies) {
      expect(legacyIds.has(agency.id), `${agency.id} must not duplicate legacy agencies`).toBe(false);
    }

    const byId = new Map(whereToFileAgencies(agencies).map((a) => [a.id, a]));
    for (const fedId of ["us-dol-whd", "nlrb", "osha", "eeoc", "ftc", "irs"]) {
      expect(byId.has(fedId), fedId).toBe(true);
    }

    const researchLogRe = /http\s*\d{3}|\b(?:waf|curl|spa|urllib|verbatim|see osha_state_plan|not verified|search redirect|web search|automated\s+(?:http|fetch|get|request)|direct\s+(?:automated\s+)?(?:http|fetch|check)|bot challenge|filing-jurisdictions\.json|not explicitly|no explicit|not specified)\b/i;

    for (const state of agencies.referral_routes) {
      for (const category of WHERE_TO_FILE_CATEGORIES) {
        const route = state.routes[category];
        expect(route, `${state.subdivision}.${category}`).toBeTruthy();
        const prov = resolveRouteProvenance(route, byId);
        expect(prov?.source?.url, `${state.subdivision}.${category} source`).toMatch(/^https?:\/\//);

        if (category !== "lawyer_referral") {
          const fw = route.filing_window;
          if (fw.verified === true) {
            expect(fw.period, `${state.subdivision}.${category} period`).toBeTruthy();
          } else {
            expect(fw.period, `${state.subdivision}.${category} unverified period`).toBeNull();
            expect(fw.period_text, `${state.subdivision}.${category} unverified period_text`).toBeNull();
            expect(fw.trigger, `${state.subdivision}.${category} unverified trigger`).toBeNull();
            expect(fw.statute, `${state.subdivision}.${category} unverified statute`).toBeNull();
            // How to file with the agency stays where the court period was read.
            if (!route.court_action) expect(route.how_to_file, `${state.subdivision}.${category} unverified how_to_file`).toBeNull();
          }
          for (const field of [route.how_to_file, fw.period_text, fw.trigger, fw.statute]) {
            if (typeof field === "string") {
              expect(field, `${state.subdivision}.${category} clean prose`).not.toMatch(researchLogRe);
            }
          }
        }
      }
      const bar = state.routes.lawyer_referral;
      expect(bar.bar_name).toBeTruthy();
      if (bar.verified === true) {
        expect(bar.url, `${state.subdivision} bar url`).toMatch(/^https?:\/\//);
        expect(bar.url, `${state.subdivision} bar public url`).not.toMatch(/\/for-lawyers\//i);
      } else {
        expect(bar.url, `${state.subdivision} unverified bar url`).toBeNull();
        expect(bar.phone, `${state.subdivision} unverified bar phone`).toBeNull();
        expect(byId.get(bar.agency_id)?.contact ?? [], `${state.subdivision} unverified bar contact`).toEqual([]);
      }
      expect(`${bar.bar_name} ${bar.url ?? ""}`).not.toMatch(/legal aid|legal services|aclu|lawhelp/i);
    }

    // Public-employee-only retaliation statutes stay unverified for private-sector workers.
    const routesByState = new Map(agencies.referral_routes.map((row) => [row.subdivision, row.routes]));
    for (const code of ["AL", "AR", "GA", "PA", "SC", "TX", "WV"]) {
      const ret = routesByState.get(code).retaliation;
      expect(ret.filing_window.verified, `${code}.retaliation`).toBe(false);
      expect(ret.filing_window.statute, `${code}.retaliation statute`).toBeNull();
      expect(ret.how_to_file, `${code}.retaliation how_to_file`).toBeNull();
    }

    // Georgia discrimination covers public employees only; private-sector workers file with federal EEOC.
    expect(routesByState.get("GA").discrimination.scope).toBe("public_only_state_plus_eeoc");
    expect(routesByState.get("GA").discrimination.filing_window.statute).toBe("42 U.S.C. § 2000e-5(e)(1)");

    // Public-only OSHA State Plans link their own state agency and keep each state plan's statutory window (noting federal OSHA 30-day private-sector rule).
    const expectedPublicOnlySafety = {
      CT: { days: 180, statuteRe: /C\.G\.S\. § 31-379/ },
      NJ: { days: 180, statuteRe: /N\.J\.S\.A\. 34:6A-45\(b\)/ },
      IL: { days: 30, statuteRe: /820 ILCS 219\/110/ },
      ME: { days: 30, statuteRe: /26 M\.R\.S\. § 570/ },
      MA: { days: 30, statuteRe: /454 CMR 25\.07/ },
      NY: { days: 30, statuteRe: /N\.Y\. Lab\. Law § 27-a\(10\)\(b\)/ },
    };
    for (const [code, expected] of Object.entries(expectedPublicOnlySafety)) {
      const safety = routesByState.get(code).safety;
      expect(safety.scope, `${code}.safety scope`).toBe("public_only");
      expect(safety.agency_id, `${code}.safety agency`).not.toBe("osha");
      expect(safety.filing_window.verified, `${code}.safety verified`).toBe(true);
      expect(safety.filing_window.period, `${code}.safety period`).toEqual({ value: expected.days, unit: "day" });
      expect(safety.filing_window.statute, `${code}.safety statute`).toMatch(expected.statuteRe);
    }
    expect(routesByState.get("NJ").safety.filing_window.period).toEqual({ value: 180, unit: "day" });
    expect(routesByState.get("NJ").safety.filing_window.statute).toContain("N.J.S.A. 34:6A-45(b)");
    expect(resolveRouteProvenance(routesByState.get("NJ").safety, byId)?.source?.url).toBe(
      "https://www.nj.gov/labor/safetyandhealth/resources-support/laws-regulations/peoshact.shtml",
    );
    expect(routesByState.get("OH").safety.how_to_file).toBeNull();
    expect(routesByState.get("WI").safety.how_to_file).toBeNull();

    // Verified program-page URLs and dropped broken TLS hostnames.
    expect(byId.get("ct-safety").contact[0].value).toBe("https://portal.ct.gov/dol/divisions/conn-osha");
    expect(byId.get("ky-safety").contact[0].value).toBe("https://elc.ky.gov/workplace-standards/Pages/OSH-Compliance.aspx");
    expect(byId.get("or-safety").contact[0].value).toBe("https://osha.oregon.gov/workers/Pages/index.aspx");
    expect(byId.get("va-safety").contact[0].value).toBe("https://doli.virginia.gov/vosh/file-a-complaint/");
    expect(byId.get("wa-safety").contact[0].value).toBe("https://www.lni.wa.gov/workers-rights/workplace-complaints/safety-complaints");
    expect(byId.get("or-discrimination").contact[0].value).toBe("https://www.oregon.gov/boli/civil-rights/pages/default.aspx");
    expect(byId.get("ak-bar-lrs").contact[0].value).toBe("https://alaskabar.org/for-our-community/how-to-select-a-lawyer/");
    expect(byId.get("ks-discrimination").contact).toEqual([]);

    // Newly added directory-only agencies stay isolated under referral_agencies and keep provenance.review.status honest ("unreviewed").
    expect(agencies.referral_agencies).toHaveLength(172);
    for (const agency of agencies.referral_agencies) {
      expect(agency.provenance.review.status, agency.id).toBe("unreviewed");
    }
  });
});

// #15633: a court deadline is never the filing window of the agency on the
// card, federal or state, a window rests on a source we read, and every card credits its own.
describe("where-to-file windows and sources (#15633)", () => {
  const byId = new Map(whereToFileAgencies(agencies).map((agency) => [agency.id, agency]));
  const rows = agencies.referral_routes.flatMap((state) => WHERE_TO_FILE_CATEGORIES.filter((category) => category !== "lawyer_referral")
    .map((category) => ({ key: `${state.subdivision}.${category}`, route: state.routes[category] })));
  const at = (key) => rows.find((row) => row.key === key).route;

  it("shows a verified window under a federal agency only when the law is federal", () => {
    const federalHeading = rows.filter(({ route }) => !route.agency_id && route.filing_window.verified);
    expect(federalHeading.map(({ key }) => key)).toContain("AL.discrimination");
    for (const { key, route } of federalHeading) expect(route.filing_window.statute, key).toMatch(/U\.S\.C\./);
  });

  it("keeps each state court period as a court action with its own source", () => {
    const courts = rows.filter(({ route }) => route.court_action).map(({ key }) => key);
    expect(courts.sort()).toEqual([
      "AZ.retaliation", "CO.retaliation", "CO.wages", "CT.retaliation", "DC.retaliation", "DE.retaliation", "DE.wages", "FL.retaliation", "FL.wages", "HI.retaliation",
      "MA.retaliation", "MA.safety", "MA.wages", "MN.wages", "MT.retaliation", "NC.wages", "NM.retaliation", "NY.retaliation", "NY.wages", "OH.retaliation",
      "OH.wages", "OR.wages", "RI.retaliation", "RI.wages", "SD.wages", "VA.retaliation", "VA.wages",
    ]);
    for (const key of courts.filter((name) => !["MA.safety", "NY.wages"].includes(name))) {
      const { court_action: court, provenance } = at(key);
      expect(at(key).filing_window, key).toMatchObject({ verified: false, period: null, statute: null });
      expect(["state court", "superior court"], key).toContain(court.court);
      expect(provenance.capture.method, key).toBe("http-get");
      expect(provenance.as_of >= "2026-12-23", key).toBe(true);
      expect(court.period, key).toBeTruthy();
      expect(court.trigger, key).toBeTruthy();
      expect(court.statute, key).not.toMatch(/U\.S\.C\./);
      expect(court.provenance_id, key).toBe(provenance.provenance_id);
    }
    // New York's labor department refuses wages earned more than three years
    // ago; the six years in the law are for a lawsuit, with their own source.
    expect(at("NY.wages").filing_window).toMatchObject({ period: { value: 3, unit: "year" }, verified: true });
    expect(at("NY.wages").provenance.source.url).toBe("https://forms.labor.ny.gov/WP/LS223.2.pdf");
    expect(at("NY.wages").filing_window.note).toContain("Are owed wages from more than three years since the date you earned the wages");
    // Colorado gives three years for a willful violation; the card's own line says so.
    for (const key of ["CO.wages", "CO.retaliation"]) expect(at(key).court_action.trigger).toContain("3 years if the violation was willful");
    // An agency's window never stands alone: the court period, or a line that a lawsuit can have its own.
    for (const { key, route } of rows) {
      const alone = !key.endsWith(".safety") && route.filing_window.verified && !route.court_action;
      expect(route.lawsuit_own_deadline ?? false, key).toBe(alone);
    }
    expect(at("NY.wages").court_action).toMatchObject({ period: { value: 6, unit: "year" }, court: "state court", statute: "N.Y. Lab. Law § 198(3)" });
    expect(agencies.source_records.map(({ provenance }) => provenance.provenance_id)).toContain(at("NY.wages").court_action.provenance_id);
    // No agency window names a court or a lawsuit beside its own period.
    for (const { key, route } of rows) {
      const { period_text: words, statute, trigger } = route.filing_window;
      expect([words, statute, trigger].join(" "), key).not.toMatch(/\bcourt\b|lawsuit|civil (?:suit|action)|\bsue\b/i);
    }
    expect(at("NJ.discrimination").filing_window).toMatchObject({ period_text: "within 180 days", statute: "N.J.S.A. 10:5-18" });
    // These laws state no period for the claim, so the card states none.
    for (const key of ["ID.retaliation", "NE.retaliation", "NH.retaliation"]) {
      expect(at(key).court_action, key).toBeUndefined();
      expect(at(key).filing_window.verified, key).toBe(false);
    }
  });

  it.each(["en", "es"])("names who a law leaves out, with its section, and never an unknown rule in %s", async (lang) => {
    const catalogue = rightsLibraryCatalogue[lang];
    const covered = rows.filter(({ route }) => route.coverage);
    expect(covered.map(({ key }) => key).sort()).toEqual([
      "CA.wages", "CO.retaliation", "DC.wages", "FL.retaliation", "HI.wages", "MT.retaliation", "NC.wages", "NY.retaliation", "NY.wages", "VA.retaliation", "VA.wages",
    ]);
    // Their minimum wage laws cover the city, the state and its localities.
    for (const key of ["DC.wages", "NC.wages", "VA.wages"]) expect(at(key).coverage.leaves_out, key).toBe("public_beyond_minimum_wage");
    for (const { key, route } of covered) {
      expect(catalogue[`whereToFile.leavesOut.${route.coverage.leaves_out}`], key).toBeTruthy();
      expect(route.coverage.source_url, key).toMatch(/^https:\/\//);
    }
    const { container } = render(
      <LanguageProvider lang={lang}><WhereToFileSection loadDirectory={() => Promise.resolve(agencies)} /></LanguageProvider>,
      { wrapper: plainLook },
    );
    await pick("MT");
    const select = await screen.findByRole("combobox");
    expect(screen.getByText(catalogue["whereToFile.publicWorkers"])).toBeInTheDocument();
    const card = (category) => container.querySelector(`[data-category="${category}"]`);
    expect(card("retaliation")).toHaveTextContent(`${catalogue["whereToFile.leavesOut.written_contract"]} (MCA § 39-2-912(1)(b))`);
    expect(card("wages")).not.toHaveTextContent(catalogue["whereToFile.leavesOut.written_contract"]);
    fireEvent.change(select, { target: { value: "NJ" } });
    expect(card("discrimination")).toHaveTextContent(`${catalogue["whereToFile.courtAction"]}${catalogue["whereToFile.lawsuitOwnDeadline"]}`);
    expect(card("safety")).not.toHaveTextContent(catalogue["whereToFile.lawsuitOwnDeadline"]);
    fireEvent.change(select, { target: { value: "NY" } });
    // Each period links the text it was read in: the department's form, then the law.
    const sources = (category) => [...card(category).querySelectorAll(".where-to-file__source a")].map((link) => link.href);
    expect(sources("wages")).toEqual(["https://forms.labor.ny.gov/WP/LS223.2.pdf", "https://legislation.nysenate.gov/pdf/laws/LAB198"]);
    expect(sources("retaliation")).toHaveLength(1);
    expect(card("retaliation")).toHaveTextContent(`${catalogue["whereToFile.leavesOut.public_employees"]} (N.Y. Lab. Law § 215(1)(c))`);
    fireEvent.change(select, { target: { value: "CA" } });
    expect(card("wages")).toHaveTextContent(`${catalogue["whereToFile.leavesOut.direct_public_employees_pay_rules"]} (Cal. Lab. Code § 220)`);
  });

  it("cites the section that holds the period today, and none where only the agency states it", () => {
    // 2025 Public Chapter 471 moved Tennessee's 180 days; § 4-21-302 is about injunctions now.
    expect(at("TN.discrimination").filing_window).toMatchObject({ period: { value: 180, unit: "day" }, statute: "Tenn. Code Ann. § 4-21-204(e) (2025 Public Chapter 471)" });
    // Neither 21 V.S.A. § 495b nor 9 V.S.A. § 4554 names the year; the state's complaint page does.
    expect(at("VT.discrimination").filing_window).toMatchObject({ period: { value: 1, unit: "year" }, verified: true, statute: null });
    // For a retaliation claim the retaliation itself starts the clock.
    for (const key of ["DE", "HI", "MA", "NM", "NY", "OH"].map((state) => `${state}.retaliation`)) {
      expect(at(key).court_action.trigger, key).toMatch(/^(?:after|from) the retaliation\b/);
    }
    // How far back Colorado orders wages is no deadline for the complaint: no agency period on the card.
    expect(at("CO.wages")).toMatchObject({ filing_window: { period: null, verified: false }, court_action: { period: { value: 2, unit: "year" }, verified: true } });
  });

  it("says when a pause ends, never that the time stops while a complaint is open", () => {
    const shown = rows.flatMap(({ key, route }) => [route.filing_window, route.court_action]
      .filter((entry) => entry?.verified).map((entry) => [key, `${entry.period_text} ${entry.trigger}`]));
    expect(shown.filter(([, text]) => /while (?:a|that) complaint/.test(text))).toEqual([]);
    for (const key of ["MA.wages", "MA.retaliation"]) expect(at(key).court_action.trigger, key).toContain("until the Attorney General issues the letter that lets you sue");
    for (const key of ["NY.wages", "NY.retaliation"]) expect(at(key).court_action.trigger, key).toContain("until its order is final or it tells you the investigation has ended");
    expect(at("NM.retaliation").court_action.trigger).toContain("while the state labor agency investigates");
    expect(at("OH.retaliation").court_action.trigger).toContain("after the state sends you notice of its final decision on a complaint about the same violation");
  });

  it("verifies no window from a search summary and credits the text that was read", () => {
    for (const { key, route } of rows) {
      if (route.filing_window.verified) expect(route.filing_window.note ?? "", key).not.toMatch(/search summar|JS SPA|JS shell|corroborated by search/i);
      if (!route.provenance) continue;
      expect(fingerprint(route.provenance), key).toBe(route.provenance.provenance_id);
      // "Pending counsel review" shows only on an unreviewed record, and no counsel has read any yet.
      expect(route.provenance.review.status, key).toBe("unreviewed");
    }
    expect(at("TX.wages").provenance.source.url).toBe("https://tcss.legis.texas.gov/resources/LA/pdf/LA.61.pdf");
    expect(at("TX.discrimination").provenance.source.url).toBe("https://tcss.legis.texas.gov/resources/LA/pdf/LA.21.pdf");
    expect(at("NM.wages").provenance.source.url).toContain("srca.nm.gov");
    expect(at("WY.safety").provenance.source.url).toContain("dws.wyo.gov");
    expect(at("WY.wages").filing_window).toMatchObject({ verified: false, period: null });
  });

  it("never credits a federal page on a card headed by a state agency without a verified window", () => {
    for (const { key, route } of rows) {
      if (!route.agency_id || route.agency_id === "osha" || route.filing_window.verified) continue;
      expect(resolveRouteProvenance(route, byId).source.url, key).not.toMatch(/dol\.gov|eeoc\.gov|osha\.gov/);
    }
  });

  it("dials one number on every card, state by state", async () => {
    const { container } = render(
      <LanguageProvider lang="en"><WhereToFileSection loadDirectory={() => Promise.resolve(agencies)} /></LanguageProvider>,
      { wrapper: plainLook },
    );
    const select = await screen.findByLabelText("State or district");
    const hrefs = new Map();
    for (const { subdivision } of agencies.referral_routes) {
      fireEvent.change(select, { target: { value: subdivision } });
      const links = [...container.querySelectorAll('a[href^="tel:"]')].map((link) => link.getAttribute("href"));
      for (const href of links) expect(href, subdivision).toMatch(/^tel:\+?1?\d{10}$/);
      hrefs.set(subdivision, container.querySelector('[data-category="lawyer_referral"] a[href^="tel:"]')?.getAttribute("href"));
    }
    expect([hrefs.get("OR"), hrefs.get("PA"), hrefs.get("WI")]).toEqual(["tel:5036843763", "tel:18009320311", "tel:8003629082"]);
  });

  it.each([
    ["en", "Check with the agency", "3 years to sue in state court"],
    ["es", "Consulta con la agencia", "3 años para demandar ante un tribunal estatal"],
  ])("shows Delaware's court period beside, not as, the federal window in %s", async (lang, unknown, court) => {
    const { container } = render(
      <LanguageProvider lang={lang}><WhereToFileSection loadDirectory={() => Promise.resolve(agencies)} /></LanguageProvider>,
      { wrapper: plainLook },
    );
    await pick("DE");
    const card = container.querySelector('[data-category="retaliation"]');
    expect(within(card).getByText(unknown)).toBeInTheDocument();
    expect(card).toHaveTextContent(court);
    expect(card).toHaveTextContent("19 Del. C. § 1704(a)");
    // A state agency's card reads the same way and keeps how to file there.
    const wages = container.querySelector('[data-category="wages"]');
    expect(within(wages).getByText(unknown)).toBeInTheDocument();
    expect(wages).toHaveTextContent(court.replace("3", "2"));
    expect(wages).toHaveTextContent("Submit a Wage Claim Form through the Delaware Department of Labor");
  });

  it("carries the directory through a rebuild of the library unchanged", () => {
    const { referral_agencies: _agencies, referral_routes: _routes, ...library } = agencies;
    const directory = referralDirectoryOf(agencies);
    const cited = new Set(JSON.stringify({ ...library, source_records: [] }).match(/prov-[0-9a-f]{64}/g));
    const rebuilt = { ...library, source_records: agencies.source_records.filter((row) => cited.has(row.provenance.provenance_id)) };
    expect(rebuilt.source_records.length).toBeLessThan(agencies.source_records.length);
    const carried = withReferralDirectory(rebuilt, directory);
    expect(carried.referral_routes).toEqual(agencies.referral_routes);
    expect(carried.referral_agencies).toEqual(agencies.referral_agencies);
    const kept = new Set(carried.source_records.map((row) => row.provenance.provenance_id));
    expect(kept.size).toBe(carried.source_records.length);
    for (const id of JSON.stringify(agencies.referral_agencies.concat(agencies.referral_routes)).match(/"derived_from":\[[^\]]+\]/g).join().match(/prov-[0-9a-f]{64}/g)) expect(kept.has(id), id).toBe(true);
    // A court period's own source comes along too, and a missing one is refused.
    const courtID = agencies.referral_routes.find((row) => row.subdivision === "NY").routes.wages.court_action.provenance_id;
    expect(kept.has(courtID)).toBe(true);
    expect(() => referralDirectoryOf({ ...agencies, source_records: agencies.source_records.filter((row) => row.provenance.provenance_id !== courtID) })).toThrow(courtID);
    // Massachusetts safety cites a deadline of the library itself: a rebuild that stamps it anew is refused too.
    const cites = agencies.referral_routes.find((row) => row.subdivision === "MA").routes.safety.court_action.provenance_id;
    const restamped = JSON.parse(JSON.stringify(rebuilt, (key, value) => (key === "provenance_id" && value === cites ? `prov-${"0".repeat(64)}` : value)));
    expect(restamped).not.toEqual(rebuilt);
    expect(() => withReferralDirectory(restamped, directory)).toThrow("without their source: MA.safety");
    expect(Object.keys(carried)).toEqual(Object.keys(agencies));
    expect(() => referralDirectoryOf(library)).toThrow("no Where to file directory");
    expect(() => referralDirectoryOf({ ...agencies, source_records: [] })).toThrow("unknown source records");
  });
});

describe("where-to-file switch and helpers", () => {
  it("requires an explicit true switch and maps contexts cleanly", () => {
    expect(whereToFileEnabled(null)).toBe(false);
    expect(whereToFileEnabled({ switches: {} })).toBe(false);
    expect(whereToFileEnabled(inUS({ switches: { [WHERE_TO_FILE_SWITCH]: "true" } }))).toBe(false);
    expect(whereToFileEnabled(inUS({ switches: { [WHERE_TO_FILE_SWITCH]: true } }))).toBe(true);
    // United States agencies and laws: not elsewhere, and not before the country is known.
    for (const country of ["CA", "MX", null, undefined]) expect(whereToFileEnabled({ switches: { [WHERE_TO_FILE_SWITCH]: true }, regionalFormats: { country } }), String(country)).toBe(false);
    expect(whereToFileEnabled({ switches: { [WHERE_TO_FILE_SWITCH]: true } })).toBe(false);

    expect(whereToFileCategoryForContext("Unpaid wages")).toBe("wages");
    expect(whereToFileCategoryForContext("safety")).toBe("safety");
    expect(whereToFileCategoryForContext("harassment")).toBe("discrimination");
    expect(whereToFileCategoryForContext("Account shut off")).toBe("retaliation");
    expect(whereToFileCategoryForContext("Legal threat")).toBe("retaliation");
    expect(whereToFileCategoryForContext("Missing PPE")).toBe("safety");
    expect(whereToFileCategoryForContext("Equal pay claim")).toBe("discrimination");
    // Word-boundary false-positive guards (substrings inside unrelated words must not match).
    expect(whereToFileCategoryForContext("Harassment complaint stopped")).toBe("discrimination");
    expect(whereToFileCategoryForContext("Multiple questions")).toBeNull();
    expect(whereToFileCategoryForContext("Dropped shift hours")).toBe("wages");
    expect(whereToFileCategoryForContext("Campfire story")).toBeNull();
    expect(whereToFileCategoryForContext("Pipeline review")).toBeNull();
    // #15633: the title is asked when the type names no topic.
    expect(whereToFileCategoryForCase({ type: "Other", title: "Unpaid overtime" })).toBe("wages");
    expect(whereToFileCategoryForCase({ type: "Safety", title: "Unpaid overtime" })).toBe("safety");
    expect(whereToFileCategoryForCase({ type: null, title: "Short paycheck" })).toBe("wages");
    expect(whereToFileCategoryForCase()).toBeNull();
    expect(whereToFilePath({ category: "wages" })).toBe("/m/rights?section=where-to-file&category=wages");
    expect(whereToFilePath({ state: "CA", category: "wages" })).not.toContain("state");
  });

  it.each([true, false])("renders nothing on Rights while the switch is off (desktop %s)", (desktop) => {
    renderRights({ on: false, desktop });
    expect(screen.queryByRole("heading", { name: "Where to file" })).not.toBeInTheDocument();
    expect(screen.queryByText("Pay and proof")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Where to file in your state" })).not.toBeInTheDocument();
  });

  it("keeps the legacy RightsLawLibrary agencies list unchanged when only law_library is on and where_to_file is held", async () => {
    const { container } = renderRights({
      on: false,
      desktop: true,
      organizationConfiguration: {
        switches: { [RIGHTS_LIBRARY_SWITCH]: true, [WHERE_TO_FILE_SWITCH]: false },
      },
    });
    expect(await screen.findByRole("heading", { name: "Laws and agencies" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Where to file" })).not.toBeInTheDocument();

    expect(await screen.findByRole("heading", { name: "Agencies" })).toBeInTheDocument();
    const agencyCards = container.querySelectorAll(".rights-library__agency");
    expect(agencyCards).toHaveLength(11);
    const agencyText = Array.from(agencyCards).map((el) => el.textContent).join("\n");
    expect(agencyText).toContain("Equal Employment Opportunity Commission");
    expect(agencyText).toContain("Massachusetts Attorney General");
    expect(screen.queryByText(/Federal Trade Commission/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Alabama State Bar/)).not.toBeInTheDocument();
    expect(screen.queryByText(/California Civil Rights Department/)).not.toBeInTheDocument();
  });
});

describe("where-to-file web view", () => {
  it("renders under Rights → Pay and proof when on, shows sourced state agencies, state bar referral and handles null windows honestly", async () => {
    const onMessageSteward = vi.fn();
    const { container } = renderRights({
      on: true,
      onMessageSteward,
      organizationConfiguration: {
        switches: { [WHERE_TO_FILE_SWITCH]: true },
      },
    });
    expect(await screen.findByRole("heading", { name: "Where to file" })).toBeInTheDocument();
    expect(screen.getByText("Pay and proof")).toBeInTheDocument();

    // No state is chosen for anybody; Massachusetts shows once it is picked.
    const select = screen.getByLabelText("State or district");
    expect(select).toHaveValue("");
    fireEvent.change(select, { target: { value: "MA" } });
    expect(screen.getByRole("heading", { name: /Massachusetts Bar Association/ })).toBeInTheDocument();
    expect(container.querySelector(".source-line--missing")).toBeNull();

    // Switch to Alabama: no state wage agency and unverified civil SOL stays null -> "Check with the agency" with no unverified statute leak.
    fireEvent.change(select, { target: { value: "AL" } });
    const wagesCard = container.querySelector('[data-category="wages"]');
    expect(within(wagesCard).getByText("Check with the agency")).toBeInTheDocument();
    expect(wagesCard.textContent).not.toContain("6-2-38");
    expect(within(wagesCard).getByText(/No state agency is listed for this claim in Alabama/)).toBeInTheDocument();
    expect(within(wagesCard).getByRole("heading", { name: /Wage and Hour Division/ })).toBeInTheDocument();
    expect(within(wagesCard).queryByText(/SPA shell|HTTP 403/i)).toBeNull();

    // Switch to Indiana: unverified bar link renders "Check with the agency" and no clickable link.
    fireEvent.change(select, { target: { value: "IN" } });
    const inBarCard = container.querySelector('[data-category="lawyer_referral"]');
    expect(within(inBarCard).getByText("Check with the agency")).toBeInTheDocument();
    expect(within(inBarCard).queryByRole("link")).toBeNull();

    // Switch to California: verified state agencies + Cal/OSHA + State Bar of California.
    fireEvent.change(select, { target: { value: "CA" } });
    expect(screen.getByRole("heading", { name: /California Civil Rights Department/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "The State Bar of California" })).toBeInTheDocument();
    expect(container.querySelector(".source-line--missing")).toBeNull();

    // Rights card button jumps to Where to file.
    fireEvent.click(screen.getByRole("button", { name: "Where to file in your state" }));
    expect(container.querySelector('[data-category="retaliation"]')).toHaveClass("where-to-file__card--focused");
  });

  it.each([
    ["an organization outside Massachusetts", { limits: { "limits.casework.ulp_jurisdiction": "none" } }, { state_code: "TX", state: "TX", subdivision: "TX" }],
    ["an organization in Ohio that uses the Massachusetts charge deadline", { limits: { "limits.casework.ulp_jurisdiction": "MA" } }, { state_code: "OH", state: "OH", subdivision: "OH" }],
    ["an organization without a state", {}, {}],
  ])("shows no state's deadline to %s until a state is picked (#15633)", async (_name, configuration, organization) => {
    window.history.replaceState(null, "", "/m/rights?section=where-to-file&state=MA&category=wages");
    try {
      const { container } = render(
        <WorkspaceThemeContext.Provider value={null}>
          <LanguageProvider lang="en">
            <RightsView
              data={{ ...fallbackData, organization, member: { ...fallbackData.member, state: "MA" }, organizationConfiguration: inUS({ switches: { [WHERE_TO_FILE_SWITCH]: true }, ...configuration }) }}
              desktop
              stewardRequests={[]}
              onAssistant={vi.fn()}
              onMessageSteward={vi.fn()}
              onSaveProgress={vi.fn()}
              onRequestSteward={vi.fn()}
            />
          </LanguageProvider>
        </WorkspaceThemeContext.Provider>,
      );
      const select = await screen.findByLabelText("State or district");
      expect(select).toHaveValue("");
      expect(screen.getByText(rightsLibraryCatalogue.en["whereToFile.statePrompt"])).toBeInTheDocument();
      expect(container.querySelector("[data-category]")).toBeNull();
      expect(screen.queryByText(/Massachusetts Bar|Attorney General/)).toBeNull();
      fireEvent.change(select, { target: { value: "TX" } });
      expect(container.querySelector('[data-category="wages"]')).toHaveTextContent("Texas Workforce Commission");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  // The lessons stay unavailable until a reload, and a case already links here (#15720).
  it("opens from a case right after the organization's country changed to the United States", async () => {
    window.history.replaceState(null, "", "/m/rights?section=where-to-file&category=wages");
    try {
      const { container } = renderRights({ on: true, rights: { bundledLessonsUnavailable: true, lessons: [], lessonRecords: [] } });
      fireEvent.change(await screen.findByLabelText("State or district"), { target: { value: "TX" } });
      expect(container.querySelector('[data-category="wages"]')).toHaveClass("where-to-file__card--focused");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it.each([
    ["with its lessons", fallbackData.rights],
    ["without lessons", { bundledLessonsUnavailable: true, lessons: [], lessonRecords: [] }],
  ])("stays out of Rights and cases for an organization outside the United States, %s (#15633)", (_name, rights) => {
    for (const country of ["CA", null]) {
      const view = renderRights({ on: true, rights, organizationConfiguration: { switches: { [WHERE_TO_FILE_SWITCH]: true }, regionalFormats: { country } } });
      expect(screen.queryByRole("heading", { name: "Where to file" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Where to file in your state" })).toBeNull();
      view.unmount();
    }
  });

  it("renders complete Spanish copy including unverified fallback and retry on load failure", async () => {
    const loadDirectory = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(agencies);
    render(
      <LanguageProvider lang="es">
        <WhereToFileSection loadDirectory={loadDirectory} />
      </LanguageProvider>,
      { wrapper: plainLook },
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No se pudo cargar el directorio de dónde presentar.");
    fireEvent.click(within(alert).getByRole("button", { name: "Intentar de nuevo" }));
    expect(await screen.findByRole("heading", { name: "Dónde presentar una denuncia" })).toBeInTheDocument();
    await pick("AL");
    expect(screen.getByText("Pago y pruebas")).toBeInTheDocument();
    expect(screen.getAllByText("Consulta con la agencia").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Referencia de abogados del colegio estatal")).toBeInTheDocument();
  });

  it.each([
    ["en", "Court action", "2 years to sue in superior court", "Filing this lawsuit gives up your other claims over the same acts under a contract, a union contract (including a grievance or arbitration), state law or the common law. It does not give up a complaint under federal law, which has its own deadline. Talk to your committee member before choosing it."],
    ["es", "Demanda judicial", "2 años para demandar ante el tribunal superior", "Al presentar esta demanda, renuncias a tus otros reclamos por los mismos hechos basados en un contrato, un contrato colectivo (incluida una queja formal o un arbitraje), la ley estatal o el derecho consuetudinario (common law). No renuncias a una denuncia según la ley federal, que tiene su propio plazo. Habla con tu miembro del comité antes de elegirla."],
  ])("shows the Massachusetts public-employee court action beside the DLS window in %s (#15384)", async (lang, label, window, waiver) => {
    const { container } = render(
      <LanguageProvider lang={lang}>
        <WhereToFileSection loadDirectory={() => Promise.resolve(agencies)} />
      </LanguageProvider>,
      { wrapper: plainLook },
    );
    await pick("MA");
    await screen.findAllByText(label);
    const card = container.querySelector('[data-category="safety"]');
    expect(card).toHaveTextContent(window);
    expect(card).toHaveTextContent("M.G.L. c.149, s.185(d), (f)");
    // M.G.L. c. 149, § 185(f) names what the lawsuit waives; a federal complaint is not on that list.
    expect(card).toHaveTextContent(waiver);
    expect(card).not.toHaveTextContent(/your other remedies|tus otros recursos/);
    expect(card).toHaveTextContent("29 CFR 1977.15(d), applied by 454 CMR 25.07(2)");
    // A claim with an agency window and no court period read states no court period.
    const other = container.querySelector('[data-category="discrimination"]');
    expect(other).toHaveTextContent(`${label}${rightsLibraryCatalogue[lang]["whereToFile.lawsuitOwnDeadline"]}`);
    expect(other).not.toHaveTextContent(window);
  });

  it("refuses to render statute, how_to_file, or bar links when verified is false", async () => {
    const synthetic = {
      ...agencies,
      referral_routes: [
        {
          country: "US",
          subdivision: "ZZ",
          name: "Testland",
          as_of: "2026-12-14",
          routes: {
            ...agencies.referral_routes[0].routes,
            wages: {
              ...agencies.referral_routes[0].routes.wages,
              how_to_file: "Unverified filing instructions",
              filing_window: {
                period: { value: 2, unit: "year" },
                period_text: "within 2 years",
                trigger: "after due date",
                statute: "Ala. Code § 6-2-38(m)",
                verified: false,
                note: null,
              },
            },
            lawyer_referral: {
              ...agencies.referral_routes[0].routes.lawyer_referral,
              bar_name: "Testland Bar",
              url: "https://example.org/unverified-bar",
              phone: "555-555-0100",
              verified: false,
            },
          },
        },
      ],
    };
    const { container } = render(
      <LanguageProvider lang="en">
        <WhereToFileSection loadDirectory={() => Promise.resolve(synthetic)} />
      </LanguageProvider>,
      { wrapper: plainLook },
    );
    await pick("ZZ");
    const wagesCard = container.querySelector('[data-category="wages"]');
    expect(within(wagesCard).getByText("Check with the agency")).toBeInTheDocument();
    expect(wagesCard.textContent).not.toContain("6-2-38");
    expect(wagesCard.textContent).not.toContain("Unverified filing instructions");
    const barCard = container.querySelector('[data-category="lawyer_referral"]');
    expect(within(barCard).getByText("Check with the agency")).toBeInTheDocument();
    expect(within(barCard).queryByRole("link")).toBeNull();
  });

  it("reaches Where to file from a case detail dialog only when the switch is on", () => {
    const navigate = vi.fn();
    const caseItem = {
      ...fallbackData.cases[0],
      id: "case-wage-1",
      type: "Unpaid wages",
      title: "Short paycheck",
      status: "active",
      step: "Step 1",
      updates: [],
      files: [],
    };
    const renderCases = (on, country = "US") => render(
      <WorkspaceThemeContext.Provider value={null}>
        <LanguageProvider lang="en">
          <WorkspacePages view="cases" location="/m/cases" navigate={navigate} hat="member" menu={false} explainer={false}>
            <CasesView
              data={{ ...fallbackData, cases: [caseItem] }}
              organizationConfiguration={{ switches: { [WHERE_TO_FILE_SWITCH]: on }, regionalFormats: { country } }}
              desktop
              onCreateCase={vi.fn()}
              onUpdateCase={vi.fn()}
              onAddCaseUpdate={vi.fn()}
              onAddCaseFile={vi.fn()}
              onRemoveCaseFile={vi.fn()}
              onOpenCaseFile={vi.fn()}
            />
          </WorkspacePages>
        </LanguageProvider>
      </WorkspaceThemeContext.Provider>,
    );

    const off = renderCases(false);
    fireEvent.click(screen.getByText("Short paycheck"));
    expect(screen.queryByRole("button", { name: "See where to file outside your contract" })).not.toBeInTheDocument();
    off.unmount();

    const abroad = renderCases(true, "CA");
    fireEvent.click(screen.getByText("Short paycheck"));
    expect(screen.queryByRole("button", { name: "See where to file outside your contract" })).not.toBeInTheDocument();
    abroad.unmount();

    renderCases(true);
    fireEvent.click(screen.getByText("Short paycheck"));
    fireEvent.click(screen.getByRole("button", { name: "See where to file outside your contract" }));
    expect(navigate).toHaveBeenCalledWith("rights", "/m/rights?section=where-to-file&category=wages", null, { replace: false });
  });
});
