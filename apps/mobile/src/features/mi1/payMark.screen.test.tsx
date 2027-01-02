// @vitest-environment jsdom
import { act, createElement as h, type PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Button as SharedButton } from '../../components/ui';
import { exposedElements, exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../../testing/reactNativeStandIn';

// REQ-UNIONGROUND-PAY-SCALE-MARK-MY-STEP-20261224 (#16170): a person marks the
// published grade and step they are in and finds it first next time.
const app = vi.hoisted(() => ({ language: 'en' as 'es' | 'en' }));
const spoken = vi.hoisted(() => [] as string[]);
const phone = vi.hoisted(() => ({ values: new Map<string, string>(), refuse: false }));
const sharedRefresh = vi.hoisted(() => ({ run: undefined as (() => void) | undefined }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => phone.values.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { if (phone.refuse) throw new Error('refused'); phone.values.set(key, value); },
  deleteItemAsync: async (key: string) => { if (phone.refuse) throw new Error('refused'); phone.values.delete(key); },
}));
vi.mock('react-native', async () => (await import('../../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../../components/ui', async (importOriginal) => {
  const { Button } = await importOriginal<{ Button: typeof SharedButton }>();
  const ui = (await import('../../testing/keyboardRevealStandIn')).uiWithRevealScreen;
  return { ...ui, Button, OptionPicker: () => null, Screen: (props: PropsWithChildren<{ onRefresh?: () => void }>) => { sharedRefresh.run = props.onRefresh; return h(ui.Screen, props); } };
});
// Keep the real Button's explanation and announcement behavior. The host
// mirrors React Native's distinction between an accessibility state and
// the explicit disabled prop that stops a press.
vi.mock('../../components/PressableScale', () => ({
  usePressSpring: () => ({}),
  PressableScale: ({ children, disabled, onPress, accessibilityLabel, accessibilityHint, accessibilityState }: PropsWithChildren<{
    disabled?: boolean;
    onPress?: () => void;
    accessibilityLabel?: string;
    accessibilityHint?: string;
    accessibilityState?: { disabled?: boolean; selected?: boolean; checked?: boolean };
  }>) => h('button', {
    disabled, onClick: onPress, 'aria-label': accessibilityLabel,
    'aria-description': accessibilityHint, 'aria-disabled': accessibilityState?.disabled,
    'aria-selected': accessibilityState?.selected, 'aria-checked': accessibilityState?.checked,
  }, children),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', initialWindowMetrics: null, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('../../components/ScreenKeyboardReveal', async () => ({ ScreenKeyboardReveal: 'div', ...(await import('../../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn }));
vi.mock('../../components/PinnedHeader', () => ({ usePinnedHeaderChrome: () => null, useScreenNameAlreadySpoken: () => false }));
vi.mock('../../components/optionPicker', () => ({ OptionPicker: () => null }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => (text: string) => { spoken.push(text); return undefined; } }));
vi.mock('../../services/haptics', () => ({ haptics: new Proxy({}, { get: () => async () => undefined }) }));
vi.mock('./ConnectionSuggestionsPanel', () => ({ ConnectionSuggestionsPanel: () => null }));
// #9495: these screens read the organization's currency; this organization bills in US dollars.
vi.mock('../../services/memberSwitches', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>),
  useMemberOrganizationCurrency: () => 'USD',
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'native-publish-attempt' }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({
  session: { user: { id: 'member-1' } }, mode: 'authenticated', memberLanguage: app.language, organizationID: 'org-1', organizationRoles: [], authorizedRoles: [],
  dashboard: { member: { id: 'member-1', chapterID: 'chapter-1', language: app.language } }, chapterMemberships: [{ chapterID: 'chapter-1', organizationID: 'org-1', selected: true }],
}) }));
vi.mock('../../services/supabase', () => ({ getSupabaseClient: () => null, captureSessionWriter: () => ({ check: async () => 'current' }) }));

import { PayToolsScreen } from './PayToolsScreen';
import { buildNativePayActor, createMemoryPayCatalog } from '../../lib/mi1PayShared';
import { nativeUiText, type NativeUiKey } from '../../lib/nativeUiCopy';
import { KeptDraftsContext, useKeptDrafts } from '../../lib/keptDrafts';
import { forgetPayMarks, payMarkSecureKey, type PayMarkOwner } from '../../services/payMark';

