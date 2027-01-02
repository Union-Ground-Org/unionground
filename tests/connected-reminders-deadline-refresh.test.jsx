// LEDGER-936 (website half): a Reminders list left open kept a card saying
// Scheduled after its time passed, and kept an undelivered state after the
// server delivered it, until the list was loaded again. The list now
// re-renders at each scheduled time and reads the loaded pages again one and
// five minutes later, in the background. These mount the real list on
// fixture rows with fake timers and an on-time clock. The earlier attempt
// was ruled out because its refresh dropped later pages, raised an alert on a
// failed read, shared the action guard, lost a deadline across capped waits
// and could not reconcile later pages (MS-C567U1B-10129-SOL-RESULT.md); each
// of those has a case here.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectedReminders } from '../src/features/connectedWorkflows/ConnectedReminders.jsx';
import { LanguageProvider } from '../src/lib/LanguageContext.jsx';

const NOW = Date.parse('2026-12-04T14:00:00Z');
const MINUTE = 60_000;
const at = (offset) => new Date(NOW + offset).toISOString();
const row = (id, offset, status = 'scheduled') => ({ id, kind: 'task', status, remindAt: at(offset), available: true, title: `Reminder ${id}`, note: '' });

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
// Moves the clock, then lets React flush the effect that re-arms the wait and
// runs whatever that wait now owes at once, as a browser does between turns.
// A single long jump is a wait that ran late (a throttled tab): a time it
// passed must still be acted on.
const advance = async (ms) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  // One millisecond, not zero: the fake clock gives a zero-delay timer made
  // during a tick a one-millisecond delay, which a browser does not.
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
};
const timeLine = (title) => screen.getByText(title).closest('article').querySelector('time').closest('p').textContent;

