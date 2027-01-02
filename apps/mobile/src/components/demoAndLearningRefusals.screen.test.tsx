// @vitest-environment jsdom
// #15979: exercise the presses and the real learning controllers, outcome
// hook and announcement queue. Neither a raw rejection nor a second Android
// live region should accompany the visible retry line.
import { act, createElement as h, Fragment, type ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, Alert, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { samplePersonas } from '../../../../src/lib/sampleBackend';
import { demoPracticeFetch } from '../lib/demoPracticeAnswer';
import { DemoPracticeNotice } from './DemoPracticeNotice';
import { LEARNING_POLICY_POLL_MS, normalizeLearningItem } from '../lib/learningContentModel';
import { learningCopy } from '../lib/learningContentCopy';
import { AppCoverContext } from '../lib/appCover';
import { NoticeAnnouncementsDeferred } from '../lib/hatSwitchCover';
import { StoreDemoExit } from './StoreDemoExit';
import { LearningHomeCard } from '../features/learning/LearningHomeCard';
import { LearningLibrarySection } from '../features/learning/LearningLibrarySection';

const app = vi.hoisted(() => ({
  mode: 'authenticated', session: { user: { id: 'user-a' } }, organizationID: 'org-a',
  dashboard: { member: { chapterID: 'chapter-a' } }, chapterMemberships: [],
  captureAuthenticatedSessionGuard: () => () => true,
  memberLanguage: 'en' as 'en' | 'es', storeDemo: true, storeDemoExitBusy: false,
  exitStoreDemo: vi.fn<(ownsFailure?: () => boolean) => Promise<void>>(),
}));
const learning = vi.hoisted(() => ({
  hidden: false,
  save: vi.fn<(change: { chapterId: string | null; hidden: boolean }) => Promise<void>>(),
}));
vi.mock('../services/supabase', () => ({ createCapturedSessionRpcClient: vi.fn() }));
vi.mock('../state/AppProvider', () => ({ useApp: () => app }));
vi.mock('../lib/useNativeGroupClock', () => ({ useNativeGroupClock: () => ({ viewerZone: 'America/New_York' }) }));
vi.mock('../services/learningContent', () => ({
  learningApiForSession: () => ({
    getPolicy: async () => ({
      organizationId: 'org-a', chapterId: 'chapter-a', homeHidden: learning.hidden,
      lessonsEnabled: true, quotesEnabled: false, version: 'v1',
    }),
    listContent: async () => ({
      items: [normalizeLearningItem({
        id: 'lesson-a', scope: 'organization', organization_id: 'org-a', kind: 'mini_lesson',
        locale: app.memberLanguage, locale_state: 'reviewed', audience: 'all', status: 'published',
        priority: 0, revision: 1, starts_at: '2020-01-01T00:00:00Z', title: 'Fixture title', body: 'Fixture body',
      })],
      hasMore: false, dropped: 0,
    }),
    setHomeHidden: learning.save,
  }),
}));

vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  // The shared hosts omit this native-only prop. Expose it for the duplicate check.
  type Live = { accessibilityLiveRegion?: string };
  const Text = ({ accessibilityLiveRegion, ...props }: ComponentProps<typeof rn.Text> & Live) =>
    h('span', { 'data-live': accessibilityLiveRegion }, h(rn.Text, props));
  const View = ({ accessibilityLiveRegion, ...props }: ComponentProps<typeof rn.View> & Live) =>
    h('div', { 'data-live': accessibilityLiveRegion }, h(rn.View, props));
  return { ...rn, Text, View };
});
vi.mock('./ui', async (importOriginal) => {
  const { useOutcomeAnnouncement }: typeof import('./ui') = await importOriginal();
  return { ...await import('../testing/uiStandIn'), useOutcomeAnnouncement };
});
vi.mock('expo-router', () => ({ usePathname: () => '/offline', useRouter: () => ({}), useIsFocused: () => true }));
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, withAlpha: (color: string) => color }));
vi.mock('../theme/ThemeProvider', async () => {
  const { resolveTheme } = await import('../theme/tokens');
  return { useTheme: () => resolveTheme() };
});
vi.mock('../features/learning/LearningControls', () => ({ LearningLinkButton: () => null }));

