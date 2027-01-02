// #16176, website half: 203 of the 233 plain words measured for a member did not
// find their page ("emergency", "wages", "password"), because a page answered
// to its name only. The finite list, English and Spanish, with the page each
// word leads to, for a member and for every desk.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURE_SEARCH_TERMS } from "../apps/mobile/src/lib/hatFunctions.ts";
import { App, preloadSignedInShell } from "../src/App.jsx";
import { primeDemoData } from "../src/data/demoData.js";
import { matchingCommands, openCommandPalette } from "../src/lib/commandPalette.js";
import { FEATURE_SEARCH_WORDS, searchWordRank } from "../src/lib/featureSearchWords.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { FEATURE_GROUPS } from "../src/lib/mobileNav.js";
import { SHORTCUT_CATALOG } from "../src/lib/navigationPreferences.js";
import { visibleOrganizationWorkspaceLinks } from "../src/lib/organizationWorkspaceAccess.js";
import { buildSearchIndex, searchEntries } from "../src/lib/searchIndex.js";
import { buildSiteGuide, filterSiteGuideSections } from "../src/lib/siteGuide.js";
import { STAFF_ROLE_NAVIGATION, STAFF_SEARCH_PAGES, STAFF_TAB_PAGES, staffTabPagesFor, visibleStaffNavigation } from "../src/lib/staffNavigation.js";
import { SearchView } from "../src/views/SearchView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

await preloadSignedInShell();

