// #14107: the page-fit rule, and the
// phone copy kept identical to the website's.
import { describe, expect, it } from "vitest";
import {
  COMPASS_PAGE_TOPICS, TOPIC_WORDS, compassPageSuggestions, questionTopics,
} from "../src/features/compass/pageSuggestions.js";
import { COMPASS_PAGE_KEYS } from "../src/features/compass/pageHelp.js";
import { DEFAULT_SUGGESTED_QUESTIONS, suggestedQuestionsFor } from "../src/features/compass/suggestedQuestions.js";
import { t } from "../src/lib/i18n.js";
import * as phone from "../apps/mobile/src/lib/compassPageSuggestions.ts";
import { BUILT_IN_COMPASS_SUGGESTIONS, DEFAULT_MEMBER_SUGGESTED_QUESTIONS, memberSuggestedQuestions } from "../apps/mobile/src/lib/compassSuggestions.ts";

const HUBS = ["today", "steward", "coordinator", "advisor", "admin", "vp"];
const defaults = (lang) => Object.entries(DEFAULT_SUGGESTED_QUESTIONS)
  .flatMap(([role, list]) => list.map((_, index) => t(lang, `compass.suggested.${role}.${index + 1}`)));

describe("Compass page fit", () => {
  it("knows every page it names and keeps the list only when no page is named", () => {
    for (const page of [...HUBS, ...Object.keys(COMPASS_PAGE_TOPICS)]) expect(COMPASS_PAGE_KEYS).toContain(page);
    const list = defaults("en");
    for (const page of [null, undefined, ""]) expect(compassPageSuggestions(list, page)).toBe(list);
    expect(compassPageSuggestions(null, "clauses")).toBeNull();
  });

  it.each(["en", "es"])("offers none on Home and every role desk in %s, since no subject fits them", (lang) => {
    for (const page of HUBS) {
      expect(compassPageSuggestions(defaults(lang), page)).toEqual([]);
      expect(phone.compassScreenSuggestions(defaults(lang), page)).toEqual([]);
    }
    expect(Object.keys(COMPASS_PAGE_TOPICS).filter((page) => HUBS.includes(page))).toEqual([]);
  });

  it("offers none on a known page that nothing fits, including inherited object keys", () => {
    for (const page of ["pay", "events", "settings", "search", "notFound", "constructor", "toString", "__proto__"]) {
      expect(compassPageSuggestions(defaults("en"), page)).toEqual([]);
      expect(phone.compassScreenSuggestions(defaults("en"), page)).toEqual([]);
    }
  });

  it.each(["en", "es"])("files the role defaults under the same subjects in %s", (lang) => {
    const topics = (role, n) => questionTopics(t(lang, `compass.suggested.${role}.${n}`)).sort();
    expect(topics("admin", 1)).toEqual(["figures"]);
    expect(topics("admin", 2)).toEqual(["figures"]);
    expect(topics("admin", 3)).toEqual(["figures"]);
    expect(topics("admin", 5)).toEqual(["elections"]);
    expect(topics("steward", 4)).toEqual(["figures"]);
    expect(topics("member", 1)).toEqual(["rights"]);
    expect(topics("member", 6)).toEqual(["steward"]);
  });

  it.each(["en", "es"])("keeps an org-health question off Organizing rights in %s", (lang) => {
    const list = defaults(lang);
    expect(compassPageSuggestions(list, "rights")).not.toContain(t(lang, "compass.suggested.steward.4"));
    expect(compassPageSuggestions(list, "numbers")).toContain(t(lang, "compass.suggested.admin.1"));
  });

  it("matches whole words without case or accents", () => {
    expect(questionTopics("¿QUÉ DICE LA CLÁUSULA 7?")).toContain("contract");
    expect(questionTopics("Who are the Contractors here?")).not.toContain("contract");
    expect(questionTopics("Copyright questions")).not.toContain("rights");
  });
});

describe("the phone copy", () => {
  it.each(["en", "es"])("offers the same ordered member defaults on phones and the website in %s", (lang) => {
    const config = { switches: {} };
    expect(memberSuggestedQuestions(config, lang)).toEqual(
      suggestedQuestionsFor(config, "member", (key) => t(lang, key)),
    );
  });

  it("uses the website's words and its topics for every screen it knows", () => {
    expect(phone.TOPIC_WORDS).toEqual(TOPIC_WORDS);
    for (const [screen, topics] of Object.entries(phone.COMPASS_SCREEN_TOPICS)) expect(topics).toEqual(COMPASS_PAGE_TOPICS[screen]);
  });

  it.each(["en", "es"])("decides the same as the website on every phone screen in %s", (lang) => {
    const lists = [defaults(lang), [...DEFAULT_MEMBER_SUGGESTED_QUESTIONS], [...BUILT_IN_COMPASS_SUGGESTIONS]];
    for (const list of lists) {
      for (const screen of [...Object.keys(phone.COMPASS_SCREEN_TOPICS), "home", "today", null]) {
        expect(phone.compassScreenSuggestions(list, screen)).toEqual(compassPageSuggestions(list, screen));
      }
    }
  });

  it("offers the rights questions from Organizing rights, none from Home, and the full list with no screen named", () => {
    expect(phone.compassScreenSuggestions(DEFAULT_MEMBER_SUGGESTED_QUESTIONS, "rights")).toEqual(DEFAULT_MEMBER_SUGGESTED_QUESTIONS.slice(0, 5));
    expect(phone.compassScreenSuggestions(DEFAULT_MEMBER_SUGGESTED_QUESTIONS, "home")).toEqual([]);
    expect(phone.compassScreenSuggestions(DEFAULT_MEMBER_SUGGESTED_QUESTIONS, null)).toBe(DEFAULT_MEMBER_SUGGESTED_QUESTIONS);
  });
});
