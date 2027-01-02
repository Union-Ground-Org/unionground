import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AdminSecurityConfiguration } from "../src/components/AdminSecurityConfiguration.jsx";
import { DEFAULT_SUGGESTED_QUESTIONS, isDefaultSuggestedQuestionList, suggestedQuestionsFor } from "../src/features/compass/suggestedQuestions.js";
import { DEFAULT_MANAGEMENT_CATEGORIES } from "../src/lib/configurableThresholds.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { formatSettingValue } from "../src/lib/organizationSettingsAdmin.js";

// #12331: Administrator → Feature switches and limits printed the built-in
// case-behavior categories and Compass suggested questions in English for a
// Spanish reader. A list left at the product default reads in the reader's
// language; a list the organization entered stays exactly as typed.
const CATEGORIES = "lists.casework.management_behavior_categories";
const MEMBER_QUESTIONS = "lists.ai_assistant.suggested_questions_member";
const STEWARD_QUESTIONS = "lists.ai_assistant.suggested_questions_steward";
const ADMIN_QUESTIONS = "lists.ai_assistant.suggested_questions_admin";

const spanishCategories = "Amenaza verbal, Intimidación, Cambio de política (unilateral), Derecho a actuar en conjunto negado, Represalia, Discriminación, Otro";
const spanishMemberQuestions = [
  "¿Cuáles son mis derechos de organización si me llaman a una reunión con un gerente?",
  "¿Cómo planteo un asunto?",
  "¿Qué podemos pedir en un primer contrato?",
  "¿Qué debo hacer si recibo un aviso disciplinario?",
  "¿Cómo hablo con mis compañeros sobre organizarnos?",
  "¿Cómo encuentro a mi contacto del comité?",
].join(", ");

function list(key, category, value, defaultValue, organizationEditable = true) {
  return {
    key, kind: "text_list", category, label: key, description: "", value, defaultValue,
    minimum: 1, maximum: 8, organizationEditable,
  };
}

function page(lang, settings) {
  return render(
    <LanguageProvider lang={lang}>
      <AdminSecurityConfiguration configuration={{ settings, labelKeys: [], labelOverrides: {} }} failedLoginInbox={null} api={{}} />
    </LanguageProvider>,
  );
}

const facts = (container, key) => container.querySelector(`[data-setting-key="${key}"] [id$="-facts"]`).textContent;

