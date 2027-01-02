// @vitest-environment jsdom
// Record 15492: Find my Steward stays on one side of a fold or hinge, on the
// open Android foldable and the iPhone Duo, in English and Spanish.
import { act, createElement as h, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';
import { harnessApp } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { retireRefusedResumeDraftScope, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { ReadingRegions, WindowEdges, type Regions } from '../lib/readingRegions';

const port = vi.hoisted(() => ({
  window: { width: 852, height: 883, scale: 2, fontScale: 1 },
  roster: vi.fn<() => Promise<unknown>>(),
  start: vi.fn<(writer: unknown, stewardID: string, body: string) => Promise<unknown>>(),
  app: {} as Record<string, unknown>,
  // The keyboard, and where the list and the message being written stand.
  keyboard: { up: false, heard: new Set<{ name: string; then: (event: unknown) => void }>() },
  list: { top: 200, height: 300 }, block: { top: 420, height: 180 }, taps: undefined as unknown,
  scrollTo: vi.fn<(to: { y: number; animated: boolean }) => void>(),
}));
const EDGES = { top: 24, bottom: 24, left: 0, right: 0 };
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  const View = (props: { style?: unknown }) => h('div', { 'data-style': JSON.stringify(rn.StyleSheet.flatten(props.style) ?? {}) }, h(rn.View, props as never));
  type Measure = (x: number, y: number, width: number, height: number) => void;
  const ScrollView = ({ ref, ...props }: { ref?: Ref<unknown>; keyboardShouldPersistTaps?: string }) => {
    useImperativeHandle(ref, () => ({ scrollTo: port.scrollTo, getNativeScrollRef: () => ({ measureInWindow: (then: Measure) => then(0, port.list.top, 0, port.list.height) }) }));
    port.taps = props.keyboardShouldPersistTaps;
    return h(rn.ScrollView, props as never);
  };
  const Keyboard = { ...rn.Keyboard, isVisible: () => port.keyboard.up, addListener: (name: string, then: (event: unknown) => void) => {
    const listener = { name, then };
    port.keyboard.heard.add(listener);
    return { remove: () => { port.keyboard.heard.delete(listener); } };
  } };
  return { ...rn, View, KeyboardAvoidingView: View, ScrollView, Keyboard, useWindowDimensions: () => port.window };
});
vi.mock('react-native-safe-area-context', async () => ({
  SafeAreaInsetsContext: (await import('react')).createContext(null),
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }), initialWindowMetrics: null,
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
type NamedItemsModule = typeof import('../lib/conversationNamedItems');
vi.mock('../lib/conversationNamedItems', async (original) => ({
  ...await original<NamedItemsModule>(),
  newOperationID: () => globalThis.crypto.randomUUID(),
}));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/windowInsets', () => ({ useWindowBottomInset: () => 24 }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), select: vi.fn() } }));
vi.mock('../services/memberSwitches', () => ({ useMemberChapterLabel: () => undefined }));
vi.mock('./ProfilePhoto', () => ({ ProfilePhoto: () => null }));
vi.mock('../components/ui', async () => ({
  ...await import('../testing/uiStandIn'),
  StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, body, action),
}));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => ({})), loadMobileMemberChapterStewards: port.roster,
  loadMobileMemberOrganizationStructure: vi.fn(), startMobileMemberStewardConversation: port.start,
}));

const { exposedNames, getExposed, press, render, setPlatform, type } = await import('../testing/reactNativeStandIn');
const { StewardFinderSheet } = await import('./StewardFinderSheet');

