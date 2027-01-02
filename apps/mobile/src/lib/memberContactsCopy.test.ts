import { expect, it } from 'vitest';
import { memberContactsCatalogue } from '../../../../src/lib/i18n/memberContacts.js';
import { MEMBER_CONTACTS_COPY } from './memberContactsCopy';

// The phone copy is the website's catalogue, line for line (#14782, #14668).
it.each<'en' | 'es'>(['en', 'es'])('matches the website catalogue in %s', (language) => {
  const web: Record<string, string> = memberContactsCatalogue[language];
  const phone = MEMBER_CONTACTS_COPY[language];
  expect(Object.keys(phone).sort()).toEqual(Object.keys(web).map((key) => key.replace(/^memberContacts\./u, '')).sort());
  // The person who logged a contact can be former staff, never a "staff worker".
  const website = (key: string) => (web[`memberContacts.${key}`] ?? '').replace('staff worker', 'staff member');
  for (const [key, line] of Object.entries(phone)) expect(website(key), key).toBe(line);
});
