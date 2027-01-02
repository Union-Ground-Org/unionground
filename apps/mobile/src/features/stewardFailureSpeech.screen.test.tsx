// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { AccessibilityInfo } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useActionPlanner } from '../../../../src/features/compass/useActionPlanner.js';
import { plannerScript } from '../../../../src/features/compass/plannerScript.js';
import { StewardActionPlanner } from '../components/StewardActionPlanner';
import { caseHandoffWords } from '../../../../src/lib/caseHandoffWords.js';
import { AppCoverContext, type WindowsUnderCover } from '../lib/appCover';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { getExposed, press, render, setPlatform, type as enter, type Rendered } from '../testing/reactNativeStandIn';
import { CaseHandoffCard } from './CaseHandoffCard';
import { StewardAwayCard } from './StewardAwayCard';

const rpc = vi.hoisted(() => vi.fn<() => Promise<unknown>>());
let language: NativeLanguage = 'en';
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({}) }));
vi.mock('../services/haptics', () => ({ haptics: {} }));
vi.mock('../components/TopChrome', () => ({ withAlpha: (hex: string) => hex }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({}) }));
vi.mock('../lib/clipboardRequest', () => ({ requestWordsCopy: () => ({ ok: false }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({}) }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => [] }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language, t: nativeUiText(language) }) }));
vi.mock('../lib/useNativeGroupClock', () => ({ useNativeGroupClock: () => ({ viewerZone: 'America/Chicago', formatMoment: (moment: string) => moment }) }));
vi.mock('../lib/useBusinessWriter', () => ({ useBusinessWriter: () => ({ client: async () => ({ rpc }) }) }));
// Keep native layout out of the test, but exercise the real speech hook and queue.
vi.mock('../components/ui', async (original) => {
  const ui: typeof import('../components/ui') = await original();
  return { ...await import('../testing/uiStandIn'), useOutcomeAnnouncement: ui.useOutcomeAnnouncement };
});

const android = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
const ios = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const failure = { error: { code: 'offline', message: 'Private server detail' } };
let view: Rendered | undefined;
afterEach(async () => {
  await view?.unmount();
  view = undefined;
  setPlatform('ios');
  rpc.mockReset();
  android.mockClear();
  ios.mockClear();
  vi.useRealTimers();
});

it.each<NativeLanguage>(['en', 'es'])('defers a coverage failure under the app lock without repeating it after a second lock (%s)', async (lang) => {
  setPlatform('android');
  language = lang;
  vi.useFakeTimers();
  rpc.mockResolvedValue(failure);
  const card = (value: WindowsUnderCover, chapter = 'north') => h(AppCoverContext.Provider, { value },
    h(StewardAwayCard, { key: chapter, chapter }));
  view = await render(card('covered'));
  await flush();
  expect(android).not.toHaveBeenCalled();
  await view.rerender(card('none'));
  await flush();
  await view.rerender(card('covered'));
  await view.rerender(card('none'));
  await flush();
  expect(android.mock.calls).toEqual([[nativeUiText(lang)('Coverage did not load. Check your connection and try again.')]]);
  await press(getExposed(view.container, nativeUiText(lang)('Retry')));
  rpc.mockResolvedValue({ data: { periods: [] } });
  await view.rerender(card('none', 'south'));
  await flush();
  expect(android).toHaveBeenCalledTimes(1);
});

it.each<NativeLanguage>(['en', 'es'])('speaks the issue refresh failure once and ignores the earlier retry that ends last (%s)', async (lang) => {
  setPlatform('ios');
  language = lang;
  vi.useFakeTimers();
  const words = caseHandoffWords(lang);
  const stale = Promise.withResolvers<typeof failure>();
  rpc.mockResolvedValueOnce(failure).mockReturnValueOnce(stale.promise).mockResolvedValueOnce(failure);
  const card = (refreshKey: number) => h(CaseHandoffCard, { caseID: 'first', refreshKey });
  view = await render(card(0));
  await flush();
  expect(ios.mock.calls).toEqual([[words.errors.load, { queue: true }]]);
  await press(getExposed(view.container, words.retry));
  await flush();
  expect(ios).toHaveBeenCalledTimes(1);
  await view.rerender(card(1));
  await flush();
  expect(ios).toHaveBeenCalledTimes(2);
  await act(async () => { stale.resolve(failure); });
  await flush();
  expect(ios.mock.calls).toEqual(Array(2).fill([words.errors.load, { queue: true }]));
  expect(rpc).toHaveBeenCalledTimes(3);
});

function Planner() {
  const planner = useActionPlanner(language, 'chapter-a', {
    organization: 'org-a', chapter: 'chapter-a', temporary: false, active: false,
    client: async () => ({ rpc }), openTask: () => undefined,
  });
  return h(StewardActionPlanner, { planner });
}

