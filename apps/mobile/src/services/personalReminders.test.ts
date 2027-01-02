import { pickedInstant } from '../lib/dateTimeChoice';
import { beforeEach, expect, it, vi } from 'vitest';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import {
  createReminder,
  listPersonalReminders,
  readPersonalReminderClock,
  recheckReminder,
  reminderHomeZone,
  reminderProblem,
  TRANSPORT_LOCK_MS,
} from './personalReminders';

const home = 'Asia/Kathmandu';
const zones = { released: true, organization: { timeZone: 'Europe/Berlin' }, personTimeZone: home,
  chapters: [{ chapterId: 'away' }], memberClock: { chapterId: 'away', timeZone: 'America/Phoenix' } };
const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: unknown }>>();
const writer = stubSessionWriter(() => ({ rpc }), 'a');
const baseWhen = Date.now() + 86400000;
const whenAt = (offsetMs: number) => new Date(baseWhen + offsetMs);
const rowFor = (title: string, when: Date, id = 'a') => ({ id, title, remindAt: when.toISOString(), status: 'scheduled', repeat: 'none' });
const empty = { data: { items: [], nextCursor: null } };

beforeEach(() => {
  rpc.mockReset().mockImplementation(async (name) => name === 'get_group_time_zones'
    ? { data: zones } : name === 'list_personal_reminders' ? empty : { data: rowFor('Bring notes', whenAt(0)) });
});

it('reads all 200 tied reminders, carrying the exact last time and id through page four', async () => {
  const tied = '2027-02-01T09:14:01.123456+00:00';
  const rows = Array.from({ length: 200 }, (_, i) => ({ id: String(i).padStart(3, '0'), title: 'Call', remindAt: tied }));
  for (const start of [0, 50, 100, 150]) {
    const items = rows.slice(start, start + 50);
    rpc.mockResolvedValueOnce({ data: { items, nextCursor: start === 150 ? null : items.at(-1) } });
  }
  expect(await listPersonalReminders(writer)).toEqual(rows);
  expect(rpc.mock.calls).toEqual([null, '049', '099', '149'].map(id => ['list_personal_reminders',
    { p_after_id: id, p_after_remind_at: id ? tied : null, p_limit: 50 }]));
});

it('refuses a broken cursor, a repeated row and a time without an offset', async () => {
  const item = rowFor('Bring notes', whenAt(0));
  for (const page of [{ items: [item], nextCursor: { ...item, id: 'b' } }, { items: [item, item], nextCursor: null },
    { items: [{ ...item, remindAt: '2027-02-01T09:14' }], nextCursor: null }]) {
    rpc.mockResolvedValueOnce({ data: page });
    await expect(listPersonalReminders(writer)).rejects.toThrow();
  }
});

it('requires a released valid personTimeZone and refuses unreleased, missing, failed or Eastern-fallback clocks', async () => {
  expect(await reminderHomeZone(writer)).toBe(home);
  expect(await readPersonalReminderClock(writer, 'away')).toEqual({ homeZone: home, viewerZone: 'America/Phoenix' });
  for (const data of [{ released: false }, null, { ...zones, personTimeZone: undefined }, { ...zones, personTimeZone: 'Not/AZone' }]) {
    rpc.mockResolvedValueOnce({ data });
    await expect(reminderHomeZone(writer)).rejects.toThrow();
  }
  const when = whenAt(1_000);
  rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ data: { released: false } });
  expect(await createReminder(writer, 'Bring notes', when, 'America/New_York', () => true)).toBe('clock');
  rpc.mockResolvedValueOnce(empty).mockRejectedValueOnce(new Error('offline'));
  expect(await createReminder(writer, 'Bring notes', when, home, () => true)).toBe('clock');
  expect(rpc.mock.calls.some(([name]) => name === 'save_personal_reminder')).toBe(false);
});

it('resolves the second occurrence and validates the actual calendar year, past, blank and control characters', () => {
  expect(pickedInstant(new Date('2026-11-01T05:30:12Z'), 'America/New_York')?.toISOString()).toBe('2026-11-01T06:30:00.000Z');
  const now = new Date('2027-03-01T10:00Z');
  expect(reminderProblem('Call', new Date('2028-03-01T10:00Z'), now)).toBeNull();
  expect(reminderProblem('Call', new Date('2028-03-01T10:01Z'), now)).not.toBeNull();
  expect(reminderProblem('Call', now, now)).not.toBeNull();
  for (const text of ['  ', 'a\nb', 'a'.repeat(161)]) expect(reminderProblem(text, whenAt(0))).not.toBeNull();
});

