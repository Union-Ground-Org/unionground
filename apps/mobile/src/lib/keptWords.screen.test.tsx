// @vitest-environment jsdom
// #16353: what the kept forms share. Words of a send without a proven refusal do
// not come back; choices come back with their words; two open screens of one
// form with different saved rows settle; a save whose row could not be read
// again keeps the typed words in view.
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSessionBoundWriter, WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { attachBusinessRpcProvenance } from '../services/businessWriters';
import { bookMobileAppointment } from '../services/appointmentBooking';
import type { MobileSessionWriter } from '../services/supabase';
import { saveTaskEdits } from '../services/taskEditing';
import { createQuickAddTask, quickAddMayRetry } from '../services/taskQuickAdd';
import { render, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';

const state = vi.hoisted(() => ({ confirmed: true }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({}), getSupabaseClient: () => null }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return {
    useApp: () => syncedApp({
      mode: 'authenticated', session: { user: { id: 'person-a' } }, organizationID: 'org-a', chosenStaffRole: null,
      dashboard: { member: { id: 'person-a', chapterID: 'chapter-a' } }, chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }],
      authorizedRoles: [], chapterRoles: [], organizationRoles: [],
      resumeDraftReads: { dashboard: state.confirmed, memberships: state.confirmed, staff: state.confirmed },
    }),
  };
});

import { useApp } from '../state/AppProvider';
import { useSentWords, useWordsWithChoices } from './keptWords';
import { useRebasedRetainedDraft, type RebasedRetainedDraft } from './rebasedRetainedDraft';
import { retireResumeDraftScope, useRetainedDraftKey } from './resumeDraftHolder';
import { defineRetainedSurface, type Held, type RetainedDraft } from './retainedDraft';

type Task = { title: string; status: string };
const EMPTY: Task = { title: '', status: 'to_do' };
const taskSurface = defineRetainedSurface<Held<Task>>('kept-words-test-task');
const WORDS = ['title'] as const;
type Send = ReturnType<typeof useSentWords<Task>>;
const task = {} as { draft: RetainedDraft<Task>; send: Send };
function TaskForm() {
  task.draft = useWordsWithChoices<Task>({ surface: taskSurface, item: 'one', empty: EMPTY, words: WORDS, scope: 'organization' });
  task.send = useSentWords(useRetainedDraftKey(useApp(), taskSurface, 'one', 'organization'));
  return null;
}
type Row = { name: string; phone: string };
const rowSurface = defineRetainedSurface<Held<Row>>('kept-words-test-row');
const rows: Record<string, RebasedRetainedDraft<Row>> = {};
let draws = 0;
function RowForm({ id, saved }: { id: string; saved: Row }) {
  draws += 1;
  rows[id] = useRebasedRetainedDraft<Row>({ surface: rowSurface, item: 'row', saved, fresh: true, scope: 'organization' });
  return null;
}

let view: Rendered | null = null;
const leave = async () => { await view?.unmount(); view = null; };
const open = async () => { view = await render(h(TaskForm)); };
beforeEach(() => { state.confirmed = true; draws = 0; clearHeldDrafts(); });
afterEach(async () => { await leave(); clearHeldDrafts(); });

