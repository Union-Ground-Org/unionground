// @vitest-environment jsdom
// #15633: every wording a Where to file card shows has Spanish, and a legal
// period says the same in both languages. New data without Spanish fails here.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WhereToFileSection } from "../src/features/rightsLibrary/WhereToFileSection.jsx";
import { loadWhereToFileDirectory, whereToFileAgencies, whereToFileWords } from "../src/features/rightsLibrary/rightsLawLibrary.js";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const directory = read("data/reference/labor-rights/agencies.json");
const { phrases } = read("src/features/rightsLibrary/whereToFileSpanish.json");

// A citation needs Spanish only when it holds words, such as "(Federal OSHA)".
const hasWords = (citation) => /\b(?!subd\b)[a-z]{4,}\b|\b(?:Act|Section|Federal)\b/u.test(citation.replace(/[A-Z][\w.'-]+(?: (?:of|and|[A-Z][\w.'-]+))* Act\b(?!\s\d)/gu, ""));
const shown = new Map();
const show = (text, where) => { if (text) shown.set(text, [...(shown.get(text) ?? []), where]); };
for (const { subdivision, routes } of directory.referral_routes) for (const [claim, route] of Object.entries(routes)) {
  const where = `${subdivision}.${claim}`;
  const periods = [route.filing_window, route.court_action].filter((row) => row?.verified);
  for (const row of periods) {
    if (row === route.filing_window) show(row.period_text, where);
    show(row.trigger, where);
    if (row.statute && hasWords(row.statute)) show(row.statute, where);
  }
  if (route.coverage && hasWords(route.coverage.statute)) show(route.coverage.statute, where);
  if (periods.length) show(route.how_to_file, where);
}
const byId = new Map(whereToFileAgencies(directory).map((agency) => [agency.id, agency]));
for (const id of ["us-dol-whd", "nlrb", "osha", "eeoc", "ftc", "irs"]) {
  const law = byId.get(id)?.primary_statute;
  if (law && hasWords(law)) show(law, id);
}

// The library reads the same list. The first deadline of federal and Postal Service workers is Spanish there as well (#15633).
const federal = byId.get("eeoc").deadlines.find((row) => row.id === "eeoc-federal-counselor");
for (const text of [federal.period_text, federal.trigger]) show(text, federal.id);

