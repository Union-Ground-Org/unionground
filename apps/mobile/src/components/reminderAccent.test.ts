import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Record #12808: a reminder's card stripe follows the state its line names.
describe('reminder card stripe', () => {
  const route = readFileSync(join(__dirname, '../../app/reminders.tsx'), 'utf8');
  it('marks a passed, undelivered reminder danger and a scheduled one info', () => {
    expect(route).toContain("return state === 'due' ? theme.statusDanger : state === 'scheduled' ? theme.statusInfo : undefined;");
    expect(route.match(/<Card key=\{item\.id\} accent=\{reminderAccent\(item\)\}>/g)).toHaveLength(2);
  });
  it('puts the note before the state line', () => {
    const card = route.slice(route.indexOf('#12808 (ios-advisor-154)'));
    expect(card.indexOf('{item.note}')).toBeLessThan(card.indexOf('{reminderStateLine(item)}'));
  });
});
