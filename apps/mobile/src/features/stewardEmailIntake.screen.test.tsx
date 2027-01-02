// @vitest-environment jsdom
// REQ-UNIONGROUND-PHONE-STAFF-AND-MEMBER-PARITY-CLASS-20261218 (#14665), area 2:
// the website steward desk's Email intake in both phone apps, on the same two
// server functions. A refused or failed action says why under its email and
// keeps the list; a failed read keeps a Try again.
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import type { MobileChapterMembership } from '../services/supabase';
import palette from '../theme/palette.json';

type RpcResponse = { data: unknown; error: unknown; status?: number };

const port = vi.hoisted(() => ({
  app: undefined as Record<string, unknown> | undefined,
  rpcQueue: new Map<string, RpcResponse[]>(),
  calls: [] as { name: string; args: Record<string, unknown> }[],
}));

const fakeSupabase = {
  from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }),
  rpc: async (name: string, args: Record<string, unknown> = {}) => {
    port.calls.push({ name, args });
    const queue = port.rpcQueue.get(name);
    return queue && queue.length > 0 ? queue.shift()! : { data: [], error: null, status: 200 };
  },
};

// The decision guide parts open the shared sheet; their cases live in their own tests.
vi.mock('../components/DecisionGuideView', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideViewStandIn);
vi.mock('./DecisionGuideEditor', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideEditorStandIn);
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-id' }));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return { ...native, AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) } };
});
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn(async () => undefined) } }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app! }));
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => fakeSupabase,
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => fakeSupabase, session?.user?.id ?? 'steward-a'),
  createCapturedSessionRpcClient: () => fakeSupabase,
}));

import { StewardDeskSectionsScreen } from './StewardDeskSectionsScreen';
import { actionsFor } from './StewardEmailIntakeSection';
import { emailIntakeRefusal, projectEmailIntake } from '../services/stewardEmailIntake';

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
  chapterID: 'chapter-a', organizationID: 'org-a', name: 'North Campaign', region: 'North', selected: true, pinned: false,
  lastSelectedAt: '2026-12-16T12:00:00Z', joinedAt: '2026-01-01T00:00:00Z', roles: ['steward'], organizationRoles: [], chapterRoles: ['steward'],
};

const intake = (overrides: Record<string, unknown> = {}) => ({
  id: 'intake-1', chapterId: 'chapter-a', from: 'shop.floor@example.test', subject: 'Overtime schedule changed',
  text: 'The posted schedule moved overtime to weekends without notice.', receivedAt: '2026-12-16T15:30:00Z',
  status: 'pending', reviewedBy: null, reviewedAt: null, autoRoutedAt: null, routeHold: 'sender_unknown',
  routedCase: null, caseAttached: false, knowledgeDraft: false, ...overrides,
});

let view: Rendered | null = null;

function setApp(language: 'en' | 'es') {
  port.app = {
    mode: 'authenticated', memberLanguage: language,
    session: { user: { id: 'steward-a' }, access_token: 'tok-1' },
    notificationHistoryScope: JSON.stringify(['authenticated', 'steward-a', 'sid-1', 'org-a', 'chapter-a', null, false, false]),
    organizationID: 'org-a',
    dashboard: { member: { id: 'steward-a', chapterID: 'chapter-a', language }, cases: [] },
    chapterMemberships: [membership], organizationRoles: [], chapterRoles: ['steward'], authorizedRoles: ['steward'],
    staffRoleChoices: [], chosenStaffRole: null, staffScopeAvailable: true, locked: false, assuranceUnavailable: false,
    sessionRestricted: false, sessionRestrictionPending: false, privacyCovered: false,
    resumeDraftReads: { dashboard: true, memberships: true, staff: true },
    refresh: vi.fn(async () => undefined), refreshing: false,
  };
}

beforeEach(() => {
  setPlatform('ios');
  vi.clearAllMocks();
  port.rpcQueue.clear();
  port.calls.length = 0;
  setApp('en');
  syncResumeDraftContext({
    mode: 'authenticated', session: { user: { id: 'steward-a' } }, organizationID: 'org-a',
    dashboard: { member: { chapterID: 'chapter-a' } }, resumeDraftReads: { dashboard: true, memberships: true, staff: true }, sessionID: 'sid-1',
  });
});

afterEach(async () => {
  if (view) {
    await view.unmount();
    view = null;
  }
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null, dashboard: null });
});

