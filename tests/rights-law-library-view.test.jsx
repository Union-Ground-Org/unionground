// REQ-UG-RIGHTS-LAW-LIBRARY-20261012: the laws and agencies library on
// the Rights page renders only behind features.rights.law_library, shows a
// source line on every item, routes the member to a committee contact, and fetches the
// large documents file only when the member opens an agency's pages or the
// guides.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { RightsView } from "../src/views/RightsView.jsx";
import { RightsLawLibrary } from "../src/features/rightsLibrary/RightsLawLibrary.jsx";
import { forbiddenIdentityTokensIn } from "../scripts/lib/sibling-deny-list.mjs";
import { setDisclosureOpen, settleQueuedTasks } from "./helpers/disclosure.js";
import { RIGHTS_LIBRARY_SWITCH, assertAgencies, assertDocuments, demoteMailboxLinks, markdownBlocks, rightsLibraryEnabled } from "../src/features/rightsLibrary/rightsLawLibrary.js";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";

// Record 12758 area 11: Fern and Proxy both draw the Fern layout. These tests
// keep the plain surface with no workspace theme until area 15 removes it.
const plainLook = ({ children }) => <WorkspaceThemeContext.Provider value={null}>{children}</WorkspaceThemeContext.Provider>;
const renderPlain = (ui, options = {}) => render(ui, { wrapper: plainLook, ...options });

const read = (name) => JSON.parse(readFileSync(resolve(process.cwd(), "data/reference/labor-rights", name), "utf8"));
const agencies = read("agencies.json");
const sharedDocuments = read("documents.json");

// The authored guides (documents with no agency) were removed from the shipped
// documents file with the Union Ground identity. The view still renders them,
// so the guide tests feed it these two guides through the same loader seam.
const GUIDE_BODY = [
  "# Organizing rights: a worker's guide",
  "",
  "| Situation | First step |",
  "|---|---|",
  "| A manager asks about the campaign | Say you would like to think about it |",
  "| You are disciplined | Write down what was said and when |",
  "",
  "| Deadline | Where |",
  "|---|---|",
  "| Six months | Labor board |",
  "",
  "1. Write down what happened.",
  "- Keep copies off the work system.",
  "4. Talk to your committee contact.",
  "",
  "See [the board](https://example.gov/board \"Board title\") for the filing form.",
].join("\n");

function guide(id, title, body) {
  const base = sharedDocuments.documents[0];
  return { ...base, id, agency_id: null, kind: "guide", title, url: `https://example.gov/${id}`, body_md: body };
}

const documents = {
  ...sharedDocuments,
  documents: [
    ...sharedDocuments.documents,
    guide("worker-guide", "Organizing rights: a worker's guide", GUIDE_BODY),
    guide("committee-cheatsheet", "Committee cheat sheet", "# Committee cheat sheet\n\nKeep notes factual."),
  ],
};

function renderRights({ on, desktop = true, lang = "en", onMessageSteward = vi.fn() }) {
  const data = { ...fallbackData, organizationConfiguration: { switches: { [RIGHTS_LIBRARY_SWITCH]: on } } };
  return renderPlain(
    <LanguageProvider lang={lang}>
      <RightsView data={data} desktop={desktop} stewardRequests={[]} onAssistant={vi.fn()} onMessageSteward={onMessageSteward}
        onSaveProgress={vi.fn().mockResolvedValue(undefined)} onRequestSteward={vi.fn().mockResolvedValue(undefined)} />
    </LanguageProvider>,
  );
}

function renderLibrary(props = {}) {
  const loadAgencies = props.loadAgencies ?? vi.fn().mockResolvedValue(agencies);
  const loadDocuments = props.loadDocuments ?? vi.fn().mockResolvedValue(documents);
  const view = renderPlain(
    <LanguageProvider lang={props.lang ?? "en"}>
      <RightsLawLibrary onAskSteward={props.onAskSteward ?? null} loadAgencies={loadAgencies} loadDocuments={loadDocuments} />
    </LanguageProvider>,
  );
  return { ...view, loadAgencies, loadDocuments };
}

