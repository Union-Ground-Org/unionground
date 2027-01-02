import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, Children, createElement as h, isValidElement, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, StyleSheet, type, type Rendered } from '../testing/reactNativeStandIn';
import { readResumeDraft, resumeDraftIsCurrent, resumeDraftKey, syncResumeDraftContext, writeResumeDraft } from '../lib/resumeDraftHolder';

const port = vi.hoisted(() => ({ app: {} as Record<string, unknown>, params: { id: 'thread-a' } as { id: string; post?: string }, client: null as unknown, onCheck: undefined as undefined | (() => void), reply: null as null | (() => void), controls: null as null | { status: string; mentions: boolean }, replyCounts: null as null | Record<string, number>, views: [] as { style?: unknown; children?: unknown }[] }));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return { ...native, View: (props: Parameters<typeof native.View>[0]) => { port.views.push(props); return native.View(props); } };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return {
    ...ui,
    Avatar: () => null,
    StateMessage: ({ title, body, action, loading }: { title: string; body: string; action?: ReactNode; loading?: boolean }) =>
      h('div', null, h(ui.StateMessage, { title, body, loading }), action),
  };
});
vi.mock('expo-router', () => ({ useLocalSearchParams: () => port.params, Redirect: () => null, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user: { id: string } } | null) => {
  const writer = stubSessionWriter(() => port.client, session?.user.id ?? 'signed-out');
  return { ...writer, check: async () => { port.onCheck?.(); return writer.check(); } };
}, getSupabaseClient: () => port.client }));
vi.mock('../state/AppProvider', () => ({ useApp: () => { syncResumeDraftContext(port.app as Parameters<typeof syncResumeDraftContext>[0]); return port.app; } }));
vi.mock('./channelControls', async () => {
  const shared = await import('../lib/channelControlsShared');
  const controls = { ...shared.UNAVAILABLE_CHANNEL_CONTROLS, available: true,
    switches: { ...shared.UNAVAILABLE_CHANNEL_CONTROLS.switches, mentions: true } };
  const shown = () => (port.controls ? { controls: { ...controls, switches: { ...controls.switches, mentions: port.controls.mentions } }, status: port.controls.status } : { controls, status: 'ready' });
  return { useChannelControls: () => ({ ...shown(), live: true, applySetting: vi.fn() }), channelControlsApi: {} };
});
vi.mock('../components/ChannelControls', () => ({
  CHANNEL_BODY_LINE_HEIGHT: 22, channelHasAnyControl: () => false, ChannelSettingsPanel: () => null,
  ChannelHighlightedBody: ({ body }: { body: string }) => h('p', null, body),
  MentionPickerPanel: ({ onPick }: { onPick: (person: { id: string; name: string; initials: string }) => void }) => h('button', { onClick: () => onPick({ id: 'ana', name: 'Ana Vale', initials: 'AV' }) }, 'Mention Ana'),
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), impact: vi.fn(), warning: vi.fn() } }));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children, screenName }: { children?: ReactNode; screenName: string }) => h('div', null, h('header', null, screenName), children), useScreenNameAlreadySpoken: () => ({ hiddenProps: {} }) }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowMessageActions: ({ children, aboveFooter, footer, onCompose }: { children?: ReactNode; aboveFooter?: ReactNode; footer?: ReactNode; onCompose: () => void }) => { port.reply = onCompose; return h('div', null, children, aboveFooter, port.replyCounts ? footer : null); } }));
vi.mock('../components/MessageReactions', () => ({ AddReactionChip: () => null, MessageReactionButton: () => null, MessageReactionPicker: () => null }));
vi.mock('../components/NativeMessageActions', () => ({ NativeMessageActions: ({ children }: { children?: ReactNode }) => children }));
type RepliesModule = typeof import('../components/MessageReplies');
vi.mock('../components/MessageReplies', async (original) => {
  const real = await original<RepliesModule>();
  // The real thread only for the tests that open one (#16797).
  return {
    MessageReplies: (props: Parameters<RepliesModule['MessageReplies']>[0]) => (port.replyCounts ? h(real.MessageReplies, props) : null),
    ReplyCountControl: (props: Parameters<RepliesModule['ReplyCountControl']>[0]) => (port.replyCounts ? h(real.ReplyCountControl, props) : null),
    ParentMessageControl: () => null, useMessageReplyCounts: () => port.replyCounts ?? {},
  };
});
vi.mock('../features/SavedPulseCharts', () => ({ LiveChartMessage: () => null }));

import { createChannelBackend } from '../testing/channelBackendStandIn';
import { stubPlainRequire } from '../testing/plainRequire';
import { channelModerationText } from '../lib/channelModerationCopy';
import { liveChannelStore } from './liveChannels';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';
import ChannelScreen from '../../app/channel/[id]';

// A post's id is minted with a plain require of expo-crypto, which vi.mock does
// not reach.
afterAll(stubPlainRequire({ 'expo-crypto': { randomUUID: () => globalThis.crypto.randomUUID() } }));

