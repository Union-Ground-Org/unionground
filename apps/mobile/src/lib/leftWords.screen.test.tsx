// @vitest-environment jsdom
import { act, createElement as h, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, type, type Rendered } from '../testing/reactNativeStandIn';

// The words of a conversation that was left half-written: what the four
// conversation screens share. Each screen's own suite opens the real screen.
const port = vi.hoisted(() => ({ app: {} as Record<string, unknown> }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));

import { unconfirmedMessagesWait, unsentWordsWait, useLeftWords, useSentWords } from './leftWords';
import { syncResumeDraftContext } from './resumeDraftHolder';
import { createSendKeys, useUnansweredMessages, type UnansweredMessagesState } from './unansweredMessages';

type Context = Parameters<typeof syncResumeDraftContext>[0];
const person = (id = 'person-a', more: Record<string, unknown> = {}) => ({ mode: 'authenticated', session: { user: { id } }, sessionID: `login-${id}`, organizationID: 'org-a',
  dashboard: { member: { chapterID: 'chapter-a' } }, chapterMemberships: [{ chapterID: 'chapter-a', selected: true }], authorizedRoles: [], ...more });
const signedOut = { mode: 'signedOut', session: null, sessionID: null, organizationID: null };
const be = (app: Record<string, unknown>) => { port.app = app; syncResumeDraftContext(app as Context); };

const sends = new Map<string, ReturnType<typeof useSentWords>['during']>();
function Writer({ name, item, role }: { name: string; item: string; role?: 'every' }) {
  const [text, setText] = useState('');
  const sent = useSentWords(text);
  sends.set(name, sent.during);
  useLeftWords<string>(item, sent.unsent ? text : null, (left) => setText(left ?? ''), role);
  return h('input', { 'aria-label': name, value: text, onChange: (event: { target: { value: string } }) => { if (!event.target.value) sent.forget(); setText(event.target.value); } });
}
let screen: Rendered | null = null;
type Open = [name: string, item: string, role?: 'every'];
const page = (...open: Open[]) => h('div', null, ...open.map(([name, item, role]) => h(Writer, { key: name, name, item, role })));
const show = async (...open: Open[]) => { if (screen) await screen.rerender(page(...open)); else screen = await render(page(...open)); };
const field = (name: string) => screen!.container.querySelector<HTMLInputElement>(`[aria-label="${name}"]`)!;
const send = (name: string, text: string, work: () => Promise<unknown>) => act(async () => { await sends.get(name)!(text, work).catch(() => undefined); });
const lost = async () => { throw new TypeError('Network request failed'); };
const refused = async () => { throw Object.assign(new Error('not yours'), { code: '42501' }); };

beforeEach(() => { be(signedOut); be(person()); });
afterEach(async () => { await screen?.unmount(); screen = null; be(signedOut); });

