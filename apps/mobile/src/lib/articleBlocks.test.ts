import { describe, expect, it } from 'vitest';

import { articleBlocks, plainInline } from './articleBlocks';

// Record 12812 (android-coordinator-093, android-steward-149).
describe('articleBlocks', () => {
  it('splits a verified article into a heading, paragraphs and list items', () => {
    const body = [
      '## Shift bids',
      'Bids open each **spring**.',
      'They close after two weeks.',
      '',
      '- Shift and line bids',
      '* Vacation picks',
      '1. Management posts the list.',
      '2) Workers sign by seniority.',
    ].join('\n');
    expect(articleBlocks(body)).toEqual([
      { kind: 'heading', text: 'Shift bids' },
      { kind: 'paragraph', text: 'Bids open each spring. They close after two weeks.' },
      { kind: 'item', marker: '•', text: 'Shift and line bids' },
      { kind: 'item', marker: '•', text: 'Vacation picks' },
      { kind: 'item', marker: '1.', text: 'Management posts the list.' },
      { kind: 'item', marker: '2.', text: 'Workers sign by seniority.' },
    ]);
  });

  it('keeps plain text as one paragraph and drops empty input', () => {
    expect(articleBlocks('Article 12 covers overtime.')).toEqual([{ kind: 'paragraph', text: 'Article 12 covers overtime.' }]);
    expect(articleBlocks('\n  \r\n')).toEqual([]);
  });

  it('removes emphasis and code marks but keeps the words and ordinary punctuation', () => {
    expect(plainInline('Use `form 7` and *ask* for __time__ off.')).toBe('Use form 7 and ask for time off.');
    expect(plainInline('Rates of 2 * 3 stay as written')).toBe('Rates of 2 * 3 stay as written');
    expect(plainInline('snake_case_key stays')).toBe('snake_case_key stays');
  });
});
