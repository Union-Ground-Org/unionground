import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { contentLanguageLabel } from '../../lib/contentLanguage';

// UX-UNIONGROUND-AUDIT-APPS-MIXED-ENGLISH-SPANISH-20261207 (#12858, audit
// ios-member-155 and ios-steward-227): a member's question written in Spanish
// sat in the English Q&A list with no language tag, and read as unfinished
// seeding. The question is shown as written; an English reader is told it is
// in Spanish on its count line and in its spoken label, as in the Messages
// inbox (#13027) and Member support (#13040).
const source = readFileSync(new URL('./MemberQaScreen.tsx', import.meta.url), 'utf8');

describe('a Q&A question written in Spanish', () => {
  it('labels the card for an English reader, on its count line and spoken label', () => {
    expect(source).toContain("accessibilityLabel={`${[item.title, postedDate(item.createdAt)].filter(Boolean).join(', ')}${contentLanguageCopy(nativeUiText(language), language, item.title, item.body).spokenSuffix}`}");
    expect(source).toContain("<Body muted>{`${contentLanguageCopy(nativeUiText(language), language, item.title, item.body).prefix}${qaText(language, qaCountKey('votes'");
  });

  it('recognises the audit question and leaves English questions alone', () => {
    expect(contentLanguageLabel('en', '¿Cómo me hago trabajador del sindicato?', null)).toBe('Spanish');
    expect(contentLanguageLabel('es', '¿Cómo me hago trabajador del sindicato?', null)).toBeNull();
    expect(contentLanguageLabel('en', 'How do I become a union worker?', 'I started at Pine Hollow last month.')).toBeNull();
    // #13057: the other direction, for a Spanish reader.
    expect(contentLanguageLabel('es', 'How do I become a union worker?', 'I started at Pine Hollow last month.')).toBe('English');
  });
});
