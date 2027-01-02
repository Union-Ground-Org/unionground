// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import type { MobileChapterMembership } from '../services/supabase';
import { MemberFileOpeningError } from '../../../../src/lib/memberFileOpening.js';
import palette from '../theme/palette.json';

type QueryResponse = { data: unknown; error: unknown; count?: number | null; status?: number };

const port = vi.hoisted(() => ({
  app: undefined as Record<string, unknown> | undefined,
  fromQueue: new Map<string, QueryResponse[]>(),
  rpcQueue: new Map<string, QueryResponse[]>(),
  loadFormDetail: vi.fn(),
  loadAudiences: vi.fn(async () => [{ value: 'unit:unit-a', kind: 'unit' as const, chapterId: 'chapter-a', unitId: 'unit-a', name: 'Unit A' }]),
}));

function nextFrom(table: string): QueryResponse {
  const queue = port.fromQueue.get(table);
  if (queue && queue.length > 0) return queue.shift()!;
  return { data: [], error: null, count: 0, status: 200 };
}

function nextRpc(name: string): QueryResponse {
  const queue = port.rpcQueue.get(name);
  if (queue && queue.length > 0) return queue.shift()!;
  return { data: [], error: null, status: 200 };
}

function makeQueryBuilder(table: string) {
  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: () => builder,
    neq: () => builder,
    in: () => builder,
    or: () => builder,
    order: () => builder,
    limit: async () => nextFrom(table),
    then: (resolve: (value: QueryResponse) => unknown, reject?: (reason?: unknown) => unknown) => (
      Promise.resolve(nextFrom(table)).then(resolve, reject)
    ),
  };
  return builder;
}

const fakeSupabase = {
  from: (table: string) => makeQueryBuilder(table),
  rpc: async (name: string) => nextRpc(name),
};

// #14696: the decision guide parts open the shared sheet; this screen's guide cases live in their own tests.
vi.mock('../components/DecisionGuideView', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideViewStandIn);
vi.mock('./DecisionGuideEditor', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideEditorStandIn);
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-id' }));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return {
    ...native,
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
  };
});
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
// #14158: handed-over cases have their own test (CaseHandoffCard.test.tsx).
vi.mock('./CaseHandoffCard', () => ({ CaseHandoffOffersCard: () => null, StewardOwnLoad: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn(async () => undefined) } }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app! }));
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => fakeSupabase,
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(
    () => fakeSupabase,
    session?.user?.id ?? 'steward-a',
  ),
  createCapturedSessionRpcClient: () => fakeSupabase,
}));
vi.mock('../services/stewardFormReview', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('../services/stewardFormReview');
  return {
    ...actual,
    loadStewardFormReviewDetail: (item: unknown) => port.loadFormDetail(item),
    stewardFormApprovalBlock: () => null,
  };
});

// #15838: the open alerts have their own test (stewardAlerts.screen.test.tsx).
vi.mock('./StewardAlerts', () => ({
  useStewardAlerts: () => ({ status: 'off', alerts: [], retry: () => undefined }),
  StewardAlertsAboveRequests: () => null, RequestAlertMark: () => null, OpenStewardAlertButton: () => null,
}));

import { StewardDeskSectionsScreen } from './StewardDeskSectionsScreen';

const h = React.createElement;
const textOf = (view: Rendered) => view.container.textContent ?? '';

async function flush() {
  for (let round = 0; round < 6; round += 1) {
    await React.act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}

const membership: MobileChapterMembership = {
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
};

let view: Rendered | null = null;

beforeEach(() => {
  setPlatform('ios');
  vi.clearAllMocks();
  port.fromQueue.clear();
  port.rpcQueue.clear();
  port.loadFormDetail.mockReset();
  port.app = {
    mode: 'authenticated',
    memberLanguage: 'en',
    session: { user: { id: 'steward-a' }, access_token: 'tok-1' },
    notificationHistoryScope: JSON.stringify(['authenticated', 'steward-a', 'sid-1', 'org-a', 'chapter-a', null, false, false]),
    organizationID: 'org-a',
    dashboard: { member: { id: 'steward-a', chapterID: 'chapter-a', language: 'en' }, cases: [] },
    chapterMemberships: [membership],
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
  };
  syncResumeDraftContext({
    mode: 'authenticated',
    session: { user: { id: 'steward-a' } },
    organizationID: 'org-a',
    dashboard: { member: { chapterID: 'chapter-a' } },
    resumeDraftReads: { dashboard: true, memberships: true, staff: true },
    sessionID: 'sid-1',
  });
});

afterEach(async () => {
  if (view) {
    await view.unmount();
    view = null;
  }
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null, dashboard: null });
});

function isoAt(offsetSeconds: number) {
  return new Date(Date.UTC(2026, 11, 16, 12, 0, offsetSeconds)).toISOString();
}

function caseloadPage(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `case-${index}`,
    reference: `CASE-${index}`,
    title: index === 0 ? 'Harbor Real Loader Dispute' : `Issue ${index}`,
    case_type: 'grievance',
    step: 'step_1',
    status: 'active',
    updated_at: isoAt(count - index),
  }));
}

function requestPage(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `req-${index}`,
    member_name: index === 0 ? 'Elena Real Loader' : `Worker ${index}`,
    lesson_id: null,
    status: 'requested',
    created_at: isoAt(count - index),
    total_count: count + 5,
  }));
}

