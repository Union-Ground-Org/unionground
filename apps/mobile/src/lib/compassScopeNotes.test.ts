import { describe, expect, it } from 'vitest';
import { compassAnswerWithNotes, compassScopeCodes, type CompassScopeCode } from './compassScopeNotes';
import { nativeUiText } from './nativeUiCopy';
import { homeStrings as webEnglish } from '../../../../src/lib/i18n/locales/en/home.js';
import { homeStrings as webSpanish } from '../../../../src/lib/i18n/locales/es/home.js';

const LIMIT = 4000;
const codes: CompassScopeCode[] = ['local_fallback', 'other_organization', 'library_unavailable'];
const website: Record<'en' | 'es', Readonly<Record<string, string>>> = { en: webEnglish, es: webSpanish };

describe('Guide notes about where it searched (#15763)', () => {
  it.each(['en', 'es'] as const)('says each note under the answer in the website\'s words (%s)', (language) => {
    for (const code of codes) {
      const [answer, note, ...rest] = compassAnswerWithNotes('An answer', [code], nativeUiText(language), LIMIT).split('\n');
      expect([answer, rest]).toEqual(['An answer', []]);
      expect(note).toBe(website[language][`compass.scope.${code}`]);
    }
  });

  it('keeps the known codes once, in the server\'s order, and drops any other', () => {
    expect(compassScopeCodes(['library_unavailable', 'new_code', 'local_fallback', 'library_unavailable', 'toString', 7, null])).toEqual(['library_unavailable', 'local_fallback']);
    for (const value of [undefined, null, 'local_fallback', {}, []]) expect(compassScopeCodes(value)).toEqual([]);
  });

  it('leaves an answer without notes as it is, and cuts a long answer rather than its note', () => {
    const t = nativeUiText('en');
    expect(compassAnswerWithNotes('An answer', [], t, LIMIT)).toBe('An answer');
    expect(compassAnswerWithNotes('An answer', undefined, t, LIMIT)).toBe('An answer');
    const long = compassAnswerWithNotes('a'.repeat(LIMIT + 50), ['local_fallback'], t, LIMIT);
    expect(long).toHaveLength(LIMIT);
    expect(long.endsWith("a\nUsing your organization's local sources for this answer.")).toBe(true);
  });
});
