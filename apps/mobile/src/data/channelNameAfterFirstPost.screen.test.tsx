import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h, Fragment, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';

// BUG-UG-NATIVE-ANDROID-CHANNEL-NAME-BECOMES-GENERAL-AFTER-POSTING-20261111
// (#8236), executed on the shared stand-in (#8319): the first post in a
// channel created its thread titled "general", and the next refresh read
// that title back as the channel's name. The channel screen runs on the real
// live channel store over a backend stand-in that keeps what the post wrote.
// The same screen also runs the ledger 119 follow-up to #8304 below: the
// /remind text and the staff pin in the member's saved language.
const route = vi.hoisted(() => ({ id: 'space-1', post: undefined as string | undefined, replace: vi.fn(), nameInCapsule: false }));
const backend = vi.hoisted(() => ({ client: null as unknown }));
const app = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  demoVisit: null as ReturnType<typeof useSharedDemoVisit>,
  session: { user: { id: 'member-a' } },
  roles: null as string[] | null, held: [] as string[], staffRead: true, place: 'chapter-1',
  sessionProofUnavailable: false,
  viewerZone: null as string | null,
  remind: null as null | ((args: Record<string, unknown>) => { data: unknown; error: unknown; status?: number }),
  setPinned: (async () => ({ data: { pinnedAt: null }, error: null })) as (
    threadID: string, pinned: boolean
  ) => Promise<{ data: { pinnedAt: string | null } | null; error: object | null; status?: number }>,
}));
vi.mock('react-native', async () => {
  const standIn: typeof import('../testing/keyboardRevealStandIn') = await import('../testing/keyboardRevealStandIn');
  const native = standIn.reactNativeWithRevealBlocks;
  return { ...native, View: ({ accessibilityLiveRegion, ...props }: ComponentProps<typeof native.View> & {
    accessibilityLiveRegion?: 'polite' | 'assertive';
  }) => accessibilityLiveRegion
    ? h('div', { 'aria-live': accessibilityLiveRegion }, h(native.View, props))
    : h(native.View, props) };
});
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
type ChannelUI = typeof import('../components/ui');
vi.mock('../components/ui', async (importOriginal) => {
  const { Notice, StateMessage, useOutcomeAnnouncement } = await importOriginal<ChannelUI>();
  return { ...(await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen, Avatar: () => null, Notice, StateMessage, useOutcomeAnnouncement };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => (route.post ? { id: route.id, post: route.post } : { id: route.id }), Redirect: () => null, useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: route.replace }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => {
    const writer = stubSessionWriter(() => backend.client);
    if (!app.sessionProofUnavailable) return writer;
    return {
      ...writer,
      check: async () => 'unavailable',
      client: async () => { throw new WriterSessionChanged(); },
    };
  },
  getSupabaseClient: () => backend.client,
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', session: app.session, organizationID: 'org-1', previewHat: null, authorizedRoles: app.roles ?? (app.demoVisit ? ['steward'] : ['member']), staffRoleChoices: app.held, staffScopeAvailable: app.staffRead, confirmedMembershipScope: [{ chapterID: app.place, organizationID: 'org-1' }], resumeDraftReads: { dashboard: true, memberships: true, staff: app.staffRead }, sharedDemoVisit: app.demoVisit,
  memberLanguage: app.language,
  dashboard: { member: { id: 'member-a', chapterID: 'chapter-1', name: 'Worker A', initials: 'MA', language: app.language } },
  chapterMemberships: [{ chapterID: 'chapter-1', organizationID: 'org-1', selected: true }],
}) }));
// Staff controls with the pin on; pin attempts use the real API over the stand-in RPC.
vi.mock('./channelControls', async () => {
  const actual = (await vi.importActual('./channelControls')) as typeof import('./channelControls');
  const shared = (await vi.importActual('../lib/channelControlsShared')) as typeof import('../lib/channelControlsShared');
  const controls = { ...shared.UNAVAILABLE_CHANNEL_CONTROLS, available: true, canPin: true,
    switches: { ...shared.UNAVAILABLE_CHANNEL_CONTROLS.switches, channelPinning: true, notificationLevels: true, keywordAlerts: true } };
  return { ...actual,
    useChannelControls: () => ({ controls, live: true, status: 'ready', applySetting: () => undefined, reload: async () => undefined }),
  };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), error: vi.fn(), impact: vi.fn(), warning: vi.fn() } }));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h(Fragment, null, children), useScreenNameAlreadySpoken: () => ({ duplicate: route.nameInCapsule }) }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowMessageActions: ({ children, aboveFooter }: { children?: ReactNode; aboveFooter?: ReactNode }) => h(Fragment, null, children, aboveFooter) }));
vi.mock('../components/MessageReactions', () => ({ AddReactionChip: () => null, MessageReactionButton: () => null, MessageReactionPicker: () => null }));
vi.mock('../components/NativeMessageActions', () => ({ NativeMessageActions: () => null }));
vi.mock('../components/ChannelPollCard', () => ({ ChannelPollCard: () => null }));
vi.mock('../components/MessageReplies', () => ({ MessageReplies: () => null, ParentMessageControl: () => null, ReplyCountControl: () => null, useMessageReplyCounts: () => ({}) }));
vi.mock('../features/SavedPulseCharts', () => ({ LiveChartMessage: () => null }));
// A web module that loads the root package's React copy; its signal is not under test.
vi.mock('../../../../src/features/learningPeriod/undoneSignal.js', () => ({ announceLearningUndone: vi.fn(), useLearningUndone: () => undefined }));

import { createChannelBackend } from '../testing/channelBackendStandIn';
import { stubPlainRequire } from '../testing/plainRequire';
import { AccessibilityInfo } from 'react-native';
import type { ChannelLoadFault } from '../lib/channelLoadDiagnosis';
import { nativeUiSpanish } from '../lib/nativeUiCopy';
import { messageInboxCopy } from '../lib/messageInboxCopy';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import { focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal } from '../testing/keyboardRevealStandIn';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';
import { liveChannelStore } from './liveChannels';
import { useChannelStore } from './useChannels';
import ChannelScreen from '../../app/channel/[id]';

// A post's id is minted with a plain require of expo-crypto, which vi.mock does
// not reach.
afterAll(stubPlainRequire({ 'expo-crypto': { randomUUID: () => globalThis.crypto.randomUUID() } }));

const announceDirect = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
const announceQueued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');

const spaces = [
  { id: 'space-1', chapter_id: 'chapter-1', name: 'Welcome to Quillmere', name_es: 'Bienvenida a Quillmere', description: 'Welcome', visibility: 'chapter', archived_at: null },
  { id: 'space-2', chapter_id: 'chapter-1', name: 'Branch nominations', name_es: 'Nominaciones de la sección', description: 'Nominations', visibility: 'chapter', archived_at: null },
];

let screen: Rendered | null = null;
// Ledger 80: wait on what the screen shows, one task turn at a time, instead
// of a fixed number of turns.
const until = (check: () => void) => vi.waitFor(async () => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  check();
}, { timeout: 3000, interval: 1 });
beforeEach(() => { resetKeyboardReveal(); backend.client = createChannelBackend({ chapter_spaces: spaces }).client; });
afterEach(async () => { await screen?.unmount(); screen = null; route.nameInCapsule = false; setPlatform('ios'); app.language = 'en'; app.demoVisit = null; app.sessionProofUnavailable = false; app.viewerZone = null; app.roles = null; app.held = []; app.staffRead = true; app.place = 'chapter-1'; });

describe.each<'ios' | 'android'>(['ios', 'android'])('channel name after the first post on %s', (os) => {
  it('keeps each of two channels named as it was after posting and a refresh', async () => {
    setPlatform(os);
    for (const space of spaces) {
      route.id = space.id;
      screen = await render(h(ChannelScreen));
      const header = () => Array.from(screen!.container.querySelectorAll('[role=heading]')).map((node) => node.textContent);
      const posted = () => liveChannelStore.channel(space.id)?.messages.map((message) => message.body);
      await until(() => {
        expect(header()).toEqual([space.name]);
        getExposed(screen!.container, `Message ${space.name}`);
      });
      await type(getExposed(screen.container, `Message ${space.name}`), `First post in ${space.name}`);
      await press(getExposed(screen.container, 'Send message'));
      await until(() => expect(posted()).toEqual([`First post in ${space.name}`]));
      await act(async () => { await liveChannelStore.refresh(); });
      await until(() => {
        expect(header()).toEqual([space.name]);
        expect(exposedNames(screen!.container).join(' ')).not.toMatch(/\bgeneral\b/);
        expect(posted()).toEqual([`First post in ${space.name}`]);
        expect(liveChannelStore.channels().map((channel) => channel.name).sort()).toEqual(spaces.map((entry) => entry.name).sort());
      });
      await screen.unmount(); screen = null;
    }
  });
});

