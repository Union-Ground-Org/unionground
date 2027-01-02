// @vitest-environment jsdom
// #16015: the Actions window and the reminder picker take turns over one page.
// An iPhone refuses a window asked for while another is up or still leaving,
// says nothing, and React Native does not ask again; Android shows both.
import { act, createContext, createElement as h, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import { Alert, Dimensions, Platform, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { connectedActionsCopy } from '../lib/connectedWorkflowsCopy';
import palette from '../theme/palette.json';

const LEAVES_MS = 300;
// A page under another one: not in use, and its windows never come up on an iPhone.
const Covered = createContext(false);
const phone = vi.hoisted(() => ({ up: new Set<object>(), refuse: '' as '' | 'next', elsewhere: false }));
vi.mock('../lib/useSessionViewerTimeZone', async () => {
  const { heldClock } = await import('../testing/heldClock');
  return { useSessionViewerTimeZone: () => heldClock };
});
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  function Modal({ visible = true, children, onShow, onDismiss }: { visible?: boolean; children?: ReactNode; onShow?: () => void; onDismiss?: () => void }) {
    const [shown, setShown] = useState(false);
    const me = useRef({}).current;
    const covered = useContext(Covered);
    const report = useRef({ onShow, onDismiss });
    report.current = { onShow, onDismiss };
    useEffect(() => {
      if (!visible) return undefined;
      const ios = Platform.OS === 'ios';
      if (phone.refuse === 'next') { phone.refuse = ''; return undefined; }
      if (ios && (covered || phone.up.size > 0)) return undefined;
      phone.up.add(me); setShown(true);
      setTimeout(() => report.current.onShow?.(), 0);
      return () => {
        // An iPhone slides the window away and draws it until then.
        if (!ios) setShown(false);
        setTimeout(() => { phone.up.delete(me); if (ios) { setShown(false); report.current.onDismiss?.(); } }, LEAVES_MS);
      };
    }, [visible, me, covered]);
    return shown ? h('div', { role: 'dialog' }, children) : null;
  }
  const ScrollView = ({ children }: { children?: ReactNode }) => h('div', { 'data-scroll': '' }, children);
  return { ...standIn, Modal, ScrollView };
});
const port = vi.hoisted(() => ({ context: vi.fn(), remind: vi.fn(), time: 0 }));
vi.mock('expo-router', () => ({ useIsFocused: () => !useContext(Covered) && !phone.elsewhere, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('./EventDiscussionReader', () => ({ EventDiscussionReader: () => null }));
vi.mock('./ConnectedTaskEditor', () => ({ ConnectedTaskEditor: () => null }));
vi.mock('./TaskQuickAddSheet', () => ({ TaskQuickAdd: () => null }));
vi.mock('./NativeMessageActions', () => ({ NativeMessageActions: () => null }));
type WorkflowModule = typeof import('../lib/connectedWorkflows');
vi.mock('../lib/connectedWorkflows', async (original) => ({
  ...(await original<WorkflowModule>()), connectedWorkflowApi: () => ({ context: port.context, remind: port.remind }),
}));
const session = { access_token: 'token-a', user: { id: 'member-a' } } as Session;
const appIn = (language: 'en' | 'es') => ({ mode: 'authenticated', session, organizationID: 'org-a', memberLanguage: language,
  dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language } },
  chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }], authorizedRoles: ['admin'], chapterRoles: ['admin'], organizationRoles: [] as string[],
  resumeDraftReads: { dashboard: true, memberships: true, staff: true } });
let app = appIn('en');
vi.mock('../state/AppProvider', () => ({ useApp: () => { syncResumeDraftContext(app); return app; } }));
import { WorkflowActions } from './WorkflowActions';
import { useNotShown } from '../lib/useSheetTurn';
import { AppCoverContext, type WindowsUnderCover } from '../lib/appCover';

const nativeRequire = createRequire(import.meta.url);
const pickerPath = nativeRequire.resolve('@react-native-community/datetimepicker');
const previousPicker = nativeRequire.cache[pickerPath];
let screen: Rendered | null = null;
const page = () => screen!.container;
const copy = () => connectedActionsCopy[app.memberLanguage];
const words = () => app.memberLanguage === 'es' ? { set: 'Crear recordatorio', cancel: 'Cancelar', title: 'No se abrió «Crear recordatorio»', body: 'No se creó ningún recordatorio. Vuelve a intentarlo.' }
  : { set: 'Set reminder', cancel: 'Cancel', title: '“Set reminder” did not open', body: 'No reminder was set. Try again.' };
