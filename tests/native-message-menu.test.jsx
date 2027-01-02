import { stubSessionWriter } from '../apps/mobile/src/testing/stubSessionWriter';
vi.mock('react', async () => await import('react'));
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ rpc: vi.fn(), sheet: vi.fn(), alert: vi.fn(), reader: false, platform: { OS: 'ios' }, compose: vi.fn(), chosen: vi.fn(), success: vi.fn(), targets: [], texts: [], views: [], layouts: [], menus: [], readerKnownOff: true, language: 'en', inFront: null, gone: null }));
// Root CI has no Expo SDK; icons render nothing here.
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// The platform sheet and dialogs stay mocked so a test can prove they are never
// used: record #13584 puts one menu on both phones.
vi.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  // Android's own window says when it is in front again.
  AppState: { addEventListener: (name, heard) => { if (name === 'focus') mock.inFront = heard; return { remove: () => { mock.inFront = null; } }; } },
  Platform: mock.platform, ActionSheetIOS: { showActionSheetWithOptions: mock.sheet }, Alert: { alert: mock.alert },
  StyleSheet: { create: (s) => s }, View: ({ children, style, onLayout }) => { mock.views.push(style); if (onLayout) mock.layouts.push(onLayout); return <div>{children}</div>; }, Text: (props) => { mock.texts.push(props); return <span>{props.children}</span>; },
  Pressable: (props) => { mock.targets.push(props); return <button aria-label={props.accessibilityLabel} disabled={props.disabled} onClick={props.onPress} onContextMenu={props.onLongPress} onKeyDown={() => props.onAccessibilityAction?.({ nativeEvent: { actionName: 'activate' } })}>{props.children}</button>; },
}));
// Record #13584: the hold menu stands in as plain buttons, its items in order
// and the six Union Ground reactions; every shown menu's items are recorded so
// a test can call a retained item after the row changes.
vi.mock('../apps/mobile/src/components/MessageHoldMenu', () => ({
  MessageHoldMenu: ({ anchor, items, mine, disabled, onReact, onDismissed }) => {
    mock.gone = onDismissed;
    if (!anchor) return null;
    mock.menus.push(items);
    return <div role="menu" aria-label="Hold menu">
      {['seen', 'agreed', 'solidarity', 'care', 'grievance', 'victory'].map((kind) => <button key={kind} aria-label={`React ${kind}`} aria-pressed={mine.includes(kind)} disabled={disabled} onClick={() => onReact(kind)}>{kind}</button>)}
      {items.map((item) => <button key={item.id} aria-label={item.label} disabled={disabled} onClick={item.onPress}>{item.label}</button>)}
    </div>;
  },
}));
vi.mock('../apps/mobile/src/services/supabase', () => ({captureSessionWriter: () => stubSessionWriter(() => ({rpc:mock.rpc})), getSupabaseClient: () => ({ rpc: mock.rpc }) }));
vi.mock('../apps/mobile/src/state/AppProvider', () => ({ useApp: () => ({
  memberLanguage: mock.language, organizationID: 'org', dashboard: { member: { chapterID: 'chapter' } },
  confirmedMembershipScope: [{ chapterID: 'chapter', organizationID: 'org' }],
}) }));
vi.mock('../apps/mobile/src/theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../apps/mobile/src/lib/screenReader', () => ({ useScreenReader: () => mock.reader, useScreenReaderKnownOff: () => mock.readerKnownOff }));
vi.mock('../apps/mobile/src/services/haptics', () => ({ haptics: { select: vi.fn(), success: mock.success, warning: vi.fn() } }));
import { NativeMessageActions } from '../apps/mobile/src/components/NativeMessageActions';
import { reconcileOwnReactions } from '../src/features/messaging/reactions.js';
const state = { canEdit: true, saved: false, reminders: [], reactions: [] };
const mount = () => render(<NativeMessageActions sourceKind="private" messageID="m1" onReplyChosen={mock.chosen} onCompose={mock.compose}>Message</NativeMessageActions>);
const hold = (name = 'Message') => fireEvent.contextMenu(screen.getByRole('button', { name }));
const shown = () => mock.menus.at(-1)?.map((item) => item.label);
beforeEach(() => { vi.clearAllMocks(); mock.sheet.mockReset(); mock.targets = []; mock.texts = []; mock.views = []; mock.layouts = []; mock.menus = []; mock.readerKnownOff = true; mock.reader = false; mock.platform.OS = 'ios'; mock.language = 'en'; mock.rpc.mockResolvedValue({ data: state }); });
it.each(['reply', 'edit'])('the first %s from the hold menu works before passive mount effects settle', async (kind) => {
  const host = document.createElement('div');
  document.body.append(host);
  let held = false;
  // Observe the real DOM commit, before React flushes passive mount effects.
  // Wrapping this initial render/press in act would hide the reported boundary.
  const observer = new MutationObserver(() => {
    const row = host.querySelector('button');
    if (!row || held) return;
    held = true;
    observer.disconnect();
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
  });
  observer.observe(host, { subtree: true, childList: true });
  const root = createRoot(host);
  try {
    root.render(<NativeMessageActions sourceKind="private" messageID="m1" onCompose={mock.compose}>Message</NativeMessageActions>);
    await waitFor(() => expect(held).toBe(true));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledTimes(1));
    const item = await waitFor(() => { const button = host.querySelector(`[aria-label="${kind === 'edit' ? 'Edit message' : 'Reply'}"]`); expect(button).toBeTruthy(); return button; });
    await act(async () => { item.click(); });
    await waitFor(() => expect(mock.compose).toHaveBeenCalledWith(kind));
    expect(mock.compose).toHaveBeenCalledTimes(1);
    expect(mock.sheet).not.toHaveBeenCalled();
    // The menu closes on a choice and the row is ready again.
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(host.querySelector('button')).toBeEnabled();
  } finally {
    observer.disconnect();
    await act(async () => root.unmount());
    host.remove();
  }
});

