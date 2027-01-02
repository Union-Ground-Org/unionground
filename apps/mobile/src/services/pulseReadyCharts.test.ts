import type { Session } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';
import { loadReadyPulseChart, type LoadedPulseKey } from './pulseReadyCharts';
import { createCapturedSessionRpcClient } from './supabase';

const server = vi.hoisted(() => ({ client: vi.fn() }));
vi.mock('./supabase', () => ({ createCapturedSessionRpcClient: server.client }));

const session = { user: { id: 'reader' } } as Session;
const scope: Parameters<typeof loadReadyPulseChart>[1] = { chapterID: 'chapter-a', organizationID: 'org-a', callerID: session.user.id, hat: 'president' };
const getClient = () => createCapturedSessionRpcClient(session);
function fixture(data: unknown, matches: unknown = [], publisherPages: unknown[] = []) {
  const rows = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    abortSignal: vi.fn().mockResolvedValue({ data: matches, error: null }) };
  const abortSignal = vi.fn().mockResolvedValue({ data, error: null });
  const publisher = vi.fn().mockImplementation(() => Promise.resolve({ data: publisherPages.shift(), error: null }));
  const client = { rpc: vi.fn((name: string) => ({
    abortSignal: name === 'list_my_member_notices' ? publisher : abortSignal,
  })), from: vi.fn(() => rows) };
  server.client.mockReturnValue(client);
  return { ...client, rows, abortSignal };
}
const poll = { state: 'ready', pollId: 'poll', total: 60, options: [
  { id: 'tue', label: 'Tuesday', votes: 0 },
  { id: 'wed', label: 'Wednesday', votes: 30 },
  { id: 'thu', label: 'Thursday', votes: 30 },
] };
const notice = { state: 'ready', notices: [
  { id: 'notice', state: 'ready', title: 'Worksite update', read: 30, unread: 30, audience: 60 },
] };
const load = (key: LoadedPulseKey) => loadReadyPulseChart(getClient, scope, key, 'en', new AbortController().signal);