const EN = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, twelve: 12, thirty: 30, sixty: 60, "one hundred eighty": 180, "three hundred": 300 };
const ES = { "primer día del plazo": 1, "un año": 1, "un \\(1\\) año": "1 1", dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, diez: 10, doce: 12, treinta: 30, sesenta: 60, "ciento ochenta": 180, trescientos: 300 };
function numbers(text, words) {
  let rest = text.toLowerCase();
  const found = [];
  for (const word of Object.keys(words).sort((a, b) => b.length - a.length)) {
    rest = rest.replace(new RegExp(`(?<![\\p{L}\\d])${word}(?![\\p{L}\\d])`, "gu"), () => { found.push(...String(words[word]).split(" ")); return " "; });
  }
  return [...found, ...(rest.match(/\d+(?:[.,]\d+)*/g) ?? [])].sort();
}
// Every counted period of a phrase, such as "180 day" or "3 year".
const COUNT_EN = /(\d+)(?:th|rd)?\)?[ -](?:calendar )?(day|month|year)s?\b/gu;
const COUNT_ES = /(\d+)\)? (día|mes|año)(?:s|es)?\b|\bdía (\d+)/gu;
const UNIT = { día: "day", mes: "month", año: "year" };
function spelledOut(text, words) {
  let out = text.toLowerCase();
  for (const word of Object.keys(words).sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\d])${word}(?![\\p{L}\\d])`, "gu"), () => (word.startsWith("un ") ? "1 año" : String(words[word])));
  }
  return out;
}
const counted = {
  en: (text) => [...spelledOut(text, EN).matchAll(COUNT_EN)].map((m) => `${m[1]} ${m[2]}`).sort(),
  es: (text) => [...spelledOut(text, ES).matchAll(COUNT_ES)].map((m) => (m[3] ? `${m[3]} day` : `${m[1]} ${UNIT[m[2]]}`)).sort(),
};

describe("Spanish on the Where to file cards", () => {
  it("has Spanish for every wording a card shows, and none that no card shows", () => {
    expect(shown.size).toBeGreaterThan(200);
    const missing = [...shown].filter(([text]) => !phrases[text]).map(([text, where]) => `${where[0]}: ${text}`);
    expect(missing).toEqual([]);
    // The library's agency cards read the same list for a deadline's start.
    const used = new Set([...shown.keys(), ...directory.agencies.flatMap((agency) => agency.deadlines.map((deadline) => deadline.trigger)), ...directory.referral_routes.flatMap(({ routes }) => Object.values(routes).flatMap((route) => [route.filing_window?.statute, route.court_action?.statute]))]);
    expect(Object.keys(phrases).filter((text) => !used.has(text))).toEqual([]);
  });

  // "SOL", a statute of limitations, is the one abbreviation written out.
  it("keeps every number, unit, citation, address and form in the Spanish", () => {
    for (const [english, spanish] of Object.entries(phrases)) {
      expect(numbers(spanish, ES), english).toEqual(numbers(english, EN));
      expect(counted.es(spanish), english).toEqual(counted.en(english));
      for (const kept of english.match(/https?:\/\/[^\s)]+|[\w.]+@[\w.]+\w|§+ ?[\w.():,-]*\d[\w.():-]*|\b(?!SOL\b)[A-Z]{3,}\b|LS \d+(?:\.\d)?/gu) ?? []) {
        expect(spanish, `${english} keeps ${kept}`).toContain(kept.replace(/[.,;:]$/u, ""));
      }
    }
  });

  it("starts each period where the English does: the act, its discovery, or the end of a later step", () => {
    const pairs = [[/discover/iu, /descubri/iu], [/whichever is later/iu, /más tarde/iu], [/whichever is earlier/iu, /primero/iu], [/willful/iu, /intencional/iu], [/\blast\b/iu, /últim/iu], [/\bdischarge/iu, /despido/iu], [/notariz/iu, /notari/iu], [/became aware/iu, /enteró/iu]];
    for (const [english, spanish] of Object.entries(phrases)) for (const [en, es] of pairs) if (en.test(english)) expect(spanish, english).toMatch(es);
  });

  it("shows the Spanish on the card and marks what stays in English", async () => {
    const file = await loadWhereToFileDirectory("es");
    const { container } = render(
      <LanguageProvider lang="es"><WhereToFileSection loadDirectory={() => Promise.resolve(file)} /></LanguageProvider>,
    );
    const select = await screen.findByRole("combobox");
    fireEvent.change(select, { target: { value: "NY" } });
    const card = (claim) => container.querySelector(`[data-category="${claim}"]`);
    expect(card("wages")).toHaveTextContent("3 años — dentro de 3 años (desde la fecha en que se ganaron los salarios)");
    expect(card("wages")).toHaveTextContent("los 6 años se detienen desde tu denuncia ante el Departamento de Trabajo del estado");
    expect(card("wages")).toHaveTextContent("Presenta un reclamo por salarios impagos (formulario LS 223)");
    for (const state of directory.referral_routes.map((row) => row.subdivision)) {
      fireEvent.change(select, { target: { value: state } });
      for (const claim of ["wages", "retaliation", "discrimination", "safety"]) {
        const words = card(claim).querySelector(".where-to-file__details").textContent;
        for (const english of Object.keys(phrases)) if (/ (?:the|of|within|with|by|from|after) /u.test(english)) expect(words, `${state}.${claim}`).not.toContain(english);
      }
    }
  }, 60_000);

  it("shows a period without a counted length in Spanish too", async () => {
    const file = structuredClone(await loadWhereToFileDirectory("es"));
    const { filing_window: period } = file.referral_routes.find((row) => row.subdivision === "NY").routes.wages;
    delete period.period;
    const { container } = render(<LanguageProvider lang="es"><WhereToFileSection loadDirectory={() => Promise.resolve(file)} /></LanguageProvider>);
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "NY" } });
    const shownPeriod = container.querySelector('[data-category="wages"] dd span');
    expect(shownPeriod).toHaveTextContent("dentro de 3 años");
    expect(shownPeriod).toHaveAttribute("lang", "es");
  });

  it("opens without the Spanish file: English readers never ask for it, Spanish readers get marked English and it is asked for again", async () => {
    vi.resetModules();
    const spanishFile = vi.fn(() => { throw new Error("offline"); });
    vi.doMock("../src/features/rightsLibrary/whereToFileSpanish.json", spanishFile);
    try {
      const library = await import("../src/features/rightsLibrary/rightsLawLibrary.js");
      expect((await library.loadWhereToFileDirectory("en")).referral_routes).toHaveLength(51);
      expect(spanishFile).not.toHaveBeenCalled();
      const visit = async () => {
        const view = render(<LanguageProvider lang="es"><WhereToFileSection loadDirectory={library.loadWhereToFileDirectory} /></LanguageProvider>);
        fireEvent.change(await screen.findByRole("combobox"), { target: { value: "NY" } });
        const trigger = view.container.querySelector('[data-category="wages"] dd span:last-of-type');
        const shownAs = [trigger.textContent, trigger.getAttribute("lang")];
        view.unmount();
        return shownAs;
      };
      expect(await visit()).toEqual(["from the date the wages were earned", "en"]);
      vi.doUnmock("../src/features/rightsLibrary/whereToFileSpanish.json");
      expect((await visit())[1]).toBe("es");
    } finally {
      vi.doUnmock("../src/features/rightsLibrary/whereToFileSpanish.json");
      vi.resetModules();
    }
  });

  it("falls back to English, marked as English, only when a phrase has no Spanish", () => {
    const file = { spanish: { "within 30 days": "dentro de 30 días" } };
    expect(whereToFileWords("within 30 days", "es", file)).toEqual({ text: "dentro de 30 días", lang: "es" });
    expect(whereToFileWords("within 31 days", "es", file)).toEqual({ text: "within 31 days", lang: "en" });
    expect(whereToFileWords("within 30 days", "en", file)).toEqual({ text: "within 30 days", lang: "en" });
  });
});