const button = (label: string) => page().querySelector<HTMLElement>(`[role="button"][aria-label="${label}"]`);
// In steps, so the page draws between them as it does on a phone.
const pass = async (ms: number) => { for (let done = 0; done < ms; done += 50) await act(async () => { await vi.advanceTimersByTimeAsync(50); }); };
const remindChoice = () => [...page().querySelectorAll<HTMLElement>('[role="button"]')].find((one) => one.textContent === copy().remind);
const actionsUp = () => remindChoice() !== undefined;
const actions = () => h(WorkflowActions, { kind: 'task', id: 'task-a', recordTitle: 'Planning' });
async function openActions(language: 'en' | 'es' = 'en') {
  app = appIn(language);
  screen = await render(actions());
  await press(getExposed(page(), `${copy().taskActions}: Planning`));
  await pass(100);
}
async function chooseTime() {
  await press(getExposed(page(), /^Reminder time, currently /));
  await press(getExposed(page(), 'Native datetime'));
}
async function remindMe() { await press(remindChoice()!); await act(async () => {}); }

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(nativeRequire.cache, pickerPath, { configurable: true, writable: true, value: { id: pickerPath, filename: pickerPath, loaded: true,
    exports: { default: ({ mode, onChange }: { mode: string; onChange: (event: unknown) => void }) =>
      h('button', { 'aria-label': `Native ${mode}`, onClick: () => onChange({ type: 'set', nativeEvent: { timestamp: port.time } }) }, mode) } } });
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  phone.up.clear(); phone.refuse = ''; phone.elsewhere = false;
  port.time = Date.now() + 172_800_000;
  port.context.mockReset().mockResolvedValue({ available: true, canMessage: false, canRemind: true, reference: { kind: 'task', id: 'task-a' }, sourceLinks: [] });
  port.remind.mockReset().mockResolvedValue({});
});
afterEach(async () => {
  await screen?.unmount(); screen = null; vi.restoreAllMocks(); vi.useRealTimers(); setPlatform('ios');
  if (previousPicker) Object.defineProperty(nativeRequire.cache, pickerPath, { configurable: true, writable: true, value: previousPicker });
  else Reflect.deleteProperty(nativeRequire.cache, pickerPath);
});

