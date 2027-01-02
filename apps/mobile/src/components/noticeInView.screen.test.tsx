// @vitest-environment jsdom
// Record 17130, seen on an iPhone 14 Pro: at the largest text the lines about an
// unanswered send stood far below the screen on My work. They come into view by
// themselves: once each, one at a time, and never while the person is busy with
// another part of the page. The real notices on a page that only notes its moves.
import { act, createElement as h, useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, Keyboard, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts, harnessApp, signIn } from '../testing/retainedDraftHarness';
import { nativeUiText } from '../lib/nativeUiCopy';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({ app: {} as Record<string, unknown>, add: null as null | (() => void), create: vi.fn(), find: vi.fn(), keepBooking: null as null | (() => void), said: [] as string[] }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../lib/announce', () => {
  const say = (message: string) => { port.said.push(message); return () => undefined; };
  return { useAccessibilityAnnouncementQueue: () => say };
});
// As the real Notice: it says its line, or the sentence given for it, unless it is told not to.
vi.mock('./ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, Notice: ({ children, announce = true, spoken = children }: { children: string; announce?: boolean; spoken?: string }) => {
    useEffect(() => { if (announce) port.said.push(spoken); }, [spoken, announce]);
    return h('p', null, children);
  } };
});
vi.mock('./BottomSheet', () => ({ BottomSheet: ({ open, children, footer, onClose }: { open: boolean; children: ReactNode; footer: ReactNode; onClose: () => void }) =>
  (open ? h('section', null, children, footer, h('button', { onClick: onClose }, 'Close sheet')) : null) }));
vi.mock('./DateField', () => ({ DateField: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp(port.app) };
});
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ check: async () => 'current' }) }));
vi.mock('../services/taskEditing', () => ({ TASK_TITLE_MAX: 160, isTaskTitle: (title: string) => title.trim().length > 0, loadTaskAssignees: async () => [], taskEditFailure: () => 'failed' }));
vi.mock('../services/taskQuickAdd', () => ({ createQuickAddTask: port.create, loadTaskPlaces: async () => ['General'], quickAddMayRetry: () => false }));
vi.mock('../services/ownNewTask', () => ({ newestOwnTaskTime: async () => null, findOwnNewTask: port.find }));
vi.mock('../lib/tabBarAction', () => ({ barCarriesPageAction: () => true }));
vi.mock('../lib/plusChooser', () => ({ usePlusChoiceHandler: (_key: string, handler: (() => void) | null) => { port.add = handler; } }));

import { RevealContext, type KeyboardReveal } from './keyboardRevealContext';
import { TaskQuickAdd } from './TaskQuickAddSheet';
import { UnansweredWords } from './UnansweredWords';
import { useNoticeInView } from './useNoticeInView';
import { UnansweredMessages } from './UnansweredMessages';
import type { UnansweredMessagesState } from '../lib/unansweredMessages';
import { UnansweredBookingNotice, useUnansweredBookings } from '../features/unansweredBookings';

let screen: Rendered | null = null;
let moves: string[] = [];
let scrolledAway = false;
let typing = false;
const newPage = (): KeyboardReveal => ({
  reveal: () => undefined, release: () => undefined, atTop: () => !scrolledAway,
  bringIntoView: (line) => { moves.push(line instanceof HTMLElement ? line.textContent : 'nothing'); },
});
function LoseBooking() {
  const bookings = useUnansweredBookings();
  port.keepBooking = () => bookings.keep(bookings.entryFor({ type: null, duration: 30, stewardId: null, place: 'Room 3', slot: '2027-01-04T15:00:00Z' }));
  return null;
}
let page = newPage();
const myWork = () => h(RevealContext.Provider, { value: page }, h(TaskQuickAdd, { onCreated: () => undefined, namesUnanswered: true }), h(UnansweredBookingNotice), h(LoseBooking));
const visit = async () => { page = newPage(); screen = await render(myWork()); await wait(1000); };
const leave = async () => { await screen!.unmount(); screen = null; };
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  port.said = []; moves = []; scrolledAway = false; typing = false;
  vi.spyOn(Keyboard, 'isVisible').mockImplementation(() => typing);
  port.create.mockReset().mockRejectedValue(new TypeError('Network request timed out'));
  port.find.mockReset().mockRejectedValue(new Error('offline'));
});
afterEach(async () => { await screen?.unmount(); screen = null; clearHeldDrafts(); vi.restoreAllMocks(); vi.useRealTimers(); setPlatform('ios'); });