describe("Feature switches and limits built-in list defaults", () => {
  it("prints the default case-behavior categories and Compass questions in the reader's language", () => {
    const { container } = page("es", [
      list(CATEGORIES, "casework", [...DEFAULT_MANAGEMENT_CATEGORIES], [...DEFAULT_MANAGEMENT_CATEGORIES]),
      list(MEMBER_QUESTIONS, "ai_assistant", [...DEFAULT_SUGGESTED_QUESTIONS.member], [...DEFAULT_SUGGESTED_QUESTIONS.member]),
    ]);
    // Record 12881 (U01-R2-4): the facts line counts a long default list
    // instead of printing it as one paragraph beside the same list.
    expect(facts(container, CATEGORIES)).toContain("Predeterminado: 7 elementos");
    expect(facts(container, MEMBER_QUESTIONS)).toContain("Predeterminado: 6 elementos");
    expect(facts(container, MEMBER_QUESTIONS)).not.toContain("Weingarten");
    // The edit box keeps the stored list, so saving it stores nothing new.
    expect(facts(container, CATEGORIES)).not.toContain("Verbal threat");
    expect(container.querySelector(`[data-setting-key="${CATEGORIES}"] textarea`).value).toBe(DEFAULT_MANAGEMENT_CATEGORIES.join("\n"));
    expect(container.textContent).not.toContain("compass.suggested");
    expect(container.textContent).not.toContain("casework.tools.category");
  });

  it("keeps the English defaults for an English reader", () => {
    const { container } = page("en", [
      list(CATEGORIES, "casework", null, [...DEFAULT_MANAGEMENT_CATEGORIES]),
      list(MEMBER_QUESTIONS, "ai_assistant", null, [...DEFAULT_SUGGESTED_QUESTIONS.member]),
    ]);
    expect(facts(container, CATEGORIES)).toContain(`Default: ${DEFAULT_MANAGEMENT_CATEGORIES.length} items`);
    expect(facts(container, MEMBER_QUESTIONS)).toContain(`Default: ${DEFAULT_SUGGESTED_QUESTIONS.member.length} items`);
    // Left at its default, the list is already in the field: nothing to unfold.
    expect(container.querySelector(".xus-config-default")).toBeNull();
  });

  it.each([
    ["es", "Ver la lista predeterminada", spanishMemberQuestions.split(", ")],
    ["en", "See the default list", [...DEFAULT_SUGGESTED_QUESTIONS.member]],
  ])("unfolds a changed list's default entries, one per line, in %s", (lang, summary, entries) => {
    const changed = { ...list(MEMBER_QUESTIONS, "ai_assistant", ["Our own question"], [...DEFAULT_SUGGESTED_QUESTIONS.member]), overridden: true };
    const { container } = page(lang, [changed]);
    const details = container.querySelector(`[data-setting-key="${MEMBER_QUESTIONS}"] details.xus-config-default`);
    expect(details.querySelector("summary").textContent).toBe(summary);
    expect([...details.querySelectorAll("li")].map((node) => node.textContent)).toEqual(entries);
  });

  it("shows a platform-held default list in the reader's language", () => {
    const { container } = page("es", [list(CATEGORIES, "casework", null, [...DEFAULT_MANAGEMENT_CATEGORIES], false)]);
    expect(container.querySelector(`[data-setting-key="${CATEGORIES}"] .xus-config-control`).textContent).toContain(spanishCategories);
  });

  it.each([
    ["steward", STEWARD_QUESTIONS],
    ["admin", ADMIN_QUESTIONS],
  ])("translates every %s default question", (role, key) => {
    const t = (message) => (message.startsWith("compass.suggested.") ? `ES:${message}` : message);
    const shown = formatSettingValue(t, { key, kind: "text_list" }, [...DEFAULT_SUGGESTED_QUESTIONS[role]]);
    expect(shown).toBe(DEFAULT_SUGGESTED_QUESTIONS[role].map((_, index) => `ES:compass.suggested.${role}.${index + 1}`).join(", "));
  });

  it("keeps a list the organization entered exactly as typed", () => {
    const t = (message) => `ES:${message}`;
    const entered = [
      ["Retaliation", "Verbal threat"],
      [...DEFAULT_MANAGEMENT_CATEGORIES].reverse(),
      [...DEFAULT_MANAGEMENT_CATEGORIES, "Bullying"],
      DEFAULT_MANAGEMENT_CATEGORIES.slice(1),
      DEFAULT_MANAGEMENT_CATEGORIES.map((entry) => entry.toLowerCase()),
    ];
    for (const value of entered) {
      expect(formatSettingValue(t, { key: CATEGORIES, kind: "text_list" }, value)).toBe(value.join(", "));
    }
    const questions = [...DEFAULT_SUGGESTED_QUESTIONS.member];
    questions[0] = `${questions[0]}?`;
    expect(formatSettingValue(t, { key: MEMBER_QUESTIONS, kind: "text_list" }, questions)).toBe(questions.join(", "));
    // Another setting's default list is never borrowed.
    expect(formatSettingValue(t, { key: STEWARD_QUESTIONS, kind: "text_list" }, [...DEFAULT_SUGGESTED_QUESTIONS.member]))
      .toBe(DEFAULT_SUGGESTED_QUESTIONS.member.join(", "));
    expect(formatSettingValue(t, { key: "lists.other", kind: "text_list" }, [...DEFAULT_MANAGEMENT_CATEGORIES]))
      .toBe(DEFAULT_MANAGEMENT_CATEGORIES.join(", "));
  });

  // #12381: Compass and this page call a list "built-in" by one rule.
  it.each(["member", "steward", "admin"])("agrees with Compass on which %s lists are the default", (role) => {
    const key = `lists.ai_assistant.suggested_questions_${role}`;
    const defaults = [...DEFAULT_SUGGESTED_QUESTIONS[role]];
    const t = (message) => (message.startsWith("compass.suggested.") ? `ES:${message}` : message);
    const lists = [
      defaults,
      defaults.map((item, index) => (index === 0 ? ` ${item} ` : item)),
      [...defaults, ""],
      [...defaults].reverse(),
      defaults.slice(1),
      [...defaults, "Who is my steward?"],
      defaults.map((item) => item.toUpperCase()),
      [],
    ];
    for (const list of lists) {
      const shared = isDefaultSuggestedQuestionList(list, role);
      const page = formatSettingValue(t, { key, kind: "text_list" }, list).startsWith("ES:");
      const configuration = { settings: { [key]: list }, switches: { [key]: list } };
      const compass = suggestedQuestionsFor(configuration, role === "admin" ? "admin" : role === "steward" ? "steward" : "member", t);
      const compassTranslated = Array.isArray(compass) && compass.length > 0 && compass.every((item) => item.startsWith("ES:"));
      expect(page, JSON.stringify(list)).toBe(shared);
      if (list.length) expect(compassTranslated, JSON.stringify(list)).toBe(shared);
    }
    expect(isDefaultSuggestedQuestionList(defaults, "vp")).toBe(false);
    expect(isDefaultSuggestedQuestionList(null, role)).toBe(false);
  });
});