// Ledger 119 (#8304 follow-up): a member who saved Spanish still got the
// channel's /remind usage, errors, refusals and confirmation, and the staff pin
// button and its notices, in English.
const threads = [{ id: 'thread-a', space_id: 'space-1', title: 'Welcome to Quillmere', status: 'open', created_at: '2026-11-11T12:00:00.000Z', pinned_at: null }];
const text = () => screen!.container.textContent ?? '';
const composer = () => exposedNames(screen!.container).find((name) => name.startsWith(app.language === 'es' ? 'Mensaje para ' : 'Message '));
// Sends once the composer is on screen; the caller waits on the reply it expects.
async function sendDraft(draft: string) {
  await until(() => expect(composer()).toBeDefined());
  await type(getExposed(screen!.container, composer()!), draft);
  await press(getExposed(screen!.container, app.language === 'es' ? 'Enviar mensaje' : 'Send message'));
}
const shows = (expected: string) => until(() => expect(text()).toContain(expected));

// The devices' own words for a request that got no answer, from the #13618
// probe on Dec 9, 2026 (a Pixel 7 emulator and an iPhone 17 simulator).
const ANDROID_NO_ANSWER = 'fetch failed: java.net.ConnectException: Failed to connect to /10.0.2.2:1';
const IPHONE_NO_ANSWER = 'fetch failed: UnexpectedException: Could not connect to the server. (at ExpoModulesCore/Promise.swift:56)';