const edits = { title: 'Llamar al salón', assigneeId: null, dueDate: null };
it.each<[string, (writer: MobileSessionWriter) => Promise<unknown>]>([
  ['task edit', (writer) => saveTaskEdits(writer, { ...edits, title: 'Old', id: 'one', assigneeName: '', startDate: null, updatedAt: 'v1' }, edits)],
  ['quick task', (writer) => createQuickAddTask(writer, { ...edits, workstream: 'General', status: 'done' }, () => true)],
  ['booking', (writer) => bookMobileAppointment(writer, { place: edits.title, type: 'office_hours', duration: 30, startsAt: '2027-01-08T15:00:00Z', stewardId: null })],
])('keeps the same person’s words and choices when the session lookup fails before dispatch: %s', async (form, save) => {
  const createClient = vi.fn(() => ({}));
  const getSession = vi.fn(async () => { throw new TypeError('offline'); });
  const writer = createSessionBoundWriter({
    session: { user: { id: 'person-a' }, access_token: 'test' },
    sharedClient: { auth: { getSession } },
    createSessionClient: createClient,
  }) as MobileSessionWriter;
  await open();
  await act(async () => { task.draft.set({ title: edits.title, status: 'done' }); });
  await expect(task.send(() => save(writer), form === 'quick task' ? { error: quickAddMayRetry } : {})).rejects.toBeInstanceOf(WriterSessionChanged);
  expect(createClient).not.toHaveBeenCalled();
  await leave();
  state.confirmed = false;
  await open();
  expect(task.draft.shown).toBe(false);
  state.confirmed = true;
  await view!.rerender(h(TaskForm));
  expect(getSession).toHaveBeenCalledTimes(1);
  expect(task.draft.value).toEqual({ title: edits.title, status: 'done' });
  expect(task.send.waiting()).toBe(true);
});

it.each<[string, () => void, string]>([
  ['the same login', () => {}, 'Call the hall'],
  ['a temporary access check', () => { state.confirmed = false; }, 'Call the hall'],
  ['sign-out and return', clearHeldDrafts, ''],
  ['loss and return of the same role', () => retireResumeDraftScope('person-a'), ''],
])('a late pre-dispatch refusal respects %s even when the draft key looks the same', async (_name, change, expected) => {
  await open();
  await act(async () => { task.draft.set({ title: 'Call the hall' }); });
  let refuse: (reason: Error) => void = () => undefined;
  const sending = task.send(() => new Promise<never>((_resolve, reject) => { refuse = reject; }));
  await leave();
  change();
  await open();
  expect(task.draft.value.title).toBe('');
  await act(async () => {
    refuse(new WriterSessionChanged());
    await expect(sending).rejects.toBeInstanceOf(WriterSessionChanged);
  });
  if (!state.confirmed) {
    expect(task.draft.shown).toBe(false);
    state.confirmed = true;
    await view!.rerender(h(TaskForm));
  }
  expect(task.draft.value.title).toBe(expected);
});

// #17002: two open booking cards see the same held entry. Only the first
// reaches the server; the other leaves during its local session lookup.
it.each<'lost' | 'acknowledged' | 'refused'>(['lost', 'acknowledged', 'refused'])('does not let a second mount decide the first booking outcome: %s', async (outcome) => {
  const first = await render(h(TaskForm));
  const fields: Parameters<typeof bookMobileAppointment>[1] = {
    place: 'Room 3', type: 'office_hours', duration: 30, startsAt: '2027-01-08T15:00:00Z', stewardId: null,
  };
  const rpc = vi.fn(async () => {
    if (outcome === 'lost') throw new TypeError('lost response');
    return { error: outcome === 'refused' ? { code: '22023' } : null };
  });
  try {
    await act(async () => { task.draft.set({ title: fields.place }); });
    const sent = task.send(() => bookMobileAppointment(stubSessionWriter(() => ({ rpc })), fields));
    if (outcome === 'acknowledged') await sent;
    else if (outcome === 'lost') await expect(sent).rejects.toThrow('lost response');
    else await expect(sent).rejects.toMatchObject({ code: '22023' });
    await open();
    expect(task.draft.value.title).toBe(fields.place);
    let fail: () => void = () => undefined;
    const writer = createSessionBoundWriter({
      session: { user: { id: 'person-a' }, access_token: 'test' },
      sharedClient: { auth: { getSession: () => new Promise<never>((_, reject) => { fail = () => reject(new Error('offline')); }) } },
      createSessionClient: () => ({ rpc }),
    }) as MobileSessionWriter;
    const sending = task.send(() => bookMobileAppointment(writer, fields));
    await leave();
    await act(async () => {
      fail();
      await expect(sending).rejects.toBeInstanceOf(WriterSessionChanged);
    });
  } finally {
    await first.unmount();
  }
  await open();
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(task.draft.value.title).toBe(outcome === 'refused' ? fields.place : '');
});