afterEach(() => { vi.clearAllMocks(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('phone ready Pulse charts', () => {
  it('displays the released daily data in Spanish and discards a different campaign’s reply', async () => {
    const key = 'ready:weekly-activity';
    const result = { state: 'ready', chapterId: 'chapter-a', weekStart: '2026-11-30', granularity: 'day',
      days: ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']
        .map((date, index) => ({ date, count: index ? 0 : 30 })) };
    writeSpanishDatesAsAnIphone(); // Record 15653
    const client = fixture(result);
    const card = await loadReadyPulseChart(getClient, { ...scope, hat: 'steward' }, key, 'es', new AbortController().signal);
    expect(client.rpc).toHaveBeenCalledWith('get_pulse_weekly_activity', { p_chapter_id: 'chapter-a', p_hat: 'steward' });
    expect(card).toMatchObject({ title: 'Actividad semanal', message: expect.stringContaining('se agrupan por día'), goals: false });
    expect(card.rows[0]).toEqual({ label: 'lunes', value: 30 });
    expect(card.period).toBe('Semana del 30 nov');
    expect(card.activityWeek).toBeUndefined();
    fixture({ ...result, chapterId: 'chapter-b' });
    expect(await load(key)).toMatchObject({ rows: [], unavailable: true });
    fixture({ state: 'withheld' });
    expect(await load(key)).toMatchObject({ rows: [], message: expect.stringContaining('nothing to show yet, or too few people') });
  });

  it('plots only the selected campaign’s released months and localizes the labels', async () => {
    const payload = { state: 'ready', chapterId: 'chapter-a', rows: [{ month: '2026-09', value: 0 }, { month: '2026-11', value: 50 }] };
    const client = fixture(payload);
    const card = await loadReadyPulseChart(getClient, scope, 'ready:member-actions', 'es', new AbortController().signal);
    expect(client.rpc).toHaveBeenCalledWith('get_pulse_member_actions', { p_chapter_id: 'chapter-a', p_hat: 'president' });
    expect(client.from).not.toHaveBeenCalled();
    expect(card).toMatchObject({
      title: 'Acciones de los trabajadores', goals: false,
      trend: { series: 'inscripciones', marks: [{ axis: 'S' }, { axis: 'N' }] },
      rows: [{ label: expect.stringContaining('septiembre'), value: 0 }, { label: expect.stringContaining('noviembre'), value: 50 }],
    });
    fixture({ ...payload, chapterId: 'wrong-chapter' });
    expect(await load('ready:member-actions')).toMatchObject({ rows: [], unavailable: true });
    fixture({ ...payload, rows: [...payload.rows].reverse() });
    expect(await load('ready:member-actions')).toMatchObject({ rows: [], unavailable: true });
    fixture({ ...payload, state: 'calendar_unavailable' });
    expect(await load('ready:member-actions')).toMatchObject({ rows: [], message: expect.stringContaining('different calendar') });
    fixture({ ...payload, state: 'locked' });
    expect(await load('ready:member-actions')).toMatchObject({ rows: [], message: 'Complete the quarterly survey to see these statistics.' });
  });

  it('requests Meeting turnout for the captured campaign and hat and leaves withheld figures empty', async () => {
    const client = fixture({ state: 'withheld', rows: [{ month: '2026-10', attended: 7, rsvps: 6 }] });
    const turnout = await load('ready:meeting-turnout');
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith('get_pulse_meeting_turnout', { p_chapter_id: 'chapter-a', p_hat: 'president' });
    expect(client.from).not.toHaveBeenCalled();
    expect(turnout).toMatchObject({ rows: [], message: expect.stringContaining('nothing to show yet, or too few people') });
  });

  it('pairs released check-ins and RSVPs only for four consecutive months of the captured campaign', async () => {
    const payload = { state: 'ready', chapterId: 'chapter-a', rows: [
      { month: '2026-07', attended: 0, rsvps: 44 },
      { month: '2026-08', attended: 46, rsvps: 41 },
      { month: '2026-09', attended: 42, rsvps: 50 },
      { month: '2026-10', attended: 52, rsvps: 51 },
    ] };
    const read = () => loadReadyPulseChart(getClient, scope, 'ready:meeting-turnout', 'es', new AbortController().signal);
    fixture(payload);
    const card = await read();
    expect(card.rows.map(({ value }) => value)).toEqual([0, 46, 42, 52]);
    expect(card.comparison).toEqual({ label: 'Confirmaciones', values: [44, 41, 50, 51] });
    expect(card.trend?.marks[1]?.spoken).toBe('agosto de 2026');
    fixture({ ...payload, chapterId: 'chapter-b' });
    expect(await read()).toMatchObject({ rows: [], unavailable: true });
    fixture({ ...payload, rows: [...payload.rows.slice(0, -1), { month: '2026-11', attended: 52, rsvps: 51 }] });
    expect(await read()).toMatchObject({ rows: [], unavailable: true });
  });

  it('says people only when the server says it counted people (#13551, 3c)', async () => {
    const days = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'].map((date) => ({ date, count: 30 }));
    const week = { state: 'ready', chapterId: 'chapter-a', weekStart: '2026-11-30' };
    const read = (key: LoadedPulseKey, language: 'en' | 'es') => loadReadyPulseChart(getClient, scope, key, language, new AbortController().signal);
    fixture({ ...week, granularity: 'week', total: 30 });
    expect(await read('ready:weekly-activity', 'en')).toMatchObject({ rows: [{ label: 'Interactions in the week', value: 30 }], countedFrom: expect.stringContaining('more than one interaction') });
    fixture({ ...week, granularity: 'week', total: 30, counts: 'people' });
    expect(await read('ready:weekly-activity', 'en')).toMatchObject({ rows: [{ label: 'People active in the week', value: 30 }], countedFrom: expect.stringContaining('Each person counts once') });
    fixture({ ...week, granularity: 'day', days, counts: 'people' });
    expect(await read('ready:weekly-activity', 'es')).toMatchObject({ message: 'Las personas se cuentan por día para proteger la privacidad.', countedFrom: expect.stringContaining('Cada persona cuenta una vez') });
    fixture({ ...week, granularity: 'day', days, counts: 'visits' });
    expect(await read('ready:weekly-activity', 'en')).toMatchObject({ rows: [], unavailable: true });

    const months = { state: 'ready', chapterId: 'chapter-a', rows: ['2026-07', '2026-08', '2026-09', '2026-10'].map((month) => ({ month, attended: 40, rsvps: 30 })) };
    fixture({ ...months, counts: 'people' });
    expect(await read('ready:meeting-turnout', 'es')).toMatchObject({ trend: { series: 'Personas que asistieron' }, comparison: { label: 'Personas que respondieron que sí' }, countedFrom: expect.stringContaining('Cada persona cuenta una vez al mes') });
    fixture({ ...months, counts: 'visits' });
    expect(await read('ready:meeting-turnout', 'en')).toMatchObject({ rows: [], unavailable: true });
  });

  it.each<LoadedPulseKey>(['ready:weekly-activity', 'ready:meeting-turnout'])('gives one answer when %s has nobody to count and when it is refused (#13551, 3c)', async (key) => {
    const languages: ('en' | 'es')[] = ['en', 'es'];
    for (const language of languages) {
      const [empty, refused] = await Promise.all(['no_eligible_records', 'withheld'].map((state) => { fixture({ state }); return loadReadyPulseChart(getClient, scope, key, language, new AbortController().signal); }));
      expect(empty).toEqual(refused);
      expect(empty).toMatchObject({ rows: [], unavailable: false, message: language === 'en' ? 'There is nothing to show yet, or too few people are behind these figures to show them safely.' : 'Todavía no hay nada que mostrar, o hay muy pocas personas detrás de estas cifras para mostrarlas sin riesgo.' });
    }
  });

  it('draws four months of turnout or none: a month without its figure is no answer (#13551, 3c)', async () => {
    const rows = ['2026-07', '2026-08', '2026-09', '2026-10'].map((month) => ({ month, attended: 40 as number | null, rsvps: 30 as number | null }));
    const fields: ('attended' | 'rsvps')[] = ['attended', 'rsvps'];
    for (const field of fields) {
      fixture({ state: 'ready', chapterId: 'chapter-a', counts: 'people', rows: rows.map((row, index) => index === 1 ? { ...row, [field]: null } : row) });
      expect(await load('ready:meeting-turnout')).toMatchObject({ rows: [], unavailable: true });
    }
  });

  it('draws a campaign poll against its released total and preserves a released zero', async () => {
    const client = fixture(poll, [{ id: 'poll' }]);
    const card = await loadReadyPulseChart(getClient, scope, 'ready:meeting-night-poll', 'es', new AbortController().signal);
    expect(server.client).toHaveBeenCalledWith(session);
    expect(client.rpc).toHaveBeenCalledWith('get_pulse_meeting_poll');
    expect(client.from).toHaveBeenCalledWith('chapter_channel_polls');
    expect(client.rows.eq.mock.calls).toEqual([['id', 'poll'], ['chapter_id', 'chapter-a']]);
    expect(card).toMatchObject({ title: 'Encuesta sobre la noche de reunión', goals: true, unavailable: false });
    expect(card.rows.map(({ value }) => value)).toEqual([0, 60, 30, 60, 30, 60]);
  });

  it('draws a publisher’s released figures even when the publisher is outside the notice audience', async () => {
    const client = fixture(notice, [], [{ notices: [{ id: 'notice', audience: 'chapter', chapterId: 'chapter-a', readCount: 9 }], hasMore: false }]);
    const card = await load('ready:notice-reach');
    expect(client.rpc.mock.calls).toEqual([['get_pulse_notice_reach'], ['list_my_member_notices', { p_limit: 50 }]]);
    expect(client.from).not.toHaveBeenCalled();
    expect(card.rows).toMatchObject([{ subject: 'Worksite update', value: 30 }, { subject: 'Worksite update', value: 60 }]);
  });

  it('finds a released notice past five pages and checks its organization', async () => {
    const stamp = '2026-11-20T12:34:56.123456+00:00';
    const client = fixture(notice, [{ id: 'notice' }], [
      ...Array.from({ length: 6 }, (_, index) => ({ notices: [{ id: `other-${6 - index}`, publishedAt: stamp }], hasMore: true })),
      { notices: [{ id: 'notice', audience: 'organization' }], hasMore: false },
    ]);
    const card = await load('ready:notice-reach');
    expect(client.rpc).toHaveBeenLastCalledWith('list_my_member_notices', { p_limit: 50, p_before_id: 'other-1', p_before_published: stamp });
    expect(client.from).toHaveBeenCalledWith('member_broadcasts');
    expect(client.rows.eq.mock.calls).toEqual([['organization_id', 'org-a'], ['created_by', 'reader'], ['audience_scope', 'organization']]);
    expect(client.rows.in).toHaveBeenCalledWith('id', ['notice']);
    expect(card.rows.map(({ value }) => value)).toEqual([30, 60]);
  });

  it('keeps other campaign and other tenant figures and names out of the card', async () => {
    fixture(notice, [], [{ notices: [{ id: 'notice', audience: 'chapter', chapterId: 'chapter-b' }] }]);
    const reach = await load('ready:notice-reach');
    fixture(notice, [], [{ notices: [{ id: 'notice', audience: 'organization' }] }]);
    const foreignOrganization = await load('ready:notice-reach');
    fixture(poll, []);
    const votes = await load('ready:meeting-night-poll');
    for (const card of [reach, foreignOrganization, votes]) {
      expect(card).toMatchObject({ unavailable: true, rows: [] });
      expect(JSON.stringify(card)).not.toMatch(/Worksite update|Wednesday/);
    }
  });

  it.each([
    ['withheld', 'withheld to protect'],
    ['no_eligible_records', 'no eligible records'],
    ['unavailable', 'could not be verified'],
  ])('does not consume figures or verify IDs when the server returns %s', async (state, message) => {
    const client = fixture({ ...poll, state });
    const card = await load('ready:meeting-night-poll');
    expect(card.rows).toEqual([]);
    expect(card.message).toContain(message);
    expect(client.from).not.toHaveBeenCalled();
  });

  it('refuses inconsistent released counts and bounds a stalled read', async () => {
    const client = fixture({ ...poll, total: 75 }, [{ id: 'poll' }]);
    expect(await load('ready:meeting-night-poll')).toMatchObject({ unavailable: true, rows: [] });
    vi.useFakeTimers();
    client.abortSignal.mockImplementationOnce(() => new Promise(() => {}));
    const loading = load('ready:meeting-night-poll');
    await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS);
    expect(await loading).toMatchObject({ unavailable: true, rows: [] });
  });
});
