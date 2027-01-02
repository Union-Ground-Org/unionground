// REQ-UG-COMPASS-ROLE-SUGGESTED-QUESTIONS-20261001, native half.
//
// The phone Compass panel is the member assistant (staff data answers are a
// web staff surface), so it shows the organization's member list. The
// defaults are the old app's member questions verbatim
// (de7df4b57c^ components/claude/suggested-questions.tsx:5-12) and must stay
// identical to src/features/compass/suggestedQuestions.js and migration
// 20261003054000. A suggestion only fills the composer.
import { compassMemberStartersCatalogueSpanish } from '../../../../src/lib/i18n/locales/es/namespaces/compassMemberStarters.js';
import { featureTextList, isFeatureEnabled, type OrganizationSwitchConfiguration } from './featureSwitches';
import type { NativeLanguage } from './nativeUiCopy';

export const SUGGESTED_QUESTIONS_SWITCH = 'features.ai_assistant.suggested_questions';
export const MEMBER_SUGGESTED_QUESTIONS_KEY = 'lists.ai_assistant.suggested_questions_member';
export const SUGGESTED_QUESTION_LIMIT = 8;

const MEMBER_QUESTION_KEYS: readonly (keyof typeof compassMemberStartersCatalogueSpanish)[] = [
  'compass.suggested.member.1',
  'compass.suggested.member.2',
  'compass.suggested.member.3',
  'compass.suggested.member.4',
  'compass.suggested.member.5',
  'compass.suggested.member.6',
];

export const DEFAULT_MEMBER_SUGGESTED_QUESTIONS: readonly string[] = Object.freeze([
  "What are my organizing rights if I'm called into a meeting with a manager?",
  'How do I raise an issue?',
  'What can we ask for in a first contract?',
  'What should I do if I get a disciplinary notice?',
  'How do I talk with coworkers about organizing?',
  'How do I find my committee contact?',
]);

// Preview and a configuration that has not loaded keep the panel's built-in
// starters (each one carries a keyword the preview knowledge answers).
export const BUILT_IN_COMPASS_SUGGESTIONS: readonly string[] = Object.freeze([
  'Can I talk with coworkers about organizing on my break?',
  'What should I write down if a manager asks about the campaign?',
  'How do we keep our list of names private?',
]);

export function memberSuggestedQuestions(configuration: OrganizationSwitchConfiguration, language: NativeLanguage = 'en'): string[] {
  if (!configuration || typeof configuration !== 'object') return [...BUILT_IN_COMPASS_SUGGESTIONS];
  if (!isFeatureEnabled(configuration, SUGGESTED_QUESTIONS_SWITCH, true)) return [];
  const seen = new Set<string>();
  const questions = featureTextList(configuration, MEMBER_SUGGESTED_QUESTIONS_KEY, [...DEFAULT_MEMBER_SUGGESTED_QUESTIONS])
    .map((item) => item.trim())
    .filter((item) => {
      const key = item.replace(/\s+/gu, ' ').toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, SUGGESTED_QUESTION_LIMIT);
  // Like the website, translate the product's default list, not chapter copy.
  // Share the server's authored starters without loading the full catalogue.
  if (language === 'es' && questions.length === DEFAULT_MEMBER_SUGGESTED_QUESTIONS.length
    && questions.every((question, index) => question === DEFAULT_MEMBER_SUGGESTED_QUESTIONS[index])) {
    return MEMBER_QUESTION_KEYS.map((key) => compassMemberStartersCatalogueSpanish[key]);
  }
  return questions;
}

// BUG-UNIONGROUND-COMPASS-DEFAULT-SUGGESTIONS-REFUSED-20261211 (#14106), phone
// half: a signed-in member was offered starters that Compass then refused
// ("I don't have a verified source for that question"). A starter is now
// offered only when Compass's own retrieval finds one of the organization's
// knowledge sources for it (services/compassSuggestions.ts,
// loadCompassGroundedQuestions). The phone applies no word test of its own:
// a contract question that mentions members, steps or how many is offered
// exactly when the server grounds it. Nothing is offered until that is known,
// or when the read fails; a typed question is never filtered, and the server
// still decides every answer.
export const NO_COMPASS_SUGGESTIONS: readonly string[] = Object.freeze([]);

export function answerableMemberSuggestions(list: readonly string[], grounded: ReadonlySet<string> | null): string[] {
  if (!grounded) return [];
  return list.filter((question) => grounded.has(question));
}

/** Drop scoped payloads immediately on a tenant change, before effects reload. */
export function scopedCompassValue<T>(loadedScope: string | null, currentScope: string, loaded: T, fallback: T): T {
  return loadedScope === currentScope ? loaded : fallback;
}
