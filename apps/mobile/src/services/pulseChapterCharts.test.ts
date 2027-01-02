import type { Session } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAPTER_CHART_COPY, CHAPTER_CHART_READS, chapterChartFigures, type ChapterChartKey } from './pulseChapterCharts';
import { isReadyPulseKey, loadReadyPulseChart, readyPulseGroup, readyPulseTitle } from './pulseReadyCharts';
import { createCapturedSessionRpcClient } from './supabase';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';

const server = vi.hoisted(() => ({ client: vi.fn() }));
vi.mock('./supabase', () => ({ createCapturedSessionRpcClient: server.client }));
const session = { user: { id: 'reader' } } as Session;

// #13551. The payloads are what the two reads send (tests/pulse-four-charts-db.test.js).
const KEYS = Object.keys(CHAPTER_CHART_READS) as ChapterChartKey[];
const base = { state: 'ready', chapterId: 'chapter-a' };
const coverage = { ...base, covered: 1, total: 2, rows: [{ worksite: 'North shop', covered: true }, { worksite: 'Sur', covered: false, stewards: 0 }] };
const score = { ...base, days: 180, firstDay: '2026-06-04', lastDay: '2026-11-30', score: 40, parts: [
  { kind: 'meeting_check_in', most: 30, points: 7 }, { kind: 'qa_contribution', most: 25, points: 7 }, { kind: 'event_rsvp', most: 15, points: 8 },
  { kind: 'poll_vote', most: 10, points: 8 }, { kind: 'survey_response', most: 10, points: 10 }, { kind: 'authorized_contact', most: 10, points: 0 }] };
const ANSWERS: Record<ChapterChartKey, Record<string, unknown>> = { 'ready:steward-coverage': coverage, 'ready:engagement-score': score };

const scope = { chapterID: 'chapter-a', organizationID: 'org-a', callerID: 'reader', hat: 'vp' as const };
const load = (key: ChapterChartKey, data: unknown, error: unknown = null, language: 'en' | 'es' = 'en') => {
  const rpc = vi.fn(() => ({ abortSignal: vi.fn().mockResolvedValue({ data, error }) }));
  server.client.mockReturnValue({ rpc, from: vi.fn() });
  return { card: loadReadyPulseChart(() => createCapturedSessionRpcClient(session), scope, key, language, new AbortController().signal), rpc };
};

afterEach(() => { vi.clearAllMocks(); });

