// @vitest-environment jsdom
// #16084: on an iPhone the app lock was a window of its own. The phone refuses
// a second window while one is open, so with a menu or a sheet open the lock
// never came, and the page could be read by whoever held the phone.
import { act, createElement as h, useEffect, useRef, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keyboard, Platform, Pressable, TextInput, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';

const phone = vi.hoisted(() => ({ up: new Set<object>(), alerts: [] as string[], covered: [] as [boolean, boolean][], native: true, front: new Set<(state: string) => void>() }));
vi.mock('../../modules/covered-alerts/src/CoveredAlertsModule', () => ({
  get default() { return phone.native ? { coverAlertsAsync: async (covered: boolean, keep: boolean) => { phone.covered.push([covered, keep]); } } : null; },
}));
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  // An iPhone refuses a window while another is up, says nothing and is not asked again.
  function Modal({ visible = true, children }: { visible?: boolean; children?: ReactNode }) {
    const [shown, setShown] = useState(false);
    const me = useRef({}).current;
    useEffect(() => {
      if (!visible || (Platform.OS === 'ios' && phone.up.size > 0)) return undefined;
      phone.up.add(me); setShown(true);
      return () => { phone.up.delete(me); setShown(false); };
    }, [visible, me]);
    return visible && shown ? h('section', { role: 'dialog' }, children) : null;
  }
  return { ...standIn, Modal, Alert: { alert: (title: string, _: unknown, buttons?: { onPress?: () => void }[]) => { phone.alerts.push(title); download.button = buttons?.[0]?.onPress; } },
    AppState: { currentState: 'active', addEventListener: (_: string, heard: (state: string) => void) => { phone.front.add(heard); return { remove: () => { phone.front.delete(heard); } }; } } };
});
vi.mock('react-native-screens', () => ({ FullWindowOverlay: ({ children }: { children?: ReactNode }) => h('aside', { 'data-overlay': '' }, children) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ background: '#fff' }) }));
import { Alert } from 'react-native';
import { shareMyReportsCsv } from '../services/myReportsExport';
import { AppCoverContext, appCover } from '../lib/appCover';
import { holdAlerts, useAlertsUnderCover } from '../lib/coveredAlerts';
import { Modal } from './AdaptiveModal';
import { AppCoverLayer } from './AppCoverLayer';

const download = vi.hoisted(() => ({ write: vi.fn(), share: vi.fn(), clean: vi.fn(), button: undefined as (() => void) | undefined }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: download.share }));
vi.mock('../services/attachments', () => ({
  createOpaqueAttachmentCacheFile: async () => ({ uri: 'cache:report', write: download.write }),
  cleanupLocalURI: download.clean,
}));

let screen: Rendered | null = null;
function Field() { const [words, setWords] = useState(''); return h(TextInput, { accessibilityLabel: 'Note', value: words, onChangeText: setWords }); }
function Page({ second }: { second: boolean }) {
  const [open, setOpen] = useState(false);
  return h('main', null, h(Pressable, { accessibilityLabel: 'Open the sheet', onPress: () => setOpen(true) }),
    h(Modal, { visible: open }, h(Field)), h(Modal, { visible: second }, h('span', null, 'second')));
}
function App({ locked, signingOut = false, pathname = '/task/1', second = false }: { locked: boolean; signingOut?: boolean; pathname?: string; second?: boolean }) {
  const cover = appCover({ deletionShown: false, privacyCovered: false, locked, signingOut, pathname });
  useAlertsUnderCover(cover.windows, 'maria', signingOut);
  return h('div', null, h(AppCoverContext.Provider, { value: cover.windows }, h(Page, { second })),
    h(AppCoverLayer, { shown: cover.shown }, h('span', null, 'Union Ground is locked')));
}
const show = async (props: Parameters<typeof App>[0]) => { if (screen) await screen.rerender(h(App, props)); else screen = await render(h(App, props)); };
const page = () => screen!.container;
const lock = () => [...page().querySelectorAll('span')].find((one) => one.textContent === 'Union Ground is locked') ?? null;
const note = () => page().querySelector<HTMLInputElement>('[aria-label="Note"]');