it.each<'lost' | 'refused'>(['lost', 'refused'])('waits for both mounts even when both leave before the first answer: %s', async (outcome) => {
  const first = await render(h(TaskForm));
  await act(async () => { task.draft.set({ title: 'Only once' }); });
  let finish: (error: Error) => void = () => undefined;
  const sending = task.send(() => new Promise<never>((_, reject) => { finish = reject; }));
  await open();
  let refuse: (error: Error) => void = () => undefined;
  const retry = task.send(() => new Promise<never>((_, reject) => { refuse = reject; }));
  await leave();
  await first.unmount();
  refuse(new WriterSessionChanged());
  await expect(retry).rejects.toBeInstanceOf(WriterSessionChanged);
  await open();
  expect(task.draft.value.title).toBe('');
  await act(async () => {
    const error = outcome === 'lost' ? new TypeError('offline') : new WriterSessionChanged();
    finish(error);
    await expect(sending).rejects.toBe(error);
  });
  expect(task.draft.value.title).toBe(outcome === 'refused' ? 'Only once' : '');
});

it('does not restore a refused retry while an earlier send of those words can still succeed', async () => {
  await open();
  await act(async () => { task.draft.set({ title: 'Only once' }); });
  let accept: () => void = () => undefined;
  const first = task.send(() => new Promise<void>((resolve) => { accept = resolve; }));
  let refuse: (reason: Error) => void = () => undefined;
  const second = task.send(() => new Promise<never>((_resolve, reject) => { refuse = reject; }));
  await leave();
  refuse(new WriterSessionChanged());
  await expect(second).rejects.toBeInstanceOf(WriterSessionChanged);
  await open();
  expect(task.draft.value.title).toBe('');
  accept();
  await first;
  expect(task.draft.value.title).toBe('');
});

it.each<[string, () => Promise<unknown>, string]>([
  ['an answer that was lost', () => Promise.reject(new TypeError('Network request failed')), ''],
  ['a confirmed change of account', () => Promise.reject(new WriterSessionChanged(true)), ''],
  ['a lookalike error', () => Promise.reject(Object.assign(new Error(), { name: 'WriterSessionChanged' })), ''],
  ['a session error carrying a server response', () => Promise.reject(attachBusinessRpcProvenance(new WriterSessionChanged(), 502)), ''],
  ['a server error', () => Promise.reject(Object.assign(new Error('bad gateway'), { status: 502, code: '22023' })), ''],
  ['a yes that the form did not clear', () => Promise.resolve('created'), ''],
  ['a refusal that proves nothing was saved', () => Promise.reject(Object.assign(new Error('refused'), { code: '22023' })), 'Call the hall'],
])('after %s and leaving, the title is as it should be', async (_name, answer, left) => {
  await open();
  await act(async () => { task.draft.set({ title: 'Call the hall' }); });
  await act(async () => { await task.send(answer).catch(() => undefined); });
  expect(task.draft.value.title).toBe('Call the hall');
  await leave();
  await open();
  expect(task.draft.value.title).toBe(left);
});

it('drops the words of a send that is still on its way, and keeps words typed after a lost answer', async () => {
  await open();
  await act(async () => { task.draft.set({ title: 'On its way' }); });
  let answer: (value: string) => void = () => undefined;
  const sending = task.send(() => new Promise<string>((resolve) => { answer = resolve; }));
  await leave();
  answer('created');
  await sending;
  await open();
  expect(task.draft.value.title).toBe('');
  await act(async () => { task.draft.set({ title: 'Lost' }); });
  await act(async () => { await task.send(() => Promise.reject(new TypeError('offline'))).catch(() => undefined); });
  await act(async () => { task.draft.set({ title: 'Something else' }); });
  await leave();
  await open();
  expect(task.draft.value.title).toBe('Something else');
});