it('publishes confirmed reactions to surrounding rows without erasing peer counts', async () => {
  const confirmed = vi.fn();
  mock.rpc.mockResolvedValue({ data: { state: { ...state, reactions: ['strength'] } } });
  render(<NativeMessageActions sourceKind="channel" messageID="p1" onCompose={mock.compose} onConfirmed={confirmed}>Post</NativeMessageActions>);
  const row = screen.getByRole('button', { name: 'Post' }); fireEvent.click(row); fireEvent.click(row);
  await waitFor(() => expect(confirmed).toHaveBeenCalledWith(expect.objectContaining({ reactions: ['strength'] })));
  const result = reconcileOwnReactions([{ kind: 'like', count: 3, mine: true }, { kind: 'strength', count: 2, mine: false }], ['strength']);
  expect(result.find((entry) => entry.kind === 'like')).toMatchObject({ count: 2, mine: false });
  expect(result.find((entry) => entry.kind === 'strength')).toMatchObject({ count: 3, mine: true });
});

it('long press opens the one hold menu: Reply, Save for later, Remind me and Edit, no React item, reactions in the row', async () => {
  mount(); hold();
  await screen.findByRole('menu');
  expect(shown()).toEqual(['Reply', 'Save for later', 'Remind me…', 'Edit message']);
  expect(mock.sheet).not.toHaveBeenCalled(); expect(mock.alert).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Edit message' }));
  await waitFor(() => expect(mock.compose).toHaveBeenCalledWith('edit'));
  expect(screen.queryByRole('menu')).toBeNull();
  // A reaction in the row closes the menu and goes through the confirmed action.
  hold(); await screen.findByRole('menu');
  expect(mock.rpc).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'React solidarity' }));
  await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith('act_on_member_message', expect.objectContaining({ p_action: 'react', p_value: 'solidarity' })));
  expect(screen.queryByRole('menu')).toBeNull();
});
it('double tap toggles Like and the confirmed state reads in plain words, with no Actions label', async () => {
  mock.rpc.mockResolvedValue({ data: { state: { ...state, saved: true } } });
  mount(); const row = screen.getByRole('button', { name: 'Message' });
  fireEvent.click(row); fireEvent.click(row);
  await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith('act_on_member_message', expect.objectContaining({ p_action: 'react', p_value: 'like' })));
  expect(await screen.findByText('Saved')).toBeInTheDocument(); expect(mock.success).toHaveBeenCalled();
  expect(screen.queryByText(/Actions/)).toBeNull();
  expect(screen.queryByRole('menu')).toBeNull();
});
it('screen-reader activation opens the hold menu rather than interpreting double taps', async () => {
  mock.reader = true; mount(); fireEvent.click(screen.getByRole('button', { name: 'Message' }));
  await screen.findByRole('menu');
  expect(mock.rpc).toHaveBeenCalledWith('get_member_message_actions', expect.anything());
  expect(mock.rpc).not.toHaveBeenCalledWith('act_on_member_message', expect.anything());
});
it('names first and grouped conversation rows as sender then body, with no Actions control under them', () => {
  render(
    <>
      <NativeMessageActions sourceKind="private" messageID="m1" accessibilityLabel="Member: Original" onCompose={mock.compose}>Original</NativeMessageActions>
      <NativeMessageActions sourceKind="private" messageID="m2" accessibilityLabel="Member: Follow-up" onCompose={mock.compose}>Follow-up</NativeMessageActions>
    </>,
  );
  expect(screen.getByRole('button', { name: /^Member: Original/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Member: Follow-up/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Open message actions' })).toBeNull();
  expect(screen.queryByText(/Actions/)).toBeNull();
  expect(screen.getAllByRole('button')).toHaveLength(2);
});
it('hides incoming sender metadata that would duplicate the row VoiceOver name', () => {
  const conversation = readFileSync(resolve(process.cwd(), 'apps/mobile/app/conversation/[id].tsx'), 'utf8');
  // #13576: sender, time and text, then what it answers, Edited, replies and
  // reactions; the person's picture floats in the top chrome, not beside rows.
  expect(conversation).toContain('const rowName = spokenMessage([`${senderLabel}, ${time}: ${bodyText}`, quoteHeading,');
  expect(conversation).toContain('accessibilityLabel={rowName}');
  expect(conversation).not.toContain('<Avatar initials=');
  expect(conversation).toContain('style={styles.senderRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"');
  expect(conversation).toContain('<WorkflowMessageActions');
});
it.each(['ios', 'android'])('%s accessibility activation opens the same hold menu and keeps scalable, unconstrained labels', async (platform) => {
  mock.platform.OS = platform; mock.reader = true; mount();
  fireEvent.keyDown(screen.getByRole('button', { name: 'Message' }), { key: 'Enter' });
  await screen.findByRole('menu');
  expect(shown()).toEqual(['Reply', 'Save for later', 'Remind me…', 'Edit message']);
  expect(mock.sheet).not.toHaveBeenCalled(); expect(mock.alert).not.toHaveBeenCalled();
  // Every action stays a named action, reachable without press and hold.
  expect(mock.targets.find((target) => Array.isArray(target.accessibilityActions)).accessibilityActions.map((action) => action.name))
    .toEqual(['activate', 'longpress', 'reply', 'react', 'remind']);
  for (const target of mock.targets) {
    expect(target.accessibilityRole).toBe('button');
    // The row wrapper is named by the bubble children (sender + text), never a fixed
    // label (A11Y-UG-MOBILE-VOICEOVER-CONVERSATION-BUBBLE-TEXT-20260913); every
    // other control keeps an explicit label.
    if (Array.isArray(target.accessibilityActions)) expect(target.accessibilityLabel).toBeUndefined();
    else expect(target.accessibilityLabel).toBeTruthy();
    // A pressed-state style keeps the same full-height target at rest and pressed.
    const states = typeof target.style === 'function' ? [target.style({ pressed: false }), target.style({ pressed: true })] : [target.style];
    for (const style of states) {
      const flat = Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
      expect(flat.minHeight).toBeGreaterThanOrEqual(48);
      expect(flat.height).toBeUndefined();
    }
  }
  for (const text of mock.texts) {
    expect(text.allowFontScaling).not.toBe(false);
    expect(text.maxFontSizeMultiplier).toBeUndefined();
    expect(text.numberOfLines).toBeUndefined();
  }
  expect(mock.rpc).not.toHaveBeenCalledWith('act_on_member_message', expect.anything());
});
it('named accessibility actions reach Reply and Remind me without press and hold', async () => {
  mount();
  const row = mock.targets.find((target) => Array.isArray(target.accessibilityActions));
  // Ledger 1438: Reply checks the account first, as the menu's Reply does.
  await act(async () => row.onAccessibilityAction({ nativeEvent: { actionName: 'reply' } }));
  await waitFor(() => expect(mock.compose).toHaveBeenCalledWith('reply'));
  expect(mock.rpc).not.toHaveBeenCalled();
});

// A one-line channel body centred in its 48 pt target had a band of space
// above and below its words. Reaching up over the plain author line keeps the
// full target, at rest and pressed, with no space added around the words.
it('a body that reaches over the line above keeps its whole 48 pt target', () => {
  const flat = (style) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  const body = (label) => flat(mock.targets.filter((target) => target.accessibilityLabel === label).at(-1).style);
  // The outer view of the latest render carries the reach.
  const outer = () => mock.views.filter((style) => style && 'marginTop' in style).at(-1);
  render(<NativeMessageActions sourceKind="channel" messageID="m1" reachAbove={19} accessibilityLabel="Ana: Hi" onCompose={mock.compose}>Hi</NativeMessageActions>);
  expect(body('Ana: Hi')).toMatchObject({ minHeight: 48, justifyContent: 'flex-start', paddingTop: 23, paddingVertical: 4 });
  expect(body('Ana: Hi').height).toBeUndefined();
  expect(mock.views).toContainEqual({ marginTop: -19 });
  // A measured one-line body keeps the reach; a longer body, which fills its
  // target, reaches no further than it must, and the words stay put.
  act(() => mock.layouts.at(-1)({ nativeEvent: { layout: { height: 21 } } }));
  expect(body('Ana: Hi')).toMatchObject({ minHeight: 48, paddingTop: 23 });
  act(() => mock.layouts.at(-1)({ nativeEvent: { layout: { height: 30 } } }));
  expect(body('Ana: Hi')).toMatchObject({ minHeight: 48, paddingTop: 14 });
  expect(outer()).toEqual({ marginTop: -10 });
  act(() => mock.layouts.at(-1)({ nativeEvent: { layout: { height: 42 } } }));
  expect(body('Ana: Hi')).toMatchObject({ minHeight: 48, justifyContent: 'center', paddingVertical: 4 });
  expect(body('Ana: Hi').paddingTop).toBeUndefined();
  mock.targets = []; mock.views = []; mock.layouts = [];
  mount();
  expect(flat(mock.targets.find((target) => Array.isArray(target.accessibilityActions)).style)).toMatchObject({ minHeight: 48, justifyContent: 'center', paddingVertical: 4 });
  // A body with nothing to reach is not measured.
  expect(mock.layouts).toHaveLength(0);
  expect(mock.views.filter(Boolean)).not.toContainEqual(expect.objectContaining({ marginTop: expect.any(Number) }));
  // Until no screen reader is known to run (probe pending, failed, or a reader
  // on), the body keeps its own frame so the elements in the line above stay
  // apart for touch exploration.
  for (const [reader, knownOff] of [[false, false], [true, false]]) {
    mock.targets = []; mock.views = []; mock.reader = reader; mock.readerKnownOff = knownOff;
    render(<NativeMessageActions sourceKind="channel" messageID="m2" reachAbove={19} accessibilityLabel="Bo: Hi" onCompose={mock.compose}>Hi</NativeMessageActions>);
    expect(body('Bo: Hi')).toMatchObject({ minHeight: 48, justifyContent: 'center', paddingVertical: 4 });
    expect(mock.views.filter(Boolean)).not.toContainEqual(expect.objectContaining({ marginTop: expect.any(Number) }));
  }
});
it('Android opens the same one menu as iPhone, never a run of dialogs', async () => {
  mock.platform.OS = 'android'; mount(); hold();
  await screen.findByRole('menu');
  expect(shown()).toEqual(['Reply', 'Save for later', 'Remind me…', 'Edit message']);
  expect(mock.alert).not.toHaveBeenCalled(); expect(mock.sheet).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
  await waitFor(() => expect(mock.compose).toHaveBeenCalledWith('reply'));
});
// A phone opens the keyboard only for the window in front, and until the menu
// has gone that is the menu's: Reply then gave the field a cursor and no keys.
it.each([['ios', () => mock.gone()], ['android', () => mock.inFront()]])('%s hands Reply to the message field once the menu has gone, and once only', async (os, menuGone) => {
  mock.platform.OS = os;
  mount(); hold();
  await screen.findByRole('menu');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reply' })); });
  expect(screen.queryByRole('menu')).toBeNull();
  // The page hears of the press at once, so that it keeps what is typed until then.
  expect(mock.chosen).toHaveBeenCalledTimes(1);
  expect(mock.compose).not.toHaveBeenCalled();
  await act(async () => { menuGone(); });
  expect(mock.compose).toHaveBeenCalledTimes(1);
  // The timer that covers a phone that says nothing adds no second one.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 650)); });
  expect(mock.compose).toHaveBeenCalledTimes(1);
});
it.each(['ios', 'android'])('%s starts an edit at once: it opens no keyboard, so it waits for nothing', async (os) => {
  mock.platform.OS = os;
  mount(); hold();
  await screen.findByRole('menu');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Edit message' })); });
  expect(mock.compose).toHaveBeenCalledWith('edit');
  expect(mock.chosen).not.toHaveBeenCalled();
});
it.each(['message', 'source', 'disabled', 'unmount'])('refuses a retained hold menu item after %s changes', async (change) => {
  const view = mount(); hold();
  await screen.findByRole('menu');
  const edit = mock.menus.at(-1).find((item) => item.id === 'edit');
  if (change === 'unmount') view.unmount();
  else view.rerender(<NativeMessageActions sourceKind={change === 'source' ? 'channel' : 'private'}
    messageID={change === 'message' ? 'm2' : 'm1'} enabled={change !== 'disabled'} onCompose={mock.compose}>Other</NativeMessageActions>);
  // The change closes the menu; an item kept from before it does nothing.
  if (change !== 'unmount') expect(screen.queryByRole('menu')).toBeNull();
  await act(async () => { edit.onPress(); });
  expect(mock.compose).not.toHaveBeenCalled();
});
it.each(['message', 'source', 'disabled', 'unmount'])('discards an in-flight hold menu response after %s changes', async (change) => {
  let finish;
  mock.rpc.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = mount();
  hold();
  await waitFor(() => expect(mock.rpc).toHaveBeenCalledTimes(1));
  const props = { sourceKind: change === 'source' ? 'channel' : 'private', messageID: change === 'message' ? 'm2' : 'm1', onCompose: mock.compose };
  if (change === 'unmount') view.unmount();
  else view.rerender(<NativeMessageActions {...props} enabled={change !== 'disabled'}>Other</NativeMessageActions>);
  await act(async () => finish({ data: state }));
  expect(mock.menus).toHaveLength(0);
  expect(mock.compose).not.toHaveBeenCalled();
  if (change === 'unmount') return;
  if (change === 'disabled') view.rerender(<NativeMessageActions {...props}>Other</NativeMessageActions>);
  hold('Other');
  fireEvent.click(await screen.findByRole('button', { name: 'Reply' }));
  await waitFor(() => expect(mock.compose).toHaveBeenCalledWith('reply'));
  expect(mock.rpc).toHaveBeenLastCalledWith('get_member_message_actions',
    { p_source_kind: props.sourceKind, p_message_id: props.messageID });
});
it('loading disables repeat actions and a denied request says why, with nothing changed', async () => {
  let finish; mock.rpc.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  mount(); const row = screen.getByRole('button', { name: 'Message' }); fireEvent.contextMenu(row);
  expect(row).toBeDisabled();
  await waitFor(() => expect(finish).toEqual(expect.any(Function)));
  await act(async () => finish({ error: new Error('denied') }));
  // Ledger 1438: a failed menu open says the actions could not be shown; nothing was being saved.
  expect(screen.getByText('Actions unavailable: Union Ground could not read this message just now. Try again.')).toBeInTheDocument(); expect(row).toBeEnabled();
  expect(screen.queryByText(/^Not saved/)).toBeNull();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(mock.sheet).not.toHaveBeenCalled();
});

// UX-UG-NATIVE-MESSAGE-ACTIONS-POLISH-BATCH-20261111 (#8304): with the
// saved member language Spanish, the menu, the row's names and the failure
// notice are Spanish; the choice ids and requests stay the same. Record #13584
// makes it one menu on both phones.
it.each(['ios', 'android'])('%s shows the hold menu in the saved Spanish and keeps each item wired to its id', async (os) => {
  mock.language = 'es'; mock.platform.OS = os;
  mount();
  expect(mock.targets.find((props) => props.accessibilityHint)?.accessibilityHint)
    .toBe('Abre las acciones. Sin lector de pantalla, dos toques marcan o quitan Me gusta.');
  expect(mock.targets.find((props) => props.accessibilityActions)?.accessibilityActions.map((action) => action.label))
    .toEqual(['Acciones del mensaje', 'Acciones del mensaje', 'Responder', 'Reaccionar', 'Recordarme…']);
  hold();
  await screen.findByRole('menu');
  expect(shown()).toEqual(['Responder', 'Guardar para después', 'Recordarme…', 'Editar mensaje']);
  fireEvent.click(screen.getByRole('button', { name: 'Responder' }));
  await waitFor(() => expect(mock.compose).toHaveBeenCalledWith('reply'));
  expect(mock.sheet).not.toHaveBeenCalled(); expect(mock.alert).not.toHaveBeenCalled();
});
it('a set reminder offers Quitar recordatorios in the saved Spanish, the same on Android', async () => {
  mock.language = 'es'; mock.platform.OS = 'android';
  mock.rpc.mockResolvedValue({ data: { ...state, saved: true, reminders: [{ id: 'r1' }] } });
  mount(); hold();
  await screen.findByRole('menu');
  expect(shown()).toEqual(['Responder', 'Quitar de Para después', 'Quitar recordatorios', 'Editar mensaje']);
  expect(mock.alert).not.toHaveBeenCalled();
});
it.each(['ios', 'android'])('%s shows the busy row and the failure, which says why, in the saved Spanish', async (os) => {
  mock.language = 'es'; mock.platform.OS = os;
  let finish; mock.rpc.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  mount(); const row = screen.getByRole('button', { name: 'Message' }); fireEvent.contextMenu(row);
  expect(row).toBeDisabled();
  await waitFor(() => expect(finish).toEqual(expect.any(Function)));
  await act(async () => finish({ error: new Error('denied') }));
  expect(screen.getByText('Acciones no disponibles: Union Ground no pudo leer este mensaje ahora. Inténtalo de nuevo.')).toBeInTheDocument();
  expect(row).toBeEnabled();
  expect(screen.queryByText('Acciones del mensaje')).toBeNull();
});
