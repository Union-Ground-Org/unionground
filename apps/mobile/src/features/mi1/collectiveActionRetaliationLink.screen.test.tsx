// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import { harnessApp } from '../../testing/retainedDraftHarness';
import { loadMobileCollectiveActions } from '../../services/supabase';

const app = vi.hoisted(() => ({ country: 'US' as string | null, language: 'en' as 'en' | 'es', push: vi.fn() }));
vi.mock('expo-router', () => ({ router: { push: app.push } }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../lib/windowInsets', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => undefined, queueAccessibilityAnnouncement: () => () => undefined }));
vi.mock('./ConnectionSuggestionsPanel', () => ({ ConnectionSuggestionsPanel: () => null }));
vi.mock('../../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/Chicago' }) }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({
  ...harnessApp(), memberLanguage: app.language,
  regionalFormats: app.country ? { country: app.country } : null,
  authorizedRoles: [], organizationRoles: [], chapterRoles: [], chosenStaffRole: null,
}) }));
vi.mock('../../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => null, harnessApp().session!.user.id),
  loadMobileCollectiveActions: vi.fn(async () => ({ organizationId: harnessApp().organizationID, actions: [
    { id: 'a1', kind: 'rally', status: 'published', title: 'Safer shifts', targetCount: 50, participantCount: 3, viewerCanJoin: true },
  ] })),
}));
import { CollectiveActionsScreen } from './OrganizationIntelligenceScreens';

let view: Rendered | null = null;
afterEach(async () => {
  await view?.unmount();
  view = null;
  app.push.mockReset();
  setPlatform('ios');
});

describe.each(['ios', 'android'] as const)('Collective action protection on %s', platform => {
  it.each(['en', 'es'] as const)('opens the retaliation guide before Join (%s)', async language => {
    setPlatform(platform);
    app.language = language;
    app.country = 'US';
    view = await render(h(CollectiveActionsScreen));
    const readers = language === 'en' ? 'can export the list' : 'pueden exportar la lista';
    const note = language === 'en' ? 'The rights guide is general information, not legal advice.' : 'La guía de derechos es información general, no asesoría legal.';
    const label = language === 'en' ? 'Read what the rights guide says about retaliation' : 'Lee lo que dice la guía de derechos sobre las represalias';
    const join = language === 'en' ? 'Join action' : 'Unirse a la acción';
    const text = view.container.textContent ?? '';
    expect(text).toContain(readers);
    expect(text.indexOf(note)).toBeGreaterThan(text.indexOf(readers));
    expect(text.indexOf(label)).toBeGreaterThan(text.indexOf(note));
    expect(text.indexOf(join)).toBeGreaterThan(text.indexOf(label));
    expect(app.push).not.toHaveBeenCalled();
    await press(getExposed(view.container, label));
    await vi.waitFor(() => expect(app.push).toHaveBeenCalledExactlyOnceWith('/feature/rights?source=rights%3Aretaliation'));
  });

  it.each(['loading', 'empty'])('hides both guide lines while the US list is %s', async state => {
    setPlatform(platform);
    app.language = 'en';
    app.country = 'US';
    vi.mocked(loadMobileCollectiveActions).mockImplementationOnce(async () =>
      state === 'loading' ? new Promise<never>(() => {}) : { organizationId: harnessApp().organizationID, actions: [] });
    view = await render(h(CollectiveActionsScreen));
    expect(view.container.textContent).toContain(state === 'loading' ? 'Loading collective actions' : 'No active actions');
    expect(view.container.textContent).not.toMatch(/not legal advice|retaliation/);
  });

  it('stays on the action list when the router cannot load', async () => {
    setPlatform(platform);
    app.language = 'en';
    app.country = 'US';
    const failLoad = vi.fn(() => { throw new Error('Router unavailable'); });
    vi.doMock('expo-router', failLoad);
    try {
      view = await render(h(CollectiveActionsScreen));
      await press(getExposed(view.container, 'Read what the rights guide says about retaliation'));
      await vi.waitFor(() => expect(failLoad).toHaveBeenCalledOnce());
      expect(app.push).not.toHaveBeenCalled();
      expect(getExposed(view.container, 'Join action')).toBeTruthy();
    } finally {
      vi.doMock('expo-router', () => ({ router: { push: app.push } }));
    }
  });

  it.each(['CA', null])('keeps Join but hides both lines for country %s', async country => {
    setPlatform(platform);
    app.language = 'en';
    app.country = country;
    view = await render(h(CollectiveActionsScreen));
    expect(getExposed(view.container, 'Join action')).toBeTruthy();
    expect(view.container.textContent).not.toMatch(/not legal advice|retaliation/);
  });
});