const KEY = payMarkSecureKey('member-1')!;
const rate = (grade: string, stepNumber: number, effectiveOn: string, hourlyRateCents: number) => ({ kind: 'step', organizationId: 'org-1', grade, stepNumber, effectiveOn, hourlyRateCents });
const SCALE = [rate('A', 1, '2025-07-01', 2400), rate('A', 1, '2026-07-01', 2500), rate('A', 1, '2027-07-01', 2600), rate('A', 2, '2026-07-01', 2700), rate('B', 1, '2026-07-01', 3000)];
const member: PayMarkOwner = { userID: 'member-1', organizationID: 'org-1', practice: false };

let screen: Rendered | null = null;
const settle = () => act(async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); });
async function open(tools: NativeUiKey[], markOwner: PayMarkOwner | null = member, rows = SCALE): Promise<HTMLElement> {
  await screen?.unmount();
  const actor = buildNativePayActor({ userId: 'member-1', organizationId: 'org-1', authenticated: true });
  screen = await render(h(PayToolsScreen, { actor, markOwner, api: { loadCatalog: async () => ({ ok: true, catalog: createMemoryPayCatalog(rows as never) }) } }));
  await settle();
  for (const tool of tools) await press(getExposed(screen.container, nativeUiText(app.language)(tool)));
  return screen.container;
}
const stored = (mark: { grade: string; stepNumber: number }) => phone.values.set(KEY, JSON.stringify({ 'org-1': mark }));
const chosen = (container: HTMLElement, name: string) => {
  const choice = getExposed(container, name);
  return choice.getAttribute('aria-checked') === 'true' || choice.getAttribute('aria-selected') === 'true';
};
const expanded = (container: HTMLElement, name: string) => exposedElements(container).find((element) => element.getAttribute('aria-label') === name)?.getAttribute('aria-expanded');

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-24T12:00:00-05:00')); });
afterEach(async () => {
  await screen?.unmount(); screen = null; setPlatform('ios'); app.language = 'en'; spoken.length = 0; phone.refuse = false; phone.values.clear();
  await forgetPayMarks('member-1'); vi.useRealTimers();
});

const platforms: ('ios' | 'android')[] = ['ios', 'android'];
const languages: ('en' | 'es')[] = ['en', 'es'];
describe.each(platforms)('marking a rate on %s', (platform) => {
  it.each(languages)('marks it in the list and first in the card, keeps it, and removes it (%s)', async (language) => {
    setPlatform(platform);
    app.language = language;
    const t = nativeUiText(language);
    let container = await open(['Pay-scale tables']);
    expect(container.textContent).toContain(t('Choose This is my pay on your grade and step, and it will show here first.'));
    const old = exposedNames(container).find((name) => name.startsWith(t('This is my pay')) && name.includes('2025'))!;
    await press(getExposed(container, old));
    await settle();
    expect(spoken.at(-1)).toBe(t('My pay is now {grade}, step {step}.', { grade: 'A', step: 1 }));
    // The newest rate that has begun carries the mark, in words, in the list too.
    expect(container.textContent).toMatch(/2026[^2]*✓ (My pay|Mi pago)/u);
    expect(exposedNames(container).filter((name) => name.startsWith(t('This is my pay')))).toHaveLength(2);
    expect(JSON.parse(phone.values.get(KEY)!)).toEqual({ 'org-1': { grade: 'A', stepNumber: 1 } });

    container = await open(['Pay-scale tables']);
    expect(container.textContent!.indexOf('$25.00')).toBeLessThan(container.textContent!.indexOf('$24.00'));
    expect(container.textContent).toContain(t('Kept on this phone until you sign out.'));
    await press(getExposed(container, t('Remove My pay')));
    await settle();
    expect(spoken.at(-1)).toBe(t('My pay was removed.'));
    expect(phone.values.has(KEY)).toBe(false);
  });
});

