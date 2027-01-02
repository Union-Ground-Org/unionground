import { describe, expect, it } from 'vitest';
import { nativeUiText } from './nativeUiCopy';
import type { PulseCard } from './pulseCatalog';
import { spokenCardFigures, spokenSentences } from './spokenPulse';

const card = (fields: Partial<PulseCard>): PulseCard => ({
  id: 'x', title: 'Card', category: 'chapter', period: 'Today', countedFrom: '', notCounted: '', rows: [], ...fields,
});
const say = (fields: Partial<PulseCard>, language: 'en' | 'es' = 'en') => spokenCardFigures(card(fields), language, nativeUiText(language), (label) => label);
const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ label: `Row ${index + 1}`, value: index }));

describe('what a screen reader says for a Pulse card (#14614)', () => {
  it('joins sentences once, whether or not they end in a full stop', () => {
    expect(spokenSentences('One.', null, false, ' Two ', '', 'Three.')).toBe('One. Two. Three.');
  });
  it('says each figure, and how many more a long card holds', () => {
    expect(say({ rows: rows(2) })).toBe('Row 1: 0. Row 2: 1');
    expect(say({ rows: rows(4) })).toBe('Row 1: 0. Row 2: 1. Row 3: 2. Row 4: 3');
    expect(say({ rows: rows(9) })).toBe('Row 1: 0. Row 2: 1. Row 3: 2. Row 4: 3. 5 more in the chart');
    expect(say({ rows: rows(6) }, 'es')).toContain('2 más en el gráfico');
  });
  it('says that figures did not load or are withheld instead of only the title', () => {
    expect(say({ unavailable: true })).toBe('These figures could not be loaded. Refresh to try again.');
    expect(say({ unavailable: true, message: 'Withheld for privacy.' })).toBe('Withheld for privacy.');
    expect(say({ rows: [], message: 'Nothing recorded yet.' })).toBe('Nothing recorded yet.');
    expect(say({ rows: [{ label: 'Night shift', value: 0, hidden: true }, { label: 'Day shift', value: 31 }] })).toBe('Night shift: Hidden. Day shift: 31');
  });
  it('says words in place of a number, and a name people gave as they wrote it (#13551)', () => {
    const sites = [{ label: 'Training', asWritten: true, value: 0, words: 'Has a committee member' }, { label: 'South yard', asWritten: true, value: 0 }];
    expect(spokenCardFigures(card({ rows: sites }), 'es', nativeUiText('es'), (label) => `${label} translated`)).toBe('Training: Has a committee member. South yard: 0');
  });
  it('says the newest of a run of weeks, hidden or not', () => {
    const marks = ['Dec 7', 'Dec 14'].map((name) => ({ axis: name, name, spoken: `Week of ${name}, 2026` }));
    const run = [{ label: 'a', value: 30 }, { label: 'b', value: 0, hidden: true }];
    expect(say({ rows: run, trend: { series: 'Check-ins', latest: 'Latest', marks } })).toBe('Week of Dec 14, 2026: Hidden');
  });
  it('says both series of a compared run, by name', () => {
    const marks = ['October', 'November'].map((name) => ({ axis: name, name, spoken: `${name} 2026` }));
    const run = [{ label: 'a', value: 21 }, { label: 'b', value: 30 }];
    expect(say({ rows: run, trend: { series: 'Check-ins', latest: 'Latest', marks }, comparison: { label: 'RSVPs', values: [25, 41] } }))
      .toBe('November 2026: Check-ins 30, RSVPs 41');
  });
  it('says the total and the busiest hours of a week drawn by hour', () => {
    const activityWeek = { days: [], total: 1234, peak: 50, busiestHours: [8, 17], people: false };
    expect(say({ activityWeek }).replace(/\u202f/gu, ' ')).toBe('1,234 interactions this week. Busiest hours: 8 AM, 5 PM');
    expect(say({ activityWeek: { ...activityWeek, total: 0, busiestHours: [] } }, 'es')).toBe('0 interacciones esta semana. Sin interacciones.');
    // #13551, 3c: hours of people are never added up into a weekly figure.
    expect(say({ activityWeek: { ...activityWeek, people: true } }).replace(/\u202f/gu, ' ')).toBe('People active in each hour of the campaign clock. Busiest hours: 8 AM, 5 PM');
    expect(say({ activityWeek: { ...activityWeek, people: true, busiestHours: [] } }, 'es')).toBe('Personas activas en cada hora del reloj de la campaña. Nadie estuvo activo.');
  });
  it('says a figure with its target, and what waits on the reader', () => {
    const goal = [{ label: 'a', value: 30, subject: 'October meeting', measure: 'checked in' }, { label: 'b', value: 40, subject: 'October meeting', measure: 'needed' }];
    expect(say({ rows: goal, goals: true })).toBe('October meeting: 30 checked in · needed 40');
    expect(say({ rows: rows(1), waiting: { value: 3, words: 'staff to sign in' } })).toBe('Row 1: 0. 3 staff to sign in, Waiting on you');
  });
});