describe.each<'ios' | 'android'>(['ios', 'android'])('channel /remind and pin text in the saved language on %s', (os) => {
  let storedThread: Record<string, unknown> | undefined;
  beforeEach(() => {
    route.id = 'thread-a';
    app.remind = null;
    app.setPinned = vi.fn(async (_threadID: string, pinned: boolean) => ({
      data: { pinnedAt: pinned ? '2026-11-12T15:00:00.000Z' : null }, error: null,
    }));
    const stand = createChannelBackend({ chapter_spaces: spaces, chapter_threads: threads });
    storedThread = stand.rows.chapter_threads?.find((thread) => thread.id === 'thread-a');
    backend.client = { ...stand.client, rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === 'get_chapter_space_posting_rules') return { data: { 'space-1': { mode: 'members', refusal: null, maySet: false } }, error: null };
      if (name === 'get_group_time_zones' && app.viewerZone) {
        return { data: {
          released: true,
          organization: { timeZone: 'America/New_York' },
          chapters: [{ chapterId: 'chapter-1', name: 'Quillmere', timeZone: 'America/New_York' }],
          units: [],
          memberClock: { chapterId: 'chapter-1', timeZone: app.viewerZone },
        }, error: null };
      }
      if (name === 'set_chapter_thread_pinned') return app.setPinned(String(args.p_thread_id), args.p_pinned === true);
      if (name === 'create_channel_here_reminder' && app.remind) return app.remind(args);
      return { data: null, error: null };
    } };
    announceDirect.mockClear();
    announceQueued.mockClear();
    setPlatform(os);
  });

  it.each<['en' | 'es', string]>([
    ['en', 'Practice only. The demo did not set your reminder.'],
    ['es', 'Solo para practicar. La demostración no programó tu recordatorio.'],
  ])('keeps a shared demo staff reminder in practice in %s', async (language, notice) => {
    app.language = language;
    const writeReminder = vi.fn((args: Record<string, unknown>) => ({ data: { id: 'reminder-1', remindAt: args.p_remind_at }, error: null }));
    app.remind = writeReminder;
    const client = backend.client as { rpc: (name: string, args: Record<string, unknown>) => Promise<unknown> };
    const rpc = client.rpc;
    client.rpc = (name, args) => name === 'get_member_organization_configuration'
      ? Promise.resolve({ data: { switches: { 'features.messaging.remind_here': true } }, error: null })
      : rpc(name, args);
    function DemoStaffChannel() {
      app.demoVisit = useSharedDemoVisit('authenticated', app.session.user.id, 'steward');
      return h(ChannelScreen);
    }
    screen = await render(h(DemoStaffChannel));
    const tip = "To remind this channel's staff, type /remind here, a time like tomorrow 9am, then your note.";
    await shows(language === 'es' ? nativeUiSpanish[tip] : tip);

    // Two actions with identical feedback each get one announcement.
    let previousFeedback: Element | undefined;
    for (const agenda of ['this week', 'next week']) {
      announceDirect.mockClear();
      announceQueued.mockClear();
      await sendDraft(`/remind here in 20m Review the practice agenda for ${agenda}`);
      await shows(notice);

      const feedback = Array.from(screen.container.querySelectorAll('*'))
        .filter((node) => node.children.length === 0 && node.textContent === notice);
      expect(feedback).toHaveLength(1);
      expect(feedback[0]).not.toBe(previousFeedback);
      previousFeedback = feedback[0];
      // The Notice speaks it once on each platform (#10918): queued on iOS,
      // the plain call on Android.
      await until(() => expect((os === 'ios' ? announceQueued : announceDirect).mock.calls.length).toBe(1));
      if (os === 'ios') {
        expect(announceQueued).toHaveBeenCalledExactlyOnceWith(notice, { queue: true });
        expect(announceDirect).not.toHaveBeenCalled();
      } else {
        expect(announceDirect).toHaveBeenCalledExactlyOnceWith(notice);
        expect(announceQueued).not.toHaveBeenCalled();
      }
    }
    expect(writeReminder).not.toHaveBeenCalled();
    expect(liveChannelStore.channel('thread-a')?.messages ?? []).toEqual([]);
    expect(text()).not.toMatch(/will be reminded|Se le recordará/);
  });

  // #10918 (#11148): a /remind outcome is spoken by its Notice, and a
  // repeat with the same words is a new outcome, spoken again.
  it.each<{ draft: string; outcome: string }>([
    { draft: '/remind', outcome: "Remind this channel's staff:" },
    { draft: '/remind here', outcome: 'Add a time: "in 20m", "tomorrow 9am" or "on 2026-07-01".' },
  ])('speaks a repeated $draft outcome each time', async ({ draft, outcome }) => {
    screen = await render(h(ChannelScreen));
    const spoken = () => (os === 'ios' ? announceQueued : announceDirect).mock.calls.map((call) => String((call as unknown[])[0]));
    announceDirect.mockClear(); announceQueued.mockClear();
    await sendDraft(draft);
    await until(() => expect(spoken().filter((message) => message.includes(outcome))).toHaveLength(1));
    await sendDraft(draft);
    await until(() => expect(spoken().filter((message) => message.includes(outcome))).toHaveLength(2));
  });

  it.each<['en' | 'es', string]>([
    ['en', 'This channel is read only. Nobody can post in it now.'],
    ['es', 'Este canal es de solo lectura. Ahora nadie puede publicar en él.'],
  ])('speaks the read only sentence once after a refusal, and again for each later press (%s)', async (language, sentence) => {
    app.language = language;
    let refusal: string | null = null;
    const client = backend.client as { rpc: (name: string, args: Record<string, unknown>) => Promise<unknown> };
    const rpc = client.rpc;
    client.rpc = (name, args) => name === 'get_chapter_space_posting_rules'
      ? Promise.resolve({ data: { 'space-1': { mode: refusal ? 'read_only' : 'members', refusal, maySet: false } }, error: null })
      : rpc(name, args);
    app.remind = () => { refusal = 'channel-read-only'; return { data: null, error: { code: '42501', hint: 'channel-read-only', message: 'refused' } }; };
    screen = await render(h(ChannelScreen));
    const heard = () => (os === 'ios' ? announceQueued : announceDirect).mock.calls.filter((call) => String((call as unknown[])[0]).includes(sentence)).length;
    await sendDraft('/remind here in 20m Review the agenda');
    await until(() => {
      expect(heard()).toBe(1);
      expect(getExposed(screen!.container, language === 'es' ? 'Enviar mensaje' : 'Send message').getAttribute('aria-disabled')).toBe('true');
    });
    expect(text().split(sentence)).toHaveLength(2);
    for (const spoken of [2, 3]) {
      await act(async () => { getExposed(screen!.container, composer()!).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
      await until(() => expect(heard()).toBe(spoken));
      expect(text().split(sentence)).toHaveLength(2);
    }
  });

  it('gives a Spanish worker the usage, errors, refusals and confirmation in Spanish', async () => {
    app.language = 'es';
    screen = await render(h(ChannelScreen));

    await sendDraft('/remind');
    await shows('Recuérdale algo al equipo de este canal:');
    expect(text()).toContain('/remind here in 20m <qué>');
    expect(text()).not.toContain("Remind this channel's staff");

    await sendDraft('/remind here');
    await shows(nativeUiSpanish['Add a time: "in 20m", "tomorrow 9am" or "on 2026-07-01".']);
    await sendDraft('/remind me in 20m Revisar la agenda');
    await shows('En un canal, “/remind here” le recuerda al equipo del canal.');

    app.remind = () => ({ data: null, error: { code: '54000' } });
    await sendDraft('/remind here in 20m Revisar la agenda');
    await shows('Llegaste al límite de recordatorios de este canal.');

    app.remind = (args) => ({ data: { id: 'reminder-1', remindAt: args.p_remind_at }, error: null });
    await sendDraft('/remind here in 20m Revisar la agenda');
    await shows('Se le recordará al equipo de este canal ');
    expect(text()).toContain(': Revisar la agenda');
    expect(text()).not.toMatch(/will be reminded|reached the reminder limit|Add a time/);
    const announcement = os === 'ios' ? announceQueued : announceDirect;
    // The note is the person's own words: it stays on the page (never private text aloud).
    await until(() => expect(announcement.mock.lastCall?.[0]).toBe('Recordatorio programado'));
    expect(announcement.mock.calls.map((call) => String((call as unknown[])[0])).filter((words) => words.includes('Revisar la agenda'))).toEqual([]);

    // Without a backend client the screen refuses before any request.
    backend.client = null;
    await sendDraft('/remind here in 20m Revisar la agenda');
    await shows(nativeUiSpanish['Channel staff reminders need a signed-in staff account. Preview does not set one.']);
  });

  it.each<['en' | 'es', string]>([
    ['en', "This channel's staff will be reminded Nov 22, 2026, 4:30 PM PST: Review the agenda"],
    ['es', 'Se le recordará al equipo de este canal 22 nov 2026, 4:30 p. m. PST: Review the agenda'],
  ])('confirms the saved reminder on the reader’s group clock in %s', async (language, confirmation) => {
    app.language = language;
    app.viewerZone = 'America/Los_Angeles';
    const remind = vi.fn((args: Record<string, unknown>) => ({ data: { id: 'reminder-1', remindAt: args.p_remind_at }, error: null }));
    app.remind = remind;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-23T00:10:00Z'));
    try {
      screen = await render(h(ChannelScreen));
      await sendDraft('/remind here in 20m Review the agenda');
      expect(remind).toHaveBeenCalledWith({
        p_space_id: 'space-1', p_remind_at: expect.stringMatching(/^2026-11-23T00:30:00\.\d{3}Z$/u), p_note: 'Review the agenda',
      });
      await shows(language === 'es' ? 'Se le recordará al equipo de este canal' : "This channel's staff will be reminded");
      expect(text()).toContain(confirmation);
      const announcement = os === 'ios' ? announceQueued : announceDirect;
      // One turn for the announcement queue; the clock stands still here, so no waiting on it.
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
      expect(announcement.mock.lastCall?.[0]).toBe(language === 'es' ? 'Recordatorio programado' : 'Reminder set');
      expect(announcement.mock.calls.map((call) => String((call as unknown[])[0])).filter((words) => words === confirmation || words.includes('Review the agenda'))).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  // #12334 (#12201): a reminder accepted while the group clock
  // is still loading names its time on the clock that is loaded when it is
  // read, never the Eastern fallback it was sent under, whichever answers first.
  it.each<['zone first' | 'receipt first']>([['zone first'], ['receipt first']])('confirms a reminder sent before the group clock loads on the loaded clock (%s)', async (order) => {
    app.language = 'en';
    app.viewerZone = 'America/Los_Angeles';
    const client = backend.client as { rpc: (name: string, args: Record<string, unknown>) => Promise<unknown> };
    const rpc = client.rpc;
    let answerZone: () => void = () => {};
    const zoneRead = new Promise<void>((resolve) => { answerZone = resolve; });
    let answerReminder: () => void = () => {};
    const reminderSaved = new Promise<void>((resolve) => { answerReminder = resolve; });
    const remind = vi.fn((args: Record<string, unknown>) => ({ data: { id: 'reminder-1', remindAt: args.p_remind_at }, error: null }));
    app.remind = remind;
    // Both answers are held: the group clock read and the reminder receipt.
    let requested = false;
    client.rpc = async (name, args) => {
      if (name === 'get_group_time_zones') await zoneRead;
      if (name === 'create_channel_here_reminder') { requested = true; await reminderSaved; }
      return rpc(name, args);
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-23T00:10:00Z'));
    try {
      screen = await render(h(ChannelScreen));
      await sendDraft('/remind here in 20m Review the agenda');
      await until(() => expect(requested).toBe(true));
      expect(remind).not.toHaveBeenCalled();
      if (order === 'zone first') {
        await act(async () => { answerZone(); });
        await act(async () => { answerReminder(); });
      } else {
        await act(async () => { answerReminder(); });
        await shows("This channel's staff will be reminded");
        await act(async () => { answerZone(); });
      }
      await shows("This channel's staff will be reminded Nov 22, 2026, 4:30 PM PST: Review the agenda");
      expect(text()).not.toContain('7:30 PM EST');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each<['en' | 'es', string]>([
    ['en', 'We could not confirm that the reminder was set. Check Reminders before sending again.'],
    ['es', 'No pudimos confirmar que se programó el recordatorio. Revisa Recordatorios antes de volver a enviarlo.'],
  ])('retries the same scheduled reminder after the reply is lost in %s', async (language, notice) => {
    app.language = language;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T15:00:00Z'));
    const saved = new Map<string, { id: string; remindAt: unknown }>();
    const remind = vi.fn((args: Record<string, unknown>) => {
      const key = JSON.stringify([args.p_space_id, args.p_remind_at, args.p_note]);
      const row = saved.get(key) ?? { id: `reminder-${saved.size + 1}`, remindAt: args.p_remind_at };
      saved.set(key, row);
      if (remind.mock.calls.length > 1) return { data: row, error: null };
      if (language === 'es') return { data: null, error: { code: '', message: 'Reminder response lost' } };
      throw new TypeError('Reminder response lost');
    });
    app.remind = remind;
    try {
      screen = await render(h(ChannelScreen));
      const draft = '/remind here in 20m Review the agenda';
      await sendDraft(draft);
      await shows(notice);
      expect((getExposed(screen.container, composer()!) as HTMLInputElement).value).toBe(draft);
      vi.setSystemTime(new Date('2026-11-30T15:01:00Z'));
      await press(getExposed(screen.container, language === 'es' ? 'Enviar mensaje' : 'Send message'));
      await shows(language === 'es' ? 'Se le recordará al equipo de este canal' : "This channel's staff will be reminded");
      expect(remind).toHaveBeenCalledTimes(2);
      const first = remind.mock.calls[0]?.[0];
      expect(remind).toHaveBeenLastCalledWith({
        p_space_id: 'space-1', p_note: 'Review the agenda', p_remind_at: first?.p_remind_at,
      });
      expect([...saved.values()]).toEqual([{ id: 'reminder-1', remindAt: first?.p_remind_at }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each<['en' | 'es', string]>([
    ['en', 'The time for the first reminder has passed. Check Reminders before setting another.'],
    ['es', 'Ya pasó la hora del primer recordatorio. Revisa Recordatorios antes de programar otro.'],
  ])('does not send an unchanged retry after the unconfirmed reminder time passes in %s', async (language, warning) => {
    app.language = language;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T15:00:00Z'));
    const remind = vi.fn((args: Record<string, unknown>) => ({ data: { id: 'new-reminder', remindAt: args.p_remind_at }, error: null }))
      .mockImplementationOnce(() => { throw new TypeError('Reminder response lost'); });
    app.remind = remind;
    try {
      screen = await render(h(ChannelScreen));
      const draft = '/remind here in 20m Review the agenda';
      await sendDraft(draft);
      const unconfirmed = 'We could not confirm that the reminder was set. Check Reminders before sending again.';
      await shows(language === 'es' ? nativeUiSpanish[unconfirmed] : unconfirmed);
      vi.setSystemTime(new Date('2026-11-30T15:21:00Z'));
      await press(getExposed(screen.container, language === 'es' ? 'Enviar mensaje' : 'Send message'));
      expect(remind).toHaveBeenCalledTimes(1);
      await shows(warning);
      expect((getExposed(screen.container, composer()!) as HTMLInputElement).value).toBe(draft);

      await sendDraft('/remind here in 30m Review the agenda');
      await shows(language === 'es' ? 'Se le recordará al equipo de este canal' : "This channel's staff will be reminded");
      expect(remind).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each<['en' | 'es', string]>([
    ['en', 'We could not confirm that the reminder was set. Check Reminders before sending again.'],
    ['es', 'No pudimos confirmar que se programó el recordatorio. Revisa Recordatorios antes de volver a enviarlo.'],
  ])('keeps the reminder draft when its receipt is blank in %s', async (language, warning) => {
    app.language = language;
    const remind = vi.fn(() => ({ data: { id: ' ' }, error: null }));
    app.remind = remind;
    screen = await render(h(ChannelScreen));
    const draft = '/remind here in 20m Review the agenda';
    await sendDraft(draft);
    expect(remind).toHaveBeenCalledTimes(1);
    expect((getExposed(screen.container, composer()!) as HTMLInputElement).value).toBe(draft);
    await shows(warning);
  });

  it('schedules an identical command as a new reminder after an intervening message was sent', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T15:00:00Z'));
    const remind = vi.fn((args: Record<string, unknown>) => ({ data: { id: 'new-reminder', remindAt: args.p_remind_at }, error: null }))
      .mockImplementationOnce(() => { throw new TypeError('Reminder response lost'); });
    app.remind = remind;
    try {
      screen = await render(h(ChannelScreen));
      const draft = '/remind here in 20m Review the agenda';
      await sendDraft(draft);
      await shows('We could not confirm that the reminder was set. Check Reminders before sending again.');

      await sendDraft('Agenda posted');
      await shows('Agenda posted');
      await until(() => expect((getExposed(screen!.container, composer()!) as HTMLInputElement).value).toBe(''));

      vi.setSystemTime(new Date('2026-11-30T15:21:00Z'));
      await sendDraft(draft);
      expect(remind).toHaveBeenCalledTimes(2);
      expect(remind).toHaveBeenLastCalledWith({
        p_space_id: 'space-1', p_note: 'Review the agenda', p_remind_at: expect.stringMatching(/^2026-11-30T15:41:/),
      });
      await shows("This channel's staff will be reminded");
    } finally {
      vi.useRealTimers();
    }
  });

  describe.each<[string, 'en' | 'es', number]>([
    ['PGRST202', 'en', 404],
    ['PGRST301', 'es', 401],
    ['PGRST302', 'en', 401],
    ['PGRST303', 'es', 401],
  ])('reminder refusal code %s', (code, language, refusalStatus) => {
    it.each<[string, number | undefined, boolean, boolean]>([
      ['PostgREST refusal', refusalStatus, true, true],
      ['502 gateway reply', 502, true, false],
      ['503 gateway reply', 503, true, false],
      ['missing status', undefined, true, false],
      ['transport status', 0, true, false],
      ['4xx with a code-only body', refusalStatus, false, false],
    ])('keeps the draft after a %s', async (_scenario, status, shaped, definite) => {
      app.language = language;
      const error = shaped ? { code, message: 'Request failed', details: null, hint: null } : { code };
      app.remind = vi.fn(() => status === undefined ? { data: null, error } : { data: null, error, status });
      screen = await render(h(ChannelScreen));
      const draft = '/remind here in 20m Review the agenda';
      await sendDraft(draft);
      expect(app.remind).toHaveBeenCalledTimes(1);
      const notice = definite
        ? 'The reminder could not be set. Try again.'
        : 'We could not confirm that the reminder was set. Check Reminders before sending again.';
      expect(text()).toContain(language === 'es' ? nativeUiSpanish[notice] : notice);
      expect((getExposed(screen!.container, composer()!) as HTMLInputElement).value).toBe(draft);
    });
  });

  it('names the pin button and its notices in Spanish', async () => {
    app.language = 'es';
    screen = await render(h(ChannelScreen));
    await until(() => getExposed(screen!.container, 'Acciones del canal'));
    await press(getExposed(screen.container, 'Acciones del canal'));
    getExposed(screen.container, 'Fijar hilo');
    await press(getExposed(screen.container, 'Fijar hilo'));
    await shows('Hilo fijado.');
    expect(app.setPinned).toHaveBeenCalledWith('thread-a', true);
  });

  it.each<[string, number, string, string, string | null, string, string]>([
    ['connection loss', 0, '', 'TypeError: Network request failed', null,
      'We couldn’t reach the server to confirm the pin change. Refresh the channel before trying again.',
      'No pudimos conectarnos al servidor para confirmar el cambio. Actualiza el canal antes de volver a intentarlo.'],
    // Ledger 1495 b: the app's own offline words, after a client's "TypeError: ".
    ['the app\u2019s offline words', 0, '', 'TypeError: offline', null, 'We couldn’t reach the server to confirm the pin change. Refresh the channel before trying again.',
      'No pudimos conectarnos al servidor para confirmar el cambio. Actualiza el canal antes de volver a intentarlo.'],
    // #13653: Expo's fetch, as the real client hands it back (the devices'
    // own words, Dec 9, 2026). A refused redirect or a certificate refusal at
    // status 0 is not the member's connection and keeps its present message.
    ['an Android lost connection', 0, '', `Error: ${ANDROID_NO_ANSWER}`, null, 'We couldn’t reach the server to confirm the pin change. Refresh the channel before trying again.',
      'No pudimos conectarnos al servidor para confirmar el cambio. Actualiza el canal antes de volver a intentarlo.'],
    ['an iPhone lost connection', 0, '', `Error: ${IPHONE_NO_ANSWER}`, null, 'We couldn’t reach the server to confirm the pin change. Refresh the channel before trying again.',
      'No pudimos conectarnos al servidor para confirmar el cambio. Actualiza el canal antes de volver a intentarlo.'],
    ['a refused redirect', 0, '', "Error: fetch failed: Redirect is not allowed when redirect mode is 'error'", null, 'We couldn’t confirm the pin change. Refresh the channel to check before trying again.',
      'No pudimos confirmar el cambio. Actualiza el canal para comprobar el estado del hilo antes de volver a intentarlo.'],
    ['a certificate refusal', 0, '', 'Error: fetch failed: UnexpectedException: The certificate for this server is invalid.', null, 'We couldn’t confirm the pin change. Refresh the channel to check before trying again.',
      'No pudimos confirmar el cambio. Actualiza el canal para comprobar el estado del hilo antes de volver a intentarlo.'],
    ['a gateway error with a refusal code', 503, '42501', 'staff role required', null,
      'We couldn’t confirm the pin change. Refresh the channel to check before trying again.',
      'No pudimos confirmar el cambio. Actualiza el canal para comprobar el estado del hilo antes de volver a intentarlo.'],
    ['an expired sign-in', 401, 'PGRST301', 'JWT expired', null,
      'Sign in again to change whether this thread is pinned.',
      'Vuelve a iniciar sesión para fijar o desfijar este hilo.'],
    ['an authentication or verification refusal', 403, '42501', 'authentication required', null,
      'Verify your sign-in before changing whether this thread is pinned.',
      'Verifica tu inicio de sesión antes de fijar o desfijar este hilo.'],
    ['a staff permission refusal', 403, '42501', 'staff role required', null,
      'Your account can’t pin or unpin this thread.',
      'Tu cuenta no puede fijar ni desfijar este hilo.'],
    ['an unavailable thread', 400, 'P0002', 'thread unavailable', null,
      'The pin didn’t change because this thread is unavailable.',
      'No se pudo cambiar el estado de fijación porque este hilo no está disponible.'],
    ['an organization switch refusal', 403, '42501', 'Thread pinning is turned off for this organization', 'feature-disabled',
      'Your organization has turned off thread pinning.',
      'Tu organización ha desactivado la opción de fijar hilos.'],
    ['the pin limit', 400, '22023', 'a channel pins at most 10 threads', null,
      'This channel has reached its limit. Unpin another thread before pinning this one.',
      'Este canal alcanzó su límite. Desfija otro hilo antes de fijar este.'],
    ['a rate limit', 429, 'PGRST000', 'Too many requests', null,
      'The pin didn’t change because there were too many requests. Try again in a moment.',
      'El cambio no se guardó porque hubo demasiadas solicitudes. Inténtalo de nuevo en un momento.'],
    ['another server refusal', 400, '22023', 'pin choice required', null,
      'The pin change was refused. Try again.',
      'Se rechazó el cambio. Inténtalo de nuevo.'],
  ])('explains %s and announces it', async (_name, status, code, message, details, english, spanish) => {
    app.language = os === 'android' ? 'es' : 'en';
    app.setPinned = vi.fn(async () => ({ data: null, error: { code, message, details, hint: null }, status }));
    screen = await render(h(ChannelScreen));
    const menu = app.language === 'en' ? 'Channel actions' : 'Acciones del canal';
    await until(() => getExposed(screen!.container, menu));
    await press(getExposed(screen.container, menu));
    await press(getExposed(screen.container, app.language === 'en' ? 'Pin thread' : 'Fijar hilo'));
    expect(app.setPinned).toHaveBeenCalledTimes(1);
    const expected = app.language === 'en' ? english : spanish;
    expect(text()).toContain(expected);
    expect(screen.container.querySelector('[role=alert]')?.textContent).toBe(expected);
    expect(text()).not.toMatch(/Thread pinned\.|Hilo fijado\./);
    const refresh = app.language === 'en' ? 'Refresh channel' : 'Actualizar canal';
    if (status === 0 || status === 503) expect(exposedNames(screen.container)).toContain(refresh);
    else expect(exposedNames(screen.container)).not.toContain(refresh);
    const spoken = os === 'ios' ? announceQueued : announceDirect;
    await until(() => expect(spoken.mock.calls.some((call) => call[0] === expected)).toBe(true));
  });

  // #13653: the shape a lost pin change really has. Expo's fetch throws its
  // "fetch failed: …" words, and the real Supabase client hands them back at
  // status 0 with an empty code and "Error: " before them.
  it.each([ANDROID_NO_ANSWER, IPHONE_NO_ANSWER])('reads a pin change the real Supabase client lost as a lost connection: %s', async (words) => {
    const { createClient } = await import('@supabase/supabase-js');
    const transport = vi.fn(async () => { throw new Error(words); });
    const real = createClient('https://pin-test.invalid', 'sb_publishable_test', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: transport },
    });
    app.language = os === 'android' ? 'es' : 'en';
    app.setPinned = vi.fn(async (threadID: string, pinned: boolean) => {
      const answer = await real.rpc('set_chapter_thread_pinned', { p_thread_id: threadID, p_pinned: pinned });
      expect(answer).toMatchObject({ status: 0, error: { code: '', message: `Error: ${words}` } });
      return { data: null, error: answer.error, status: answer.status };
    });
    screen = await render(h(ChannelScreen));
    const menu = app.language === 'en' ? 'Channel actions' : 'Acciones del canal';
    await until(() => getExposed(screen!.container, menu));
    await press(getExposed(screen.container, menu));
    await press(getExposed(screen.container, app.language === 'en' ? 'Pin thread' : 'Fijar hilo'));
    const expected = app.language === 'en'
      ? 'We couldn’t reach the server to confirm the pin change. Refresh the channel before trying again.'
      : 'No pudimos conectarnos al servidor para confirmar el cambio. Actualiza el canal antes de volver a intentarlo.';
    await shows(expected);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(exposedNames(screen.container)).toContain(app.language === 'en' ? 'Refresh channel' : 'Actualizar canal');
  });

  it('says when the pin change was never sent because the session check was unavailable', async () => {
    app.language = os === 'android' ? 'es' : 'en';
    app.sessionProofUnavailable = true;
    screen = await render(h(ChannelScreen));
    const menu = app.language === 'en' ? 'Channel actions' : 'Acciones del canal';
    await until(() => getExposed(screen!.container, menu));
    await press(getExposed(screen.container, menu));
    await press(getExposed(screen.container, app.language === 'en' ? 'Pin thread' : 'Fijar hilo'));
    expect(app.setPinned).not.toHaveBeenCalled();
    const expected = app.language === 'en'
      ? 'The pin change wasn’t sent because we couldn’t verify your sign-in. Try again.'
      : 'El cambio no se envió porque no pudimos verificar tu inicio de sesión. Inténtalo de nuevo.';
    expect(screen.container.querySelector('[role=alert]')?.textContent).toBe(expected);
  });

  it.each([true, false])('announces whether a thread is pinned after an unconfirmed write (pinned: %s)', async (wasPinned) => {
    const spanish = os === 'android';
    app.language = spanish ? 'es' : 'en';
    const thread = storedThread;
    if (!thread) throw new Error('The stand-in did not seed the open thread.');
    app.setPinned = vi.fn(async () => {
      if (wasPinned) thread.pinned_at = '2026-11-12T15:00:00.000Z';
      return { data: null, error: { code: '', message: 'TypeError: Network request failed' }, status: 0 };
    });
    screen = await render(h(ChannelScreen));
    const menu = spanish ? 'Acciones del canal' : 'Channel actions';
    const pin = spanish ? 'Fijar hilo' : 'Pin thread';
    await until(() => getExposed(screen!.container, menu));
    await press(getExposed(screen.container, menu));
    await press(getExposed(screen.container, pin));
    expect(exposedNames(screen.container)).toContain(pin);
    await press(getExposed(screen.container, spanish ? 'Actualizar canal' : 'Refresh channel'));
    const expected = spanish
      ? (wasPinned ? 'Se actualizó el canal. Este hilo está fijado.' : 'Se actualizó el canal. Este hilo no está fijado.')
      : (wasPinned ? 'Channel refreshed. This thread is pinned.' : 'Channel refreshed. This thread is not pinned.');
    expect(text()).toContain(expected);
    const spoken = os === 'ios' ? announceQueued : announceDirect;
    await until(() => expect(spoken.mock.calls.some(([message]) => message === expected)).toBe(true));
    expect(exposedNames(screen.container)).not.toContain(spanish ? 'Actualizar canal' : 'Refresh channel');
    expect(app.setPinned).toHaveBeenCalledTimes(1);
  });

  it.each<[ChannelLoadFault, unknown]>([
    ['transport', { status: 0, name: 'TypeError' }],
    ['authentication', { status: 401, code: 'PGRST301' }],
    ['request', { status: 400 }],
    ['schema', { status: 400, code: '42P01' }],
    ['unknown', new Error('private diagnostic')],
  ])('names a %s failure while checking a lost pin confirmation', async (fault, rejection) => {
    const spanish = os === 'android';
    app.language = spanish ? 'es' : 'en';
    app.setPinned = vi.fn(async () => ({ data: null, error: { code: '', message: 'TypeError: Network request failed' }, status: 0 }));
    const client = backend.client as ReturnType<typeof createChannelBackend>['client'];
    const readSession = vi.spyOn(client.auth, 'getSession');
    screen = await render(h(ChannelScreen));
    const menu = spanish ? 'Acciones del canal' : 'Channel actions';
    const label = spanish ? 'Actualizar canal' : 'Refresh channel';
    await until(() => getExposed(screen!.container, menu));
    await press(getExposed(screen.container, menu));
    await press(getExposed(screen.container, spanish ? 'Fijar hilo' : 'Pin thread'));
    readSession.mockRejectedValueOnce(rejection);
    await press(getExposed(screen.container, label));
    const expected = messageInboxCopy[app.language].channelError[fault];
    expect(text()).toContain(expected);
    expect(text()).not.toContain('private diagnostic');
    expect(app.setPinned).toHaveBeenCalledTimes(1);
    if (fault === 'authentication') {
      expect(exposedNames(screen.container)).not.toContain(menu);
    } else {
      const spoken = os === 'ios' ? announceQueued : announceDirect;
      const outcomeAnnouncements = () => spoken.mock.calls.filter(([message]) => message === expected);
      await until(() => expect(outcomeAnnouncements()).toHaveLength(1));
      expect(exposedNames(screen.container)).toContain(label);
      if (fault === 'transport') {
        readSession.mockRejectedValueOnce(rejection);
        await press(getExposed(screen.container, label));
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
        expect(outcomeAnnouncements()).toHaveLength(2);
        expect(app.setPinned).toHaveBeenCalledTimes(1);
      }
    }
  });

  it('keeps recovery available when a newer workspace read supersedes the pin check', async () => {
    const spanish = os === 'android';
    app.language = spanish ? 'es' : 'en';
    app.setPinned = vi.fn(async () => ({ data: null, error: { code: '', message: 'TypeError: Network request failed' }, status: 0 }));
    const client = backend.client as ReturnType<typeof createChannelBackend>['client'];
    const readSession = vi.spyOn(client.auth, 'getSession');
    screen = await render(h(ChannelScreen));
    const menu = spanish ? 'Acciones del canal' : 'Channel actions';
    const label = spanish ? 'Actualizar canal' : 'Refresh channel';
    await until(() => getExposed(screen!.container, menu));
    await press(getExposed(screen.container, menu));
    await press(getExposed(screen.container, spanish ? 'Fijar hilo' : 'Pin thread'));
    let finish!: (value: Awaited<ReturnType<typeof client.auth.getSession>>) => void;
    readSession.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    await press(getExposed(screen.container, label));
    await act(async () => {
      await liveChannelStore.refresh();
      finish({ data: { session: { user: { id: 'member-a' } } } });
    });
    expect(text()).toContain(spanish ? 'Se interrumpió la actualización del canal. Inténtalo de nuevo.' : 'The channel refresh was interrupted. Try again.');
    expect(exposedNames(screen.container)).toContain(label);
    expect(app.setPinned).toHaveBeenCalledTimes(1);
  });

  it('keeps the English text for an English worker', async () => {
    screen = await render(h(ChannelScreen));
    await sendDraft('/remind');
    await shows("Remind this channel's staff:");
    expect(text()).toContain('/remind here in 20m <what>');
    app.remind = () => ({ data: null, error: { code: '42501', details: 'staff-required' } });
    await sendDraft('/remind here in 20m Check the agenda');
    await shows("Only campaign staff can remind this channel's staff.");
    await press(getExposed(screen.container, 'Channel actions'));
    await press(getExposed(screen.container, 'Pin thread'));
    await shows('Thread pinned.');
  });
});

describe.each<['ios' | 'android', 'en' | 'es', string, string, string]>([
  ['ios', 'en', 'Channel could not load', 'Try again', 'Check your connection'],
  ['android', 'es', 'No se pudo cargar el canal', 'Reintentar', 'Revisa tu conexión'],
])('channel load recovery on %s (%s)', (os, language, title, retry, advice) => {
  it('announces the failure and reloads the channel from its retry button', async () => {
    setPlatform(os);
    app.language = language;
    route.id = 'thread-a';
    const seeded = createChannelBackend({ chapter_spaces: spaces, chapter_threads: threads }).client;
    backend.client = { ...seeded, auth: { getSession: async () => { throw new TypeError('Failed to fetch'); } } };
    screen = await render(h(ChannelScreen));
    await shows(title);
    expect(text()).toContain(advice);
    // The failure is spoken on each platform through StateMessage (#10918).
    const spoken = os === 'ios' ? announceQueued : announceDirect;
    await until(() => expect(spoken.mock.calls.some(([message]) => message.includes(title) && message.includes(advice))).toBe(true));
    backend.client = seeded;
    await press(getExposed(screen.container, retry));
    await until(() => expect(composer()).toBeDefined());
    expect(text()).not.toContain(title);
  });
  it('ends the loading state when a channel read never settles', async () => {
    setPlatform(os);
    app.language = language;
    route.id = 'thread-a';
    const seeded = createChannelBackend({ chapter_spaces: spaces, chapter_threads: threads }).client;
    const pending = new Promise<never>(() => {});
    backend.client = { ...seeded, auth: { getSession: () => pending } };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      screen = await render(h(ChannelScreen));
      expect(exposedNames(screen.container)).not.toContain(retry);
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
      expect(text()).toContain(title);
      getExposed(screen.container, retry);
    } finally {
      // Let the shared announcement queue flush before its fake timer is
      // dropped, or it waits forever for this file's later announcements.
      await act(async () => { vi.runOnlyPendingTimers(); });
      vi.useRealTimers();
    }
  });

});

describe.each<['ios' | 'android', 'en' | 'es', string, string]>([
  ['ios', 'en', 'Try again', 'This channel poll is unavailable right now.'],
  ['android', 'es', 'Reintentar', 'La encuesta de este canal no está disponible ahora.'],
])('channel poll recovery on %s (%s)', (os, language, retry, notice) => {
  it.each(['post-poll', null])('retries the poll without leaving the channel (attached post %s)', async (postID) => {
    setPlatform(os);
    app.language = language;
    route.id = 'thread-a';
    const seeded = createChannelBackend({
      chapter_spaces: spaces, chapter_threads: threads,
      chapter_thread_posts: [{ id: 'post-poll', thread_id: 'thread-a', body: 'About our poll', author_id: 'member-a', created_at: '2026-11-11T12:01:00.000Z' }],
      chapter_channel_polls: [{ id: 'poll-1', space_id: 'space-1', post_id: postID, question: 'Which day?', closes_at: null, created_at: '2026-11-11T12:00:00.000Z' }],
    }).client;
    const readTally = vi.fn().mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' }, status: 0 })
      .mockResolvedValue({ data: { poll_id: 'poll-1', question: 'Which day?', closes_at: null, mine: null, options: [] }, error: null });
    backend.client = { ...seeded, rpc: (name: string) => name === 'get_channel_poll_tally' ? readTally() : seeded.rpc() };
    screen = await render(h(ChannelScreen));
    await shows(notice);
    expect(text()).toContain('About our poll');
    expect(composer()).toBeDefined();
    await press(getExposed(screen.container, retry));
    await until(() => expect(text()).not.toContain(notice));
    expect(readTally).toHaveBeenCalledTimes(2);
    expect(liveChannelStore.poll()?.question).toBe('Which day?');
  });
});

// BUG-UNIONGROUND-NATIVE-CONVERSATION-REFRESH-FAILURE-HIDES-LOADED-MESSAGES-20261115
// (#8769), the same pattern on the channel screen: a linked message is
// checked every 30 seconds, and one failed check replaced the open channel
// with "removed or your access changed". A failed check now keeps a message
// already confirmed; the server's answer that it is gone still hides it.
describe.each<'ios' | 'android'>(['ios', 'android'])('a linked channel message through a failed check on %s', (os) => {
  beforeEach(() => {
    route.id = 'thread-a'; route.post = 'post-1';
    backend.client = createChannelBackend({ chapter_spaces: spaces, chapter_threads: threads }).client;
    // Only the interval timers are fake: the 30-second check runs on demand.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    setPlatform(os);
  });
  afterEach(() => {
    route.post = undefined;
    if (vi.isFakeTimers()) vi.runOnlyPendingTimers();
    vi.useRealTimers(); vi.restoreAllMocks();
  });
  const check = async () => { await act(async () => { vi.advanceTimersByTime(30000); }); };

  it('keeps a confirmed message on a failed or timed-out check and hides it when the server says it is gone', async () => {
    const hydrate = vi.spyOn(liveChannelStore, 'hydrateSource').mockResolvedValue(true);
    screen = await render(h(ChannelScreen));
    await until(() => expect(composer()).toBeDefined());
    hydrate.mockRejectedValueOnce(new Error('fetch failed')).mockRejectedValueOnce(Object.assign(new Error('Read timed out'), { name: 'TimeoutError' }));
    await check(); await until(() => expect(composer()).toBeDefined());
    expect(text()).not.toContain('Selected message unavailable');
    await check(); await until(() => expect(composer()).toBeDefined());
    expect(text()).not.toContain('Selected message unavailable');
    hydrate.mockResolvedValueOnce(false);
    await check(); await shows('Selected message unavailable');
    expect(text()).toContain('The message may have been removed, or you may not have access to it.');
    expect(composer()).toBeUndefined();
  });

  // #8798: a permission error or a refused session hides it.
  it('hides a confirmed message when a check is refused with a permission error', async () => {
    const hydrate = vi.spyOn(liveChannelStore, 'hydrateSource').mockResolvedValue(true);
    screen = await render(h(ChannelScreen));
    await until(() => expect(composer()).toBeDefined());
    hydrate.mockRejectedValueOnce({ code: '42501', message: 'authentication required' });
    await check(); await shows('Selected message unavailable');
    expect(text()).toContain('The message may have been removed, or you may not have access to it.');
    expect(composer()).toBeUndefined();
  });

  it.each<[string, unknown, number]>([
    ['no response', { code: '', message: 'TypeError: Failed to fetch' }, 0],
    ['a rate limit', { code: '', message: 'Too many requests' }, 429],
    ['a server fault', { code: '', message: 'Bad gateway' }, 502],
  ])('reports a failed first lookup after %s and opens the post on manual retry', async (_failure, error, status) => {
    const seeded = createChannelBackend({ chapter_spaces: spaces, chapter_threads: threads, chapter_thread_posts: [{
      id: 'post-1', thread_id: 'thread-a', body: 'Exact linked campaign post', author_id: 'member-a', created_at: '2026-11-11T12:01:00.000Z',
    }] }).client;
    let recovered = false;
    const reply = async () => recovered ? { data: { available: true }, error: null, status: 200 } : { data: null, error, status };
    backend.client = { ...seeded, rpc: (name: string) => name === 'get_connected_workflow_context' ? reply() : seeded.rpc() };
    app.language = os === 'ios' ? 'en' : 'es';
    screen = await render(h(ChannelScreen));
    const title = os === 'ios' ? 'Selected message could not load' : 'No se pudo cargar el mensaje seleccionado';
    const body = os === 'ios' ? 'Try again to check this message, or open the channel without it.' : 'Reintenta para comprobar este mensaje o abre el canal sin él.';
    await shows(title);
    // Shown in a StateMessage, which speaks it on both platforms (the load
    // recovery case above asserts that announcement).
    expect(text()).toContain(body);
    expect(text()).not.toContain(os === 'ios' ? 'Selected message unavailable' : 'Mensaje seleccionado no disponible');
    expect(text()).not.toContain('Exact linked campaign post');
    expect(composer()).toBeUndefined();

    recovered = true;
    await press(getExposed(screen.container, os === 'ios' ? 'Try again' : 'Reintentar'));
    await shows('Exact linked campaign post');
    expect(composer()).toBeDefined();
  });

  it('shows Deleted account on the posts of a person who deleted their account (#15592)', async () => {
    app.language = os === 'ios' ? 'en' : 'es';
    route.post = undefined;
    backend.client = createChannelBackend({ chapter_spaces: spaces, chapter_threads: threads, chapter_thread_posts: [{
      id: 'post-1', thread_id: 'thread-a', body: 'Words that stay', author_id: null, author_name: 'Deleted account', author_initials: '', created_at: '2026-11-11T12:01:00.000Z',
    }] }).client;
    screen = await render(h(ChannelScreen));
    await shows('Words that stay');
    expect(text()).toContain(os === 'ios' ? 'Deleted account' : 'Cuenta eliminada');
    if (os === 'android') expect(text()).not.toContain('Deleted account');
  });

  it('times out a linked lookup and ignores its late result after opening the channel', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const seeded = createChannelBackend({ chapter_spaces: spaces, chapter_threads: threads }).client;
    let finishSource!: (result: { data: { available: boolean }; error: null }) => void;
    const pending = new Promise<{ data: { available: boolean }; error: null }>((resolve) => { finishSource = resolve; });
    const rpc = vi.fn(async (name: string) => name === 'get_connected_workflow_context' ? pending : seeded.rpc());
    backend.client = { ...seeded, rpc };
    screen = await render(h(ChannelScreen));
    expect(rpc.mock.calls.some(([name]) => name === 'get_connected_workflow_context')).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
    await press(getExposed(screen.container, 'Open the channel'));
    route.post = undefined;
    await screen.rerender(h(ChannelScreen));
    expect(composer()).toBeDefined();
    await act(async () => finishSource({ data: { available: false }, error: null }));
    expect(liveChannelStore.channel('thread-a')).not.toBeNull();
    expect(composer()).toBeDefined();
  });

  it('opens the ordinary channel without another check for the abandoned link', async () => {
    const seeded = createChannelBackend({ chapter_spaces: spaces, chapter_threads: threads, chapter_thread_posts: [{
      id: 'post-other', thread_id: 'thread-a', body: 'A different campaign post', author_id: 'member-a', created_at: '2026-11-11T12:01:00.000Z',
    }] }).client;
    const rpc = vi.fn(async (name: string) => name === 'get_connected_workflow_context'
      ? { data: null, error: { message: 'Failed to fetch' }, status: 0 } : seeded.rpc());
    backend.client = { ...seeded, rpc };
    app.language = os === 'ios' ? 'en' : 'es';
    route.replace.mockClear();
    screen = await render(h(ChannelScreen));
    const action = os === 'ios' ? 'Open the channel' : 'Abrir el canal';
    await until(() => getExposed(screen!.container, action));
    await press(getExposed(screen.container, action));
    expect(route.replace).toHaveBeenCalledWith({ pathname: '/channel/[id]', params: { id: 'thread-a' } });
    route.post = undefined;
    await screen.rerender(h(ChannelScreen));
    await shows('A different campaign post');
    const sourceReads = () => rpc.mock.calls.filter(([name]) => name === 'get_connected_workflow_context').length;
    const before = sourceReads();
    await check();
    expect(sourceReads()).toBe(before);
  });
});


describe.each<'ios' | 'android'>(['ios', 'android'])('K7 channel presentation on %s', (os) => {
  beforeEach(() => { route.id = 'thread-a'; setPlatform(os); backend.client = createChannelBackend({ chapter_spaces: spaces, chapter_threads: threads }).client; });
  it.each<'en' | 'es'>(['en', 'es'])('keeps channel Send and Add keyword reachable in %s', async (language) => {
    app.language = language;
    const words = (key: keyof typeof nativeUiSpanish) => language === 'es' ? nativeUiSpanish[key] : key;
    const view = await render(h(ChannelScreen));
    screen = view;
    await until(() => expect(composer()).toBeDefined());
    const message = view.container.querySelector('input');
    expect(message).not.toBeNull();
    await focusField(message!);
    expect(lastRevealedBlock().contains(getExposed(view.container, words('Send message')))).toBe(true);
    await liftLeavesCovered();
    expect(getExposed(keyboardActionDock(view.container)!, words('Send message'))).toBeTruthy();
    await press(getExposed(view.container, words('Channel actions')));
    await press(getExposed(view.container, words('Channel notifications')));
    await focusField(getExposed(view.container, words('New keyword')));
    expect(lastRevealedBlock().contains(getExposed(view.container, words('Add keyword')))).toBe(true);
    await liftLeavesCovered();
    expect(getExposed(keyboardActionDock(view.container)!, words('Add keyword'))).toBeTruthy();
  });
  it.each<'en' | 'es'>(['en', 'es'])('offers Reply in %s instead of treating a thread title as a channel', async (language) => {
    app.language = language;
    screen = await render(h(ChannelScreen));
    await until(() => expect(composer()).toBeDefined());
    expect(screen.container.querySelector('input')?.placeholder).toBe(language === 'es' ? 'Responder' : 'Reply');
  });
  it.each<'en' | 'es'>(['en', 'es'])('opens and closes notification settings through the %s menu', async (language) => {
    app.language = language;
    screen = await render(h(ChannelScreen));
    await until(() => expect(composer()).toBeDefined());
    const words = (key: keyof typeof nativeUiSpanish) => language === 'es' ? nativeUiSpanish[key] : key;
    await press(getExposed(screen.container, words('Channel actions')));
    await press(getExposed(screen.container, words('Channel notifications')));
    expect(text()).toContain(words('Notify me about'));
    await press(getExposed(screen.container, words('Channel actions')));
    await press(getExposed(screen.container, words('Hide channel notifications')));
    expect(text()).not.toContain(words('Notify me about'));
  });
  it.each<'en' | 'es'>(['en', 'es'])('keeps pin reachable through the labelled %s header menu', async (language) => {
    app.language = language;
    screen = await render(h(ChannelScreen));
    await until(() => expect(composer()).toBeDefined());
    const pin = language === 'es' ? 'Fijar hilo' : 'Pin thread';
    const actions = language === 'es' ? 'Acciones del canal' : 'Channel actions';
    expect(exposedNames(screen.container)).not.toContain(pin);
    const menu = getExposed(screen.container, actions);
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    await press(menu);
    expect(getExposed(screen.container, actions).getAttribute('aria-expanded')).toBe('true');
    getExposed(screen.container, pin);
    await press(getExposed(screen.container, actions));
    expect(exposedNames(screen.container)).not.toContain(pin);
  });
  // Record #13103 (ios-member-352): with the name in the capsule beside Back,
  // the actions button sat alone on a row above the topic, a dead band at the
  // top of every channel. The topic now shares the button's row.
  it.each<'en' | 'es'>(['en', 'es'])('puts the topic beside the %s actions button once the name sits beside Back', async (language) => {
    app.language = language;
    route.nameInCapsule = true;
    screen = await render(h(ChannelScreen));
    await until(() => expect(composer()).toBeDefined());
    const row = getExposed(screen.container, language === 'es' ? 'Acciones del canal' : 'Channel actions').parentElement!;
    // The fixture's topic ('Welcome'), not an empty slot, is the button's neighbour.
    expect(row.textContent).toContain(language === 'es' ? 'Bienvenida' : 'Welcome');
    expect(row.querySelector('[role=heading]')).toBeNull();
  });
  it('keeps the name on the button\'s row while the capsule has not taken it', async () => {
    screen = await render(h(ChannelScreen));
    await until(() => expect(composer()).toBeDefined());
    const row = getExposed(screen.container, 'Channel actions').parentElement!;
    expect(row.querySelector('[role=heading]')?.textContent).toBe('Welcome to Quillmere');
  });
});

// UX-UNIONGROUND-PHONE-CHANNEL-ROLE-LABEL-STAYS-ENGLISH-20261224 (#16172): the
// role beside a name was printed as stored, in English for a Spanish reader.
describe.each<'ios' | 'android'>(['ios', 'android'])('the role beside a name in a channel on %s', (os) => {
  it.each<['en' | 'es', string, string]>([
    ['en', 'COMMITTEE', 'CAMPAIGN CHAIR'],
    ['es', 'COMITÉ', 'PRESIDENTE/A'],
  ])('is in the language of the app (%s)', async (language, steward, president) => {
    setPlatform(os);
    app.language = language;
    route.id = 'thread-a';
    const post = (id: string, name: string, role: string | null, minute: number) => ({
      id, thread_id: 'thread-a', body: `Note from ${name}`, body_es: null, author_id: `author-${id}`, author_name: name, author_initials: name.slice(0, 2),
      author_role: role, created_at: `2026-11-11T12:0${minute}:00.000Z`,
    });
    backend.client = createChannelBackend({ chapter_spaces: spaces, chapter_threads: threads, chapter_thread_posts: [
      post('one', 'Alma', 'steward', 1), post('two', 'Bruno', 'president', 2), post('three', 'Carla', null, 3),
    ] }).client;
    screen = await render(h(ChannelScreen));
    await shows('Note from Carla');
    const beside = (name: string) => Array.from(screen!.container.querySelectorAll('*'))
      .find((node) => node.children.length === 0 && node.textContent === name)!.parentElement!.textContent;
    expect(beside('Alma')).toContain(`Alma${steward}`);
    expect(beside('Bruno')).toContain(`Bruno${president}`);
    expect(beside('Carla')).not.toMatch(/COMMITTEE|CAMPAIGN CHAIR|DELEGAD/);
  });
});

// #16739: a channel for staff is open to a Steward, Grievance coordinator, Advisor, Admin or President.
describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('a staff channel after the staff role ended (%s, %s)', (os, language) => {
  const staffSpace = { id: 'space-staff', chapter_id: 'chapter-1', name: 'Committee members only', name_es: 'Solo Delegados', description: 'Staff', visibility: 'staff', archived_at: null };
  const thread = (id: string, space: string) => ({ id, space_id: space, chapter_id: 'chapter-1', title: null, status: 'open', kind: 'discussion', case_id: null, created_by: 'member-b', created_at: '2026-12-30T12:00:00.000Z' });
  const post = (id: string, on: string, body: string) => ({ id, thread_id: on, author_id: 'member-b', parent_post_id: null, body, body_es: null, author_name: 'Ana Ruiz', author_initials: 'AR', author_role: 'steward', created_at: '2026-12-30T12:01:00.000Z', removed_at: null, deleted_at: null });
  const words = 'Hoa Dinh asked for a witness';
  const page = () => screen!.container.textContent ?? '';
  const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
  // The tab bar holds the channels too, under every page opened from it, and lists them as Messages does.
  const Tabs = () => { const store = useChannelStore(); useSyncExternalStore(store.subscribe, store.getVersion); return h('nav', null, store.channels().map((channel) => `${channel.name} ${channel.messages.map((message) => message.body).join(' ')}`).join(' | ')); };
  const opened = () => h(Fragment, null, h(Tabs), h(ChannelScreen));
  let server: ReturnType<typeof createChannelBackend>;
  const begin = async (roles: string[], held: string[] = []) => {
    setPlatform(os);
    app.language = language;
    app.roles = roles;
    app.held = held;
    server = createChannelBackend({ chapter_spaces: [spaces[0]!, staffSpace], chapter_threads: [thread('thread-open', 'space-1'), thread('thread-staff', 'space-staff')], chapter_thread_posts: [post('p1', 'thread-open', 'Meeting on Friday'), post('p2', 'thread-staff', words)] });
    backend.client = server.client;
    route.id = 'thread-staff';
    screen = await render(opened());
    await until(() => expect(page()).toContain(words));
  };
  // From now on the server gives this person the chapter's own channels only.
  const closes = () => { server.rows.chapter_spaces = server.rows.chapter_spaces!.filter((row) => row.visibility === 'chapter'); server.rows.chapter_threads = server.rows.chapter_threads!.filter((row) => row.id === 'thread-open'); server.rows.chapter_thread_posts = server.rows.chapter_thread_posts!.filter((row) => row.id === 'p1'); };
  const become = async (roles: string[], held: string[] = []) => { app.roles = roles; app.held = held; await screen!.rerender(opened()); await settle(); };
  const ids = () => liveChannelStore.channels().map((channel) => channel.id).sort();
  const gone = () => { expect(ids()).not.toContain('thread-staff'); for (const word of [words, 'Committee members only', 'Solo Delegados']) expect(page()).not.toContain(word); };

  it.each([['the only role', ['steward'], [], [], []], ['all but Regional rep', ['regional_rep'], ['regional_rep', 'steward'], ['regional_rep'], []]])('leaves the page and the list, and the campaign’s own channels stay: %s', async (_which, roles, held, after, heldAfter) => {
    await begin(roles, held);
    closes();
    await become(after, heldAfter);
    gone();
    expect(ids()).toEqual(['thread-open']);
  });

  it('is gone while the new reading has no answer, and after it failed; the campaign’s own channels stay', async () => {
    await begin(['steward']);
    let lose!: (error: unknown) => void;
    const from = server.client.from;
    server.client.from = ((table: string) => {
      const builder = from(table);
      builder.then = ((resolve?: unknown, reject?: (reason: unknown) => unknown) => new Promise((_, fail) => { lose = fail; }).then(resolve as never, reject)) as never;
      return builder;
    }) as typeof from;
    await become([]);
    gone();
    expect(ids()).toEqual(['thread-open']);
    await act(async () => { lose(new TypeError('Network request failed')); });
    await settle();
    gone();
    expect(ids()).toEqual(['thread-open']);
  });

  it('is not brought back by a reading that was sent while the role was held', async () => {
    await begin(['steward']);
    const answers: (() => void)[] = [];
    const from = server.client.from;
    server.client.from = ((table: string) => {
      const builder = from(table), read = builder.then;
      // What the server answered then, delivered late.
      builder.then = ((resolve: never, reject: never) => {
        const answered = new Promise((done) => { void read(done as never); });
        return new Promise<void>((go) => { answers.push(go); }).then(() => answered).then(resolve, reject);
      }) as never;
      return builder;
    }) as typeof from;
    await act(async () => { void liveChannelStore.refresh(); });
    await settle();
    server.client.from = from;
    expect(answers.length).toBeGreaterThan(0);
    closes();
    await become([]);
    gone();
    for (let turn = 0; turn < 12; turn += 1) { await act(async () => { for (const go of answers.splice(0)) go(); }); await settle(); }
    gone();
  });

  it('stays while another staff role opens it, and while the roles are not known', async () => {
    await begin(['steward'], ['coordinator', 'steward']);
    await become(['steward']);
    expect(page()).toContain(words);
    app.staffRead = false;
    await become([]);
    expect(ids()).toContain('thread-staff');
  });

  it('says loading, not closed, until the new reading has ended; a channel open to the person by name comes back', async () => {
    await begin(['steward']);
    const said: string[] = [];
    const stop = liveChannelStore.subscribe(() => { queueMicrotask(() => { said.push(page()); }); });
    await become([]);
    stop();
    for (const drawn of said) expect(drawn).not.toMatch(/Channel not available|Canal no disponible/);
    expect(page()).toContain(words);
    closes();
    await become(['steward']);
    await become([]);
    gone();
    expect(page()).toMatch(/Channel not available|Canal no disponible/);
  });

  it('is there again once the role is given back, after one reading', async () => {
    await begin(['steward']);
    const before = { ...server.rows };
    closes();
    await become([]);
    gone();
    Object.assign(server.rows, before);
    const from = server.client.from;
    let readings = 0;
    server.client.from = ((table: string) => { if (table === 'chapter_spaces') readings += 1; return from(table); }) as typeof from;
    await become(['steward']);
    expect(ids()).toContain('thread-staff');
    expect(page()).toContain(words);
    expect(readings).toBe(1);
  });

  // Every reading of the channels starts with the chapter's spaces. Each waits here until the test lets it answer.
  const held = () => {
    const from = server.client.from;
    const waiting: (() => void)[] = [];
    server.client.from = ((table: string) => {
      const builder = from(table), read = builder.then;
      if (table === 'chapter_spaces') builder.then = ((resolve: never, reject: never) => new Promise<void>((go) => { waiting.push(go); }).then(() => read(resolve, reject))) as never;
      return builder;
    }) as typeof from;
    return { waiting, answer: async (at: number) => { await act(async () => { waiting[at]!(); }); await settle(); } };
  };
  const notAvailable = /Channel not available|Canal no disponible/;

  it('goes on saying loading when a newer reading overtakes the one after the role ended', async () => {
    await begin(['steward']);
    const readings = held();
    await become([]);
    expect(readings.waiting).toHaveLength(1);
    await act(async () => { void liveChannelStore.refresh(); });
    await settle();
    await readings.answer(0);
    expect(page()).not.toMatch(notAvailable);
    await readings.answer(1);
    // It was open to this person by name.
    expect(page()).toContain(words);
  });

  it('reads again when a confirmed reaction elsewhere cancels that reading', async () => {
    await begin(['steward']);
    const readings = held();
    await become([]);
    server.client.rpc = async () => ({ data: { reacted: true }, error: null }) as never;
    await act(async () => { await liveChannelStore.toggleReaction(stubSessionWriter(() => server.client), 'thread-open', 'p1', 'like'); });
    await readings.answer(0);
    expect(page()).not.toMatch(notAvailable);
    await until(() => expect(readings.waiting).toHaveLength(2));
    await readings.answer(1);
    expect(page()).toContain(words);
  });

  it('says loading while the role given back is read, also after the session was checked in between', async () => {
    await begin(['steward']);
    const before = { ...server.rows };
    closes();
    await become([]);
    await act(async () => { liveChannelStore.resetForSession(); });
    await settle();
    gone();
    Object.assign(server.rows, before);
    const readings = held();
    await become(['steward']);
    expect(readings.waiting).toHaveLength(1);
    await readings.answer(0);
    expect(ids()).toContain('thread-staff');
    expect(page()).toContain(words);
  });

  it('says loading, not closed, while the role given back is read', async () => {
    await begin(['steward']);
    const before = { ...server.rows };
    closes();
    await become([]);
    expect(page()).toMatch(notAvailable);
    Object.assign(server.rows, before);
    const readings = held();
    await become(['steward']);
    expect(page()).not.toMatch(notAvailable);
    await readings.answer(0);
    expect(page()).toContain(words);
  });

  it('asks nothing of its own when the campaign changes, before and after the roles there are read', async () => {
    await begin(['steward']);
    const readings = held();
    app.place = 'chapter-2';
    app.staffRead = false;
    await become([]);
    app.staffRead = true;
    await become(['steward']);
    app.place = 'chapter-3';
    await become([]);
    expect(readings.waiting).toHaveLength(0);
  });

  it('stays, and is not read again, when a role ends that never opened it', async () => {
    await begin(['regional_rep']);
    const readings = held();
    await become([]);
    expect(ids()).toContain('thread-staff');
    expect(readings.waiting).toHaveLength(0);
  });
});
