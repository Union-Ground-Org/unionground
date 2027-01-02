// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { noteResumeDraftReadFailure, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import type { MobileChapterMembership, MobileStaffRole } from '../services/supabase';
import type { LiveSearchIndex } from '../services/memberSearch';
import type {
  StewardBroadcastRow,
  StewardCaseloadCase,
  StewardFormReviewRow,
  StewardListPage,
  StewardRequestRow,
} from '../services/stewardDeskSections';
import type { StewardFormReviewDetail } from '../services/stewardFormReview';
import palette from '../theme/palette.json';

type AppMock = {
  mode: 'authenticated' | 'booting' | 'signedOut' | 'mfaRequired';
  memberLanguage: 'en' | 'es';
  session: { user: { id: string }; access_token: string } | null;
  notificationHistoryScope: string;
  organizationID: string | null;
  dashboard: { member: { id: string; chapterID: string | null; language: 'en' | 'es' }; cases: [] } | null;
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
  refresh: ReturnType<typeof vi.fn>;
  refreshing: boolean;
};

type CampaignRow = {
  id: string;
  kind: 'ballot' | 'pulse';
  state: 'draft' | 'open' | 'closed';
  scope: 'chapter' | 'union';
  titleEn: string;
  titleEs: string;
  bodyEn: string;
  closesAt: string | null;
  quorumTarget: number | null;
  options: unknown[];
  active?: boolean;
};

const port = vi.hoisted(() => ({
  app: undefined as AppMock | undefined,
  loadCases: vi.fn<(userID: string, cursor: unknown) => Promise<StewardListPage<StewardCaseloadCase, { id: string }>>>(),
  loadRequests: vi.fn<(cursor: unknown) => Promise<StewardListPage<StewardRequestRow, { id: string }>>>(),
  loadForms: vi.fn<(cursor: unknown) => Promise<StewardListPage<StewardFormReviewRow, { id: string }>>>(),
  loadFormDetail: vi.fn<(item: StewardFormReviewRow) => Promise<StewardFormReviewDetail>>(),
  loadBroadcasts: vi.fn<(cursor: unknown) => Promise<StewardListPage<StewardBroadcastRow, { id: string }>>>(),
  loadAudiences: vi.fn(async () => [{ value: 'unit:unit-a', kind: 'unit' as const, chapterId: 'chapter-a', unitId: 'unit-a', name: 'Unit A' }]),
  loadSearchIndex: vi.fn<() => Promise<LiveSearchIndex>>(),
  campaignRpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown; status?: number }>>(),
  groupRpc: vi.fn(async () => ({ data: null, error: null })),
}));

// #14696: the decision guide parts open the shared sheet; this screen's guide cases live in their own tests.
vi.mock('../components/DecisionGuideView', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideViewStandIn);
vi.mock('./DecisionGuideEditor', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideEditorStandIn);
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-id' }));
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return {
    ...native,
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
  };
});
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('expo-router', () => ({
  useFocusEffect: () => undefined,
  useIsFocused: () => true,
  useNavigation: () => ({ setOptions: () => undefined }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn(async () => undefined) } }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../state/AppProvider', () => ({
  useApp: () => port.app!,
}));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(
    () => ({ rpc: (name: string, args?: Record<string, unknown>) => port.campaignRpc(name, args) }),
    session?.user?.id ?? 'member-a',
  ),
  createCapturedSessionRpcClient: () => ({ rpc: port.groupRpc }),
  getSupabaseClient: () => ({
    rpc: (name: string, args?: Record<string, unknown>) => port.campaignRpc(name, args),
  }),
  loadMobileBallots: vi.fn(async () => []),
  readStepDeadlinePages: vi.fn(async () => []),
}));
vi.mock('../services/stewardDeskSections', () => ({
  loadStewardCaseload: (userID: string, cursor: unknown) => port.loadCases(userID, cursor),
  loadStewardRequests: (cursor: unknown) => port.loadRequests(cursor),
  loadStewardFormsForReview: (cursor: unknown) => port.loadForms(cursor),
  loadStewardBroadcasts: (cursor: unknown) => port.loadBroadcasts(cursor),
  loadStewardNoticeAudiences: () => port.loadAudiences(),
  triageStewardRequest: vi.fn(async () => undefined),
  reviewStewardForm: vi.fn(async () => undefined),
  sendChapterBroadcast: vi.fn(async () => undefined),
  newNoticeOperationKey: vi.fn(async () => 'notice-key'),
  StewardFormChangedError: class extends Error {},
  StewardFormReturnBlockedError: class extends Error {},
}));
vi.mock('../services/stewardFormReview', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('../services/stewardFormReview');
  return {
    ...actual,
    loadStewardFormReviewDetail: (item: StewardFormReviewRow) => port.loadFormDetail(item),
    stewardFormApprovalBlock: () => null,
  };
});
vi.mock('../services/memberSearch', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('../services/memberSearch');
  return {
    ...actual,
    loadLiveSearchIndex: () => port.loadSearchIndex(),
  };
});
vi.mock('../services/attachments', () => ({ pickAuthorizedDocument: vi.fn() }));
vi.mock('../services/privateFileAccess', () => ({
  PrivateFileError: class extends Error {},
  requestPrivateFileInspection: vi.fn(),
  downloadPrivateObjectToFile: vi.fn(),
  privateFileApiOrigin: () => 'https://sample.unionground.example',
}));
vi.mock('../components/SignaturePad', () => ({ SignaturePad: () => null }));
vi.mock('../services/unitSettings', () => ({
  loadNativeUnitSettings: vi.fn(),
  loadNativeUnitEditor: vi.fn(),
  saveNativeUnitWorkload: vi.fn(),
  saveNativeUnitOverrides: vi.fn(),
  saveNativeChapterUnitSettings: vi.fn(),
}));
vi.mock('./StewardGroupDirectory', () => ({ StewardGroupDirectory: () => null }));

import { StewardDeskSectionsScreen } from './StewardDeskSectionsScreen';
import { LiveCampaignsScreen, LiveSearchScreen } from './LiveFeatureScreens';
import { chapterMembershipRoleGrants } from '../lib/hatFunctions';

const h = React.createElement;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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
  dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [] },
  chapterMemberships: [
    makeMembership({ chapterID: 'chapter-a', name: 'North Campaign', selected: true, roles: ['steward'], chapterRoles: ['steward'], organizationRoles: [] }),
    makeMembership({ chapterID: 'chapter-b', name: 'Harbor Campaign', selected: false, roles: ['steward'], chapterRoles: ['steward'], organizationRoles: [] }),
  ],
  organizationRoles: [],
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
  refresh: vi.fn(async () => undefined),
  refreshing: false,
  ...overrides,
});

async function flush() {
  for (let round = 0; round < 6; round += 1) {
    await React.act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}

const textOf = (view: Rendered) => view.container.textContent ?? '';

let view: Rendered | null = null;

function setApp(next: AppMock) {
  port.app = next;
  syncResumeDraftContext({ ...next, sessionID: 'sid-1' });
}

beforeEach(() => {
  setPlatform('ios');
  vi.clearAllMocks();
  port.loadCases.mockReset();
  port.loadRequests.mockReset();
  port.loadForms.mockReset();
  port.loadFormDetail.mockReset();
  port.loadBroadcasts.mockReset();
  port.loadSearchIndex.mockReset();
  port.campaignRpc.mockReset();
  setApp(makeApp());
});

afterEach(async () => {
  if (view) {
    await view.unmount();
    view = null;
  }
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null, dashboard: null });
});