type Screen = Awaited<ReturnType<typeof render>>;
let screen: Screen | null = null;
beforeEach(() => {
  Object.assign(port.window, { width: 852, height: 883 });
  port.roster.mockReset().mockResolvedValue({ stewards: [{ id: 'dylan', name: 'Dylan Foster' }] });
  port.app = { memberLanguage: 'en', session: { user: { id: 'member' } }, dashboard: { member: { chapterID: 'chapter' }, conversations: [] },
    authorizedRoles: [], confirmedMembershipScope: [{ chapterID: 'chapter', organizationID: 'org' }], organizationID: 'org', staffScopeAvailable: true, refresh: vi.fn() };
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

type Fold = Regions['divisions'];
const FOLD: Fold = [{ x: 426, y: 0, width: 0, height: 883 }];
const page = (divisions: Fold) => h(WindowEdges.Provider, { value: EDGES },
  h(ReadingRegions.Provider, { value: { width: port.window.width, height: port.window.height, divisions, occlusions: [] } },
    h(StewardFinderSheet, { open: true, onClose: vi.fn() })));
async function open(divisions: Fold): Promise<void> {
  await screen?.unmount();
  screen = await render(page(divisions));
}
const container = () => { if (!screen) throw new Error('Nothing is on screen'); return screen.container; };
const keyboardShown = () => { for (const { name, then } of [...port.keyboard.heard]) if (name === 'keyboardDidShow') then({ endCoordinates: { screenX: 0, screenY: 500, width: 390, height: 344 } }); };
type Style = Record<string, unknown>;
const styleOf = (node: Element | null | undefined) => JSON.parse(node?.getAttribute('data-style') ?? '{}') as Style;
/** The box the sheet stands in: the nearest view around it that sets margins. */
function stage(): Style {
  const sheet = [...container().querySelectorAll('[data-style]')].find((node) => styleOf(node).maxHeight === '80%');
  let node = sheet?.parentElement ?? null;
  while (node && !('marginLeft' in styleOf(node))) node = node.parentElement;
  return styleOf(node);
}

describe.each(['android', 'ios'] as const)('on %s', (os) => {
  beforeEach(() => setPlatform(os));

  it.each([['en', 'Find the committee', 'Contact Dylan Foster'], ['es', 'Buscar a mi miembro del comité', 'Contactar a Dylan Foster']] as const)('stays in one half beside a fold and beside a hinge (%s)', async (language, title, contact) => {
    port.app.memberLanguage = language;
    await open(FOLD);
    expect(stage()).toMatchObject({ marginLeft: 426, marginRight: 0 });
    expect(container().textContent).toContain(title);
    expect(getExposed(container(), contact)).toBeTruthy();
    Object.assign(port.window, { width: 1114, height: 720 });
    await open([{ x: 540, y: 0, width: 34, height: 720 }]);
    expect(stage()).toMatchObject({ marginLeft: 574, marginRight: 0 });
  });

  // F7, December 24, 2026: the keyboard covered Send and Cancel, and the first
  // press on Send only closed it.
  it('keeps Send above the keyboard and sends at the first press', async () => {
    await open([]);
    await press(getExposed(container(), 'Contact Dylan Foster'));
    expect(port.taps).toBe('handled');
    const placed = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, port.block.top, 0, port.block.height));
    port.scrollTo.mockClear();
    port.keyboard.up = true;
    // The message ends at 600, the list at 500: the list moves by what is hidden.
    await act(async () => { keyboardShown(); });
    expect(port.scrollTo).toHaveBeenLastCalledWith({ y: 108, animated: false });
    // Never so far that the start of the message leaves the list.
    port.block = { top: 260, height: 400 };
    await act(async () => { keyboardShown(); });
    expect(port.scrollTo).toHaveBeenLastCalledWith({ y: 60, animated: false });
    port.scrollTo.mockClear();
    port.block = { top: 220, height: 180 };
    await act(async () => { keyboardShown(); });
    expect(port.scrollTo).not.toHaveBeenCalled();
    placed.mockRestore();
    port.keyboard.up = false; port.block = { top: 420, height: 180 };
  });

  it('ends at a tabletop fold and is unchanged on a flat screen and an ordinary phone', async () => {
    await open([{ x: 0, y: 441, width: 852, height: 0 }]);
    expect(stage()).toMatchObject({ marginLeft: 0, marginBottom: 883 - 441 - 24 });
    await open([]);
    expect(stage()).toMatchObject({ marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0 });
    Object.assign(port.window, { width: 402, height: 874 });
    await open([]);
    expect(stage()).toMatchObject({ marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0 });
  });

  it.each([['en', 'The committee list could not be loaded', 'Try again'], ['es', 'No se pudo cargar la lista de miembros del comité', 'Reintentar']] as const)('shows its error and retry in the usable half (%s)', async (language, error, retry) => {
    port.app.memberLanguage = language;
    port.roster.mockRejectedValueOnce(new Error('offline'));
    await open(FOLD);
    expect(stage()).toMatchObject({ marginLeft: 426 });
    expect(container().textContent).toContain(error);
    await press(getExposed(container(), retry));
    expect(container().textContent).toContain('Dylan Foster');
  });

  it('keeps a first message being typed through a fold', async () => {
    await open([]);
    await press(getExposed(container(), 'Contact Dylan Foster'));
    const field = getExposed(container(), 'First message to Dylan Foster') as HTMLTextAreaElement;
    await type(field, 'Can we talk?');
    await screen?.rerender(page(FOLD));
    expect(stage()).toMatchObject({ marginLeft: 426 });
    expect(getExposed(container(), 'First message to Dylan Foster')).toBe(field);
    expect(field.value).toBe('Can we talk?');
  });
});