it('hides a send still on its way when the screen is left, and brings the words back only after a refusal when nothing newer is held', async () => {
  await open();
  await act(async () => { task.draft.set({ title: 'Still going' }); });
  let answer: (value: string | Error) => void = () => undefined;
  const sending = task.send(() => new Promise<string>((resolve, reject) => {
    answer = (value) => (value instanceof Error ? reject(value) : resolve(value));
  }));
  await leave();
  await open();
  expect(task.draft.value.title).toBe('');
  await leave();
  answer(Object.assign(new Error('refused'), { code: '22023' }));
  await sending.catch(() => undefined);
  await open();
  expect(task.draft.value.title).toBe('Still going');

  await act(async () => { task.draft.set({ title: 'Still going' }); });
  let second: (value: string | Error) => void = () => undefined;
  const again = task.send(() => new Promise<string>((resolve, reject) => {
    second = (value) => (value instanceof Error ? reject(value) : resolve(value));
  }));
  await leave();
  await open();
  await act(async () => { task.draft.set({ title: 'Typed since' }); });
  await leave();
  second(Object.assign(new Error('refused'), { code: '22023' }));
  await again.catch(() => undefined);
  await open();
  expect(task.draft.value.title).toBe('Typed since');

  await act(async () => { task.draft.set({ title: 'Lost on the way' }); });
  let third: (value: string | Error) => void = () => undefined;
  const lost = task.send(() => new Promise<string>((resolve, reject) => {
    third = (value) => (value instanceof Error ? reject(value) : resolve(value));
  }));
  await leave();
  third(new TypeError('Network request failed'));
  await lost.catch(() => undefined);
  await open();
  expect(task.draft.value.title).toBe('');

  await act(async () => { task.draft.set({ title: 'On its way' }); });
  let fourth: (value: string) => void = () => undefined;
  const during = task.send(() => new Promise<string>((resolve) => { fourth = resolve; }));
  await act(async () => { task.draft.set({ title: 'Typed during' }); });
  await leave();
  fourth('created');
  await during;
  await open();
  expect(task.draft.value.title).toBe('Typed during');
});

it.each<[string, Error]>([
  ['a server refusal', Object.assign(new Error('no'), { code: '42501' })],
  ['a failed session check', new WriterSessionChanged()],
])('does not restore a lost send after a retry ends in %s', async (_name, refusal) => {
  await open();
  await act(async () => { task.draft.set({ title: 'Sent twice' }); });
  await act(async () => { await task.send(() => Promise.reject(new TypeError('offline'))).catch(() => undefined); });
  await act(async () => { await task.send(() => Promise.reject(refusal)).catch(() => undefined); });
  await leave();
  await open();
  expect(task.draft.value.title).toBe('');

  // The same when the person leaves during the retry: the first send may have
  // arrived, and a refused retry says nothing about it.
  await act(async () => { task.draft.set({ title: 'Sent twice, left' }); });
  await act(async () => { await task.send(() => Promise.reject(new TypeError('offline'))).catch(() => undefined); });
  let refuse: (reason: Error) => void = () => undefined;
  const retry = task.send(() => new Promise<string>((_resolve, reject) => { refuse = reject; }));
  await leave();
  refuse(refusal);
  await retry.catch(() => undefined);
  await open();
  expect(task.draft.value.title).toBe('');
});

it('brings choices back with their words, also when the screen opens before access is confirmed, and never without words', async () => {
  await open();
  await act(async () => { task.draft.set({ status: 'done' }); task.draft.set({ title: 'Print flyers' }); });
  await leave();
  state.confirmed = false;
  await open();
  expect(task.draft.shown).toBe(false);
  state.confirmed = true;
  await view!.rerender(h(TaskForm));
  expect(task.draft.value).toEqual({ title: 'Print flyers', status: 'done' });
  await act(async () => { task.draft.set({ title: 'Print flyers today' }); });
  expect(task.draft.value.status).toBe('done');
  await act(async () => { task.draft.set({ title: '' }); });
  expect(task.draft.value).toEqual({ title: '', status: 'done' });
  await leave();
  await open();
  expect(task.draft.value).toEqual(EMPTY);
});