describe.each<['en' | 'es', 'ios' | 'android']>([['en', 'ios'], ['es', 'ios'], ['en', 'android'], ['es', 'android']])('a notice of an unanswered send on My work (%s, %s)', (language, os) => {
  const t = nativeUiText(language);
  const task = (title: string) => t('We couldn’t confirm that the task “{title}” was created.', { title });
  const booking = t('Your last booking is not confirmed, so do not count on it yet. Check it under One-on-ones.');
  const loseTask = async (title: string) => {
    await act(async () => { port.add!(); });
    await type(getExposed(screen!.container, t('New task title')) as HTMLInputElement, title);
    await press(getExposed(screen!.container, t('Create task')));
    await wait(1000);
  };
  const loseBooking = async () => { await act(async () => { port.keepBooking!(); }); await wait(1000); };
  beforeEach(() => {
    setPlatform(os);
    signIn();
    port.app = { ...harnessApp(), memberLanguage: language };
  });

  it('comes into view once, not on every visit while it stands, and a new one again', async () => {
    await visit();
    await loseTask('Call Dana');
    await leave();
    // The form's own answer moved its sheet, not this page.
    moves = [];
    await visit();
    expect(moves).toHaveLength(1);
    expect(moves[0]).toContain(task('Call Dana'));
    for (let again = 0; again < 3; again += 1) { await leave(); await visit(); }
    expect(screen!.container.textContent).toContain(task('Call Dana'));
    expect(moves).toHaveLength(1);
    await loseBooking();
    expect(moves).toHaveLength(2);
    expect(moves[1]).toContain(booking);
  });

  it('is said aloud without the title, on My work and in the next form', async () => {
    await visit();
    await loseTask('Call Dana');
    await leave();
    port.said = [];
    await visit();
    expect(screen!.container.textContent).toContain(task('Call Dana'));
    expect(port.said).toEqual([t('We couldn’t confirm that one of your new tasks was created.')]);
    await act(async () => { port.add!(); });
    expect(port.said).toHaveLength(2);
    expect(port.said.join()).not.toContain('Call Dana');
    await leave();
    port.said = [];
    screen = await render(h(UnansweredWords, { line: 'Question “Who covers Sunday?”', entry: {}, onDiscard: () => undefined }));
    expect(screen.container.textContent).toContain('Who covers Sunday?');
    expect(port.said).toEqual([t('We couldn’t confirm something you sent from this page.')]);
  });

  it('never reads a message of a chat aloud, whatever became of it', async () => {
    const sent = { body: 'I am scared of Mr. Hall', intent: 'words', key: 'key', after: '', draft: null };
    const chat = (state: 'sending' | 'unanswered', refused?: string) => {
      // What the box reads of it.
      const lost: Partial<UnansweredMessagesState<null>> = {
        rows: [{ id: state, state, sent: { ...sent, refused } }], fieldFree: true, canPutBack: () => true, goneLine: () => null, putBack: () => undefined, forget: () => undefined,
      };
      return lost as UnansweredMessagesState<null>;
    };
    const said = async (lost: UnansweredMessagesState<null>) => {
      port.said = [];
      screen = await render(h(UnansweredMessages<null>, { lost }));
      expect(screen.container.textContent).toContain(sent.body);
      await leave();
      return port.said;
    };
    expect(await said(chat('sending'))).toEqual([t('One of your messages here is still being sent.')]);
    expect(await said(chat('unanswered'))).toEqual([t('We couldn’t confirm something you sent from this page.')]);
    expect(await said(chat('unanswered', 'no longer a worker'))).toEqual([t('One of your messages here was not sent.')]);
  });

  it('moves the page once for two notices, to the upper one, with the other right below it', async () => {
    await visit();
    await loseTask('Print the flyers');
    await act(async () => { port.keepBooking!(); });
    await leave();
    moves = [];
    await visit();
    expect(moves).toHaveLength(1);
    expect(moves[0]).toContain(task('Print the flyers'));
    const words = screen!.container.textContent;
    expect(words.indexOf(booking)).toBeGreaterThan(words.indexOf(task('Print the flyers')));
  });

  it('moves a sheet too, which has no top of its own to ask for', async () => {
    await visit();
    page = { reveal: page.reveal, release: page.release, bringIntoView: page.bringIntoView };
    await screen!.rerender(myWork());
    await loseBooking();
    expect(moves).toHaveLength(1);
  });

  it.each<[string, () => void]>([['types in another field', () => { typing = true; }], ['has scrolled down', () => { scrolledAway = true; }]])('leaves the page alone when it comes while the person %s', async (_name, busy) => {
    await visit();
    busy();
    await loseBooking();
    expect(screen!.container.textContent).toContain(booking);
    expect(moves).toEqual([]);
    // The next time the page is opened it is shown, once.
    typing = false; scrolledAway = false;
    await leave();
    await visit();
    expect(moves).toHaveLength(1);
  });
});

it('always shows the answer to a press just made, and a late one only to a person who is at the top', async () => {
  const Line = ({ notice, pressed }: { notice: object | null; pressed: boolean }) => h('p', { ref: useNoticeInView(notice, pressed) as never }, 'Task created');
  const draw = (notice: object | null, pressed: boolean) => h(RevealContext.Provider, { value: page }, h(Line, { notice, pressed }));
  page = newPage();
  screen = await render(draw(null, true));
  scrolledAway = true;
  await screen.rerender(draw({ late: true }, false));
  await wait(1000);
  expect(moves).toEqual([]);
  await screen.rerender(draw({ late: false }, true));
  await wait(1000);
  expect(moves).toEqual(['Task created']);
});
