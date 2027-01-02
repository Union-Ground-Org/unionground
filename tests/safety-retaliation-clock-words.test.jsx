// #15633: a safety retaliation period can start before a decision takes effect.
// These are the reviewed words for the federal row, 44 states (South Carolina has
// two rows, a lawsuit and a private-sector complaint) and the
// Massachusetts DLS deadline, held as a member reads them on the website. The
// phones hold the same words in
// apps/mobile/src/features/RightsReferenceLibrary.screen.test.tsx.
import { readFileSync } from "node:fs";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { rightsLibraryCatalogue } from "../src/lib/i18n/rightsLibrary.js";
import { RightsLawLibrary } from "../src/features/rightsLibrary/RightsLawLibrary.jsx";
import { loadRightsLawAgencies } from "../src/features/rightsLibrary/rightsLawLibrary.js";
import { FILING_RULE_KINDS, resolveLocalFilingWindows } from "../src/lib/wageClaimDeadlines.js";
import { setDisclosureOpen } from "./helpers/disclosure.js";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const { rows, heading, headings, privateToo, federalToo, federalPointer, federalShared } = read("tests/fixtures/safety-retaliation-clock-words.json");
const { jurisdictions } = read("data/reference/labor-rights/filing-jurisdictions.json");
const nameOf = (state) => jurisdictions.find((place) => place.country === "US" && place.subdivision === state).name;
const listed = rows.filter((row) => row.state !== "MA");
// The heading names the step: a complaint, unless the row's remedy says otherwise.
const titleOf = (row, lang) => (headings[row.remedy] ?? heading)[lang];
const safetyRules = jurisdictions.flatMap((place) => place.rules.filter((rule) => rule.kind === "safety").map((rule) => ({ state: place.subdivision, rule })));
// Colorado's own words name the state period, so only a bare "the period runs from" is the old sentence.
const OLD_START = /(?<!state )period runs from|plazo se cuenta (?:desde|a partir)|alleged retaliatory action$|whichever (?:came|comes) first|lo que ocurra primero/iu;

// New Jersey's own rule counts from the day somebody first knew or reasonably should have known, whichever came first, in these words.
const BY_KNOWLEDGE = ["NJ"];

const FEDERAL = {
  en: /separate Section 11\(c\) complaint with federal OSHA, generally within 30 calendar days counting the day after your employer tells you about its decision as day 1; filing with the state alone does not preserve that deadline\.$/u,
  es: /denuncia aparte ante la OSHA federal conforme a la Sección 11\(c\), por lo general dentro de 30 días calendario, contando como día 1 el día siguiente a aquel en que tu empleador te comunica su decisión; presentar solo la denuncia estatal no preserva ese plazo\.$/u,
};

const POINTER = {
  en: /If federal law covers your private-sector job, you generally have 30 calendar days to file a separate safety retaliation complaint with federal OSHA under Section 11\(c\); look for ‘Federal’ in this library\.$/u,
  es: /Si la ley federal cubre tu empleo en el sector privado, por lo general tienes 30 días calendario para presentar una denuncia aparte por represalias relacionadas con la seguridad laboral ante la OSHA federal conforme a la Sección 11\(c\); busca «Federal» en esta biblioteca\.$/u,
};

const SHARED = {
  en: /If federal law covers your private-sector job, you can also file a separate Section 11\(c\) complaint with federal OSHA, generally within 30 calendar days; filing with the state alone does not preserve the federal deadline\.$/u,
  es: /Si la ley federal cubre tu empleo en el sector privado, también puedes presentar una denuncia aparte ante la OSHA federal conforme a la Sección 11\(c\), por lo general dentro de 30 días calendario; presentar solo la denuncia estatal no preserva el plazo federal\.$/u,
};