it('confirms the title, scheduled status, one-shot rule and exact instant, not just a successful response', async () => {
  const when = whenAt(2_000);
  const item = rowFor('Bring notes', when);
  rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ data: zones }).mockResolvedValueOnce({ data: item });
  expect(await createReminder(writer, ' Bring notes ', when, home, () => true)).toBe('saved');
  expect(rpc).toHaveBeenCalledWith('save_personal_reminder', {
    p_id: null, p_title: item.title, p_note: '', p_repeat: 'none', p_remind_at: item.remindAt, p_time_zone: home,
  });
  const badCases = [null, { ...item, status: 'cancelled' }, { ...item, title: 'Other' }, { ...item, remindAt: '2027-01-01T00:00Z' }];
  for (const [index, data] of badCases.entries()) {
    const t = whenAt(3_000 + index * 1_000);
    rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ data: zones }).mockResolvedValueOnce({ data });
    expect(await createReminder(writer, 'Check reply ' + index, t, home, () => true)).toBe('uncertain');
  }
});

it('keeps an ambiguous lost reply non-resubmittable across negative reads until a late commit appears, and refuses failed preflight', async () => {
  const when = whenAt(10_000);
  const item = rowFor('Late commit', when);
  // Lost reply leaves the attempt ambiguous.
  rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ data: zones }).mockRejectedValueOnce(new Error('offline'));
  expect(await createReminder(writer, item.title, when, home, () => true)).toBe('uncertain');

  // Failed preflight on both recheck and create paths refuses without dispatching.
  rpc.mockRejectedValueOnce(new Error('offline'));
  expect(await recheckReminder(writer, item.title, when, () => true)).toBe('unavailable');
  rpc.mockRejectedValueOnce(new Error('offline'));
  expect(await createReminder(writer, item.title, when, home, () => true)).toBe('unavailable');

  // Negative list reads while the server is still committing are NOT rollback receipts: neither recheck nor create may resubmit.
  rpc.mockResolvedValueOnce(empty);
  expect(await recheckReminder(writer, item.title, when, () => true)).toBe('uncertain');
  rpc.mockResolvedValueOnce(empty);
  expect(await createReminder(writer, item.title, when, home, () => true)).toBe('uncertain');
  expect(rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toHaveLength(1);

  // Once the late commit lands, both create and recheck reconcile as existing without a second write.
  rpc.mockResolvedValueOnce({ data: { items: [item], nextCursor: null } });
  expect(await createReminder(writer, item.title, when, home, () => true)).toBe('existing');
  rpc.mockResolvedValueOnce({ data: { items: [item], nextCursor: null } });
  expect(await recheckReminder(writer, item.title, when, () => true)).toBe('existing');
  expect(rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toHaveLength(1);
});

it('catches a match arriving between a full-list recheck and the subsequent submit without double-posting', async () => {
  const when = whenAt(15_000);
  const item = rowFor('Sync race', when);
  const full = Array.from({ length: 200 }, (_, i) => ({
    id: String(i).padStart(3, '0'), title: 'Other ' + i, remindAt: '2027-02-01T09:14:00Z',
  }));
  rpc
    .mockResolvedValueOnce({ data: { items: full.slice(0, 50), nextCursor: full[49] } })
    .mockResolvedValueOnce({ data: { items: full.slice(50, 100), nextCursor: full[99] } })
    .mockResolvedValueOnce({ data: { items: full.slice(100, 150), nextCursor: full[149] } })
    .mockResolvedValueOnce({ data: { items: full.slice(150, 200), nextCursor: null } });
  expect(await createReminder(writer, item.title, when, home, () => true)).toBe('full');

  // Space opens: recheck reports absent (safe to submit because full never dispatched).
  rpc.mockResolvedValueOnce(empty);
  expect(await recheckReminder(writer, item.title, when, () => true)).toBe('absent');

  // Another device saves the exact reminder before submit runs: create preflight catches it as existing.
  rpc.mockResolvedValueOnce({ data: { items: [item], nextCursor: null } });
  expect(await createReminder(writer, item.title, when, home, () => true)).toBe('existing');
  expect(rpc.mock.calls.some(([name]) => name === 'save_personal_reminder')).toBe(false);
});