describe('My pay on the phone', () => {
  it('changes to another published grade and step', async () => {
    stored({ grade: 'A', stepNumber: 2 });
    const container = await open(['Pay-scale tables']);
    await press(getExposed(container, 'Change My pay'));
    expect(chosen(container, 'My grade: A')).toBe(true);
    expect(chosen(container, 'My step: 2')).toBe(true);
    await press(getExposed(container, 'My grade: B'));
    expect(exposedNames(container)).not.toContain('My step: 2');
    expect(chosen(container, 'My step: 1')).toBe(false);
    await press(getExposed(container, 'My step: 1'));
    await settle();
    expect(JSON.parse(phone.values.get(KEY)!)).toEqual({ 'org-1': { grade: 'B', stepNumber: 1 } });
    expect(exposedNames(container)).toContain('Change My pay');
  });

  it('says when the marked step is no longer published and chooses nothing', async () => {
    stored({ grade: 'C', stepNumber: 4 });
    const container = await open(['Pay-scale tables', 'Compare pay scales']);
    expect(container.textContent).toContain('C, step 4 is no longer in the published pay scale. Nothing else was chosen for you.');
    expect(chosen(container, 'From grade: None')).toBe(true);
    await press(getExposed(container, 'Change My pay'));
    for (const grade of ['A', 'B']) expect(chosen(container, `My grade: ${grade}`)).toBe(false);
  });

  it('says a refused change was not saved, beside what was pressed, and keeps the earlier mark', async () => {
    stored({ grade: 'A', stepNumber: 2 });
    const container = await open(['Pay-scale tables']);
    phone.refuse = true;
    const refusal = 'This phone did not save the change, so My pay stays as it was. Try again.';
    await press(getExposed(container, exposedNames(container).find((name) => name.startsWith('This is my pay: B'))!));
    await settle();
    expect(container.textContent).toMatch(/B · Step 1 [^✓]*This phone did not save the change/u);
    expect(spoken.at(-1)).toBe(refusal);
    expect(exposedNames(container)).toContain('Change My pay');
    expect(JSON.parse(phone.values.get(KEY)!)).toEqual({ 'org-1': { grade: 'A', stepNumber: 2 } });
  });

  it('starts the comparison and the estimate from the mark without opening them or undoing a cleared choice', async () => {
    stored({ grade: 'A', stepNumber: 1 });
    let container = await open([]);
    expect(expanded(container, 'Compare pay scales')).toBe('false');
    expect(expanded(container, 'Estimate wages and back pay')).toBe('false');
    container = await open(['Compare pay scales', 'Estimate wages and back pay']);
    expect(container.textContent!.split('Filled in from My pay. You can change it.')).toHaveLength(3);
    for (const name of ['From grade: A', 'From step: 1', 'Grade: A', 'Step: 1', 'To grade: None']) expect(chosen(container, name)).toBe(true);
    await press(getExposed(container, 'Grade: None'));
    expect(chosen(container, 'Grade: None')).toBe(true);
    await press(getExposed(container, 'To grade: B'));
    await press(getExposed(container, 'To step: 1'));
    for (const [label, value] of [['To date', '2026-12-01'], ['Comparison annual hours', '2000'], ['Comparison paychecks per year', '25']] as const) await type(getExposed(container, label), value);
    await press(getExposed(container, 'Compare rates'));
    expect(container.textContent).toContain('From A · Step 1 · $25.00 · effective Jul 1, 2026');
  });

  // The host is FeatureScreen's part in a return to the foreground (#15149).
  it('leaves a cleared choice cleared after a return to the foreground', async () => {
    stored({ grade: 'A', stepNumber: 1 });
    const actor = buildNativePayActor({ userId: 'member-1', organizationId: 'org-1', authenticated: true });
    const api = { loadCatalog: async () => ({ ok: true, catalog: createMemoryPayCatalog(SCALE as never) }) };
    function Route({ shown }: { shown: boolean }) {
      const kept = useKeptDrafts('member-1', shown ? 'authenticated' : 'booting', shown ? 'scope-1' : null);
      return h(KeptDraftsContext.Provider, { value: kept }, shown ? h(PayToolsScreen, { actor, api, markOwner: member }) : null);
    }
    screen = await render(h(Route, { shown: true })); await settle();
    await press(getExposed(screen.container, 'Estimate wages and back pay'));
    await press(getExposed(screen.container, 'Grade: None'));
    await press(getExposed(screen.container, 'Step: None'));
    await screen.rerender(h(Route, { shown: false }));
    await screen.rerender(h(Route, { shown: true })); await settle();
    await press(getExposed(screen.container, 'Estimate wages and back pay'));
    await press(getExposed(screen.container, 'Compare pay scales'));
    expect(chosen(screen.container, 'Grade: None')).toBe(true);
    expect(chosen(screen.container, 'Step: None')).toBe(true);
    expect(chosen(screen.container, 'From grade: A')).toBe(true);
  });

  it('keeps a demo mark for the visit only and offers none with nobody to keep it for', async () => {
    let container = await open(['Pay-scale tables'], { ...member, practice: true });
    await press(getExposed(container, exposedNames(container).find((name) => name.startsWith('This is my pay: B'))!));
    await settle();
    expect(container.textContent).toContain('In the demo it is practice and is not kept for the next visitor.');
    expect(phone.values.size).toBe(0);
    container = await open(['Pay-scale tables'], null);
    expect(container.textContent).not.toContain('My pay');
    expect(exposedNames(container).some((name) => name.startsWith('This is my pay'))).toBe(false);
  });
});