describe('words left half-written', () => {
  it('wait, open or left, until they are sent, emptied or gone with their union', async () => {
    expect(unsentWordsWait()).toBe(false);
    await show(['first', 'a']);
    expect(unsentWordsWait()).toBe(false);
    await type(field('first'), 'Half a repl');
    expect(unsentWordsWait()).toBe(true);
    await show();
    expect(unsentWordsWait()).toBe(true);
    await show(['second', 'a']);
    await send('second', 'Half a repl', async () => undefined);
    expect(unsentWordsWait()).toBe(false);
    await type(field('second'), 'More');
    expect(unsentWordsWait()).toBe(true);
    await type(field('second'), '');
    expect(unsentWordsWait()).toBe(false);
    await type(field('second'), 'Again');
    await show();
    be(person('person-a', { organizationID: 'org-b' }));
    expect(unsentWordsWait()).toBe(false);
  });

  it('are back in the same conversation only, and once emptied they stay away', async () => {
    await show(['first', 'a']);
    await type(field('first'), 'Half a repl');
    await show(['other', 'b']);
    expect(field('other').value).toBe('');
    await show(['second', 'a']);
    expect(field('second').value).toBe('Half a repl');
    await type(field('second'), '');
    await show(['third', 'a']);
    expect(field('third').value).toBe('');
  });

  it.each<[string, Record<string, unknown>[]]>([
    ['after a sign-out', [signedOut, person()]],
    ['for another person', [person('person-b')]],
    ['for the first person again, once another was here', [person('person-b'), person()]],
    ['in another union', [person('person-a', { organizationID: 'org-b' })]],
    ['in another campaign', [person('person-a', { chapterMemberships: [{ chapterID: 'chapter-b', selected: true }], dashboard: { member: { chapterID: 'chapter-b' } } })]],
    ['in a new login of the same person', [person('person-a', { sessionID: 'login-2' })]],
  ])('are gone %s', async (_when, steps) => {
    await show(['first', 'a']);
    await type(field('first'), 'Half a repl');
    await show();
    for (const step of steps) be(step);
    await show(['second', 'a']);
    expect(field('second').value).toBe('');
  });

  // On Android, on a return to the app the reads are
  // confirmed while the app still names no organization.
  it('outlive a return to the app on another page', async () => {
    const confirmed = { resumeDraftReads: { dashboard: true, memberships: true, staff: true } };
    be(person('person-a', confirmed));
    await show(['first', 'a']);
    await type(field('first'), 'Half a repl');
    await show();
    be(person('person-a', { mode: 'booting', dashboard: null, organizationID: null, chapterMemberships: [], resumeDraftReads: { dashboard: false, memberships: false, staff: false } }));
    be(person('person-a', { mode: 'booting', dashboard: null, organizationID: null, ...confirmed }));
    be(person('person-a', confirmed));
    await show(['second', 'a']);
    expect(field('second').value).toBe('Half a repl');
  });

  it('are kept when Back comes while the app checks the session', async () => {
    await show(['first', 'a']);
    await type(field('first'), 'Half a repl');
    be(person('person-a', { mode: 'booting', dashboard: null }));
    await show();
    await show(['during', 'a']);
    expect(field('during').value).toBe('');
    be(person());
    await show(['during', 'a']);
    expect(field('during').value).toBe('Half a repl');
  });

  it('go to the screen opened last and back to the one below, so they can be sent once only', async () => {
    await show(['first', 'a']);
    await type(field('first'), 'Half a repl');
    // A notification opens the same conversation once more.
    await show(['first', 'a'], ['second', 'a']);
    expect(field('second').value).toBe('Half a repl');
    expect(field('first').value).toBe('');
    await type(field('second'), 'Half a reply');
    await show(['first', 'a']);
    expect(field('first').value).toBe('Half a reply');
    await show(['first', 'a'], ['third', 'a']);
    await type(field('third'), 'Half a reply, sent');
    await send('third', 'Half a reply, sent', async () => undefined);
    await show(['first', 'a']);
    expect(field('first').value).toBe('');
  });

  // #16117: neither in the wrong view nor lost without a
  // word.
  it.each<[string, Record<string, unknown>]>([['with a campaign', {}], ['without a campaign', { chapterMemberships: [], dashboard: { member: { chapterID: null } } }]])('wait for the role they were typed in, and a conversation that is the same in every role shows them in each (%s)', async (_place, place) => {
    const steward = () => person('person-a', { ...place, authorizedRoles: ['steward'], chosenStaffRole: 'steward' });
    const member = () => person('person-a', { ...place, authorizedRoles: ['steward'], chosenStaffRole: null });
    be(steward());
    await show(['first', 'a'], ['between', 'b', 'every']);
    await type(field('first'), 'As a committee member');
    await type(field('between'), 'Between the two of us');
    // The role changes while both are open.
    be(member());
    await show(['first', 'a'], ['between', 'b', 'every']);
    expect(field('first').value).toBe('');
    expect(field('between').value).toBe('Between the two of us');
    await type(field('first'), 'As a worker');
    await show();
    be(steward());
    await show(['second', 'a'], ['again', 'b', 'every']);
    expect(field('second').value).toBe('As a committee member');
    expect(field('again').value).toBe('Between the two of us');
    be(member());
    await show(['second', 'a'], ['again', 'b', 'every']);
    expect(field('second').value).toBe('As a worker');
  });

  // Every refresh starts by marking the reads unconfirmed; the page stays usable.
  it('are kept and let go while the app reads its access again', async () => {
    const reading = () => person('person-a', { resumeDraftReads: { dashboard: false, memberships: true, staff: true } });
    be(person('person-a', { resumeDraftReads: { dashboard: true, memberships: true, staff: true } }));
    await show(['first', 'a'], ['other', 'b']);
    await type(field('first'), 'Sent');
    be(reading());
    await show(['first', 'a'], ['other', 'b']);
    await send('first', 'Sent', async () => undefined);
    await type(field('other'), 'Typed meanwhile');
    await show();
    be(person('person-a', { resumeDraftReads: { dashboard: true, memberships: true, staff: true } }));
    await show(['second', 'a'], ['otherAgain', 'b']);
    expect(field('second').value).toBe('');
    expect(field('otherAgain').value).toBe('Typed meanwhile');
  });

  it('are not kept in a demo visit that has ended', async () => {
    be(person('person-a', { sharedDemoVisit: { key: 'visit-1' } }));
    await show(['first', 'a']);
    await type(field('first'), 'Half a repl');
    await show();
    be(person('person-a', { sharedDemoVisit: { key: 'visit-2' } }));
    await show(['second', 'a']);
    expect(field('second').value).toBe('');
  });
});