it('holds across dismiss and reopen and stops before dispatch when the scope or clock changes', async () => {
  const when = whenAt(20_000);
  let active = true;
  const pending = createReminder(writer, 'Scope guard', when, home, () => active);
  active = false;
  expect(await createReminder(writer, 'Scope guard', when, home, () => true)).toBe('unavailable');
  expect(await pending).toBe('unavailable');
  expect(await createReminder(writer, 'Scope guard', when, 'Europe/Berlin', () => true)).toBe('clock');
  expect(rpc.mock.calls.some(([name]) => name === 'save_personal_reminder')).toBe(false);
});

it('keeps a timed-out write single-flight through recheck and create until its transport settles', async () => {
  vi.useFakeTimers();
  const when = whenAt(25_000);
  const item = rowFor('Timeout row', when);
  const pending = Promise.withResolvers<{ data: unknown }>();
  try {
    rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ data: zones }).mockReturnValueOnce(pending.promise);
    const first = createReminder(writer, item.title, when, home, () => true);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(await first).toBe('uncertain');
    expect(await recheckReminder(writer, item.title, when, () => true)).toBe('pending');
    expect(await createReminder(writer, item.title, when, home, () => true)).toBe('unavailable');
    pending.resolve({ data: item });
    await vi.advanceTimersByTimeAsync(0);
    // Negative list after timeout settlement stays uncertain (no blind resubmit).
    rpc.mockResolvedValueOnce(empty);
    expect(await createReminder(writer, item.title, when, home, () => true)).toBe('uncertain');
    // Once visible, both create and recheck reconcile as existing.
    rpc.mockResolvedValueOnce({ data: { items: [item], nextCursor: null } });
    expect(await createReminder(writer, item.title, when, home, () => true)).toBe('existing');
    rpc.mockResolvedValueOnce({ data: { items: [item], nextCursor: null } });
    expect(await recheckReminder(writer, item.title, when, () => true)).toBe('existing');
    expect(rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toHaveLength(1);
  } finally {
    pending.resolve({ data: item });
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
  }
});

it('honors a scope change during the last session check and distinguishes a verified refusal from a gateway error', async () => {
  const when = whenAt(30_000);
  let active = true;
  let reads = 0;
  const scoped = { ...writer, client: async () => {
    if (++reads === 3) active = false;
    return writer.client();
  } };
  expect(await createReminder(scoped, 'Refusal check', when, home, () => active)).toBe('unavailable');
  expect(rpc.mock.calls.some(([name]) => name === 'save_personal_reminder')).toBe(false);
  for (const [index, status] of [403, 502].entries()) {
    const t = whenAt(31_000 + index * 1_000);
    const response = { status, data: null, error: { code: '42501', message: 'Denied', details: null, hint: null } };
    rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ data: zones }).mockResolvedValueOnce(response);
    expect(await createReminder(writer, 'Status ' + status, t, home, () => true)).toBe(status === 403 ? 'refused' : 'uncertain');
  }
});

