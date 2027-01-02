// @vitest-environment jsdom
import { queueAccessibilityAnnouncement } from '../lib/announce';
import { Alert } from 'react-native';
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { focusField, keyboardActionDock, liftLeavesCovered, resetKeyboardReveal } from '../testing/keyboardRevealStandIn';
import { clearHeldDrafts, syncedApp } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import {
  absent, checkAttempt, checklist, denied, fixture, offline, second, receipt, wire, mfa, missing, organization, reader, type Entrance, type Transport,
} from '../../../../tests/helpers/emergencyResolveFixture';
import { scenarios } from '../../../../tests/helpers/emergencyResolveScenarios';
import { MemberSupportScreen } from './MemberSupportScreen';

let client: Transport;
let view: Rendered | null = null;
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => client, captureSessionWriter: () => stubSessionWriter(() => client, reader),
}));
vi.mock('../../../../src/lib/sensitiveContentApi.js', async (original) => ({
  ...await original<object>(),
  sensitiveContentRpc: (bound: Transport, name: string, args: Record<string, unknown>) => bound.rpc(name, args),
}));
vi.mock('../state/AppProvider', () => ({
  useApp: () => syncedApp({
    mode: 'authenticated', memberLanguage: client.spanish ? 'es' : 'en', session: { user: { id: reader } },
    dashboard: { member: { id: reader, chapterID: 'chapter-1' } }, organizationID: organization,
    sampleHat: client.memberOnly ? 'member' : null, chosenStaffRole: client.memberOnly ? null : 'steward',
    chapterMemberships: [{ chapterID: 'chapter-1', selected: true }], authorizedRoles: ['steward'],
    organizationRoles: [], chapterRoles: ['steward'], locked: false, privacyCovered: false,
    sessionRestricted: false, sessionPinRestrictionConfirmed: false, sessionRestrictionPending: false,
    assuranceUnavailable: false, signOutBusy: false, regionalFormats: null,
  }),
}));
vi.mock('react-native', async () => (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/ui', async () => {
  const ui = (await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen;
  // Preserve the press target across the busy read, as ui.Button does.
  // The ordinary stand-in changes host types when a disabled reason appears.
  return { ...ui, Button: (props: Parameters<typeof ui.Button>[0]) => props.label === 'Mark alert resolved'
    ? h('button', { 'aria-label': props.label, disabled: props.disabled, onClick: props.onPress }, props.label)
    : h(ui.Button, props) };
});
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/announce', () => ({ queueAccessibilityAnnouncement: vi.fn(() => () => undefined), useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://portal.example.test' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: vi.fn() }), router: { push: vi.fn() } }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), warning: vi.fn(), select: vi.fn() } }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => 'Guide card' }));
vi.mock('../services/groupTimeZones', () => ({ HELD_ZONES: { released: false }, readGroupTimeZones: async () => ({ released: false }) }));

afterEach(async () => { await view?.unmount(); view = null; clearHeldDrafts(); resetKeyboardReveal(); setPlatform('ios'); });

// The scenarios are shared with the website's test and name its words; this edition's phone says committee member.
const phoneWords = (words: string) => words.replace('Steward', 'committee member');
const scenarioWords = (text: string) => `${text}\n${text.replace(/committee member/g, 'Steward')}`;
const ALERT_NAMES: Record<string, string> = { 'Alert a Steward now': 'Alert a committee member now', 'Alertar a tu Delegado/a ahora': 'Avisar ahora al comité' };

async function open(entry: Entrance, transport: Transport) {
  client = transport;
  const page = () => h<NonNullable<Parameters<typeof MemberSupportScreen>[0]>>(MemberSupportScreen,
    entry === 'leading' || entry === 'short' ? { openAlert: checklist } : {});
  const screen = await render(page());
  view = screen;
  const { container } = screen;
  return {
    container,
    text: () => scenarioWords(container.textContent ?? ''),
    shown: (words: string) => Boolean(container.textContent?.includes(phoneWords(words)) ||
      [...container.querySelectorAll('textarea')].some((field) => field.value === words)),
    holds: (words: string) => [...container.querySelectorAll('textarea')].some((field) => field.value === words),
    enabled: (name: string) => {
      if (!exposedNames(container).includes(name)) return false;
      const button = getExposed(container, name);
      return !button.matches(':disabled') && button.getAttribute('aria-disabled') !== 'true';
    },
    edit: (text: string) => type(getExposed(container, client.spanish ? 'Notas privadas del incidente' : 'Private incident notes'), text),
    press: async (scenarioName: string) => {
      const name = ALERT_NAMES[scenarioName] ?? scenarioName;
      if (name !== 'Alert a committee member now' && name !== 'Avisar ahora al comité') return press(getExposed(container,
        name === 'Marcar alerta como resuelta' ? 'Marcar la alerta como resuelta' : name));
      const dialog = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
      try {
        await press(getExposed(container, name));
        const send = dialog.mock.calls[0]?.[2]?.find((button) => button.style === 'destructive');
        await act(async () => { send?.onPress?.(); });
      } finally { dialog.mockRestore(); }
    },
    changeHat: () => screen.rerender(page()),
    settle: async (release: () => void) => { await act(async () => { release(); }); },
  };
}

