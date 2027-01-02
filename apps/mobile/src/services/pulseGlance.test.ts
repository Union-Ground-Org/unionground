import { describe, expect, it, vi } from 'vitest';
import { caseworkCard } from '../lib/pulseCasework';
import type { PulseCard } from '../lib/pulseCatalog';
import { spokenCardFigures } from '../lib/spokenPulse';
import { glanceCard, type GlanceCards } from './pulseGlance';
import { loadReadyPulseChart, type LoadedPulseKey } from './pulseReadyCharts';

vi.mock('./supabase', () => ({ createCapturedSessionRpcClient: vi.fn() }));

const CHAPTER = 'chapter-a';
const open = { state: 'ready', counts: 'members', open: 40, overdue: 0, resolvedThisMonth: 30 };
const turnout = { state: 'ready', chapterId: CHAPTER, rows: ['2026-08', '2026-09', '2026-10', '2026-11'].map((month, index) => ({ month, attended: 40 + index, rsvps: 30 + index })) };
const actions = { state: 'ready', chapterId: CHAPTER, rows: [{ month: '2026-10', value: 55 }, { month: '2026-11', value: 0 }] };
type Lang = 'en' | 'es';

/** The chart's own card, as the screen loads it from the server's answer. */
function card(key: LoadedPulseKey, answer: unknown, language: Lang): Promise<PulseCard> {
  const reply = Promise.resolve({ data: answer, error: null });
  const client = { rpc: () => Object.assign(reply, { abortSignal: () => reply }) };
  return loadReadyPulseChart(() => client as never, { organizationID: 'org', chapterID: CHAPTER, callerID: 'reader', hat: 'president' }, key, language, new AbortController().signal);
}
const cards = async ({ cases = open, meetings = turnout, joined = actions }: { cases?: unknown; meetings?: unknown; joined?: unknown } = {}, language: Lang = 'en'): Promise<GlanceCards> => ({
  'ready:open-overdue': caseworkCard('ready:open-overdue', cases, language), 'ready:meeting-turnout': await card('ready:meeting-turnout', meetings, language), 'ready:member-actions': await card('ready:member-actions', joined, language),
});
const lines = ({ rows }: PulseCard) => rows.map((row) => `${row.label}: ${row.hidden ? 'HIDDEN' : row.words ?? row.value}`);

describe('At a glance (#13551, chart 10)', () => {
  it('repeats the newest figure of three loaded cards, each with its own time, and a counted zero as 0', async () => {
    const shown = glanceCard(await cards(), 'en');
    expect(lines(shown)).toEqual(['Workers with an open issue · today: 40', 'Check-ins · November 2026: 43', 'RSVPs · November 2026: 33', 'Action sign-ups · November 2026: 0']);
    // Different measures never share a scale, and nothing is left to explain.
    expect(shown).toMatchObject({ title: 'At a glance', separateMeasures: true, message: undefined, unavailable: false });
  });

  it('says that nobody has an issue in words, not as 0, and keeps the zero of a ready answer', async () => {
    const none = { state: 'no_eligible_records', counts: 'members', open: 0, overdue: 0, resolvedThisMonth: 0 };
    expect(lines(glanceCard(await cards({ cases: none }), 'en'))[0]).toBe('Workers with an open issue: None yet');
    expect(lines(glanceCard(await cards({ cases: { ...open, open: 0 } }), 'en'))[0]).toBe('Workers with an open issue · today: 0');
  });

  it('says Loading, Hidden, None yet, Not available and Didn’t load apart, and never a 0 for any of them', async () => {
    const some = await cards({ cases: { state: 'withheld' }, joined: { state: 'calendar_unavailable' } });
    const waiting = glanceCard({ ...some, 'ready:meeting-turnout': 'loading' }, 'en');
    expect(lines(waiting)).toEqual(['Workers with an open issue: HIDDEN', 'Meeting check-ins: Loading', 'Yes RSVPs: Loading', 'Action sign-ups: Not available']);
    expect(waiting.message).toBe('Hidden to protect a small group.');
    const partly = glanceCard({ ...await cards({ cases: { state: 'unavailable', reason: 'no_grievance_procedure' }, joined: { state: 'missing' } }), 'ready:meeting-turnout': 'unavailable' }, 'en');
    expect(lines(partly)).toEqual(['Workers with an open issue: Not available', 'Meeting check-ins: Didn’t load', 'Yes RSVPs: Didn’t load', 'Action sign-ups: None yet']);
    expect(partly.message).toBe('Some figures didn’t load. Refresh to try again.');
    // A card whose own read failed is the same as no card.
    expect(lines(glanceCard(await cards({ cases: null, meetings: null }), 'en')).slice(0, 2)).toEqual(['Workers with an open issue: Didn’t load', 'Meeting check-ins: Didn’t load']);
    const every = (state: 'loading' | 'unavailable') => glanceCard({ 'ready:open-overdue': state, 'ready:meeting-turnout': state, 'ready:member-actions': state }, 'en');
    expect(every('loading')).toMatchObject({ rows: [], unavailable: false, message: 'Checking figures…' });
    expect(every('unavailable')).toMatchObject({ rows: [], unavailable: true });
  });

  it.each<[Lang, string]>([['en', 'None yet, or hidden'], ['es', 'Todavía no hay, o está oculto']])('says the same of a turnout nobody is in and of one that is refused (%s)', async (language, words) => {
    const [empty, refused] = await Promise.all(['no_eligible_records', 'withheld'].map(async (state) => glanceCard(await cards({ meetings: { state } }, language), language)));
    expect(empty).toEqual(refused);
    expect(lines(empty!).slice(1, 3).every((line) => line.endsWith(`: ${words}`))).toBe(true);
    expect(empty!.message).toBeUndefined();
  });

  it('keeps the whole card closed while the quarterly survey is owed', async () => {
    expect(glanceCard(await cards({ joined: { state: 'locked' } }), 'en')).toMatchObject({ rows: [], message: 'Complete the quarterly survey to see these statistics.' });
  });

  it('is in Spanish on screen and for a screen reader', async () => {
    const shown = glanceCard(await cards({ cases: { state: 'withheld' } }, 'es'), 'es');
    expect(shown).toMatchObject({ title: 'De un vistazo', message: 'Oculto para proteger a un grupo pequeño.' });
    const words = (text: string) => text === 'Hidden' ? 'Oculto' : text;
    expect(spokenCardFigures(shown, 'es', words as never, (label) => label)).toBe('Trabajadores con un asunto abierto: Oculto. Asistencias · noviembre de 2026: 43. Confirmaciones · noviembre de 2026: 33. Inscripciones en acciones · noviembre de 2026: 0. Oculto para proteger a un grupo pequeño.');
  });
});