function formPage(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `form-${index}`,
    member_name: index === 0 ? 'Jordan Real Loader' : `Filer ${index}`,
    user_id: `member-${index}`,
    template_key: 'fmla',
    template_version: 1,
    submitted_at: isoAt(index),
    status: 'submitted',
    answers: { details: 'Sensitive answer' },
    protected_answers: false,
    answers_hidden: false,
    total_count: count + 5,
  }));
}

function broadcastPage(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `bc-${index}`,
    title: index === 0 ? 'Harbor Real Broadcast' : `Broadcast ${index}`,
    published_at: isoAt(count - index),
    retracted_at: null,
    total_count: count + 5,
  }));
}

describe('real committee member loaders preserve refusal metadata on Load more', () => {
  it('clears caseload rows on real loadStewardCaseload bare HTTP 403 refusal without Postgres code', async () => {
    port.fromQueue.set('member_cases', [
      { data: caseloadPage(100), error: null, count: 105, status: 200 },
      { data: null, error: { message: 'forbidden' }, status: 403 },
    ]);

    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-caseload' }));
    await flush();
    expect(textOf(view)).toContain('Harbor Real Loader Dispute');

    await press(getExposed(view.container, 'Load more'));
    await flush();
    expect(textOf(view)).not.toContain('Harbor Real Loader Dispute');
    expect(textOf(view)).toContain('Your caseload did not load. Try again.');
    expect(getExposed(view.container, 'Try again')).toBeTruthy();
  });

  it('clears request rows on real loadStewardRequests 42501 refusal and keeps rows on 500 error', async () => {
    port.rpcQueue.set('list_steward_requests', [
      { data: requestPage(50), error: null, status: 200 },
      { data: null, error: { message: 'temporary outage' }, status: 500 },
      { data: null, error: { code: '42501', message: 'permission denied' }, status: 403 },
    ]);

    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-requests' }));
    await flush();
    expect(textOf(view)).toContain('Elena Real Loader');

    // Ordinary 500 keeps prior rows visible.
    await press(getExposed(view.container, 'Load more'));
    await flush();
    expect(textOf(view)).toContain('Elena Real Loader');

    // 42501 refusal clears prior rows immediately.
    await press(getExposed(view.container, 'Load more'));
    await flush();
    expect(textOf(view)).not.toContain('Elena Real Loader');
    expect(textOf(view)).toContain('Worker requests did not load. Try again.');
    expect(getExposed(view.container, 'Try again')).toBeTruthy();
  });

  it('clears form rows and closes open FormReview answers on real loadStewardFormsForReview 42501 refusal', async () => {
    port.rpcQueue.set('list_steward_forms', [
      { data: formPage(50), error: null, status: 200 },
      { data: null, error: { code: '42501', message: 'permission denied' }, status: 403 },
    ]);
    port.loadFormDetail.mockResolvedValueOnce({
      templateLabel: 'FMLA Request',
      templateBuiltIn: true,
      templateVersion: 1,
      submittedAt: '2026-12-16T12:00:00Z',
      lines: [{ key: 'details', label: 'Details', type: 'text', value: 'Secret Real Loader Answer' }],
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
    expect(textOf(view)).toContain('Jordan Real Loader');

    const reviewButton = view.container.querySelector<HTMLElement>('[role="button"]');
    expect(reviewButton).toBeTruthy();
    await press(reviewButton!);
    await flush();
    expect(textOf(view)).toContain('Secret Real Loader Answer');

    await press(getExposed(view.container, 'Load more'));
    await flush();
    expect(textOf(view)).not.toContain('Jordan Real Loader');
    expect(textOf(view)).not.toContain('Secret Real Loader Answer');
    expect(textOf(view)).toContain('Forms waiting for review did not load. Try again.');
    expect(getExposed(view.container, 'Try again')).toBeTruthy();
  });

  // #15959: without a recorded union no entry can be written, so trying again cannot help.
  it('says that a form has no recorded union, without Try again', async () => {
    port.rpcQueue.set('list_steward_forms', [{ data: formPage(1), error: null, status: 200 }]);
    port.loadFormDetail.mockRejectedValueOnce(new MemberFileOpeningError('unrecorded')).mockRejectedValueOnce(new MemberFileOpeningError('unionless'));
    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-forms' }));
    await flush();
    await press(view.container.querySelector<HTMLElement>('[role="button"]')!);
    await flush();
    expect(textOf(view)).toContain('could not be written to the worker’s access history');
    await press(getExposed(view.container, 'Try again'));
    await flush();
    expect(port.loadFormDetail).toHaveBeenCalledTimes(2);
    expect(textOf(view)).toContain('This form did not open, because no union is recorded for it.');
    expect(textOf(view)).not.toContain('Try again');
  });

  it('clears broadcast rows on real loadStewardBroadcasts 401 refusal', async () => {
    port.rpcQueue.set('list_steward_broadcasts', [
      { data: broadcastPage(20), error: null, status: 200 },
      { data: null, error: { code: 'PGRST301', message: 'JWT expired' }, status: 401 },
    ]);

    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-broadcasts' }));
    await flush();
    expect(textOf(view)).toContain('Harbor Real Broadcast');

    await press(getExposed(view.container, 'Load more'));
    await flush();
    expect(textOf(view)).not.toContain('Harbor Real Broadcast');
    expect(textOf(view)).toContain('Broadcasts did not load. Try again.');
    expect(getExposed(view.container, 'Try again')).toBeTruthy();
  });
});
