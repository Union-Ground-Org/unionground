// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { noteResumeDraftReadFailure, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import type { MentionHit } from '../data/channelControls';
import type { MobileChapterMembership, MobileStaffRole } from '../services/supabase';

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
  locked: boolean;
  assuranceUnavailable: boolean;
  sessionRestricted: boolean;
  sessionRestrictionPending: boolean;
  privacyCovered: boolean;
  resumeDraftReads: { dashboard: boolean; memberships: boolean; staff: boolean };
};

type RpcReply = { data: unknown; error: unknown; status?: number };
const port = vi.hoisted(() => ({
  app: undefined as AppMock | undefined,
  searchMentions: vi.fn<(query: string) => Promise<MentionHit[]>>(),
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<RpcReply>>(),
  useRealSearch: false,
  reloadControls: vi.fn<() => Promise<void>>(),
  controlsStatus: 'ready' as 'unavailable' | 'loading' | 'ready' | 'error',
  mentionSearchEnabled: true,
}));

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-router', () => ({
  Redirect: ({ href }: { href: string }) => h('div', { 'data-redirect': href }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../theme/buttonSystem', () => ({ SystemBButtons: ({ children }: { children?: ReactNode }) => children }));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => children }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app! }));
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => ({ rpc: port.rpc }),
  captureSessionWriter: vi.fn(),
}));
vi.mock('../data/channelControls', async () => {
  const actual = await vi.importActual<typeof import('../data/channelControls')>('../data/channelControls');
  return {
    ...actual,
    channelControlsApi: {
      ...actual.channelControlsApi,
      searchMentions: (query: string) => (port.useRealSearch ? actual.channelControlsApi.searchMentions(query) : port.searchMentions(query)),
    },
    useChannelControls: () => ({
      controls: { available: true, switches: { mentionSearch: port.mentionSearchEnabled } },
      status: port.controlsStatus,
      reload: port.reloadControls,
    }),
  };
});

import MentionsRoute from '../../app/mentions';
import { channelControlsApi } from '../data/channelControls';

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
  organizationRoles: [],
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
  organizationRoles: [],
  chapterRoles: ['steward'],
  authorizedRoles: ['steward'],
  staffRoleChoices: [],
  chosenStaffRole: null,
  locked: false,
  assuranceUnavailable: false,
  sessionRestricted: false,
  sessionRestrictionPending: false,
  privacyCovered: false,
  resumeDraftReads: { dashboard: true, memberships: true, staff: true },
  ...overrides,
});

const staffMention: MentionHit = {
  postId: 'post-staff-1',
  threadId: 'thread-staff-1',
  spaceId: 'space-staff-1',
  threadTitle: 'Committee members only',
  spaceName: 'Committee desk',
  body: 'Confidential committee member strategy note for issue 402.',
  authorName: 'Jordan',
  createdAt: '2026-12-16T10:00:00Z',
  reason: 'mention',
};

const memberMention: MentionHit = {
  postId: 'post-member-1',
  threadId: 'thread-member-1',
  spaceId: 'space-member-1',
  threadTitle: 'General campaign',
  spaceName: 'General',
  body: 'All-member meeting moved to Thursday.',
  authorName: 'Casey',
  createdAt: '2026-12-16T11:00:00Z',
  reason: 'here',
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
    for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
  });
};