describe('StewardDeskSectionsScreen role revocation and refusal clearing', () => {
  it('clears revoked non-selected campaign caseload rows immediately, fences stale replies, and reloads', async () => {
    const first = deferred<StewardListPage<StewardCaseloadCase, { id: string }>>();
    const second = deferred<StewardListPage<StewardCaseloadCase, { id: string }>>();
    port.loadCases
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-caseload' }));
    first.resolve({
      rows: [
        { id: 'case-a', reference: 'CASE-A1', title: 'North Shift Schedule', status: 'active', neutralTitle: false },
        { id: 'case-b', reference: 'CASE-B2', title: 'Harbor Clinic Overtime Dispute', status: 'active', neutralTitle: false },
      ],
      total: 2,
      nextCursor: null,
    });
    await flush();
    expect(textOf(view)).toContain('Harbor Clinic Overtime Dispute');

    // In-session refresh revokes chapter-b steward grant while chapter-a remains selected.
    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-b', selected: false, roles: [], chapterRoles: [] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-caseload' }));

    // Revoked chapter-b case is gone immediately while the fresh read is in flight.
    expect(textOf(view)).not.toContain('Harbor Clinic Overtime Dispute');
    expect(port.loadCases).toHaveBeenCalledTimes(2);

    second.resolve({
      rows: [{ id: 'case-a', reference: 'CASE-A1', title: 'North Shift Schedule', status: 'active', neutralTitle: false }],
      total: 1,
      nextCursor: null,
    });
    await flush();
    expect(textOf(view)).toContain('North Shift Schedule');
    expect(textOf(view)).not.toContain('Harbor Clinic Overtime Dispute');
  });

  it('ignores a late in-flight caseload reply from a revoked scope', async () => {
    const stale = deferred<StewardListPage<StewardCaseloadCase, { id: string }>>();
    const fresh = deferred<StewardListPage<StewardCaseloadCase, { id: string }>>();
    port.loadCases
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(fresh.promise);

    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-caseload' }));
    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-b', selected: false, roles: [], chapterRoles: [] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-caseload' }));

    stale.resolve({
      rows: [{ id: 'case-b', reference: 'CASE-B2', title: 'Late Harbor Dispute', status: 'active', neutralTitle: false }],
      total: 1,
      nextCursor: null,
    });
    await flush();
    expect(textOf(view)).not.toContain('Late Harbor Dispute');

    fresh.resolve({
      rows: [{ id: 'case-a', reference: 'CASE-A1', title: 'North Shift Schedule', status: 'active', neutralTitle: false }],
      total: 1,
      nextCursor: null,
    });
    await flush();
    expect(textOf(view)).toContain('North Shift Schedule');
    expect(textOf(view)).not.toContain('Late Harbor Dispute');
  });

  it('clears revoked non-selected campaign worker requests immediately and reloads', async () => {
    const second = deferred<StewardListPage<StewardRequestRow, { id: string }>>();
    port.loadRequests
      .mockResolvedValueOnce({
        rows: [
          { id: 'req-a', memberName: 'Sam Rivera', topic: 'pay', status: 'requested', createdAt: '2026-12-16T12:00:00Z' },
          { id: 'req-b', memberName: 'Elena Vance', topic: 'leave', status: 'requested', createdAt: '2026-12-16T12:05:00Z' },
        ],
        total: 2,
        nextCursor: null,
      })
      .mockReturnValueOnce(second.promise);

    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-requests' }));
    await flush();
    expect(textOf(view)).toContain('Elena Vance');

    port.app = makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-b', selected: false, roles: [], chapterRoles: [] }),
      ],
    });
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-requests' }));
    expect(textOf(view)).not.toContain('Elena Vance');
    expect(port.loadRequests).toHaveBeenCalledTimes(2);

    second.resolve({
      rows: [{ id: 'req-a', memberName: 'Sam Rivera', topic: 'pay', status: 'requested', createdAt: '2026-12-16T12:00:00Z' }],
      total: 1,
      nextCursor: null,
    });
    await flush();
    expect(textOf(view)).toContain('Sam Rivera');
    expect(textOf(view)).not.toContain('Elena Vance');
  });

  it('clears revoked non-selected campaign submitted forms and closes open form review answers', async () => {
    const formB: StewardFormReviewRow = {
      id: 'form-b',
      memberName: 'Jordan Park',
      userID: 'member-b',
      templateKey: 'fmla',
      templateLabel: 'FMLA Request',
      templateBuiltIn: true,
      templateVersion: 1,
      submittedAt: '2026-12-16T12:00:00Z',
      status: 'submitted',
      answers: { details: 'Confidential Harbor leave schedule' },
      protectedAnswers: false,
      answersHidden: false,
    };
    const second = deferred<StewardListPage<StewardFormReviewRow, { id: string }>>();
    port.loadForms
      .mockResolvedValueOnce({ rows: [formB], total: 1, nextCursor: null })
      .mockReturnValueOnce(second.promise);
    port.loadFormDetail.mockResolvedValueOnce({
      templateLabel: 'FMLA Request',
      templateBuiltIn: true,
      templateVersion: 1,
      submittedAt: '2026-12-16T12:00:00Z',
      lines: [{ key: 'details', label: 'Details', type: 'text', value: 'Confidential Harbor leave schedule' }],
      attachments: [],
      cosigners: [],
      answersUnavailable: false,
      templateUnavailable: false,
      filingUnavailable: false,
      filerSigned: true,
      signatureRequired: false,
      cosignersUnavailable: false,
      expectation: null,
    });

    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    expect(textOf(view)).toContain('Jordan Park');

    const reviewButton = view.container.querySelector<HTMLElement>('[role="button"]');
    expect(reviewButton).toBeTruthy();
    await press(reviewButton!);
    await flush();
    expect(textOf(view)).toContain('Confidential Harbor leave schedule');

    // Revoke chapter-b steward role in-session.
    port.app = makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-b', selected: false, roles: [], chapterRoles: [] }),
      ],
    });
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));

    expect(textOf(view)).not.toContain('Jordan Park');
    expect(textOf(view)).not.toContain('Confidential Harbor leave schedule');
    expect(port.loadForms).toHaveBeenCalledTimes(2);

    second.resolve({ rows: [], total: 0, nextCursor: null });
    await flush();
    expect(textOf(view)).not.toContain('Jordan Park');
  });

  it('hides an open form review while reloading after an unrelated campaign grant change, preserves its note when still authorized, and clears on confirmed loss', async () => {
    const formA: StewardFormReviewRow = {
      id: 'form-a',
      memberName: 'Sam North',
      userID: 'member-a-2',
      templateKey: 'grievance',
      templateLabel: 'Issue Report',
      templateBuiltIn: true,
      templateVersion: 1,
      submittedAt: '2026-12-16T12:00:00Z',
      status: 'submitted',
      answers: { details: 'North overtime' },
      protectedAnswers: false,
      answersHidden: false,
    };
    const detailA: StewardFormReviewDetail = {
      templateLabel: 'Issue Report',
      templateBuiltIn: true,
      templateVersion: 1,
      submittedAt: '2026-12-16T12:00:00Z',
      lines: [{ key: 'details', label: 'Details', type: 'text', value: 'North overtime' }],
      attachments: [],
      cosigners: [],
      answersUnavailable: false,
      templateUnavailable: false,
      filingUnavailable: false,
      filerSigned: true,
      signatureRequired: false,
      cosignersUnavailable: false,
      expectation: null,
    };
    const reloadPending = deferred<StewardListPage<StewardFormReviewRow, { id: string }>>();
    const removalPending = deferred<StewardListPage<StewardFormReviewRow, { id: string }>>();
    port.loadForms
      .mockResolvedValueOnce({ rows: [formA], total: 1, nextCursor: null })
      .mockReturnValueOnce(reloadPending.promise)
      .mockReturnValueOnce(removalPending.promise);
    port.loadFormDetail.mockResolvedValue(detailA);

    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    await press(view.container.querySelector<HTMLElement>('[role="button"]')!);
    await flush();
    const noteInput = view.container.querySelector<HTMLInputElement | HTMLTextAreaElement>('[aria-label="Note for the worker"]');
    expect(noteInput).toBeTruthy();
    await type(noteInput!, 'Checked overtime logs');

    // Unrelated non-selected chapter-b steward grant is revoked while form-a remains authorized.
    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-b', selected: false, roles: [], chapterRoles: [] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    // Hidden while checking.
    expect(textOf(view)).not.toContain('North overtime');

    // Fresh reload confirms form-a is still authorized: review reopens with unsent note intact.
    reloadPending.resolve({ rows: [formA], total: 1, nextCursor: null });
    await flush();
    const restoredNote = view.container.querySelector<HTMLInputElement | HTMLTextAreaElement>('[aria-label="Note for the worker"]');
    expect(restoredNote?.value).toBe('Checked overtime logs');

    // Now another grant change reloads and omits form-a -> confirmed loss clears open review and note.
    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-c', selected: false, roles: ['steward'], chapterRoles: ['steward'] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    removalPending.resolve({ rows: [], total: 0, nextCursor: null });
    await flush();
    expect(view.container.querySelector('[aria-label="Note for the worker"]')).toBeNull();
  });

  it('conceals while checking, walks to a still-authorized second-page form without fetching past it, and preserves its note', async () => {
    const makeForm = (id: string, memberName: string, details: string): StewardFormReviewRow => ({
      id,
      memberName,
      userID: `user-${id}`,
      templateKey: 'grievance',
      templateLabel: 'Issue Report',
      templateBuiltIn: true,
      templateVersion: 1,
      submittedAt: '2026-12-16T12:00:00Z',
      status: 'submitted',
      answers: { details },
      protectedAnswers: false,
      answersHidden: false,
    });
    const makeDetail = (details: string): StewardFormReviewDetail => ({
      templateLabel: 'Issue Report',
      templateBuiltIn: true,
      templateVersion: 1,
      submittedAt: '2026-12-16T12:00:00Z',
      lines: [{ key: 'details', label: 'Details', type: 'text', value: details }],
      attachments: [],
      cosigners: [],
      answersUnavailable: false,
      templateUnavailable: false,
      filingUnavailable: false,
      filerSigned: true,
      signatureRequired: false,
      cosignersUnavailable: false,
      expectation: null,
    });

    const form1 = makeForm('form-1', 'Ada PageOne', 'Page one details');
    const form51 = makeForm('form-51', 'Sam PageTwo', 'Old page two details');
    const form51Fresh = makeForm('form-51', 'Sam PageTwo', 'Fresh page two details');
    const c1 = { id: 'form-1' };
    const c2 = { id: 'form-51' };
    const reloadP1 = deferred<StewardListPage<StewardFormReviewRow, { id: string }>>();
    const reloadP2 = deferred<StewardListPage<StewardFormReviewRow, { id: string }>>();

    port.loadForms
      .mockResolvedValueOnce({ rows: [form1], total: 100, nextCursor: c1 })
      .mockResolvedValueOnce({ rows: [form51], total: 100, nextCursor: c2 })
      .mockReturnValueOnce(reloadP1.promise)
      .mockReturnValueOnce(reloadP2.promise);
    port.loadFormDetail.mockImplementation(async (item) => makeDetail(String(item.answers.details)));

    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    await press(getExposed(view.container, 'Load more'));
    await flush();

    const reviewButtons = Array.from(view.container.querySelectorAll<HTMLElement>('[role="button"]'))
      .filter((el) => (el.getAttribute('aria-label') ?? '').includes('Sam PageTwo'));
    expect(reviewButtons).toHaveLength(1);
    await press(reviewButtons[0]!);
    await flush();
    expect(textOf(view)).toContain('Old page two details');

    const noteInput = view.container.querySelector<HTMLInputElement | HTMLTextAreaElement>('[aria-label="Note for the worker"]');
    expect(noteInput).toBeTruthy();
    await type(noteInput!, 'Checked second-page overtime logs');

    // Unrelated non-selected chapter-b grant revoked while chapter-a stays selected.
    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-b', selected: false, roles: [], chapterRoles: [] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));

    // Concealed while page 1 is in flight.
    expect(textOf(view)).not.toContain('Ada PageOne');
    expect(textOf(view)).not.toContain('Old page two details');
    expect(view.container.querySelector('[aria-label="Note for the worker"]')).toBeNull();
    expect(port.loadForms).toHaveBeenCalledTimes(3);
    expect(port.loadForms).toHaveBeenLastCalledWith(null);

    // Page 1 omits form-51 but has nextCursor: stays concealed and fetches page 2.
    reloadP1.resolve({ rows: [form1], total: 100, nextCursor: c1 });
    await flush();
    expect(textOf(view)).not.toContain('Ada PageOne');
    expect(textOf(view)).not.toContain('Old page two details');
    expect(view.container.querySelector('[aria-label="Note for the worker"]')).toBeNull();
    expect(port.loadForms).toHaveBeenCalledTimes(4);
    expect(port.loadForms).toHaveBeenLastCalledWith(c1);

    // Page 2 confirms form-51: stops before c2, mounts fresh detail, preserves note.
    reloadP2.resolve({ rows: [form51Fresh], total: 100, nextCursor: c2 });
    await flush();
    expect(port.loadForms).toHaveBeenCalledTimes(4);
    expect(port.loadFormDetail).toHaveBeenLastCalledWith(form51Fresh);
    expect(textOf(view)).toContain('Fresh page two details');
    expect(textOf(view)).not.toContain('Old page two details');
    const restored = view.container.querySelector<HTMLInputElement | HTMLTextAreaElement>('[aria-label="Note for the worker"]');
    expect(restored?.value).toBe('Checked second-page overtime logs');
    expect(getExposed(view.container, 'Load more')).toBeTruthy();
  });

  it('clears a second-page form note on confirmed end-of-queue loss, refusal, and owner change without replaying', async () => {
    const makeForm = (id: string, memberName: string): StewardFormReviewRow => ({
      id,
      memberName,
      userID: `user-${id}`,
      templateKey: 'grievance',
      templateLabel: 'Issue Report',
      templateBuiltIn: true,
      templateVersion: 1,
      submittedAt: '2026-12-16T12:00:00Z',
      status: 'submitted',
      answers: { details: `${memberName} details` },
      protectedAnswers: false,
      answersHidden: false,
    });
    const detail: StewardFormReviewDetail = {
      templateLabel: 'Issue Report',
      templateBuiltIn: true,
      templateVersion: 1,
      submittedAt: '2026-12-16T12:00:00Z',
      lines: [{ key: 'details', label: 'Details', type: 'text', value: 'details' }],
      attachments: [],
      cosigners: [],
      answersUnavailable: false,
      templateUnavailable: false,
      filingUnavailable: false,
      filerSigned: true,
      signatureRequired: false,
      cosignersUnavailable: false,
      expectation: null,
    };
    const form1 = makeForm('form-1', 'Ada PageOne');
    const form51 = makeForm('form-51', 'Sam PageTwo');
    const form52 = makeForm('form-52', 'Mia OtherTwo');
    const c1 = { id: 'form-1' };

    const openPageTwoAndType = async (noteText: string) => {
      const reviewBtn = Array.from(view!.container.querySelectorAll<HTMLElement>('[role="button"]'))
        .find((el) => (el.getAttribute('aria-label') ?? '').includes('Sam PageTwo'));
      expect(reviewBtn).toBeTruthy();
      await press(reviewBtn!);
      await flush();
      const input = view!.container.querySelector<HTMLInputElement | HTMLTextAreaElement>('[aria-label="Note for the worker"]');
      expect(input?.value).toBe('');
      await type(input!, noteText);
    };

    port.loadFormDetail.mockResolvedValue(detail);

    // 1. Confirmed loss at end of queue.
    const lossP2 = deferred<StewardListPage<StewardFormReviewRow, { id: string }>>();
    port.loadForms
      .mockResolvedValueOnce({ rows: [form1], total: 51, nextCursor: c1 })
      .mockResolvedValueOnce({ rows: [form51], total: 51, nextCursor: null })
      .mockResolvedValueOnce({ rows: [form1], total: 51, nextCursor: c1 })
      .mockReturnValueOnce(lossP2.promise)
      .mockResolvedValueOnce({ rows: [form51], total: 1, nextCursor: null });

    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    await press(getExposed(view.container, 'Load more'));
    await flush();
    await openPageTwoAndType('Lost form note');

    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-b', selected: false, roles: [], chapterRoles: [] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    expect(textOf(view)).not.toContain('Ada PageOne');

    lossP2.resolve({ rows: [form52], total: 51, nextCursor: null });
    await flush();
    expect(view.container.querySelector('[aria-label="Note for the worker"]')).toBeNull();

    // If form-51 later returns, it stays closed and starts blank.
    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-c', selected: false, roles: ['steward'], chapterRoles: ['steward'] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    expect(view.container.querySelector('[aria-label="Note for the worker"]')).toBeNull();
    await openPageTwoAndType('Refused form note');

    // 2. Refusal on page 2 clears note and Try again does not walk past page 1.
    port.loadForms
      .mockResolvedValueOnce({ rows: [form1], total: 51, nextCursor: c1 })
      .mockRejectedValueOnce(Object.assign(new Error('permission denied'), { code: '42501', status: 403 }))
      .mockResolvedValueOnce({ rows: [form1], total: 51, nextCursor: c1 })
      .mockResolvedValueOnce({ rows: [form51], total: 51, nextCursor: null });

    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-c', selected: false, roles: [], chapterRoles: [] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    expect(textOf(view)).not.toContain('Ada PageOne');
    expect(view.container.querySelector('[aria-label="Note for the worker"]')).toBeNull();

    const callsBeforeRetry = port.loadForms.mock.calls.length;
    await press(getExposed(view.container, 'Try again'));
    await flush();
    expect(port.loadForms).toHaveBeenCalledTimes(callsBeforeRetry + 1);
    expect(port.loadForms).toHaveBeenLastCalledWith(null);

    await press(getExposed(view.container, 'Load more'));
    await flush();
    await openPageTwoAndType('Owner change note');

    // 3. Owner change (selected chapter switch) clears note and does not walk past page 1.
    port.loadForms
      .mockResolvedValueOnce({ rows: [form1], total: 51, nextCursor: c1 })
      .mockResolvedValueOnce({ rows: [form51], total: 1, nextCursor: null });

    const callsBeforeOwner = port.loadForms.mock.calls.length;
    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: false, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-b', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    expect(port.loadForms).toHaveBeenCalledTimes(callsBeforeOwner + 1);
    expect(port.loadForms).toHaveBeenLastCalledWith(null);
    expect(view.container.querySelector('[aria-label="Note for the worker"]')).toBeNull();

    // Returning to chapter-a does not revive the departing bucket's open form or note.
    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-b', selected: false, roles: ['steward'], chapterRoles: ['steward'] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    expect(view.container.querySelector('[aria-label="Note for the worker"]')).toBeNull();
    await openPageTwoAndType('Fresh after return');
  });

  it('bounds second-page revalidation on repeated cursors, page cap, and superseding scope changes', async () => {
    const makeForm = (id: string, memberName: string): StewardFormReviewRow => ({
      id,
      memberName,
      userID: `user-${id}`,
      templateKey: 'grievance',
      templateLabel: 'Issue Report',
      templateBuiltIn: true,
      templateVersion: 1,
      submittedAt: '2026-12-16T12:00:00Z',
      status: 'submitted',
      answers: { details: `${memberName} details` },
      protectedAnswers: false,
      answersHidden: false,
    });
    const detail: StewardFormReviewDetail = {
      templateLabel: 'Issue Report',
      templateBuiltIn: true,
      templateVersion: 1,
      submittedAt: '2026-12-16T12:00:00Z',
      lines: [{ key: 'details', label: 'Details', type: 'text', value: 'details' }],
      attachments: [],
      cosigners: [],
      answersUnavailable: false,
      templateUnavailable: false,
      filingUnavailable: false,
      filerSigned: true,
      signatureRequired: false,
      cosignersUnavailable: false,
      expectation: null,
    };
    const form51 = makeForm('form-51', 'Sam PageTwo');
    port.loadFormDetail.mockResolvedValue(detail);

    // 1. Repeated cursor stops without replaying c1.
    const c1 = { id: 'c1' };
    port.loadForms
      .mockResolvedValueOnce({ rows: [makeForm('form-1', 'Ada')], total: 51, nextCursor: c1 })
      .mockResolvedValueOnce({ rows: [form51], total: 51, nextCursor: null })
      .mockResolvedValueOnce({ rows: [makeForm('form-1', 'Ada')], total: 51, nextCursor: c1 })
      .mockResolvedValueOnce({ rows: [makeForm('form-2', 'Bea')], total: 51, nextCursor: c1 });

    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    await press(getExposed(view.container, 'Load more'));
    await flush();
    const reviewBtn = Array.from(view.container.querySelectorAll<HTMLElement>('[role="button"]'))
      .find((el) => (el.getAttribute('aria-label') ?? '').includes('Sam PageTwo'));
    await press(reviewBtn!);
    await flush();
    await type(view.container.querySelector<HTMLInputElement | HTMLTextAreaElement>('[aria-label="Note for the worker"]')!, 'Cycle note');

    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-b', selected: false, roles: [], chapterRoles: [] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    expect(port.loadForms).toHaveBeenCalledTimes(4);
    expect(view.container.querySelector('[aria-label="Note for the worker"]')).toBeNull();
    expect(Array.from(view.container.querySelectorAll('[role="button"]')).some((el) => el.textContent === 'Load more')).toBe(false);

    // 2. Page cap stops at 20 pages and clears unconfirmed open form.
    port.loadForms.mockReset();
    let capPage = 0;
    port.loadForms.mockImplementation(async (cursor) => {
      if (cursor === null && capPage === 0) {
        capPage += 1;
        return { rows: [form51], total: 2000, nextCursor: null };
      }
      capPage += 1;
      const idx = capPage - 1;
      return { rows: [makeForm(`cap-${idx}`, `Member ${idx}`)], total: 2000, nextCursor: { id: `cap-${idx}` } };
    });
    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-c', selected: false, roles: ['steward'], chapterRoles: ['steward'] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    const reviewCap = Array.from(view.container.querySelectorAll<HTMLElement>('[role="button"]'))
      .find((el) => (el.getAttribute('aria-label') ?? '').includes('Sam PageTwo'));
    await press(reviewCap!);
    await flush();
    await type(view.container.querySelector<HTMLInputElement | HTMLTextAreaElement>('[aria-label="Note for the worker"]')!, 'Capped note');

    port.loadForms.mockClear();
    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-d', selected: false, roles: ['steward'], chapterRoles: ['steward'] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    for (let i = 0; i < 6; i += 1) await flush();
    expect(port.loadForms).toHaveBeenCalledTimes(20);
    expect(view.container.querySelector('[aria-label="Note for the worker"]')).toBeNull();
    expect(getExposed(view.container, 'Load more')).toBeTruthy();

    // 3. Superseding grant change cancels an in-flight revalidation without exposing stale rows.
    const staleP2 = deferred<StewardListPage<StewardFormReviewRow, { id: string }>>();
    const freshP2 = deferred<StewardListPage<StewardFormReviewRow, { id: string }>>();
    const form51Stale = makeForm('form-51', 'Sam Stale');
    const form51Fresh = makeForm('form-51', 'Sam Fresh');
    port.loadForms.mockReset()
      .mockResolvedValueOnce({ rows: [form51], total: 1, nextCursor: null })
      .mockResolvedValueOnce({ rows: [makeForm('s2-1', 'S2 First')], total: 51, nextCursor: { id: 's2-1' } })
      .mockReturnValueOnce(staleP2.promise)
      .mockResolvedValueOnce({ rows: [makeForm('s3-1', 'S3 First')], total: 51, nextCursor: { id: 's3-1' } })
      .mockReturnValueOnce(freshP2.promise);

    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-e', selected: false, roles: ['steward'], chapterRoles: ['steward'] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    const reviewSup = Array.from(view.container.querySelectorAll<HTMLElement>('[role="button"]'))
      .find((el) => (el.getAttribute('aria-label') ?? '').includes('Sam PageTwo'));
    await press(reviewSup!);
    await flush();
    await type(view.container.querySelector<HTMLInputElement | HTMLTextAreaElement>('[aria-label="Note for the worker"]')!, 'Keep across supersede');

    // Start S2.
    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-f', selected: false, roles: ['steward'], chapterRoles: ['steward'] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();

    // Supersede with S3 while S2 page 2 is still pending.
    setApp(makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-g', selected: false, roles: ['steward'], chapterRoles: ['steward'] }),
      ],
    }));
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();

    staleP2.resolve({ rows: [form51Stale], total: 51, nextCursor: null });
    await flush();
    expect(textOf(view)).not.toContain('Sam Stale');
    expect(textOf(view)).not.toContain('S2 First');

    freshP2.resolve({ rows: [form51Fresh], total: 51, nextCursor: null });
    await flush();
    expect(textOf(view)).toContain('Sam Fresh');
    expect(view.container.querySelector<HTMLInputElement | HTMLTextAreaElement>('[aria-label="Note for the worker"]')?.value).toBe('Keep across supersede');
  });

  it('clears revoked non-selected campaign broadcasts immediately and preserves state on reorder or label edits', async () => {
    port.loadBroadcasts
      .mockResolvedValueOnce({
        rows: [{ id: 'bc-b', title: 'Harbor Shift Notice', publishedAt: '2026-12-16T12:00:00Z', retracted: false }],
        total: 1,
        nextCursor: null,
      })
      .mockResolvedValueOnce({ rows: [], total: 0, nextCursor: null });

    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-broadcasts' }));
    await flush();
    expect(textOf(view)).toContain('Harbor Shift Notice');

    // Reordering memberships and renaming label/region/pinned must NOT reload.
    port.app = makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-b', name: 'Harbor Renamed', region: 'Coast', pinned: true, selected: false, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-a', name: 'North Renamed', region: 'Upland', pinned: true, selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
      ],
    });
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-broadcasts' }));
    await flush();
    expect(port.loadBroadcasts).toHaveBeenCalledTimes(1);
    expect(textOf(view)).toContain('Harbor Shift Notice');

    // Revoking chapter-b steward grant clears rows and reloads.
    port.app = makeApp({
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-b', selected: false, roles: [], chapterRoles: [] }),
      ],
    });
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-broadcasts' }));
    await flush();
    expect(port.loadBroadcasts).toHaveBeenCalledTimes(2);
    expect(textOf(view)).not.toContain('Harbor Shift Notice');
  });

  it('clears mounted queue rows on 403/42501 loadMore refusal and on refused provider reads with Try again', async () => {
    port.loadRequests
      .mockResolvedValueOnce({
        rows: [{ id: 'req-b', memberName: 'Elena Vance', topic: 'leave', status: 'requested', createdAt: '2026-12-16T12:05:00Z' }],
        total: 2,
        nextCursor: { id: 'cursor-1' },
      })
      .mockRejectedValueOnce(Object.assign(new Error('permission denied'), { code: '42501', status: 403 }))
      .mockResolvedValueOnce({ rows: [], total: 0, nextCursor: null });

    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-requests' }));
    await flush();
    expect(textOf(view)).toContain('Elena Vance');

    await press(getExposed(view.container, 'Load more'));
    await flush();
    expect(textOf(view)).not.toContain('Elena Vance');
    expect(getExposed(view.container, 'Try again')).toBeTruthy();

    await press(getExposed(view.container, 'Try again'));
    await flush();
    expect(port.loadRequests).toHaveBeenCalledTimes(3);

    // Refused provider read clears rows immediately and Try again calls app.refresh.
    port.loadRequests.mockResolvedValueOnce({
      rows: [{ id: 'req-a', memberName: 'Sam Rivera', topic: 'pay', status: 'requested', createdAt: '2026-12-16T12:00:00Z' }],
      total: 1,
      nextCursor: null,
    });
    port.app = makeApp({
      chapterMemberships: [makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['steward'], chapterRoles: ['steward'] })],
    });
    await view.rerender(h(StewardDeskSectionsScreen, { featureKey: 'steward-requests' }));
    await flush();
    expect(textOf(view)).toContain('Sam Rivera');

    await React.act(async () => { noteResumeDraftReadFailure({ code: '42501', status: 403, message: 'member session required' }); });
    await flush();
    expect(textOf(view)).not.toContain('Sam Rivera');
    await press(getExposed(view.container, 'Try again'));
    expect(port.app.refresh).toHaveBeenCalledWith('user-refresh');
  });
});