// #16042: closing the sheet cleared a first message that was not sent.
describe('a first message in a sheet that was closed', () => {
  const reads = { dashboard: true, memberships: true, staff: true };
  const signedIn = (person = 'member', chapterID = 'chapter', organizationID = 'org') => ({
    ...harnessApp(), ...port.app, session: { user: { id: person }, access_token: 'token' }, organizationID,
    dashboard: { member: { chapterID }, conversations: [] }, confirmedMembershipScope: [{ chapterID, organizationID }],
    chapterMemberships: [{ chapterID, organizationID, selected: true }],
  });
  const signedOut = { mode: 'signedOut', session: null, organizationID: null };
  async function show(app: Record<string, unknown>, open = true) {
    port.app = app;
    // As the provider does, before the page renders.
    syncResumeDraftContext({ ...harnessApp(), ...app, resumeDraftReads: reads });
    const sheet = h(StewardFinderSheet, { open, onClose: vi.fn() });
    if (screen) await screen.rerender(sheet); else screen = await render(sheet);
  }
  const names = () => exposedNames(container());
  const field = (name = 'Dylan Foster') => getExposed(container(), `First message to ${name}`) as HTMLTextAreaElement;
  const write = async (words: string, name = 'Dylan Foster') => { await press(getExposed(container(), `Contact ${name}`)); await type(field(name), words); };
  const reopen = async () => { const app = port.app; await show(app, false); await show(app); };
  beforeEach(async () => {
    port.roster.mockResolvedValue({ stewards: [{ id: 'dylan', name: 'Dylan Foster' }, { id: 'alex', name: 'Alex Rivera' }] });
    port.start.mockReset().mockResolvedValue({ conversationId: 'conversation-1', stewardUserId: 'dylan', created: true });
    syncResumeDraftContext(signedOut);
    await show(signedIn());
  });
  afterEach(() => { syncResumeDraftContext(signedOut); });

  it.each<'ios' | 'android'>(['android', 'ios'])('is there again on %s, to the same committee member only, and gone after Cancel', async (os) => {
    setPlatform(os);
    await write('My supervisor asked me to');
    await reopen();
    expect(field().value).toBe('My supervisor asked me to');
    await press(getExposed(container(), 'Contact Alex Rivera'));
    expect(field('Alex Rivera').value).toBe('');
    await press(getExposed(container(), 'Contact Dylan Foster'));
    expect(field().value).toBe('My supervisor asked me to');
    await press(getExposed(container(), 'Cancel'));
    await reopen();
    expect(names()).toContain('Contact Dylan Foster');
    await press(getExposed(container(), 'Contact Dylan Foster'));
    expect(field().value).toBe('');
  });

  it('stays in a sheet that is open through a session check, and is kept after it', async () => {
    const home = port.app;
    await write('Typed before the check');
    await show({ ...home, mode: 'booting', dashboard: null, organizationID: null, chapterMemberships: [] });
    await show(home);
    expect(field().value).toBe('Typed before the check');
    await type(field(), 'Typed after the check');
    await reopen();
    expect(field().value).toBe('Typed after the check');
  });

  it('is gone once it is sent, and says after a lost answer that it is not confirmed', async () => {
    port.start.mockRejectedValueOnce(new TypeError('Network request failed'));
    await write('Can we talk?');
    await press(getExposed(container(), 'Send'));
    await reopen();
    expect(field().value).toBe('Can we talk?');
    expect(container().textContent).toContain('We couldn’t confirm whether your message was sent.');
    await press(getExposed(container(), 'Send'));
    expect(port.start).toHaveBeenCalledTimes(2);
    // #15782: closing the sheet keeps the key, so this was the same message.
    const keys = port.start.mock.calls.map((call: unknown[]) => call.at(-1));
    expect(keys).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/), keys[0]]);
    await reopen();
    expect(names()).toContain('Contact Dylan Foster');
  });

  it.each([false, true])('is not offered again when it arrives after the sheet was closed (words changed since: %s)', async (changed) => {
    let arrive!: (value: unknown) => void;
    port.start.mockImplementationOnce(() => new Promise((resolve) => { arrive = resolve; }));
    await write('Sent just before closing');
    await press(getExposed(container(), 'Send'));
    await reopen();
    expect(field().value).toBe('Sent just before closing');
    expect(container().textContent).toContain('We couldn’t confirm whether your message was sent.');
    if (changed) await type(field(), 'One more thing');
    await act(async () => { arrive({ conversationId: 'conversation-1', stewardUserId: 'dylan', created: true }); await Promise.resolve(); });
    if (changed) expect(field().value).toBe('One more thing');
    else expect(names()).toContain('Contact Dylan Foster');
    expect(container().textContent).not.toContain('Sent just before closing');
  });

  it('does not stay sending when its sheet went away during a refused staff read', async () => {
    let arrive!: (value: unknown) => void;
    port.start.mockImplementationOnce(() => new Promise((resolve) => { arrive = resolve; }));
    await write('Sent before the refusal');
    await press(getExposed(container(), 'Send'));
    const home = port.app;
    await act(async () => { retireRefusedResumeDraftScope('member', { code: '42501' }, 'staff'); });
    await screen!.unmount(); screen = null;
    await act(async () => { arrive({ conversationId: 'conversation-1', stewardUserId: 'dylan', created: true }); await Promise.resolve(); });
    await show(home);
    expect(field().value).toBe('Sent before the refusal');
    expect(container().textContent).toContain('We couldn’t confirm whether your message was sent.');
  });

  it.each([
    ['another person', () => signedIn('someone-else')],
    ['another organization', () => signedIn('member', 'chapter-2', 'org-2')],
    ['the same person after signing out', () => ({ ...signedIn(), ...signedOut, dashboard: null, chapterMemberships: [] })],
  ])('is never shown to %s', async (_who, other) => {
    const home = port.app;
    await write('Please keep this private');
    await show(home, false);
    for (const next of [other(), home]) {
      await show(next, false);
      if (!next.session) continue;
      await show(next);
      await press(getExposed(container(), 'Contact Dylan Foster'));
      expect(field().value).toBe('');
      await show(next, false);
    }
  });
});