const reviews = () => port.calls.filter((call) => call.name === 'review_steward_email_intake').map((call) => call.args);
const lists = () => port.calls.filter((call) => call.name === 'list_steward_email_intakes').map((call) => call.args);

describe('committee member email intake on the phone (#14665 area 2)', () => {
  it('lists pending email with its routing note and claims it for review', async () => {
    port.rpcQueue.set('list_steward_email_intakes', [
      { data: [intake()], error: null },
      { data: [], error: null },
    ]);
    port.rpcQueue.set('review_steward_email_intake', [{ data: { id: 'intake-1', status: 'reviewing', reviewed: true }, error: null }]);
    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-email-intake' }));
    await flush();
    const text = textOf(view);
    expect(text).toContain('Email intake');
    expect(text).toContain('Overtime schedule changed');
    expect(text).toContain('shop.floor@example.test');
    expect(text).toContain('Not routed: no confirmed account uses this sender address.');
    expect(text).toContain('The posted schedule moved overtime to weekends without notice.');
    expect(lists()[0]).toEqual({ p_status: 'pending', p_limit: 50 });

    await press(getExposed(view.container, 'Claim review, email: Overtime schedule changed'));
    await flush();
    expect(reviews()).toEqual([{ p_intake_id: 'intake-1', p_action: 'claim' }]);
    expect(lists()).toHaveLength(2);
    expect(textOf(view)).toContain('Email intake review updated');
    expect(textOf(view)).toContain('No messages in this review state.');
  });

  it('says why a review was refused under that email and keeps the list', async () => {
    port.rpcQueue.set('list_steward_email_intakes', [{ data: [intake()], error: null }]);
    port.rpcQueue.set('review_steward_email_intake', [
      { data: null, error: { code: '22023', message: 'intake transition unavailable' }, status: 400 },
    ]);
    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-email-intake' }));
    await flush();
    await press(getExposed(view.container, 'Claim review, email: Overtime schedule changed'));
    await flush();
    expect(textOf(view)).toContain('This email was already changed. Refresh to see where it stands.');
    expect(textOf(view)).toContain('Overtime schedule changed');
    expect(textOf(view)).not.toContain('Email intake review updated');
  });

  // The review is stored, its answer is lost, and the same button is pressed again.
  const moved = { data: null, error: { code: '22023', message: 'intake transition unavailable' }, status: 400 };
  const noAnswer = { data: null, error: { code: '', message: 'TypeError: Failed to fetch' }, status: 0 };
  async function pressTwice(claim: string, inTargetList: RpcResponse, afterwards: RpcResponse[] = []) {
    port.rpcQueue.set('list_steward_email_intakes', [{ data: [intake()], error: null }, inTargetList, ...afterwards]);
    port.rpcQueue.set('review_steward_email_intake', [noAnswer, moved]);
    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-email-intake' }));
    await flush();
    await press(getExposed(view.container, claim));
    await flush();
    await press(getExposed(view.container, claim));
    await flush();
    expect(reviews()).toHaveLength(2);
    return textOf(view);
  }

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Claim review, email: Overtime schedule changed', 'Email intake review updated', 'Someone else'],
    ['es', 'Tomar revisión, correo: Overtime schedule changed', 'Revisión del correo actualizada', 'Otra persona'],
  ])('says the review is done when the server names this committee member for it, in %s', async (language, claim, done, blamed) => {
    setApp(language);
    const text = await pressTwice(claim, { data: [intake({ status: 'reviewing', reviewedBy: 'steward-a' })], error: null }, [{ data: [], error: null }]);
    expect(lists().map((call) => call.p_status)).toEqual(['pending', 'reviewing', 'pending']);
    expect(text).toContain(done);
    expect(text).not.toContain(blamed);
    expect(text).not.toContain('Overtime schedule changed');
  });

  it.each([
    ['another committee member has it', { data: [intake({ status: 'reviewing', reviewedBy: 'steward-b' })], error: null }],
    ['it is in neither list', { data: [], error: null }],
    ['the second list cannot be read', { data: null, error: { message: 'offline' }, status: 500 }],
  ] as [string, RpcResponse][])('says only that the email was changed when %s', async (_case, inTargetList) => {
    const text = await pressTwice('Claim review, email: Overtime schedule changed', inTargetList);
    expect(text).toContain('This email was already changed. Refresh to see where it stands.');
    expect(text).not.toContain('Someone else');
    expect(text).not.toContain('Email intake review updated');
    expect(text).toContain('Overtime schedule changed');
  });

  it('keeps a Try again after a failed read, and takes the rows away after a refused one', async () => {
    port.rpcQueue.set('list_steward_email_intakes', [
      { data: null, error: { message: 'temporary outage' }, status: 500 },
      { data: [intake()], error: null },
    ]);
    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-email-intake' }));
    await flush();
    expect(textOf(view)).toContain('Email intake did not load. Try again.');
    await press(getExposed(view.container, 'Try again'));
    await flush();
    expect(textOf(view)).toContain('Overtime schedule changed');

    port.rpcQueue.set('list_steward_email_intakes', [
      { data: null, error: { code: '42501', message: 'MFA staff role required' }, status: 403 },
    ]);
    await press(getExposed(view.container, 'Reviewing'));
    await flush();
    expect(lists().at(-1)).toEqual({ p_status: 'reviewing', p_limit: 50 });
    expect(textOf(view)).not.toContain('Overtime schedule changed');
    expect(textOf(view)).toContain('Only a committee member of this campaign, signed in with two-step verification, can review this email.');
  });

  it('offers accept and reject under review and reopen once decided', async () => {
    port.rpcQueue.set('list_steward_email_intakes', [
      { data: [], error: null },
      { data: [intake({ status: 'reviewing', routeHold: null, autoRoutedAt: '2026-12-16T15:31:00Z', routedCase: { id: 'c1', reference: 'GR-2026-0042' }, caseAttached: true })], error: null },
    ]);
    port.rpcQueue.set('review_steward_email_intake', [{ data: { reviewed: true }, error: null }]);
    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-email-intake' }));
    await flush();
    await press(getExposed(view.container, 'Reviewing'));
    await flush();
    expect(textOf(view)).toContain('Routed automatically · Attached to issue GR-2026-0042');
    expect(getExposed(view.container, 'Reject, email: Overtime schedule changed')).toBeTruthy();
    await press(getExposed(view.container, 'Accept, email: Overtime schedule changed'));
    await flush();
    expect(reviews()).toEqual([{ p_intake_id: 'intake-1', p_action: 'accept' }]);
    expect(actionsFor('accepted')).toEqual(['reopen']);
    expect(actionsFor('rejected')).toEqual(['reopen']);
    expect(actionsFor('archived')).toEqual([]);
  });

  it('reads in Spanish with the website desk’s words', async () => {
    setApp('es');
    port.rpcQueue.set('list_steward_email_intakes', [{ data: [intake({ subject: '' })], error: null }]);
    view = await render(h(StewardDeskSectionsScreen, { featureKey: 'steward-email-intake' }));
    await flush();
    const text = textOf(view);
    expect(text).toContain('Recepción de correo');
    expect(text).toContain('Sin asunto');
    expect(text).toContain('Sin encaminar: ninguna cuenta confirmada usa esta dirección de remitente.');
    expect(getExposed(view.container, 'Tomar revisión, correo: Sin asunto')).toBeTruthy();
  });
});

