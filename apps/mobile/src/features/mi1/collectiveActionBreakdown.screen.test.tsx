// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';

const api = vi.hoisted(() => ({ list: vi.fn(), breakdown: vi.fn() }));
const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', roles: ['admin'], granted: ['admin'], chapter: 'chapter-1', org: 'org-1' }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../lib/windowInsets', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('../../components/ui', async () => {
  const ui = await import('../../testing/uiStandIn');
  return { ...ui, OptionPicker: () => null,
    // The shared stand-in omits StateMessage's real action slot. Keep the
    // production Retry reachable here without changing shared test setup.
    StateMessage: (props: { title: string; body?: string; loading?: boolean; action?: ReactNode }) =>
      h('div', null, h(ui.StateMessage, props), props.action),
  };
});
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => undefined, queueAccessibilityAnnouncement: () => () => undefined }));
vi.mock('./ConnectionSuggestionsPanel', () => ({ ConnectionSuggestionsPanel: () => null }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', memberLanguage: app.language, dashboard: { member: { id: 'admin-1', chapterID: app.chapter } },
  authorizedRoles: app.granted, organizationRoles: app.roles, organizationID: app.org,
  chapterMemberships: [{ chapterID: app.chapter, organizationID: app.org, selected: true }],
}) }));
vi.mock('../../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => null, 'admin-1'),
  loadMobileCollectiveActions: api.list, loadMobileCollectiveActionGoalBreakdown: api.breakdown,
  saveMobileCollectiveAction: vi.fn(), loadMobileOrganizationIntelligenceSnapshot: vi.fn(),
  requestMobileCollectiveActionExport: vi.fn(), saveMobileOrganizationChartNode: vi.fn(),
  saveMobileOrganizationRelationship: vi.fn(), saveMobileOrganizationTimelineEvent: vi.fn(),
  saveMobileOrganizationTopicProgress: vi.fn(), toggleMobileCollectiveActionParticipation: vi.fn(),
}));

import { CollectiveActionsScreen } from './OrganizationIntelligenceScreens';
import { nativeUiText } from '../../lib/nativeUiCopy';

const action = (id = 'action-1') => ({ id, kind: 'petition', status: 'published', title: 'Safer shifts', summary: 'A staffing petition.', targetCount: 100, participantCount: 49, viewerCanJoin: false });
const data = (id = 'action-1') => ({ actionId: id, participantCount: 49, targetCount: 100,
  byShift: [{ label: 'Day', count: null, suppressed: true }, { label: 'Night', count: null, suppressed: true }],
  byClassification: [{ label: 'Technician', count: 49, suppressed: false }],
});
let screen: Rendered | null = null;
const flush = async () => { await act(async () => { await Promise.resolve(); }); };
const mount = async () => {
  api.list.mockImplementation(async () => ({ organizationId: app.org, hasMore: false, actions: [action()] }));
  screen = await render(h(CollectiveActionsScreen)); await flush(); return screen;
};
afterEach(async () => {
  await screen?.unmount(); screen = null;
  api.list.mockReset(); api.breakdown.mockReset(); setPlatform('ios');
  app.language = 'en'; app.roles = ['admin']; app.granted = ['admin']; app.chapter = 'chapter-1'; app.org = 'org-1';
});