describe('the two campaign charts (#13551)', () => {
  it.each(KEYS)('%s asks its own read for the open campaign and hat, in the workers group', async (key) => {
    const { card, rpc } = load(key, ANSWERS[key]);
    expect((await card).unavailable).toBe(false);
    expect(rpc).toHaveBeenCalledExactlyOnceWith(CHAPTER_CHART_READS[key], { p_chapter_id: 'chapter-a', p_hat: 'vp' });
    expect(isReadyPulseKey(key)).toBe(true);
    expect(readyPulseGroup(key)).toBe('Workers');
    expect(readyPulseTitle(key, 'es')).toBe(CHAPTER_CHART_COPY[key].es[0]);
  });

  it.each(KEYS)('%s says why it has no figures, and never shows an answer it cannot check', async (key) => {
    expect(await load(key, { state: 'withheld' }).card).toMatchObject({ rows: [], message: expect.stringContaining('protect workers’ privacy') });
    expect(await load(key, { state: 'no_eligible_records' }).card).toMatchObject({ rows: [], message: 'There are no eligible records to show yet.' });
    expect(await load(key, { state: 'locked' }).card).toMatchObject({ rows: [], message: expect.stringContaining('quarterly survey') });
    for (const data of [{ state: 'unavailable' }, { ...ANSWERS[key], chapterId: 'chapter-b' }, { state: 'ready', chapterId: 'chapter-a' }, null])
      expect(await load(key, data).card).toMatchObject({ rows: [], unavailable: true });
    expect(await load(key, null, { code: '42501' }).card).toMatchObject({ rows: [], unavailable: true });
  });

  it('leads committee coverage with the worksites, and says which have a committee member when the numbers are hidden', async () => {
    const card = await load('ready:steward-coverage', coverage).card;
    expect(card).toMatchObject({ hero: { figure: '1', name: 'of 2 worksites' }, message: 'The number of committee members at each worksite is hidden to protect a small group.' });
    expect(card.rows).toEqual([{ label: 'North shop', asWritten: true, value: 0, words: 'Has a committee member' }, { label: 'Sur', asWritten: true, value: 0, words: 'No committee member' }]);
    const numbers = { ...coverage, rows: [{ worksite: 'North shop', covered: true, stewards: 27 }, coverage.rows[1]] };
    const full = await load('ready:steward-coverage', numbers, null, 'es').card;
    expect(full.rows).toEqual([{ label: 'North shop', asWritten: true, value: 27 }, { label: 'Sur', asWritten: true, value: 0 }]);
    expect(full).toMatchObject({ hero: { figure: '1', name: 'de 2 centros' }, message: undefined });
    // A headline that does not match its own worksites is not shown.
    for (const bad of [{ covered: 2 }, { total: 3 }, { rows: [{ worksite: ' ', covered: true }, coverage.rows[1]] }, { rows: [{ worksite: 'North shop', covered: false, stewards: 4 }, coverage.rows[1]] }])
      expect(chapterChartFigures('ready:steward-coverage', { ...coverage, ...bad }, 'chapter-a', 'en')).toBeNull();
  });

  it('shows the score out of 100 with its exact dates, and its parts against their most', async () => {
    const card = await load('ready:engagement-score', score).card;
    expect(card).toMatchObject({ hero: { figure: '40', name: 'of 100' }, period: 'June 4, 2026 to November 30, 2026', goals: true });
    expect(card.rows).toHaveLength(12);
    expect(card.rows.slice(0, 2)).toEqual([
      { subject: 'Meeting check-ins', value: 7, measure: 'points', label: 'Meeting check-ins · points' },
      { subject: 'Meeting check-ins', value: 30, measure: 'most possible', label: 'Meeting check-ins · most possible' }]);
    const spanish = await load('ready:engagement-score', { ...score, parts: null }, null, 'es').card;
    expect(spanish).toMatchObject({ hero: { figure: '40', name: 'de 100' }, period: 'Del 4 de junio de 2026 al 30 de noviembre de 2026', rows: [], message: 'Lo que forma el índice está oculto para proteger a un grupo pequeño.' });
    for (const bad of [{ score: 101 }, { score: 39.9 }, { score: '43' }, { days: 30 }, { lastDay: 'soon' }, { parts: score.parts.slice(1) }, { parts: [...score.parts.slice(1), { kind: 'logins', most: 30, points: 1 }] }, { parts: [{ ...score.parts[0], points: 31 }, ...score.parts.slice(1)] }])
      expect(chapterChartFigures('ready:engagement-score', { ...score, ...bad }, 'chapter-a', 'en')).toBeNull();
  });

  it('writes Spanish days first on an iPhone too, whose own date data puts the month first', () => {
    writeSpanishDatesAsAnIphone();
    try {
      expect(new Intl.DateTimeFormat('es-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date('2026-12-14T12:00:00Z'))).toBe('dic 14');
      expect(chapterChartFigures('ready:engagement-score', score, 'chapter-a', 'es')).toMatchObject({ period: 'Del 4 de junio de 2026 al 30 de noviembre de 2026' });
    } finally { vi.restoreAllMocks(); }
  });

  it('states no fixed floor number and no role in lower case', () => {
    for (const key of KEYS) for (const language of ['en', 'es'] as const) {
      const text = CHAPTER_CHART_COPY[key][language].join(' ');
      expect(text).not.toMatch(/\b(10|25)\b|\bsteward|\bdelegad/);
      expect(CHAPTER_CHART_COPY[key][language].every((line) => line.trim().length > 0)).toBe(true);
    }
  });
});
