// @vitest-environment jsdom
// iPhone 16e, January 1, 2027, largest text, Spanish: the warning about a message
// without an answer stood partly or wholly off the screen, with Retry and the
// field. It is drawn here over the page's real reveal (ScreenKeyboardReveal), in a
// scroll area that measures as that phone does.
import { act, createElement as h, useEffect, useRef, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Row = { id: string; state: 'sending' | 'unanswered' };
// Where things stand before the page moves; the warning is as tall as on the phone.
const WARNING = { top: 900, height: 1100 };
const FIELD = { top: 2010, height: 130 };
const KEYBOARD_TOP = 508;
const phone = vi.hoisted(() => ({ offset: 0, scrolls: 0, keyboardUp: false, grown: 0, fieldHeight: 130, animated: false, hidden: new Set<() => void>() }));
type Frame = (x: number, y: number, width: number, height: number) => void;

vi.mock('react-native', async () => ({
  ...await import('../testing/reactNativeStandIn'),
  Keyboard: { addListener: (name: string, hear: () => void) => { if (name === 'keyboardDidHide') phone.hidden.add(hear); return { remove: () => { phone.hidden.delete(hear); } }; }, isVisible: () => phone.keyboardUp, metrics: () => (phone.keyboardUp ? { screenX: 0, screenY: 508, width: 390, height: 336 } : undefined), dismiss: () => undefined },
}));
vi.mock('./UnansweredMessages', () => ({ UnansweredMessages: ({ lost }: { lost: { rows: readonly Row[] } }) => h('p', null, lost.rows.map((row) => row.state).join()) }));

import { render, type Rendered } from '../testing/reactNativeStandIn';
import type { SentMessage, UnansweredMessagesState } from '../lib/unansweredMessages';
import { useRevealAboveKeyboard } from './keyboardRevealContext';
import { ScreenKeyboardReveal } from './ScreenKeyboardReveal';
import { SendWarning } from './SendWarning';
import { OUTCOME_LAYOUT_MS } from './useOutcomeInView';

const sent: SentMessage<string> = { body: 'I can come at six', intent: 'i', key: 'k', after: '', draft: 'I can come at six' };
const lostWith = (rows: Row[], opening = false, own: 'none' | 'pressed' = 'none'): UnansweredMessagesState<string> => ({
  during: (_sent, work) => work(), before: () => undefined, goneLine: () => null, keyFor: () => 'k', discard: () => undefined, release: () => undefined, setAside: () => undefined,
  went: () => false,
  forget: () => undefined, putBack: () => undefined, canPutBack: () => true, writable: true, fieldFree: true,
  opening: { current: opening }, own: { current: own }, rows: rows.map((row) => ({ ...row, sent })),
});
const field = { measureInWindow: (tell: Frame) => tell(16, FIELD.top + phone.grown - phone.offset, 358, phone.fieldHeight) };

function Page({ children }: { children: ReactNode }) {
  const offset = useRef(phone.offset);
  const scroll = useRef({
    scrollTo: ({ y }: { y: number }) => { phone.offset = y; offset.current = y; phone.scrolls += 1; },
    getNativeScrollRef: () => ({ measureInWindow: (tell: Frame) => tell(0, 0, 390, 844) }),
  });
  return h(ScreenKeyboardReveal, { page: true, scrollRef: scroll as never, scrollOffsetRef: offset, minTop: 111, animated: phone.animated, bottomReserve: 50, children });
}
type Given = Partial<Omit<Parameters<typeof SendWarning<string>>[0], 'children'>>;
const page = (given: Given) => h(Page, null, h(SendWarning<string>, { lost: lostWith([]), shown: null, busy: false, field: { current: field }, ...given }));

let view: Rendered | null = null;
beforeEach(() => {
  Object.assign(phone, { offset: 0, scrolls: 0, keyboardUp: false, grown: 0, fieldHeight: FIELD.height, animated: false });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ x: 16, y: WARNING.top - phone.offset, width: 358, height: WARNING.height }) as DOMRect);
});
afterEach(async () => { await view?.unmount(); view = null; vi.restoreAllMocks(); });
const laidOut = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, OUTCOME_LAYOUT_MS + 20); }); });
/** The page before the send, then with the warning. */
async function warn(given: Given, offset = 400) {
  phone.offset = offset;
  view = await render(page({}));
  await laidOut();
  expect(phone.scrolls).toBe(0);
  await view.rerender(page(given));
  await laidOut();
}
const fieldBottom = () => FIELD.top + phone.grown + FIELD.height - phone.offset;