describe.each(['own', 'leading', 'inline', 'short'] as const)('Resolve the alert on screen: native %s', (entry) => {
  const check = scenarios(open, entry);
  it("a stale refresh after a changed refusal cannot re-arm A", check.staleRead);
  if (entry === "own") describe.each(["en", "es"])("newerKept %s", (lang) => {
    it("shows both texts when the server stored both", () => check.bothStored(lang));
    it("says the same after Check my alert when that answer was lost (#16718)", () => check.bothStored(lang, true));
    it("keeps the draft and reports who was notified", () => check.kept(lang, 1));
    it("never calls a zero-reach draft saved", () => check.kept(lang, 0));
    it("never confirms a replay or loses the later edit", () => check.kept(lang, 0, true));
  });
  if (entry === "own") it("newerKept replay waits for an explicit send and only B can resolve", check.deliberateRetry);
  if (entry === "own") it("does not accept a replayed send as a save of later edits", check.sendReplay);
  it("refuses a receipt for a different attempt and leaves B for review", check.mismatched);
  it("explains a changed alert in Spanish", check.spanish);
  if (entry === "short") {
    it("a late answer about A says that the alert changed and keeps B open", () => check.overtaken());
    it("so does an A that got no answer", () => check.overtaken(offline));
    it("a press on A that closed B on today's database does not leave B open on the page", check.overtakenClosed);
    it("the first slow workspace cannot put A back after the changed-alert refresh", check.lateWorkspace);
  }
  it('sends the displayed revision even if the checklist was reused before pressing', check.transport);
  it('refreshes a changed attempt without closing B until a fresh press', check.changed);
  it('retries A with one key but gives same-time B a new key', check.retry);
  it('sends the checklist-only Resolve when the database names no alerts', check.legacy);
  it('never downgrades after PGRST202', () => check.unknown(missing));
  it('never downgrades after a bare 404', () => check.unknown(absent));
  if (entry !== 'own') it('ignores a late committee member refusal after switching to worker', check.scope);
  it('never auto-resolves B on the existing already-resolved refresh', check.control);
  it('rejects a replay of confirmed A despite later edits', check.replay);
  if (entry === 'short') {
    it('ignores delayed B after denial until authorized recovery', () => check.late(denied));
    it('ignores delayed B after MFA until authorized recovery', () => check.late(mfa));
    it('hides same-ID words after access refusal', () => check.refused(denied));
    it('hides same-ID words when MFA is required', () => check.refused(mfa));
  }
  it('recovers same-time B after confirmed A and a failed workspace read', check.recovery);
});

describe.each(['ios', 'android'] as const)('Resolve during a refresh on %s', (platform) => {
  it.each(['page', 'dock'])('own press starts on A and cannot finish on B (%s)', async (placement) => {
    setPlatform(platform);
    const transport = fixture('own');
    transport.send = { data: null, error: { code: 'ERROR', message: 'Gateway timeout' }, status: 504 };
    const screen = await open('own', transport);
    const { container } = screen;
    const editor = getExposed(container, 'Private incident notes');
    if (placement === 'dock') { await focusField(editor); await liftLeavesCovered(); }
    const actions = () => placement === 'dock' ? keyboardActionDock(container)! : container;
    await screen.press('Alert a committee member now');
    const draft = 'Call my other number';
    await screen.edit(draft);
    const held = getExposed(actions(), 'Mark alert resolved');
    held.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    transport.revision = wire.b; // same checklist, clock and saved text
    transport.answer = async () => receipt(wire.b);
    await press(getExposed(actions(), 'Check my alert'));
    expect(transport.hats).toHaveLength(2);
    expect(getExposed(container, 'Private incident notes')).toBe(editor);
    expect((editor as HTMLTextAreaElement).value).toBe(draft);
    held.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await press(held);
    expect(transport.calls).toEqual([]);
    expect(held.isConnected).toBe(false);
    await press(getExposed(actions(), 'Mark alert resolved'));
    expect(transport.calls).toHaveLength(1);
    checkAttempt(transport.calls[0]!, wire.b);
    expect(transport.sends).toHaveLength(1);
    expect((editor as HTMLTextAreaElement).value).toBe(draft);
  });
});

describe.each([false, true])('reviewing the latest alert with an unsaved draft (Spanish: %s)', (spanish) => {
  it.each([false, true])('keeps notes and ticks separate from B, including after a failed read (%s)', async (offlineFirst) => {
    const transport = fixture('own');
    transport.spanish = spanish;
    const screen = await open('own', transport);
    const draft = 'Ask for the afternoon shift';
    const editor = () => getExposed(screen.container, spanish ? 'Notas privadas del incidente' : 'Private incident notes');
    const tick = () => screen.container.querySelectorAll<HTMLElement>('[role=checkbox]')[1]!;
    await type(editor(), draft);
    await press(tick());
    transport.reopen();
    if (offlineFirst) transport.unavailable = offline;
    const action = spanish ? 'Marcar la alerta como resuelta' : 'Mark alert resolved';
    const announced = vi.mocked(queueAccessibilityAnnouncement).mockClear();
    await screen.press(action);
    const words = spanish ? 'La alerta cambió. Revisa la alerta más reciente antes de marcarla como resuelta.'
      : 'The alert changed. Review the latest alert before resolving it.';
    expect(screen.shown(words)).toBe(true);
    if (offlineFirst) {
      expect(screen.enabled(action)).toBe(false);
      transport.unavailable = null;
      await screen.press(spanish ? 'Reintentar' : 'Try again');
    }
    expect(announced.mock.calls.filter(([message]) => message === words)).toHaveLength(1);
    expect(screen.shown(second)).toBe(true);
    // The newer alert brought notes of its own (record 16060): both stand there, and
    // Save progress replaces neither before the member has chosen.
    expect(screen.shown(draft)).toBe(true);
    await screen.press(spanish ? 'Seguir con lo que escribí' : 'Go on with what I typed');
    expect((editor() as HTMLTextAreaElement).value).toBe(draft);
    expect(tick().getAttribute('aria-checked')).toBe('true');
    expect(transport.calls).toHaveLength(1);
    expect(transport.sends).toHaveLength(0);
    transport.answer = async () => receipt(wire.b);
    await screen.press(action);
    checkAttempt(transport.calls[1]!, wire.b);
  });
});