describe('LiveSearchScreen role revocation and refusal clearing', () => {
  it('clears other workers forms on non-chosen committee member loss and non-selected campaign committee member loss, fences stale replies, and keeps state on reorder', async () => {
    const first = deferred<LiveSearchIndex>();
    const second = deferred<LiveSearchIndex>();
    const third = deferred<LiveSearchIndex>();
    port.loadSearchIndex
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);

    // Multi-hat user: chapter advisor + chapter steward, chosen advisor -> narrowed authorizedRoles is ['advisor'].
    port.app = makeApp({
      chapterRoles: ['advisor'],
      authorizedRoles: ['advisor'],
      staffRoleChoices: ['advisor', 'steward'],
      chosenStaffRole: 'advisor',
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['advisor', 'steward'], chapterRoles: ['advisor', 'steward'] }),
        makeMembership({ chapterID: 'chapter-b', selected: false, roles: ['steward'], chapterRoles: ['steward'] }),
      ],
    });

    view = await render(h(LiveSearchScreen));
    first.resolve({
      rows: [
        {
          id: 'forms:member-b-fmla',
          scope: 'forms',
          title: 'Harbor Issue Filing',
          body: 'Submitted',
          href: '/feature/forms',
          formStatusKey: 'Submitted',
          form: { name: 'Harbor Issue Filing', nameEs: null, status: 'Submitted' },
        },
        { id: 'events:e1', scope: 'events', title: 'General Assembly', body: 'Hall A', href: '/feature/events' },
      ],
      unavailable: [],
    });
    await flush();
    await type(view.container.querySelector('input')!, 'Harbor');
    expect(textOf(view)).toContain('Harbor Issue Filing');

    // Reordering memberships or editing chapter labels/pins must NOT reload Search.
    port.app = makeApp({
      chapterRoles: ['advisor'],
      authorizedRoles: ['advisor'],
      staffRoleChoices: ['advisor', 'steward'],
      chosenStaffRole: 'advisor',
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-b', name: 'Harbor Renamed', region: 'South', pinned: true, selected: false, roles: ['steward'], chapterRoles: ['steward'] }),
        makeMembership({ chapterID: 'chapter-a', name: 'North Renamed', region: 'North', pinned: true, selected: true, roles: ['advisor', 'steward'], chapterRoles: ['advisor', 'steward'] }),
      ],
    });
    await view.rerender(h(LiveSearchScreen));
    await flush();
    expect(port.loadSearchIndex).toHaveBeenCalledTimes(1);
    expect(textOf(view)).toContain('Harbor Issue Filing');

    // Revoking non-chosen steward drops chosenStaffRole to null while narrowed authorizedRoles stays ['advisor'].
    port.app = makeApp({
      chapterRoles: ['advisor'],
      authorizedRoles: ['advisor'],
      staffRoleChoices: [],
      chosenStaffRole: null,
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['advisor'], chapterRoles: ['advisor'] }),
        makeMembership({ chapterID: 'chapter-b', selected: false, roles: ['steward'], chapterRoles: ['steward'] }),
      ],
    });
    await view.rerender(h(LiveSearchScreen));
    expect(textOf(view)).not.toContain('Harbor Issue Filing');
    expect(port.loadSearchIndex).toHaveBeenCalledTimes(2);

    // Revoke non-selected chapter-b steward grant while second request is STILL in flight (stale reply fencing).
    port.app = makeApp({
      chapterRoles: ['advisor'],
      authorizedRoles: ['advisor'],
      staffRoleChoices: [],
      chosenStaffRole: null,
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['advisor'], chapterRoles: ['advisor'] }),
        makeMembership({ chapterID: 'chapter-b', selected: false, roles: [], chapterRoles: [] }),
      ],
    });
    await view.rerender(h(LiveSearchScreen));
    expect(port.loadSearchIndex).toHaveBeenCalledTimes(3);

    // Stale second reply arrives AFTER third request started and must be ignored.
    second.resolve({
      rows: [{ id: 'forms:stale-b', scope: 'forms', title: 'Harbor Stale Form', body: 'Submitted', formStatusKey: 'Submitted', form: { name: 'Harbor Stale Form', nameEs: null, status: 'Submitted' } }],
      unavailable: [],
    });
    await flush();
    expect(textOf(view)).not.toContain('Harbor Stale Form');

    third.resolve({
      rows: [{ id: 'events:e1', scope: 'events', title: 'General Assembly', body: 'Hall A', href: '/feature/events' }],
      unavailable: [],
    });
    await flush();
    expect(textOf(view)).not.toContain('Harbor Issue Filing');
    expect(textOf(view)).not.toContain('Harbor Stale Form');
  });

  it('clears search index on refused provider read and retries via app.refresh', async () => {
    port.loadSearchIndex.mockResolvedValueOnce({
      rows: [{ id: 'forms:f1', scope: 'forms', title: 'Submitted Issue', body: 'Submitted', formStatusKey: 'Submitted', form: { name: 'Submitted Issue', nameEs: null, status: 'Submitted' } }],
      unavailable: [],
    });

    view = await render(h(LiveSearchScreen));
    await flush();
    expect(textOf(view)).toContain('Submitted Issue');

    await React.act(async () => { noteResumeDraftReadFailure({ code: '42501', status: 403, message: 'member session required' }); });
    await flush();
    expect(textOf(view)).not.toContain('Submitted Issue');
    expect(textOf(view)).toContain('Search didn’t load. Your issues are still searchable.');

    await press(getExposed(view.container, 'Try again'));
    expect(port.app!.refresh).toHaveBeenCalledWith('user-refresh');
  });
});