it.each<[string, Given]>([
  ['what the page says about the message in its field', { shown: 'That message could not be sent.' }],
  ['a message that the field no longer shows', { lost: lostWith([{ id: 'a', state: 'unanswered' }]) }],
])('brings the field and the buttons above it onto the screen (%s)', async (_name, given) => {
  await warn(given);
  // Warning and field are taller than the screen: its end with the buttons shows.
  expect(fieldBottom()).toBe(844 - 50);
  expect(phone.scrolls).toBe(1);
});

// A channel's field has no limit: 200 characters are about 1,000 points at the largest text.
it('brings the buttons and the beginning of the field into view when the field is taller than the screen', async () => {
  phone.fieldHeight = 1000;
  await warn({ shown: 'That message could not be sent.' });
  // Half a screen of the field, and the buttons, which end the warning, whole above it.
  expect(FIELD.top - phone.offset).toBe(844 - 50 - 844 / 2);
  expect(WARNING.top + WARNING.height - phone.offset).toBeGreaterThan(111 + 181);
});

it('leaves a person alone who scrolled up to older messages', async () => {
  await warn({ shown: 'That message could not be sent.' }, 0);
  expect(phone.scrolls).toBe(0);
});

it('shows a message of an earlier visit when the page opens, wherever it stands', async () => {
  view = await render(page({ lost: lostWith([{ id: 'a', state: 'unanswered' }], true) }));
  await laidOut();
  expect(fieldBottom()).toBe(844 - 50);
});

// Pixel, January 1, 2027: the session check after the app was away draws a chat anew, at
// its top. The warning, Retry and the field stood below the screen and stayed there.
it.each<[string, boolean, number]>([['brings', false, 1], ['does not bring', true, 0]])('%s a warning into view that stands there when the page is drawn anew (opened on one message: %s)', async (_name, linked, times) => {
  view = await render(page({ shown: 'That message could not be sent.', linked }));
  await laidOut();
  expect(phone.scrolls).toBe(times);
  if (times) expect(fieldBottom()).toBe(844 - 50);
});

// The app was away while the message was on its way: the chat stands at its top when the
// answer runs out. Out of sight, the person believes that it went (#17415).
it.each([false, true])('shows what became of a message just sent wherever the page stands, once (opened on one message: %s)', async (linked) => {
  const lost = lostWith([], false, 'pressed');
  view = await render(page({ lost, linked }));
  await laidOut();
  await view.rerender(page({ lost, linked, shown: 'That message could not be sent.' }));
  await laidOut();
  expect(fieldBottom()).toBe(844 - 50);
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });
  phone.offset = 0; phone.scrolls = 0;
  await view.rerender(page({ lost: { ...lost, rows: lostWith([{ id: 'a', state: 'unanswered' }]).rows }, linked, shown: 'That message could not be sent.' }));
  await laidOut();
  expect(phone.scrolls).toBe(0);
});

it('asks a page with a scroll area of its own again when another message runs out, and not for changed words', async () => {
  const toEnd = vi.fn(); const shown = 'That message could not be sent.';
  await warn({ shown, toEnd, lost: lostWith([{ id: 'a', state: 'sending' }]) });
  expect(toEnd).toHaveBeenCalledTimes(1);
  await view!.rerender(page({ shown, toEnd, lost: lostWith([{ id: 'a', state: 'sending' }, { id: 'b', state: 'unanswered' }]) }));
  await laidOut();
  expect(toEnd).toHaveBeenCalledTimes(1);
  await view!.rerender(page({ shown, toEnd, lost: lostWith([{ id: 'a', state: 'unanswered' }, { id: 'b', state: 'unanswered' }]) }));
  await laidOut();
  expect(toEnd).toHaveBeenCalledTimes(2);
});