describe('words that were sent', () => {
  it.each<[string, () => Promise<unknown>]>([['saved', async () => undefined], ['left without an answer', lost], ['still on their way', () => new Promise(() => undefined)]])('are not back when %s', async (_state, work) => {
    await show(['first', 'a']);
    await type(field('first'), 'Sent');
    await act(async () => { void sends.get('first')!('Sent', work).catch(() => undefined); });
    await show();
    await show(['second', 'a']);
    expect(field('second').value).toBe('');
  });

  it('are back when the server refused them, but not when an earlier try is still open', async () => {
    await show(['first', 'a']);
    await type(field('first'), 'Refused');
    await send('first', 'Refused', refused);
    await show();
    await show(['second', 'a']);
    expect(field('second').value).toBe('Refused');
    await send('second', 'Refused', lost);
    await send('second', 'Refused', refused);
    await show();
    await show(['third', 'a']);
    expect(field('third').value).toBe('');
  });

  it('are not back when another message went after them', async () => {
    await show(['first', 'a']);
    await type(field('first'), 'Yes');
    await send('first', 'Yes', lost);
    await type(field('first'), 'Yes, at 5');
    await send('first', 'Yes, at 5', lost);
    await type(field('first'), 'Yes');
    await show();
    await show(['second', 'a']);
    expect(field('second').value).toBe('');
  });

  it('are new words when the person empties the field and writes them again', async () => {
    await show(['first', 'a']);
    await type(field('first'), 'Yes');
    await send('first', 'Yes', lost);
    await type(field('first'), '');
    await type(field('first'), 'Yes');
    await show();
    await show(['second', 'a']);
    expect(field('second').value).toBe('Yes');
  });

  it('are not back when a gateway answered with a database\'s refusal', async () => {
    await show(['first', 'a']);
    await type(field('first'), 'Sent');
    await send('first', 'Sent', async () => { throw Object.assign(new Error('bad gateway'), { code: '42501', status: 502 }); });
    await show();
    await show(['second', 'a']);
    expect(field('second').value).toBe('');
  });

  it('do not take along what was typed after them', async () => {
    await show(['first', 'a']);
    await type(field('first'), 'Sent');
    await send('first', 'Sent', lost);
    await type(field('first'), 'Sent, and more');
    await show();
    await show(['second', 'a']);
    expect(field('second').value).toBe('Sent, and more');
  });
});

// #16797 beside #17153: while the chat cannot say yet whether it holds the message,
// nothing is shown, so the page is not waiting to bring a warning into view either.
describe('a message of an earlier visit that the chat may hold', () => {
  const keys = createSendKeys(() => 'key-1');
  let chat: UnansweredMessagesState<null> | null = null;
  function Chat({ holds, read = true }: { holds: boolean | null; read?: boolean }) {
    chat = useUnansweredMessages<null>({ item: 'a', field: '', read, writable: false, words: useSentWords(''), arrived: () => holds, keysOf: () => keys, giveBack: () => undefined, onArrived: () => undefined });
    return null;
  }
  const see = async (holds: boolean | null, read = true) => { const next = h(Chat, { holds, read }); if (screen) await screen.rerender(next); else screen = await render(next); };
  const shown = () => [chat!.rows.length, chat!.opening.current, unconfirmedMessagesWait()];

  it.each<[string, boolean, [number, boolean, boolean]]>([['does', true, [0, false, false]], ['does not', false, [1, true, true]]])('is kept and not shown until that is known: it %s', async (_it, holds, after) => {
    await see(false);
    await act(async () => { await chat!.during({ body: 'At six', intent: 'i', key: 'key-1', after: '', draft: null }, lost).catch(() => undefined); });
    await screen!.unmount(); screen = null;
    await see(null);
    expect(shown()).toEqual([0, false, true]);
    await see(holds);
    expect(shown()).toEqual(after);
  });

  it.each([true, false])('is not shown while the chat opens and cannot say yet (it holds it: %s)', async (holds) => {
    await see(false);
    await act(async () => { await chat!.during({ body: 'At six', intent: 'i', key: 'key-1', after: '', draft: null }, lost).catch(() => undefined); });
    await screen!.unmount(); screen = null;
    // The page says Loading, then the messages are there, then it knows whose they are.
    await see(false, false);
    await see(null);
    expect(shown()).toEqual([0, false, true]);
    await see(holds);
    expect(chat!.rows).toHaveLength(holds ? 0 : 1);
  });

  // The page moves for each new pair of id and state (SendWarning).
  it.each([true, false])('stays named, as the same one, when it was named before the chat was in doubt (it holds it: %s)', async (holds) => {
    await see(false);
    await act(async () => { await chat!.during({ body: 'At six', intent: 'i', key: 'key-1', after: '', draft: null }, lost).catch(() => undefined); });
    await screen!.unmount(); screen = null;
    const pairs = () => chat!.rows.map((row) => `${row.id}:${row.state}`);
    await see(false);
    const before = pairs();
    expect(before).toHaveLength(1);
    await see(null);
    expect(pairs()).toEqual(before);
    await see(holds);
    expect(pairs()).toEqual(holds ? [] : before);
  });
});