describe('email intake service', () => {
  it('maps each server refusal to a reason the committee member can act on', () => {
    expect(emailIntakeRefusal({ code: '42501', message: 'staff chapter required' })).toBe('staff');
    expect(emailIntakeRefusal({ code: '22023', message: 'intake unavailable' })).toBe('gone');
    expect(emailIntakeRefusal({ code: '22023', message: 'intake transition unavailable' })).toBe('moved');
    expect(emailIntakeRefusal({ message: 'network' })).toBe('failed');
    expect(emailIntakeRefusal(null)).toBe('failed');
  });

  it('knows an email whose text the server withheld (#16131)', () => {
    expect(projectEmailIntake(intake({ from: null, subject: null, text: null, textWithheld: true, caseAttached: true }))).toMatchObject({
      from: '', subject: '', text: '', textWithheld: true, caseAttached: true,
    });
    expect(projectEmailIntake(intake())).toMatchObject({ textWithheld: false });
  });

  it('keeps only rows with an id and reads a hidden issue as attached', () => {
    expect(projectEmailIntake({ subject: 'no id' })).toBeNull();
    expect(projectEmailIntake(intake({ routedCase: null, caseAttached: true, knowledgeDraft: true }))).toMatchObject({
      id: 'intake-1', routedCaseReference: null, caseAttached: true, knowledgeDraft: true, routeHold: 'sender_unknown',
    });
  });
});