// What the server refused, with its code: without one nobody answered, and Home is read again (#17272).
const refusal = () => Object.assign(new Error('internal detail'), { code: '42501' });

// Exercise the fetch listener and the learning adapter's nested cause
// together. The transport returns the same permission code in both cases.
async function refusedPreference(practice: boolean) {
  const api: typeof import('../services/learningContent') = await vi.importActual('../services/learningContent');
  const root = 'https://fixture.invalid';
  const visitor = { email: samplePersonas()[0]!.email, session_id: 'practice-test' };
  const token = `h.${Buffer.from(JSON.stringify(visitor)).toString('base64url')}.s`;
  const request = demoPracticeFetch<typeof fetch>(root, async () => new Response(JSON.stringify({
    code: '42501', hint: practice ? 'shared-demo-practice-only' : null, message: 'internal detail',
  }), { status: 403 }));
  return api.createLearningContentApi({
    async rpc(name, args) {
      const response = await request(`${root}/rest/v1/rpc/${name}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(args),
      });
      return { data: null, error: await response.json() as unknown, status: response.status };
    },
  });
}

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  setPlatform('ios');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe.each(['ios', 'android'] as const)('refusals on %s', (os) => {
  it('retires the old exit when the cover leaves, including its queued speech', async () => {
    setPlatform(os);
    vi.useFakeTimers();
    app.storeDemo = true;
    app.memberLanguage = 'en';
    app.exitStoreDemo.mockReset().mockRejectedValueOnce(new Error('internal detail'));
    const queued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    const direct = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    screen = await render(h(StoreDemoExit, { placement: 'inline' }));
    await press(getExposed(screen.container, 'Exit demo'));
    const owner = app.exitStoreDemo.mock.calls[0]?.[0];
    expect(owner?.()).toBe(true);
    await screen.rerender(h(StoreDemoExit, { placement: 'floating' }));
    expect(owner?.()).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.container.textContent).not.toContain('The demo could not close.');
    expect(queued).not.toHaveBeenCalled();
    expect(direct).not.toHaveBeenCalled();
  });

  for (const locale of ['en', 'es'] as const) {
    const copy = learningCopy(locale);
    it.each(['hide', 'restore'])(`%s in ${locale} leaves practice to the system alert, but speaks a regular denial`, async (action) => {
      setPlatform(os);
      vi.useFakeTimers();
      app.memberLanguage = locale;
      app.storeDemo = false;
      learning.hidden = action === 'restore';
      const label = learning.hidden ? copy.restore : copy.hide;
      const error = learning.hidden ? copy.restoreError : copy.hideError;
      const alert = vi.spyOn(Alert as { alert(title: string, body: undefined, buttons: { onPress(): void }[]): void }, 'alert');
      const queued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
      const direct = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
      learning.save.mockReset();
      for (const practice of [true, false]) {
        const api = await refusedPreference(practice);
        learning.save.mockImplementationOnce(async (change) => { await api.setHomeHidden(change); });
      }
      screen = await render(h(Fragment, null, h(DemoPracticeNotice, { canShow: true }),
        learning.hidden ? h(LearningLibrarySection, { onManage: vi.fn() }) : h(LearningHomeCard)));
      const { container } = screen;
      await press(getExposed(container, label));
      await vi.advanceTimersByTimeAsync(0);
      expect(alert).toHaveBeenCalledTimes(1);
      expect(alert.mock.calls[0]?.[0]).toBe(copy.practice);
      expect(queued).not.toHaveBeenCalled();
      expect(direct).not.toHaveBeenCalled();
      expect(container.textContent).toContain(copy.practice);
      expect(container.textContent).not.toContain(error);
      expect(container.querySelector('[data-live]')).toBeNull();
      alert.mock.calls[0]![2][0]!.onPress();

      await press(getExposed(container, label));
      await vi.advanceTimersByTimeAsync(0);
      expect(alert).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain(error);
      expect(container.textContent).not.toContain(copy.practice);
      expect(queued.mock.calls).toEqual(os === 'ios' ? [[error, { queue: true }]] : []);
      expect(direct.mock.calls).toEqual(os === 'android' ? [[error]] : []);
    });

    const exit = locale === 'es' ? 'Salir de la demostración' : 'Exit demo';
    const exitError = locale === 'es' ? 'No se pudo cerrar la demostración. Vuelve a intentarlo.' : 'The demo could not close. Try again.';
    const homeError = locale === 'es' ? 'No se pudo actualizar Inicio. Inténtalo de nuevo.' : 'Home could not be updated. Try again.';

    it.each([
      { action: 'inline', label: exit, words: exitError, draw: () => h(StoreDemoExit, { placement: 'inline' }) },
      { action: 'floating', label: exit, words: exitError, draw: () => h(StoreDemoExit, { placement: 'floating' }) },
      { action: 'hide', label: copy.hide, words: homeError, draw: () => h(LearningHomeCard) },
      { action: 'restore', label: copy.restore, words: homeError, draw: () => h(LearningLibrarySection, { onManage: vi.fn() }) },
    ])(`$action in ${locale} speaks once per rejected attempt`, async ({ action, label, words, draw }) => {
      setPlatform(os);
      vi.useFakeTimers();
      app.memberLanguage = locale;
      app.storeDemo = action === 'inline' || action === 'floating';
      learning.hidden = action === 'restore';
      const write = app.storeDemo ? app.exitStoreDemo : learning.save;
      write.mockReset();
      const queued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
      const direct = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
      const check = async (count: number) => {
        await vi.advanceTimersByTimeAsync(0);
        expect(queued.mock.calls).toEqual(os === 'ios' ? Array.from({ length: count }, () => [words, { queue: true }]) : []);
        expect(direct.mock.calls).toEqual(os === 'android' ? Array.from({ length: count }, () => [words]) : []);
      };

      const page = (covered: boolean) => app.storeDemo
        ? h(NoticeAnnouncementsDeferred.Provider, { value: covered }, draw())
        : h(AppCoverContext.Provider, { value: covered ? 'covered' : 'none' }, draw());
      screen = await render(page(false));
      const { container } = screen;
      await check(0);
      for (const attempt of [1, 2]) {
        let refuse!: () => void;
        write.mockReturnValueOnce(new Promise<void>((_, reject) => {
          refuse = () => reject(refusal());
        }));
        await press(getExposed(container, label));
        expect(write).toHaveBeenCalledTimes(attempt);
        if (app.storeDemo) expect(app.exitStoreDemo.mock.calls.at(-1)?.[0]?.()).toBe(true);
        else expect(write).toHaveBeenLastCalledWith({ chapterId: 'chapter-a', hidden: action === 'hide' });
        expect(container.textContent).not.toContain(words);
        await check(attempt - 1);

        if (attempt === 2) await screen.rerender(page(true));
        await act(async () => { refuse(); });
        expect(container.textContent).toContain(words);
        expect(container.textContent).not.toContain('internal detail');
        if (attempt === 2) {
          await check(1);
          await screen.rerender(page(false));
        }
        await check(attempt);
        expect(container.querySelector('[data-live="polite"], [data-live="assertive"]')).toBeNull();
        await screen.rerender(page(true));
        await screen.rerender(page(false));
        await check(attempt);
      }

      // An immediate retry may finish before React paints the busy state.
      write.mockRejectedValueOnce(refusal());
      await press(getExposed(container, label));
      await check(3);

      if (!app.storeDemo) {
        // A change elsewhere removes the action, then returns it. The
        // policy poll must not reintroduce a stale error as a new refusal.
        for (const hidden of [action === 'hide', action === 'restore']) {
          learning.hidden = hidden;
          await act(async () => { await vi.advanceTimersByTimeAsync(LEARNING_POLICY_POLL_MS); });
          expect(container.textContent).not.toContain(words);
          await check(3);
        }
      }

      write.mockResolvedValueOnce(undefined);
      await press(getExposed(container, label));
      expect(write).toHaveBeenCalledTimes(4);
      expect(container.textContent).not.toContain(words);
      if (action === 'hide') expect(container.textContent).toContain(copy.hiddenNote);
      if (action === 'restore') expect(container.textContent).toContain(copy.restored);
      await check(3);
    });
  }
});