const federalNotice = {
  en: {
    title: "Federal agency or U.S. Postal Service?", rule: "Do not use a state filing deadline for a claim about that job.", link: ["federal OSHA", "https://www.osha.gov/whistleblower/WBComplaint"],
    items: ["Postal Service safety retaliation: File with federal OSHA right away. You generally have 30 calendar days after you are told of the decision, even if it takes effect later.",
      "Other federal workers: For safety retaliation, check your own agency’s procedure today.",
      "Labor relations: For a covered charge, Postal Service workers use the National Labor Relations Board; other federal workers generally use the Federal Labor Relations Authority. Check today. A state filing or a grievance may not protect that deadline."],
  },
  es: {
    title: "¿Agencia federal o Servicio Postal de Estados Unidos?", rule: "No te bases en un plazo estatal para un reclamo sobre ese empleo.", link: ["OSHA federal", "https://www.osha.gov/whistleblower/WBComplaintSpanish"],
    items: ["Represalias por seguridad laboral en el Servicio Postal: Presenta la denuncia de inmediato ante la OSHA federal. Por lo general tienes 30 días calendario desde que te comunican la decisión, aunque entre en vigor más tarde.",
      "Otras personas que trabajan para el gobierno federal: Si sufres represalias por seguridad laboral, confirma hoy el procedimiento de tu propia agencia.",
      "Relaciones laborales: Si tu denuncia está cubierta, el personal del Servicio Postal acude a la Junta Nacional de Relaciones Laborales; el personal de otras agencias federales por lo general acude a la Autoridad Federal de Relaciones Laborales. Confírmalo hoy. No des por hecho que una denuncia estatal o una queja laboral conserva ese plazo."],
  },
};

async function openLibrary(lang) {
  const file = await loadRightsLawAgencies(lang);
  return render(<LanguageProvider lang={lang}><RightsLawLibrary loadAgencies={async () => file} /></LanguageProvider>);
}