it.each<NativeLanguage>(['en', 'es'])('says each refused save even when it settles in the same render, without the plan name (%s)', async (lang) => {
  setPlatform('android');
  language = lang;
  vi.useFakeTimers();
  const c = plannerScript(lang);
  rpc.mockResolvedValue({ error: { code: '42501', message: 'active steward access required' } });
  view = await render(h(Planner));
  await press(getExposed(view.container, c.plan));
  await enter(getExposed(view.container, c.name), 'Private name');
  for (let attempt = 0; attempt < 2; attempt++) {
    await press(getExposed(view.container, c.save));
    await flush();
  }
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(android.mock.calls).toEqual([[c.refused], [c.refused]]);
  await press(getExposed(view.container, c.copyText));
  await flush();
  expect(android.mock.calls).toEqual([[c.refused], [c.refused], [c.copyFailed]]);
});

it.each<NativeLanguage>(['en', 'es'])('does not repeat an earlier validation when coverage recovers (%s)', async (lang) => {
  setPlatform('android');
  language = lang;
  vi.useFakeTimers();
  const t = nativeUiText(lang);
  const desk = { data: { periods: [], dates: [], candidates: [{ id: 'cover', name: 'Private name' }] } };
  rpc.mockResolvedValueOnce(desk).mockResolvedValueOnce(failure).mockResolvedValueOnce(desk);
  view = await render(h(StewardAwayCard, { chapter: 'north', staff: true }));
  for (const label of [t('Request coverage'), t('Refresh coverage'), t('Retry'), t('Request coverage')]) {
    await press(getExposed(view.container, label));
    await flush();
  }
  const validation = t('Choose another active committee member from this campaign. Someone in another campaign cannot cover you.');
  expect(android.mock.calls).toEqual([
    [validation], [t('Coverage did not load. Check your connection and try again.')], [validation],
  ]);
  expect(rpc).toHaveBeenCalledTimes(3);
});

// The shared demo keeps nothing and says so in one system message (DemoPracticeNotice).
describe.each<['ios' | 'android', NativeLanguage]>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('in the shared demo on %s in %s', (os, lang) => {
  const practice = { error: { code: '42501', message: 'Practice only', hint: 'shared-demo-practice-only' } };
  // VoiceOver's call carries its queue option beside the words.
  const spoken = () => (os === 'ios' ? ios.mock.calls.map(([line]) => line) : android.mock.calls.map(([line]) => line));

  it('leaves practice coverage to the system message, and names no connection or retry', async () => {
    setPlatform(os);
    language = lang;
    vi.useFakeTimers();
    const t = nativeUiText(lang);
    const row = { id: 'away', mine: true, status: 'pending', steward: 'Ada', cover: 'Bea', start: '2099-01-01T15:00:00Z', end: '2099-01-02T15:00:00Z', note: null, active: false };
    rpc.mockResolvedValueOnce({ data: { periods: [row], dates: [], candidates: [] } }).mockResolvedValueOnce(practice).mockResolvedValueOnce(failure);
    view = await render(h(StewardAwayCard, { chapter: 'north', staff: true }));
    await press(getExposed(view.container, t('Cancel coverage')));
    await flush();
    const lost = t('Could not confirm the save. Check your connection and retry.');
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(view.container.textContent).toContain(t('Practice only. The demo did not keep this.'));
    expect(view.container.textContent).not.toContain(lost);
    expect(view.container.textContent).not.toContain(t('Retry'));
    expect(spoken()).toEqual([]);
    await press(getExposed(view.container, t('Cancel coverage')));
    await flush();
    expect(view.container.textContent).toContain(lost);
    expect(view.container.textContent).not.toContain(t('Practice only. The demo did not keep this.'));
    expect(spoken()).toEqual([lost]);
  });

  it('leaves a practice handoff to the system message', async () => {
    setPlatform(os);
    language = lang;
    vi.useFakeTimers();
    const words = caseHandoffWords(lang);
    const desk = { mine: true, blocked: null, pending: { id: 'offer', to: 'Bea', sentAt: '2026-12-01T15:00:00Z' }, notes: [], candidates: [], reminders: 0 };
    rpc.mockResolvedValueOnce({ data: desk }).mockResolvedValueOnce(practice).mockResolvedValueOnce(failure);
    view = await render(h(CaseHandoffCard, { caseID: 'practice', refreshKey: 0 }));
    await press(getExposed(view.container, words.takeBack));
    await flush();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(view.container.textContent).toContain(words.errors.practice);
    expect(spoken()).toEqual([]);
    await press(getExposed(view.container, words.takeBack));
    await flush();
    expect(view.container.textContent).toContain(words.errors.save);
    expect(spoken()).toEqual([words.errors.save]);
  });
});
