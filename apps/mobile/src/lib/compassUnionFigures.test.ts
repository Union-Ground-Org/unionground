import { expect, it } from 'vitest';
import { compassReplyText } from './compassReplyText';
import { compassSourceDestination } from './compassSourceNavigation';

// #16169: a figure read from the public union directory opens the page it is on.
it.each([
  ['union:olms-511865', 'union_directory', '/public/unions/olms-511865'],
  ['union-forms:olms-541582', 'union_forms', '/public/unions/olms-541582'],
  ['union-forms:ug-tamarack01', 'union_forms', '/public/unions/ug-tamarack01'],
  ['union:../account', 'union_directory', null],
  ['union:', 'union_directory', null],
])('opens %s (%s) at %s', (id, kind, destination) => {
  expect(compassSourceDestination({ id, kind, ref: 'Public union directory, 2025' })).toBe(destination);
});

it('leaves a reply whose language the server named as it came, for a reader of either language', () => {
  const english = "I don't have a verified source for that question, so I won't guess. Ask your committee member to check it with you.";
  expect(compassReplyText({ answer: english, answerLanguage: 'en', sources: [] }, 'es')).toBe(english);
  expect(compassReplyText({ answer: english, sources: [] }, 'es')).not.toBe(english);
});
