// @vitest-environment jsdom
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { blurField, focusField, keyboardActionDock, keyboardReveal, lastRevealedBlock, lastRevealTarget, liftLeavesCovered, resetKeyboardReveal, RevealPage } from '../testing/keyboardRevealStandIn';

// UX-UNIONGROUND-NATIVE-PHONE-FORMS-KEYBOARD-COVERS-ACTION-UNDER-FIELD-20261130
// (record 11071): iOS lifts only a focused field above the keyboard. On a
// case's coordinator changes the case note, contact summary and deadline
// reason each lift their Save button with them; each limit line sits above
// its field, read before typing. Harness from CoordinatorCaseWritesCard.test.tsx.
const port = vi.hoisted(() => ({
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>>(),
  language: 'en' as 'en' | 'es',
  pick: 0,
  check: vi.fn<() => Promise<'current' | 'unavailable' | 'changed'>>(),
  deadlineMs: null as number | null,
  // The session writer refuses before sending (its own WriterSessionChanged).
  writerRefuses: false,
}));
// #9440: a shorter write deadline for the timeout rows only.
type ReadDeadlineModule = typeof import('../lib/readDeadline');
vi.mock('../lib/readDeadline', async (original) => {
  const actual = await original<ReadDeadlineModule>();
  return { ...actual, withReadDeadline: <T,>(request: Promise<T>, ms?: number) => actual.withReadDeadline(request, port.deadlineMs ?? ms) };
});
vi.mock('react-native', async () => (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  const { Pressable, Text } = await import('../testing/reactNativeStandIn');
  return {
    ...ui,
    Body: ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) => h(Text, { accessibilityRole }, children),
    Button: ({ label, onPress, disabled, busy, selected, accessibilityLabel }: { label: string; onPress?: () => void; disabled?: boolean; busy?: boolean; selected?: boolean; accessibilityLabel?: string }) =>
      h(Pressable, { accessibilityLabel: accessibilityLabel ?? label, onPress, disabled: disabled || busy, accessibilityRole: selected === undefined ? 'button' : 'radio', accessibilityState: { disabled: disabled || busy, busy, selected } }, h(Text, null, label)),
  };
});
vi.mock('../lib/nativeDateTimePicker', async () => {
  const { Pressable, Text } = await import('../testing/reactNativeStandIn');
  return {
    loadNativeDateTimePicker: () => ({ mode, onChange }: { mode: string; onChange: (event: { type: string; nativeEvent: { timestamp: number } }) => void }) =>
      h(Pressable, { accessibilityLabel: `Pick ${mode}`, onPress: () => onChange({ type: 'set', nativeEvent: { timestamp: port.pick } }) }, h(Text, null, mode)),
  };
});
// #9240 PR E: the one signed-in fixture (src/testing/retainedDraftHarness),
// synced into the draft holder before each render as the provider does.
vi.mock('../state/AppProvider', async () => {
  const { appProviderStandIn } = await import('../testing/retainedDraftHarness');
  return { useApp: () => ({ ...appProviderStandIn.useApp(), memberLanguage: port.language }) };
});
vi.mock('expo-crypto', () => ({ randomUUID: () => `attempt-${Math.random().toString(36).slice(2)}` }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ foreground: '#21152C', input: '#FFFFFF', border: '#827486', primary: '#3D2A4F', destructive: '#9A1B1B', mutedForeground: '#615568', appearance: 'light' }) }));
vi.mock('../services/supabase', async () => {
  const fixture = await (() => ({ getSupabaseClient: () => ({ rpc: port.rpc }) }))();
  return { ...fixture, captureSessionWriter: () => ({ ...stubSessionWriter(() => { if (port.writerRefuses) throw new WriterSessionChanged(); return fixture.getSupabaseClient(); }), check: port.check }) };
});
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { CoordinatorCaseWritesCard } from './CoordinatorCaseWritesCard';
import { signIn } from '../testing/retainedDraftHarness';
import { nativeUiText } from '../lib/nativeUiCopy';
import { CHANGE_REASON_MAX, CONTACT_SUMMARY_MAX, COORDINATOR_NOTE_MAX } from '../services/coordinatorCaseWrites';
import type { MemberCaseDetail } from '../models/member';

const props = { caseID: 'case-1', currentDeadline: '2026-12-01' };
let screen: Rendered | null = null;
const onChanged = vi.fn<() => Promise<MemberCaseDetail | null>>();
const onRefresh = vi.fn<() => Promise<MemberCaseDetail | null>>();
// The case as the screen's reread returns it.
const reread: MemberCaseDetail = {
  item: { id: 'case-1', ownerID: 'member-b', reference: 'GR-2026-41960', title: 'Overtime assignment out of order', deadline: '2026-12-01', caseType: 'Pay', step: 'intake', status: 'active', updatedAt: '2026-11-19T12:00:00Z' },
  updates: [],
};
beforeEach(() => {
  resetKeyboardReveal();
  signIn('chapterless');
  port.deadlineMs = null;
  port.writerRefuses = false;
  port.check.mockReset().mockResolvedValue('current');
  port.language = 'en';
  port.pick = Date.parse('2026-11-18T15:00:00Z');
  port.rpc.mockResolvedValue({ data: { id: 'row' }, error: null });
  onChanged.mockResolvedValue(reread);
  onRefresh.mockResolvedValue(reread);
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); port.rpc.mockReset(); onChanged.mockReset(); onRefresh.mockReset(); });