describe("rights law library switch", () => {
  it("reads only an explicit true from the member configuration", () => {
    expect(rightsLibraryEnabled(null)).toBe(false);
    expect(rightsLibraryEnabled({ switches: {} })).toBe(false);
    expect(rightsLibraryEnabled({ switches: { [RIGHTS_LIBRARY_SWITCH]: "true" } })).toBe(false);
    expect(rightsLibraryEnabled({ switches: { [RIGHTS_LIBRARY_SWITCH]: true } })).toBe(true);
  });

  it.each([true, false])("renders nothing while the switch is off (desktop %s)", (desktop) => {
    renderRights({ on: false, desktop });
    expect(screen.queryByRole("heading", { name: "Laws and agencies" })).not.toBeInTheDocument();
    expect(screen.queryByText("Loading the library…")).not.toBeInTheDocument();
  });

  it.each([true, false])("renders the library below the lessons when on (desktop %s)", async (desktop) => {
    const onMessageSteward = vi.fn();
    renderRights({ on: true, desktop, onMessageSteward });
    const heading = await screen.findByRole("heading", { name: "Laws and agencies" });
    expect(screen.getByRole("heading", { name: "Agencies" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Talk to your committee contact" }));
    expect(onMessageSteward).toHaveBeenCalledTimes(1);
    // Below the lessons: the library follows the lesson list in document order.
    const lessons = document.querySelector(desktop ? ".learn-articles" : ".learn-rows");
    expect(lessons.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("rights law library content", () => {
  it.each(["es", "en"])("uses the directory's wording in %s without translating evidence", async (lang) => {
    const { phrases } = JSON.parse(readFileSync("src/features/rightsLibrary/whereToFileSpanish.json", "utf8"));
    const { container } = renderRights({ on: true, lang });
    await screen.findByText(agencies.disclaimer);
    const cards = container.querySelectorAll(".rights-library__agency");
    const check = (element, text) => {
      const translated = lang === "es" && phrases[text];
      expect(element.textContent).toBe(translated || text);
      expect(element.lang).toBe(translated ? "es" : "en");
    };
    agencies.agencies.forEach((agency, index) => {
      const card = cards[index];
      check(card.querySelector(".rights-library__statute"), agency.primary_statute);
      const rows = card.querySelectorAll(".rights-library__deadlines > li");
      agency.deadlines.forEach((deadline, i) => {
        const fields = rows[i].querySelectorAll("dd");
        check(fields[0], deadline.period_text);
        if (deadline.trigger) check(fields[1], deadline.trigger);
        expect(rows[i].querySelector("blockquote").textContent).toBe(deadline.quote);
      });
    });
  });

  it.each([
    ["en", "Arizona, United States", "30 days", "Industrial Commission of Arizona (ADOSH)", /covered worker in the private sector or in state or local government.*even if you think your deadline has passed/, "https://www.azleg.gov/ars/23/00425.htm"],
    ["es", "Arizona, Estados Unidos", "30 días", "Industrial Commission of Arizona (ADOSH)", /personal del sector privado o de un gobierno estatal o local.*aunque creas que ya venció el plazo/, "https://www.azleg.gov/ars/23/00425.htm"],
    ["en", "Indiana, United States", "30 days", "Indiana Department of Labor (IOSHA Whistleblower Protection Unit)", /covered worker in the private sector or in state or local government.*day after your employer tells you about the decision/, "https://www.in.gov/dol/iosha/whistleblower-protection-unit/"],
    ["es", "Indiana, Estados Unidos", "30 días", "Indiana Department of Labor (IOSHA Whistleblower Protection Unit)", /personal del sector privado o de un gobierno estatal o local.*día siguiente a aquel en que tu empleador te comunica la decisión/, "https://www.in.gov/dol/iosha/whistleblower-protection-unit/"],
    ["en", "North Carolina, United States", "180 days", "North Carolina Department of Labor (Retaliatory Employment Discrimination Bureau)", /Covered private-sector and state or local government workers.*online, by mail, or by email.*even if you think you’re late.*federal OSHA, generally within 30 calendar days/, "https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_95/GS_95-242.html"],
    ["es", "North Carolina, Estados Unidos", "180 días", "North Carolina Department of Labor (Retaliatory Employment Discrimination Bureau)", /personal del sector privado o de un gobierno estatal o local.*por internet, por correo postal o por correo electrónico.*aunque creas que ya venció el plazo.*OSHA federal conforme a la Sección 11\(c\), por lo general dentro de 30 días calendario/, "https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_95/GS_95-242.html"],
  ])("renders the verified public employee safety route in %s for %s", async (lang, name, period, agency, trigger, source) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [period, agency, trigger]) expect(rules.getByText(label)).toBeVisible();
    expect(disclosure.querySelector(`a[href="${source}"]`)).not.toBeNull();
    expect(rules.getAllByRole("heading", { level: 4 })).toHaveLength(1);
  });

  it.each([
    ["en", "Alaska, United States", "30 days", /day after your employer tells you about the decision/i],
    ["es", "Alaska, Estados Unidos", "30 días", /día siguiente a aquel en que tu empleador te comunica la decisión/i],
    ["en", "Connecticut, United States", "180 days", /state or local government employee.*even if you think your deadline has passed.*federal OSHA under Section 11\(c\)/i],
    ["es", "Connecticut, Estados Unidos", "180 días", /gobierno estatal o local.*aunque creas que ya venció el plazo.*OSHA federal conforme a la Sección 11\(c\)/i],
  ])("shows the state workplace safety retaliation route for %s: %s", async (lang, name, period, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    const alaska = name.startsWith("Alaska");
    const agency = alaska ? "Alaska Occupational Safety and Health (AKOSH)" : "Connecticut Department of Labor (CONN-OSHA)";
    const source = alaska ? "https://labor.alaska.gov/lss/forms/akosh-procedures.pdf#page=10" : "https://prdext2.cga.ct.gov/current/pub/chap_571.htm#sec_31-379";
    for (const label of [period, agency, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getAllByRole("link").map((link) => link.getAttribute("href"))).toContain(source);
  });

  it.each([
    ["en", "Rhode Island, United States", "6 months", "3 years", /from when you learned of the alleged unfair labor practice/i, /Whistleblowers’ Protection Act covers you.*3 years from the alleged violation.*Don’t wait for an announced decision to take effect.*federal OSHA under Section 11\(c\)/i],
    ["es", "Rhode Island, Estados Unidos", "6 meses", "3 años", /desde que te enteraste de la presunta práctica laboral injusta/i, /te cubre la Ley de Protección de Denunciantes.*3 años desde la presunta infracción.*No esperes a que entre en vigor.*OSHA federal conforme a la Sección 11\(c\)/i],
  ])("shows Rhode Island's labor board and civil safety retaliation routes in %s", async (lang, name, ulp, safety, ulpRule, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("Rhode Island State Labor Relations Board")).toBeVisible();
    expect(rules.getByText("Rhode Island Superior Court")).toBeVisible();
    const links = rules.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links).toEqual(expect.arrayContaining([
      "https://rules.sos.ri.gov/regulations/part/465-10-00-1",
      "https://webserver.rilegislature.gov/Statutes/TITLE28/28-50/28-50-4.htm",
    ]));
  });

  it.each([
    ["en", "Idaho, United States", "180 days", /reasonable chance to correct the violation.*180 days from the alleged violation.*don’t wait until your last day.*federal OSHA under Section 11\(c\)/i, "Idaho district court", "https://legislature.idaho.gov/statutesrules/idstat/title6/t6ch21/sect6-2105/"],
    ["es", "Idaho, Estados Unidos", "180 días", /oportunidad razonable de corregir la infracción.*180 días desde la presunta infracción.*no esperes hasta tu último día.*OSHA federal conforme a la Sección 11\(c\)/i, "Idaho district court", "https://legislature.idaho.gov/statutesrules/idstat/title6/t6ch21/sect6-2105/"],
    ["en", "Missouri, United States", "1 year", /within one year of the alleged discipline.*circuit court within one year of the alleged violation.*federal OSHA under Section 11\(c\)/i, "Missouri Administrative Hearing Commission or circuit court", "https://www.revisor.mo.gov/main/OneSection.aspx?section=105.055"],
    ["es", "Missouri, Estados Unidos", "1 año", /año siguiente a la presunta sanción.*año siguiente a la presunta infracción.*OSHA federal conforme a la Sección 11\(c\)/i, "Missouri Administrative Hearing Commission or circuit court", "https://www.revisor.mo.gov/main/OneSection.aspx?section=105.055"],
    ["en", "Montana, United States", "6 months", /military service prevented you from filing.*discharge from the armed forces/i, "Montana Board of Personnel Appeals", "https://mca.legmt.gov/bills/mca/title_0390/chapter_0310/part_0040/section_0040/0390-0310-0040-0040.html"],
    ["es", "Montana, Estados Unidos", "6 meses", /servicio militar te impidió presentar.*baja en las fuerzas armadas/i, "Montana Board of Personnel Appeals", "https://mca.legmt.gov/bills/mca/title_0390/chapter_0310/part_0040/section_0040/0390-0310-0040-0040.html"],
    ["en", "Nebraska, United States", "180 days", /State Employees Collective Bargaining Act.*alleged prohibited practice/i, "Nebraska Commission of Industrial Relations", "https://nebraskalegislature.gov/laws/statutes.php?statute=81-1387"],
    ["es", "Nebraska, Estados Unidos", "180 días", /ley de negociación colectiva del personal estatal.*presunta práctica prohibida/i, "Nebraska Commission of Industrial Relations", "https://nebraskalegislature.gov/laws/statutes.php?statute=81-1387"],
  ])("shows the verified public employee filing route for %s: %s", async (lang, name, period, guidance, agency, source) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [period, agency, guidance]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getAllByRole("link").map((link) => link.getAttribute("href"))).toContain(source);
  });

  it.each([
    ["en", "New Mexico, United States", "6 months", "30 days", /serve the respondent.*reasonably should have discovered.*check that board’s filing rules/i, /covered worker in the private sector or in state or local government.*written, signed complaint.*day after your employer tells you about the decision/i],
    ["es", "New Mexico, Estados Unidos", "6 meses", "30 días", /notifica a la parte denunciada.*razonablemente debiste haberlo descubierto.*consulta sus reglas de presentación/i, /personal del sector privado o de un gobierno estatal o local.*denuncia escrita y firmada.*día siguiente a aquel en que tu empleador te comunica la decisión/i],
  ])("shows New Mexico's filing periods, discovery rule and local procedure note in %s", async (lang, name, ulp, safety, ulpRule, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("New Mexico Public Employee Labor Relations Board (PELRB)")).toBeVisible();
    expect(rules.getByText("New Mexico Environment Department (Occupational Health and Safety Bureau)")).toBeVisible();
    for (const url of [
      "https://www.srca.nm.gov/parts/title11/11.021.0003.html",
      "https://www.pelrb.nm.gov/wp-content/uploads/2026/04/PELRB-PPC-Guide-v13-1.pdf#page=1",
      "https://www.pelrb.nm.gov/operations/local-labor-boards/",
      "https://www.env.nm.gov/occupational_health_safety/wp-content/uploads/sites/18/2019/11/NM-Occupational-Health-and-Safety-Act.pdf#page=18",
      "https://www.env.nm.gov/occupational_health_safety/employee-information/",
    ]) expect(disclosure.querySelector(`a[href="${url}"]`)).not.toBeNull();
  });

  it.each([
    ["en", "New York, United States", "4 months", "30 days", /first knew, or reasonably should have known.*New York City.*own filing procedures/i, /public employees.*day after you learn the action happened or will happen/i],
    ["es", "New York, Estados Unidos", "4 meses", "30 días", /te enteraste por primera vez o razonablemente debiste enterarte.*ciudad de Nueva York.*propios procedimientos/i, /personal del sector público.*te enteras de que la medida en tu contra ocurrió o va a ocurrir/i],
  ])("shows New York's filing periods, discovery rule and local procedure note in %s", async (lang, name, ulp, safety, ulpRule, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("New York State Public Employment Relations Board (PERB)")).toBeVisible();
    expect(rules.getByText("New York State Department of Labor (PESH)")).toBeVisible();
    for (const url of [
      "https://perb.ny.gov/system/files/documents/2026/06/tl-rules-6-3-26.pdf#page=27",
      "https://perb.ny.gov/improper-practices-public-sector",
      "https://www.nysenate.gov/legislation/laws/CVS/212",
      "https://www.nysenate.gov/legislation/laws/LAB/27-A",
      "https://dol.ny.gov/public-employee-safety-health",
    ]) expect(disclosure.querySelector(`a[href="${url}"]`)).not.toBeNull();
  });

  it.each([
    ["en", "Ohio, United States", "90 days", "60 days", /armed forces service prevented filing.*from discharge/i, /public employees.*within 60 days of the alleged violation.*only one of the remedies listed.*30 calendar days to file a separate safety retaliation complaint with federal OSHA under Section 11\(c\); look for ‘Federal’ in this library/i],
    ["es", "Ohio, Estados Unidos", "90 días", "60 días", /servicio en las fuerzas armadas.*desde la baja/i, /personal del sector público.*dentro de los 60 días siguientes a la presunta infracción.*solo puedes elegir una de las vías.*30 días calendario para presentar una denuncia aparte.*OSHA federal conforme a la Sección 11\(c\); busca «Federal» en esta biblioteca/i],
  ])("shows Ohio's filing periods, armed forces exception and choice of remedy in %s", async (lang, name, ulp, safety, ulpRule, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("Ohio State Employment Relations Board (SERB)")).toBeVisible();
    expect(rules.getByText("Ohio State Personnel Board of Review (SPBR)")).toBeVisible();
    for (const section of ["4117.12", "4117.02", "4167.13", "4167.01"]) {
      expect(disclosure.querySelector(`a[href="https://codes.ohio.gov/ohio-revised-code/section-${section}"]`)).not.toBeNull();
    }
  });

  it.each([
    ["en", "California, United States", "6 months", "1 year", /does not use this section to calculate issue deadlines/, /separate retaliation complaint with federal OSHA under Section 11\(c\) generally has a 30-calendar-day deadline/],
    ["es", "California, Estados Unidos", "6 meses", "1 año", /no usa esta sección para calcular los plazos/, /denuncia aparte por represalias ante la OSHA federal bajo la Sección 11\(c\) por lo general tiene un plazo de 30 días calendario/],
  ])("shows California's separate sourced filing routes as general reference (%s)", async (lang, name, ulp, safety, notice, federal) => {
    renderRights({ on: true, lang });
    const summary = await screen.findByText(name);
    const disclosure = summary.closest("details");
    expect(disclosure.open).toBe(false);
    expect(screen.getByText(notice)).toBeInTheDocument();
    await setDisclosureOpen(disclosure, true);
    const row = within(disclosure);
    expect(row.getByText(ulp)).toBeVisible();
    expect(row.getByText(safety)).toBeVisible();
    expect(row.getByText(federal)).toBeVisible();
    expect(disclosure.querySelector('a[href="https://perb.ca.gov/how-to-file-an-unfair-practice-charge/"]')).not.toBeNull();
    expect(disclosure.querySelector('a[href="https://www.dir.ca.gov/dlse/RetaliationComplaintProcedure.htm"]')).not.toBeNull();
  });

  it.each([
    ["en", "Colorado, United States", "6 months", "2 years", /covered by Colorado’s Collective Bargaining by County Employees Act.*knew or reasonably should have known/i, /private-sector and state or local government workers.*required form.*even if you think you’re late.*federal OSHA, generally within 30 calendar days/i],
    ["es", "Colorado, Estados Unidos", "6 meses", "2 años", /cubierta por la Ley de Negociación Colectiva del Personal de los Condados de Colorado.*te enteraste o razonablemente debiste enterarte/i, /sector privado y en los gobiernos estatal y locales.*formulario obligatorio.*aunque creas que ya venció el plazo.*OSHA federal conforme a la Sección 11\(c\), por lo general dentro de 30 días calendario/i],
  ])("shows Colorado's filing periods, discovery rule and required safety form in %s", async (lang, name, ulp, safety, ulpRule, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getAllByText("Colorado Department of Labor and Employment (Division of Labor Standards and Statistics)")).toHaveLength(2);
    for (const page of [181, 169, 434, 428, 432]) {
      expect(disclosure.querySelector(`a[href="https://olls.info/crs/crs2026-title-08.pdf#page=${page}"]`)).not.toBeNull();
    }
  });

  it.each([
    ["en", "Hawaiʻi, United States", "90 days", "60 days", /knew or should have known of the alleged practice/i, /Covered private-sector and state or local government workers.*day after the alleged retaliatory decision was made and communicated to you.*federal OSHA, generally within 30 calendar days/i],
    ["es", "Hawaiʻi, Estados Unidos", "90 días", "60 días", /te enteraste o debiste enterarte de la presunta práctica/i, /personal del sector privado o de un gobierno estatal o local.*día siguiente a aquel en que se tomó y se te comunicó la decisión.*OSHA federal conforme a la Sección 11\(c\), por lo general dentro de 30 días calendario/i],
  ])("shows Hawaiʻi's public-sector filing periods and what starts each one in %s", async (lang, name, ulp, safety, ulpStart, safetyStart) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpStart, safetyStart]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("Hawaiʻi Labor Relations Board (HLRB)")).toBeVisible();
    expect(rules.getByText("Hawaiʻi Occupational Safety and Health (HIOSH)")).toBeVisible();
    const links = rules.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links).toEqual(expect.arrayContaining([
      "https://labor.hawaii.gov/hlrb/files/2023/06/HLRB-Rules-from-LGs-ofc.pdf#page=52",
      "https://labor.hawaii.gov/hlrb/forms/",
      "https://data.capitol.hawaii.gov/hrscurrent/Vol07_Ch0346-0398/HRS0396/HRS_0396-0008.htm",
      "https://labor.hawaii.gov/hiosh/guidelines/directives/hwim/ch3/",
    ]));
  });

  it.each([
    ["en", "Illinois, United States", "6 months", "30 days", /serve a copy.*knew or reasonably should have known.*from discharge/i, /state and local government employees.*day after your employer tells you about the decision/i],
    ["es", "Illinois, Estados Unidos", "6 meses", "30 días", /entrega una copia.*te enteraste o razonablemente debiste enterarte.*desde la baja/i, /personal del gobierno estatal o de un gobierno local.*día siguiente a aquel en que tu empleador te comunica la decisión/i],
  ])("shows Illinois's filing and service window, exceptions and safety filing route in %s", async (lang, name, ulp, safety, ulpRule, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("Illinois Labor Relations Board (ILRB)")).toBeVisible();
    expect(rules.getByText("Illinois Department of Labor (Illinois OSHA)")).toBeVisible();
    for (const url of [
      "https://www.illinoiscourts.gov/Resources/e68331fe-5c7f-4ea0-b216-bc5c845a26d0/1092582.pdf#page=25",
      "https://ilrb.illinois.gov/content/dam/soi/en/web/ilrb/decisions/boarddecisions/documents/s-ca-16-028bd.pdf#page=27",
      "https://labor.illinois.gov/content/dam/soi/en/web/idol/laws-rules/safety/siteassets/fire-service-resources/il-osh-act-rules-standards/820%20ILCS%20219_Illinois%20Occupational%20Safety%20and%20Health%20Act_.pdf#page=12",
      "https://labor.illinois.gov/laws-rules/safety.html",
    ]) expect(disclosure.querySelector(`a[href="${url}"]`)).not.toBeNull();
  });

  it.each([
    ["en", "Kentucky, United States", "6 months", "30 days", /covered by Kentucky’s Firefighters Collective Bargaining Act.*Armed Forces service prevented.*from discharge/i, /covered worker in the private sector or in state or local government.*oral or written complaint.*even if you think your deadline has passed/i],
    ["es", "Kentucky, Estados Unidos", "6 meses", "30 días", /cubierto por la Ley de Negociación Colectiva de Bomberos de Kentucky.*el servicio en las fuerzas armadas te impidió.*desde la baja/i, /personal del sector privado o de un gobierno estatal o local.*denuncia oral o por escrito.*aunque creas que ya venció el plazo/i],
  ])("shows Kentucky's firefighter filing scope, military service exception and safety route in %s", async (lang, name, ulp, safety, ulpRule, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("Kentucky State Labor Relations Board")).toBeVisible();
    expect(rules.getByText("Kentucky Department of Workplace Standards (Kentucky OSH)")).toBeVisible();
    for (const url of [
      "https://apps.legislature.ky.gov/Law/statutes/statute.aspx?id=32684#page=1",
      "https://apps.legislature.ky.gov/Law/statutes/statute.aspx?id=52478#page=1",
      "https://apps.legislature.ky.gov/law/kar/titles/803/003/030/",
      "https://apps.legislature.ky.gov/law/Statutes/statute.aspx?id=56362#page=1",
      "https://apps.legislature.ky.gov/law/kar/titles/803/002/250/",
    ]) expect(disclosure.querySelector(`a[href="${url}"]`)).not.toBeNull();
  });

  it.each([
    ["en", "Maine, United States", "6 months", "30 days", /covered by Maine’s municipal public employee labor law/i, /serve a copy on the party named in the complaint before filing/i, /public employees.*day after your employer tells you about the decision/i],
    ["es", "Maine, Estados Unidos", "6 meses", "30 días", /ley laboral de Maine para el personal público municipal/i, /notifica a la parte denunciada con una copia antes de presentarla/i, /personal del sector público.*día siguiente a aquel en que tu empleador te comunica la decisión/i],
  ])("shows Maine's filing periods, service requirement and public-sector scope in %s", async (lang, name, ulp, safety, ulpScope, service, safetyScope) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpScope, service, safetyScope]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("Maine Labor Relations Board")).toBeVisible();
    expect(rules.getByText("Maine Bureau of Labor Standards")).toBeVisible();
    for (const section of [968, 570, 563]) {
      expect(disclosure.querySelector(`a[href="https://legislature.maine.gov/statutes/26/title26sec${section}.html"]`)).not.toBeNull();
    }
  });

  it.each([
    ["en", "Michigan, United States", "6 months", "30 days", /serving a copy on the party charged must happen within that period/, /day after your employer tells you about the decision/],
    ["es", "Michigan, Estados Unidos", "6 meses", "30 días", /entrega de una copia a la parte denunciada deben hacerse dentro de ese plazo/, /día siguiente a aquel en que tu empleador te comunica la decisión/],
  ])("shows Michigan's filing periods and requirements in %s", async (lang, name, ulp, safety, ulpRequirement, safetyTrigger) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRequirement, safetyTrigger]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("Michigan Employment Relations Commission (MERC)")).toBeVisible();
    expect(rules.getByText("Michigan Occupational Safety and Health Administration (MIOSHA)")).toBeVisible();
    expect(disclosure.querySelector('a[href="https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-423-216"]')).not.toBeNull();
    expect(disclosure.querySelector('a[href="https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-408-1065"]')).not.toBeNull();
  });

  it.each([
    ["en", "Nevada, United States", "6 months", "30 days", /state executive branch or local government workers.*after the event/, /written complaint explaining what happened.*day after your employer tells you about the decision/],
    ["es", "Nevada, Estados Unidos", "6 meses", "30 días", /personal del poder ejecutivo estatal o de los gobiernos locales.*después del hecho/, /denuncia por escrito que explique lo ocurrido.*día siguiente a aquel en que tu empleador te comunica la decisión/],
  ])("shows Nevada's filing periods, public-sector scope and written complaint requirement in %s", async (lang, name, ulp, safety, ulpRule, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("Nevada Government Employee-Management Relations Board")).toBeVisible();
    expect(rules.getByText("Nevada Division of Industrial Relations")).toBeVisible();
    for (const [chapter, section] of [["288", "110"], ["288", "029"], ["618", "445"], ["618", "069"]]) {
      expect(disclosure.querySelector(`a[href="https://www.leg.state.nv.us/nrs/NRS-${chapter}.html#NRS${chapter}Sec${section}"]`)).not.toBeNull();
    }
  });

  it.each([
    ["en", "Maryland, United States", "6 months", "30 days", /serve a copy on the other party at the same time.*most recent alleged practice.*reasonable person taking care to check/i, /covered worker in the private sector or in state or local government.*signed, written complaint.*even if you think your deadline has passed/i],
    ["es", "Maryland, Estados Unidos", "6 meses", "30 días", /entrega una copia a la otra parte al mismo tiempo.*presunta práctica más reciente.*persona razonable que actuara con diligencia/i, /personal del sector privado o de un gobierno estatal o local.*denuncia escrita y firmada.*aunque creas que ya venció el plazo/i],
  ])("shows Maryland's public-sector filing periods, service and complaint instructions in %s", async (lang, name, ulp, safety, ulpRule, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("Maryland Public Employee Relations Board (PERB)")).toBeVisible();
    expect(rules.getByText("Maryland Occupational Safety and Health (MOSH)")).toBeVisible();
    const links = rules.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links).toEqual(expect.arrayContaining([
      "https://mgaleg.maryland.gov/2026RS/Statute_Web/gsg/22-307.pdf",
      "https://laborboard.maryland.gov/file-charge-or-petition/charge-and-petition-forms",
      "https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gle&section=5-604",
      "https://labor.maryland.gov/labor/mosh/discrimcomp.shtml",
    ]));
  });

  it.each([
    ["en", "Tennessee, United States", "30 days", "Tennessee Occupational Safety and Health Administration (TOSHA)", /covered worker in the private sector or in state or local government.*even if you think your deadline has passed.*own safety programs/i, "https://www.tn.gov/content/dam/tn/workforce/documents/Employees/SafetyHealth/tosha/TennesseeCodeAnnotatedTCA%C2%A7%C2%A750-3-101through50-3-919.pdf#page=13"],
    ["es", "Tennessee, Estados Unidos", "30 días", "Tennessee Occupational Safety and Health Administration (TOSHA)", /personal del sector privado o de un gobierno estatal o local.*aunque creas que ya venció el plazo.*propios programas de seguridad/i, "https://www.tn.gov/content/dam/tn/workforce/documents/Employees/SafetyHealth/tosha/TennesseeCodeAnnotatedTCA%C2%A7%C2%A750-3-101through50-3-919.pdf#page=13"],
    ["en", "Utah, United States", "30 days", "Utah Division of Occupational Safety and Health (UOSH)", /covered worker in the private sector or in state or local government.*day after your employer tells you about the decision/i, "https://le.utah.gov/xcode/Title34a/Chapter6/C34A-6_1800010118000101.pdf#page=9"],
    ["es", "Utah, Estados Unidos", "30 días", "Utah Division of Occupational Safety and Health (UOSH)", /personal del sector privado o de un gobierno estatal o local.*día siguiente a aquel en que tu empleador te comunica la decisión/i, "https://le.utah.gov/xcode/Title34a/Chapter6/C34A-6_1800010118000101.pdf#page=9"],
    ["en", "Virginia, United States", "60 days", "Virginia Department of Labor and Industry (VOSH)", /Covered private-sector and state or local government workers.*Commissioner of Labor and Industry.*even if you think you’re late.*federal OSHA, generally within 30 calendar days/i, "https://law.lis.virginia.gov/vacode/title40.1/chapter3/section40.1-51.2%3A2/"],
    ["es", "Virginia, Estados Unidos", "60 días", "Virginia Department of Labor and Industry (VOSH)", /personal del sector privado o de un gobierno estatal o local.*autoridad laboral de Virginia.*aunque creas que ya venció el plazo.*OSHA federal conforme a la Sección 11\(c\), por lo general dentro de 30 días calendario/i, "https://law.lis.virginia.gov/vacode/title40.1/chapter3/section40.1-51.2%3A2/"],
  ])("shows a public workplace safety filing route and source for %s: %s", async (lang, name, period, agency, trigger, source) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [period, agency, trigger]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getAllByRole("link").map((link) => link.getAttribute("href"))).toContain(source);
  });

  it.each([
    ["en", "Washington, United States", "6 months", "90 days", /public employees covered by chapter 41\.56 RCW/, /may extend the time.*federal OSHA, generally within 30 calendar days/],
    ["es", "Washington, Estados Unidos", "6 meses", "90 días", /empleados públicos cubiertos por el capítulo 41\.56 del RCW/, /puede ampliar el plazo.*OSHA federal conforme a la Sección 11\(c\), por lo general dentro de 30 días calendario/],
  ])("shows Washington's filing periods and qualifications in %s", async (lang, name, ulp, safety, coverage, extension) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, coverage, extension]) expect(rules.getByText(label)).toBeVisible();
    expect(disclosure.querySelector('a[href="https://app.leg.wa.gov/RCW/default.aspx?cite=41.56.051"]')).not.toBeNull();
    expect(disclosure.querySelector('a[href="https://app.leg.wa.gov/RCW/default.aspx?cite=49.17.160"]')).not.toBeNull();
  });

  it.each([
    ["en", "Wisconsin, United States", "1 year", "30 days", /from the date of the alleged act or practice/, /from when you learned of the discrimination or discharge/],
    ["es", "Wisconsin, Estados Unidos", "1 año", "30 días", /desde la fecha del presunto acto o práctica/, /desde que te enteraste de la discriminación o del despido/],
  ])("shows Wisconsin's filing agencies and what starts each period in %s", async (lang, name, ulp, safety, ulpTrigger, safetyTrigger) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpTrigger, safetyTrigger]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("Wisconsin Employment Relations Commission (WERC)")).toBeVisible();
    expect(rules.getByText("Wisconsin Department of Workforce Development (Equal Rights Division)")).toBeVisible();
    for (const path of ["111/i/07/14", "101/i/055/8"]) {
      expect(disclosure.querySelector(`a[href="https://docs.legis.wisconsin.gov/statutes/statutes/${path}"]`)).not.toBeNull();
    }
  });

  it.each([
    ["en", "Vermont, United States", "6 months", "30 days", /State Employees Labor Relations Act.*serve a copy.*from discharge/, /Commissioner of Labor or a designee.*day after your employer tells you about the decision/],
    ["es", "Vermont, Estados Unidos", "6 meses", "30 días", /Ley de Relaciones Laborales de Empleados del Estado.*entrega una copia.*desde la baja/, /autoridad laboral de Vermont o la persona que designe.*día siguiente a aquel en que tu empleador te comunica la decisión/],
  ])("shows Vermont's filing periods, service rule and safety filing route in %s", async (lang, name, ulp, safety, ulpRule, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("Vermont Labor Relations Board")).toBeVisible();
    expect(rules.getByText("Vermont Department of Labor")).toBeVisible();
    for (const path of ["03/027/00965", "03/027/00921", "21/003/00231", "21/003/00203"]) {
      expect(disclosure.querySelector(`a[href="https://legislature.vermont.gov/statutes/section/${path}"]`)).not.toBeNull();
    }
  });

  it.each([
    ["en", "Kansas, United States", "90 days", "Kansas State Civil Service Board", /permanent classified state employees.*within 90 days after the alleged disciplinary action.*warning of possible dismissal.*federal OSHA under Section 11\(c\)/i],
    ["es", "Kansas, Estados Unidos", "90 días", "Kansas State Civil Service Board", /permanente del servicio clasificado.*90 días siguientes a la presunta medida disciplinaria.*advertencia de posible despido.*OSHA federal conforme a la Sección 11\(c\)/i],
    ["en", "South Carolina, United States", "1 year", "South Carolina Court of Common Pleas", /exhaust available grievance or administrative remedies.*1 year from when the claim arises.*private-sector workers can file a different state complaint with SC OSHA, generally within 30 days.*federal OSHA under Section 11\(c\)/i],
    ["es", "South Carolina, Estados Unidos", "1 año", "South Carolina Court of Common Pleas", /agota los trámites de queja o recursos administrativos disponibles.*1 año desde que nace el derecho a demandar.*sector privado que cubre la ley puede presentar una denuncia estatal distinta ante SC OSHA, por lo general dentro de los 30 días.*OSHA federal conforme a la Sección 11\(c\)/i],
    ["en", "Texas, United States", "90 days", "Employing Texas state or local agency (grievance or appeal)", /Start the applicable grievance or appeal.*reasonable diligence.*decision to fire you is final, start the process promptly; don’t wait for your last day.*federal OSHA under Section 11\(c\)/i],
    ["es", "Texas, Estados Unidos", "90 días", "Employing Texas state or local agency (grievance or appeal)", /Inicia la queja o apelación correspondiente.*diligencia razonable.*inicia el trámite cuanto antes; no esperes hasta tu último día de trabajo.*OSHA federal conforme a la Sección 11\(c\)/i],
  ])("shows the public employee retaliation filing step in %s for %s", async (lang, name, period, agency, filingRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [period, agency, filingRule]) expect(rules.getByText(label)).toBeVisible();
    if (name.startsWith("Kansas,")) {
      expect(rules.getByText("Kansas Public Employee Relations Board")).toBeVisible();
      expect(rules.getByText(lang === "es" ? "6 meses" : "6 months")).toBeVisible();
      expect(rules.getByText(lang === "es" ? /la junta debe notificar/i : /the board must serve/i)).toBeVisible();
    }
  });

  it.each([
    ["en", "Oregon, United States", "180 days", "1 year", /occurrence of the unfair labor practice/, /reasonable cause to believe retaliation occurred.*federal OSHA, generally within 30 calendar days/],
    ["es", "Oregon, Estados Unidos", "180 días", "1 año", /ocurrió la práctica laboral injusta/, /motivos razonables para creer que ocurrió la represalia.*OSHA federal conforme a la Sección 11\(c\), por lo general dentro de 30 días calendario/],
  ])("shows Oregon's filing periods and what starts each period in %s", async (lang, name, ulp, safety, ulpTrigger, safetyTrigger) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpTrigger, safetyTrigger]) expect(rules.getByText(label)).toBeVisible();
    expect(disclosure.querySelector('a[href="https://www.oregonlegislature.gov/bills_laws/ors/ors243.html"]')).not.toBeNull();
    expect(disclosure.querySelector('a[href="https://www.oregonlegislature.gov/bills_laws/ors/ors654.html"]')).not.toBeNull();
  });

  it.each([
    ["en", "Iowa, United States", "90 days", "30 days", /public-sector collective bargaining law.*serve a copy.*alleged violation/i, /labor commissioner or a designee.*day after your employer tells you about the decision/i],
    ["es", "Iowa, Estados Unidos", "90 días", "30 días", /negociación colectiva del sector público.*entrega una copia.*presunta infracción/i, /autoridad laboral de Iowa o la persona que designe.*día siguiente a aquel en que tu empleador te comunica la decisión/i],
  ])("shows Iowa's filing periods, service requirement and safety complaint route in %s", async (lang, name, ulp, safety, ulpRule, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("Iowa Employment Appeal Board")).toBeVisible();
    expect(rules.getByText("Iowa OSHA (IOSHA)")).toBeVisible();
    for (const section of ["20.11", "20.3", "88.9", "88.3"]) {
      expect(disclosure.querySelector(`a[href="https://www.legis.iowa.gov/docs/code/${section}.pdf"]`)).not.toBeNull();
    }
    expect(disclosure.querySelector('a[href="https://dial.iowa.gov/iosha/whistleblower-protection"]')).not.toBeNull();
  });

  it.each([
    ["en", "Delaware, United States", "180 days", "3 years", /when the alleged unfair labor practice occurred/i, /Whistleblowers’ Protection Act covers you.*3 years from the alleged violation.*federal OSHA under Section 11\(c\)/i, "Delaware Public Employment Relations Board (PERB)", "Delaware Superior Court", "https://delcode.delaware.gov/title19/c013/index.html#1308", "https://delcode.delaware.gov/title19/c017/index.html#1704"],
    ["es", "Delaware, Estados Unidos", "180 días", "3 años", /desde que ocurrió la presunta práctica laboral injusta/i, /te cubre la Ley de Protección de Denunciantes.*3 años desde la presunta infracción.*OSHA federal conforme a la Sección 11\(c\)/i, "Delaware Public Employment Relations Board (PERB)", "Delaware Superior Court", "https://delcode.delaware.gov/title19/c013/index.html#1308", "https://delcode.delaware.gov/title19/c017/index.html#1704"],
    ["en", "Florida, United States", "6 months", "60 days", /Armed Forces prevented filing.*from discharge from service/i, /within 60 days after the prohibited personnel action.*Local public employees have separate procedures.*federal OSHA under Section 11\(c\)/i, "Florida Public Employees Relations Commission (PERC)", "Florida Office of the Chief Inspector General or Florida Commission on Human Relations", "https://www.flsenate.gov/Laws/Statutes/2026/447.503", "https://www.flsenate.gov/Laws/Statutes/2026/112.31895"],
    ["es", "Florida, Estados Unidos", "6 meses", "60 días", /Fuerzas Armadas te impidió.*desde la fecha de baja/i, /60 días siguientes a la medida de personal prohibida.*gobiernos locales tiene procedimientos distintos.*OSHA federal conforme a la Sección 11\(c\)/i, "Florida Public Employees Relations Commission (PERC)", "Florida Office of the Chief Inspector General or Florida Commission on Human Relations", "https://www.flsenate.gov/Laws/Statutes/2026/447.503", "https://www.flsenate.gov/Laws/Statutes/2026/112.31895"],
    ["en", "Pennsylvania, United States", "4 months", "180 days", /did not know and could not reasonably have known/i, /qualifying private employer.*180 days from the alleged violation.*Notice of a final firing decision can start the period before your last day.*federal OSHA under Section 11\(c\)/i, "Pennsylvania Labor Relations Board (PLRB)", "Pennsylvania court with jurisdiction", "https://www.pa.gov/content/dam/copapwp-pagov/en/dli/documents/documents/regulations/lmc/a-195.pdf#page=10", "https://www.govinfo.gov/content/pkg/USCOURTS-paed-2_24-cv-03192/pdf/USCOURTS-paed-2_24-cv-03192-0.pdf#page=11"],
    ["es", "Pennsylvania, Estados Unidos", "4 meses", "180 días", /desconocías y no podías razonablemente conocer/i, /empleador privado que reúne los requisitos.*180 días desde la presunta infracción.*antes de tu último día de trabajo.*OSHA federal conforme a la Sección 11\(c\)/i, "Pennsylvania Labor Relations Board (PLRB)", "Pennsylvania court with jurisdiction", "https://www.pa.gov/content/dam/copapwp-pagov/en/dli/documents/documents/regulations/lmc/a-195.pdf#page=10", "https://www.govinfo.gov/content/pkg/USCOURTS-paed-2_24-cv-03192/pdf/USCOURTS-paed-2_24-cv-03192-0.pdf#page=11"],
  ])("shows source-linked deadlines and routes for %s: %s", async (lang, name, ulp, safety, ulpRule, safetyRule, ulpAgency, safetyAgency, ulpUrl, safetyUrl) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule, ulpAgency, safetyAgency]) {
      expect(rules.getByText(label)).toBeVisible();
    }
    const links = rules.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links).toEqual(expect.arrayContaining([ulpUrl, safetyUrl]));
  });

  it.each([
    ["en", "Minnesota, United States", "6 months", "30 days", /covered by Minnesota’s public-sector labor relations law/, /within 30 days of the adverse action or of being notified of it/],
    ["es", "Minnesota, Estados Unidos", "6 meses", "30 días", /cubierto por la ley de relaciones laborales del sector público de Minnesota/, /a la medida en tu contra o a la fecha en que te informaron de ella/],
  ])("shows Minnesota's filing periods and who they apply to in %s", async (lang, name, ulp, safety, coverage, trigger) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, coverage, trigger]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("Minnesota Public Employment Relations Board (PERB)")).toBeVisible();
    expect(rules.getByText("Minnesota Department of Labor and Industry (DLI)")).toBeVisible();
    expect(disclosure.querySelector('a[href="https://www.revisor.mn.gov/statutes/cite/179A.13#stat.179A.13.1"]')).not.toBeNull();
    expect(disclosure.querySelector('a[href="https://www.revisor.mn.gov/statutes/cite/182.669#stat.182.669.1"]')).not.toBeNull();
  });

  it.each([
    ["en", "New Hampshire, United States", "6 months", "3 years", /when the alleged practice occurred.*give the other party a copy when you file/i, /whistleblower law covers you.*3 years from the alleged violation.*separate Department of Labor hearing.*federal OSHA under Section 11\(c\)/i],
    ["es", "New Hampshire, Estados Unidos", "6 meses", "3 años", /desde que ocurrió la presunta práctica.*entrega una copia a la otra parte al presentarla/i, /te cubre la ley de protección de denunciantes.*3 años desde la presunta infracción.*audiencia separada ante el Departamento de Trabajo.*OSHA federal conforme a la Sección 11\(c\)/i],
  ])("shows New Hampshire's filing periods and distinguishes the civil safety retaliation route in %s", async (lang, name, ulp, safety, ulpRule, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("New Hampshire Public Employee Labor Relations Board (PELRB)")).toBeVisible();
    expect(rules.getByText("New Hampshire Superior Court")).toBeVisible();
    const links = rules.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links).toEqual(expect.arrayContaining([
      "https://www.gc.nh.gov/rsa/html/XXIII/273-A/273-A-6.htm",
      "https://www.gc.nh.gov/rules/state_agencies/pub100-300.html",
      "https://www.gc.nh.gov/rsa/html/XXIII/275-E/275-E-2.htm",
      "https://www.gc.nh.gov/rsa/html/XXIII/275-E/275-E-4.htm",
    ]));
  });

  it.each([
    ["en", "Arkansas, United States", "180 days", "Arkansas court with jurisdiction", /in good faith to an appropriate authority.*180 calendar days from the alleged violation.*federal OSHA under Section 11\(c\)/i, "https://www.govinfo.gov/content/pkg/USCOURTS-ared-4_23-cv-00064/pdf/USCOURTS-ared-4_23-cv-00064-0.pdf#page=8"],
    ["es", "Arkansas, Estados Unidos", "180 días", "Arkansas court with jurisdiction", /de buena fe una infracción.*180 días calendario desde la presunta infracción.*OSHA federal conforme a la Sección 11\(c\)/i, "https://www.govinfo.gov/content/pkg/USCOURTS-ared-4_23-cv-00064/pdf/USCOURTS-ared-4_23-cv-00064-0.pdf#page=8"],
    ["en", "Georgia, United States", "1 year", "Georgia Superior Court", /one year after you discovered.*three years after it occurred, whichever is earlier.*federal OSHA under Section 11\(c\)/i, "https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t45-%28v33%29-2016-pdf.pdf#page=6"],
    ["es", "Georgia, Estados Unidos", "1 año", "Georgia Superior Court", /un año después de que descubras.*tres años después.*lo que suceda primero.*OSHA federal conforme a la Sección 11\(c\)/i, "https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t45-%28v33%29-2016-pdf.pdf#page=6"],
    ["en", "West Virginia, United States", "2 years", "West Virginia court with jurisdiction", /at least 35% of its funding.*2 years from the alleged violation.*civil service grievance can have a much shorter deadline.*federal OSHA under Section 11\(c\)/i, "https://code.wvlegislature.gov/6C-1-4/"],
    ["es", "West Virginia, Estados Unidos", "2 años", "West Virginia court with jurisdiction", /al menos el 35 % de su financiamiento.*2 años desde la presunta infracción.*queja del servicio civil puede tener un plazo mucho más corto.*OSHA federal conforme a la Sección 11\(c\)/i, "https://code.wvlegislature.gov/6C-1-4/"],
  ])("shows a public whistleblower civil filing route for %s: %s", async (lang, name, period, court, trigger, source) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [period, court, trigger]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getAllByRole("link").map((link) => link.getAttribute("href"))).toContain(source);
  });

  it.each([
    ["en", "New Jersey, United States", "6 months", "180 days", /public-sector labor relations law.*no longer prevented from filing/i, /public employees covered.*first learned of the alleged retaliation or when you reasonably should have known about it, whichever came first.*federal OSHA under Section 11\(c\)/i],
    ["es", "New Jersey, Estados Unidos", "6 meses", "180 días", /relaciones laborales del sector público.*terminó el impedimento/i, /personal del sector público.*te enteraste por primera vez de la presunta represalia o desde que razonablemente debiste haberte enterado, lo que haya ocurrido primero.*OSHA federal conforme a la Sección 11\(c\)/i],
  ])("shows New Jersey's filing periods, exception and safety-retaliation trigger in %s", async (lang, name, ulp, safety, ulpRule, safetyRule) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [ulp, safety, ulpRule, safetyRule]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText("New Jersey Public Employment Relations Commission (PERC)")).toBeVisible();
    expect(rules.getByText("New Jersey Department of Labor and Workforce Development (PEOSH)")).toBeVisible();
    for (const page of [7, 5]) {
      expect(disclosure.querySelector(`a[href="https://www.nj.gov/perc/documents/Chapter%2013A.pdf?ver=20220404#page=${page}"]`)).not.toBeNull();
    }
    for (const section of [45, 27]) {
      expect(disclosure.querySelector(`a[href="https://www.nj.gov/labor/safetyandhealth/resources-support/laws-regulations/peoshact.shtml#6A-${section}"]`)).not.toBeNull();
    }
  });

  it.each([
    ["en", "North Dakota, United States", "300 days", /Department complaint is optional.*within 300 days after the alleged wrongful act.*federal OSHA under Section 11\(c\)/i, "North Dakota Department of Labor and Human Rights", "https://ndlegis.gov/cencode/t34c01.pdf#page=4"],
    ["es", "North Dakota, Estados Unidos", "300 días", /denuncia ante el Departamento es opcional.*300 días siguientes al presunto acto indebido.*OSHA federal conforme a la Sección 11\(c\)/i, "North Dakota Department of Labor and Human Rights", "https://ndlegis.gov/cencode/t34c01.pdf#page=4"],
    ["en", "South Dakota, United States", "60 days", /from the alleged unfair labor practice or from when you should have known/i, "South Dakota Department of Labor and Regulation", "https://sdlegislature.gov/api/Statutes/3-18.html?all=true"],
    ["es", "South Dakota, Estados Unidos", "60 días", /desde la presunta práctica laboral injusta o desde cuando debiste enterarte/i, "South Dakota Department of Labor and Regulation", "https://sdlegislature.gov/api/Statutes/3-18.html?all=true"],
    ["en", "Wyoming, United States", "30 days", /covered worker in the private sector or in state or local government.*file a complaint with Wyoming OSHA/i, "Wyoming Department of Workforce Services (Wyoming OSHA)", "https://dws.wyo.gov/dws-division/osha/workplace-safety-complaints/"],
    ["es", "Wyoming, Estados Unidos", "30 días", /personal del sector privado o de un gobierno estatal o local.*presenta una denuncia ante Wyoming OSHA/i, "Wyoming Department of Workforce Services (Wyoming OSHA)", "https://dws.wyo.gov/dws-division/osha/workplace-safety-complaints/"],
  ])("shows the verified state filing window for %s: %s", async (lang, name, period, guidance, agency, source) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [period, guidance]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText(agency, { selector: "span" })).toBeVisible();
    expect(rules.getAllByRole("link").map((link) => link.getAttribute("href"))).toContain(source);
  });

  it("puts a resolvable source line on every agency, deadline, situation and concept", async () => {
    const { container } = renderLibrary({ onAskSteward: vi.fn() });
    await screen.findByRole("heading", { name: "Laws and agencies" });
    const cards = container.querySelectorAll(".rights-library__agency");
    expect(cards).toHaveLength(agencies.agencies.length);
    const deadlines = container.querySelectorAll(".rights-library__deadline");
    expect(deadlines).toHaveLength(agencies.agencies.flatMap((agency) => agency.deadlines).length);
    for (const item of cards) {
      expect(item.querySelector(":scope > .rights-library__agency-body > .source-line"), item.textContent.slice(0, 60)).not.toBeNull();
    }
    for (const item of deadlines) {
      expect(item.querySelector(":scope > .source-line"), item.textContent.slice(0, 60)).not.toBeNull();
    }
    for (const item of container.querySelectorAll(".rights-library__situations > li, .rights-library__concepts > li")) {
      expect(item.querySelector(".source-line")).not.toBeNull();
    }
    expect(container.querySelector(".source-line--missing")).toBeNull();
    const dlr = within(container.querySelector("#rights-agency-ma-dlr"));
    expect(dlr.getByText("within six months")).toBeInTheDocument();
    expect(dlr.getByText("456 CMR 15.04 (Six-month Limitation)")).toBeInTheDocument();
  });

  // BUG-UG-RIGHTS-PAGE-RENDERS-WHOLE-LIBRARY-20261106: every agency
  // and concept opened in full made the page about 14,600 px tall. Each card
  // now starts collapsed to its name, and every entry stays one tap away.
  it.each([
    ["en", "Alabama, United States", "2 years", /under oath or by affidavit to a public body.*2 years from the alleged violation.*Montgomery County.*federal OSHA under Section 11\(c\)/i, "Alabama state court", "https://alison.legislature.state.al.us/code-of-alabama?section=36-26A-4"],
    ["es", "Alabama, Estados Unidos", "2 años", /bajo juramento o mediante una declaración jurada.*2 años desde la presunta infracción.*condado de Montgomery.*OSHA federal conforme a la Sección 11\(c\)/i, "Alabama state court", "https://alison.legislature.state.al.us/code-of-alabama?section=36-26A-4"],
    ["en", "Louisiana, United States", "2 years", /after telling your employer.*effective July 1, 2024.*2 years from the injury or harm.*final firing notice can start the period.*federal OSHA under Section 11\(c\)/i, "Louisiana district court", "https://www.legis.la.gov/legis/Law.aspx?d=1386443"],
    ["es", "Louisiana, Estados Unidos", "2 años", /después de avisar a tu empleador.*desde el 1 de julio de 2024.*2 años desde que sufriste el daño.*antes de tu último día de trabajo.*OSHA federal conforme a la Sección 11\(c\)/i, "Louisiana district court", "https://www.legis.la.gov/legis/Law.aspx?d=1386443"],
    ["en", "Mississippi, United States", "15 days", /within 15 days after you receive the applicable written notice.*first verifiable delivery attempt.*7 working days after you learn of the issue/i, "Mississippi Employee Appeals Board", "https://www.mspb.ms.gov/sites/mspb/files/MSPB_File/Resources%20for%20HR/Policies/FY%202027%20Policies/FY%202027%20State%20Employee%20Handbook%20effective%207.1.26%20for%20web.pdf#page=54"],
    ["es", "Mississippi, Estados Unidos", "15 días", /15 días siguientes a la fecha en que recibas la notificación escrita.*primer intento de entrega verificable.*7 días laborables siguientes al día en que te enteres/i, "Mississippi Employee Appeals Board", "https://www.mspb.ms.gov/sites/mspb/files/MSPB_File/Resources%20for%20HR/Policies/FY%202027%20Policies/FY%202027%20State%20Employee%20Handbook%20effective%207.1.26%20for%20web.pdf#page=54"],
  ])("shows the public employee whistleblower route for %s: %s", async (lang, name, period, guidance, agency, source) => {
    renderRights({ on: true, lang });
    const disclosure = (await screen.findByText(name)).closest("details");
    await setDisclosureOpen(disclosure, true);
    const rules = within(disclosure);
    for (const label of [period, guidance]) expect(rules.getByText(label)).toBeVisible();
    expect(rules.getByText(agency, { selector: "span" })).toBeVisible();
    expect(rules.getAllByRole("link").map((link) => link.getAttribute("href"))).toContain(source);
  });

  it("opens with every agency and concept collapsed to its name and every entry reachable", async () => {
    const { container } = renderLibrary();
    await screen.findByRole("heading", { name: "Laws and agencies" });
    const cards = [...container.querySelectorAll(".rights-library__agency")];
    expect(cards).toHaveLength(agencies.agencies.length);
    for (const [index, card] of cards.entries()) {
      const agency = agencies.agencies[index];
      expect(card.tagName).toBe("DETAILS");
      expect(card.open).toBe(false);
      const name = `${agency.name}${agency.abbreviation ? ` (${agency.abbreviation})` : ""}`;
      expect(card.querySelector(":scope > summary").textContent).toBe(name);
      expect(within(card.querySelector(":scope > summary")).getByRole("heading", { level: 4, name })).toBeInTheDocument();
      // The deadlines and contacts sit inside the disclosure, not beside it.
      expect(card.querySelector(":scope > .rights-library__agency-body .rights-library__deadlines, :scope > .rights-library__agency-body p")).not.toBeNull();
    }
    const concepts = [...container.querySelectorAll(".rights-library__concepts > li > details")];
    expect(concepts).toHaveLength(agencies.concepts.length);
    for (const [index, concept] of concepts.entries()) {
      expect(concept.open).toBe(false);
      expect(concept.querySelector(":scope > summary").textContent).toBe(agencies.concepts[index].name);
      expect(concept.querySelector(":scope > p").textContent).toBe(agencies.concepts[index].summary);
    }
    await setDisclosureOpen(cards[0], true);
    expect(cards[0].open).toBe(true);
  });

  it.each(["en", "es"])("shows how long somebody has on every situation card in the reader's language: %s", async (lang) => {
    const { container } = renderRights({ on: true, lang });
    await screen.findByText(agencies.scenarios[0][lang === "es" ? "urgency_text_es" : "urgency_text"]);
    const lines = [...container.querySelectorAll(".rights-library__situations .rights-library__urgency")];
    // A link in the line shows its name, not its address.
    const shown = (text) => text.replace(/\[([^\]]+)\]\(https:[^)]+\)/g, "$1");
    expect(lines.map((line) => line.textContent)).toEqual(agencies.scenarios.map((row) => shown(lang === "es" ? row.urgency_text_es : row.urgency_text)));
    expect(new Set(lines.map((line) => line.lang))).toEqual(new Set([lang]));
  });

  it.each([
    ["en", "Generally from the date of the discrimination, or the date a personnel action took effect.", "Federal employees: ask your agency's EEO office for counseling now."],
    ["es", "Por lo general, desde la fecha de la discriminación o desde la fecha en que entró en vigor una medida de personal.", "Personal federal: solicita asesoramiento ahora en la oficina de EEO de tu agencia."],
  ])("shows a federal or postal worker the 45 days, when they start and where to go: %s (#15633)", async (lang, trigger, now) => {
    const { container } = renderRights({ on: true, lang });
    await screen.findAllByText(agencies.scenarios[0][lang === "es" ? "title_es" : "title"]);
    const row = container.querySelector("#rights-deadline-eeoc-federal-counselor");
    expect(within(row).getByText(trigger)).toHaveAttribute("lang", lang);
    expect(row.querySelector("blockquote")).toHaveTextContent("Generally, you must contact the EEO Counselor within 45 days from the day the discrimination occurred.");
    const line = [...container.querySelectorAll(".rights-library__urgency")].find((item) => item.textContent.includes(now));
    expect(line).toHaveAttribute("lang", lang);

  });

  it.each([
    ["en", "Federal employees and applicants: contact your own agency's EEO office, not this number. For non-federal charges", "Online: non-federal charge, or federal hearing or appeal"],
    ["es", "Personal federal y solicitantes de empleo federal: comuníquense con la oficina de EEO de su agencia, no con este número. Para cargos no federales", "En línea: cargo no federal, o audiencia o apelación federal"],
  ])("says beside the EEOC's number and portal whom they are for, seen and read aloud: %s (#15633)", async (lang, phone, portal) => {
    const { container } = renderRights({ on: true, lang });
    await screen.findAllByText(agencies.scenarios[0][lang === "es" ? "title_es" : "title"]);
    const contact = container.querySelector("#rights-agency-eeoc .rights-library__contact");
    for (const [value, label, shown] of [["1-800-669-4000", phone, `${phone}: 1-800-669-4000`], ["https://publicportal.eeoc.gov/Portal/Login.aspx", portal, `${portal}: https://publicportal.eeoc.gov/Portal/Login.aspx`]]) {
      // Only the number or address is the link. Its name goes on with the label, so a list of links has the warning too.
      const link = within(contact).getByRole("link", { name: `${value}. ${label}`, hidden: true });
      expect(link.textContent).toBe(value);
      expect(link).not.toHaveAttribute("aria-describedby");
      expect(link.closest("li").textContent).toBe(shown);
      expect(within(contact).getByText(label)).toHaveAttribute("lang", lang);
    }
    // A plain label stays as it was, here and at every other agency.
    for (const link of container.querySelectorAll(".rights-library__contact a")) if (!contact.contains(link)) expect(link).not.toHaveAttribute("aria-label");
    expect(within(contact).getByRole("link", { name: "https://www.eeoc.gov/filing-charge-discrimination", hidden: true }).closest("li").textContent).toBe("Website: https://www.eeoc.gov/filing-charge-discrimination");
  });

  it.each([
    ["en", "Note from the Union Ground library", "by mail", "A call to the EEOC does not start USPS counseling.", "within 45 calendar days, generally"],
    ["es", "Nota de la biblioteca de Union Ground", "por correo", "Una llamada a la EEOC no inicia el asesoramiento de USPS.", "por lo general, dentro de 45 días calendario"],
  ])("tells a Postal Service worker how to keep the deadline on the situation, beside the deadline and before the EEOC's page: %s (#15633)", async (lang, title, mail, call, days) => {
    const { container } = renderRights({ on: true, lang });
    await screen.findAllByText(agencies.scenarios[0][lang === "es" ? "title_es" : "title"]);
    const eeoc = container.querySelector("#rights-agency-eeoc");
    await setDisclosureOpen(eeoc.querySelector(".rights-library__pages"), true);
    await waitFor(() => expect(container.querySelector("#rights-doc-08-eeoc-federal-sector")).not.toBeNull());
    const page = container.querySelector("#rights-doc-08-eeoc-federal-sector");
    const row = container.querySelector("#rights-deadline-eeoc-federal-counselor");
    const line = [...container.querySelectorAll(".rights-library__urgency")].find((item) => item.textContent.includes("USPS"));
    const notes = [row, page].map((place) => within(place).getByRole("complementary", { name: title, hidden: true }));
    for (const place of [line, ...notes]) {
      expect(place).toHaveAttribute("lang", lang);
      expect(place).toHaveTextContent(call);
      expect(place.textContent).not.toMatch(/\]\(|https:/);
      expect(within(place).getByRole("link", { name: "USPS EEO efile", hidden: true })).toHaveAttribute("href", "https://efile.usps.com/efile/login");
      expect(within(place).getByRole("link", { name: mail, hidden: true })).toHaveAttribute("href", "https://about.usps.com/publications/pub133/pub133_010.htm");
    }
    // Our words stand outside the agency's: beside its quote, and before its page, which stays as it was.
    const [beside, before] = notes;
    expect(row.querySelector("blockquote").contains(beside)).toBe(false);
    expect(row.querySelector("blockquote").textContent).toBe("Generally, you must contact the EEO Counselor within 45 days from the day the discrimination occurred.");
    expect(before).toHaveTextContent(days);
    const body = page.querySelector(".rights-library__doc");
    expect(before.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(body.textContent).not.toMatch(/USPS|Postal/);
    expect(body).toHaveTextContent("You can contact an EEO Counselor by calling the office responsible for the agency's EEO complaints program.");
  });

  it.each([["en", "Open the guides", "table"], ["es", "Abrir las guías", "tabla"]])("makes a guide table a named stop for the keyboard only while it scrolls sideways: %s (#15633)", async (lang, guides, table) => {
    // jsdom has no layout: the widths are given here, and a resize is what the observer reports.
    let wide = false;
    const observers = new Set();
    vi.stubGlobal("ResizeObserver", class { constructor(call) { this.call = call; this.seen = []; observers.add(this); } observe(node) { this.seen.push(node); } disconnect() { observers.delete(this); } });
    const box = (node) => node.classList.contains("rights-library__table");
    vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function width() { return box(this) ? 300 : 0; });
    vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(function width() { return box(this) ? (wide ? 420 : 300) : 0; });
    const resize = () => act(() => { for (const observer of observers) if (observer.seen.some(box)) observer.call([]); });
    try {
      const { container } = renderLibrary({ lang });
      await screen.findAllByText(agencies.scenarios[0][lang === "es" ? "title_es" : "title"]);
      await setDisclosureOpen(screen.getByText(guides).closest("details"), true);
      await waitFor(() => expect(container.querySelector("#rights-doc-worker-guide")).not.toBeNull());
      const boxes = [...container.querySelectorAll("#rights-doc-worker-guide .rights-library__table")];
      expect(boxes).toHaveLength(2);
      // A table that fits is no stop and no region.
      for (const node of boxes) { expect(node).not.toHaveAttribute("tabindex"); expect(node).not.toHaveAttribute("role"); expect(node).not.toHaveAttribute("aria-label"); }
      wide = true; resize();
      for (const node of boxes) {
        expect(node).toHaveAttribute("tabindex", "0");
        expect(node).toHaveAttribute("role", "region");
        expect(node.getAttribute("aria-label")).toMatch(new RegExp(`^[^#*\\[]{3,}, ${table}$`));
      }
      // One table without a link, reached all the same.
      const plain = boxes.find((node) => !node.querySelector("a"));
      plain.focus();
      expect(document.activeElement).toBe(plain);
      wide = false; resize();
      for (const node of boxes) expect(node).not.toHaveAttribute("tabindex");
    } finally { vi.restoreAllMocks(); vi.unstubAllGlobals(); }
  });

  it.each(["en", "es"])("shows every situation card's title and first paragraph in the reader's language: %s", async (lang) => {
    const { container } = renderRights({ on: true, lang });
    await screen.findByText(agencies.scenarios[0][lang === "es" ? "urgency_text_es" : "urgency_text"]);
    const cards = [...container.querySelectorAll(".rights-library__situations > li > details")];
    expect(cards).toHaveLength(agencies.scenarios.length);
    for (const [index, card] of cards.entries()) {
      const row = agencies.scenarios[index];
      const [title, summary] = [card.querySelector(":scope > summary"), card.querySelector(":scope > p")];
      expect([title.textContent, summary.textContent]).toEqual(lang === "es" ? [row.title_es, row.summary_es] : [row.title, row.summary]);
      expect([title.lang, summary.lang]).toEqual([lang, lang]);
      if (lang === "es") for (const english of [row.title, row.summary, row.urgency_text]) expect(card.textContent).not.toContain(english);
    }
  });

  it("shows the retaliation summary in Spanish to a Spanish reader", async () => {
    const { container } = renderRights({ on: true, lang: "es" });
    await screen.findByText(agencies.scenarios[0].urgency_text_es);
    const row = agencies.concepts.find((concept) => concept.id === "anti-retaliation");
    const shown = [...container.querySelectorAll(".rights-library__concepts > li > details > p")].find((line) => line.textContent === row.summary_es);
    expect(shown?.lang).toBe("es");
  });

  it("opens the agency a situation names when the member follows its jump link", async () => {
    const { container } = renderLibrary();
    await screen.findByRole("heading", { name: "Laws and agencies" });
    const scenario = agencies.scenarios.find((item) => agencies.agencies.some((agency) => agency.id === item.primary_agency));
    const card = container.querySelector(`#rights-agency-${scenario.primary_agency}`);
    expect(card.open).toBe(false);
    const jump = container.querySelector(`.rights-library__situations a[href="#rights-agency-${scenario.primary_agency}"]`);
    fireEvent.click(jump);
    expect(card.open).toBe(true);
    // Only the named card opens; the rest of the library stays collapsed.
    expect([...container.querySelectorAll(".rights-library__agency")].filter((item) => item.open)).toEqual([card]);
  });

  it("states that it is general information and routes to a committee contact", async () => {
    const onAskSteward = vi.fn();
    renderLibrary({ onAskSteward });
    expect(await screen.findByText("General information, not legal advice")).toBeInTheDocument();
    expect(screen.getByText(agencies.disclaimer)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Talk to your committee contact" }));
    expect(onAskSteward).toHaveBeenCalledTimes(1);
  });

  it("loads the documents file only when the member opens agency pages or the guides", async () => {
    const { container, loadAgencies, loadDocuments } = renderLibrary();
    await screen.findByRole("heading", { name: "Laws and agencies" });
    expect(loadAgencies).toHaveBeenCalledTimes(1);
    expect(loadDocuments).not.toHaveBeenCalled();
    const dlrPages = container.querySelector("#rights-agency-ma-dlr .rights-library__pages");
    await setDisclosureOpen(dlrPages, true);
    expect(loadDocuments).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(dlrPages.querySelectorAll(".rights-library__page")).toHaveLength(3));
    for (const page of dlrPages.querySelectorAll(".rights-library__page")) expect(page.querySelector(".source-line")).not.toBeNull();
    const guides = screen.getByText("Open the guides").closest("details");
    await setDisclosureOpen(guides, true);
    expect(loadDocuments).toHaveBeenCalledTimes(1);
    expect(within(guides).getByText("Organizing rights: a worker's guide", { selector: "summary" })).toBeInTheDocument();
    expect(guides.querySelectorAll(".source-line").length).toBeGreaterThanOrEqual(2);
    // The guides live on this page, so they carry no "Read the page" link back to it.
    expect(within(guides).queryByRole("link", { name: "Read the page" })).toBeNull();
    expect(within(dlrPages).getAllByRole("link", { name: "Read the page" })).toHaveLength(3);
  });

  it("renders the guides' tables as tables and titled links as links", async () => {
    const { container } = renderLibrary();
    await screen.findByRole("heading", { name: "Laws and agencies" });
    await setDisclosureOpen(screen.getByText("Open the guides").closest("details"), true);
    await waitFor(() => expect(container.querySelectorAll(".rights-library__table table").length).toBeGreaterThanOrEqual(2));
    const guide = container.querySelector("#rights-doc-worker-guide");
    expect(guide.querySelector("table thead th")).not.toBeNull();
    expect(guide.textContent).not.toMatch(/\|\s*-{3,}/);
    expect(markdownBlocks('See [the form](https://example.gov/f "Form title").')).toEqual([{ kind: "markdown", text: "See [the form](https://example.gov/f)." }]);
    expect(markdownBlocks("| a | b |\n|---|---|\n| 1 | 2 |")).toEqual([{ kind: "table", rows: [["a", "b"], ["1", "2"]] }]);
    expect(markdownBlocks("| lone |")).toEqual([{ kind: "markdown", text: "| lone |" }]);
    expect(guide.querySelector("ol li")).not.toBeNull();
    // A step after interleaved bullets keeps its source number.
    for (const item of guide.querySelectorAll("ol li")) expect(Number(item.getAttribute("value"))).toBeGreaterThan(0);
    expect([...guide.querySelectorAll("ol li")].some((item) => item.getAttribute("value") === "4")).toBe(true);
    expect(markdownBlocks("1. One\n- note\n2. Two")).toEqual([
      { kind: "ordered", items: [{ number: 1, text: "One" }] },
      { kind: "markdown", text: "- note" },
      { kind: "ordered", items: [{ number: 2, text: "Two" }] },
    ]);
    expect(markdownBlocks("Steps:\n1. File the charge.\n\n2) Serve it.\nDone.")).toEqual([
      { kind: "markdown", text: "Steps:" },
      { kind: "ordered", items: [{ number: 1, text: "File the charge." }, { number: 2, text: "Serve it." }] },
      { kind: "markdown", text: "Done." },
    ]);
  });

  it("never prints the source library's repository coordinates in a source line", async () => {
    const { container } = renderLibrary();
    await screen.findByRole("heading", { name: "Laws and agencies" });
    await setDisclosureOpen(screen.getByText("Open the guides").closest("details"), true);
    await waitFor(() => expect(container.querySelector("#rights-doc-worker-guide")).not.toBeNull());
    for (const details of container.querySelectorAll("details")) if (!details.open) await setDisclosureOpen(details, true);
    expect(container.querySelectorAll(".source-line").length).toBeGreaterThan(50);
    expect(container.textContent).not.toMatch(/solidground\//i);
    expect(forbiddenIdentityTokensIn(container.textContent)).toEqual([]);
  });

  // UX-UG-RIGHTS-LIBRARY-AGENCY-EXCERPT-DEADLINE-NOTE-20261022
  it("shows the library's own labelled note beside OSHA's verbatim excerpt, linking the corrected cards", async () => {
    const { container } = renderLibrary();
    await screen.findByRole("heading", { name: "Laws and agencies" });
    const oshaPages = container.querySelector("#rights-agency-osha .rights-library__pages");
    await setDisclosureOpen(oshaPages, true);
    await waitFor(() => expect(container.querySelector("#rights-doc-10-osha")).not.toBeNull());
    const page = container.querySelector("#rights-doc-10-osha");
    const note = within(page).getByRole("complementary", { name: "Note from the Union Ground library" });
    expect(note).toHaveTextContent("This is OSHA's own page, shown as OSHA publishes it.");
    expect(note).toHaveTextContent("within 30 days of when you are told of the action");
    expect(note.querySelector(".source-line")).not.toBeNull();
    const links = within(note.querySelector("ul")).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["#rights-deadline-osha-whistleblower", "#rights-deadline-osha-safety-complaint"]);
    expect(links.map((link) => link.textContent)).toEqual([
      "Safety retaliation complaint to OSHA (OSH Act section 11(c))",
      "Limit on OSHA citations: six months after the violation",
    ]);
    for (const link of links) expect(container.querySelector(link.getAttribute("href"))).not.toBeNull();
    // The agency's own text is unchanged, and the note sits outside it.
    const body = page.querySelector(".rights-library__doc");
    expect(body).toHaveTextContent("Filing deadline is 30-180 days (deadlines vary with each statute)");
    expect(body.contains(note)).toBe(false);
    // Only the excerpt that needs it carries a note.
    expect(container.querySelectorAll("#rights-agency-osha .rights-library__note")).toHaveLength(1);
  });

  it("renders a mailbox split into an https link as plain text and keeps the verified mailbox on the card", async () => {
    expect(demoteMailboxLinks("email [box@](mailto:box@mass.gov) [mass.gov](https://www.mass.gov/box%40mass.gov) or [form](https://www.mass.gov/forms/x)"))
      .toBe("email [box@](mailto:box@mass.gov) mass.gov or [form](https://www.mass.gov/forms/x)");
    expect(demoteMailboxLinks(null)).toBe("");
    const { container } = renderLibrary();
    await screen.findByRole("heading", { name: "Laws and agencies" });
    await setDisclosureOpen(container.querySelector("#rights-agency-ma-dls .rights-library__pages"), true);
    await waitFor(() => expect(container.querySelector("#rights-doc-04-dls-report-public-worksite-accident")).not.toBeNull());
    const page = container.querySelector("#rights-doc-04-dls-report-public-worksite-accident");
    expect(page.querySelector('a[href*="%40"], a[href^="https://"][href*="@"]')).toBeNull();
    expect(page.querySelector(".rights-library__doc")).toHaveTextContent("safepublicworkplacemailbox@");
    expect(container.querySelector('#rights-agency-ma-dls a[href="mailto:safepublicworkplacemailbox@mass.gov"]')).not.toBeNull();
  });

  it("dials the base number and keeps an extension in the visible text", async () => {
    const { container } = renderLibrary();
    await screen.findByRole("heading", { name: "Laws and agencies" });
    const link = screen.getByRole("link", { name: "(508) 616-0461 ext. 1" });
    expect(link).toHaveAttribute("href", "tel:5086160461");
    for (const tel of container.querySelectorAll('a[href^="tel:"]')) expect(tel.getAttribute("href")).toMatch(/^tel:\+?\d{10,11}$/);
  });

  it("says so when the documents cannot load, and lets the member try again", async () => {
    const loadDocuments = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(documents);
    const { container } = renderLibrary({ loadDocuments });
    await screen.findByRole("heading", { name: "Laws and agencies" });
    const guides = container.querySelectorAll(".rights-library__pages");
    const last = guides[guides.length - 1];
    await setDisclosureOpen(last, true);
    await waitFor(() => expect(last.querySelector("[role=alert]")?.textContent).toBe("The library could not be loaded. Try again later or talk to your committee contact. Try again"));
    await setDisclosureOpen(last, false);
    await setDisclosureOpen(last, true);
    await waitFor(() => expect(loadDocuments).toHaveBeenCalledTimes(2));
    expect(await within(last).findByText("Committee cheat sheet", { selector: "summary" })).toBeInTheDocument();
  });

  // #9890 (W5-15 of #9459): the failures said so with no way to try again
  // short of closing the panel or reloading the page.

  it("offers Try again when the agencies cannot load, in English and Spanish, and reruns the read", async () => {
    const loadAgencies = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(agencies);
    renderLibrary({ loadAgencies });
    const alert = await screen.findByRole("alert");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Laws and agencies" })).toBeInTheDocument();
    expect(loadAgencies).toHaveBeenCalledTimes(2);
    renderLibrary({ lang: "es", loadAgencies: vi.fn().mockRejectedValue(new Error("offline")) });
    expect(await screen.findByRole("button", { name: "Intentar de nuevo" })).toBeInTheDocument();
  });

  it("starts one load per open, and a failed load keeps its alert until the member reopens", async () => {
    const loadDocuments = vi.fn().mockRejectedValue(new Error("offline"));
    const { container } = renderLibrary({ loadDocuments });
    await screen.findByRole("heading", { name: "Laws and agencies" });
    const guides = container.querySelectorAll(".rights-library__pages");
    const last = guides[guides.length - 1];
    await setDisclosureOpen(last, true);
    // A second toggle event used to start a second load after the failure.
    await settleQueuedTasks();
    expect(loadDocuments).toHaveBeenCalledTimes(1);
    expect(within(last).getByText(/^The library could not be loaded\./u)).toHaveAttribute("role", "alert");
  });

  it("refuses a file of the wrong shape and shows the failure", async () => {
    expect(() => assertAgencies({ ...agencies, schema: "other" })).toThrow(/refused/);
    expect(() => assertDocuments({ schema: documents.schema, documents: null, source_records: [] })).toThrow(/refused/);
    renderLibrary({ loadAgencies: vi.fn().mockRejectedValue(new Error("refused")) });
    expect(await screen.findByRole("alert")).toHaveTextContent("The library could not be loaded.");
  });

  it("keeps Spanish chrome and says the content is in English", async () => {
    renderLibrary({ lang: "es", onAskSteward: vi.fn() });
    expect(await screen.findByRole("heading", { name: "Leyes y agencias" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Habla con tu contacto del comité" })).toBeInTheDocument();
    expect(screen.getByText("Parte del contenido de esta biblioteca solo está disponible en inglés.")).toBeInTheDocument();
    // Spanish headings are not marked English; the English content is.
    expect(screen.getByRole("heading", { name: "Agencias" }).closest("[lang='en']")).toBeNull();
    expect(screen.getByText(agencies.disclaimer)).toHaveAttribute("lang", "en");
    expect(screen.getByRole("heading", { name: new RegExp(agencies.agencies[0].name) })).toHaveAttribute("lang", "en");
  });
});
