import { describe, expect, it } from 'vitest';
import { CASEWORK_CHARTS, CASEWORK_COPY, CASEWORK_WITHHELD, caseworkCard, caseworkTitle, isCaseworkKey, weekMark } from './pulseCasework';

const starts = ['2026-09-28', '2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16'];
const weeks = (fill: (index: number) => Record<string, unknown>) => starts.map((weekStart, index) => ({ weekStart, ...fill(index) }));
// #12669: every released Casework answer counts members.
const members = { counts: 'members' };

describe('Issue work chart answers', () => {
  it('names the four Issue work charts by their server keys and reads', () => {
    expect(CASEWORK_CHARTS.map((chart) => [chart.key, chart.read])).toEqual([
      ['ready:open-overdue', 'get_pulse_open_overdue'], ['ready:resolution-rate', 'get_pulse_resolution_rate'],
      ['ready:days-to-resolve', 'get_pulse_days_to_resolve'], ['ready:casework', 'get_pulse_casework'],
    ]);
    expect(isCaseworkKey('ready:notice-reach')).toBe(false);
    expect(weekMark('2026-11-09')).toEqual({ axis: '11/9', name: 'week of Nov 9', spoken: 'Week of November 9' });
    expect(weekMark('11/9/2026')).toBeNull();
  });

  it('keeps withheld, unavailable, zero and not-loaded apart for open and overdue, in workers', () => {
    const shown = caseworkCard('ready:open-overdue', { state: 'ready', ...members, open: 26, overdue: 25, resolvedThisMonth: 3, inReview: { state: 'unavailable' } });
    expect(shown.rows).toEqual([{ label: 'Workers with an open issue', value: 26 }, { label: 'Workers with an overdue issue', value: 25 }, { label: 'Workers with one resolved this month', value: 3 }]);
    expect(shown.message).toBeUndefined();
    expect(shown.notCounted).toContain('“In review” is not shown');
    expect(shown.privacy).toContain('Counts workers, not issues');
    const withheld = caseworkCard('ready:open-overdue', { state: 'withheld', ...members, open: null, overdue: null });
    expect(withheld).toMatchObject({ rows: [], message: CASEWORK_WITHHELD });
    expect(withheld.unavailable).toBeUndefined();
    const zero = caseworkCard('ready:open-overdue', { state: 'no_eligible_records', ...members, open: 0, overdue: 0, resolvedThisMonth: 0 });
    expect(zero.rows.map((row) => row.value)).toEqual([0, 0, 0]);
    expect(zero.message).toBe('No worker has an open issue or one resolved this month.');
    expect(caseworkCard('ready:open-overdue', { state: 'unavailable', reason: 'no_grievance_procedure' })).toMatchObject({ unavailable: true, rows: [], message: expect.stringContaining('No issue process') });
    expect(caseworkCard('ready:open-overdue', { state: 'unavailable' })).toMatchObject({ unavailable: true, message: 'These figures are not available for your current role.' });
    expect(caseworkCard('ready:open-overdue', null)).toMatchObject({ unavailable: true, message: 'These figures didn’t load. Refresh to try again.' });
    // A malformed answer is not a figure: overdue above open, or a missing count.
    expect(caseworkCard('ready:open-overdue', { state: 'ready', ...members, open: 1, overdue: 2, resolvedThisMonth: 0 }).unavailable).toBe(true);
    expect(caseworkCard('ready:open-overdue', { state: 'ready', ...members, open: 1, overdue: 0 }).unavailable).toBe(true);
    // Old cases are named by a standing line on every card, never by a per-read flag (Grok pre-final).
    for (const chart of CASEWORK_CHARTS) expect(caseworkCard(chart.key, { state: 'withheld', historyComplete: false }).notCounted).toContain('before issue history was kept');
    expect(caseworkCard('ready:open-overdue', { state: 'ready', ...members, open: 26, overdue: 25, resolvedThisMonth: 0, historyComplete: false }).message).toBeUndefined();
  });

  it('never shows an answer that counts issues as workers (#12669)', () => {
    // A server from before #12669 answers in cases, with no counts marker.
    expect(caseworkCard('ready:open-overdue', { state: 'ready', open: 26, overdue: 25, resolvedThisMonth: 3 })).toMatchObject({ unavailable: true, rows: [] });
    expect(caseworkCard('ready:resolution-rate', { state: 'ready', weeks: weeks(() => ({ state: 'ready', cohort: 30, resolved: 15, percentage: 50 })) }).unavailable).toBe(true);
    expect(caseworkCard('ready:days-to-resolve', { state: 'ready', weeks: weeks(() => ({ state: 'ready', resolved: 25, meanDays: 10 })), comparison: null }).unavailable).toBe(true);
    expect(caseworkCard('ready:casework', { state: 'ready', counts: 'cases', weeks: weeks(() => ({ state: 'ready', opened: 0, resolved: 0 })), status: { state: 'ready', open: 0, resolved: 0 } }).unavailable).toBe(true);
    // A members answer from an older shape (a mean, no bands) is not a figure either.
    expect(caseworkCard('ready:days-to-resolve', { state: 'ready', ...members, weeks: weeks(() => ({ state: 'ready', meanDays: 10 })) }).unavailable).toBe(true);
  });

  it('draws only released weeks of the resolution rate, never a withheld or empty week as zero', () => {
    const card = caseworkCard('ready:resolution-rate', { state: 'ready', ...members, days: 60, weeks: weeks((index) => index === 7 ? { state: 'ready', cohort: 51, resolved: 25, percentage: 49 } : index === 6 ? { state: 'withheld', percentage: null } : { state: 'no_eligible_records', percentage: null }) });
    expect(card.rows).toEqual([{ label: 'Week of November 16', value: 49 }]);
    expect(card.trend).toMatchObject({ series: 'workers resolved in 60 days (%)', marks: [{ axis: '11/16', name: 'week of Nov 16', spoken: 'Week of November 16' }] });
    expect(card.message).toBe('One week is withheld to protect privacy: too few workers are behind it to share safely. 6 weeks have no eligible records.');
    const all = caseworkCard('ready:resolution-rate', { state: 'ready', ...members, weeks: weeks(() => ({ state: 'withheld' })) });
    expect(all).toMatchObject({ rows: [], message: CASEWORK_WITHHELD });
    expect(all.trend).toBeUndefined();
    expect(caseworkCard('ready:resolution-rate', { state: 'ready', ...members, weeks: weeks(() => ({ state: 'no_eligible_records' })) }).message).toBe('No issue reached its sixtieth day in these weeks.');
    expect(caseworkCard('ready:resolution-rate', { state: 'ready', ...members, weeks: weeks(() => ({ state: 'ready', percentage: 140 })) }).unavailable).toBe(true);
    expect(caseworkCard('ready:resolution-rate', { state: 'ready', ...members, weeks: weeks(() => ({ state: 'ready', percentage: 1 })).slice(1) }).unavailable).toBe(true);
  });

  it('draws the latest released week of days to resolve as three bands of workers, with no average (#12669)', () => {
    const card = caseworkCard('ready:days-to-resolve', { state: 'ready', ...members, weeks: weeks((index) => index === 5 ? { state: 'ready', under30: 30, from30to60: 0, over60: 0 } : index === 6 ? { state: 'ready', under30: 25, from30to60: 26, over60: 0 } : index === 7 ? { state: 'withheld' } : { state: 'no_eligible_records' }) });
    expect(card.rows).toEqual([{ label: 'Under 30 days', value: 25 }, { label: '30 to 60 days', value: 26 }, { label: 'Over 60 days', value: 0 }]);
    expect(card.subtitle).toBe('Week of November 9, workers');
    expect(card.trend).toBeUndefined();
    expect(card.message).toBe('One week is withheld to protect privacy: too few workers are behind it to share safely. 5 weeks have no eligible records.');
    expect(card.countedFrom).toContain('No average is shown');
    expect(caseworkCard('ready:days-to-resolve', { state: 'ready', ...members, weeks: weeks(() => ({ state: 'withheld' })) })).toMatchObject({ rows: [], message: CASEWORK_WITHHELD });
    expect(caseworkCard('ready:days-to-resolve', { state: 'ready', ...members, weeks: weeks(() => ({ state: 'no_eligible_records' })) }).message).toBe('No issue was first resolved in these weeks.');
    expect(caseworkCard('ready:days-to-resolve', { state: 'ready', ...members, weeks: weeks(() => ({ state: 'ready', under30: 25, from30to60: null, over60: 0 })) }).unavailable).toBe(true);
  });

  it('shows the eight weeks of Issue work as distinct workers only when every week is released', () => {
    const ready = weeks((index) => ({ state: 'ready', opened: index >= 6 ? 25 : 0, resolved: index === 7 ? 25 : 0 }));
    // The same 25 members opened a case in two weeks: 25 members, not 50.
    const card = caseworkCard('ready:casework', { state: 'ready', ...members, weeks: ready, status: { state: 'ready', opened: 25, resolvedInWeeks: 25, open: 25, resolved: 25 }, tags: { state: 'unavailable' } });
    expect(card.rows).toEqual([{ label: 'Workers who opened an issue', value: 25 }, { label: 'Workers with one resolved', value: 25 }, { label: 'Of those who opened one, still open', value: 25 }, { label: 'Of those who opened one, now resolved', value: 25 }]);
    expect(card.notCounted).toContain('Tags are not shown');
    const gap = caseworkCard('ready:casework', { state: 'ready', ...members, weeks: ready.map((week, index) => index === 3 ? { weekStart: week.weekStart, state: 'withheld' } : week), status: { state: 'withheld' } });
    expect(gap.rows).toEqual([]);
    expect(gap.message).toContain('no eight-week figure is shown');
    const statusHidden = caseworkCard('ready:casework', { state: 'ready', ...members, weeks: ready, status: { state: 'withheld', opened: null } });
    expect(statusHidden).toMatchObject({ rows: [], message: CASEWORK_COPY.en.casework.statusWithheld });
    const none = caseworkCard('ready:casework', { state: 'ready', ...members, weeks: weeks(() => ({ state: 'ready', opened: 0, resolved: 0 })), status: { state: 'no_eligible_records', opened: 0, resolvedInWeeks: 0, open: 0, resolved: 0 } });
    expect(none.message).toBe('No worker opened or resolved an issue in these weeks.');
    // Still open or now resolved above the members who opened one is not a figure.
    expect(caseworkCard('ready:casework', { state: 'ready', ...members, weeks: ready, status: { state: 'ready', opened: 20, resolvedInWeeks: 2, open: 21, resolved: 2 } }).unavailable).toBe(true);
  });

  it('speaks Spanish in a Spanish workspace: titles, states, rows, bands and week names', () => {
    expect(CASEWORK_CHARTS.map((chart) => caseworkTitle(chart.key, 'es'))).toEqual(['Asuntos abiertos y vencidos', 'Tasa de resolución', 'Días para resolver un asunto', 'Gestión de asuntos']);
    expect(weekMark('2026-11-09', 'es')).toEqual({ axis: '9/11', name: 'semana del 9 de nov', spoken: 'Semana del 9 de noviembre' });
    const withheld = caseworkCard('ready:open-overdue', { state: 'withheld' }, 'es');
    expect(withheld).toMatchObject({ title: 'Asuntos abiertos y vencidos', message: CASEWORK_COPY.es.withheld, privacy: CASEWORK_COPY.es.privacy, period: 'Campaña · hoy' });
    expect(caseworkCard('ready:casework', { state: 'unavailable', reason: 'no_grievance_procedure' }, 'es').message).toBe(CASEWORK_COPY.es.noProcedure);
    expect(caseworkCard('ready:casework', null, 'es').message).toBe('Estas cifras no se cargaron. Actualiza para intentarlo de nuevo.');
    expect(caseworkCard('ready:open-overdue', { state: 'ready', ...members, open: 26, overdue: 25, resolvedThisMonth: 3 }, 'es').rows.map((row) => row.label)).toEqual(['Trabajadores con un asunto abierto', 'Trabajadores con un asunto vencido', 'Trabajadores con uno resuelto este mes']);
    const days = caseworkCard('ready:days-to-resolve', { state: 'ready', ...members, weeks: weeks((index) => index === 7 ? { state: 'ready', under30: 25, from30to60: 0, over60: 0 } : { state: 'withheld' }) }, 'es');
    expect(days.subtitle).toBe('Semana del 16 de noviembre, trabajadores');
    expect(days.rows).toEqual([{ label: 'Menos de 30 días', value: 25 }, { label: 'De 30 a 60 días', value: 0 }, { label: 'Más de 60 días', value: 0 }]);
    expect(days.message).toBe('7 semanas están ocultas para proteger la privacidad: hay muy pocos trabajadores detrás para compartirlas con seguridad.');
    // Every English line has a Spanish line, and none is left in English.
    const flat = (value: unknown): string[] => typeof value === 'string' ? [value] : Array.isArray(value) ? (value as unknown[]).flatMap(flat) : value !== null && typeof value === 'object' ? Object.values(value as Record<string, unknown>).flatMap(flat) : [];
    const english = flat(CASEWORK_COPY.en), spanish = flat(CASEWORK_COPY.es);
    expect(spanish).toHaveLength(english.length);
    for (const [index, line] of english.entries()) if (line.length > 3) expect(spanish[index], line).not.toBe(line);
    // No line states a fixed floor number (the floor is the organization's own).
    for (const line of [...english, ...spanish]) expect(line, line).not.toMatch(/\b25\b/);
  });
});