// Review of PR #17025: with no words typed, a choice made on the reopened form
// held nothing, so the refused send put its older choice back over it.
it.each<[string, () => Error]>([
  ['a failed session check', () => new WriterSessionChanged()],
  ['a server refusal', () => Object.assign(new Error('no'), { code: '42501' })],
])('keeps a choice made after reopening when the words come back after %s', async (_name, refusal) => {
  const sendAndReturn = async (choose: () => void) => {
    await open();
    await act(async () => { task.draft.set({ title: 'Call the hall', status: 'done' }); });
    let refuse: (reason: Error) => void = () => undefined;
    const sending = task.send(() => new Promise<never>((_resolve, reject) => { refuse = reject; }));
    await leave();
    await open();
    await act(async () => { choose(); });
    expect(task.draft.value.title).toBe('');
    await act(async () => { refuse(refusal()); await sending.catch(() => undefined); });
  };
  await sendAndReturn(() => task.draft.set({ status: 'backlog' }));
  expect(task.draft.value).toEqual({ title: 'Call the hall', status: 'backlog' });
  await leave();
  await open();
  expect(task.draft.value).toEqual({ title: 'Call the hall', status: 'backlog' });
  await leave();
  clearHeldDrafts();

  // Choosing the form's first value again is a choice too.
  await sendAndReturn(() => { task.draft.set({ status: 'backlog' }); task.draft.set({ status: EMPTY.status }); });
  expect(task.draft.value).toEqual({ title: 'Call the hall', status: EMPTY.status });
  await leave();
  clearHeldDrafts();

  // Nothing chosen, or a form that was cleared: everything comes back as sent.
  await sendAndReturn(() => {});
  expect(task.draft.value).toEqual({ title: 'Call the hall', status: 'done' });
  await leave();
  clearHeldDrafts();
  await sendAndReturn(() => { task.draft.set({ status: 'backlog' }); task.draft.set(EMPTY); });
  expect(task.draft.value).toEqual({ title: 'Call the hall', status: 'done' });
});

it('settles when two open screens of one form hold different saved rows', async () => {
  const both = h('div', null, h(RowForm, { id: 'old', saved: { name: 'Pat', phone: '1' } }), h(RowForm, { id: 'new', saved: { name: 'Pat', phone: '2' } }));
  view = await render(both);
  await act(async () => { rows.old!.set({ name: 'Pat Lee' }); });
  expect(rows.old!.value).toEqual({ name: 'Pat Lee', phone: '1' });
  expect(rows.new!.value).toEqual({ name: 'Pat Lee', phone: '2' });
  await act(async () => { rows.new!.set({ name: 'Pat Lee Jr' }); rows.new!.set({ phone: '3' }); });
  expect(rows.old!.value).toEqual({ name: 'Pat Lee Jr', phone: '3' });
  expect(draws).toBeLessThan(20);
});

it('ends a draft typed over an older row once it is saved', async () => {
  const form = (saved: Row) => h(RowForm, { id: 'row', saved });
  view = await render(form({ name: 'Pat', phone: '1' }));
  await act(async () => { rows.row!.set({ name: 'Lee' }); });
  await view.rerender(form({ name: 'Pat', phone: '2' }));
  const pressed = rows.row!;
  expect(pressed.value).toEqual({ name: 'Lee', phone: '2' });
  await view.rerender(form({ name: 'Lee', phone: '2' }));
  await act(async () => { pressed.saved(pressed.value); });
  await view.rerender(form({ name: 'Kim', phone: '2' }));
  expect(rows.row!.value).toEqual({ name: 'Kim', phone: '2' });
});

it('keeps saved words in view until the row is read again, and drops them on leaving', async () => {
  const form = (saved: Row) => h(RowForm, { id: 'row', saved });
  const old = { name: 'Pat', phone: '1' };
  view = await render(form(old));
  await act(async () => { rows.row!.set({ name: 'Lee ' }); });
  await act(async () => { rows.row!.saved(rows.row!.value); });
  expect(rows.row!.value.name).toBe('Lee ');
  await view.rerender(form({ name: 'Lee', phone: '1' }));
  expect(rows.row!.value.name).toBe('Lee');
  await act(async () => { rows.row!.set({ name: 'Kim' }); });
  await act(async () => { rows.row!.saved(rows.row!.value); });
  await leave();
  view = await render(form(old));
  expect(rows.row!.value.name).toBe('Pat');
});