describe('the Actions window and the reminder picker (#16015)', () => {
  it('open one after the other on an iPhone, there and back, twice, through to a saved reminder', async () => {
    const told = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    await openActions();
    for (let round = 0; round < 2; round += 1) {
      expect(actionsUp()).toBe(true);
      await remindMe();
      expect(button(words().set)).toBeNull();
      await pass(500);
      expect(button(words().set)).not.toBeNull();
      if (round === 0) await press(getExposed(page(), words().cancel));
      else {
        await chooseTime();
        await press(button(words().set)!);
        await pass(100);
        // Still sliding away: it shows what was saved, not an empty form.
        expect(button(words().set)).not.toBeNull();
        expect(page().textContent).not.toContain('Choose date and time');
      }
      await pass(900);
    }
    expect(port.remind).toHaveBeenCalledTimes(1);
    expect(actionsUp()).toBe(true);
    expect(page().textContent).toContain(copy().reminderSet);
    await pass(10_000);
    expect(told).not.toHaveBeenCalled();
  });

  it('say nothing for the same record on a page under this one', async () => {
    const told = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    screen = await render(h('div', null, h(Covered.Provider, { value: true }, actions()), h('div', { 'data-owner': 'top' }, actions())));
    await press(getExposed(page().querySelector<HTMLElement>('[data-owner="top"]')!, `${copy().taskActions}: Planning`));
    await pass(100);
    await remindMe();
    await pass(10_000);
    expect(button(words().set)).not.toBeNull();
    await chooseTime();
    await press(button(words().set)!);
    await pass(10_000);
    expect(port.remind).toHaveBeenCalledTimes(1);
    expect(told).not.toHaveBeenCalled();
    // #16033: the page underneath took the notice, and the picker stood there empty.
    expect(button(words().set)).toBeNull();
    expect(page().querySelector('[data-owner="top"]')!.textContent).toContain(copy().reminderSet);
  });

  // #16221: a notification opens another page under the open
  // window. The reminder was saved, and nothing said so; a second press sent it again.
  it.each<'ios' | 'android'>(['ios', 'android'])('say it was saved, and send it once, when another page came under the open window on %s', async (os) => {
    setPlatform(os);
    await openActions();
    await remindMe();
    await pass(500);
    await press(getExposed(page(), /^Reminder time, currently /));
    if (os === 'ios') await press(getExposed(page(), 'Native datetime'));
    else { await press(getExposed(page(), 'Native date')); await press(getExposed(page(), 'Native time')); }
    phone.elsewhere = true;
    await screen!.rerender(actions());
    await press(button(words().set)!);
    const again = button(words().set);
    if (again) await press(again);
    await pass(2_000);
    expect(port.remind).toHaveBeenCalledTimes(1);
    expect(button(words().set)).toBeNull();
    expect(page().textContent).toContain(copy().reminderSet);
  });

  // The same, with the page built again before the answer came: the window stood
  // there with the chosen time, and its button did nothing and said nothing.
  it.each<'ios' | 'android'>(['ios', 'android'])('say it was saved when the page under another one was built again while it was sent on %s', async (os) => {
    setPlatform(os);
    let answer: (value: object) => void = () => {};
    port.remind.mockImplementation(() => new Promise<object>((resolve) => { answer = resolve; }));
    await openActions();
    await remindMe();
    await pass(500);
    await press(getExposed(page(), /^Reminder time, currently /));
    if (os === 'ios') await press(getExposed(page(), 'Native datetime'));
    else { await press(getExposed(page(), 'Native date')); await press(getExposed(page(), 'Native time')); }
    phone.elsewhere = true;
    await screen!.rerender(actions());
    await press(button(words().set)!);
    await screen!.unmount();
    await pass(500);
    await act(async () => { answer({}); });
    screen = await render(actions());
    await pass(2_000);
    await press(button(words().set)!);
    await pass(2_000);
    expect(port.remind).toHaveBeenCalledTimes(1);
    expect(button(words().set)).toBeNull();
    expect(page().textContent).toContain(copy().reminderSet);
  });

  // #16033: a long title left no room for the actions, and none for the date.
  it.each<['ios' | 'android', number]>([['ios', 3.571], ['android', 2]])('save a reminder at the largest text in Spanish on %s, with the whole of each window scrolling', async (os, fontScale) => {
    setPlatform(os);
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 402, height: 874, scale: 3, fontScale });
    await openActions('es');
    const allScroll = () => [...page().querySelectorAll('[role="dialog"] [role="heading"], [role="dialog"] [role="button"][aria-label]')]
      .filter((element) => element.closest('[data-scroll]') === null).map((element) => element.getAttribute('aria-label') ?? element.textContent);
    // Only the dimmed page around the window stays where it is.
    expect(allScroll()).toEqual([copy().cancel]);
    await remindMe();
    await pass(500);
    expect(allScroll()).toEqual([]);
    await press(getExposed(page(), /^Hora del recordatorio, actualmente /));
    if (os === 'ios') await press(getExposed(page(), 'Native datetime'));
    else { await press(getExposed(page(), 'Native date')); await press(getExposed(page(), 'Native time')); }
    await press(button(words().set)!);
    await pass(900);
    expect(port.remind).toHaveBeenCalledTimes(1);
    expect(page().textContent).toContain(copy().reminderSet);
  });

  it('say it once the person is back when the page was covered while the picker was refused', async () => {
    const told = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    const at = (covered: boolean) => h(Covered.Provider, { value: covered }, actions());
    screen = await render(at(false));
    await press(getExposed(page(), `${copy().taskActions}: Planning`));
    await pass(100);
    phone.refuse = 'next';
    await remindMe();
    await pass(1_000);
    // The refused window is not asked for again when the page comes back.
    phone.refuse = 'next';
    await screen.rerender(at(true));
    await pass(10_000);
    expect(told).not.toHaveBeenCalled();
    phone.refuse = 'next';
    await screen.rerender(at(false));
    await pass(5_000);
    expect(told.mock.calls.map((call) => call.slice(0, 2))).toEqual([[words().title, words().body]]);
    expect(actionsUp()).toBe(true);
    phone.refuse = '';
    await remindMe();
    await pass(500);
    expect(button(words().set)).not.toBeNull();
  });

  // #16221: the app lock holds a new window back until Unlock. After four seconds
  // that counted as refused: the window was closed, and a notice said so.
  it.each<['ios' | 'android', boolean]>([['ios', false], ['ios', true], ['android', false], ['android', true]])('wait behind the app lock on %s and come up after Unlock without a notice (page built again under the lock: %s)', async (os, rebuilt) => {
    setPlatform(os);
    const told = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    const under = (windows: WindowsUnderCover) => h(AppCoverContext.Provider, { value: windows }, actions());
    app = appIn('en');
    screen = await render(under('none'));
    await press(getExposed(page(), `${copy().taskActions}: Planning`));
    await pass(100);
    if (rebuilt) {
      await remindMe();
      await pass(500);
      await screen.unmount();
      await pass(500);
      screen = await render(under('covered'));
    } else {
      // The lock comes while the first window still leaves, so the picker has not come up yet.
      if (os === 'ios') { await remindMe(); await screen.rerender(under('covered')); }
      else { await screen.rerender(under('covered')); await remindMe(); }
    }
    await pass(10_000);
    expect(button(words().set)).toBeNull();
    expect(told).not.toHaveBeenCalled();
    await screen.rerender(under('none'));
    await pass(1_000);
    expect(button(words().set)).not.toBeNull();
    await pass(10_000);
    expect(button(words().set)).not.toBeNull();
    expect(told).not.toHaveBeenCalled();
  });

  it('still say it after Unlock when the phone then refuses the window', async () => {
    const told = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    const under = (windows: WindowsUnderCover) => h(AppCoverContext.Provider, { value: windows }, actions());
    app = appIn('en');
    screen = await render(under('none'));
    await press(getExposed(page(), `${copy().taskActions}: Planning`));
    await pass(100);
    await remindMe();
    await screen.rerender(under('covered'));
    await pass(10_000);
    phone.refuse = 'next';
    await screen.rerender(under('none'));
    await pass(5_000);
    expect(told.mock.calls.map((call) => call.slice(0, 2))).toEqual([[words().title, words().body]]);
    expect(actionsUp()).toBe(true);
  });

  it('open the picker again when the sign-in renews while it leaves', async () => {
    const told = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    await openActions();
    await remindMe();
    await pass(500);
    app = { ...app, session: { ...session, access_token: 'token-b' } as Session };
    await screen!.rerender(actions());
    await pass(1_500);
    expect(button(words().set)).not.toBeNull();
    await pass(10_000);
    expect(button(words().set)).not.toBeNull();
    expect(told).not.toHaveBeenCalled();
  });

  it('do not let the page wait for a window that a held reminder already put up', async () => {
    const waited = vi.fn();
    function Page() {
      const [open, setOpen] = useState(false);
      const shown = useNotShown(open ? 'actions' : null, waited);
      return h(WorkflowActions, { kind: 'task', id: 'task-a', recordTitle: 'Planning', visible: open, onVisibleChange: setOpen, onShown: shown });
    }
    await openActions();
    await remindMe();
    await pass(500);
    await screen!.unmount();
    await pass(500);
    screen = await render(h(Page));
    await pass(1_500);
    port.remind.mockReturnValue(new Promise(() => {}));
    await chooseTime();
    await press(button(words().set)!);
    await pass(10_000);
    expect(port.remind).toHaveBeenCalledTimes(1);
    expect(waited).not.toHaveBeenCalled();
  });

  it('change in the same press on Android, as before', async () => {
    setPlatform('android');
    await openActions();
    await remindMe();
    expect(button(words().set)).not.toBeNull();
    await press(getExposed(page(), words().cancel));
    expect(actionsUp()).toBe(true);
  });

  it.each<'en' | 'es'>(['en', 'es'])('say that no reminder was set when the picker cannot open, in %s, and open it the next time', async (language) => {
    const told = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    await openActions(language);
    phone.refuse = 'next';
    await remindMe();
    await pass(5_000);
    expect(told.mock.calls.map((call) => call.slice(0, 2))).toEqual([[words().title, words().body]]);
    expect(port.remind).not.toHaveBeenCalled();
    expect(actionsUp()).toBe(true);
    await remindMe();
    await pass(500);
    expect(button(words().set)).not.toBeNull();
    await pass(10_000);
    expect(told).toHaveBeenCalledTimes(1);
  });
});