it('does not move the page for a sentence that stood on the keyboard meanwhile, but for one that began there', async () => {
  const shown = 'That message could not be sent.';
  await warn({ shown });
  expect(phone.scrolls).toBe(1);
  phone.offset = 400;
  await view!.rerender(page({ shown, docked: true }));
  await laidOut();
  expect(view!.container.textContent).toBe('');
  await view!.rerender(page({ shown }));
  await laidOut();
  expect(phone.scrolls).toBe(1);
  await view!.rerender(page({}));
  await view!.rerender(page({ shown, docked: true }));
  await laidOut();
  await view!.rerender(page({ shown }));
  await laidOut();
  expect(phone.scrolls).toBe(2);
});

it('stays on the message that the page was opened on', async () => {
  phone.offset = 400;
  view = await render(page({ linked: true, lost: lostWith([{ id: 'a', state: 'unanswered' }], true) }));
  await laidOut();
  expect(phone.scrolls).toBe(0);
});

it('moves again when a message on its way gets no answer, and not when a warning ends', async () => {
  await warn({ lost: lostWith([{ id: 'a', state: 'sending' }]) });
  expect(phone.scrolls).toBe(1);
  phone.offset = 400;
  await view!.rerender(page({ lost: lostWith([{ id: 'a', state: 'unanswered' }, { id: 'b', state: 'unanswered' }]) }));
  await laidOut();
  expect(phone.scrolls).toBe(2);
  await view!.rerender(page({ lost: lostWith([{ id: 'b', state: 'unanswered' }]) }));
  await laidOut();
  await view!.rerender(page({}));
  await laidOut();
  expect(phone.scrolls).toBe(2);
  expect(view!.container.textContent).toBe('');
});

// Pixel, January 1, 2027, seen twice: the person came back while the message was on
// its way and stayed. When the answer ran out, only the sentence was on the screen.
it('brings the buttons and the field into view for a person who stayed until the answer ran out', async () => {
  view = await render(page({ lost: lostWith([{ id: 'a', state: 'sending' }], true) }));
  await laidOut();
  // The words are in the field again and the sentence stands above it: the page grew.
  phone.grown = 300;
  expect(fieldBottom()).toBe(844 + 250);
  await view.rerender(page({ shown: 'We could not confirm that your message was sent.' }));
  await laidOut();
  expect(fieldBottom()).toBe(844 - 50);
});

// iPhone SE, January 1, 2027, task chat: the sentence came, the chat read its messages
// again, and then Retry and Discard pushed the field 210 points down, off the screen.
it('looks once more when the send has ended and the buttons are there', async () => {
  const shown = 'We could not confirm that your message was sent.';
  await warn({ shown, busy: true });
  phone.grown = 210;
  expect(fieldBottom()).toBe(844 - 50 + 210);
  await view!.rerender(page({ shown }));
  await laidOut();
  expect(fieldBottom()).toBe(844 - 50);
  expect(phone.scrolls).toBe(2);
});

it('leaves a person alone who scrolled up to older messages before the send has ended', async () => {
  const shown = 'We could not confirm that your message was sent.';
  const lost = lostWith([], false, 'pressed');
  await warn({ shown, busy: true, lost });
  expect(phone.scrolls).toBe(1);
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });
  phone.grown = 210; phone.offset = 0;
  await view!.rerender(page({ shown, lost }));
  await laidOut();
  expect(phone.scrolls).toBe(1);
  expect(phone.offset).toBe(0);
});

// A long way down with animation: the buttons come while the page is still above the warning.
it('looks once more for the buttons that come while the page is still on its way', async () => {
  const shown = 'We could not confirm that your message was sent.';
  const lost = lostWith([], false, 'pressed');
  await warn({ shown, busy: true, lost }, 0);
  expect(phone.scrolls).toBe(1);
  phone.grown = 210; phone.offset = 0;
  await view!.rerender(page({ shown, lost }));
  await laidOut();
  expect(phone.scrolls).toBe(2);
});

it('leaves a person where they are who read the sentence on the keyboard', async () => {
  const shown = 'That message could not be sent.';
  const lost = lostWith([], false, 'pressed');
  view = await render(page({ lost }));
  await view.rerender(page({ lost, shown, docked: true }));
  await laidOut();
  await view.rerender(page({ lost, shown }));
  await laidOut();
  expect(phone.scrolls).toBe(0);
});