// `inDisclosure` mounts the list the way App does, inside the All reminders
// details element, which keeps it mounted while closed.
async function open(listReminders, updateReminder = vi.fn(), { inDisclosure = false } = {}) {
  const api = { listReminders, updateReminder };
  const list = <ConnectedReminders api={api} scopeKey="tamarack-member" />;
  const view = render(<LanguageProvider lang="en">{inDisclosure
    ? <details className="connected-actions connected-reminders-disclosure" open><summary>All reminders</summary>{list}</details>
    : list}</LanguageProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Load reminders' }));
  await flush();
  return { api, view };
}

describe('a website Reminders list left open', () => {
  it('says the time passed when it does, and shows the delivery one minute later', async () => {
    const listReminders = vi.fn()
      .mockResolvedValueOnce({ items: [row('a', 5 * MINUTE)], nextCursor: null })
      .mockResolvedValueOnce({ items: [row('a', 5 * MINUTE, 'delivered')], nextCursor: null });
    await open(listReminders);
    expect(timeLine('Reminder a')).toMatch(/^Scheduled\. /);
    await advance(5 * MINUTE);
    expect(timeLine('Reminder a')).toMatch(/^Time passed, not delivered yet\. /);
    expect(listReminders).toHaveBeenCalledTimes(1);
    await advance(MINUTE - 1000);
    expect(listReminders).toHaveBeenCalledTimes(1);
    await advance(1000);
    expect(listReminders).toHaveBeenCalledTimes(2);
    expect(timeLine('Reminder a')).toMatch(/^Delivered\. Set for /);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps its deadline across hour-long waits for a reminder thirty days away', async () => {
    const due = 30 * 24 * 60 * MINUTE;
    const listReminders = vi.fn()
      .mockResolvedValueOnce({ items: [row('a', due)], nextCursor: null })
      .mockResolvedValueOnce({ items: [row('a', due, 'delivered')], nextCursor: null });
    await open(listReminders);
    await advance(due - 1000);
    expect(timeLine('Reminder a')).toMatch(/^Scheduled\. /);
    await advance(1000);
    expect(timeLine('Reminder a')).toMatch(/^Time passed, not delivered yet\. /);
    await advance(MINUTE - 1000);
    expect(listReminders).toHaveBeenCalledTimes(1);
    await advance(1000);
    expect(listReminders).toHaveBeenCalledTimes(2);
    expect(timeLine('Reminder a')).toMatch(/^Delivered\. Set for /);
  });

  it('reads every loaded page again, reconciles a later-page row, and keeps More reminders after them', async () => {
    const listReminders = vi.fn(async (cursor) => (cursor === 'after-a'
      ? { items: [row('b', 2 * MINUTE, listReminders.mock.calls.length > 2 ? 'delivered' : 'scheduled')], nextCursor: 'after-b' }
      : { items: [row('a', 10 * MINUTE)], nextCursor: 'after-a' }));
    await open(listReminders);
    fireEvent.click(screen.getByRole('button', { name: 'More reminders' }));
    await flush();
    expect(screen.getAllByRole('article')).toHaveLength(2);
    await advance(3 * MINUTE);
    expect(listReminders.mock.calls.map(([cursor]) => cursor)).toEqual([null, 'after-a', null, 'after-a']);
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(timeLine('Reminder b')).toMatch(/^Delivered\. Set for /);
    expect(timeLine('Reminder a')).toMatch(/^Scheduled\. /);
    fireEvent.click(screen.getByRole('button', { name: 'More reminders' }));
    await flush();
    expect(listReminders).toHaveBeenLastCalledWith('after-b');
  });

  it('keeps what is shown and raises no alert when a background read fails, then tries at the next time', async () => {
    const listReminders = vi.fn()
      .mockResolvedValueOnce({ items: [row('a', 5 * MINUTE)], nextCursor: null })
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ items: [row('a', 5 * MINUTE, 'delivered')], nextCursor: null });
    await open(listReminders);
    await advance(6 * MINUTE);
    expect(listReminders).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(timeLine('Reminder a')).toMatch(/^Time passed, not delivered yet\. /);
    const card = within(screen.getByText('Reminder a').closest('article'));
    expect(card.getByRole('button', { name: 'Complete' })).not.toHaveAttribute('aria-disabled', 'true');
    await advance(4 * MINUTE);
    expect(listReminders).toHaveBeenCalledTimes(3);
    expect(timeLine('Reminder a')).toMatch(/^Delivered\. Set for /);
  });

  it('leaves a person\'s action and its busy state alone, and drops a refresh that overlapped it', async () => {
    let finish;
    const updateReminder = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const listReminders = vi.fn()
      .mockResolvedValueOnce({ items: [row('a', 5 * MINUTE), row('b', 20 * MINUTE)], nextCursor: null })
      .mockResolvedValue({ items: [row('a', 5 * MINUTE, 'delivered')], nextCursor: null });
    await open(listReminders, updateReminder);
    await advance(5 * MINUTE + 30_000);
    const complete = within(screen.getByText('Reminder b').closest('article')).getByRole('button', { name: 'Complete' });
    fireEvent.click(complete);
    expect(complete).toHaveAttribute('aria-disabled', 'true');
    await advance(30_000);
    expect(listReminders).toHaveBeenCalledTimes(2);
    // The refresh neither cleared the busy state nor replaced the rows.
    expect(complete).toHaveAttribute('aria-disabled', 'true');
    expect(timeLine('Reminder a')).toMatch(/^Time passed, not delivered yet\. /);
    await act(async () => { finish({}); });
    expect(screen.queryByText('Reminder b')).toBeNull();
    expect(within(screen.getByText('Reminder a').closest('article')).getByRole('button', { name: 'Complete' })).not.toHaveAttribute('aria-disabled', 'true');
    // The next time (five minutes after a's) reads again and shows the delivery.
    await advance(4 * MINUTE);
    expect(listReminders).toHaveBeenCalledTimes(3);
    expect(timeLine('Reminder a')).toMatch(/^Delivered\. Set for /);
  });

  // #12261: collapsing All reminders keeps the list mounted.
  it('waits for nothing and reads nothing while All reminders is collapsed, and catches up when it opens', async () => {
    const listReminders = vi.fn()
      .mockResolvedValueOnce({ items: [row('a', 5 * MINUTE)], nextCursor: null })
      .mockResolvedValueOnce({ items: [row('a', 5 * MINUTE, 'delivered')], nextCursor: null });
    const { view } = await open(listReminders, vi.fn(), { inDisclosure: true });
    const disclosure = view.container.querySelector('details');
    await act(async () => { disclosure.open = false; disclosure.dispatchEvent(new Event('toggle')); });
    await advance(30 * MINUTE);
    expect(listReminders).toHaveBeenCalledTimes(1);
    await act(async () => { disclosure.open = true; disclosure.dispatchEvent(new Event('toggle')); });
    await advance(0);
    expect(listReminders).toHaveBeenCalledTimes(2);
    expect(timeLine('Reminder a')).toMatch(/^Delivered\. Set for /);
  });

  // #12261: the native toggle event is queued, so the list
  // must read details.open itself. A page that settles after the close but
  // before that event must not start the next page or land its result.
  it('starts no next page and lands nothing when a page settles after a close but before its toggle meeting', async () => {
    let releaseFirst;
    const listReminders = vi.fn(async (cursor) => (cursor === 'after-a'
      ? { items: [row('b', 20 * MINUTE, listReminders.mock.calls.length > 2 ? 'delivered' : 'scheduled')], nextCursor: null }
      : { items: [row('a', 2 * MINUTE)], nextCursor: 'after-a' }));
    const { view } = await open(listReminders, vi.fn(), { inDisclosure: true });
    fireEvent.click(screen.getByRole('button', { name: 'More reminders' }));
    await flush();
    listReminders.mockImplementationOnce(() => new Promise((resolve) => { releaseFirst = () => resolve({ items: [row('a', 2 * MINUTE, 'delivered')], nextCursor: 'after-a' }); }));
    await advance(3 * MINUTE);
    expect(listReminders.mock.calls.map(([cursor]) => cursor)).toEqual([null, 'after-a', null]);
    const disclosure = view.container.querySelector('details');
    disclosure.open = false;
    await act(async () => { releaseFirst(); });
    await act(async () => {});
    expect(listReminders.mock.calls.map(([cursor]) => cursor)).toEqual([null, 'after-a', null]);
    expect(timeLine('Reminder a')).toMatch(/^Time passed, not delivered yet\. /);
    // Opening again goes on from the second page; the first is not read twice.
    await act(async () => { disclosure.open = true; disclosure.dispatchEvent(new Event('toggle')); });
    await advance(0);
    expect(listReminders.mock.calls.map(([cursor]) => cursor)).toEqual([null, 'after-a', null, 'after-a']);
    expect(timeLine('Reminder a')).toMatch(/^Delivered\. Set for /);
    expect(timeLine('Reminder b')).toMatch(/^Delivered\. Set for /);
  });

  // #12261: one check is read once, however often the list
  // is closed and opened around it.
  it('reads one check once when the list is closed during its read and opened again twice', async () => {
    let release;
    const listReminders = vi.fn()
      .mockResolvedValueOnce({ items: [row('a', 2 * MINUTE)], nextCursor: null })
      .mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ items: [row('a', 2 * MINUTE, 'delivered')], nextCursor: null }); }))
      .mockResolvedValue({ items: [row('a', 2 * MINUTE, 'delivered')], nextCursor: null });
    const { view } = await open(listReminders, vi.fn(), { inDisclosure: true });
    await advance(3 * MINUTE);
    expect(listReminders).toHaveBeenCalledTimes(2);
    const disclosure = view.container.querySelector('details');
    const toggle = (value) => act(async () => { disclosure.open = value; disclosure.dispatchEvent(new Event('toggle')); });
    await toggle(false);
    await act(async () => { release(); });
    await toggle(true);
    await advance(0);
    expect(timeLine('Reminder a')).toMatch(/^Delivered\. Set for /);
    await toggle(false);
    await toggle(true);
    await advance(0);
    expect(listReminders).toHaveBeenCalledTimes(2);
  });

  // #12261: a close and reopen can reach the list as one
  // toggle notice, after a check fired while it was closed. The reopened
  // list must still read that check once.
  it('reads a check that fired while closed when the close and reopen arrive as one notice', async () => {
    const listReminders = vi.fn()
      .mockResolvedValueOnce({ items: [row('a', 2 * MINUTE)], nextCursor: null })
      .mockResolvedValue({ items: [row('a', 2 * MINUTE, 'delivered')], nextCursor: null });
    const { view } = await open(listReminders, vi.fn(), { inDisclosure: true });
    const disclosure = view.container.querySelector('details');
    await advance(2 * MINUTE);
    // Hold back every toggle notice while closed, as a browser that
    // coalesces the close and the reopen into one.
    let holding = true;
    const hold = (event) => { if (holding && event.type === 'toggle') event.stopImmediatePropagation(); };
    view.container.addEventListener('toggle', hold, true);
    disclosure.open = false;
    await advance(MINUTE);
    expect(listReminders).toHaveBeenCalledTimes(1);
    disclosure.open = true;
    holding = false;
    await act(async () => { disclosure.dispatchEvent(new Event('toggle')); });
    await advance(0);
    expect(listReminders).toHaveBeenCalledTimes(2);
    expect(timeLine('Reminder a')).toMatch(/^Delivered\. Set for /);
    // That check is read once: nothing more until a later check is due.
    await advance(MINUTE);
    expect(listReminders).toHaveBeenCalledTimes(2);
    view.container.removeEventListener('toggle', hold, true);
  });

  // #12270: a value a timer stores must never repeat one an
  // open notice already stored, or React skips the render that moves a card
  // off Scheduled and re-arms the next wait. Exact steps, no helper slack.
  const step = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const notice = (disclosure) => act(async () => { disclosure.dispatchEvent(new Event('toggle')); });

  it('moves the later card off Scheduled and keeps checking when two times one millisecond apart meet an open notice', async () => {
    const listReminders = vi.fn()
      .mockResolvedValueOnce({ items: [row('a', 2 * MINUTE), row('b', 2 * MINUTE + 1)], nextCursor: null })
      .mockResolvedValue({ items: [row('a', 2 * MINUTE, 'delivered'), row('b', 2 * MINUTE + 1, 'delivered')], nextCursor: null });
    const { view } = await open(listReminders, vi.fn(), { inDisclosure: true });
    await step(2 * MINUTE);
    expect(timeLine('Reminder a')).toMatch(/^Time passed, not delivered yet\. /);
    expect(timeLine('Reminder b')).toMatch(/^Scheduled\. /);
    await notice(view.container.querySelector('details'));
    await step(1);
    await step(0);
    expect(timeLine('Reminder b')).toMatch(/^Time passed, not delivered yet\. /);
    await step(MINUTE);
    await step(1);
    await step(0);
    expect(listReminders).toHaveBeenCalledTimes(2);
    expect(timeLine('Reminder b')).toMatch(/^Delivered\. Set for /);
  });

  it('moves both cards off Scheduled and reads once when two reminders share a time', async () => {
    const listReminders = vi.fn()
      .mockResolvedValueOnce({ items: [row('a', 2 * MINUTE), row('b', 2 * MINUTE)], nextCursor: null })
      .mockResolvedValue({ items: [row('a', 2 * MINUTE, 'delivered'), row('b', 2 * MINUTE, 'delivered')], nextCursor: null });
    const { view } = await open(listReminders, vi.fn(), { inDisclosure: true });
    await step(2 * MINUTE);
    await notice(view.container.querySelector('details'));
    await step(0);
    expect(timeLine('Reminder a')).toMatch(/^Time passed, not delivered yet\. /);
    expect(timeLine('Reminder b')).toMatch(/^Time passed, not delivered yet\. /);
    await step(MINUTE);
    await step(0);
    expect(listReminders).toHaveBeenCalledTimes(2);
    expect(timeLine('Reminder a')).toMatch(/^Delivered\. Set for /);
    expect(timeLine('Reminder b')).toMatch(/^Delivered\. Set for /);
    await step(MINUTE);
    await step(0);
    expect(listReminders).toHaveBeenCalledTimes(2);
  });

  it.each(['before', 'after'])('keeps checking when an open notice lands in the same millisecond as a timer, %s it', async (order) => {
    const listReminders = vi.fn()
      .mockResolvedValueOnce({ items: [row('a', 2 * MINUTE), row('b', 3 * MINUTE)], nextCursor: null })
      .mockResolvedValue({ items: [row('a', 2 * MINUTE, 'delivered'), row('b', 3 * MINUTE)], nextCursor: null });
    // A notice made by a timer created before the list's own fires first in
    // that millisecond; one made inside the step after it fires second.
    let disclosure = null;
    if (order === 'before') setTimeout(() => { disclosure?.dispatchEvent(new Event('toggle')); }, 2 * MINUTE);
    const { view } = await open(listReminders, vi.fn(), { inDisclosure: true });
    disclosure = view.container.querySelector('details');
    await step(2 * MINUTE);
    if (order === 'after') await notice(disclosure);
    await step(0);
    expect(timeLine('Reminder a')).toMatch(/^Time passed, not delivered yet\. /);
    await step(MINUTE);
    await step(0);
    expect(timeLine('Reminder b')).toMatch(/^Time passed, not delivered yet\. /);
    expect(listReminders).toHaveBeenCalledTimes(2);
    expect(timeLine('Reminder a')).toMatch(/^Delivered\. Set for /);
  });

  it('starts no further page and changes nothing when the list closes with a page in flight', async () => {
    let releaseFirst;
    const listReminders = vi.fn(async (cursor) => (cursor === 'after-a'
      ? { items: [row('b', 20 * MINUTE)], nextCursor: null }
      : { items: [row('a', 2 * MINUTE)], nextCursor: 'after-a' }));
    const { view } = await open(listReminders);
    fireEvent.click(screen.getByRole('button', { name: 'More reminders' }));
    await flush();
    listReminders.mockImplementationOnce(() => new Promise((resolve) => { releaseFirst = () => resolve({ items: [row('a', 2 * MINUTE, 'delivered')], nextCursor: 'after-a' }); }));
    await advance(3 * MINUTE);
    expect(listReminders.mock.calls.map(([cursor]) => cursor)).toEqual([null, 'after-a', null]);
    view.unmount();
    await act(async () => { releaseFirst(); });
    await advance(30 * MINUTE);
    expect(listReminders).toHaveBeenCalledTimes(3);
  });

  // #12261: a card already on show stays, in its place, when
  // a refresh's pages no longer return it; no unseen card takes its place.
  it('keeps a snoozed card that moved past the loaded pages, adds no unseen card, and keeps the More reminders cursor', async () => {
    let refreshed = false;
    const listReminders = vi.fn(async (cursor) => {
      if (!refreshed) {
        return cursor === 'after-b'
          ? { items: [row('c', 50 * MINUTE)], nextCursor: 'after-c' }
          : { items: [row('a', 2 * MINUTE), row('b', 40 * MINUTE)], nextCursor: 'after-b' };
      }
      // The server after the snooze: b now sorts past e, which was never shown.
      if (cursor === null) return { items: [row('a', 2 * MINUTE, 'delivered'), row('c', 50 * MINUTE)], nextCursor: 'after-c-now' };
      if (cursor === 'after-c-now') return { items: [row('e', 60 * MINUTE)], nextCursor: 'after-e' };
      return { items: [row('f', 70 * MINUTE)], nextCursor: null };
    });
    const updateReminder = vi.fn(async () => ({}));
    await open(listReminders, updateReminder);
    fireEvent.click(screen.getByRole('button', { name: 'More reminders' }));
    await flush();
    const b = within(screen.getByText('Reminder b').closest('article'));
    fireEvent.click(b.getByRole('button', { name: 'Snooze…' }));
    fireEvent.click(b.getByRole('button', { name: 'Tomorrow, same time' }));
    fireEvent.click(b.getByRole('button', { name: 'Set reminder' }));
    await flush();
    expect(updateReminder).toHaveBeenCalledWith('b', 'snooze', expect.any(String));
    refreshed = true;
    await advance(3 * MINUTE);
    expect(listReminders.mock.calls.map(([cursor]) => cursor)).toEqual([null, 'after-b', null, 'after-c-now']);
    const titles = screen.getAllByRole('article').map((card) => within(card).getByText(/^Reminder /).textContent);
    expect(titles).toEqual(['Reminder a', 'Reminder b', 'Reminder c']);
    expect(timeLine('Reminder a')).toMatch(/^Delivered\. Set for /);
    expect(screen.queryByText('Reminder e')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More reminders' }));
    await flush();
    expect(listReminders).toHaveBeenLastCalledWith('after-c');
  });

  // #12261: a check that comes while a read is running is
  // kept and read once that read ends.
  it('keeps a check that comes while a read is still running and reads once more after it', async () => {
    let releaseSlow;
    const listReminders = vi.fn()
      .mockResolvedValueOnce({ items: [row('a', 5 * MINUTE), row('b', 9 * MINUTE)], nextCursor: null })
      .mockImplementationOnce(() => new Promise((resolve) => { releaseSlow = () => resolve({ items: [row('a', 5 * MINUTE), row('b', 9 * MINUTE)], nextCursor: null }); }))
      .mockResolvedValue({ items: [row('a', 5 * MINUTE, 'delivered'), row('b', 9 * MINUTE)], nextCursor: null });
    await open(listReminders);
    // a's one-minute check starts a read that is still running at b's.
    await advance(6 * MINUTE);
    expect(listReminders).toHaveBeenCalledTimes(2);
    await advance(4 * MINUTE);
    expect(listReminders).toHaveBeenCalledTimes(2);
    await act(async () => { releaseSlow(); });
    await advance(0);
    expect(listReminders).toHaveBeenCalledTimes(3);
    expect(timeLine('Reminder a')).toMatch(/^Delivered\. Set for /);
  });

  it('stops waiting when the list closes', async () => {
    const listReminders = vi.fn().mockResolvedValue({ items: [row('a', 5 * MINUTE)], nextCursor: null });
    const { view } = await open(listReminders);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
    await advance(30 * MINUTE);
    expect(listReminders).toHaveBeenCalledTimes(1);
  });
});
