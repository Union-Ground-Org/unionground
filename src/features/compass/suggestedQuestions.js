// REQ-UG-COMPASS-ROLE-SUGGESTED-QUESTIONS-20261001
//
// Role-specific Compass suggested questions that organization admins edit on
// the Feature switches & limits page (migration 20261003054000). The old app
// (de7df4b57c^ components/claude/suggested-questions.tsx) showed the
// organization's list when one was set and the role default otherwise; the
// defaults below are its lists verbatim and must stay identical to the
// migration defaults, which is how an unchanged list is recognized. People read
// compass.suggested.* in src/lib/i18n/compassAssistant.js instead. The third
// Admin question differs there on purpose: it asked for issue figures, which the
// Guide never gives an Admin.
//
// A suggestion only fills the composer. The person reviews and sends it, and
// /api/guide governs it exactly like typed text.
import { featureTextList, isFeatureEnabled } from "../../lib/featureSwitches.js";
import { CASE_FIGURE_TOPICS, classifyDataTopics } from "./dataTopics.js";

export const SUGGESTED_QUESTIONS_SWITCH = "features.ai_assistant.suggested_questions";

export const SUGGESTED_QUESTION_LIST_KEYS = Object.freeze({
  member: "lists.ai_assistant.suggested_questions_member",
  steward: "lists.ai_assistant.suggested_questions_steward",
  admin: "lists.ai_assistant.suggested_questions_admin",
});

export const SUGGESTED_QUESTION_LIMIT = 8;

export const DEFAULT_SUGGESTED_QUESTIONS = Object.freeze({
  member: Object.freeze([
    "What are my organizing rights if I'm called into a meeting with a manager?",
    "How do I raise an issue?",
    "What can we ask for in a first contract?",
    "What should I do if I get a disciplinary notice?",
    "How do I talk with coworkers about organizing?",
    "How do I find my committee contact?",
  ]),
  steward: Object.freeze([
    "How many issues are open and how many are resolved?",
    "Show me worker stats by unit",
    "Which issues come up most often?",
    "How is org health trending across departments?",
    "Walk me through the steps to file for a union election",
  ]),
  admin: Object.freeze([
    "How's org health trending?",
    "Show me engagement trends for the last 6 months",
    "Which issues come up most across campaigns?",
    "How many workers are in each unit?",
    "How does the union election process work?",
  ]),
});

// The old app had member, steward and admin lists only. Coordinators and
// advisors work cases like stewards; vice presidents oversee like admins.
export function suggestedQuestionRole(hat) {
  if (hat === "admin" || hat === "vp") return "admin";
  if (hat === "steward" || hat === "coordinator" || hat === "advisor") return "steward";
  return "member";
}

function normalizedList(list, deduplicate = false) {
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter((item) => {
      if (!item || !deduplicate) return Boolean(item);
      const key = item.replace(/\s+/gu, " ").toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, SUGGESTED_QUESTION_LIMIT);
}

// True when a stored list, read the way Compass reads it (trimmed, blanks
// dropped, at most the limit), is the product default for that role. For
// members, match native: ignore repeats but require the first wording and
// order to match. Compass and Feature switches both use this recognition.
export function isDefaultSuggestedQuestionList(list, role) {
  const defaults = DEFAULT_SUGGESTED_QUESTIONS[role];
  if (!defaults) return false;
  const normalized = normalizedList(list, role === "member");
  return normalized.length === defaults.length && normalized.every((item, index) => item === defaults[index]);
}

// Returns the suggestions for the selected hat, or null when no organization
// configuration is available (the caller keeps its built-in starters, as the
// demo and a failed configuration read do). An organization that left a list
// at the product default sees it in the reader's language. Keep custom
// wording and order, showing each member question once as on native.
export function suggestedQuestionsFor(configuration, hat, t) {
  if (!configuration || typeof configuration !== "object") return null;
  if (!isFeatureEnabled(configuration, SUGGESTED_QUESTIONS_SWITCH, true)) return [];
  const role = suggestedQuestionRole(hat);
  const defaults = DEFAULT_SUGGESTED_QUESTIONS[role];
  const list = featureTextList(configuration, SUGGESTED_QUESTION_LIST_KEYS[role], defaults);
  if (isDefaultSuggestedQuestionList(list, role)) {
    if (typeof t !== "function") return [...defaults];
    return defaults.map((question, index) => {
      const translated = t(`compass.suggested.${role}.${index + 1}`);
      return typeof translated === "string" && translated && !translated.startsWith("compass.") ? translated : question;
    });
  }
  return normalizedList(list, role === "member");
}

// A question about case figures is not suggested to a person
// Compass refuses them (dataTopics.js rolesHaveCaseFigures). Only suggestions
// that "Our numbers" would answer are concerned; a contract question that a
// source answers is untouched while that mode is off.
export function withoutCaseFigureQuestions(list, { staffDataAvailable = false, caseFigures = true } = {}) {
  if (!Array.isArray(list) || !staffDataAvailable || caseFigures) return list;
  return list.filter((question) => !(typeof question === "string"
    && classifyDataTopics(question).some((topic) => CASE_FIGURE_TOPICS.includes(topic))));
}

// LEDGER-1694: Compass offered questions it then refused ("I don't have a
// verified source for that question"). A suggestion is offered only when
// Compass can answer it for this person:
// - a question about the organization's own figures (the closed topics of
// ./dataTopics.js) when "Our numbers" is available to the worn hat, since
// choosing it answers in that mode;
// - every other question only when Compass's own question path grounds it:
// /api/guide's suggestion check (api/_lib/compassSuggestionCheck.js) runs
// the same query, read and source rule a sent question gets, so a contract
// question that mentions arbitration, health or steps is offered exactly
// when a source answers it. Typed questions are never filtered.
export function suggestionsToCheck(list, { staffDataAvailable = false } = {}) {
  if (!Array.isArray(list)) return [];
  return list.filter((question) => typeof question === "string" && question.trim()
    && !(staffDataAvailable && classifyDataTopics(question).length));
}

// grounded: the questions the check grounded, or null until it answers (or
// when it failed), which offers no question that needs it.
export function groundedSuggestions(list, { staffDataAvailable = false, grounded = null } = {}) {
  if (!Array.isArray(list)) return list;
  return list.filter((question) => {
    if (typeof question !== "string" || !question.trim()) return false;
    if (staffDataAvailable && classifyDataTopics(question).length) return true;
    return Boolean(grounded?.has(question));
  });
}