beforeEach(() => { phone.up.clear(); phone.alerts = []; phone.covered = []; phone.native = true; holdAlerts(false, 'maria'); phone.covered = []; });
afterEach(async () => { await screen?.unmount(); screen = null; vi.restoreAllMocks(); setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('the app lock over an open window on %s (#16084)', (os) => {
  beforeEach(() => setPlatform(os));

  it('comes, hides what is open from eyes, fingers and a screen reader, and gives it back as it was', async () => {
    const dismiss = vi.spyOn(Keyboard, 'dismiss');
    await show({ locked: false });
    await press(getExposed(page(), 'Open the sheet'));
    await type(note()!, 'Bring the sheets');
    await show({ locked: true });
    expect(lock()).not.toBeNull();
    expect(lock()!.closest('[data-overlay]') !== null).toBe(os === 'ios');
    const sheet = note()!.closest('[role="dialog"]')!;
    expect(sheet.querySelector('[data-testid="plain-cover"]')).not.toBeNull();
    expect(note()!.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(dismiss).toHaveBeenCalled();
    await show({ locked: false });
    expect(lock()).toBeNull();
    expect(note()!.value).toBe('Bring the sheets');
    expect(note()!.closest('[aria-hidden="true"]')).toBeNull();
    expect(page().querySelector('[data-testid="plain-cover"]')).toBeNull();
  });

  // #16275: private pages stayed open and readable until the server had answered.
  it.each(['/conversation/1', '/offline'])('hides everything on %s from the confirmed press until a sign-out is settled', async (pathname) => {
    await show({ locked: false, pathname });
    await press(getExposed(page(), 'Open the sheet'));
    await type(note()!, 'Bring the sheets');
    await show({ locked: false, signingOut: true, pathname });
    expect(lock()).not.toBeNull();
    expect(note()!.closest('[aria-hidden="true"]')).not.toBeNull();
    // Coming back from the background lays the cover anew.
    await act(async () => { for (const heard of phone.front) heard('active'); });
    expect(lock()).not.toBeNull();
    // A sign-out that failed gives the page back.
    await show({ locked: false, pathname });
    expect(lock()).toBeNull();
    expect(note()!.value).toBe('Bring the sheets');
  });

  it('lets no new window come up over it, and shows that one after Unlock', async () => {
    await show({ locked: true });
    await show({ locked: true, second: true });
    expect(page().textContent).not.toContain('second');
    await show({ locked: false, second: true });
    expect(page().textContent).toContain('second');
  });

  it('closes open windows for the saved guides, which stay readable while locked', async () => {
    await show({ locked: false });
    await press(getExposed(page(), 'Open the sheet'));
    await show({ locked: true });
    await show({ locked: true, pathname: '/offline' });
    expect(lock()).toBeNull();
    expect(note()).toBeNull();
  });

  it('gives no alert back over the saved guides, only after Unlock', async () => {
    await show({ locked: false });
    await show({ locked: true });
    Alert.alert('Delete this?');
    await show({ locked: true, pathname: '/offline' });
    expect(phone.alerts).toEqual([]);
    expect(phone.covered).toEqual([[true, true]]);
    await show({ locked: false, pathname: '/offline' });
    expect(phone.alerts).toEqual(['Delete this?']);
    expect(phone.covered).toEqual([[true, true], [false, true]]);
  });
});

it('lays the iPhone lock anew when the app is in front again, so one that found no window in the background still comes', async () => {
  await show({ locked: true });
  const first = lock()!.closest('[data-overlay]');
  await act(async () => { phone.front.forEach((heard) => heard('inactive')); });
  expect(lock()!.closest('[data-overlay]')).toBe(first);
  await act(async () => { phone.front.forEach((heard) => heard('active')); });
  expect(lock()!.closest('[data-overlay]')).not.toBeNull();
  expect(lock()!.closest('[data-overlay]')).not.toBe(first);
});

describe('alerts under the lock (#16084)', () => {
  it('hides an open one, holds a new one, and gives both back to the same person', () => {
    holdAlerts(true, 'maria');
    Alert.alert('Delete this?');
    expect(phone.alerts).toEqual([]);
    holdAlerts(false, 'maria');
    expect(phone.alerts).toEqual(['Delete this?']);
    expect(phone.covered).toEqual([[true, true], [false, true]]);
  });

  it('drops them when somebody signs out under the lock', () => {
    holdAlerts(true, 'maria');
    Alert.alert('Delete this?');
    holdAlerts(false, null);
    holdAlerts(false, 'pat');
    expect(phone.alerts).toEqual([]);
    expect(phone.covered).toEqual([[true, true], [false, false]]);
  });

  it('drops them when another person comes while the app stays covered', () => {
    holdAlerts(true, 'maria');
    Alert.alert('Delete this?');
    holdAlerts(true, 'pat');
    holdAlerts(false, 'pat');
    expect(phone.alerts).toEqual([]);
    expect(phone.covered).toEqual([[true, true], [false, false], [true, true], [false, true]]);
  });

  it('does not release a file on an MFA or recovery screen with the same persisted login', async () => {
    vi.clearAllMocks();
    download.clean.mockResolvedValue(undefined);
    holdAlerts(true, 'maria', { reader: undefined });
    const result = shareMyReportsCsv('private', () => true, 'Reports');
    await vi.waitFor(() => expect(download.write).toHaveBeenCalledOnce());
    holdAlerts(false, 'maria', { reader: null });
    await expect(result).rejects.toThrow();
    holdAlerts(false, 'maria', { reader: 'maria' });
    expect(download.share).not.toHaveBeenCalled();
    expect(download.clean).toHaveBeenCalledWith('cache:report');
  });

  it('keeps the original Android question through the lock and allows the answer on Unlock', () => {
    setPlatform('android');
    const answer = vi.fn();
    Alert.alert('Continue?', undefined, [{ text: 'Yes', onPress: answer }]);
    holdAlerts(true, 'maria');
    download.button?.();
    expect(answer).not.toHaveBeenCalled();
    holdAlerts(false, 'maria');
    download.button?.();
    expect(answer).toHaveBeenCalledOnce();
  });

  it('ignores an old Android dialog button even after the same person signs back in', () => {
    setPlatform('android');
    const remove = vi.fn();
    Alert.alert('Delete this?', undefined, [{ text: 'Delete', onPress: remove }]);
    holdAlerts(true, 'maria');
    holdAlerts(false, null);
    holdAlerts(false, 'maria');
    download.button?.();
    expect(remove).not.toHaveBeenCalled();
  });

  it.each(['unlock', 'change role', 'sign out'])('a download waits through saved guides and rechecks the reader: %s', async (exit) => {
    vi.clearAllMocks();
    download.clean.mockResolvedValue(undefined);
    let current = true;
    await show({ locked: false });
    download.write.mockImplementationOnce(() => holdAlerts(true, 'maria'));
    const result = shareMyReportsCsv('private', () => current, 'Reports').then(() => 'done', () => 'cancelled');
    await vi.waitFor(() => expect(download.write).toHaveBeenCalledOnce());
    await show({ locked: true, pathname: '/offline' });
    expect(download.share).not.toHaveBeenCalled();
    expect(download.clean).not.toHaveBeenCalled();
    if (exit === 'change role') current = false;
    holdAlerts(false, exit === 'sign out' ? null : 'maria');
    expect(await result).toBe(exit === 'unlock' ? 'done' : 'cancelled');
    expect(download.share).toHaveBeenCalledTimes(exit === 'unlock' ? 1 : 0);
    expect(download.clean).toHaveBeenCalledWith('cache:report');
  });

  it('works without the native part of an older build', () => {
    phone.native = false;
    holdAlerts(true, 'maria');
    Alert.alert('Late');
    holdAlerts(false, 'maria');
    expect(phone.alerts).toEqual(['Late']);
  });
});