describe.each(["en", "es"])("when a safety retaliation period starts, in %s", (lang) => {
  it("shows the reviewed words, period and office for the federal row and 44 states", async () => {
    expect(listed).toHaveLength(46);
    await openLibrary(lang);
    const country = lang === "es" ? "Estados Unidos" : "United States";
    for (const row of listed) {
      const name = nameOf(row.state);
      const disclosure = (await screen.findByText(`${name}, ${country}`)).closest("details");
      if (!disclosure.open) await setDisclosureOpen(disclosure, true); // South Carolina has two rows.
      const rule = within(disclosure).getByRole("heading", { level: 4, name: titleOf(row, lang) }).parentElement;
      expect(rule.querySelector("strong").textContent, name).toBe(row.period[lang === "es" ? 1 : 0]);
      expect(rule.querySelectorAll("p")[1].textContent, name).toBe(row[lang]);
      expect(within(rule).getByText(row[lang]), name).toBeVisible();
      if (!BY_KNOWLEDGE.includes(row.state)) expect(rule.textContent, name).not.toMatch(OLD_START);
      // The page counts no dates: nobody reads that their day has passed.
      expect(rule.querySelector("time"), name).toBeNull();
      expect(row[lang].replace(/July 1, 2024|1 de julio de 2024/gu, ""), name).not.toMatch(/\b20\d\d\b|(?:deadline|period|date) (?:has )?(?:passed|expired)(?!\.)|days? (?:ago|left)|hace \d+ días/iu);
      expect(rule.querySelector("a[href^='https://']"), name).not.toBeNull();
    }
  });

  it("names the step in the heading of every safety row, never says that the period is a state's, and repeats no heading in one place", async () => {
    const { container } = await openLibrary(lang);
    await screen.findByText(new RegExp(`^${nameOf(null)}, `, "u"));
    expect(safetyRules.every(({ rule }) => rule.provenance.review.status === "reviewed")).toBe(true);
    const shown = [...container.querySelectorAll(".rights-library__concepts h4")].map((element) => element.textContent);
    const titles = [heading, ...Object.values(headings)].map((item) => item[lang]);
    expect(new Set(titles).size).toBe(6);
    expect(shown.filter((text) => titles.includes(text)).sort()).toEqual(safetyRules.map(({ rule }) => titleOf(rule, lang)).sort());
    for (const place of container.querySelectorAll(".rights-library__concepts details")) {
      const here = [...place.querySelectorAll("h4")].map((element) => element.textContent);
      expect(new Set(here).size, place.querySelector("summary").textContent).toBe(here.length);
    }
    expect(shown.filter((text) => /usual state period|plazo estatal/iu.test(text))).toEqual([]);
  });

  // A private-sector worker can file with the state in time and still miss the federal 30 days (#15633).
  it.each([...federalToo, ...federalPointer, ...federalShared])("lets somebody who opens only the card of %s read the state period and the federal 30 days there", async (state) => {
    const { container } = await openLibrary(lang);
    const disclosure = (await screen.findByText(`${nameOf(state)}, ${lang === "es" ? "Estados Unidos" : "United States"}`)).closest("details");
    await setDisclosureOpen(disclosure, true);
    expect([...container.querySelectorAll(".rights-library__concepts details")].filter((element) => element.open)).toEqual([disclosure]);
    const row = rows.find((item) => item.state === state);
    const rule = within(disclosure).getByRole("heading", { level: 4, name: titleOf(row, lang) }).parentElement;
    expect(rule.querySelector("strong")).toHaveTextContent(row.period[lang === "es" ? 1 : 0]);
    const words = federalToo.includes(state) ? FEDERAL : federalShared.includes(state) ? SHARED : POINTER;
    expect(within(rule).getByText(words[lang])).toBeVisible();
    expect([...rule.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toContain("https://www.osha.gov/laws-regs/regulations/standardnumber/1977/1977.15");
  });

  it("shows South Carolina's lawsuit and its private-sector complaint as two rules, each with its own heading, period and office", async () => {
    await openLibrary(lang);
    const disclosure = (await screen.findByText(`South Carolina, ${lang === "es" ? "Estados Unidos" : "United States"}`)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const es = lang === "es";
    const two = [
      [headings.lawsuit[lang], es ? "1 año" : "1 year", "South Carolina Court of Common Pleas"],
      [headings.agency_private[lang], es ? "30 días" : "30 days", "SC OSHA (Department of Labor, Licensing and Regulation)"],
    ];
    expect(within(disclosure).getAllByRole("heading", { level: 4 }).map((element) => element.textContent)).toEqual(two.map(([title]) => title));
    for (const [title, period, office] of two) {
      const rule = within(disclosure).getByRole("heading", { level: 4, name: title }).parentElement;
      expect(rule.querySelector("strong")).toHaveTextContent(period);
      expect(within(rule).getByText(office)).toBeVisible();
    }
    const complaint = within(disclosure).getByRole("heading", { level: 4, name: headings.agency_private[lang] }).parentElement;
    expect(complaint).toHaveTextContent("803-896-7665");
    expect(complaint).toHaveTextContent(es ? "Presentar solo la denuncia ante SC OSHA no preserva el plazo federal." : "Filing with SC OSHA alone does not preserve the federal deadline.");
  });

  it("warns federal and Postal Service workers before the first state, without opening anything", async () => {
    const { container } = await openLibrary(lang);
    const intro = await screen.findByText(rightsLibraryCatalogue[lang]["rightsLibrary.filingJurisdictionsIntro"]);
    const words = federalNotice[lang];
    const notice = screen.getByRole("complementary", { name: words.title });
    expect(notice).toBeVisible();
    expect(notice.closest("details")).toBeNull();
    expect(notice.querySelector("details, summary, button")).toBeNull();
    // After the introduction, before every place and before every bold period.
    expect(intro.nextElementSibling).toBe(notice);
    const list = notice.nextElementSibling;
    expect(list.querySelectorAll(":scope > li > details")).toHaveLength(new Set(jurisdictions.filter((place) => place.rules.some((rule) => rule.provenance.review?.status === "reviewed")).map((place) => place.subdivision)).size);
    // Read first, by eye and by a screen reader: before the first bold period.
    const firstPeriod = container.querySelector(".rights-library__concepts details p > strong");
    expect(firstPeriod.textContent).toMatch(/^\d+ /u);
    expect(notice.compareDocumentPosition(firstPeriod) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.querySelector("p").textContent).toBe(`${words.title} ${words.rule}`);
    expect(within(notice).getAllByRole("listitem").map((item) => item.textContent)).toEqual(words.items);
    expect([...notice.querySelectorAll("strong")].map((item) => item.textContent)).toEqual([words.title, ...words.items.map((item) => item.slice(0, item.indexOf(":") + 1))]);
    const links = within(notice).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([words.link]);
    expect(container.querySelectorAll(".rights-library__concepts details[open]")).toHaveLength(0);
  });

  it("starts the Massachusetts DLS period with the reviewed words and keeps the agency's own quote", async () => {
    const { container } = await openLibrary(lang);
    await screen.findAllByRole("heading", { level: 3 });
    const card = container.querySelector("#rights-deadline-dls-whistleblower");
    const start = card.querySelectorAll("dd")[1];
    expect(start.textContent).toBe(rows.find((row) => row.state === "MA")[lang]);
    expect(start.lang).toBe(lang);
    expect(card.querySelector("blockquote").textContent).toBe("Complaints must be filed within 30 days of the alleged retaliatory action.");
  });
});

it("tells private-sector workers too where the state office takes their complaint, each with OSHA's page that says so", () => {
  expect(privateToo).toEqual(["AZ", "HI", "IN", "KY", "MD", "NC", "NM", "TN", "UT", "VA", "WY"]);
  for (const state of privateToo) {
    const rule = jurisdictions.find((place) => place.subdivision === state).rules.find((item) => item.kind === "safety");
    expect(rule.en, state).toMatch(/^(?:If you are a covered worker in the private sector or in state or local government and|Covered private-sector and state or local government workers can) /u);
    expect(rule.es, state).toMatch(/^Si la ley te cubre como parte del personal del sector privado o de un gobierno estatal o local(?: y|, puedes) /u);
    expect(rule.related_sources.map((row) => row.provenance.source.url), state).toContain(`https://www.osha.gov/stateplans/${state.toLowerCase()}`);
  }
});

it("names the federal deadline in every state row longer than 30 days, and in every shorter one that is open to private-sector workers", () => {
  // These five have 30 days or less and are for public employees only.
  const publicOnly = ["IL", "ME", "MS", "NY", "WI"];
  const named = safetyRules.filter(({ state }) => state && !publicOnly.includes(state));
  expect(named.map(({ state }) => state).sort()).toEqual([...federalToo, ...federalPointer, ...federalShared, "CA", "SC"].sort());
  for (const { state, rule } of safetyRules.filter((row) => publicOnly.includes(row.state))) {
    expect(rule.period.unit === "day" && rule.period.value <= 30, state).toBe(true);
    expect(rule.en, state).toMatch(/public employees?|state employees?|government employees?|public-sector|state or local government/iu);
  }
  for (const { state, rule } of named) {
    for (const words of [/federal OSHA/u, /Section 11\(c\)/u]) expect(rule.en, state).toMatch(words);
    for (const words of [/OSHA federal/u, /Sección 11\(c\)/u]) expect(rule.es, state).toMatch(words);
    for (const words of [rule.en, rule.es]) expect(words, state).toMatch(/\b30(?: |-)(?:calendar(?: |-)days?|días calendario)/u);
  }
});

it("says which step a safety row is for only with a remedy that has its own heading, and never twice in one place", () => {
  const by = {};
  for (const place of jurisdictions) {
    for (const rule of place.rules.filter((item) => "remedy" in item)) {
      expect(rule.kind, place.name).toBe("safety");
      expect(Object.keys(headings), place.name).toContain(rule.remedy);
      (by[rule.remedy] ??= []).push(place.subdivision);
    }
    const keys = place.rules.map((rule) => `${rule.kind} ${rule.remedy ?? ""}`);
    expect(new Set(keys).size, place.name).toBe(keys.length);
  }
  for (const states of Object.values(by)) states.sort();
  expect(by).toEqual({
    lawsuit: ["AL", "AR", "DE", "GA", "ID", "LA", "NH", "PA", "RI", "SC", "WV"],
    appeal: ["KS", "MS"], grievance_or_appeal: ["TX"], appeal_or_lawsuit: ["MO"], agency_private: ["SC"],
  });
  // A row without a remedy goes to an office, not to a court.
  for (const { state, rule } of safetyRules) if (!rule.remedy) expect(rule.agency, state).not.toMatch(/\bcourt\b|appeal/iu);
});

it("never reads a safety row for a case deadline", () => {
  expect(FILING_RULE_KINDS).not.toContain("safety");
  for (const { state } of safetyRules) {
    for (const kind of ["Safety", "retaliation", "unpaid wages", "legal threat"]) {
      const windows = resolveLocalFilingWindows({ jurisdictions, kind, incidentOn: "2026-12-01", state, retaliationFlagged: true });
      expect(windows.filter((row) => row.ruleKind === "safety" || safetyRules.some(({ rule }) => rule.en === row.en)), `${state} ${kind}`).toEqual([]);
      expect(windows.length, `${state} ${kind}`).toBeGreaterThan(0);
    }
  }
});

it("says whichever came first only where the law does: Georgia sets the earlier of two ends, New Jersey the earlier of two starts", () => {
  const either = jurisdictions.flatMap((place) => place.rules.filter((rule) => rule.kind === "safety" && /whichever|lo que (?:suceda|ocurra|haya ocurrido) primero/iu.test(`${rule.en} ${rule.es}`)).map(() => place.subdivision));
  expect(either.sort()).toEqual(["GA", "NJ"]);
});

it("links a commercial law site only for the three decisions and the one law that rest on it", () => {
  const sites = /^https?:\/\/[^/]*\b(?:justia|findlaw|casemine|casetext|courtlistener|vlex|leagle|lexis|westlaw)\b/u;
  const linked = jurisdictions.flatMap((place) => place.rules.flatMap((rule) => [rule, ...(rule.related_sources ?? [])].map((row) => row.provenance?.source)
    .filter((source) => sites.test(source?.url ?? "")).map((source) => [place.subdivision, rule.kind, source.url, source.title])));
  expect(linked.sort()).toEqual([
    ["AR", "safety", "https://law.justia.com/codes/arkansas/title-21/chapter-1/subchapter-6/section-21-1-604/", "Ark. Code Ann. § 21-1-604(a)–(b)"],
    ["ID", "safety", "https://cases.justia.com/idaho/supreme-court-civil/Patterson_37416.pdf#page=7", "Patterson v. State, Dep’t of Health & Welfare, 151 Idaho 310, 316–17, 256 P.3d 718 (2011)"],
    ["LA", "safety", "https://caselaw.findlaw.com/court/la-court-of-appeal/115400060.html", "Bias v. Haley, 383 So. 3d 175 (La. App. 1 Cir. 2023), No. 2023 CA 0281, n.6"],
    ["TX", "safety", "https://caselaw.findlaw.com/court/tx-court-of-appeals/116373243.html", "White v. Phillips, 703 S.W.3d 823 (Tex. App.—Austin 2024, pet. denied), No. 03-22-00375-CV, slip op. at 7, applying Villarreal v. Williams, 971 S.W.2d 622, 625–26 (Tex. App.—San Antonio 1998, no pet.)"],
  ]);
});

it("counts New Jersey's 180 days from the earlier of when the worker knew and reasonably should have known, as the filing rule does", () => {
  // The law names only the day somebody first knew; the office's rule adds the earlier day somebody should have known.
  const jersey = jurisdictions.find((place) => place.subdivision === "NJ").rules.find((rule) => rule.kind === "safety");
  expect(jersey.period).toEqual({ value: 180, unit: "day" });
  expect(jersey.en).toContain("The period starts when you first learned of the alleged retaliation or when you reasonably should have known about it, whichever came first.");
  expect(jersey.es).toContain("El plazo se cuenta desde que te enteraste por primera vez de la presunta represalia o desde que razonablemente debiste haberte enterado, lo que haya ocurrido primero.");
  const page = "https://www.nj.gov/labor/safetyandhealth/resources-support/laws-regulations/peoshact.shtml";
  expect(jersey.provenance.source.url).toBe(`${page}#6A-45`);
  expect(jersey.related_sources.map((row) => row.provenance.source.url)).toContain(`${page}#110-7.4`);
});

it("names Iowa's own manual beside its law", () => {
  const iowa = jurisdictions.find((place) => place.subdivision === "IA").rules.find((rule) => rule.kind === "safety");
  expect(iowa.provenance.source.url).toBe("https://www.legis.iowa.gov/docs/code/88.9.pdf");
  expect(iowa.related_sources.map((row) => row.provenance.source.url)).toContain("https://dial.iowa.gov/media/8705/download#page=22");
});

it("shows the federal row only with the sources that carry its words", () => {
  const federal = jurisdictions.find((place) => place.subdivision === null).rules.find((rule) => rule.kind === "safety");
  expect(federal.provenance.review.status).toBe("reviewed");
  expect([federal, ...federal.related_sources].map((row) => row.provenance.source.url)).toEqual([
    "https://uscode.house.gov/us/usc/t29/s660/",
    "https://www.osha.gov/sites/default/files/enforcement/directives/CPL_02-03-011.pdf#page=57",
    "https://www.osha.gov/laws-regs/regulations/standardnumber/1977/1977.15",
    "https://www.whistleblowers.gov/faq",
    "https://www.whistleblowers.gov/complaint_page",
  ]);
});

it("keeps North Dakota's office route optional, with its own 300 days", () => {
  const north = jurisdictions.find((place) => place.subdivision === "ND").rules.find((rule) => rule.kind === "safety");
  expect(north.period).toEqual({ value: 300, unit: "day" });
  expect(north.en).toMatch(/the Department complaint is optional\. .* within 300 days after the alleged wrongful act\./);
});