describe.each(['ios', 'android'] as const)('native goal breakdown on %s', (platform) => {
  it.each(['en', 'es'] as const)('reads on demand and keeps hidden counts private in %s', async (language) => {
    setPlatform(platform); app.language = language; const t = nativeUiText(language);
    api.breakdown.mockResolvedValue(data());
    const view = await mount(); expect(api.breakdown).not.toHaveBeenCalled();
    const button = () => getExposed(view.container, t('Progress by shift and classification'));
    await press(button()); await flush();
    expect(api.breakdown).toHaveBeenCalledExactlyOnceWith('action-1');
    const text = view.container.textContent ?? '';
    expect(text).toContain(t('{count} of {target} toward the goal', { count: 49, target: 100 }));
    expect(text).toContain(t('By shift')); expect(text).toContain(t('By classification'));
    expect(text.match(new RegExp(t('Hidden'), 'g'))).toHaveLength(2);
    expect(text).toContain(t('This breakdown is hidden to protect small groups. Each group needs at least 25 people.'));
    expect(text).toContain('Day'); expect(text).toContain('Night'); expect(text).toContain('Technician');
    await press(button()); expect(view.container.textContent).not.toContain('Technician');
    await press(button()); await flush(); expect(api.breakdown).toHaveBeenCalledTimes(2);
  });

  it.each(['member', 'steward', 'coordinator', 'advisor', 'vp'])('offers no breakdown to %s', async (role) => {
    setPlatform(platform); app.roles = role === 'member' ? [] : [role]; app.granted = [role];
    const view = await mount();
    expect(view.container.textContent).not.toContain('Progress by shift and classification');
    expect(api.breakdown).not.toHaveBeenCalled();
  });

  it('does not treat a chapter-only Admin grant as an organization Admin', async () => {
    setPlatform(platform); app.roles = []; app.granted = ['admin'];
    const view = await mount();
    expect(view.container.textContent).not.toContain('Progress by shift and classification');
    expect(api.breakdown).not.toHaveBeenCalled();
  });
});

it('shows a real empty result without inventing dimension counts', async () => {
  api.breakdown.mockResolvedValue({ ...data(), participantCount: 0, byShift: [], byClassification: [] });
  const view = await mount(); await press(getExposed(view.container, 'Progress by shift and classification')); await flush();
  expect(view.container.textContent).toContain('No one has joined yet.');
  expect(view.container.textContent).not.toContain('By shift');
});

it('shows a failed read and retries without displaying earlier data', async () => {
  api.breakdown.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(data());
  const view = await mount(); await press(getExposed(view.container, 'Progress by shift and classification')); await flush();
  expect(view.container.textContent).toContain('The breakdown could not be loaded. Try again.');
  expect(view.container.textContent).not.toContain('Technician');
  await press(getExposed(view.container, 'Try again')); await flush();
  expect(view.container.textContent).toContain('Technician');
});

it.each([
  ['not authorized', 'Only organization Admins can see this breakdown.'],
  ['mfa required', 'Confirm your sign-in before viewing this breakdown.'],
  ['platform organization is private', 'This organization keeps participation private.'],
])('explains a server refusal (%s) without presenting zero', async (message, expected) => {
  api.breakdown.mockRejectedValue({ code: '42501', message });
  const view = await mount(); await press(getExposed(view.container, 'Progress by shift and classification')); await flush();
  expect(view.container.textContent).toContain(expected);
  expect(view.container.textContent).not.toContain('No one has joined yet.');
});

it('discards a read that finishes after the breakdown is closed and reopened', async () => {
  let finish: (value: unknown) => void = () => undefined;
  api.breakdown.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(data());
  const view = await mount(); const button = () => getExposed(view.container, 'Progress by shift and classification');
  await press(button()); expect(view.container.textContent).toContain('Counting…');
  await press(button()); await press(button()); await flush();
  await act(async () => { finish({ ...data(), byClassification: [{ label: 'OLD RESPONSE', count: 49 }] }); });
  expect(view.container.textContent).toContain('Technician');
  expect(view.container.textContent).not.toContain('OLD RESPONSE');
});

it.each(['chapter', 'org'] as const)('discards pending data after a %s switch', async (field) => {
  let finish: (value: unknown) => void = () => undefined;
  api.breakdown.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = await mount(); await press(getExposed(view.container, 'Progress by shift and classification'));
  app[field] = field === 'chapter' ? 'chapter-2' : 'org-2';
  await view.rerender(h(CollectiveActionsScreen)); await flush();
  await act(async () => { finish({ ...data(), byClassification: [{ label: 'OLD WORKSPACE', count: 49 }] }); });
  expect(view.container.textContent).not.toContain('OLD WORKSPACE');
  expect(view.container.textContent).not.toContain('Technician');
});
