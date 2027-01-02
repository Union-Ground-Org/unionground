// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { noteResumeDraftReadFailure, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import type { MobileChapterMembership, MobileStaffRole } from '../services/supabase';

type RpcReply = { data: unknown; error: { code?: string; message?: string } | null; status?: number };
type AppMock = {
  mode: 'authenticated' | 'booting' | 'signedOut' | 'mfaRequired';
  memberLanguage: 'en' | 'es';
  session: { user: { id: string }; access_token: string } | null;
  notificationHistoryScope: string;
  organizationID: string | null;
  dashboard: { member: { id: string; chapterID: string | null } } | null;
  chapterMemberships: MobileChapterMembership[];
  organizationRoles: MobileStaffRole[];
  chapterRoles: MobileStaffRole[];
  authorizedRoles: MobileStaffRole[];
  staffRoleChoices: MobileStaffRole[];
  chosenStaffRole: MobileStaffRole | null;
  staffScopeAvailable: boolean;
  locked: boolean;
  assuranceUnavailable: boolean;
  sessionRestricted: boolean;
  sessionRestrictionPending: boolean;
  privacyCovered: boolean;
  resumeDraftReads: { dashboard: boolean; memberships: boolean; staff: boolean };
  refresh?: (reason?: string) => Promise<void>;
  refreshing?: boolean;
};

const port = vi.hoisted(() => ({
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<RpcReply>>(),
  refresh: vi.fn<(reason?: string) => Promise<void>>(),
  app: undefined as AppMock | undefined,
}));

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app! }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({ rpc: port.rpc }) }));
// The people form has its own tests (groupPlacements.screen.test.tsx).
vi.mock('./GroupPeopleCard', () => ({ GroupPeopleCard: () => null }));

import { StewardGroupDirectory } from './StewardGroupDirectory';

const makeMembership = (overrides: Partial<MobileChapterMembership> = {}): MobileChapterMembership => ({
  chapterID: 'chapter-a',
  organizationID: 'org-a',
  name: 'North Campaign',
  region: 'North',
  selected: true,
  pinned: false,
  lastSelectedAt: '2026-12-16T12:00:00Z',
  joinedAt: '2026-01-01T00:00:00Z',
  roles: ['steward'],
  organizationRoles: ['steward'],
  chapterRoles: ['steward'],
  ...overrides,
});

const makeApp = (overrides: Partial<AppMock> = {}): AppMock => ({
  mode: 'authenticated',
  memberLanguage: 'en',
  session: { user: { id: 'member-a' }, access_token: 'session-token-1' },
  notificationHistoryScope: JSON.stringify(['authenticated', 'member-a', 'sid-1', 'org-a', 'chapter-a', null, false, false]),
  organizationID: 'org-a',
  dashboard: { member: { id: 'member-a', chapterID: 'chapter-a' } },
  chapterMemberships: [makeMembership()],
  organizationRoles: ['steward'],
  chapterRoles: ['steward'],
  authorizedRoles: ['steward'],
  staffRoleChoices: [],
  chosenStaffRole: null,
  staffScopeAvailable: true,
  locked: false,
  assuranceUnavailable: false,
  sessionRestricted: false,
  sessionRestrictionPending: false,
  privacyCovered: false,
  resumeDraftReads: { dashboard: true, memberships: true, staff: true },
  refresh: (reason?: string) => port.refresh(reason),
  refreshing: false,
  ...overrides,
});

const rootGroup = { id: 'group-1', parentId: null, name: 'District 4', kind: 'district' };
const childGroup = { id: 'group-2', parentId: 'group-1', name: 'East Yard', kind: 'worksite' };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

const flush = async () => {
  await act(async () => {
    for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
  });
};

let view: Rendered | null = null;