let view: Rendered | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  port.searchMentions.mockReset();
  port.rpc.mockReset();
  port.useRealSearch = false;
  port.reloadControls.mockReset().mockResolvedValue(undefined);
  port.controlsStatus = 'ready';
  port.mentionSearchEnabled = true;
  port.app = makeApp();
  syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  vi.useRealTimers();
  setPlatform('ios');
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('MentionsRoute role revocation and refusal on %s', (platform) => {
  it.each<['en' | 'es', string]>([['en', 'Deleted account'], ['es', 'Cuenta eliminada']])('names a deleted author in the worker\'s language (%s, #15592)', async (memberLanguage, words) => {
    setPlatform(platform);
    port.app = makeApp({ memberLanguage });
    syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
    port.searchMentions.mockResolvedValue([{ ...memberMention, authorName: 'Deleted account' }]);
    view = await render(h(MentionsRoute));
    await flush();
    expect(view.container.textContent).toContain(words);
    if (memberLanguage === 'es') expect(view.container.textContent).not.toContain('Deleted account');
  });

  it('clears staff-only mention bodies and drops a late reply when staff roles are revoked with selection unchanged', async () => {
    setPlatform(platform);
    const lateSearch = deferred<MentionHit[]>();
    const afterRevocation = deferred<MentionHit[]>();
    port.searchMentions
      .mockResolvedValueOnce([staffMention])
      .mockReturnValueOnce(lateSearch.promise)
      .mockReturnValueOnce(afterRevocation.promise);

    view = await render(h(MentionsRoute));
    await flush();
    expect(view.container.textContent).toContain(staffMention.body);

    // Trigger an in-flight search before revocation arrives.
    await type(getExposed(view.container, 'Search your mentions'), 'grievance');
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(port.searchMentions).toHaveBeenCalledTimes(2);

    // In-session refresh confirms the staff role was revoked while selected chapter is unchanged.
    port.app = makeApp({
      chapterRoles: [],
      authorizedRoles: [],
      chapterMemberships: [makeMembership({ roles: [], chapterRoles: [], organizationRoles: [] })],
    });
    await view.rerender(h(MentionsRoute));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });

    // Late answer from before revocation arrives; MentionList remounted so it must be ignored.
    lateSearch.resolve([staffMention]);
    await flush();
    expect(view.container.textContent).not.toContain(staffMention.body);

    afterRevocation.resolve([memberMention]);
    await flush();
    expect(view.container.textContent).toContain(memberMention.body);
    expect(view.container.textContent).not.toContain(staffMention.body);
  });

  it('keeps search query and loaded mentions when roles or memberships only reorder or change labels', async () => {
    setPlatform(platform);
    port.app = makeApp({
      organizationRoles: ['advisor', 'steward'],
      chapterRoles: ['steward'],
      authorizedRoles: ['advisor', 'steward'],
      staffRoleChoices: ['steward', 'advisor'],
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', name: 'North Campaign', region: 'North', pinned: false, selected: true, roles: ['advisor', 'steward'], organizationRoles: ['advisor', 'steward'] }),
        makeMembership({ chapterID: 'chapter-b', name: 'South Campaign', region: 'South', pinned: false, selected: false, roles: ['advisor', 'steward'], organizationRoles: ['advisor', 'steward'] }),
      ],
    });
    port.searchMentions.mockResolvedValueOnce([staffMention]);

    view = await render(h(MentionsRoute));
    await flush();
    expect(view.container.textContent).toContain(staffMention.body);
    expect(port.searchMentions).toHaveBeenCalledTimes(1);

    // Reorder role arrays and memberships and rename chapter without changing effective authority.
    port.app = makeApp({
      organizationRoles: ['steward', 'advisor'],
      chapterRoles: ['steward'],
      authorizedRoles: ['steward', 'advisor'],
      staffRoleChoices: ['advisor', 'steward'],
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-b', name: 'South Renamed', region: 'West', pinned: true, selected: false, roles: ['steward', 'advisor'], organizationRoles: ['steward', 'advisor'] }),
        makeMembership({ chapterID: 'chapter-a', name: 'North Renamed', region: 'East', pinned: true, selected: true, roles: ['steward', 'advisor'], organizationRoles: ['steward', 'advisor'] }),
      ],
    });
    await view.rerender(h(MentionsRoute));
    await flush();

    expect(view.container.textContent).toContain(staffMention.body);
    expect(port.searchMentions).toHaveBeenCalledTimes(1);
  });

  it.each<['en' | 'es', Record<string, unknown>, string]>([
    ['en', { status: 401, message: 'Unauthorized' }, 'Sign in again to check your mentions.'],
    ['en', { status: 403, code: '42501', message: 'permission denied' }, 'Sign in again to check your mentions.'],
    ['es', { status: 403, code: '42501', message: 'permission denied' }, 'Vuelve a iniciar sesión para ver tus menciones.'],
  ])('clears loaded mention bodies on a 401/403/42501 refusal (%s)', async (language, refusal, expectedCopy) => {
    setPlatform(platform);
    port.app = makeApp({ memberLanguage: language });
    port.searchMentions
      .mockResolvedValueOnce([staffMention])
      .mockRejectedValueOnce(refusal);

    view = await render(h(MentionsRoute));
    await flush();
    expect(view.container.textContent).toContain(staffMention.body);

    await type(getExposed(view.container, language === 'es' ? 'Buscar en tus menciones' : 'Search your mentions'), 'note');
    await flush();

    expect(view.container.textContent).not.toContain(staffMention.body);
    expect(view.container.textContent).toContain(expectedCopy);
  });

  it('clears held mention bodies immediately when locked, assurance-unavailable, or provider read is refused', async () => {
    setPlatform(platform);
    port.searchMentions.mockResolvedValue([staffMention]);

    view = await render(h(MentionsRoute));
    await flush();
    expect(view.container.textContent).toContain(staffMention.body);

    await act(async () => {
      noteResumeDraftReadFailure({ code: '42501', status: 403, message: 'member session required' });
    });
    await flush();
    expect(view.container.textContent).not.toContain(staffMention.body);

    // Reset provider refusal and verify locked / assuranceUnavailable also clear mounted rows.
    port.app = makeApp();
    syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
    await view.rerender(h(MentionsRoute));
    await flush();
    expect(view.container.textContent).toContain(staffMention.body);

    port.app = makeApp({ locked: true });
    await view.rerender(h(MentionsRoute));
    await flush();
    expect(view.container.textContent).not.toContain(staffMention.body);
  });

  it.each<['en' | 'es', number, unknown, string, string]>([
    ['en', 401, { message: 'Unauthorized' }, 'Sign in again to check your mentions.', 'Mentions could not be loaded.'],
    ['en', 403, { message: 'Forbidden' }, 'Sign in again to check your mentions.', 'Mentions could not be loaded.'],
    ['es', 401, { message: 'Unauthorized' }, 'Vuelve a iniciar sesión para ver tus menciones.', 'No se pudieron cargar las menciones.'],
    ['es', 403, { message: 'Forbidden' }, 'Vuelve a iniciar sesión para ver tus menciones.', 'No se pudieron cargar las menciones.'],
    ['en', 403, Object.freeze({ message: 'Forbidden frozen' }), 'Sign in again to check your mentions.', 'Mentions could not be loaded.'],
  ])('(%s) preserves HTTP-only %i status across channelControlsApi.searchMentions and shows refusal copy', async (language, status, rpcError, expectedRefusal, genericError) => {
    setPlatform(platform);
    port.useRealSearch = true;
    port.app = makeApp({ memberLanguage: language });
    port.rpc
      .mockResolvedValueOnce({ data: [staffMention], error: null, status: 200 })
      .mockResolvedValueOnce({ data: null, error: rpcError, status })
      .mockResolvedValueOnce({ data: [], error: null, status: 200 });

    view = await render(h(MentionsRoute));
    await flush();
    expect(view.container.textContent).toContain(staffMention.body);

    await type(getExposed(view.container, language === 'es' ? 'Buscar en tus menciones' : 'Search your mentions'), 'note');
    await flush();

    expect(view.container.textContent).not.toContain(staffMention.body);
    expect(view.container.textContent).toContain(expectedRefusal);
    expect(view.container.textContent).not.toContain(genericError);
    expect(port.rpc).toHaveBeenCalledTimes(2);

    await press(getExposed(view.container, language === 'es' ? 'Reintentar' : 'Try again'));
    await flush();
    expect(port.rpc).toHaveBeenCalledTimes(3);
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'Mentions could not be loaded.', 'Sign in again to check your mentions.'],
    ['es', 'No se pudieron cargar las menciones.', 'Vuelve a iniciar sesión para ver tus menciones.'],
  ])('keeps ordinary HTTP 503 search errors on generic failure copy (%s)', async (language, genericError, refusalCopy) => {
    setPlatform(platform);
    port.useRealSearch = true;
    port.app = makeApp({ memberLanguage: language });
    port.rpc
      .mockResolvedValueOnce({ data: [staffMention], error: null, status: 200 })
      .mockResolvedValueOnce({ data: null, error: { message: 'Service unavailable' }, status: 503 });

    view = await render(h(MentionsRoute));
    await flush();
    await type(getExposed(view.container, language === 'es' ? 'Buscar en tus menciones' : 'Search your mentions'), 'note');
    await flush();

    expect(view.container.textContent).not.toContain(staffMention.body);
    expect(view.container.textContent).toContain(genericError);
    expect(view.container.textContent).not.toContain(refusalCopy);
  });

  it('keeps frozen feature-disabled 403 errors as off and does not clobber an existing numeric status', async () => {
    setPlatform(platform);
    port.useRealSearch = true;
    const frozenDisabled = Object.freeze({ code: '42501', details: 'feature-disabled', message: 'disabled' });
    port.rpc.mockResolvedValueOnce({ data: null, error: frozenDisabled, status: 403 });

    view = await render(h(MentionsRoute));
    await flush();
    expect(view.container.textContent).toContain('Your organization has turned mention search off.');

    const existing = { message: 'Upstream', status: 502 };
    port.rpc.mockResolvedValueOnce({ data: null, error: existing, status: 401 });
    await expect(channelControlsApi.searchMentions('x')).rejects.toMatchObject({ status: 502 });

    const frozen = Object.freeze({ message: 'No access' });
    port.rpc.mockResolvedValueOnce({ data: null, error: frozen, status: 403 });
    await expect(channelControlsApi.searchMentions('y')).rejects.toMatchObject({ status: 403, cause: frozen });
  });
});
