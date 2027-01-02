import type { NativeUiKey, NativeUiText } from './nativeUiCopy';

// #15763: the short notes Compass sends beside an answer about where it
// searched (scope_notices from api/guide.js), in the website's words
// (compass.scope.* in src/lib/i18n/locales). A code that is not here is dropped.
const COMPASS_SCOPE_NOTES = {
  local_fallback: "Using your organization's local sources for this answer.",
  other_organization: 'Another organization you belong to has matching sources. Switch organizations to ask there.',
  library_unavailable: "The library of public union documents couldn't be searched just now, so there may be a document that answers this. Try again in a moment.",
} satisfies Record<string, NativeUiKey>;

// The longest answer a conversation keeps (public.save_member_guide_exchange).
export const COMPASS_ANSWER_LIMIT = 4000;

export type CompassScopeCode = keyof typeof COMPASS_SCOPE_NOTES;

const isScopeCode = (value: unknown): value is CompassScopeCode => typeof value === 'string' && Object.hasOwn(COMPASS_SCOPE_NOTES, value);

/** The known codes of a reply, each once and in the server's order. */
export function compassScopeCodes(value: unknown): CompassScopeCode[] {
  const codes: readonly unknown[] = Array.isArray(value) ? value : [];
  return [...new Set(codes.filter(isScopeCode))];
}

/**
 * The answer, then its notes, one line each, as the website saves them. The
 * website reads a saved answer line by line, so no blank line goes between
 * them. An answer over the limit is cut, never its notes.
 */
export function compassAnswerWithNotes(answer: string, codes: readonly CompassScopeCode[] | undefined, t: NativeUiText, limit: number): string {
  const notes = (codes ?? []).map((code) => `\n${t(COMPASS_SCOPE_NOTES[code])}`).join('');
  return answer.slice(0, limit - notes.length) + notes;
}