const LANGS = ["en", "es"];
const MEMBER_WORDS = {
  "member-support": "emergency, emergency rights, urgent, urgent help, alert, safety, unsafe work, danger, accommodation, disability, hr, human resources, onboarding, new worker, mentor, mentoring, help, emergencia, emergencias, urgente, alerta, seguridad, trabajo inseguro, peligro, adaptaciones, discapacidad, rr. hh., recursos humanos, orientación, mentoría, ayuda",
  rights: "rights, law, legal, discipline, retaliation, harassment, weingarten, derechos, ley, leyes, disciplina, represalias, acoso",
  cases: "issue, issues, complaint, file an issue, grievance, asunto, asuntos, queja, quejas, reclamo, agravio, presentar un asunto",
  forms: "form, leave, family leave, medical leave, telework, paperwork, formulario, licencia, permiso, teletrabajo, papeleo",
  workload: "workload, hours, overtime, time log, horas, horas extra, sobretiempo, carga de trabajo",
  numbers: "reports, score, stats, participation, informes, puntuación, estadísticas, participación",
  pay: "pay, wage, wages, salary, back pay, pay scale, pago, salario, sueldo, sueldos, paga, tabla salarial",
  messages: "message, chat, inbox, talk to my committee member, mensaje, chatear, bandeja de entrada, conversación, hablar con mi miembro del comité",
  appointments: "appointment, book, meet with a committee member, cita, reservar, reunirme con mi miembro del comité",
  voting: "vote, election, elections, survey, ballot, votar, voto, elección, elecciones, encuesta, papeleta",
  rewards: "contributions, badges, contribuciones, insignias",
  voice: "complaint, concern, suggestion, idea, feedback, queja, inquietud, sugerencia, comentarios",
  qa: "question, ask, answers, pregunta, preguntar, respuestas",
  events: "event, calendar, meeting, meetings, rsvp, evento, calendario, reunión, reuniones",
  actions: "petition, rally, picket, protest, volunteer, petición, manifestación, piquete, protesta, voluntariado",
  hub: "documents, library, minutes, documentos, biblioteca, actas",
  "org-structure": "org chart, employer, organigrama, empleador",
  notifications: "notifications, alerts, reminders, notices, notificaciones, alertas, avisos, recordatorios",
  profile: "my details, seniority, shift bids, mis datos, antigüedad, pujas de turnos",
  settings: "password, language, theme, privacy, security, phone number, sign out, contraseña, idioma, tema, privacidad, seguridad, teléfono, cerrar sesión",
  "find-steward": "my committee member, my representative, union rep, mi representante",
};
const STAFF_WORDS = {
  steward: {
    steward: "issue work, casework, gestión de asuntos",
    "steward-messages": "worker messages, mensajes de los trabajadores",
    "steward-workload": "statistics, trends, estadísticas, tendencias",
    "steward-caseload": "issues, assigned to me, seniority, shift bids, quejas, asignados, antigüedad, turnos",
    "steward-requests": "help requests, representation, pedidos de ayuda, representación",
    "steward-appointments": "meetings, availability, reuniones, disponibilidad",
    "steward-broadcasts": "announcement, notice, anuncio, aviso",
    "steward-workplace-issues": "safety, hazard, seguridad, peligro",
    "steward-casework-hub": "bargaining, negotiation, open an issue, negociación, abrir un asunto",
    "steward-forms": "review a form, revisar un formulario",
    "steward-email-intake": "email, correo electrónico",
    campaigns: "ballot, poll, votación, sondeo",
    "events-desk": "meeting, calendar, reunión, calendario",
    coordination: "partnership, mou, alianza, convenio",
    "member-support": "emergency, emergencia",
  },
  coordinator: {
    coordinator: "issues, overdue, asuntos, vencidos",
    "coordinator-people": "organizing, contacts, organización, contactos",
    "coordinator-cases": "issues, assign, asuntos, asignar",
    "coordinator-deadlines": "due dates, overdue, vencimientos, vencidos",
    "chapter-notices": "announcement, anuncio",
  },
  advisor: {
    advisor: "campaign score, puntuación de la campaña",
    "advisor-roles": "permissions, permisos",
    "advisor-invite": "invite, add a worker, invitar, agregar un trabajador",
    pay: "wages, salario",
  },
  admin: {
    "admin-invitations": "invite, add a worker, invitar, agregar un trabajador",
    "admin-access": "roles, permissions, permisos",
    "admin-member-directory": "worker directory, directorio de trabajadores",
    "admin-events": "meeting, reunión",
    "admin-organization-audit": "audit, audit log, auditoría, registro de auditoría",
    "admin-organization": "subgroups, subgrupos",
    "admin-signin-recovery": "forgot password, locked out, contraseña",
    "admin-roster-import": "import, spreadsheet, importar",
    "admin-configuration": "settings, ajustes",
    integrations: "connections, conexiones",
    "organization-map": "org chart, employer, leaders, organigrama, empleador, dirigentes",
    analytics: "stats, statistics, reports, estadísticas, informes",
  },
  vp: {
    vp: "campaign score, puntuación de la campaña",
    "chapter-notices": "announcement, anuncio",
    "vp-invitations": "invite, invitar",
    "vp-attention": "overdue, vencidos",
  },
};
const split = (words) => words.split(",").map((word) => word.trim());
const rows = (table) => Object.entries(table).flatMap(([key, words]) => split(words).map((word) => [word, key]));
const plain = (word) => word.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const ONLY_SHORTCUTS = ["today", "find-steward", "compass"];
function memberFinds(query, lang) {
  const tr = (key, vars) => t(lang, key, vars);
  const commands = matchingCommands(SHORTCUT_CATALOG.map((item) => ({
    key: item.key, label: tr(item.labelKey), keywords: [item.key, ...(item.keywords ?? [])],
    searchKey: ONLY_SHORTCUTS.includes(item.key) ? item.key : undefined,
  })), query, searchWordRank).map((command) => command.key);
  const pages = (limitPerType) => searchEntries(buildSearchIndex({ member: { id: "m" } }, tr, { lang }), query, { limitPerType, pageWordRank: searchWordRank })
    .filter((group) => group.type === "page").flatMap((group) => group.items).map((item) => item.id.slice("page:".length));
  return { palette: [...new Set([...commands, ...pages(2)])], page: pages(5) };
}

// The rows App.jsx offers a hat with an organization-wide role.
function deskItems(hat) {
  const items = visibleOrganizationWorkspaceLinks(visibleStaffNavigation(STAFF_ROLE_NAVIGATION[hat]),
    { hat, roles: [hat], organizationRoles: [hat], workplaceIssues: true, coordinatorNotices: true }, hat);
  return [...items, ...staffTabPagesFor(items), ...(STAFF_SEARCH_PAGES[hat] ?? [])];
}
const deskFinds = (hat, query, lang, wordRank = searchWordRank) => matchingCommands(deskItems(hat).map((item) => ({
  key: item.key, label: t(lang, item.labelKey), keywords: [hat, item.key, ...(item.keywords ?? [])], searchKey: item.key,
})), query, wordRank).map((command) => command.key);