describe('LiveCampaignsScreen role revocation and refusal clearing', () => {
  const unionDraft: CampaignRow = {
    id: 'union-draft-1',
    kind: 'ballot',
    state: 'draft',
    scope: 'union',
    titleEn: 'Union-Wide Strike Readiness Draft',
    titleEs: 'Borrador sindical',
    bodyEn: 'Confidential unpublished union-wide vote.',
    closesAt: '2026-12-30T17:00:00Z',
    quorumTarget: 50,
    options: ['Yes', 'No'],
  };
  const chapterDraft: CampaignRow = {
    id: 'chapter-draft-1',
    kind: 'ballot',
    state: 'draft',
    scope: 'chapter',
    titleEn: 'North Campaign committee member Election',
    titleEs: 'Elección de la campaña Norte',
    bodyEn: 'Campaign vote.',
    closesAt: '2026-12-30T17:00:00Z',
    quorumTarget: 10,
    options: ['Alice', 'Bob'],
  };

  it('clears unpublished union-wide drafts and open archived drafts when non-chosen org vp is revoked under 3-hat selection, and keeps state on reorder', async () => {
    let pageCalls = 0;
    const secondPage = deferred<{ data: unknown; error: null }>();
    port.campaignRpc.mockImplementation(async (name) => {
      if (name === 'get_staff_vote_campaigns') {
        pageCalls += 1;
        if (pageCalls === 1) {
          return {
            data: {
              campaigns: [unionDraft, chapterDraft],
              counts: { all: 2, draft: 2, open: 0, closed: 0 },
              nextCursor: null,
              canManageChapter: true,
              canManageUnion: true,
            },
            error: null,
          };
        }
        return secondPage.promise;
      }
      if (name === 'list_archived_vote_campaign_drafts') {
        return {
          data: {
            items: [{
              kind: 'pulse',
              id: 'archived-union-1',
              title: 'Archived Union-Wide Bylaw Pulse',
              titleEs: null,
              archivedAt: '2026-12-15T12:00:00Z',
              optionCount: 2,
            }],
          },
          error: null,
        };
      }
      if (name === 'get_officer_removal_ballot_details') {
        return { data: { enabled: false, items: [] }, error: null };
      }
      return { data: null, error: null };
    });

    // 3-hat user: chapter steward + chapter coordinator + org vp, chosen steward.
    // Narrowed organizationRoles is [], narrowed authorizedRoles/chapterRoles are ['steward'].
    port.app = makeApp({
      organizationRoles: [],
      chapterRoles: ['steward'],
      authorizedRoles: ['steward'],
      staffRoleChoices: ['coordinator', 'steward', 'vp'],
      chosenStaffRole: 'steward',
      chapterMemberships: [
        makeMembership({
          chapterID: 'chapter-a',
          selected: true,
          roles: ['coordinator', 'steward', 'vp'],
          chapterRoles: ['coordinator', 'steward'],
          organizationRoles: ['vp'],
        }),
        makeMembership({
          chapterID: 'chapter-b',
          selected: false,
          roles: ['vp'],
          chapterRoles: [],
          organizationRoles: ['vp'],
        }),
      ],
    });

    view = await render(h(LiveCampaignsScreen));
    await flush();
    expect(textOf(view)).toContain('Union-Wide Strike Readiness Draft');

    await press(getExposed(view.container, 'Show archived drafts'));
    await flush();
    expect(textOf(view)).toContain('Archived Union-Wide Bylaw Pulse');

    // Reordering memberships and renaming chapter labels/pins must NOT reload Campaigns.
    port.app = makeApp({
      organizationRoles: [],
      chapterRoles: ['steward'],
      authorizedRoles: ['steward'],
      staffRoleChoices: ['coordinator', 'steward', 'vp'],
      chosenStaffRole: 'steward',
      chapterMemberships: [
        makeMembership({
          chapterID: 'chapter-b',
          name: 'Harbor Renamed',
          region: 'West',
          pinned: true,
          selected: false,
          roles: ['vp'],
          chapterRoles: [],
          organizationRoles: ['vp'],
        }),
        makeMembership({
          chapterID: 'chapter-a',
          name: 'North Renamed',
          region: 'North',
          pinned: true,
          selected: true,
          roles: ['coordinator', 'steward', 'vp'],
          chapterRoles: ['coordinator', 'steward'],
          organizationRoles: ['vp'],
        }),
      ],
    });
    await view.rerender(h(LiveCampaignsScreen));
    await flush();
    expect(pageCalls).toBe(1);
    expect(textOf(view)).toContain('Union-Wide Strike Readiness Draft');
    expect(textOf(view)).toContain('Archived Union-Wide Bylaw Pulse');

    // Revoke org vp in-session: chosenStaffRole remains 'steward', narrowed authorizedRoles remains ['steward'],
    // narrowed organizationRoles remains [].
    port.app = makeApp({
      organizationRoles: [],
      chapterRoles: ['steward'],
      authorizedRoles: ['steward'],
      staffRoleChoices: ['coordinator', 'steward'],
      chosenStaffRole: 'steward',
      chapterMemberships: [
        makeMembership({
          chapterID: 'chapter-a',
          selected: true,
          roles: ['coordinator', 'steward'],
          chapterRoles: ['coordinator', 'steward'],
          organizationRoles: [],
        }),
        makeMembership({
          chapterID: 'chapter-b',
          selected: false,
          roles: [],
          chapterRoles: [],
          organizationRoles: [],
        }),
      ],
    });
    await view.rerender(h(LiveCampaignsScreen));

    // Unpublished union-wide draft AND open archived union-wide draft disappear immediately.
    expect(textOf(view)).not.toContain('Union-Wide Strike Readiness Draft');
    expect(textOf(view)).not.toContain('Archived Union-Wide Bylaw Pulse');
    expect(pageCalls).toBe(2);

    secondPage.resolve({
      data: {
        campaigns: [chapterDraft],
        counts: { all: 1, draft: 1, open: 0, closed: 0 },
        nextCursor: null,
        canManageChapter: true,
        canManageUnion: false,
      },
      error: null,
    });
    await flush();
    expect(textOf(view)).toContain('North Campaign committee member Election');
    expect(textOf(view)).not.toContain('Union-Wide Strike Readiness Draft');
  });

  it('clears campaigns on 403/42501 loadMore refusal and on refused provider read with Try again', async () => {
    let pageCalls = 0;
    port.campaignRpc.mockImplementation(async (name) => {
      if (name === 'get_staff_vote_campaigns') {
        pageCalls += 1;
        if (pageCalls === 1) {
          return {
            data: {
              campaigns: [unionDraft],
              counts: { all: 2, draft: 2, open: 0, closed: 0 },
              nextCursor: { id: 'page-2' },
              canManageChapter: true,
              canManageUnion: true,
            },
            error: null,
          };
        }
        return { data: null, error: { code: '42501', message: 'permission denied' }, status: 403 };
      }
      if (name === 'get_officer_removal_ballot_details') {
        return { data: { enabled: false, items: [] }, error: null };
      }
      return { data: null, error: null };
    });

    view = await render(h(LiveCampaignsScreen));
    await flush();
    expect(textOf(view)).toContain('Union-Wide Strike Readiness Draft');

    await press(getExposed(view.container, 'Show more campaigns'));
    await flush();
    expect(textOf(view)).not.toContain('Union-Wide Strike Readiness Draft');
    expect(textOf(view)).toContain('Campaigns unavailable');
    expect(getExposed(view.container, 'Try again')).toBeTruthy();

    // Also test refused provider read clearing.
    pageCalls = 0;
    setApp(makeApp({
      chapterMemberships: [makeMembership({ chapterID: 'chapter-a', selected: true, roles: ['vp'], chapterRoles: ['vp'], organizationRoles: ['vp'] })],
      authorizedRoles: ['vp'],
      chapterRoles: ['vp'],
      organizationRoles: ['vp'],
    }));
    await view.rerender(h(LiveCampaignsScreen));
    await flush();
    expect(textOf(view)).toContain('Union-Wide Strike Readiness Draft');

    await React.act(async () => { noteResumeDraftReadFailure({ code: '42501', status: 403, message: 'member session required' }); });
    await flush();
    expect(textOf(view)).not.toContain('Union-Wide Strike Readiness Draft');
    expect(textOf(view)).toContain('Campaigns unavailable');

    await press(getExposed(view.container, 'Try again'));
    expect(port.app!.refresh).toHaveBeenCalledWith('user-refresh');
  });

  it('unmounts open Archived drafts (including a pending archive read) and invalidates prior filter pages on registry refusal through retry until fresh success', async () => {
    const pendingArchive = deferred<{ data: unknown; error: null }>();
    const pendingAllAfterRefusal = deferred<{ data: unknown; error: null }>();
    let pageCalls = 0;
    port.campaignRpc.mockImplementation(async (name, args) => {
      if (name === 'get_staff_vote_campaigns') {
        pageCalls += 1;
        if (pageCalls === 1 && !args?.p_state) {
          return {
            data: {
              campaigns: [unionDraft],
              counts: { all: 1, draft: 1, open: 0, closed: 0 },
              nextCursor: null,
              canManageChapter: true,
              canManageUnion: true,
            },
            error: null,
          };
        }
        if (pageCalls === 2 && args?.p_state === 'draft') {
          return {
            data: {
              campaigns: [unionDraft],
              counts: { all: 1, draft: 1, open: 0, closed: 0 },
              nextCursor: { id: 'page-2' },
              canManageChapter: true,
              canManageUnion: true,
            },
            error: null,
          };
        }
        if (pageCalls === 3) {
          return { data: null, error: { message: 'forbidden' }, status: 403 };
        }
        if (pageCalls === 4 && !args?.p_state) {
          return pendingAllAfterRefusal.promise;
        }
        return { data: null, error: { message: 'unexpected' } };
      }
      if (name === 'list_archived_vote_campaign_drafts') {
        return pendingArchive.promise;
      }
      if (name === 'get_officer_removal_ballot_details') {
        return { data: { enabled: false, items: [] }, error: null };
      }
      return { data: null, error: null };
    });

    view = await render(h(LiveCampaignsScreen));
    await flush();
    expect(textOf(view)).toContain('Union-Wide Strike Readiness Draft');

    // Switch to Drafts so 'all' stays cached in useBusinessSubjectState under the old epoch.
    await press(getExposed(view.container, /Drafts/));
    await flush();
    expect(textOf(view)).toContain('Union-Wide Strike Readiness Draft');

    // Open Archived drafts while its read is still pending.
    await press(getExposed(view.container, 'Show archived drafts'));
    await flush();
    expect(textOf(view)).toContain('Archived drafts');

    // Show more campaigns returns 403/42501 with unchanged provider facts.
    await press(getExposed(view.container, 'Show more campaigns'));
    await flush();
    expect(textOf(view)).toContain('Campaigns unavailable');
    expect(textOf(view)).not.toContain('Archived drafts');
    expect(textOf(view)).not.toContain('Union-Wide Strike Readiness Draft');

    // Pending archive read resolves AFTER refusal and must NOT repopulate the card.
    pendingArchive.resolve({
      data: {
        items: [{
          kind: 'pulse',
          id: 'archived-late-1',
          title: 'Late Archived Union Draft',
          titleEs: null,
          archivedAt: '2026-12-15T12:00:00Z',
          optionCount: 2,
        }],
      },
      error: null,
    });
    await flush();
    expect(textOf(view)).not.toContain('Late Archived Union Draft');
    expect(textOf(view)).not.toContain('Restore as draft');

    // Switch back to 'All' while its fresh registry read is still pending:
    // neither old cached 'All' rows nor Archived drafts may render while pending.
    await press(getExposed(view.container, /All/));
    await flush();
    expect(textOf(view)).not.toContain('Union-Wide Strike Readiness Draft');
    expect(textOf(view)).not.toContain('Archived drafts');

    // Fresh current registry read succeeds: new rows and a fresh closed Archived drafts card return.
    pendingAllAfterRefusal.resolve({
      data: {
        campaigns: [chapterDraft],
        counts: { all: 1, draft: 1, open: 0, closed: 0 },
        nextCursor: null,
        canManageChapter: true,
        canManageUnion: false,
      },
      error: null,
    });
    await flush();
    expect(textOf(view)).toContain('North Campaign committee member Election');
    expect(textOf(view)).not.toContain('Union-Wide Strike Readiness Draft');
    expect(getExposed(view.container, 'Show archived drafts')).toBeTruthy();
    expect(textOf(view)).not.toContain('Late Archived Union Draft');
  });

  it('keeps Archived drafts concealed across a failed and pending Refresh/Try again retry until a fresh read succeeds', async () => {
    const pendingRetry = deferred<{ data: unknown; error: null }>();
    let pageCalls = 0;
    port.campaignRpc.mockImplementation(async (name) => {
      if (name === 'get_staff_vote_campaigns') {
        pageCalls += 1;
        if (pageCalls === 1) {
          return {
            data: {
              campaigns: [unionDraft],
              counts: { all: 1, draft: 1, open: 0, closed: 0 },
              nextCursor: null,
              canManageChapter: true,
              canManageUnion: true,
            },
            error: null,
          };
        }
        if (pageCalls === 2) {
          return { data: null, error: { code: '42501', message: 'permission denied' }, status: 403 };
        }
        if (pageCalls === 3) {
          return { data: null, error: { message: 'offline' }, status: 503 };
        }
        return pendingRetry.promise;
      }
      if (name === 'list_archived_vote_campaign_drafts') {
        return {
          data: {
            items: [{
              kind: 'ballot',
              id: 'archived-open-1',
              title: 'Loaded Archived Union Vote',
              titleEs: null,
              archivedAt: '2026-12-15T12:00:00Z',
              optionCount: 2,
            }],
          },
          error: null,
        };
      }
      if (name === 'get_officer_removal_ballot_details') {
        return { data: { enabled: false, items: [] }, error: null };
      }
      return { data: null, error: null };
    });

    view = await render(h(LiveCampaignsScreen));
    await flush();
    await press(getExposed(view.container, 'Show archived drafts'));
    await flush();
    expect(textOf(view)).toContain('Loaded Archived Union Vote');

    // Refresh returns 42501 refusal -> archived card unmounts immediately.
    await press(getExposed(view.container, 'Refresh'));
    await flush();
    expect(textOf(view)).not.toContain('Loaded Archived Union Vote');
    expect(textOf(view)).not.toContain('Archived drafts');

    // Retry fails with non-refusal 503 -> still concealed.
    await press(getExposed(view.container, 'Try again'));
    await flush();
    expect(textOf(view)).not.toContain('Archived drafts');

    // Next retry is pending -> still concealed.
    await press(getExposed(view.container, 'Try again'));
    await flush();
    expect(textOf(view)).not.toContain('Archived drafts');

    // Empty-list success restores Archived drafts cleanly (closed).
    pendingRetry.resolve({
      data: {
        campaigns: [],
        counts: { all: 0, draft: 0, open: 0, closed: 0 },
        nextCursor: null,
        canManageChapter: true,
        canManageUnion: false,
      },
      error: null,
    });
    await flush();
    expect(getExposed(view.container, 'Show archived drafts')).toBeTruthy();
    expect(textOf(view)).not.toContain('Loaded Archived Union Vote');
  });

  it('ignores a late in-flight campaign reply from a revoked org role and shows Spanish refusal copy', async () => {
    const stale = deferred<{ data: unknown; error: null }>();
    const fresh = deferred<{ data: unknown; error: null }>();
    let pageCalls = 0;
    port.campaignRpc.mockImplementation(async (name) => {
      if (name === 'get_staff_vote_campaigns') {
        pageCalls += 1;
        return pageCalls === 1 ? stale.promise : fresh.promise;
      }
      return { data: { enabled: false, items: [] }, error: null };
    });

    setApp(makeApp({
      memberLanguage: 'es',
      organizationRoles: [],
      chapterRoles: ['steward'],
      authorizedRoles: ['steward'],
      staffRoleChoices: ['coordinator', 'steward', 'vp'],
      chosenStaffRole: 'steward',
      chapterMemberships: [
        makeMembership({
          chapterID: 'chapter-a',
          selected: true,
          roles: ['coordinator', 'steward', 'vp'],
          chapterRoles: ['coordinator', 'steward'],
          organizationRoles: ['vp'],
        }),
      ],
    }));

    view = await render(h(LiveCampaignsScreen));
    setApp(makeApp({
      memberLanguage: 'es',
      organizationRoles: [],
      chapterRoles: ['steward'],
      authorizedRoles: ['steward'],
      staffRoleChoices: ['coordinator', 'steward'],
      chosenStaffRole: 'steward',
      chapterMemberships: [
        makeMembership({
          chapterID: 'chapter-a',
          selected: true,
          roles: ['coordinator', 'steward'],
          chapterRoles: ['coordinator', 'steward'],
          organizationRoles: [],
        }),
      ],
    }));
    await view.rerender(h(LiveCampaignsScreen));

    stale.resolve({
      data: {
        campaigns: [unionDraft],
        counts: { all: 1, draft: 1, open: 0, closed: 0 },
        nextCursor: null,
        canManageChapter: true,
        canManageUnion: true,
      },
      error: null,
    });
    await flush();
    expect(textOf(view)).not.toContain('Borrador sindical');

    fresh.resolve({
      data: {
        campaigns: [chapterDraft],
        counts: { all: 1, draft: 1, open: 0, closed: 0 },
        nextCursor: null,
        canManageChapter: true,
        canManageUnion: false,
      },
      error: null,
    });
    await flush();
    expect(textOf(view)).toContain('Elección de la campaña Norte');

    await React.act(async () => { noteResumeDraftReadFailure({ code: '42501', status: 403, message: 'member session required' }); });
    await flush();
    expect(textOf(view)).not.toContain('Elección de la campaña Norte');
    expect(textOf(view)).toContain('Campañas no disponibles');
    expect(getExposed(view.container, 'Reintentar')).toBeTruthy();
  });
});