beforeEach(() => {
  port.rpc.mockReset();
  port.refresh.mockReset().mockResolvedValue(undefined);
  port.app = makeApp();
  syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  setPlatform('ios');
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('StewardGroupDirectory role revocation and refusal on %s', (platform) => {
  it('clears held groups and drops a late reply when an organization role is revoked under a dual org+campaign hat', async () => {
    setPlatform(platform);
    const lateChild = deferred<RpcReply>();
    port.rpc
      .mockResolvedValueOnce({ data: { items: [rootGroup], hasMore: false }, error: null })
      .mockReturnValueOnce(lateChild.promise);

    view = await render(h(StewardGroupDirectory));
    await press(getExposed(view.container, 'Browse groups'));
    await flush();
    expect(view.container.textContent).toContain('District 4');

    // Start drilling into District 4 so a response is in flight when revocation lands.
    await press(getExposed(view.container, 'District 4'));
    expect(view.container.textContent).toContain('Loading groups');

    // Org steward grant is revoked while chapter steward stays active and selection is unchanged.
    port.app = makeApp({
      organizationRoles: [],
      chapterRoles: ['steward'],
      authorizedRoles: ['steward'],
      chapterMemberships: [makeMembership({ roles: ['steward'], organizationRoles: [], chapterRoles: ['steward'] })],
    });
    await view.rerender(h(StewardGroupDirectory));
    await flush();

    // DirectoryCard remounted closed; held groups and parent heading are cleared.
    expect(view.container.textContent).not.toContain('District 4');
    getExposed(view.container, 'Browse groups');

    // Late answer from before revocation arrives and is dropped.
    lateChild.resolve({ data: { items: [childGroup], hasMore: false }, error: null });
    await flush();
    expect(view.container.textContent).not.toContain('East Yard');
    expect(view.container.textContent).not.toContain('District 4');
  });

  it('clears held groups and drops a late reply when a non-chosen organization role is revoked under multi-hat selection', async () => {
    setPlatform(platform);
    const latePage = deferred<RpcReply>();
    port.app = makeApp({
      organizationRoles: [],
      chapterRoles: ['steward'],
      authorizedRoles: ['steward'],
      staffRoleChoices: ['steward', 'advisor'],
      chosenStaffRole: 'steward',
      chapterMemberships: [makeMembership({
        roles: ['steward', 'advisor'],
        organizationRoles: ['advisor'],
        chapterRoles: ['steward', 'advisor'],
      })],
    });
    port.rpc
      .mockResolvedValueOnce({ data: { items: [rootGroup], hasMore: false }, error: null })
      .mockReturnValueOnce(latePage.promise);

    view = await render(h(StewardGroupDirectory));
    await press(getExposed(view.container, 'Browse groups'));
    await flush();
    expect(view.container.textContent).toContain('District 4');

    await press(getExposed(view.container, 'District 4'));

    // Org advisor is revoked while chapter advisor and chosen steward both remain (staffRoleChoices stays ['steward', 'advisor']).
    port.app = makeApp({
      organizationRoles: [],
      chapterRoles: ['steward'],
      authorizedRoles: ['steward'],
      staffRoleChoices: ['steward', 'advisor'],
      chosenStaffRole: 'steward',
      chapterMemberships: [makeMembership({
        roles: ['steward', 'advisor'],
        organizationRoles: [],
        chapterRoles: ['steward', 'advisor'],
      })],
    });
    await view.rerender(h(StewardGroupDirectory));
    await flush();

    expect(view.container.textContent).not.toContain('District 4');
    latePage.resolve({ data: { items: [childGroup], hasMore: false }, error: null });
    await flush();
    expect(view.container.textContent).not.toContain('East Yard');
  });

  it('clears held groups for a chapterless multi-hat officer when a non-chosen org role is revoked', async () => {
    setPlatform(platform);
    port.app = makeApp({
      dashboard: { member: { id: 'member-a', chapterID: null } },
      chapterMemberships: [],
      organizationRoles: ['steward'],
      chapterRoles: [],
      authorizedRoles: ['steward'],
      staffRoleChoices: ['steward', 'advisor'],
      chosenStaffRole: 'steward',
    });
    port.rpc.mockResolvedValueOnce({ data: { items: [rootGroup], hasMore: false }, error: null });

    view = await render(h(StewardGroupDirectory));
    await press(getExposed(view.container, 'Browse groups'));
    await flush();
    expect(view.container.textContent).toContain('District 4');

    // Non-chosen org advisor is revoked; chosen steward remains the sole org role.
    port.app = makeApp({
      dashboard: { member: { id: 'member-a', chapterID: null } },
      chapterMemberships: [],
      organizationRoles: ['steward'],
      chapterRoles: [],
      authorizedRoles: ['steward'],
      staffRoleChoices: [],
      chosenStaffRole: null,
    });
    await view.rerender(h(StewardGroupDirectory));
    await flush();
    expect(view.container.textContent).not.toContain('District 4');
  });

  it('keeps open state and loaded groups when memberships or roles only reorder or change labels', async () => {
    setPlatform(platform);
    port.app = makeApp({
      organizationRoles: ['advisor', 'steward'],
      chapterRoles: ['steward'],
      authorizedRoles: ['advisor', 'steward'],
      staffRoleChoices: ['steward', 'advisor'],
      chosenStaffRole: 'steward',
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', name: 'North Campaign', region: 'North', pinned: false, selected: true, organizationRoles: ['advisor', 'steward'] }),
        makeMembership({ chapterID: 'chapter-b', name: 'South Campaign', region: 'South', pinned: false, selected: false, organizationRoles: ['advisor', 'steward'] }),
      ],
    });
    port.rpc.mockResolvedValueOnce({ data: { items: [rootGroup], hasMore: false }, error: null });

    view = await render(h(StewardGroupDirectory));
    await press(getExposed(view.container, 'Browse groups'));
    await flush();
    expect(view.container.textContent).toContain('District 4');
    expect(port.rpc).toHaveBeenCalledTimes(1);

    // Reorder memberships and role arrays, rename chapter and change pin/region without changing authority.
    port.app = makeApp({
      organizationRoles: ['steward', 'advisor'],
      chapterRoles: ['steward'],
      authorizedRoles: ['steward', 'advisor'],
      staffRoleChoices: ['advisor', 'steward'],
      chosenStaffRole: 'steward',
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-b', name: 'South Renamed', region: 'Metro', pinned: true, selected: false, organizationRoles: ['steward', 'advisor'] }),
        makeMembership({ chapterID: 'chapter-a', name: 'North Renamed', region: 'Central', pinned: true, selected: true, organizationRoles: ['steward', 'advisor'] }),
      ],
    });
    await view.rerender(h(StewardGroupDirectory));
    await flush();

    expect(view.container.textContent).toContain('District 4');
    expect(port.rpc).toHaveBeenCalledTimes(1);
  });

  it.each<['en' | 'es', RpcReply, string]>([
    ['en', { data: null, status: 401, error: { message: 'Unauthorized' } }, 'This sign-in does not have permission to load groups.'],
    ['en', { data: null, status: 403, error: { code: '42501', message: 'permission denied' } }, 'This sign-in does not have permission to load groups.'],
    ['es', { data: null, status: 403, error: { code: '42501', message: 'permission denied' } }, 'Esta sesión no tiene permiso para cargar los grupos.'],
  ])('clears drilled-in group heading and trail on a 401/403/42501 refusal (%s)', async (language, refusal, expectedCopy) => {
    setPlatform(platform);
    port.app = makeApp({ memberLanguage: language });
    port.rpc
      .mockResolvedValueOnce({ data: { items: [rootGroup], hasMore: false }, error: null })
      .mockResolvedValueOnce(refusal);

    view = await render(h(StewardGroupDirectory));
    await press(getExposed(view.container, language === 'es' ? 'Explorar grupos' : 'Browse groups'));
    await flush();
    expect(view.container.textContent).toContain('District 4');

    await press(getExposed(view.container, 'District 4'));
    await flush();

    expect(view.container.textContent).toContain(expectedCopy);
    expect(view.container.textContent).not.toContain('District 4');
    expect(view.container.textContent).not.toContain(language === 'es' ? 'Subir un nivel' : 'Go up one group');
  });

  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Your groups', 'Browse groups', 'This sign-in does not have permission to load groups. Sign in again to check your access.', 'Try again'],
    ['es', 'Tus grupos', 'Explorar grupos', 'Esta sesión no tiene permiso para cargar los grupos. Vuelve a iniciar sesión para comprobar tu acceso.', 'Reintentar'],
  ])('replaces held groups with localized refusal copy and single-flight provider refresh on provider refusal (%s)', async (language, title, openLabel, deniedCopy, retryLabel) => {
    setPlatform(platform);
    const refreshDeferred = deferred<void>();
    port.app = makeApp({ memberLanguage: language });
    port.rpc.mockResolvedValueOnce({ data: { items: [rootGroup], hasMore: false }, error: null });
    port.refresh.mockReturnValueOnce(refreshDeferred.promise);

    view = await render(h(StewardGroupDirectory));
    await press(getExposed(view.container, openLabel));
    await flush();
    expect(view.container.textContent).toContain('District 4');
    expect(port.rpc).toHaveBeenCalledTimes(1);

    await act(async () => {
      noteResumeDraftReadFailure({ code: '42501', status: 403, message: 'member session required' });
    });
    await flush();

    expect(view.container.textContent).not.toContain('District 4');
    expect(view.container.textContent).toContain(title);
    expect(view.container.textContent).toContain(deniedCopy);

    const retryButton = getExposed(view.container, retryLabel);
    await press(retryButton);
    await press(retryButton);
    expect(port.refresh).toHaveBeenCalledTimes(1);
    expect(port.refresh).toHaveBeenCalledWith('user-refresh');
    expect(port.rpc).toHaveBeenCalledTimes(1);

    // Completing refresh and clearing provider refusal returns the card closed at root with no stale groups.
    await act(async () => {
      syncResumeDraftContext({ ...port.app!, sessionID: 'sid-1' });
      refreshDeferred.resolve();
    });
    await view.rerender(h(StewardGroupDirectory));
    await flush();
    expect(view.container.textContent).toContain(openLabel);
    expect(view.container.textContent).not.toContain('District 4');
  });

  it.each<[string, Partial<AppMock>]>([
    ['locked', { locked: true }],
    ['privacyCovered', { privacyCovered: true }],
    ['assuranceUnavailable', { assuranceUnavailable: true }],
    ['sessionRestrictionPending', { sessionRestrictionPending: true }],
    ['ineligible hat', { chapterRoles: [], organizationRoles: [], authorizedRoles: [], chapterMemberships: [makeMembership({ roles: [], chapterRoles: [], organizationRoles: [] })] }],
  ])('still returns null on provider refusal when %s', async (_label, overrides) => {
    setPlatform(platform);
    port.app = makeApp(overrides);
    await act(async () => {
      noteResumeDraftReadFailure({ code: '42501', status: 403, message: 'member session required' });
    });
    view = await render(h(StewardGroupDirectory));
    await flush();
    expect(view.container.textContent).toBe('');
  });

  it('keeps ordinary direct group-load failures on the unavailable message and retries via RPC', async () => {
    setPlatform(platform);
    port.rpc
      .mockResolvedValueOnce({ data: null, status: 503, error: { message: 'Service unavailable' } })
      .mockResolvedValueOnce({ data: { items: [rootGroup], hasMore: false }, error: null });

    view = await render(h(StewardGroupDirectory));
    await press(getExposed(view.container, 'Browse groups'));
    await flush();
    expect(view.container.textContent).toContain('Groups could not be loaded. Try again.');

    await press(getExposed(view.container, 'Try again'));
    await flush();
    expect(port.rpc).toHaveBeenCalledTimes(2);
    expect(port.refresh).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain('District 4');
  });
});