it('releases the person lock after TRANSPORT_LOCK_MS while keeping the per-draft guard and protecting a newer write lock', async () => {
  vi.useFakeTimers();
  const hungWhen = whenAt(40_000);
  const otherWhen = whenAt(41_000);
  const thirdWhen = whenAt(42_000);
  const hung = Promise.withResolvers<{ data: unknown }>();
  const third = Promise.withResolvers<{ data: unknown }>();
  const otherRow = rowFor('Different draft', otherWhen, 'b');
  const thirdRow = rowFor('Third draft', thirdWhen, 'c');
  try {
    rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ data: zones }).mockReturnValueOnce(hung.promise);
    const first = createReminder(writer, 'Hung draft', hungWhen, home, () => true);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(await first).toBe('uncertain');
    // Still within TRANSPORT_LOCK_MS: person lock blocks both recheck and a different reminder.
    expect(await recheckReminder(writer, 'Hung draft', hungWhen, () => true)).toBe('pending');
    expect(await createReminder(writer, 'Different draft', otherWhen, home, () => true)).toBe('unavailable');

    // Past TRANSPORT_LOCK_MS: person lock releases, exact hung draft stays guarded, different draft saves.
    await vi.advanceTimersByTimeAsync(TRANSPORT_LOCK_MS);
    rpc.mockResolvedValueOnce(empty);
    expect(await recheckReminder(writer, 'Hung draft', hungWhen, () => true)).toBe('uncertain');
    rpc.mockResolvedValueOnce(empty);
    expect(await createReminder(writer, 'Hung draft', hungWhen, home, () => true)).toBe('uncertain');
    rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ data: zones }).mockResolvedValueOnce({ data: otherRow });
    expect(await createReminder(writer, 'Different draft', otherWhen, home, () => true)).toBe('saved');

    // A late settlement of the hung write must not clear a newer write's active lock.
    rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ data: zones }).mockReturnValueOnce(third.promise);
    const thirdSave = createReminder(writer, 'Third draft', thirdWhen, home, () => true);
    await vi.advanceTimersByTimeAsync(0);
    hung.resolve({ data: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(await recheckReminder(writer, 'Third draft', thirdWhen, () => true)).toBe('pending');
    third.resolve({ data: thirdRow });
    expect(await thirdSave).toBe('saved');
    expect(rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toHaveLength(3);
  } finally {
    hung.resolve({ data: null });
    third.resolve({ data: thirdRow });
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
  }
});

it('processes a late verified 403 refusal on the underlying promise while retaining the guard for a late 502 error', async () => {
  vi.useFakeTimers();
  const refusalWhen = whenAt(50_000);
  const gatewayWhen = whenAt(51_000);
  const otherWhen = whenAt(52_000);
  const late403 = Promise.withResolvers<{ status: number; data: null; error: { code: string; message: string; details: null; hint: null } }>();
  const late502 = Promise.withResolvers<{ status: number; data: null; error: { code: string; message: string; details: null; hint: null } }>();
  const refusalRow = rowFor('Late 403 draft', refusalWhen, 'd');
  const otherRow = rowFor('After 502 draft', otherWhen, 'e');
  try {
    // Late definitive 403 clears the exact draft key after the UI deadline.
    rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ data: zones }).mockReturnValueOnce(late403.promise);
    const first = createReminder(writer, 'Late 403 draft', refusalWhen, home, () => true);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(await first).toBe('uncertain');
    expect(await recheckReminder(writer, 'Late 403 draft', refusalWhen, () => true)).toBe('pending');

    late403.resolve({ status: 403, data: null, error: { code: '42501', message: 'Denied', details: null, hint: null } });
    await vi.advanceTimersByTimeAsync(0);
    rpc.mockResolvedValueOnce(empty);
    expect(await recheckReminder(writer, 'Late 403 draft', refusalWhen, () => true)).toBe('absent');
    rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ data: zones }).mockResolvedValueOnce({ data: refusalRow });
    expect(await createReminder(writer, 'Late 403 draft', refusalWhen, home, () => true)).toBe('saved');

    // Late 502 releases the person lock for a different draft while keeping the exact draft guarded.
    rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ data: zones }).mockReturnValueOnce(late502.promise);
    const second = createReminder(writer, 'Late 502 draft', gatewayWhen, home, () => true);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(await second).toBe('uncertain');
    late502.resolve({ status: 502, data: null, error: { code: '502', message: 'Bad Gateway', details: null, hint: null } });
    await vi.advanceTimersByTimeAsync(0);
    rpc.mockResolvedValueOnce(empty);
    expect(await recheckReminder(writer, 'Late 502 draft', gatewayWhen, () => true)).toBe('uncertain');
    rpc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ data: zones }).mockResolvedValueOnce({ data: otherRow });
    expect(await createReminder(writer, 'After 502 draft', otherWhen, home, () => true)).toBe('saved');
  } finally {
    late403.resolve({ status: 403, data: null, error: { code: '42501', message: 'Denied', details: null, hint: null } });
    late502.resolve({ status: 502, data: null, error: { code: '502', message: 'Bad Gateway', details: null, hint: null } });
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
  }
});