// The limit line is read before the field and is not part of the lifted block.
function limitLineAbove(block: HTMLElement, field: HTMLElement, line: string) {
  const node = Array.from(screen!.container.querySelectorAll('*')).find((element) => element.children.length === 0 && element.textContent === line);
  expect(node).toBeTruthy();
  expect(block.contains(node!)).toBe(false);
  expect(node!.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

// Each field, its own Save button, its limit line, and another form's button
// that must stay out of its block, from the screen's own copy.
function formsIn(language: 'en' | 'es') {
  const t = nativeUiText(language);
  return [
    { label: t('Issue note'), save: t('Add issue note'), other: t('Log contact'),
      limit: t('Enter a note of up to {count} characters. Extra pasted text is cut.', { count: COORDINATOR_NOTE_MAX }) },
    { label: t('Contact summary'), save: t('Log contact'), other: t('Add issue note'),
      limit: t('Enter a summary of up to {count} characters. Extra pasted text is cut.', { count: CONTACT_SUMMARY_MAX }) },
    { label: t('Reason for change'), save: t('Save the new deadline'), other: t('Log contact'),
      limit: t('Enter a reason of up to {count} characters. Extra pasted text is cut.', { count: CHANGE_REASON_MAX }) },
  ];
}

describe.each<'ios' | 'android'>(['ios', 'android'])('campaign lead issue changes keep each Save button above the keyboard on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('lifts each field with its own Save button in %s', async (language) => {
    port.language = language;
    setPlatform(platform);
    // The card sits inside the case screen's Screen, which provides the page's reveal.
    screen = await render(h(RevealPage, null, h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh })));
    for (const form of formsIn(language)) {
      resetKeyboardReveal();
      const field = getExposed(screen.container, form.label);
      await focusField(field);
      const block = lastRevealedBlock();
      const target = lastRevealTarget();
      expect(block.contains(field)).toBe(true);
      expect(block.contains(getExposed(screen.container, form.save))).toBe(true);
      expect(block.contains(getExposed(screen.container, form.other))).toBe(false);
      limitLineAbove(block, field, form.limit);
      await blurField(field);
      expect(keyboardReveal.release).toHaveBeenCalledExactlyOnceWith(target);
    }
    // Lifting only scrolls: nothing was written.
    expect(port.rpc).not.toHaveBeenCalled();
  });
});

// #11096: at the largest text on a short iPhone a near-limit note, summary or
// reason and its counter leave the Save button under the keyboard; it then
// docks on the keyboard, and the page's copy is hidden from screen readers.
describe.each<'ios' | 'android'>(['ios', 'android'])('campaign lead issue changes dock a covered Save on the keyboard on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('docks each form\'s own Save, one at a time, in %s', async (language) => {
    port.language = language;
    setPlatform(platform);
    screen = await render(h(RevealPage, null, h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh })));
    for (const form of formsIn(language)) {
      resetKeyboardReveal();
      const field = getExposed(screen.container, form.label);
      await focusField(field);
      await liftLeavesCovered();
      const dock = keyboardActionDock(screen.container)!;
      expect(getExposed(dock, form.save)).toBeTruthy();
      // No warning or refusal: no empty notice slot in the dock (#11098).
      expect(dock.querySelector('[data-testid="keyboard-action-dock-notice"]')).toBeNull();
      expect(dock.querySelector(`[aria-label="${form.other}"]`)).toBeNull();
      await blurField(field);
      expect(keyboardActionDock(screen.container)).toBeNull();
    }
    expect(port.rpc).not.toHaveBeenCalled();
  });
});

// #11098: a save from the dock whose answer is lost leaves the note
// unconfirmed; the warning that saving again may add it twice goes into the
// dock with Save again and Discard, not under the dock in the page.
describe.each<'ios' | 'android'>(['ios', 'android'])('an unconfirmed save from the dock on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('shows the may-add-it-twice warning in the dock in %s', async (language) => {
    port.language = language;
    setPlatform(platform);
    const t = nativeUiText(language);
    screen = await render(h(RevealPage, null, h(CoordinatorCaseWritesCard, { ...props, onChanged, onRefresh })));
    const field = getExposed(screen.container, t('Issue note')) as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'May have been saved.');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await focusField(field);
    await liftLeavesCovered();
    port.rpc.mockResolvedValueOnce({ data: null, error: { message: 'TypeError: Network request failed' } });
    await press(getExposed(keyboardActionDock(screen.container)!, t('Add issue note')));
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    const warning = t('We could not confirm this issue note was saved. Check the issue timeline first: saving it again may add it twice.');
    const dock = keyboardActionDock(screen.container)!;
    expect(dock.querySelector('[data-testid="keyboard-action-dock-notice"]')!.textContent).toContain(warning);
    expect(dock.textContent).toContain(warning);
    expect(getExposed(dock, t('Save again'))).toBeTruthy();
    expect(getExposed(dock, t('Discard'))).toBeTruthy();
    // The page's copy of the warning is hidden while it is docked.
    const copies = [...screen.container.querySelectorAll('*')].filter((node) => node.children.length === 0 && node.textContent === warning);
    expect(copies.filter((node) => !node.closest('[aria-hidden="true"]'))).toHaveLength(1);
    expect(dock.contains(copies.find((node) => !node.closest('[aria-hidden="true"]'))!)).toBe(true);
  });
});