let screen: Rendered | null = null;
let backend: ReturnType<typeof createChannelBackend>;
const field = () => getExposed(screen!.container, 'Message Campaign chat') as HTMLInputElement;
const until = (check: () => void) => vi.waitFor(async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); check(); }, { interval: 1, timeout: 3000 });
beforeEach(() => {
  syncResumeDraftContext({ mode: 'anonymous', session: null, organizationID: null });
  backend = createChannelBackend({
    chapter_spaces: [{ id: 'space-a', chapter_id: 'chapter-a', name: 'Campaign chat', description: 'Protected campaign', visibility: 'chapter', archived_at: null }],
    chapter_threads: [{ id: 'thread-a', space_id: 'space-a', title: 'Campaign chat', status: 'open' }],
    chapter_thread_posts: [{ id: '9b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10', thread_id: 'thread-a', author_id: 'other', body: 'Protected channel history', author_name: 'Ana Vale', author_initials: 'AV', created_at: '2026-11-19T12:00:00Z' }],
  });
  port.client = { ...backend.client, rpc: async (name: string, ...args: unknown[]) => {
    if (name === 'get_connected_workflow_context') return { data: { available: true }, error: null };
    if (name === 'get_chapter_space_posting_rules') return { data: { 'space-a': { mode: 'members', refusal: null, maySet: false } }, error: null };
    return backend.client.rpc(name, ...args);
  } };
  port.params = { id: 'thread-a' };
  port.app = { mode: 'authenticated', session: { user: { id: 'member-a' } }, organizationID: 'org-a', authorizedRoles: [], memberLanguage: 'en', dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' } } };
  liveChannelStore.resetForSession();
});
afterEach(async () => { await screen?.unmount(); screen = null; liveChannelStore.resetForSession(); vi.restoreAllMocks(); setPlatform('ios'); });

const pollLabels: readonly (readonly ['en' | 'es', string, string, string, string])[] = [
  ['en', 'View poll results', 'Retry poll results', 'These poll results could not load.', 'This poll is closed. Final results.'],
  ['es', 'Ver resultados de la encuesta', 'Volver a cargar los resultados de la encuesta',
    'No se pudieron cargar los resultados de esta encuesta.', 'Esta encuesta está cerrada. Resultados finales.'],
];
it.each(pollLabels)('opens and retries a historical poll from its signed-in parent post in %s', async (language, view, retry, failure, finals) => {
  const row = backend.rows.chapter_thread_posts![0]!;
  const closedAt = '2025-12-30T17:00:00Z';
  const question = 'Campaign briefing';
  row.chapter_channel_polls = [{ id: 'old-poll', space_id: 'space-a', question, closes_at: closedAt }];
  port.app.memberLanguage = language;
  const tally = vi.fn<(args: unknown) => Promise<unknown>>()
    .mockResolvedValueOnce({ data: null, error: { message: 'network unavailable' } })
    .mockResolvedValueOnce({
      data: { poll_id: 'old-poll', question, closes_at: closedAt, mine: null, options: [{ id: 'yes', label: 'Yes', votes: 2 }] },
      error: null,
    });
  port.client = { ...backend.client, rpc: (name: string, args: unknown) =>
    name === 'get_channel_poll_tally' ? tally(args) : backend.client.rpc() };
  screen = await render(h(ChannelScreen));
  await until(() => { getExposed(screen!.container, `${view}: ${question}`); });
  expect(tally).not.toHaveBeenCalled();
  await press(getExposed(screen.container, `${view}: ${question}`));
  await until(() => expect(screen!.container.textContent).toContain(failure));
  await press(getExposed(screen.container, `${retry}: ${question}`));
  await until(() => expect(screen!.container.textContent).toContain(finals));
  expect(tally.mock.calls).toEqual([[{ p_poll_id: 'old-poll' }], [{ p_poll_id: 'old-poll' }]]);
  expect(screen.container.querySelector('button[aria-label^="Vote Yes"], button[aria-label^="Votar Yes"]')).toBeNull();
});

// Seen on Android at 200 percent text: name, STEWARD and date shared one line,
// and the date got the width of one letter.
it.each<['en' | 'es', RegExp]>([['en', /^Nov 19, 2026/], ['es', /^19 nov 2026/]])('gives the date a line of its own when a name, a role and a date do not fit beside each other (%s)', async (language, date) => {
  port.app.memberLanguage = language;
  Object.assign(backend.rows.chapter_thread_posts![0]!, { author_role: 'steward' });
  port.views.length = 0;
  screen = await render(h(ChannelScreen));
  await until(() => expect(screen!.container.textContent).toContain('Ana Vale'));
  const parts = (children: ReactNode) => Children.toArray(children).filter((child) => isValidElement<{ style?: unknown; children?: ReactNode }>(child));
  const line = port.views.map((view) => ({ style: StyleSheet.flatten(view.style) as unknown, parts: parts(view.children as ReactNode) }))
    .find((view) => view.parts.some((part) => part.props.children === 'Ana Vale'))!;
  expect(line.parts).toHaveLength(3);
  expect(line.style).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
  expect(String(line.parts[2]!.props.children)).toMatch(date);
  // A long name or date turns inside its own line instead of leaving the screen.
  for (const part of [line.parts[0]!, line.parts[2]!]) expect(StyleSheet.flatten(part.props.style)).toMatchObject({ flexShrink: 1 });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('channel draft across foreground checks on %s', (os) => {
  beforeEach(() => { setPlatform(os); });
  async function open() { screen = await render(h(ChannelScreen)); await until(() => { field(); }); }
  function PracticeChannel() {
    port.app.sharedDemoVisit = useSharedDemoVisit('authenticated', 'member-a', 'member');
    return h(ChannelScreen);
  }

  // #16430: a channel that takes no post offers no Reply, on a post or a reply.
  it.each<['en' | 'es', string]>([['en', 'This channel is read only. Nobody can post in it now.'], ['es', 'Este canal es de solo lectura. Ahora nadie puede publicar en él.']])('offers no Reply while the channel is read only (%s)', async (language, notice) => {
    port.app.memberLanguage = language;
    port.client = { ...backend.client, rpc: (name: string, ...args: unknown[]) => name === 'get_chapter_space_posting_rules'
      ? Promise.resolve({ data: { 'space-a': { mode: 'read_only', refusal: 'channel-read-only', maySet: false } }, error: null }) : backend.client.rpc(name, ...args) };
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain(notice));
    expect(screen!.container.querySelector('[aria-label="Reply"]')).toBeNull();
    await act(async () => { port.reply!(); });
    expect(screen!.container.textContent).not.toContain('Cancel reply');
    expect(screen!.container.textContent).not.toContain('Cancelar respuesta');
  });

  // #16452: Return on the keyboard follows the same rule as the
  // disabled Send control, so a /remind here command never goes out first.
  it.each<['en' | 'es', string]>([['en', 'This channel is read only. Nobody can post in it now.'], ['es', 'Este canal es de solo lectura. Ahora nadie puede publicar en él.']])('refuses /remind here from the Return key while the channel is read only (%s)', async (language, notice) => {
    port.app.memberLanguage = language;
    const draft = '/remind here in 20m Review the agenda';
    // A first visit types the reminder and leaves. The rule is read on the
    // return, while the composer is still mounted with those words.
    screen = await render(h(ChannelScreen));
    const composerOf = (shown: Rendered) => getExposed(shown.container, language === 'es' ? 'Mensaje para Campaign chat' : 'Message Campaign chat') as HTMLInputElement;
    await until(() => { composerOf(screen!); });
    await type(composerOf(screen), draft);
    await screen.unmount();
    const remind = vi.fn((_args?: Record<string, unknown>) => ({ data: { id: 'reminder-1' }, error: null }));
    port.client = { ...backend.client, rpc: (name: string, args?: Record<string, unknown>) => {
      if (name === 'get_chapter_space_posting_rules') return Promise.resolve({ data: { 'space-a': { mode: 'read_only', refusal: 'channel-read-only', maySet: false } }, error: null });
      if (name === 'create_channel_here_reminder') return Promise.resolve(remind(args));
      return backend.client.rpc();
    } };
    screen = await render(h(ChannelScreen));
    const composer = () => composerOf(screen!);
    await until(() => expect(composer().value).toBe(draft));
    await until(() => expect(screen!.container.textContent).toContain(notice));
    await act(async () => { composer().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(remind).not.toHaveBeenCalled();
    expect(composer().value).toBe(draft);
  });

  // #16428: Return pressed before the posting rules have answered must
  // not set the reminder. The words stay, and a later press follows the rule.
  it.each<['en' | 'es', string]>([['en', 'This channel is read only. Nobody can post in it now.'], ['es', 'Este canal es de solo lectura. Ahora nadie puede publicar en él.']])('holds /remind here until the posting rules have loaded (%s)', async (language, notice) => {
    port.app.memberLanguage = language;
    const draft = '/remind here tomorrow 9am bring the notes';
    let answerRules: (value: unknown) => void = () => undefined;
    const rules = new Promise((resolve) => { answerRules = resolve; });
    const remind = vi.fn((_args?: Record<string, unknown>) => ({ data: { id: 'reminder-1' }, error: null }));
    port.client = { ...backend.client, rpc: (name: string, args?: Record<string, unknown>) => {
      if (name === 'get_chapter_space_posting_rules') return rules;
      if (name === 'create_channel_here_reminder') return Promise.resolve(remind(args));
      return backend.client.rpc();
    } };
    screen = await render(h(ChannelScreen));
    const composer = () => getExposed(screen!.container, language === 'es' ? 'Mensaje para Campaign chat' : 'Message Campaign chat') as HTMLInputElement;
    await until(() => { composer(); });
    await type(composer(), draft);
    await act(async () => { composer().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(remind).not.toHaveBeenCalled();
    expect(composer().value).toBe(draft);
    answerRules({ data: { 'space-a': { mode: 'read_only', refusal: 'channel-read-only', maySet: false } }, error: null });
    await until(() => expect(screen!.container.textContent).toContain(notice));
    await act(async () => { composer().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(remind).not.toHaveBeenCalled();
    expect(composer().value).toBe(draft);
  });

  // Help and a command that is not finished need no rule: the phone answers at once.
  it.each<[string, string, string]>([['waits', '/remind help', "Remind this channel's staff:"], ['failed', '/remind help', "Remind this channel's staff:"], ['waits', '/remind here', 'Add a time:'], ['failed', '/remind here', 'Add a time:']])('answers a local command while the rules read %s (%s)', async (state, command, answer) => {
    const rules = vi.fn(() => (state === 'waits' ? new Promise(() => undefined) : Promise.resolve({ data: null, error: { message: 'offline' } })));
    port.client = { ...backend.client, rpc: (name: string) => (name === 'get_chapter_space_posting_rules' ? rules() : backend.client.rpc()) };
    screen = await render(h(ChannelScreen));
    const composer = () => getExposed(screen!.container, 'Message Campaign chat') as HTMLInputElement;
    await until(() => { composer(); });
    await type(composer(), command);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const before = screen!.container.textContent!;
    await press(getExposed(screen!.container, 'Send message'));
    await until(() => expect(screen!.container.textContent).not.toBe(before));
    expect(screen!.container.textContent).toContain(answer);
    expect(screen!.container.textContent).not.toContain('whether you can post');
    expect(rules).toHaveBeenCalledTimes(1);
  });

  // #16532: after a failed read only Try again asks, nothing is sent by itself,
  // and a newer read decides whatever an older one says.
  it.each<[string, boolean, boolean]>([['both answer', true, true], ['only the newer', false, true], ['only the older', true, false], ['neither', false, false]])('follows only the newer of two rules reads and sends nothing by itself (%s)', async (_which, older, newer) => {
    const waiting: ((value: unknown) => void)[] = [];
    const rules = vi.fn().mockResolvedValueOnce({ data: null, error: { message: 'offline' } }).mockImplementation(() => new Promise((resolve) => { waiting.push(resolve); }));
    const remind = vi.fn(() => ({ data: { id: 'reminder-1' }, error: null }));
    let removed: (payload: { payload: unknown }) => void = () => undefined;
    const topic = { on: (_kind: string, filter: { event: string }, heard: typeof removed) => { if (filter.event === 'channel_post_removed') removed = heard; return topic; }, subscribe: () => topic, unsubscribe: async () => 'ok' };
    port.client = { ...backend.client, channel: () => topic, rpc: (name: string) => {
      if (name === 'get_chapter_space_posting_rules') return rules();
      if (name === 'create_channel_here_reminder') return Promise.resolve(remind());
      return backend.client.rpc();
    } };
    screen = await render(h(ChannelScreen));
    const composer = () => getExposed(screen!.container, 'Message Campaign chat') as HTMLInputElement;
    const send = () => getExposed(screen!.container, 'Send message');
    await until(() => { composer(); });
    await type(composer(), '/remind here in 20m Review the agenda');
    await until(() => { getExposed(screen!.container, 'Try again'); });
    expect(send().getAttribute('aria-disabled')).toBe('true');
    await press(getExposed(screen!.container, 'Try again'));
    await until(() => expect(waiting).toHaveLength(1));
    await act(async () => { removed({ payload: { threadId: 'thread-a' } }); });
    await until(() => expect(waiting).toHaveLength(2));
    const allowed = { data: { 'space-a': { mode: 'members', refusal: null, maySet: false } }, error: null };
    const lost = { data: null, error: { message: 'offline' } };
    await act(async () => { waiting[0]!(older ? allowed : lost); });
    expect(send().getAttribute('aria-disabled')).toBe('true');
    await act(async () => { waiting[1]!(newer ? allowed : lost); });
    if (newer) await until(() => expect(send().getAttribute('aria-disabled')).toBeNull());
    else await until(() => expect(screen!.container.textContent).toContain('We could not confirm whether you can post in this channel. Try again.'));
    expect(remind).not.toHaveBeenCalled();
    expect(composer().value).toBe('/remind here in 20m Review the agenda');
    if (!newer) return;
    await press(send());
    await until(() => expect(remind).toHaveBeenCalledTimes(1));
    expect(composer().value).toBe('');
  });

  // The session check of a reminder still runs when its channel is left: it is
  // never sent, and the channel says so when it opens again with the words.
  it.each<['en' | 'es', string]>([['en', 'before'], ['es', 'before'], ['en', 'after'], ['es', 'after']])('says that no reminder was sent when its channel was left during the session check (%s, back %s the check ends)', async (language, back) => {
    port.app.memberLanguage = language;
    const draft = '/remind here in 20m Review the agenda';
    const left = channelModerationText(language, 'posting.leftDuringCheck');
    const remind = vi.fn(() => ({ data: { id: 'reminder-1' }, error: null }));
    const rpc = (port.client as { rpc: (name: string, ...args: unknown[]) => Promise<unknown> }).rpc;
    port.client = { ...backend.client, rpc: (name: string, ...args: unknown[]) => (name === 'create_channel_here_reminder' ? Promise.resolve(remind()) : rpc(name, ...args)) };
    const composer = () => getExposed(screen!.container, language === 'es' ? 'Mensaje para Campaign chat' : 'Message Campaign chat') as HTMLInputElement;
    const send = () => getExposed(screen!.container, language === 'es' ? 'Enviar mensaje' : 'Send message');
    const said = () => screen!.container.textContent!.split(left).length - 1;
    const shown = async () => { screen = await render(h(ChannelScreen)); await until(() => { composer(); }); };
    await shown();
    await type(composer(), draft);
    await until(() => expect(send().getAttribute('aria-disabled')).toBeNull());
    const gate = Promise.withResolvers<void>();
    const writer = stubSessionWriter(() => port.client, 'member-a');
    vi.spyOn(await import('../services/supabase'), 'captureSessionWriter').mockReturnValueOnce({ ...writer, client: async () => { await gate.promise; return writer.client(); } });
    await press(send());
    expect(said()).toBe(0);
    await screen!.unmount();
    if (back === 'after') await act(async () => { gate.resolve(); });
    await shown();
    await until(() => expect(composer().value).toBe(draft));
    expect(said()).toBe(1);
    await act(async () => { gate.resolve(); });
    expect(said()).toBe(1);
    expect(remind).not.toHaveBeenCalled();
    // Left and opened once more, in the other language: still said, in the one in use.
    await screen!.unmount();
    port.app.memberLanguage = language === 'es' ? 'en' : 'es';
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain(channelModerationText(language === 'es' ? 'en' : 'es', 'posting.leftDuringCheck')));
    await screen!.unmount();
    port.app.memberLanguage = language;
    await shown();
    // The next Send is the person's own: one reminder, and the sentence goes.
    await until(() => expect(send().getAttribute('aria-disabled')).toBeNull());
    await press(send());
    await until(() => expect(composer().value).toBe(''));
    expect(remind).toHaveBeenCalledTimes(1);
    expect(said()).toBe(0);
  });

  // The same channel can be open twice (a notification opens it again) while the
  // check of the lower screen runs. The words go to the upper one, and with them
  // the say: the lower screen lets its reminder be.
  it.each<['en' | 'es', 'ends' | 'fails']>([['en', 'ends'], ['es', 'ends'], ['en', 'fails']])('sends no reminder behind the screen that took its words over (%s, the check %s)', async (language, how) => {
    port.app.memberLanguage = language;
    const draft = '/remind here in 20m Review the agenda';
    const left = channelModerationText(language, 'posting.leftDuringCheck');
    const remind = vi.fn(() => ({ data: { id: 'reminder-1' }, error: null }));
    const rpc = (port.client as { rpc: (name: string, ...args: unknown[]) => Promise<unknown> }).rpc;
    port.client = { ...backend.client, rpc: (name: string, ...args: unknown[]) => (name === 'create_channel_here_reminder' ? Promise.resolve(remind()) : rpc(name, ...args)) };
    const pages = (above: boolean) => h('div', null, h('main', { key: 'below' }, h(ChannelScreen)), above ? h('section', { key: 'above' }, h(ChannelScreen)) : null);
    const part = (tag: 'main' | 'section') => screen!.container.querySelector<HTMLElement>(tag)!;
    const composer = (tag: 'main' | 'section') => getExposed(part(tag), language === 'es' ? 'Mensaje para Campaign chat' : 'Message Campaign chat') as HTMLInputElement;
    const send = (tag: 'main' | 'section') => getExposed(part(tag), language === 'es' ? 'Enviar mensaje' : 'Send message');
    screen = await render(pages(false));
    await until(() => { composer('main'); });
    await type(composer('main'), draft);
    await until(() => expect(send('main').getAttribute('aria-disabled')).toBeNull());
    const gate = Promise.withResolvers<void>();
    const writer = stubSessionWriter(() => port.client, 'member-a');
    vi.spyOn(await import('../services/supabase'), 'captureSessionWriter').mockReturnValueOnce({ ...writer, client: async () => { await gate.promise; return writer.client(); } });
    await press(send('main'));
    await screen.rerender(pages(true));
    await until(() => expect(composer('section').value).toBe(draft));
    expect(part('section').textContent).toContain(left);
    await act(async () => { if (how === 'ends') gate.resolve(); else gate.reject(new TypeError('Network request failed')); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(remind).not.toHaveBeenCalled();
    expect(part('section').textContent).toContain(left);
    expect(composer('main').value).toBe('');
    // Closed again, the words and the sentence are back in the lower screen, and the next Send is the only one.
    await screen.rerender(pages(false));
    await until(() => expect(composer('main').value).toBe(draft));
    expect(part('main').textContent).toContain(left);
    await until(() => expect(send('main').getAttribute('aria-disabled')).toBeNull());
    await press(send('main'));
    await until(() => expect(composer('main').value).toBe(''));
    expect(remind).toHaveBeenCalledTimes(1);
    expect(part('main').textContent).not.toContain(left);
  });

  // The first try may have been saved. Edited during the second, the words are
  // new and wait, but nothing may say that no reminder was sent.
  it.each<['en' | 'es', string]>([['en', 'Check Reminders before sending again.'], ['es', 'No pudimos confirmar']])('keeps the warning about an earlier try when its edited retry was left during the session check (%s)', async (language, warning) => {
    port.app.memberLanguage = language;
    const left = channelModerationText(language, 'posting.leftDuringCheck');
    const remind = vi.fn(() => Promise.reject(new TypeError('response lost')));
    const rpc = (port.client as { rpc: (name: string, ...args: unknown[]) => Promise<unknown> }).rpc;
    port.client = { ...backend.client, rpc: (name: string, ...args: unknown[]) => (name === 'create_channel_here_reminder' ? remind() : rpc(name, ...args)) };
    const composer = () => getExposed(screen!.container, language === 'es' ? 'Mensaje para Campaign chat' : 'Message Campaign chat') as HTMLInputElement;
    const send = () => getExposed(screen!.container, language === 'es' ? 'Enviar mensaje' : 'Send message');
    screen = await render(h(ChannelScreen));
    await until(() => { composer(); });
    await type(composer(), '/remind here in 20m Review the agenda');
    await until(() => expect(send().getAttribute('aria-disabled')).toBeNull());
    await press(send());
    await until(() => expect(screen!.container.textContent).toContain(warning));
    const writer = stubSessionWriter(() => port.client, 'member-a');
    const capture = vi.spyOn(await import('../services/supabase'), 'captureSessionWriter');
    // Sent again and left once more, the next visit still knows of the first try.
    for (const visit of [1, 2]) {
      if (visit === 2) await until(() => expect(send().getAttribute('aria-disabled')).toBeNull());
      capture.mockReturnValueOnce({ ...writer, client: () => new Promise(() => undefined) });
      await press(send());
      if (visit === 1) await type(composer(), '/remind here in 20m Review the agenda today');
      await screen!.unmount();
      screen = await render(h(ChannelScreen));
      await until(() => expect(composer().value).toBe('/remind here in 20m Review the agenda today'));
      expect(screen!.container.textContent, `visit ${visit}`).toContain(warning);
      expect(screen!.container.textContent, `visit ${visit}`).not.toContain(left);
    }
    expect(remind).toHaveBeenCalledTimes(1);
  });

  // The next visit knows of the first try. Whatever stops its retry, the warning
  // stands, once, and also on the visit after it.
  it.each<['en' | 'es', 'the session check fails' | 'the rule is read again']>([
    ['en', 'the session check fails'], ['es', 'the session check fails'], ['en', 'the rule is read again'], ['es', 'the rule is read again'],
  ])('keeps the warning about an earlier try when a retry on the next visit stops (%s, %s)', async (language, stop) => {
    port.app.memberLanguage = language;
    const warning = language === 'es' ? 'No pudimos confirmar' : 'We could not confirm that the reminder was set. Check Reminders before sending again.';
    const never = [channelModerationText(language, 'posting.leftDuringCheck'), channelModerationText(language, 'posting.rechecked'), language === 'es' ? 'No se pudo fijar el recordatorio' : 'The reminder could not be set. Try again.'];
    const remind = vi.fn(() => Promise.reject(new TypeError('response lost')));
    let removed: (payload: { payload: unknown }) => void = () => undefined;
    const topic = { on: (_kind: string, filter: { event: string }, heard: typeof removed) => { if (filter.event === 'channel_post_removed') removed = heard; return topic; }, subscribe: () => topic, unsubscribe: async () => 'ok' };
    const rpc = (port.client as { rpc: (name: string, ...args: unknown[]) => Promise<unknown> }).rpc;
    port.client = { ...backend.client, channel: () => topic, removeChannel: async () => undefined, realtime: { setAuth: async () => undefined },
      rpc: (name: string, ...args: unknown[]) => (name === 'create_channel_here_reminder' ? remind() : rpc(name, ...args)) };
    const composer = () => getExposed(screen!.container, language === 'es' ? 'Mensaje para Campaign chat' : 'Message Campaign chat') as HTMLInputElement;
    const send = () => getExposed(screen!.container, language === 'es' ? 'Enviar mensaje' : 'Send message');
    const ready = () => until(() => expect(send().getAttribute('aria-disabled')).toBeNull());
    const shown = async () => { screen = await render(h(ChannelScreen)); await until(() => { composer(); }); };
    const says = (when: string) => {
      const text = screen!.container.textContent!;
      expect(text.split(warning).length - 1, when).toBe(1);
      for (const sentence of never) expect(text, when).not.toContain(sentence);
    };
    const words = '/remind here in 20m Review the agenda today';
    await shown();
    await type(composer(), '/remind here in 20m Review the agenda');
    await ready();
    await press(send());
    await until(() => says('after the lost answer'));
    const writer = stubSessionWriter(() => port.client, 'member-a');
    const capture = vi.spyOn(await import('../services/supabase'), 'captureSessionWriter');
    capture.mockReturnValueOnce({ ...writer, client: () => new Promise(() => undefined) });
    await press(send());
    await type(composer(), words);
    await screen!.unmount();
    await shown();
    await until(() => expect(composer().value).toBe(words));
    says('on the next visit');
    await ready();
    const gate = Promise.withResolvers<void>();
    capture.mockReturnValueOnce({ ...writer, client: async () => { await gate.promise; return writer.client(); } });
    await press(send());
    if (stop === 'the rule is read again') {
      await act(async () => { removed({ payload: { threadId: 'thread-a' } }); });
      await act(async () => { gate.resolve(); });
    } else await act(async () => { gate.reject(new TypeError('Network request failed')); });
    await until(() => says('after the stopped retry'));
    expect(composer().value).toBe(words);
    expect(remind).toHaveBeenCalledTimes(1);
    await screen!.unmount();
    await shown();
    await until(() => expect(composer().value).toBe(words));
    says('on the visit after it');
  });

  it.each<['en' | 'es', string]>([['en', 'We could not confirm that the reminder was set. Check Reminders before sending again.'], ['es', 'No pudimos confirmar']])('keeps the warning when the words were changed after a lost answer and left without another Send (%s)', async (language, warning) => {
    port.app.memberLanguage = language;
    const remind = vi.fn(() => Promise.reject(new TypeError('response lost')));
    const rpc = (port.client as { rpc: (name: string, ...args: unknown[]) => Promise<unknown> }).rpc;
    port.client = { ...backend.client, rpc: (name: string, ...args: unknown[]) => (name === 'create_channel_here_reminder' ? remind() : rpc(name, ...args)) };
    const composer = () => getExposed(screen!.container, language === 'es' ? 'Mensaje para Campaign chat' : 'Message Campaign chat') as HTMLInputElement;
    const send = () => getExposed(screen!.container, language === 'es' ? 'Enviar mensaje' : 'Send message');
    const said = () => screen!.container.textContent!.split(warning).length - 1;
    const words = '/remind here in 20m Review the agenda today';
    screen = await render(h(ChannelScreen));
    await until(() => { composer(); });
    await type(composer(), '/remind here in 20m Review the agenda');
    await until(() => expect(send().getAttribute('aria-disabled')).toBeNull());
    await press(send());
    await until(() => expect(said()).toBe(1));
    await type(composer(), words);
    expect(said()).toBe(1);
    await screen!.unmount();
    screen = await render(h(ChannelScreen));
    await until(() => expect(composer().value).toBe(words));
    expect(said()).toBe(1);
    // Emptied, the draft is over, and so is its warning, also on the next visit.
    await type(composer(), '');
    expect(said()).toBe(0);
    await type(composer(), 'Hello all');
    await screen!.unmount();
    screen = await render(h(ChannelScreen));
    await until(() => expect(composer().value).toBe('Hello all'));
    expect(said()).toBe(0);
    expect(remind).toHaveBeenCalledTimes(1);
  });

  it('keeps the sentence of words that came back while an earlier reminder of the same screen was still finishing', async () => {
    const left = channelModerationText('en', 'posting.leftDuringCheck');
    const remind = vi.fn((_args?: unknown) => ({ data: { id: 'reminder-1' }, error: null }));
    const rpc = (port.client as { rpc: (name: string, ...args: unknown[]) => Promise<unknown> }).rpc;
    port.client = { ...backend.client, rpc: (name: string, ...args: unknown[]) => (name === 'create_channel_here_reminder' ? Promise.resolve(remind(args[0])) : rpc(name, ...args)) };
    const pages = (above: boolean) => h('div', null, h('main', { key: 'below' }, h(ChannelScreen)), above ? h('section', { key: 'above' }, h(ChannelScreen)) : null);
    const part = (tag: 'main' | 'section') => screen!.container.querySelector<HTMLElement>(tag)!;
    const composer = (tag: 'main' | 'section') => getExposed(part(tag), 'Message Campaign chat') as HTMLInputElement;
    const ready = (tag: 'main' | 'section') => until(() => expect(getExposed(part(tag), 'Send message').getAttribute('aria-disabled')).toBeNull());
    const other = '/remind here in 30m Bring the notes';
    screen = await render(pages(false));
    await until(() => { composer('main'); });
    await type(composer('main'), '/remind here in 20m Review the agenda');
    await ready('main');
    const gate = Promise.withResolvers<void>();
    const writer = stubSessionWriter(() => port.client, 'member-a');
    const capture = vi.spyOn(await import('../services/supabase'), 'captureSessionWriter');
    capture.mockReturnValueOnce({ ...writer, client: async () => { await gate.promise; return writer.client(); } });
    await press(getExposed(part('main'), 'Send message'));
    await type(composer('main'), '');
    await type(composer('main'), other);
    await screen.rerender(pages(true));
    await until(() => expect(composer('section').value).toBe(other));
    await ready('section');
    capture.mockReturnValueOnce({ ...writer, client: () => new Promise(() => undefined) });
    await press(getExposed(part('section'), 'Send message'));
    await screen.rerender(pages(false));
    await until(() => expect(composer('main').value).toBe(other));
    await act(async () => { gate.resolve(); });
    await until(() => expect(remind).toHaveBeenCalledTimes(1));
    expect(remind.mock.calls[0]![0]).toMatchObject({ p_note: 'Review the agenda' });
    await until(() => expect(part('main').textContent).toContain(left));
    expect(composer('main').value).toBe(other);
  });

  // Other words typed meanwhile do not carry the reminder: the screen that sent
  // it finishes it and says so, also below another screen of the channel.
  it('sends a reminder once and says so when other words went to the screen on top', async () => {
    const remind = vi.fn((_args?: unknown) => ({ data: { id: 'reminder-1' }, error: null }));
    const rpc = (port.client as { rpc: (name: string, ...args: unknown[]) => Promise<unknown> }).rpc;
    port.client = { ...backend.client, rpc: (name: string, ...args: unknown[]) => (name === 'create_channel_here_reminder' ? Promise.resolve(remind(args[0])) : rpc(name, ...args)) };
    const pages = (above: boolean) => h('div', null, h('main', { key: 'below' }, h(ChannelScreen)), above ? h('section', { key: 'above' }, h(ChannelScreen)) : null);
    const part = (tag: 'main' | 'section') => screen!.container.querySelector<HTMLElement>(tag)!;
    const composer = (tag: 'main' | 'section') => getExposed(part(tag), 'Message Campaign chat') as HTMLInputElement;
    screen = await render(pages(false));
    await until(() => { composer('main'); });
    await type(composer('main'), '/remind here in 20m Review the agenda');
    await until(() => expect(getExposed(part('main'), 'Send message').getAttribute('aria-disabled')).toBeNull());
    const gate = Promise.withResolvers<void>();
    const writer = stubSessionWriter(() => port.client, 'member-a');
    vi.spyOn(await import('../services/supabase'), 'captureSessionWriter').mockReturnValueOnce({ ...writer, client: async () => { await gate.promise; return writer.client(); } });
    await press(getExposed(part('main'), 'Send message'));
    await type(composer('main'), '');
    await type(composer('main'), 'Hello all');
    await screen.rerender(pages(true));
    await until(() => expect(composer('section').value).toBe('Hello all'));
    await act(async () => { gate.resolve(); });
    await until(() => expect(remind).toHaveBeenCalledTimes(1));
    expect(remind.mock.calls[0]![0]).toMatchObject({ p_note: 'Review the agenda' });
    await until(() => expect(part('main').textContent).toContain("This channel's staff will be reminded"));
    expect(composer('section').value).toBe('Hello all');
    expect(screen.container.textContent).not.toContain('No reminder was sent.');
  });

  // #16797: rare orders around a reminder whose session check still runs, or
  // whose answer was lost.
  describe('a reminder on its way', () => {
    const agenda = '/remind here in 20m Review the agenda';
    const notes = '/remind here in 30m Bring the notes';
    const unconfirmed = { en: 'Check Reminders before sending again.', es: 'No pudimos confirmar' };
    let language: 'en' | 'es' = 'en';
    let remind = vi.fn<(args?: unknown) => Promise<unknown>>();
    const spyOnWriter = async () => vi.spyOn(await import('../services/supabase'), 'captureSessionWriter');
    let capture: Awaited<ReturnType<typeof spyOnWriter>>;
    const pages = (above: boolean) => h('div', null, h('main', { key: 'below' }, h(ChannelScreen)), above ? h('section', { key: 'above' }, h(ChannelScreen)) : null);
    const part = (tag: 'main' | 'section' = 'main') => screen!.container.querySelector<HTMLElement>(tag)!;
    const composer = (tag: 'main' | 'section' = 'main') => getExposed(part(tag), language === 'es' ? 'Mensaje para Campaign chat' : 'Message Campaign chat') as HTMLInputElement;
    const sendButton = (tag: 'main' | 'section') => getExposed(part(tag), language === 'es' ? 'Enviar mensaje' : 'Send message');
    const send = async (tag: 'main' | 'section' = 'main') => { await until(() => expect(sendButton(tag).getAttribute('aria-disabled')).toBeNull()); await press(sendButton(tag)); };
    const said = (words: string, tag: 'main' | 'section' = 'main') => part(tag).textContent!.split(words).length - 1;
    const stopped = () => channelModerationText(language, 'posting.leftDuringCheck');
    const enter = async () => { screen = await render(pages(false)); await until(() => { composer(); }); };
    const back = async () => { await screen!.unmount(); screen = null; };
    const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
    // The next session check waits until it is told how to end.
    const holdCheck = () => {
      const gate = Promise.withResolvers<void>();
      const writer = stubSessionWriter(() => port.client, 'member-a');
      capture.mockReturnValueOnce({ ...writer, client: async () => { await gate.promise; return writer.client(); } });
      return gate;
    };
    const speak = (spoken: 'en' | 'es') => { language = spoken; port.app.memberLanguage = spoken; };
    beforeEach(async () => {
      speak('en');
      remind = vi.fn<(args?: unknown) => Promise<unknown>>(async () => ({ data: { id: 'reminder-1' }, error: null }));
      capture = await spyOnWriter();
      const rpc = (port.client as { rpc: (name: string, ...args: unknown[]) => Promise<unknown> }).rpc;
      port.client = { ...backend.client, rpc: (name: string, ...args: unknown[]) => (name === 'create_channel_here_reminder' ? remind(args[0]) : rpc(name, ...args)) };
    });

    it.each<'en' | 'es'>(['en', 'es'])('keeps the sentence of words that came back beside the warning about an earlier reminder (%s)', async (spoken) => {
      speak(spoken);
      remind.mockRejectedValueOnce(new TypeError('response lost'));
      await enter();
      await type(composer(), agenda);
      await send();
      await until(() => expect(said(unconfirmed[spoken])).toBe(1));
      await type(composer(), '');
      await type(composer(), notes);
      await screen!.rerender(pages(true));
      await until(() => expect(composer('section').value).toBe(notes));
      holdCheck();
      await send('section');
      await screen!.rerender(pages(false));
      await until(() => expect(composer().value).toBe(notes));
      expect(said(stopped())).toBe(1);
      expect(said(unconfirmed[spoken])).toBe(1);
      expect(remind).toHaveBeenCalledTimes(1);
    });

    it.each<'en' | 'es'>(['en', 'es'])('says nothing false when a command that the screen on top sent is typed again below (%s)', async (spoken) => {
      speak(spoken);
      await enter();
      await type(composer(), agenda);
      const gate = holdCheck();
      await send();
      await screen!.rerender(pages(true));
      await until(() => expect(composer('section').value).toBe(agenda));
      await send('section');
      await until(() => expect(composer('section').value).toBe(''));
      await screen!.rerender(pages(false));
      await type(composer(), agenda);
      await act(async () => { gate.resolve(); });
      await until(() => expect(sendButton('main').getAttribute('aria-disabled')).toBeNull());
      expect(remind).toHaveBeenCalledTimes(1);
      expect(said(stopped())).toBe(0);
      expect(said(unconfirmed[spoken])).toBe(0);
    });

    it('sends the first reminder once when another one that begins with it is typed letter by letter', async () => {
      const call = '/remind here in 20m Call';
      await enter();
      await type(composer(), call);
      const gate = holdCheck();
      await send();
      await type(composer(), '');
      for (const more of ['', ' ', ' A', ' An', ' Ana']) await type(composer(), `${call}${more}`);
      await screen!.rerender(pages(true));
      await until(() => expect(composer('section').value).toBe(`${call} Ana`));
      expect(said(stopped(), 'section')).toBe(0);
      await act(async () => { gate.resolve(); });
      await until(() => expect(remind).toHaveBeenCalledTimes(1));
      expect(remind.mock.calls[0]![0]).toMatchObject({ p_note: 'Call' });
      expect(composer('section').value).toBe(`${call} Ana`);
      expect(said(unconfirmed.en, 'section')).toBe(0);
    });

    it('gives another reminder that begins with the sent one no doubt of it', async () => {
      const call = '/remind here in 20m Call';
      const answer = Promise.withResolvers<unknown>();
      remind.mockReturnValueOnce(answer.promise);
      await enter();
      await type(composer(), call);
      await send();
      await until(() => expect(remind).toHaveBeenCalledTimes(1));
      await type(composer(), '');
      await type(composer(), call);
      await type(composer(), `${call} Ana`);
      await act(async () => { answer.reject(new TypeError('response lost')); });
      await until(() => expect(said(unconfirmed.en)).toBe(1));
      const gate = holdCheck();
      await send();
      await act(async () => { gate.reject(new TypeError('Network request failed')); });
      await until(() => expect(said('The reminder could not be set. Try again.')).toBe(1));
      expect(said(unconfirmed.en)).toBe(0);
    });

    it('takes the running command over also when it was pasted over words with a number of their own', async () => {
      await enter();
      await type(composer(), agenda);
      const gate = holdCheck();
      await send();
      await type(composer(), '');
      await type(composer(), notes);
      await screen!.rerender(pages(true));
      await until(() => expect(composer('section').value).toBe(notes));
      holdCheck();
      await send('section');
      await screen!.rerender(pages(false));
      await until(() => expect(composer().value).toBe(notes));
      await type(composer(), agenda);
      await screen!.rerender(pages(true));
      await until(() => expect(composer('section').value).toBe(agenda));
      await act(async () => { gate.resolve(); });
      await settle();
      expect(remind).not.toHaveBeenCalled();
      expect(said(stopped(), 'section')).toBe(1);
    });

    it('sends one reminder when the running command came back from the screen on top with a number of its own', async () => {
      await enter();
      await type(composer(), agenda);
      const gate = holdCheck();
      await send();
      await type(composer(), '');
      await screen!.rerender(pages(true));
      await until(() => { composer('section'); });
      await type(composer('section'), agenda);
      holdCheck();
      await send('section');
      await screen!.rerender(pages(false));
      await until(() => expect(composer().value).toBe(agenda));
      await screen!.rerender(pages(true));
      await until(() => expect(composer('section').value).toBe(agenda));
      expect(said(stopped(), 'section')).toBe(1);
      await act(async () => { gate.resolve(); });
      await settle();
      expect(remind).not.toHaveBeenCalled();
      await send('section');
      await until(() => expect(composer('section').value).toBe(''));
      expect(remind).toHaveBeenCalledTimes(1);
    });

    it('empties the field when the same command was typed again before it was confirmed', async () => {
      await enter();
      await type(composer(), agenda);
      const gate = holdCheck();
      await send();
      await type(composer(), '');
      await type(composer(), agenda);
      await act(async () => { gate.resolve(); });
      await until(() => expect(said("This channel's staff will be reminded")).toBe(1));
      expect(composer().value).toBe('');
      expect(remind).toHaveBeenCalledTimes(1);
    });

    it.each<'en' | 'es'>(['en', 'es'])('keeps the warning of words that were hidden twice (%s)', async (spoken) => {
      speak(spoken);
      const hide = async () => {
        const refused = vi.spyOn(liveChannelStore, 'readRefused').mockReturnValue(true);
        await act(async () => { await liveChannelStore.refresh(); });
        await until(() => expect(part().querySelector('input')).toBeNull());
        refused.mockRestore();
        await act(async () => { await liveChannelStore.refresh(); });
        await until(() => expect(part().textContent).toContain(`${agenda} today`));
      };
      await enter();
      await type(composer(), `${agenda} today`);
      await hide();
      expect(said(unconfirmed[spoken])).toBe(0);
      remind.mockRejectedValueOnce(new TypeError('response lost'));
      await type(composer(), agenda);
      await send();
      await until(() => expect(said(unconfirmed[spoken])).toBe(1));
      await type(composer(), `${agenda} today`);
      await hide();
      expect(said(unconfirmed[spoken])).toBe(1);
      await back(); await enter();
      await until(() => expect(composer().value).toBe(`${agenda} today`));
      expect(said(unconfirmed[spoken])).toBe(1);
    });

    it('still says that a reminder was not sent when other words were pasted over its command and the channel was left', async () => {
      await enter();
      await type(composer(), agenda);
      holdCheck();
      await send();
      await type(composer(), 'Hello all');
      await back(); await enter();
      await until(() => expect(composer().value).toBe('Hello all'));
      expect(said(stopped())).toBe(1);
      expect(remind).not.toHaveBeenCalled();
    });

    it.each<[string, string[], string]>([['typed again', ['', agenda], agenda], ['edited', [`${agenda} today`], `${agenda} today`]])('sends one reminder when its command was %s and went to the screen on top', async (_how, typed, words) => {
      await enter();
      await type(composer(), agenda);
      const gate = holdCheck();
      await send();
      for (const value of typed) await type(composer(), value);
      await screen!.rerender(pages(true));
      await until(() => expect(composer('section').value).toBe(words));
      expect(said(stopped(), 'section')).toBe(1);
      await act(async () => { gate.resolve(); });
      await settle();
      expect(remind).not.toHaveBeenCalled();
      await send('section');
      await until(() => expect(composer('section').value).toBe(''));
      expect(remind).toHaveBeenCalledTimes(1);
    });

    it('does not carry the warning of an emptied reminder to the next one, and still repeats the same command as the same reminder', async () => {
      remind.mockRejectedValue(new TypeError('response lost'));
      await enter();
      await type(composer(), agenda);
      await send();
      await until(() => expect(said(unconfirmed.en)).toBe(1));
      await type(composer(), '');
      await type(composer(), agenda);
      await send();
      await until(() => expect(remind).toHaveBeenCalledTimes(2));
      const [first, second] = remind.mock.calls.map(([args]) => args as { p_remind_at: string });
      expect(second!.p_remind_at).toBe(first!.p_remind_at);
      await until(() => expect(said(unconfirmed.en)).toBe(1));
      await type(composer(), '');
      await type(composer(), notes);
      const gate = holdCheck();
      await send();
      await act(async () => { gate.reject(new TypeError('Network request failed')); });
      await until(() => expect(said('The reminder could not be set. Try again.')).toBe(1));
      expect(said(unconfirmed.en)).toBe(0);
      await back(); await enter();
      await until(() => expect(composer().value).toBe(notes));
      expect(said(unconfirmed.en)).toBe(0);
      expect(remind).toHaveBeenCalledTimes(2);
    });

    it.each<'en' | 'es'>(['en', 'es'])('keeps the warning with words that were hidden after a refused read of the channel (%s)', async (spoken) => {
      speak(spoken);
      remind.mockRejectedValueOnce(new TypeError('response lost'));
      await enter();
      await type(composer(), agenda);
      await send();
      await until(() => expect(said(unconfirmed[spoken])).toBe(1));
      await type(composer(), `${agenda} today`);
      const refused = vi.spyOn(liveChannelStore, 'readRefused').mockReturnValue(true);
      await act(async () => { await liveChannelStore.refresh(); });
      await until(() => expect(part().textContent).not.toContain(unconfirmed[spoken]));
      refused.mockRestore();
      await act(async () => { await liveChannelStore.refresh(); });
      // Shown to copy in this visit, in the field again in the next: the warning is there both times.
      await until(() => expect(part().textContent).toContain(`${agenda} today`));
      expect(said(unconfirmed[spoken])).toBe(1);
      await back(); await enter();
      await until(() => expect(composer().value).toBe(`${agenda} today`));
      expect(said(unconfirmed[spoken])).toBe(1);
    });
  });

  it('keeps saying that no reminder was sent when Return sends nothing', async () => {
    const draft = '/remind here in 20m Review the agenda';
    const left = channelModerationText('en', 'posting.leftDuringCheck');
    const remind = vi.fn(() => ({ data: { id: 'reminder-1' }, error: null }));
    const rpc = (port.client as { rpc: (name: string, ...args: unknown[]) => Promise<unknown> }).rpc;
    let offline = false;
    port.client = { ...backend.client, rpc: (name: string, ...args: unknown[]) => {
      if (name === 'create_channel_here_reminder') return Promise.resolve(remind());
      if (name === 'get_chapter_space_posting_rules' && offline) return Promise.resolve({ data: null, error: { message: 'offline' } });
      return rpc(name, ...args);
    } };
    await open();
    await type(field(), draft);
    await until(() => expect(getExposed(screen!.container, 'Send message').getAttribute('aria-disabled')).toBeNull());
    const writer = stubSessionWriter(() => port.client, 'member-a');
    vi.spyOn(await import('../services/supabase'), 'captureSessionWriter').mockReturnValueOnce({ ...writer, client: () => new Promise(() => undefined) });
    await press(getExposed(screen!.container, 'Send message'));
    await screen!.unmount();
    offline = true;
    for (const visit of [1, 2]) {
      await open();
      await until(() => { getExposed(screen!.container, 'Try again'); });
      expect(screen!.container.textContent, `visit ${visit}`).toContain(left);
      await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
      expect(screen!.container.textContent, `visit ${visit}`).toContain(left);
      expect(field().value).toBe(draft);
      if (visit === 1) await screen!.unmount();
    }
    expect(remind).not.toHaveBeenCalled();
  });

  it('says nothing about a reminder that went out before its channel was left', async () => {
    const answer = Promise.withResolvers<{ data: unknown; error: unknown }>();
    const remind = vi.fn(() => answer.promise);
    const rpc = (port.client as { rpc: (name: string, ...args: unknown[]) => Promise<unknown> }).rpc;
    port.client = { ...backend.client, rpc: (name: string, ...args: unknown[]) => (name === 'create_channel_here_reminder' ? remind() : rpc(name, ...args)) };
    await open();
    await type(field(), '/remind here in 20m Review the agenda');
    await until(() => expect(getExposed(screen!.container, 'Send message').getAttribute('aria-disabled')).toBeNull());
    await press(getExposed(screen!.container, 'Send message'));
    expect(remind).toHaveBeenCalledTimes(1);
    await screen!.unmount();
    await open();
    await act(async () => { answer.resolve({ data: { id: 'reminder-1' }, error: null }); });
    expect(field().value).toBe('');
    expect(screen!.container.textContent).not.toContain('No reminder was sent.');
    expect(remind).toHaveBeenCalledTimes(1);
  });

  it('keeps replacement words typed while the posting rules are asked again', async () => {
    let answerRules: (value: unknown) => void = () => undefined;
    const rules = vi.fn().mockResolvedValueOnce({ data: null, error: { message: 'offline' } }).mockReturnValue(new Promise((resolve) => { answerRules = resolve; }));
    const remind = vi.fn(() => ({ data: { id: 'reminder-1' }, error: null }));
    port.client = { ...backend.client, rpc: (name: string) => {
      if (name === 'get_chapter_space_posting_rules') return rules();
      if (name === 'create_channel_here_reminder') return Promise.resolve(remind());
      return backend.client.rpc();
    } };
    screen = await render(h(ChannelScreen));
    const composer = () => getExposed(screen!.container, 'Message Campaign chat') as HTMLInputElement;
    await until(() => { composer(); });
    await type(composer(), '/remind here in 20m Review the agenda');
    await until(() => { getExposed(screen!.container, 'Try again'); });
    await press(getExposed(screen!.container, 'Try again'));
    await until(() => expect(rules).toHaveBeenCalledTimes(2));
    await type(composer(), 'A new message, still being written');
    await act(async () => { answerRules({ data: { 'space-a': { mode: 'members', refusal: null, maySet: false } }, error: null }); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(remind).not.toHaveBeenCalled();
    expect(composer().value).toBe('A new message, still being written');
  });

  // An answer that refuses, leaves the space out or names an unknown reason is no permission.
  it.each<['en' | 'es', string, string | null]>([
    ['en', 'This channel is read only. Nobody can post in it now.', 'channel-read-only'],
    ['es', 'Este canal es de solo lectura. Ahora nadie puede publicar en él.', 'channel-read-only'],
    ['en', 'We could not confirm whether you can post in this channel. Try again.', null],
    ['es', 'No pudimos confirmar si puedes publicar en este canal. Vuelve a intentarlo.', 'unknown-refusal'],
  ])('sets no reminder when the second read says the channel takes no post or omits permission (%s, %s)', async (language, notice, refusal) => {
    port.app.memberLanguage = language;
    const draft = '/remind here in 20m Review the agenda';
    const again = channelModerationText(language, 'tryAgain');
    let answer: (value: unknown) => void = () => undefined;
    const rules = vi.fn().mockResolvedValueOnce({ data: null, error: { message: 'rules read failed' } }).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const remind = vi.fn(() => ({ data: { id: 'reminder-1' }, error: null }));
    port.client = { ...backend.client, rpc: (name: string) => {
      if (name === 'get_chapter_space_posting_rules') return rules();
      if (name === 'create_channel_here_reminder') return Promise.resolve(remind());
      return backend.client.rpc();
    } };
    screen = await render(h(ChannelScreen));
    const composer = () => getExposed(screen!.container, language === 'es' ? 'Mensaje para Campaign chat' : 'Message Campaign chat') as HTMLInputElement;
    await until(() => { composer(); });
    await type(composer(), draft);
    await until(() => { getExposed(screen!.container, again); });
    await press(getExposed(screen!.container, again));
    await until(() => expect(screen!.container.textContent).toContain(channelModerationText(language, 'posting.checking')));
    expect(screen!.container.textContent).not.toContain(notice);
    await act(async () => { answer({ data: refusal ? { 'space-a': { mode: 'read_only', refusal, maySet: false } } : {}, error: null }); });
    await until(() => expect(screen!.container.textContent).toContain(notice));
    await act(async () => { composer().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(rules).toHaveBeenCalledTimes(2);
    expect(remind).not.toHaveBeenCalled();
    expect(composer().value).toBe(draft);
  });

  // #16428: the screen words a channel-post-removed hint and keeps what
  // was typed. The hint is mocked: no migration raises it for a reply, and
  // reply_to_member_message does not look at removed_at, so this says nothing
  // about the server refusing the reply.
  it.each<['en' | 'es', string]>([['en', 'This post was already removed.'], ['es', 'Esta publicación ya se eliminó.']])('words a mocked channel-post-removed reply hint and keeps the draft (%s)', async (language, notice) => {
    port.app.memberLanguage = language;
    port.client = { ...backend.client, rpc: (name: string, ...args: unknown[]) => name === 'reply_to_member_message'
      ? Promise.resolve({ data: null, error: { code: '42501', hint: 'channel-post-removed', message: 'refused' } }) : backend.client.rpc(name, ...args) };
    screen = await render(h(ChannelScreen));
    const composer = () => getExposed(screen!.container, language === 'es' ? 'Mensaje para Campaign chat' : 'Message Campaign chat') as HTMLInputElement;
    await until(() => { composer(); });
    await act(async () => { port.reply!(); });
    await type(composer(), 'The words stay');
    await press(getExposed(screen!.container, language === 'es' ? 'Enviar mensaje' : 'Send message'));
    await until(() => expect(screen!.container.textContent).toContain(notice));
    expect(composer().value).toBe('The words stay');
  });

  // #16430: a reply the channel's rule refuses keeps what was typed and says why.
  it.each<['en' | 'es', string, string]>([
    ['en', 'channel-staff-only', "Only the campaign's staff can post in this channel."],
    ['es', 'channel-archived', 'Este canal está archivado. Puedes leerlo, pero nadie puede publicar en él.'],
    ['en', 'channel-topic-closed', 'This topic is closed. You can read it, but nobody can reply in it.'],
  ])('keeps a refused reply and names the rule (%s, %s)', async (language, hint, notice) => {
    port.app.memberLanguage = language;
    port.client = { ...backend.client, rpc: (name: string, ...args: unknown[]) => name === 'reply_to_member_message'
      ? Promise.resolve({ data: null, error: { code: '42501', hint, message: 'refused' } }) : backend.client.rpc(name, ...args) };
    screen = await render(h(ChannelScreen));
    const composer = () => getExposed(screen!.container, language === 'es' ? 'Mensaje para Campaign chat' : 'Message Campaign chat') as HTMLInputElement;
    await until(() => { composer(); });
    await act(async () => { port.reply!(); });
    await type(composer(), 'The words stay');
    await press(getExposed(screen!.container, language === 'es' ? 'Enviar mensaje' : 'Send message'));
    await until(() => expect(screen!.container.textContent).toContain(notice));
    expect(composer().value).toBe('The words stay');
    getExposed(screen!.container, language === 'es' ? 'Cancelar respuesta' : 'Cancel reply');
  });

  it.each<['post' | 'quote', boolean]>([['post', true], ['quote', true], ['quote', false]])('rehearses or dispatches a channel %s (practice %s)', async (kind, practice) => {
    const write = vi.spyOn(liveChannelStore, 'send');
    const rpc = vi.spyOn(port.client as { rpc: (name: string) => Promise<unknown> }, 'rpc');
    screen = await render(h(practice ? PracticeChannel : ChannelScreen));
    await until(() => { field(); });
    if (kind === 'quote') await act(async () => { port.reply!(); });
    await type(field(), 'Check the practice channel reply');
    await press(getExposed(screen!.container, 'Send message'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const quoteCalled = rpc.mock.calls.some(([name]) => name === 'reply_to_member_message');
    if (!practice) {
      expect(quoteCalled).toBe(true);
      return;
    }
    expect(write).not.toHaveBeenCalled();
    expect(quoteCalled).toBe(false);
    expect(field().value).toBe('');
    expect(backend.rows.chapter_thread_posts).toHaveLength(1);
    expect(screen.container.textContent).toContain('Check the practice channel reply');
    expect(screen.container.textContent).toContain('Practice only: kept for this demo visit, and nothing was saved.');
  });
  it('practises a channel message from the keyboard submit', async () => {
    const write = vi.spyOn(liveChannelStore, 'send');
    screen = await render(h(PracticeChannel));
    await until(() => { field(); });
    await type(field(), 'Keyboard practice message');
    await act(async () => {
      field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    expect(write).not.toHaveBeenCalled();
    expect(backend.rows.chapter_thread_posts).toHaveLength(1);
    expect(field().value).toBe('');
    expect(screen.container.textContent).toContain('Keyboard practice message');
    expect(screen.container.textContent).toContain('Practice only: kept for this demo visit, and nothing was saved.');
  });

  it('shows practice on a space route that loads a distinct channel id', async () => {
    port.params = { id: 'space-a' };
    const write = vi.spyOn(liveChannelStore, 'send');
    screen = await render(h(PracticeChannel));
    await until(() => { field(); });
    expect(liveChannelStore.channel(port.params.id)?.id).toBe('thread-a');
    await type(field(), 'Space route practice message');
    await press(getExposed(screen.container, 'Send message'));

    expect(write).not.toHaveBeenCalled();
    expect(backend.rows.chapter_thread_posts).toHaveLength(1);
    expect(screen.container.textContent).toContain('Space route practice message');
    expect(screen.container.textContent).toContain('Practice only: kept for this demo visit, and nothing was saved.');
  });

  async function boot() {
    const actor = port.app;
    port.app = { ...actor, mode: 'booting', dashboard: null, organizationID: null, authorizedRoles: [] };
    await act(async () => { liveChannelStore.resetForSession(); });
    await screen!.rerender(h(ChannelScreen));
    expect(screen!.container.querySelector('input')).toBeNull();
    expect(screen!.container.textContent).not.toContain('Protected channel history');
    expect(screen!.container.querySelector('header')!.textContent).toBe('Channel');
    return actor;
  }

  // The real store dispatches and settles the insert. Only its backend
  // acknowledgement is delayed; a send spy would hide cache retirement.
  function delayPostAcknowledgement(outcome: 'confirmed' | 'failed' | 'unconfirmed' = 'confirmed') {
    let finish!: () => void;
    const acknowledgement = new Promise<void>((resolve) => { finish = resolve; });
    port.client = { ...backend.client, from: (table: string) => {
      const query = backend.client.from(table);
      if (table === 'chapter_thread_posts') {
        const single = query.single;
        query.single = async () => {
          if (outcome === 'failed') { await acknowledgement; throw new TypeError('Connection failed before insert'); }
          if (outcome === 'unconfirmed') { await acknowledgement; return { data: null, error: null }; }
          const result = await single();
          await acknowledgement;
          return result;
        };
      }
      return query;
    } };
    return finish;
  }

  describe.each(['en', 'es'])('channel send completion in %s', (language) => {
    const input = () => screen!.container.querySelector('input')!;
    const send = () => press(getExposed(screen!.container, language === 'es' ? 'Enviar mensaje' : 'Send message'));
    const posts = () => backend.writes.filter((entry) => entry.table === 'chapter_thread_posts');
    beforeEach(async () => {
      port.app.memberLanguage = language;
      screen = await render(h(ChannelScreen));
      await until(() => expect(input()).toBeTruthy());
    });

    it.each(['unchanged', 'edited', 'retyped', 'failed'])('settles one real insert, draft %s', async (caseName) => {
      const finish = delayPostAcknowledgement(caseName === 'failed' ? 'failed' : 'confirmed');
      await type(input(), 'Agenda');
      await send();
      if (caseName !== 'unchanged') await type(input(), 'Next');
      if (caseName === 'retyped') await type(input(), 'Agenda');
      await act(async () => { finish(); });
      const expected = caseName === 'unchanged' ? '' : caseName === 'retyped' ? 'Agenda' : 'Next';
      expect(input().value === expected).toBe(true);
      if (caseName === 'failed') {
        // No answer came, and other words are in the field by now: no promise for them.
        const notice = language === 'es' ? 'No pudimos confirmar que tu mensaje llegó. Revisa este canal antes de enviarlo de nuevo.' : 'We could not confirm that your message arrived. Check this channel before you send it again.';
        expect(screen!.container.textContent?.includes(notice)).toBe(true);
      } else {
        expect(posts().length).toBe(1);
        expect(screen!.container.textContent?.split('Agenda').length).toBe(2);
      }
    });

    // The first post is stored and its answer lost.
    const loseFirstAnswer = () => {
      let answers = 0;
      port.client = { ...backend.client, from: (table: string) => {
        const query = backend.client.from(table);
        if (table !== 'chapter_thread_posts') return query;
        const single = query.single;
        query.single = async () => {
          const result = await single();
          answers += 1;
          if (answers === 1) throw new TypeError('Network request failed');
          return result;
        };
        return query;
      } };
    };

    // The post was stored and its answer lost: sending it again finds it, and
    // the same words sent after that are a new post.
    it('sends a post again after a lost answer without a second copy', async () => {
      loseFirstAnswer();
      await type(input(), 'Agenda');
      await send();
      expect(input().value).toBe('Agenda');
      await send();
      expect(input().value).toBe('');
      expect(posts()).toHaveLength(1);
      await type(input(), 'Agenda');
      await send();
      expect(input().value).toBe('');
      expect(posts()).toHaveLength(2);
    });

    it('promises nothing twice only for the words that were sent, and never where no id was taken', async () => {
      const again = language === 'es' ? 'Si ya llegó, no se envía dos veces.' : 'If it already arrived, it is not sent twice.';
      const check = language === 'es' ? 'Revisa este canal antes de enviarlo de nuevo.' : 'Check this channel before you send it again.';
      loseFirstAnswer();
      await type(input(), 'Agenda');
      await send();
      expect(screen!.container.textContent).toContain(again);
      await type(input(), 'Agenda for Monday');
      expect(screen!.container.textContent).not.toContain(again);
      expect(screen!.container.textContent).toContain(check);
      await type(input(), 'Agenda');
      expect(screen!.container.textContent).toContain(again);
      // A database from before the file refuses the id; the send without one is lost.
      port.client = { ...backend.client, from: (table: string) => {
        const query = backend.client.from(table);
        if (table !== 'chapter_thread_posts') return query;
        let named = false;
        const insert = query.insert;
        query.insert = (row) => { named = 'id' in (row as object); return insert(row); };
        query.single = async () => (named ? { data: null, error: { code: '42501', message: 'permission denied for table chapter_thread_posts' }, status: 403 }
          : { data: null, error: { code: '', message: 'TypeError: Network request failed' }, status: 0 }) as never;
        return query;
      } };
      await type(input(), 'Minutes');
      await send();
      expect(input().value).toBe('Minutes');
      expect(screen!.container.textContent).toContain(check);
      expect(screen!.container.textContent).not.toContain(again);
    });

    // The post's own live notice reads the channel again while its
    // answer is still on the way.
    it('keeps the mark of a try without its id when the channel is read again meanwhile', async () => {
      const again = language === 'es' ? 'Si ya llegó, no se envía dos veces.' : 'If it already arrived, it is not sent twice.';
      const check = language === 'es' ? 'Revisa este canal antes de enviarlo de nuevo.' : 'Check this channel before you send it again.';
      port.client = { ...backend.client, from: (table: string) => {
        const query = backend.client.from(table);
        if (table !== 'chapter_thread_posts') return query;
        let named: boolean | null = null;
        const { insert, single } = query;
        query.insert = (row) => { named = 'id' in (row as object); return insert(row); };
        query.single = async () => {
          if (named === null) return single();
          if (named) return { data: null, error: { code: '42501', message: 'permission denied for table chapter_thread_posts' }, status: 403 } as never;
          await single();
          await liveChannelStore.refresh();
          return { data: null, error: { code: '', message: 'TypeError: Network request failed' }, status: 0 } as never;
        };
        return query;
      } };
      await type(input(), 'Agenda');
      await send();
      expect(posts()).toHaveLength(1);
      expect(screen!.container.textContent).toContain(check);
      expect(screen!.container.textContent).not.toContain(again);
    });

    // The sign-in check after a lost answer can itself renew the session, and that
    // resets the store.
    it('keeps the mark of a try without its id when the session is renewed during the check', async () => {
      const check = language === 'es' ? 'Revisa este canal antes de enviarlo de nuevo.' : 'Check this channel before you send it again.';
      port.client = { ...backend.client, from: (table: string) => {
        const query = backend.client.from(table);
        if (table !== 'chapter_thread_posts') return query;
        let named: boolean | null = null;
        const { insert, single } = query;
        query.insert = (row) => { named = 'id' in (row as object); return insert(row); };
        query.single = async () => {
          if (named === null) return single();
          if (named) return { data: null, error: { code: '42501', message: 'permission denied for table chapter_thread_posts' }, status: 403 } as never;
          port.onCheck = () => { port.onCheck = undefined; liveChannelStore.resetForSession(); };
          return { data: null, error: { code: '', message: 'TypeError: Network request failed' }, status: 0 } as never;
        };
        return query;
      } };
      await type(input(), 'Agenda');
      await send();
      expect(port.onCheck).toBeUndefined();
      await act(async () => { await liveChannelStore.refresh(); });
      await until(() => expect(input()).toBeTruthy());
      expect(screen!.container.textContent).toContain(check);
    });

    it('promises nothing for the same words to other people', async () => {
      const again = language === 'es' ? 'Si ya llegó, no se envía dos veces.' : 'If it already arrived, it is not sent twice.';
      loseFirstAnswer();
      await type(input(), 'Hi @Ana Vale');
      await send();
      expect(screen!.container.textContent).toContain(again);
      await press(getExposed(screen!.container, language === 'es' ? 'Mencionar a alguien' : 'Mention someone'));
      await press(getExposed(screen!.container, 'Mention Ana'));
      await type(input(), 'Hi @Ana Vale');
      expect(screen!.container.textContent).not.toContain(again);
    });

    it('does not promise again for the same words after the field was emptied', async () => {
      const again = language === 'es' ? 'Si ya llegó, no se envía dos veces.' : 'If it already arrived, it is not sent twice.';
      loseFirstAnswer();
      await type(input(), 'Agenda');
      await send();
      expect(screen!.container.textContent).toContain(again);
      await type(input(), '');
      await type(input(), 'Agenda');
      expect(screen!.container.textContent).not.toContain(again);
    });

    // Today's database takes no id. A try that went without one may be stored, so
    // no later try of this draft is called a repeat, until the draft is over.
    it.each<['A' | 'B', ('plain' | 'keyed')[]]>([['A', ['plain', 'keyed']], ['B', ['keyed', 'plain', 'keyed']]])('promises nothing twice once a try went without its id (order %s)', async (_order, tries) => {
      const again = language === 'es' ? 'Si ya llegó, no se envía dos veces.' : 'If it already arrived, it is not sent twice.';
      const check = language === 'es' ? 'Revisa este canal antes de enviarlo de nuevo.' : 'Check this channel before you send it again.';
      let lost: 'plain' | 'keyed' = 'keyed';
      port.client = { ...backend.client, from: (table: string) => {
        const query = backend.client.from(table);
        if (table !== 'chapter_thread_posts') return query;
        let named = false;
        const insert = query.insert;
        query.insert = (row) => { named = 'id' in (row as object); return insert(row); };
        query.single = async () => (named && lost === 'plain'
          ? { data: null, error: { code: '42501', message: 'permission denied for table chapter_thread_posts' }, status: 403 }
          : { data: null, error: { code: '', message: 'TypeError: Network request failed' }, status: 0 }) as never;
        return query;
      } };
      await type(input(), 'Agenda');
      let without = false;
      for (const next of tries) {
        lost = next;
        without ||= next === 'plain';
        await send();
        expect(input().value).toBe('Agenda');
        expect(screen!.container.textContent).toContain(without ? check : again);
        expect(screen!.container.textContent).not.toContain(without ? again : check);
      }
      await type(input(), '');
      await type(input(), 'Agenda');
      lost = 'keyed';
      await send();
      expect(screen!.container.textContent).toContain(again);
    });

    // An id that is taken by a row the person cannot read is given up.
    it('sends with another id after one was refused', async () => {
      const ids: unknown[] = [];
      port.client = { ...backend.client, from: (table: string) => {
        const query = backend.client.from(table);
        if (table !== 'chapter_thread_posts') return query;
        const insert = query.insert;
        query.insert = (row) => {
          ids.push((row as { id?: unknown }).id);
          if (ids.length === 1) {
            query.single = async () => ({ data: null, error: { code: '23505', message: 'taken' } }) as never;
            return query;
          }
          return insert(row);
        };
        return query;
      } };
      await type(input(), 'Agenda');
      await send();
      expect(input().value).toBe('Agenda');
      await send();
      expect(input().value).toBe('');
      expect(ids[1]).toEqual(expect.any(String));
      expect(ids[1]).not.toBe(ids[0]);
      expect(posts()).toHaveLength(1);
    });

    // Record 17151: the post is still not confirmed, so the page names it, and the
    // same words are that post until the person discards it.
    it.each([false, true])('names a post whose field the page itself emptied, and takes the same words as a new post only after Discard (%s)', async (discarded) => {
      loseFirstAnswer();
      await type(input(), 'Agenda');
      await send();
      expect(input().value).toBe('Agenda');
      await act(async () => { port.reply!(); });
      expect(input().value).toBe('');
      await press(getExposed(screen!.container, language === 'es' ? 'Cancelar respuesta' : 'Cancel reply'));
      expect(screen!.container.textContent).toContain(language === 'es' ? 'No pudimos confirmar que se envió tu mensaje «Agenda».' : 'We couldn’t confirm that your message “Agenda” was sent.');
      if (discarded) await press(getExposed(screen!.container, language === 'es' ? 'Descartar' : 'Discard'));
      await type(input(), 'Agenda');
      await send();
      expect(input().value).toBe('');
      expect(posts()).toHaveLength(discarded ? 2 : 1);
    });

    it('leaves a reopened channel alone when the old send completes', async () => {
      const finish = delayPostAcknowledgement();
      await type(input(), 'Submitted');
      await send();
      await screen!.unmount();
      screen = await render(h(ChannelScreen));
      await until(() => expect(input()).toBeTruthy());
      await type(input(), 'Next');
      await act(async () => { finish(); });
      expect(input().value === 'Next').toBe(true);
      expect(posts().length).toBe(1);
    });

    it('keeps a structured mention in a continued edit until the next explicit send', async () => {
      await press(getExposed(screen!.container, 'Mention Ana'));
      const draft = input().value;
      const finish = delayPostAcknowledgement();
      await send();
      await type(input(), draft + 'Next');
      await act(async () => { finish(); });
      expect(posts().length).toBe(1);
      expect(input().value === draft + 'Next').toBe(true);
      await send();
      expect(posts().length).toBe(2);
      expect(posts()[1]?.row.mentioned_user_ids).toEqual(['ana']);
      expect(input().value.length).toBe(0);
    });

    it.each(['reply', 'reminder'])('keeps a newly chosen reply after a %s lands', async (kind) => {
      const rpcName = kind === 'reply' ? 'reply_to_member_message' : 'create_channel_here_reminder';
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => { finish = resolve; });
      const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
        if (name !== rpcName) return backend.client.rpc();
        await pending;
        return { error: null, data: kind === 'reply'
          ? { id: 'reply-1', body: 'Submitted', author_name: 'Worker', author_initials: 'ME', created_at: '2026-11-19T13:00:00Z', parent_post_id: args.p_message_id }
          : { id: 'reminder-1', remindAt: args.p_remind_at } };
      });
      port.client = { ...backend.client, rpc };
      if (kind === 'reply') await act(async () => { port.reply!(); });
      await type(input(), kind === 'reply' ? 'Submitted' : '/remind here in 20m Review the agenda');
      await send();
      expect(rpc.mock.calls.filter(([name]) => name === rpcName).length).toBe(1);
      await act(async () => { port.reply!(); });
      await type(input(), 'Next');
      await act(async () => { finish(); });
      expect(input().value === 'Next').toBe(true);
      getExposed(screen!.container, language === 'es' ? 'Cancelar respuesta' : 'Cancel reply');
      expect(posts().length).toBe(0);
      if (kind === 'reply') expect(screen!.container.textContent?.split('Submitted').length).toBe(2);
      else expect(screen!.container.textContent?.includes(language === 'es' ? 'Se le recordará al equipo de este canal' : "This channel's staff will be reminded")).toBe(true);
    });
  });

  it('settles a confirmed insert across resume without offering a duplicate post', async () => {
    await open();
    const finish = delayPostAcknowledgement();
    await type(field(), 'Confirmed exactly once');
    await press(getExposed(screen!.container, 'Send message'));
    expect(backend.writes.filter((entry) => entry.table === 'chapter_thread_posts')).toHaveLength(1);
    port.app = await boot();
    await screen!.rerender(h(ChannelScreen));
    await until(() => expect(field().value).toBe('Confirmed exactly once'));
    expect(getExposed(screen!.container, 'Send message').getAttribute('aria-disabled')).toBe('true');
    await act(async () => { finish(); });
    expect(field().value).toBe('');
    expect(screen!.container.textContent).not.toContain('Your message could not be sent securely');
    await press(getExposed(screen!.container, 'Send message'));
    expect(backend.writes.filter((entry) => entry.table === 'chapter_thread_posts')).toHaveLength(1);
  });

  it.each<'failed' | 'unconfirmed'>(['failed', 'unconfirmed'])('keeps the draft when the real insert is %s across resume', async (outcome) => {
    await open();
    const finish = delayPostAcknowledgement(outcome);
    await type(field(), 'Unconfirmed post stays');
    await press(getExposed(screen!.container, 'Send message'));
    port.app = await boot();
    await screen!.rerender(h(ChannelScreen));
    await until(() => { field(); });
    await act(async () => { finish(); });
    expect(field().value).toBe('Unconfirmed post stays');
    expect(screen!.container.textContent).toContain('You can send it again. If it already arrived, it is not sent twice.');
    expect(backend.writes.filter((entry) => entry.table === 'chapter_thread_posts')).toHaveLength(0);
  });

  it.each(['missing', '42501', 'PGRST301', 'PGRST303', '401', '403', 'PGRST303+403', 'nested-PGRST303', 'nested-403'])('keeps the message policy and distinguishes settings retirement (%s)', async (decision) => {
    await open();
    const key = resumeDraftKey(port.app as Parameters<typeof resumeDraftKey>[0], 'channelSettings', 'thread-a')!;
    const sendKey = resumeDraftKey(port.app as Parameters<typeof resumeDraftKey>[0], 'channelSettingSend', 'thread-a')!;
    writeResumeDraft(key, { keyword: 'Retire this keyword', duration: '1h' });
    const pending = writeResumeDraft(sendKey, { failed: false, saved: null }, true)!;
    await type(field(), 'Retire the old reply');
    await press(getExposed(screen!.container, 'Mention Ana'));
    await act(async () => { port.reply!(); });
    await type(field(), 'Retire the old reply to @Ana Vale');
    const spaces = backend.rows.chapter_spaces ?? [];
    const actor = await boot();
    if (decision === 'missing') backend.rows.chapter_spaces = [];
    else {
      const refusal = Object.assign(new Error('Read refused'), decision === 'PGRST303+403' ? { code: 'PGRST303', status: 403 }
        : decision === 'nested-PGRST303' ? { error: { code: 'PGRST303' }, status: 401 }
          : decision === 'nested-403' ? { error: { code: 'PGRST303' }, status: 403 }
            : /^\d{3}$/.test(decision) ? { status: Number(decision) } : { code: decision });
      port.client = { ...backend.client, auth: { getSession: async () => { throw refusal; } } };
    }
    port.app = actor;
    await screen!.rerender(h(ChannelScreen));
    await until(() => {
      expect(liveChannelStore.status()).toBe(decision === 'missing' || decision === '42501' ? 'ready' : 'error');
      expect(screen!.container.querySelector('input')).toBeNull();
    });
    const retireSettings = ['missing', '42501', '403', 'PGRST303+403', 'nested-403'].includes(decision);
    expect(liveChannelStore.authoritativeReadRefused()).toBe(decision !== 'missing' && retireSettings);
    backend.rows.chapter_spaces = spaces;
    port.client = backend.client;
    await act(async () => { await liveChannelStore.refresh(); });
    await until(() => expect(field().value).toBe(''));
    expect(liveChannelStore.authoritativeReadRefused()).toBe(false);
    // #16117: not back in the field, and not lost without a word either.
    expect(screen!.container.textContent).toContain('Your message was not sent. You can copy it from here:Retire the old reply to @Ana Vale');
    if (retireSettings) expect(readResumeDraft(key)).toBeNull();
    else expect(readResumeDraft(key)?.value.keyword).toBe('Retire this keyword');
    expect(resumeDraftIsCurrent(pending)).toBe(!retireSettings);
    expect(screen!.container.textContent).not.toContain('Cancel reply');
    // Merely typing the same name must not resurrect the retired picked ID.
    await type(field(), 'New text naming @Ana Vale');
    await press(getExposed(screen!.container, 'Send message'));
    const post = backend.writes.find((entry) => entry.table === 'chapter_thread_posts')?.row;
    expect(post?.body).toBe('New text naming @Ana Vale');
    expect(post?.mentioned_user_ids ?? []).toEqual([]);
    expect(post?.parent_post_id).toBeUndefined();
  });

  it('keeps a concealed draft through a transient failed channel read', async () => {
    await open();
    await type(field(), 'Keep through a network outage');
    const actor = await boot();
    port.client = { ...backend.client, auth: { getSession: async () => { throw new TypeError('Network unavailable'); } } };
    port.app = actor;
    await screen!.rerender(h(ChannelScreen));
    await until(() => expect(liveChannelStore.status()).toBe('error'));
    expect(screen!.container.querySelector('input')).toBeNull();
    port.client = backend.client;
    await act(async () => { await liveChannelStore.refresh(); });
    await until(() => expect(field().value).toBe('Keep through a network outage'));
  });

  it.each([false, true])('retires the pending continuation after a missing channel (failed=%s)', async (failed) => {
    await open();
    const finish = delayPostAcknowledgement(failed ? 'failed' : 'confirmed');
    await type(field(), 'Old pending post');
    await press(getExposed(screen!.container, 'Send message'));
    const spaces = backend.rows.chapter_spaces ?? [];
    const actor = await boot();
    backend.rows.chapter_spaces = [];
    port.app = actor;
    await screen!.rerender(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain('Channel not available'));
    backend.rows.chapter_spaces = spaces;
    await act(async () => { await liveChannelStore.refresh(); });
    await until(() => expect(field().value).toBe(''));
    await type(field(), 'New owner after restored access');
    expect(getExposed(screen!.container, 'Send message').getAttribute('aria-disabled')).toBeNull();
    await act(async () => { finish(); });
    expect(field().value).toBe('New owner after restored access');
    expect(screen!.container.textContent).not.toContain('Your message could not be sent securely');
  });

  it.each(['account', 'channel'])('ignores a real confirmed acknowledgement after the %s changes', async (change) => {
    await open();
    const finish = delayPostAcknowledgement();
    await type(field(), 'Old owner confirmed post');
    await press(getExposed(screen!.container, 'Send message'));
    const actor = await boot();
    if (change === 'account') {
      backend = createChannelBackend({ chapter_spaces: backend.rows.chapter_spaces ?? [], chapter_threads: backend.rows.chapter_threads ?? [] }, 'member-b');
      port.app = { ...actor, session: { user: { id: 'member-b' } }, dashboard: { member: { id: 'member-b', chapterID: 'chapter-a', language: 'en' } } };
    } else {
      backend.rows.chapter_threads!.push({ id: 'thread-b', space_id: 'space-a', title: 'Another thread', status: 'open' });
      backend.rows.chapter_thread_posts = [];
      port.params = { id: 'thread-b' };
      port.app = actor;
    }
    port.client = backend.client;
    await screen!.rerender(h(ChannelScreen));
    const nextField = () => getExposed(screen!.container, change === 'account' ? 'Message Campaign chat' : 'Message Another thread') as HTMLInputElement;
    await until(() => expect(nextField().value).toBe(''));
    await type(nextField(), 'Replacement owner draft');
    const cacheVersion = liveChannelStore.getVersion();
    await act(async () => { finish(); });
    expect(nextField().value).toBe('Replacement owner draft');
    expect(liveChannelStore.getVersion()).toBe(cacheVersion);
    expect(liveChannelStore.channels().flatMap((channel) => channel.messages).some((message) => message.body === 'Old owner confirmed post')).toBe(false);
  });

  it('holds text and structured mentions without sending, until fresh campaign access loads', async () => {
    await open();
    await type(field(), 'Unfinished post');
    await press(getExposed(screen!.container, 'Mention Ana'));
    const draft = field().value;
    const actor = await boot();
    let allow!: () => void;
    const permission = new Promise<void>((resolve) => { allow = resolve; });
    port.client = { ...backend.client, auth: { getSession: async () => { await permission; return backend.client.auth.getSession(); } } };
    port.app = actor;
    await screen!.rerender(h(ChannelScreen));
    expect(screen!.container.querySelector('input')).toBeNull();
    expect(screen!.container.textContent).not.toContain('Protected channel history');
    await act(async () => { allow(); });
    await until(() => expect(field().value).toBe(draft));
    expect(backend.writes.filter((entry) => entry.table === 'chapter_thread_posts')).toHaveLength(0);
    await press(getExposed(screen!.container, 'Send message'));
    await until(() => expect(backend.writes.find((entry) => entry.table === 'chapter_thread_posts')?.row).toMatchObject({ body: draft.trim(), mentioned_user_ids: ['ana'] }));
  });

  it('keeps the chosen reply with the draft', async () => {
    await open();
    await act(async () => { port.reply!(); });
    await type(field(), 'Unfinished channel reply');
    port.app = await boot();
    await screen!.rerender(h(ChannelScreen));
    await until(() => expect(field().value).toBe('Unfinished channel reply'));
    getExposed(screen!.container, 'Cancel reply');
  });

  it.each([
    [0, '', 'Failed to fetch'],
    [429, '', 'Too Many Requests'],
    [503, 'PGRST000', 'Database unavailable'],
  ])('names a failed reply source read (HTTP %s) and restores the draft on retry', async (status, code, message) => {
    await open();
    await act(async () => { port.reply!(); });
    await type(field(), 'Unfinished channel reply');
    const actor = await boot();
    const spanish = os === 'android';
    let readSucceeds = false;
    const rpc = vi.fn(async (name: string) => name === 'get_connected_workflow_context'
      ? readSucceeds ? { data: { available: true }, error: null } : { status, data: null, error: { code, message } }
      : backend.client.rpc());
    port.client = { ...backend.client, rpc };
    port.app = { ...actor, memberLanguage: spanish ? 'es' : 'en' };
    await screen!.rerender(h(ChannelScreen));
    const text = () => screen!.container.textContent;
    const retry = spanish ? 'Reintentar' : 'Try again';
    await until(() => { getExposed(screen!.container, retry); });
    expect(text()).toContain(spanish ? 'No se pudo cargar el mensaje seleccionado' : 'Selected message could not load');
    expect(text()).toContain(spanish ? 'Inténtalo de nuevo para comprobar el mensaje original antes de responder.' : 'Try again to check the original message before replying.');
    // #12797 (#13527): a failed reply check is the plain message with
    // its Try again, never the loading form's spinner.
    expect(screen!.container.querySelector('[role="progressbar"]')).toBeNull();
    expect(text()).not.toContain(spanish ? 'Este mensaje se eliminó o tu acceso cambió.' : 'This message was removed or your access changed.');
    expect(screen!.container.querySelector('input')).toBeNull();
    expect(text()).not.toContain('Protected channel history');
    const sourceReads = () => rpc.mock.calls.filter(([name]) => name === 'get_connected_workflow_context').length;
    const readsBeforeRetry = sourceReads();
    expect(rpc).toHaveBeenCalledWith('get_connected_workflow_context', expect.objectContaining({
      p_kind: 'channel_post', p_id: '9b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10',
    }));

    readSucceeds = true;
    await press(getExposed(screen!.container, retry));
    await until(() => expect(screen!.container.querySelector<HTMLInputElement>('input')?.value).toBe('Unfinished channel reply'));
    getExposed(screen!.container, spanish ? 'Cancelar respuesta' : 'Cancel reply');
    expect(sourceReads()).toBeGreaterThan(readsBeforeRetry);
    expect(rpc.mock.calls.some(([name]) => name === 'reply_to_member_message')).toBe(false);
    expect(backend.writes).toHaveLength(0);
  });

  it.each(['removed', 'refused'])('retires the held reply when its source is %s, keeping its text to copy and channel settings (#15043)', async (decision) => {
    await open();
    const key = resumeDraftKey(port.app as Parameters<typeof resumeDraftKey>[0], 'channelSettings', 'thread-a')!;
    const sendKey = resumeDraftKey(port.app as Parameters<typeof resumeDraftKey>[0], 'channelSettingSend', 'thread-a')!;
    writeResumeDraft(key, { keyword: 'Unfinished channel keyword', duration: '8h' });
    const pending = writeResumeDraft(sendKey, { failed: false, saved: null }, true)!;
    await act(async () => { port.reply!(); });
    await type(field(), 'Draft for a removed channel post');
    const actor = await boot();
    backend.rows.chapter_thread_posts = [];
    port.client = { ...backend.client, rpc: (name: string) => name === 'get_connected_workflow_context'
      ? Promise.resolve(decision === 'removed' ? { data: { available: false }, error: null } : { data: null, error: { code: '42501' } }) : backend.client.rpc() };
    port.app = actor;
    await screen!.rerender(h(ChannelScreen));
    await until(() => expect(field().value).toBe(''));
    expect(screen!.container.textContent).toContain('Campaign chat');
    expect(screen!.container.textContent).not.toContain('Cancel reply');
    // #15043: the reply's text stays readable and copyable, never as a new post.
    expect(screen!.container.textContent).toContain('The post you were replying to is no longer available, so your reply was not sent. Your text is kept here to copy.');
    expect(screen!.container.textContent).not.toContain('You can no longer write in this conversation.');
    expect(screen!.container.querySelector('[data-testid="channel-kept-reply"] [data-selectable="true"]')?.textContent).toBe('Draft for a removed channel post');
    await press(getExposed(screen!.container, 'Dismiss'));
    expect(screen!.container.textContent).not.toContain('Draft for a removed channel post');
    expect(readResumeDraft(key)?.value).toEqual({ keyword: 'Unfinished channel keyword', duration: '8h' });
    expect(resumeDraftIsCurrent(pending)).toBe(true);
    expect(backend.writes.filter((entry) => entry.table === 'chapter_thread_posts')).toHaveLength(0);
  });

  it.each([true, false])('waits for the linked post access check before showing a held draft (allowed=%s)', async (available) => {
    port.params = { id: 'thread-a', post: '9b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10' };
    port.client = { ...backend.client, rpc: async () => ({ data: { available: true }, error: null }) };
    await open();
    await type(field(), 'Linked post draft');
    const actor = await boot();
    let finish!: (value: { data: { available: boolean }; error: null }) => void;
    const decision = new Promise<{ data: { available: boolean }; error: null }>((resolve) => { finish = resolve; });
    port.client = { ...backend.client, rpc: (name: string) => name === 'get_connected_workflow_context' ? decision : backend.client.rpc() };
    port.app = actor;
    await screen!.rerender(h(ChannelScreen));
    await until(() => expect(liveChannelStore.status()).toBe('ready'));
    expect(screen!.container.querySelector('input')).toBeNull();
    expect(screen!.container.querySelector('header')!.textContent).toBe('Channel');
    expect(screen!.container.textContent).not.toContain('Protected channel history');
    await act(async () => { finish({ data: { available }, error: null }); });
    if (available) await until(() => expect(field().value).toBe('Linked post draft'));
    else {
      expect(screen!.container.querySelector('input')).toBeNull();
      expect(screen!.container.textContent).not.toContain('Linked post draft');
      expect(screen!.container.textContent).not.toContain('Protected channel history');
    }
  });

  it('keeps a pending channel post busy and lands its completion once', async () => {
    await open();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const send = vi.spyOn(liveChannelStore, 'send').mockImplementationOnce(async () => { await pending; return true; });
    await type(field(), 'Send once');
    await press(getExposed(screen!.container, 'Send message'));
    port.app = await boot();
    await screen!.rerender(h(ChannelScreen));
    await until(() => expect(field().value).toBe('Send once'));
    expect(getExposed(screen!.container, 'Send message').getAttribute('aria-disabled')).toBe('true');
    await act(async () => { finish(); });
    expect(field().value).toBe('');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('drops the channel draft and reply after sign-out and a different account, ignoring the pending send', async () => {
    await open();
    let finish!: () => void;
    vi.spyOn(liveChannelStore, 'send').mockImplementationOnce(() => new Promise<boolean>((resolve) => { finish = () => resolve(true); }));
    await type(field(), 'First account only');
    await press(getExposed(screen!.container, 'Send message'));
    port.app = { ...port.app, mode: 'signedOut', session: null, dashboard: null };
    await screen!.rerender(h(ChannelScreen));
    port.app = { ...port.app, mode: 'authenticated', session: { user: { id: 'member-b' } }, dashboard: { member: { id: 'member-b', chapterID: 'chapter-a', language: 'en' } } };
    await act(async () => { liveChannelStore.resetForSession(); });
    await screen!.rerender(h(ChannelScreen));
    await until(() => expect(field().value).toBe(''));
    await type(field(), 'Second account draft');
    await act(async () => { finish(); });
    expect(field().value).toBe('Second account draft');
  });

  it.each<'removed' | 'role changed' | 'campaign changed' | 'organization changed'>(['removed', 'role changed', 'campaign changed', 'organization changed'])('does not restore a draft when %s', async (change) => {
    await open();
    await type(field(), 'No stale draft');
    const actor = await boot();
    if (change === 'removed') backend.rows.chapter_spaces = [];
    port.app = { ...actor,
      ...(change === 'role changed' ? { authorizedRoles: ['steward'] } : {}),
      ...(change === 'campaign changed' ? { dashboard: { member: { chapterID: 'chapter-b' } } } : {}),
      ...(change === 'organization changed' ? { organizationID: 'org-b' } : {}),
    };
    await screen!.rerender(h(ChannelScreen));
    await until(() => {
      expect(liveChannelStore.status()).toBe('ready');
      expect(screen!.container.querySelector<HTMLInputElement>('input')?.value ?? '').toBe('');
    });
    expect(screen!.container.textContent).not.toContain('No stale draft');
  });

  // #17403: a switch made on the website, or one without an answer, changes the chapter of an open page by itself.
  it.each<['en' | 'es', string, string, boolean]>([
    ['en', 'Channel not available', 'What you typed and did not save is erased.', true], ['es', 'Canal no disponible', 'Se borra lo que escribiste y no guardaste.', true],
    ['en', 'Channel not available', 'What you typed and did not save is erased.', false], ['es', 'Canal no disponible', 'Se borra lo que escribiste y no guardaste.', false],
  ])('says that typed words went when the campaign changes under the page (%s, %s, %s, typed %s)', async (language, gone, erased, typed) => {
    port.app = { ...port.app, memberLanguage: language };
    screen = await render(h(ChannelScreen));
    const composer = () => screen!.container.querySelector('input');
    await until(() => expect(composer()).toBeTruthy());
    if (typed) await type(composer()!, 'For this campaign only');
    for (const table of ['chapter_spaces', 'chapter_threads', 'chapter_thread_posts']) backend.rows[table] = [];
    port.app = { ...port.app, dashboard: { member: { id: 'member-a', chapterID: 'chapter-b', language } } };
    await act(async () => { await liveChannelStore.refresh(); });
    await screen.rerender(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain(gone));
    expect(screen.container.textContent!.includes(erased)).toBe(typed);
    expect(screen.container.textContent).not.toContain('For this campaign only');
  });

  it.each<[string, string]>([['missing', 'Selected message unavailable'], ['failed', 'Selected message could not load']])('says so, too, on a channel opened at one message (%s)', async (answer, title) => {
    port.params = { id: 'thread-a', post: '9b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10' };
    const source = vi.spyOn(liveChannelStore, 'hydrateSource').mockResolvedValue(true);
    try {
      screen = await render(h(ChannelScreen));
      const composer = () => screen!.container.querySelector('input');
      await until(() => expect(composer()).toBeTruthy());
      await type(composer()!, 'For this campaign only');
      if (answer === 'missing') source.mockResolvedValue(false); else source.mockRejectedValue(new Error('offline'));
      port.app = { ...port.app, dashboard: { member: { id: 'member-a', chapterID: 'chapter-b', language: 'en' } } };
      await screen.rerender(h(ChannelScreen));
      await until(() => expect(screen!.container.textContent).toContain(title));
      expect(screen.container.textContent).toContain('What you typed and did not save is erased.');
    } finally { source.mockRestore(); }
  });

  it('drops the draft and reply if a different channel opens during booting', async () => {
    await open();
    await act(async () => { port.reply!(); });
    await type(field(), 'Old channel only');
    const actor = await boot();
    backend.rows.chapter_threads!.push({ id: 'thread-b', space_id: 'space-a', title: 'Another thread', status: 'open' });
    port.params = { id: 'thread-b' };
    await screen!.rerender(h(ChannelScreen));
    port.app = actor;
    await screen!.rerender(h(ChannelScreen));
    await until(() => expect((getExposed(screen!.container, 'Message Another thread') as HTMLInputElement).value).toBe(''));
    expect(screen!.container.textContent).not.toContain('Cancel reply');
    expect(screen!.container.textContent).not.toContain('Old channel only');
  });
});

// Back closes the screen: half-written words wait for the person's return
// (src/lib/leftWords.ts has the rules every conversation shares).
describe.each<'ios' | 'android'>(['ios', 'android'])('a half-written channel message after Back on %s', (os) => {
  const words = 'I can bring the';
  const back = async () => { await screen!.unmount(); screen = null; };
  const enter = async () => { screen = await render(h(ChannelScreen)); await until(() => { field(); }); };
  const answered = 'Replying to Ana Vale';
  beforeEach(() => { setPlatform(os); });

  it('is in the field again with the people it mentions, and gone for another person', async () => {
    const write = vi.spyOn(liveChannelStore, 'send').mockResolvedValue(true);
    await enter();
    await press(getExposed(screen!.container, 'Mention someone'));
    await press(getExposed(screen!.container, 'Mention Ana'));
    const typed = `${field().value}${words}`;
    await type(field(), typed);
    await back(); await enter();
    expect(field().value).toBe(typed);
    await press(getExposed(screen!.container, 'Send message'));
    await until(() => expect(field().value).toBe(''));
    expect(write.mock.calls[0]![5]).toEqual(['ana']);
    await type(field(), words);
    await back();
    const actor = port.app;
    port.app = { ...actor, session: { user: { id: 'member-b' } } };
    await enter();
    expect(field().value).toBe('');
    await back();
    port.app = actor;
    await enter();
    expect(field().value).toBe('');
  });

  it('still answers its post, and is shown to copy once that post is gone', async () => {
    await enter();
    await act(async () => { port.reply!(); });
    await type(field(), words);
    await back(); await enter();
    expect(field().value).toBe(words);
    expect(screen!.container.textContent).toContain(answered);
    await back();
    port.client = { ...backend.client, rpc: (name: string) => name === 'get_connected_workflow_context' ? Promise.resolve({ data: { available: true, state: 'removed' }, error: null }) : backend.client.rpc() };
    await enter();
    for (let visit = 0; visit < 2; visit += 1) {
      expect(field().value).toBe('');
      expect(screen!.container.textContent).not.toContain(answered);
      expect(screen!.container.textContent).toContain('The post you were replying to is no longer available, so your reply was not sent. Your text is kept here to copy.');
      expect(screen!.container.textContent).toContain(words);
      await back(); await enter();
    }
  });

  it('never locks its channel when the answered post cannot be checked', async () => {
    await enter();
    await act(async () => { port.reply!(); });
    await type(field(), words);
    await back();
    port.client = { ...backend.client, rpc: (name: string) => name === 'get_connected_workflow_context' ? Promise.resolve({ data: null, error: { message: 'unavailable' }, status: 503 }) : backend.client.rpc() };
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain('Selected message could not load'));
    await press(getExposed(screen!.container, 'Open the channel'));
    expect(screen!.container.textContent).toContain('Protected channel history');
    expect(screen!.container.textContent).toContain(`Your message was not sent. You can copy it from here:${words}`);
    expect(field().value).toBe('');
    // A new post takes the field; the reply stays to copy.
    await type(field(), 'Another matter');
    await back(); await enter();
    expect(field().value).toBe('Another matter');
    expect(screen!.container.textContent).not.toContain(answered);
    expect(screen!.container.textContent).toContain(words);
    // Copied and sent, it does not wait any longer.
    vi.spyOn(liveChannelStore, 'send').mockResolvedValue(true);
    await type(field(), words);
    await press(getExposed(screen!.container, 'Send message'));
    await until(() => expect(field().value).toBe(''));
    expect(screen!.container.textContent).not.toContain('Your message was not sent');
    await back(); await enter();
    expect(field().value).toBe('');
  });

  it('keeps being a new post in a screen below that had begun a reply', async () => {
    const pages = (above: boolean) => h('div', null, h(ChannelScreen, { key: 'below' }), above ? h('section', null, h(ChannelScreen, { key: 'above' })) : null);
    const inputs = () => [...screen!.container.querySelectorAll('input')];
    screen = await render(pages(false));
    await until(() => { field(); });
    await act(async () => { port.reply!(); });
    expect(screen.container.textContent).toContain(answered);
    await screen.rerender(pages(true));
    await until(() => expect(inputs()).toHaveLength(2));
    await type(inputs()[1]!, words);
    await screen.rerender(pages(false));
    await until(() => expect(field().value).toBe(words));
    expect(screen.container.textContent).not.toContain(answered);
  });

  it('stays through a link to a removed post and through a refused channel read', async () => {
    await enter();
    await type(field(), words);
    await back();
    port.params = { id: 'thread-a', post: '11111111-7f41-4c39-9a52-1f3e8d7c6b10' };
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain('Selected message unavailable'));
    await back();
    port.params = { id: 'thread-a' };
    const refused = vi.spyOn(liveChannelStore, 'readRefused').mockReturnValue(true);
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain('Channel not available'));
    expect(screen!.container.textContent).not.toContain(words);
    refused.mockRestore();
    await act(async () => { await liveChannelStore.refresh(); });
    await until(() => expect(`${field().value} ${screen!.container.textContent}`).toContain(words));
    await back(); await enter();
    expect(field().value).toBe(words);
  });

  it('is shown to copy when the thread was closed meanwhile', async () => {
    await enter();
    await type(field(), words);
    await back();
    backend.rows.chapter_threads![0]!.status = 'closed';
    await act(async () => { await liveChannelStore.refresh(); });
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain(words));
    expect(screen!.container.querySelector('input')).toBeNull();
    await press(getExposed(screen!.container, 'Dismiss'));
    expect(screen!.container.textContent).not.toContain(words);
  });

  it('answers the post the person taps in Threads, and the channel keeps its own words', async () => {
    port.params = { id: 'thread-a', post: '9b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10', thread: '1' } as typeof port.params;
    await enter();
    await type(field(), words);
    await back();
    port.params = { ...port.params, reply: '1' } as typeof port.params;
    await enter();
    expect(field().value).toBe(words);
    expect(screen!.container.textContent).toContain(answered);
    await back();
    port.params = { id: 'thread-a' };
    await enter();
    expect(field().value).toBe('');
  });

  it.each<[string, boolean, string | null, string]>([['sent', true, null, ''], ['sent without an answer', false, null, words], ['refused', false, '42501', words]])('after it was %s', async (_state, saved, code, left) => {
    await enter();
    if (!saved) {
      const from = backend.client.from;
      port.client = { ...(port.client as object), from: (table: string) => {
        const query = from(table);
        if (table === 'chapter_thread_posts') Object.assign(query, { insert: () => ({ select: () => ({ single: async () => {
          if (!code) throw new TypeError('Network request failed');
          return { data: null, error: { code, message: 'refused' }, status: 403 };
        } }) }) });
        return query;
      } };
    }
    await type(field(), words);
    await press(getExposed(screen!.container, 'Send message'));
    await until(() => expect(getExposed(screen!.container, 'Send message').getAttribute('aria-busy')).not.toBe('true'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await back(); await enter();
    expect(field().value).toBe(left);
  });

  // #16277: two hidden posts join as a copy-only list, never returning into the
  // field under the later post's reply target, and sending one removes only it.
  it('keeps joined hidden posts copy-only without restoring them into the field, and sending one removes only that one', async () => {
    const first = 'First unsent reply';
    const second = 'Second unsent reply';
    const failReplyCheck = () => {
      port.client = { ...backend.client, rpc: (name: string) => name === 'get_connected_workflow_context'
        ? Promise.resolve({ data: null, error: { message: 'unavailable' }, status: 503 }) : backend.client.rpc() };
    };
    await enter();
    await act(async () => { port.reply!(); });
    await type(field(), first);
    await back();
    failReplyCheck();
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain('Selected message could not load'));
    await press(getExposed(screen!.container, 'Open the channel'));
    expect(screen!.container.textContent).toContain(first);
    // A second reply fails the same check and joins the copy list.
    await act(async () => { port.reply!(); });
    await type(field(), second);
    await back();
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain('Selected message could not load'));
    await press(getExposed(screen!.container, 'Open the channel'));
    expect(screen!.container.textContent).toContain(first);
    expect(screen!.container.textContent).toContain(second);
    // Reopening with an empty field must NOT put the joined text into the field or restore the reply target.
    port.client = { ...backend.client, rpc: (name: string) => name === 'get_connected_workflow_context' ? Promise.resolve({ data: { available: true }, error: null }) : backend.client.rpc() };
    await back(); await enter();
    expect(field().value).toBe('');
    expect(screen!.container.textContent).not.toContain(answered);
    const kept = screen!.container.querySelector('[data-testid="channel-kept-post"]');
    expect(kept?.textContent).toContain(first);
    expect(kept?.textContent).toContain(second);
    // Sending the first removes only the first; the second stays to copy.
    vi.spyOn(liveChannelStore, 'send').mockResolvedValue(true);
    await type(field(), first);
    await press(getExposed(screen!.container, 'Send message'));
    await until(() => expect(field().value).toBe(''));
    expect(screen!.container.querySelector('[data-testid="channel-kept-post"]')?.textContent).not.toContain(first);
    expect(screen!.container.querySelector('[data-testid="channel-kept-post"]')?.textContent).toContain(second);
    // Still copy-only after Back, never pushed back into the field.
    await back(); await enter();
    expect(field().value).toBe('');
    expect(screen!.container.querySelector('[data-testid="channel-kept-post"]')?.textContent).toContain(second);
    // Sending the second clears the copy box.
    await type(field(), second);
    await press(getExposed(screen!.container, 'Send message'));
    await until(() => expect(field().value).toBe(''));
    expect(screen!.container.querySelector('[data-testid="channel-kept-post"]')).toBeNull();
  });

  // #16277: copied words whose send lost its answer or was in flight at Back do
  // not return as unsent; a definite refusal still keeps the error and text.
  it.each<'lost-answer' | 'back-in-flight' | 'refused'>(['lost-answer', 'back-in-flight', 'refused'])('handles copied hidden words after send outcome %s', async (outcome) => {
    await enter();
    await act(async () => { port.reply!(); });
    await type(field(), words);
    await back();
    port.client = { ...backend.client, rpc: (name: string) => name === 'get_connected_workflow_context'
      ? Promise.resolve({ data: null, error: { message: 'unavailable' }, status: 503 }) : backend.client.rpc() };
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain('Selected message could not load'));
    await press(getExposed(screen!.container, 'Open the channel'));
    expect(screen!.container.textContent).toContain(words);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const from = backend.client.from;
    port.client = { ...backend.client, rpc: () => Promise.resolve({ data: { available: true }, error: null }), from: (table: string) => {
      const query = from(table);
      if (table === 'chapter_thread_posts') Object.assign(query, { insert: () => ({ select: () => ({ single: async () => {
        if (outcome === 'back-in-flight') { await pending; return { data: null, error: null }; }
        if (outcome === 'lost-answer') throw new TypeError('Network request failed');
        return { data: null, error: { code: '42501', message: 'refused' }, status: 403 };
      } }) }) });
      return query;
    } };
    await type(field(), words);
    await press(getExposed(screen!.container, 'Send message'));
    if (outcome === 'back-in-flight') {
      await back(); await enter();
      expect(field().value).toBe('');
      expect(screen!.container.querySelector('[data-testid="channel-kept-post"]')).toBeNull();
      await act(async () => { release(); });
      return;
    }
    await until(() => expect(screen!.container.textContent).toContain(outcome === 'lost-answer' ? 'We could not confirm that your message arrived. You can send it again.' : 'Your message could not be sent securely.'));
    await back(); await enter();
    if (outcome === 'lost-answer') {
      expect(field().value).toBe(words);
      expect(screen!.container.querySelector('[data-testid="channel-kept-post"]')).toBeNull();
    } else {
      expect(field().value).toBe(words);
    }
  });

  // Hiding the same short text under a different target
  // keeps one copy-only entry instead of restoring it under the earlier post.
  it('marks identical text copy-only when hidden again under a different reply target', async () => {
    const shortReply = 'Yes';
    const failReplyCheck = () => {
      port.client = { ...backend.client, rpc: (name: string) => name === 'get_connected_workflow_context'
        ? Promise.resolve({ data: null, error: { message: 'unavailable' }, status: 503 }) : backend.client.rpc() };
    };
    await enter();
    await act(async () => { port.reply!(); });
    await type(field(), shortReply);
    await back();
    failReplyCheck();
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain('Selected message could not load'));
    await press(getExposed(screen!.container, 'Open the channel'));
    expect(screen!.container.querySelector('[data-testid="channel-kept-post"]')?.textContent).toContain(shortReply);
    // Now type the same short text as a top-level post (different replyTo: null) and hit a refused channel read.
    await type(field(), shortReply);
    const refused = vi.spyOn(liveChannelStore, 'readRefused').mockReturnValue(true);
    await act(async () => { await liveChannelStore.refresh(); });
    await until(() => expect(screen!.container.textContent).toContain('Channel not available'));
    refused.mockRestore();
    port.client = { ...backend.client, rpc: (name: string) => name === 'get_connected_workflow_context' ? Promise.resolve({ data: { available: true }, error: null }) : backend.client.rpc() };
    await back(); await enter();
    expect(field().value).toBe('');
    expect(screen!.container.textContent).not.toContain(answered);
    expect(screen!.container.querySelector('[data-testid="channel-kept-post"]')?.textContent).toContain(shortReply);
  });

  // Clearing the field while a send is still in flight does not
  // delete the copy box before the server settles; a 42501 refusal keeps it recoverable.
  it('keeps the copy box when the field is emptied during an in-flight send that is then refused', async () => {
    await enter();
    await act(async () => { port.reply!(); });
    await type(field(), words);
    await back();
    port.client = { ...backend.client, rpc: (name: string) => name === 'get_connected_workflow_context'
      ? Promise.resolve({ data: null, error: { message: 'unavailable' }, status: 503 }) : backend.client.rpc() };
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain('Selected message could not load'));
    await press(getExposed(screen!.container, 'Open the channel'));
    let rejectInsert!: () => void;
    const pending = new Promise<void>((resolve) => { rejectInsert = resolve; });
    const from = backend.client.from;
    port.client = { ...backend.client, rpc: () => Promise.resolve({ data: { available: true }, error: null }), from: (table: string) => {
      const query = from(table);
      if (table === 'chapter_thread_posts') Object.assign(query, { insert: () => ({ select: () => ({ single: async () => {
        await pending;
        return { data: null, error: { code: '42501', message: 'refused' }, status: 403 };
      } }) }) });
      return query;
    } };
    await type(field(), words);
    await press(getExposed(screen!.container, 'Send message'));
    // Clear the composer while the insert is still in flight.
    await type(field(), '');
    await act(async () => { rejectInsert(); });
    await until(() => expect(screen!.container.textContent).toContain('Your message could not be sent securely.'));
    expect(screen!.container.querySelector('[data-testid="channel-kept-post"]')?.textContent).toContain(words);
  });

  // #16345: a confirmed send releases its matching hidden copy even
  // when a mid-flight refusal bumped routeVersion and cleared the composer.
  it('releases the hidden copy when an in-flight send confirms after a mid-flight channel refusal', async () => {
    await enter();
    await act(async () => { port.reply!(); });
    await type(field(), words);
    await back();
    port.client = { ...backend.client, rpc: (name: string) => name === 'get_connected_workflow_context'
      ? Promise.resolve({ data: null, error: { message: 'unavailable' }, status: 503 }) : backend.client.rpc() };
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain('Selected message could not load'));
    await press(getExposed(screen!.container, 'Open the channel'));
    expect(screen!.container.querySelector('[data-testid="channel-kept-post"]')?.textContent).toContain(words);
    let resolveInsert!: () => void;
    const pending = new Promise<void>((resolve) => { resolveInsert = resolve; });
    const from = backend.client.from;
    port.client = { ...backend.client, rpc: () => Promise.resolve({ data: { available: true }, error: null }), from: (table: string) => {
      const query = from(table);
      if (table === 'chapter_thread_posts') Object.assign(query, { insert: () => ({ select: () => ({ single: async () => {
        await pending;
        return { data: { id: 'post-confirmed', channel_id: 'thread-a', author_name: 'Worker', author_initials: 'MA', body: words, created_at: '2026-12-25T15:00:00Z' }, error: null };
      } }) }) });
      return query;
    } };
    await type(field(), words);
    await press(getExposed(screen!.container, 'Send message'));
    // While insert is pending, a refused channel read runs retireAuthoring (bumps routeVersion, clears draft).
    const refused = vi.spyOn(liveChannelStore, 'readRefused').mockReturnValue(true);
    await act(async () => { await liveChannelStore.refresh(); });
    await until(() => expect(screen!.container.textContent).toContain('Channel not available'));
    refused.mockRestore();
    // Now the insert confirms.
    await act(async () => { resolveInsert(); });
    await back(); await enter();
    expect(field().value).toBe('');
    expect(screen!.container.querySelector('[data-testid="channel-kept-post"]')).toBeNull();
  });

  it('keeps the key of a reply when an earlier post was refused its id', async () => {
    await enter();
    const keys: unknown[] = [];
    port.client = { ...backend.client, from: (table: string) => {
      const query = backend.client.from(table);
      if (table !== 'chapter_thread_posts') return query;
      const insert = query.insert;
      query.insert = (row) => { insert(row); query.single = async () => ({ data: null, error: { code: '23505', message: 'taken' }, status: 409 }) as never; return query; };
      query.maybeSingle = async () => ({ data: null, error: null }) as never;
      return query;
    }, rpc: async (name: string, args: Record<string, unknown>) => {
      if (name !== 'reply_to_member_message') return backend.client.rpc();
      keys.push(args.p_operation_id);
      return { data: null, error: { code: '', message: 'TypeError: Network request failed' }, status: 0 };
    } };
    await type(field(), 'A post');
    await press(getExposed(screen!.container, 'Send message'));
    await type(field(), '');
    await act(async () => { port.reply!(); });
    await type(field(), 'Yes');
    for (let n = 0; n < 2; n += 1) await press(getExposed(screen!.container, 'Send message'));
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  // #16468: a reply sent again after a lost answer, or after a gateway's, is the same reply.
  it.each([
    [0, { code: '', message: 'TypeError: Network request failed' }], [502, { message: '<html>Bad gateway</html>' }], [504, { message: '<html>Gateway time-out</html>' }],
  ])('sends a reply again under its first key after status %i, and the same words later under a new one', async (status, error) => {
    await enter();
    const keys: unknown[] = [];
    port.client = { ...backend.client, rpc: async (name: string, args: Record<string, unknown>) => {
      if (name !== 'reply_to_member_message') return backend.client.rpc();
      keys.push(args.p_operation_id);
      if (keys.length !== 2) return { data: null, error: { ...error }, status };
      return { error: null, data: { id: 'reply-1', body: 'Submitted', author_name: 'Worker', author_initials: 'ME', created_at: '2026-11-19T13:00:00Z', parent_post_id: args.p_message_id } };
    } };
    const send = async () => { await press(getExposed(screen!.container, 'Send message')); };
    await act(async () => { port.reply!(); });
    await type(field(), 'Submitted');
    await send();
    expect(field().value).toBe('Submitted');
    expect(screen!.container.textContent).toContain('We could not confirm that your message arrived. You can send it again.');
    await send();
    expect(field().value).toBe('');
    await act(async () => { port.reply!(); });
    await type(field(), 'Submitted');
    await send();
    expect(keys).toHaveLength(3);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[2]).not.toBe(keys[0]);
  });

  // Record 17151: a post whose answer never came is not gone with the channel.
  const posted = () => backend.writes.filter((entry) => entry.table === 'chapter_thread_posts');
  const inserts: Record<string, unknown>[] = [];
  /** The next post never reaches the server; what it was is kept in `inserts`. */
  const dropNextPost = (fail: () => unknown = () => { throw new TypeError('Network request failed'); }, wait: Promise<void> = Promise.resolve()) => {
    inserts.length = 0;
    const client = port.client as { from: (table: string) => Record<string, unknown> };
    let first = true;
    port.client = { ...client, from: (table: string) => {
      const query = client.from(table);
      if (table !== 'chapter_thread_posts') return query;
      const insert = query.insert as (row: Record<string, unknown>) => unknown;
      return Object.assign(query, { insert: (row: Record<string, unknown>) => {
        inserts.push(row);
        if (!first) return insert(row);
        first = false;
        return { select: () => ({ single: async () => { await wait; return fail(); } }) };
      } });
    } };
  };
  const tap = async (label: string) => { await press(getExposed(screen!.container, label)); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
  const sendIt = async (label = 'Send message') => {
    await type(field(), words);
    await tap(label);
    await until(() => expect(getExposed(screen!.container, label).getAttribute('aria-busy')).not.toBe('true'));
  };

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'We could not confirm that your message arrived. You can send it again.', 'Retry', 'Discard'], ['es', 'No pudimos confirmar que tu mensaje llegó. Puedes enviarlo de nuevo.', 'Reintentar', 'Descartar'],
  ])('is there again, not confirmed, when it was never answered, and Retry posts it once under its id (%s)', async (language, line, retry, discard) => {
    port.app.memberLanguage = language;
    const box = () => screen!.container.querySelector('input')!;
    const open = async () => { screen = await render(h(ChannelScreen)); await until(() => expect(box()).toBeTruthy()); };
    dropNextPost();
    await open();
    await type(box(), words);
    await tap(language === 'es' ? 'Enviar mensaje' : 'Send message');
    await until(() => expect(screen!.container.textContent).toContain(line));
    await back(); await open();
    await until(() => expect(box().value).toBe(words));
    expect(screen!.container.textContent).toContain(line);
    getExposed(screen!.container, discard);
    await tap(retry);
    await until(() => expect(box().value).toBe(''));
    expect(posted()).toHaveLength(1);
    expect(inserts).toHaveLength(2);
    expect(inserts[1]!.id).toBe(inserts[0]!.id);
    await back(); await open();
    expect(box().value).toBe('');
    expect(screen!.container.textContent).not.toContain(line);
  });

  it('keeps the people it mentions, and is the same post', async () => {
    dropNextPost();
    await enter();
    await press(getExposed(screen!.container, 'Mention someone'));
    await press(getExposed(screen!.container, 'Mention Ana'));
    await type(field(), `${field().value}${words}`);
    await tap('Send message');
    await back(); await enter();
    await until(() => expect(field().value).toContain(words));
    const write = vi.spyOn(liveChannelStore, 'send');
    await tap('Retry');
    expect(write.mock.calls[0]![5]).toEqual(['ana']);
    await until(() => expect(inserts).toHaveLength(2));
    expect(inserts[1]!.id).toBe(inserts[0]!.id);
  });

  it('ends without a word when the channel already shows it', async () => {
    dropNextPost();
    await enter();
    await sendIt();
    await back();
    backend.rows.chapter_thread_posts!.push({ id: inserts[0]!.id, thread_id: 'thread-a', author_id: 'member-a', body: words, author_name: 'Marcus Webb', author_initials: 'MW', created_at: '2026-11-19T12:30:00Z' });
    await act(async () => { await liveChannelStore.refresh(); });
    await enter();
    expect(field().value).toBe('');
    expect(screen!.container.textContent).not.toContain('could not confirm');
  });

  it('ends with Discard, and never shows to another person', async () => {
    dropNextPost();
    await enter(); await sendIt(); await back(); await enter();
    await until(() => expect(field().value).toBe(words));
    await tap('Discard');
    await back(); await enter();
    expect(field().value).toBe('');
    dropNextPost();
    await sendIt(); await back();
    port.app = { ...port.app, session: { user: { id: 'member-b' } } };
    await enter();
    expect(field().value).toBe('');
    expect(screen!.container.textContent).not.toContain(words);
  });

  it('is kept to copy when the topic was closed meanwhile', async () => {
    dropNextPost();
    await enter(); await sendIt(); await back();
    backend.rows.chapter_threads![0]!.status = 'closed';
    await act(async () => { await liveChannelStore.refresh(); });
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain(words));
    expect(screen!.container.querySelector('input')).toBeNull();
    expect(screen!.container.textContent).toContain('We couldn’t confirm that this message was sent. You can copy it from here:');
    expect(screen!.container.textContent).not.toContain('Your message was not sent.');
    await tap('Discard');
    expect(screen!.container.textContent).not.toContain(words);
  });

  it('was refused after the channel was left: the words come back and say so', async () => {
    let release!: () => void;
    dropNextPost(() => ({ data: null, error: { code: '42501', message: 'refused' }, status: 403 }), new Promise<void>((resolve) => { release = resolve; }));
    await enter();
    await type(field(), words);
    await tap('Send message');
    await back();
    await act(async () => { release(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    await enter();
    await until(() => expect(field().value).toBe(words));
    expect(screen!.container.textContent).toContain('Your message could not be sent securely.');
  });

  const long = `${'I can bring the sheets and the chairs. '.repeat(6)}Ask Rosa for the key.`;
  const lostReply = async (params = port.params) => {
    port.params = params;
    await enter();
    await act(async () => { port.reply!(); });
    const client = port.client as { rpc: (name: string, args?: unknown) => Promise<unknown> };
    port.client = { ...client, rpc: async (name: string, args?: unknown) => {
      if (name === 'reply_to_member_message') throw new TypeError('Network request failed');
      return client.rpc(name, args);
    } };
    await type(field(), long);
    await tap('Send message');
    await until(() => expect(screen!.container.textContent).toContain('could not confirm'));
    await back();
    return client;
  };

  it('shows all of a lost reply to copy when the post it answered is gone', async () => {
    const client = await lostReply();
    port.client = { ...client, rpc: async (name: string, args?: unknown) => (name === 'get_connected_workflow_context'
      ? { data: { available: true, state: 'removed' }, error: null } : client.rpc(name, args)) };
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain('We couldn’t confirm that this message was sent. You can copy it from here:'));
    expect(screen!.container.textContent).toContain(long);
    expect(screen!.container.textContent).not.toContain('Put it back');
    expect(field().value).toBe('');
    await tap('Discard');
    expect(screen!.container.textContent).not.toContain(long);
  });

  it.each(['missing', 'failed'])('shows a lost reply of a thread from Threads when its post is %s', async (state) => {
    const params = { id: 'thread-a', post: '9b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10', thread: '1' } as typeof port.params;
    const found = vi.spyOn(liveChannelStore, 'hydrateSource').mockResolvedValue(true);
    await lostReply(params);
    if (state === 'missing') found.mockResolvedValue(false); else found.mockRejectedValue(new TypeError('Network request failed'));
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.textContent).toContain(state === 'missing' ? 'Selected message unavailable' : 'Selected message could not load'));
    expect(screen!.container.textContent).toContain(long);
  });

  it('shows all the words when the channel is refused while its copy is still held', async () => {
    dropNextPost();
    await enter(); await type(field(), long); await tap('Send message');
    await until(() => expect(screen!.container.textContent).toContain('could not confirm'));
    await back();
    vi.spyOn(liveChannelStore, 'readRefused').mockReturnValue(true);
    screen = await render(h(ChannelScreen));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(screen!.container.textContent).toContain('Channel not available');
    expect(screen!.container.textContent).toContain(long);
    expect(screen!.container.textContent).not.toContain('Put it back');
  });

  it('promises nothing twice for a post that went out without its id', async () => {
    dropNextPost(() => { throw Object.assign(new TypeError('Network request failed'), { keyless: true }); });
    await enter(); await sendIt();
    await act(async () => { port.reply!(); });
    expect(screen!.container.textContent).toContain(`We couldn’t confirm that your message “${words}” was sent. Check this chat before you send it again.`);
    expect(screen!.container.textContent).not.toContain('arrives only once');
  });

  it('promises nothing twice when the same words are typed again after a post went out without its id', async () => {
    dropNextPost(() => { throw Object.assign(new TypeError('Network request failed'), { keyless: true }); });
    await enter(); await sendIt();
    // The page empties the field: the post is named above it.
    await act(async () => { port.reply!(); });
    await tap('Cancel reply');
    dropNextPost();
    await sendIt();
    expect(screen!.container.textContent).toContain('Check this channel before you send it again.');
    expect(screen!.container.textContent).not.toContain('it is not sent twice');
  });

  // #16797: the other screen shows the answer before the screen that sent it has gone through it.
  it('promises nothing twice in a channel that was opened again before a post without its id got lost', async () => {
    let release!: () => void;
    dropNextPost(() => { throw Object.assign(new TypeError('Network request failed'), { keyless: true }); }, new Promise<void>((resolve) => { release = resolve; }));
    await enter();
    await type(field(), words);
    await tap('Send message');
    await back(); await enter();
    const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    scope.IS_REACT_ACT_ENVIRONMENT = false;
    try { release(); await vi.waitFor(() => expect(field().value).toBe(words)); } finally { scope.IS_REACT_ACT_ENVIRONMENT = true; }
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(screen!.container.textContent).toContain('Check this channel before you send it again.');
    expect(screen!.container.textContent).not.toContain('it is not sent twice');
  });

  // Gate final of #17153, and its review.
  it('can be put back after its words were changed and the field was cleared', async () => {
    dropNextPost();
    await enter(); await sendIt(); await back(); await enter();
    await until(() => expect(field().value).toBe(words));
    await type(field(), `${words} chairs`);
    await type(field(), '');
    await tap('Put it back');
    expect(field().value).toBe(words);
    await tap('Retry');
    await until(() => expect(inserts).toHaveLength(2));
    expect(inserts[1]!.id).toBe(inserts[0]!.id);
    expect(posted()).toHaveLength(1);
  });

  it.each(['loading', 'error'])('is the same post with its mention while the settings of the channel are %s', async (status) => {
    dropNextPost();
    await enter();
    await press(getExposed(screen!.container, 'Mention someone'));
    await press(getExposed(screen!.container, 'Mention Ana'));
    await type(field(), `${field().value}${words}`);
    await tap('Send message');
    await back();
    port.controls = { status, mentions: false };
    try {
      await enter();
      await until(() => expect(field().value).toContain(words));
      const write = vi.spyOn(liveChannelStore, 'send');
      await tap('Retry');
      expect(write.mock.calls[0]![5]).toEqual(['ana']);
      await until(() => expect(inserts).toHaveLength(2));
      expect(inserts[1]!.id).toBe(inserts[0]!.id);
    } finally { port.controls = null; }
  });

  // #16797: a reply gets an id of its own, and the channel reads only posts. Its thread shows it.
  const root = '9b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10';
  const stored = (row: Partial<Record<'id' | 'body' | 'author_id' | 'parent_id' | 'created_at' | 'removed_at', string>> = {}) => ({
    id: 'reply-1', body: words, author_name: 'Marcus Webb', author_id: 'member-a', parent_id: root, created_at: new Date().toISOString(), ...row });
  const thread: { replies: ReturnType<typeof stored>[]; answer: () => Promise<unknown> } = { replies: [], answer: async () => ({}) };
  const unconfirmed = { en: 'We could not confirm that your message arrived.', es: 'No pudimos confirmar que tu mensaje llegó.' };
  const replyBox = () => screen!.container.querySelector('input')!;
  const openChannel = async () => { screen = await render(h(ChannelScreen)); await until(() => expect(replyBox()).toBeTruthy()); };
  const openThread = async (language: 'en' | 'es' = 'en') => {
    await tap(language === 'es' ? '1 respuesta' : '1 reply');
    await until(() => expect(screen!.container.textContent).toContain(language === 'es' ? 'Ver respuestas' : 'View replies'));
  };
  /** A reply whose answer is lost, in a channel that was then left and opened again. */
  const loseReplyAndReturn = async (language: 'en' | 'es' = 'en') => {
    port.app.memberLanguage = language;
    port.replyCounts = { [root]: 1 };
    thread.replies = [];
    thread.answer = async () => { throw new TypeError('Network request failed'); };
    const client = port.client as { rpc: (name: string, args?: unknown) => Promise<unknown> };
    port.client = { ...client, rpc: async (name: string, args?: unknown) => {
      if (name === 'reply_to_member_message') return thread.answer();
      if (name === 'get_member_message_replies') return { data: { parent: stored({ id: root, body: 'Protected channel history', author_id: 'other', parent_id: undefined }), replies: thread.replies, count: thread.replies.length, hasMore: false }, error: null };
      return client.rpc(name, args);
    } };
    await openChannel();
    await act(async () => { port.reply!(); });
    await type(replyBox(), words);
    await tap(language === 'es' ? 'Enviar mensaje' : 'Send message');
    await until(() => expect(screen!.container.textContent).toContain(unconfirmed[language]));
    await back(); await openChannel();
    await until(() => expect(replyBox().value).toBe(words));
    expect(screen!.container.textContent).toContain(unconfirmed[language]);
  };
  const withThread = (run: () => Promise<void>) => async () => { try { await run(); } finally { port.replyCounts = null; } };

  it.each<['en' | 'es', string]>([['en', 'Reply sent.'], ['es', 'Respuesta enviada.']])('as a reply that was stored ends by itself once its thread was read (%s)', async (language, said) => withThread(async () => {
    await loseReplyAndReturn(language);
    thread.replies = [stored()];
    await openThread(language);
    await until(() => expect(replyBox().value).toBe(''));
    expect(screen!.container.textContent).not.toContain(unconfirmed[language]);
    expect(screen!.container.textContent).toContain(said);
    await back(); await openChannel();
    expect(replyBox().value).toBe('');
    expect(screen!.container.textContent).not.toContain(unconfirmed[language]);
  })());

  it.each<[string, Parameters<typeof stored>[0]]>([
    ['the same words of an hour ago', { created_at: new Date(Date.now() - 3_600_000).toISOString() }],
    ['the same words of another person', { author_id: 'other' }],
    ['other words of the same person', { body: 'Another reply' }],
  ])('as a reply stays not confirmed while its thread holds only %s', async (_other, row) => withThread(async () => {
    await loseReplyAndReturn();
    thread.replies = [stored(row)];
    await openThread();
    expect(replyBox().value).toBe(words);
    expect(screen!.container.textContent).toContain(unconfirmed.en);
  })());

  it('as a reply stored by its first try is known also when a later Retry was lost too', withThread(async () => {
    await loseReplyAndReturn();
    thread.replies = [stored()];
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 600_000);
    await tap('Retry');
    await until(() => expect(screen!.container.textContent).toContain(unconfirmed.en));
    await openThread();
    await until(() => expect(replyBox().value).toBe(''));
  }));

  it.each<['en' | 'es', string, string]>([['en', 'Retry', 'Reply sent.'], ['es', 'Reintentar', 'Respuesta enviada.']])('as a reply says that it was sent after Retry (%s)', async (language, retry, said) => withThread(async () => {
    await loseReplyAndReturn(language);
    thread.answer = async () => ({ error: null, data: { id: 'reply-1', body: words, author_name: 'Marcus Webb', author_initials: 'MW', created_at: new Date().toISOString(), parent_post_id: root } });
    await tap(retry);
    await until(() => expect(screen!.container.textContent).toContain(said));
    expect(replyBox().value).toBe('');
    expect(screen!.container.textContent).not.toContain(unconfirmed[language]);
  })());

  it.each<['en' | 'es', string]>([['en', 'Reply sent.'], ['es', 'Respuesta enviada.']])('as a reply that was stored takes its warning away and leaves other words that were begun (%s)', async (language, said) => withThread(async () => {
    await loseReplyAndReturn(language);
    await type(replyBox(), 'Other words');
    thread.replies = [stored()];
    await openThread(language);
    await until(() => expect(screen!.container.textContent).toContain(said));
    expect(replyBox().value).toBe('Other words');
    expect(screen!.container.textContent).not.toContain(unconfirmed[language]);
  })());
});