describe("the plain words for a page", () => {
  it.each(rows(MEMBER_WORDS))('a member who types "%s" finds %s in both languages, with and without accents', (word, key) => {
    for (const lang of LANGS) for (const query of new Set([word, plain(word), word.toUpperCase()])) {
      const found = memberFinds(query, lang);
      expect(found.palette, `${lang} ${query}`).toContain(key);
      // Search lists its own pages; Find my Steward is a card on Home.
      if (key !== "find-steward") expect(found.page, `${lang} ${query}`).toContain(key);
      expect(found.palette.indexOf(key), `${lang} ${query}: ${found.palette}`).toBeLessThan(3);
    }
  });

  it.each(Object.entries(STAFF_WORDS).flatMap(([hat, table]) => rows(table).map(([word, key]) => [hat, word, key])))('as %s, "%s" finds %s', (hat, word, key) => {
    for (const lang of LANGS) for (const query of new Set([word, plain(word)])) {
      const found = deskFinds(hat, query, lang);
      expect(found, `${lang} ${query}`).toContain(key);
      expect(found.indexOf(key), `${lang} ${query}: ${found}`).toBeLessThan(5);
    }
  });

  it("answers to every page's own name in the language that is not shown", () => {
    const missing = [];
    for (const [lang, other] of [["en", "es"], ["es", "en"]]) {
      for (const item of FEATURE_GROUPS.flatMap((group) => group.items)) {
        if (["search", "compass"].includes(item.key)) continue;
        if (!memberFinds(t(other, item.labelKey), lang).page.includes(item.key)) missing.push(`${lang} member ${item.key}: ${t(other, item.labelKey)}`);
      }
      for (const hat of Object.keys(STAFF_ROLE_NAVIGATION)) for (const item of deskItems(hat)) {
        // A page that brings its own bilingual keywords needs no entry here.
        if (!FEATURE_SEARCH_WORDS[item.key] && item.keywords) continue;
        // "Campaigns: Live polls" by its own part; "Delegados/as" as people type it.
        const name = t(other, item.labelKey).split(": ").at(-1).replace(/\/as?\b/gu, "");
        if (!deskFinds(hat, name, lang).includes(item.key)) missing.push(`${lang} ${hat} ${item.key}: ${name}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("puts a page found by name before one found by a plain word, and keeps every earlier answer", () => {
    expect(matchingCommands([{ label: "Pay tools", searchKey: "pay" }, { label: "Wages" }], "wages", searchWordRank).map((command) => command.label)).toEqual(["Wages", "Pay tools"]);
    for (const hat of Object.keys(STAFF_ROLE_NAVIGATION)) for (const [word] of rows(STAFF_WORDS[hat])) {
      const before = deskFinds(hat, word, "en", null);
      expect(deskFinds(hat, word, "en").slice(0, before.length), `${hat} ${word}`).toEqual(before);
    }
  });

  it("buries no page under a long list", () => {
    for (const hat of Object.keys(STAFF_ROLE_NAVIGATION)) for (const [word] of [...rows(MEMBER_WORDS), ...rows(STAFF_WORDS[hat])]) for (const lang of LANGS) {
      const added = deskFinds(hat, word, lang).length - deskFinds(hat, word, lang, null).length;
      expect(added, `${lang} ${hat} ${word}: ${deskFinds(hat, word, lang)}`).toBeLessThanOrEqual(7);
    }
  });
});

describe("what a word must not do", () => {
  it("lets Notifications and Profile take no page's place for a fragment of a name", () => {
    const added = ["page:notifications", "page:profile"];
    for (const lang of LANGS) {
      const index = buildSearchIndex({ member: { id: "m" } }, (key, vars) => t(lang, key, vars), { lang, memberRequests: true });
      expect(index.map((item) => item.id)).toEqual(expect.arrayContaining(added));
      const before = index.filter((item) => !added.includes(item.id));
      const names = index.filter((item) => item.type === "page").map((item) => item.title);
      const fragments = new Set(names.flatMap((name) => [1, 2, 3].flatMap((size) => [...name].map((_letter, at) => name.slice(at, at + size)))));
      for (const query of fragments) for (const limitPerType of [2, 5]) {
        const pages = (entries) => searchEntries(entries, query, { limitPerType }).filter((group) => group.type === "page").flatMap((group) => group.items).map((item) => item.id);
        const now = pages(index);
        expect(pages(before).filter((id) => !now.includes(id)), `${lang} "${query}" ${limitPerType}`).toEqual([]);
      }
    }
  });

  it("leads a member to no desk, and a desk to no row its menu does not list", () => {
    const memberPages = new Set([...FEATURE_GROUPS.flatMap((group) => group.items), ...SHORTCUT_CATALOG].map((item) => item.key));
    for (const [word] of [...rows(MEMBER_WORDS), ...Object.values(STAFF_WORDS).flatMap(rows)]) {
      for (const key of memberFinds(word, "en").palette) expect(memberPages.has(key), `${word}: ${key}`).toBe(true);
    }
    expect(memberFinds("audit log", "en").palette).toEqual([]);
    expect(deskFinds("steward", "audit log", "en")).toEqual([]);
    expect(deskFinds("admin", "arbitration", "en")).toEqual([]);
  });

  it("finds a held or refused row for nobody", () => {
    const scope = { hat: "steward", roles: ["steward"], organizationRoles: [], workplaceIssues: false };
    const items = visibleOrganizationWorkspaceLinks(STAFF_ROLE_NAVIGATION.steward, scope, "steward");
    const found = matchingCommands(items.map((item) => ({ key: item.key, label: t("en", item.labelKey), searchKey: item.key })), "hazard", searchWordRank);
    expect(found).toEqual([]);
    const off = { member: { id: "m" }, organizationConfiguration: { switches: { "features.guidance_onboarding.site_guide": false } } };
    const pages = searchEntries(buildSearchIndex(off, (key) => t("en", key), { dues: false }), "tutorial", { pageWordRank: searchWordRank });
    expect(pages).toEqual([]);
    expect(searchEntries(buildSearchIndex(off, (key) => t("en", key), { dues: false }), "receipts", { pageWordRank: searchWordRank })).toEqual([]);
  });

  it("claims nothing about immigration raids or the police, which the site does not have", () => {
    for (const word of ["ice", "immigration", "police", "inmigración", "la migra", "policía"]) {
      for (const key of Object.keys(FEATURE_SEARCH_WORDS)) expect(searchWordRank(key, word), `${word}: ${key}`).toBe(0);
      for (const lang of LANGS) {
        expect(memberFinds(word, lang).page, `${lang} page ${word}`).toEqual([]);
        expect(memberFinds(word, lang).palette, `${lang} palette ${word}`).toEqual([]);
        for (const hat of Object.keys(STAFF_ROLE_NAVIGATION)) {
          expect(deskFinds(hat, word, lang), `${lang} ${hat} ${word}`).toEqual([]);
        }
        const guide = buildSiteGuide({ t: (key, vars) => t(lang, key, vars), roles: Object.keys(STAFF_ROLE_NAVIGATION) });
        expect(filterSiteGuideSections(guide.sections, word, (item) => t(lang, item.labelKey), searchWordRank), `${lang} guide ${word}`).toEqual([]);
      }
    }
    // "ice" never slips in through "voice" (Be heard's key), "notice", or "office".
    expect(matchingCommands([
      { key: "voice", label: "Be heard", keywords: ["voice"], searchKey: "voice" },
      { key: "chapter-notices", label: "Campaign notices", keywords: ["chapter-notices"], searchKey: "chapter-notices" },
      { key: "appointments", label: "One-on-ones", keywords: ["office hours"], searchKey: "appointments" },
    ], "ice", searchWordRank)).toEqual([]);
    expect(searchEntries([
      { id: "page:voice", type: "page", title: "Be heard", snippet: "Voice", meta: "", focus: {}, haystack: "be heard voice notice office" },
      { id: "notification:1", type: "notification", title: "Chapter notice", snippet: "Office hours", meta: "", focus: {}, haystack: "chapter notice office hours" },
    ], "ice", { pageWordRank: searchWordRank })).toEqual([]);
  });

  it("still finds real pages and forms for short words of three characters or fewer", () => {
    for (const lang of LANGS) {
      expect(memberFinds("pay", lang).palette, `${lang} pay`).toContain("pay");
      expect(memberFinds("pay", lang).page, `${lang} pay`).toContain("pay");
      expect(memberFinds("vot", lang).palette, `${lang} vot`).toContain("voting");
      expect(memberFinds("vot", lang).page, `${lang} vot`).toContain("voting");
      expect(memberFinds("hr", lang).palette, `${lang} hr`).toContain("member-support");
      expect(memberFinds("hr", lang).page, `${lang} hr`).toContain("member-support");
      expect(memberFinds("ley", lang).palette, `${lang} ley`).toContain("rights");
      expect(memberFinds("ley", lang).page, `${lang} ley`).toContain("rights");
      const fml = searchEntries(buildSearchIndex({ member: { id: "m" } }, (key, vars) => t(lang, key, vars), { lang }), "fml", { pageWordRank: searchWordRank });
      expect(fml.map((group) => group.type), `${lang} fml`).toEqual(["template"]);
    }
  });

  it("still finds a case by its last digits, a name written without spaces, and reuses precomputed word forms (#16425)", () => {
    const index = buildSearchIndex({
      member: { id: "m", chapterId: "c1" },
      cases: [
        { id: "c-872", reference: "GR-2026-45872", title: "Overtime", articles: "Art. 8", step: "Step 1", type: "Grievance", deadline: "Jul 24", updates: [] },
        { id: "c-900", reference: "GR-2026-45900", title: "Scheduling", articles: "Art. 9", step: "Step 1", type: "Grievance", deadline: "Jul 25", updates: [] },
      ],
      chapterStewards: [
        { id: "st-cjk", name: "王小明", roleLabel: "steward", chapterLabel: "Harbor", contact: { conversation: true } },
      ],
    }, (key, vars) => t("en", key, vars));
    const caseEntry = index.find((item) => item.id === "case:c-872");
    expect(caseEntry?.haystackWords).toContain(" gr 2026 45872");
    expect(searchEntries(index, "872").flatMap((group) => group.items).map((item) => item.id)).toEqual(["case:c-872"]);
    expect(searchEntries(index, "小明").flatMap((group) => group.items).map((item) => item.id)).toEqual(["person:steward:st-cjk"]);
  });

  it("answers from the start of a word, one entry at a time, never to one letter", () => {
    expect(searchWordRank("forms", "ice")).toBe(0); // licencia
    expect(searchWordRank("profile", "details address")).toBe(0);
    expect(searchWordRank("pay", "w")).toBe(0);
    expect(searchWordRank("pay", "wag")).toBe(2);
    expect(searchWordRank("pay", "wages")).toBe(3);
    expect(searchWordRank("nowhere", "wages")).toBe(0);
  });

  it("names only pages the menus or search know", () => {
    const known = new Set([...FEATURE_GROUPS.flatMap((group) => group.items), ...SHORTCUT_CATALOG, ...Object.values(STAFF_ROLE_NAVIGATION).flat(),
      ...STAFF_TAB_PAGES, ...Object.values(STAFF_SEARCH_PAGES).flat(), { key: "member-requests" }].map((item) => item.key));
    expect(Object.keys(FEATURE_SEARCH_WORDS).filter((key) => !known.has(key))).toEqual([]);
  });
});

// The phones keep their own list. Where both have the feature, each phone word
// must find the same page here. A phone row and the website pages that hold it:
const WEBSITE_PAGES = {
  "my-campaign": ["org-structure", "hub", "network", "profile"], rights: ["rights", "compass"], hub: ["hub", "events"],
  // The recognition paths are part of the Organize page here.
  recognition: ["hub"],
  settings: ["settings", "profile"], voice: ["voice", "find-steward"],
  "casework-hub": ["steward-casework-hub", "coordinator-casework-hub"], seniority: ["steward-caseload", "coordinator-deadlines"], "bid-results": ["steward-caseload", "coordinator-deadlines"],
  "chapter-invitations": ["admin-invitations", "vp-invitations"], "admin-access": ["admin-access", "admin-member-directory"], admin: ["admin", "admin-chapter-handshake", "integrations"],
  operations: ["admin-job-health", "admin-audit", "admin-organization-audit"], "organization-groups": ["admin-organization"],
  partners: ["vp-other-chapters", "admin-chapter-handshake", "coordination"], "chapter-health": ["vp", "advisor"],
};
const PHONE_ONLY = {
  // The website has no signed-in page that lists unions to join.
  discover: true,
  // Nothing on the website is about immigration raids or the police.
  "member-support": ["ice", "immigration", "police", "inmigración", "la migra", "policía"],
  // The FMLA forms answer to it themselves (next test).
  forms: ["fmla"],
  // Member briefings are a phone page.
  hub: ["briefings", "resúmenes"],
  // The phone names of two desks and a card the website does not have.
  "chapter-health": ["health portfolio", "panorama de salud"],
  settings: ["biometric"],
};

describe("the phones and the website", () => {
  it.each(Object.entries(FEATURE_SEARCH_TERMS))("each phone word for %s finds the same page on the website", (phoneKey, terms) => {
    if (PHONE_ONLY[phoneKey] === true) return;
    const pages = WEBSITE_PAGES[phoneKey] ?? [phoneKey];
    for (const page of pages) expect(FEATURE_SEARCH_WORDS[page], page).toBeDefined();
    const missing = terms.filter((term) => !(PHONE_ONLY[phoneKey] ?? []).includes(term) && !pages.some((page) => searchWordRank(page, term) > 0));
    expect(missing).toEqual([]);
  });

  it("leads FMLA to the forms by their own name", () => {
    const found = searchEntries(buildSearchIndex({ member: { id: "m" } }, (key) => t("en", key)), "fmla", { pageWordRank: searchWordRank });
    expect(found.map((group) => group.type)).toEqual(["template"]);
  });
});

describe("the searches themselves", () => {
  beforeEach(() => { window.scrollTo = vi.fn(); global.fetch = vi.fn().mockRejectedValue(new Error("offline test")); });
  afterEach(() => { cleanup(); primeDemoData(fallbackData); window.history.replaceState({}, "", "/"); });

  async function type(query) {
    if (!screen.queryByRole("combobox", { name: "Search commands" })) openCommandPalette();
    fireEvent.change(await screen.findByRole("combobox", { name: "Search commands" }), { target: { value: query } });
  }
  const options = () => within(screen.getByRole("listbox")).queryAllByRole("option").map((option) => option.textContent);

  it("lead a member from wages to Pay tools and from password to Settings, each once", async () => {
    primeDemoData({ ...fallbackData, roles: [] });
    window.history.replaceState({}, "", "/m");
    render(<App />);
    await type("password");
    await waitFor(() => expect(options()[0]).toBe("Settings"));
    await type("survey");
    await waitFor(() => expect(options().filter((name) => name === "Voting")).toHaveLength(1));
    await type("wages");
    fireEvent.click(await screen.findByRole("option", { name: "Pay tools" }));
    await waitFor(() => expect(window.location.pathname).toBe("/m/pay"));
  }, 60000);

  it("lead a Steward from bargaining to the Issue work hub", async () => {
    primeDemoData({ ...fallbackData, roles: ["steward"], member: { ...fallbackData.member, organizationId: "org-1", membershipStatus: "active", organizationRoles: ["steward"] } });
    window.history.replaceState({}, "", "/m/steward");
    render(<App />);
    await type("negociación");
    fireEvent.click(await screen.findByRole("option", { name: "Issue work hub" }));
    await waitFor(() => expect(window.location.pathname).toBe("/m/steward/casework-hub"));
  }, 60000);

  it("list the page first on the Search page, and still say when nothing was found", () => {
    const onOpenResult = vi.fn();
    render(<LanguageProvider lang="es"><SearchView data={{ ...fallbackData, notifications: [] }} onOpenResult={onOpenResult} /></LanguageProvider>);
    const box = screen.getByRole("searchbox");
    fireEvent.change(box, { target: { value: "emergency" } });
    fireEvent.click(document.querySelector(".search-result"));
    expect(onOpenResult).toHaveBeenCalledWith({ view: "memberSupport", path: "/m/support" });
    fireEvent.change(box, { target: { value: "mis datos" } });
    fireEvent.click(document.querySelector(".search-result"));
    expect(onOpenResult).toHaveBeenLastCalledWith({ view: "settings", path: "/m/settings/profile" });
    fireEvent.change(box, { target: { value: "zzzz" } });
    expect(document.querySelector(".search-result")).toBeNull();
    expect(document.body.textContent).toContain(t("es", "search.empty", { query: "zzzz" }));
  });

  it("keep the guide's link for a plain word, for the desks a person has", () => {
    const links = (query, roles) => filterSiteGuideSections(buildSiteGuide({ t: (key, vars) => t("en", key, vars), roles }).sections, query, (item) => t("en", item.labelKey), searchWordRank)
      .flatMap((section) => section.destinations.map((item) => item.key));
    expect(links("wages", [])).toEqual(["pay"]);
    expect(links("overdue", [])).toEqual([]);
    expect(links("overdue", ["coordinator"])).toContain("coordinator-deadlines");
  });
});