// Steward chat: "Message saved. Refresh is unavailable." stands while Home is read again,
// and nothing comes below it. That page moves for a new sentence only.
it('tells a page with a scroll area of its own about a sentence once, also when the send ends later', async () => {
  const toEnd = vi.fn(); const shown = 'Message saved. Refresh is unavailable.';
  const lost = lostWith([], false, 'pressed');
  await warn({ shown, busy: true, toEnd, lost });
  await view!.rerender(page({ shown, toEnd, lost }));
  await laidOut();
  expect(toEnd.mock.calls).toEqual([[500, true]]);
});

it('moves for a second warning while the page still moves for the first', async () => {
  phone.animated = true;
  await warn({ lost: lostWith([{ id: 'a', state: 'sending' }]) });
  phone.grown = 300;
  await view!.rerender(page({ shown: 'We could not confirm that your message was sent.' }));
  await laidOut();
  expect(phone.scrolls).toBe(2);
  expect(fieldBottom()).toBe(844 - 50);
});

it.each([true, false])('with the keyboard open lifts the field only while the person types in it (%s)', async (typing) => {
  phone.keyboardUp = true;
  // The warning begins above the keyboard, the field below it.
  await warn({ shown: 'That message could not be sent.', typing: { current: typing } }, 800);
  if (typing) expect(fieldBottom()).toBeLessThanOrEqual(KEYBOARD_TOP);
  else expect(phone.scrolls).toBe(0);
});

it('still shows a message when another one of an earlier visit ends before the page has moved', async () => {
  const both: Row[] = [{ id: 'a', state: 'unanswered' }, { id: 'b', state: 'sending' }];
  view = await render(page({ lost: lostWith(both, true) }));
  await view.rerender(page({ lost: lostWith(both.slice(0, 1), true) }));
  await laidOut();
  expect(fieldBottom()).toBe(844 - 50);
});

// A send closes the keyboard: with no connection the warning is there before it is gone.
const keyboardGoes = () => act(async () => { phone.keyboardUp = false; for (const hear of [...phone.hidden]) hear(); });
it.each([undefined, { current: false }])('looks again once the keyboard that the send closed is gone', async (typing) => {
  phone.keyboardUp = true;
  await warn({ shown: 'That message could not be sent.', typing }, 800);
  expect(phone.scrolls).toBe(0);
  await keyboardGoes();
  await laidOut();
  expect(fieldBottom()).toBe(844 - 50);
});

it('moves nothing when a keyboard that stayed open is put away later', async () => {
  phone.keyboardUp = true;
  await warn({ shown: 'That message could not be sent.' }, 800);
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 1_000); }); });
  await keyboardGoes();
  await laidOut();
  expect(phone.scrolls).toBe(0);
});

it('tells a page with a scroll area of its own that it was drawn with the warning, and shows nothing without a field', async () => {
  const toEnd = vi.fn();
  phone.offset = 400;
  view = await render(page({ shown: 'That message could not be sent.', toEnd }));
  await laidOut();
  expect(toEnd.mock.calls).toEqual([[500, true]]);
  await view.rerender(page({ shown: 'That message could not be sent.', toEnd, off: true }));
  await laidOut();
  expect(view.container.textContent).toBe('');
  // The field is there again, for a message the person was reading: not a page drawn anew.
  await view.rerender(page({ shown: 'That message could not be sent.', toEnd }));
  await laidOut();
  expect(toEnd.mock.calls).toEqual([[500, true], [500, false]]);
});

it('tells a page with a scroll area of its own where the warning begins', async () => {
  const toEnd = vi.fn();
  await warn({ shown: 'That message could not be sent.', toEnd });
  expect(toEnd.mock.calls).toEqual([[500, false]]);
  expect(phone.scrolls).toBe(0);
});

// Without `atEnd` a block that is too tall shows its beginning, as before.
it('keeps the beginning of other tall blocks on the screen', async () => {
  phone.offset = 400;
  function Other() {
    const { bringIntoView } = useRevealAboveKeyboard();
    useEffect(() => { bringIntoView({ measureInWindow: (tell: Frame) => tell(0, WARNING.top - phone.offset, 358, 1240) }); }, [bringIntoView]);
    return null;
  }
  view = await render(h(Page, null, h(Other)));
  expect(WARNING.top - phone.offset).toBe(111);
});