describe('chapterMembershipRoleGrants canonicalization', () => {
  it('canonicalizes active org campaign grants, excludes other orgs, falls back when chapterRoles is omitted, and ignores order/labels', () => {
    const a = chapterMembershipRoleGrants({
      organizationID: 'org-a',
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-b', organizationID: 'org-a', selected: false, name: 'B1', chapterRoles: ['steward', 'steward'] }),
        makeMembership({ chapterID: 'chapter-a', organizationID: 'org-a', selected: true, name: 'A1', chapterRoles: ['vp', 'steward'] }),
        makeMembership({ chapterID: 'chapter-other', organizationID: 'org-other', selected: false, chapterRoles: ['steward'] }),
      ],
    });
    const b = chapterMembershipRoleGrants({
      organizationID: 'org-a',
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', organizationID: 'org-a', selected: true, name: 'A Renamed', pinned: true, chapterRoles: ['steward', 'vp'] }),
        makeMembership({ chapterID: 'chapter-b', organizationID: 'org-a', selected: false, name: 'B Renamed', region: 'East', chapterRoles: ['steward'] }),
      ],
    });
    expect(a).toEqual([
      ['chapter-a', ['steward', 'vp']],
      ['chapter-b', ['steward']],
    ]);
    expect(b).toEqual(a);
    expect(chapterMembershipRoleGrants({
      organizationID: 'org-a',
      chapterMemberships: [
        { chapterID: 'chapter-c', organizationID: 'org-a', selected: false, roles: ['steward', 'vp'], organizationRoles: ['vp'] },
      ],
    })).toEqual([['chapter-c', ['steward']]]);
    expect(chapterMembershipRoleGrants({
      organizationID: 'org-a',
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', organizationID: 'org-a', selected: true, chapterRoles: ['steward', 'vp'] }),
      ],
    }, new Set(['steward']))).toEqual([['chapter-a', ['steward']]]);
  });
});
