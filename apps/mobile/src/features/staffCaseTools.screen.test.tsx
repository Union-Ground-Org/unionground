// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedElements, getExposed, press, render, setPlatform, TextInput, type Rendered } from '../testing/reactNativeStandIn';
import { boot, leaveOrganization, restore, signIn, signOut } from '../testing/retainedDraftHarness';
import { originalLogin, replacementLogin, staffCaseTestSession } from '../testing/staffCaseFixtures';
import type { MemberCaseDetail } from '../models/member';
import type { CaseAssignmentCandidate } from '../services/caseAssignment';
import { stubSessionWriter } from '../testing/stubSessionWriter';

const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es', sample: false, pick: [] as Array<number | undefined>, zones: [] as string[],
  article: 'Article 2', status: 'active', checklistItem: 'Review facts', identityAllowed: false, restricted: false,
  sessionUnavailable: false,
  login: '', observedLogin: '', restrictionReason: null as string | null,
  candidates: [] as CaseAssignmentCandidate[],
  grants: [] as Array<{ id: string; grantee_user_id: string; granted_at: string; granted_by?: string; reason?: string }>,
  grantors: [] as Array<{ id: string; full_name: string }>, namesHang: false,
  caseZone: 'America/Los_Angeles',
  version: '2026-12-24T14:00:00+00:00',
  restrictedAt: null as string | null, caseGone: false,
  // Every read of the case fails for want of a connection.
  offline: false,
  outcome: null as null | { outcome: string; summary: string; recorded_by: string | null; updated_at: string },
  // Reads of the case that wait: the first entry holds the next read, null lets it through.
  holds: [] as (Promise<void> | null)[],
  announcements: [] as string[], reminders: [] as Array<{ id: string; title: string; remind_at: string; status: string }>,
  rpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data?: unknown; error?: unknown; status: number }>>(),
}));

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 30, bottom: 28 }) }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'test-attempt' }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ foreground: '#222', input: '#fff', border: '#777', primary: '#040' }) }));
vi.mock('../lib/announce', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useAccessibilityAnnouncementQueue: () => (message: string) => { port.announcements.push(message); return () => {}; },
}));
vi.mock('../state/AppProvider', async () => {
  const { appProviderStandIn } = await import('../testing/retainedDraftHarness');
  const captureAccountSessionGuard = () => {
    const observed = port.observedLogin;
    return () => observed === port.observedLogin;
  };
  return { useApp: () => ({ ...appProviderStandIn.useApp(), memberLanguage: port.language, sampleHat: port.sample ? 'coordinator' : null,
    session: staffCaseTestSession('officer-a'), captureAccountSessionGuard }) };
});
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/Los_Angeles', zones: { released: true } }) }));
vi.mock('../lib/nativeDateTimePicker', async () => {
  const { Pressable } = await import('../testing/reactNativeStandIn');
  return { loadNativeDateTimePicker: () => ({ mode, timeZoneName, onChange }: {
    mode: string; timeZoneName: string; onChange: (e: { type: string; nativeEvent?: { timestamp: number } }) => void;
  }) => h(Pressable, { accessibilityLabel: `Pick ${mode}`, onPress: () => {
    port.zones.push(timeZoneName);
    const timestamp = port.pick.shift();
    onChange(timestamp === undefined ? { type: 'dismissed' } : { type: 'set', nativeEvent: { timestamp } });
  } }) };
});

vi.mock('../services/supabase', () => {
  const client = {
    rpc: port.rpc,
    from: (table: string) => {
      let id = 'case-a';
      const query = {
        select: () => query, is: () => query, not: () => query,
        eq: (column: string, value: string) => { if (column === 'id') id = value; return query; },
        in: async (_column: string, values: string[]) => (port.namesHang ? new Promise(() => {}) : { data: port.grantors.filter((person) => values.includes(person.id)), error: null }),
        order: async () => ({ data: table === 'member_case_files' ? [{ id: 'file-a', filename: 'Agreement.pdf' }]
          : table === 'casework_access_grants' ? [...port.grants] : table === 'casework_reminders' ? [...port.reminders] : [{
          id: 'list-a', title: 'Intake', step: 'intake', casework_checklist_items: [{ id: 'item-a', label: port.checklistItem, position: 0, required: true, completed_at: null }],
        }], error: null }),
        single: async () => (await port.holds.shift(), port.offline ? { data: null, error: { code: '', message: 'offline' } } : port.caseGone ? { data: null, error: { code: 'PGRST116', message: 'no rows' } } : { data: { id, updated_at: port.version, articles: port.article, time_zone: port.caseZone, status: port.status, is_restricted: port.restricted, restriction_reason: port.restrictionReason, restricted_at: port.restrictedAt }, error: null }),
        maybeSingle: async () => ({ data: table === 'member_case_outcomes' && port.outcome ? { ...port.outcome } : null, error: null }),
      };
      return query;
    },
  };
  return {
    createCapturedSessionRpcClient: () => client,
    captureSessionWriter: () => ({
      ...stubSessionWriter(() => client, 'officer-a'),
      session: async () => {
        if (port.sessionUnavailable) throw new Error('Session storage unavailable');
        return staffCaseTestSession('officer-a', port.login);
      },
    }),
  };
});

import { CoordinatorStaffCaseTools } from './CoordinatorStaffCaseTools';
import { StaffCaseWorkflowTools } from './StaffCaseWorkflowTools';
import { StewardCaseAccessLimits } from './StewardCaseAccessLimits';
import { coordinatorOutcomeCatalogue } from '../../../../src/lib/i18n/coordinatorOutcome.js';
import { closingNoticeText } from '../../../../src/lib/closingNoticeText.js';
import { useCaseDraftOwner } from './caseRetainedDrafts';
import { CaseToolDisclosure } from './StaffCaseControls';
import { RevealContext, type KeyboardReveal } from '../components/keyboardRevealContext';
import { OUTCOME_LAYOUT_MS } from '../components/useOutcomeInView';
import { READ_DEADLINE_MS } from '../lib/readDeadline';

const caseDetail: MemberCaseDetail = { item: {
  id: 'case-a', reference: '', title: '', deadline: null, caseType: '', step: '', status: 'active', updatedAt: '',
}, updates: [] };
const changed = vi.fn<() => Promise<MemberCaseDetail | null>>();
const refresh = vi.fn<() => Promise<MemberCaseDetail | null>>();
function Case({ id = 'case-a', coordinator = false, both = false, snapshot }: {
  id?: string; coordinator?: boolean; both?: boolean; snapshot?: MemberCaseDetail;
}) {
  useCaseDraftOwner(id);
  const props = { caseID: id, onChanged: changed, onRefresh: snapshot ? async () => snapshot : refresh };
  return both ? h('div', {}, h(CoordinatorStaffCaseTools, props), h(StaffCaseWorkflowTools, props))
    : h(coordinator ? CoordinatorStaffCaseTools : StaffCaseWorkflowTools, props);
}
let screen: Rendered;
const find = (name: string | RegExp) => getExposed(screen.container, name);
const tap = async (name: string | RegExp) => { await press(find(name)); };
const field = (name: string) => {
  const input = exposedElements(screen.container).find((node) =>
    node instanceof HTMLTextAreaElement && node.getAttribute('aria-label') === name);
  if (!(input instanceof HTMLTextAreaElement)) throw new Error(`No exposed text area named ${name}`);
  return input;
};
const type = async (name: string, value: string) => {
  const input = field(name);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const rpcWrites = () => port.rpc.mock.calls.filter(([name]) => !name.startsWith('get_') && name !== 'list_member_case_assignment_candidates');

beforeEach(() => {
  signIn('chapter');
  Object.assign(port, { language: 'en', sample: false, pick: [], zones: [], announcements: [], article: 'Article 2', status: 'active',
    checklistItem: 'Review facts', restricted: false, identityAllowed: false, sessionUnavailable: false, reminders: [] });
  Object.assign(port, { restrictedAt: null, caseGone: false, offline: false });
  Object.assign(port, { login: originalLogin, observedLogin: originalLogin, restrictionReason: null, grants: [], grantors: [], namesHang: false, candidates: [], caseZone: 'America/Los_Angeles', version: '2026-12-24T14:00:00+00:00', outcome: null, holds: [] });
  changed.mockReset().mockResolvedValue(caseDetail);
  refresh.mockReset().mockResolvedValue(caseDetail);
  port.rpc.mockReset().mockImplementation(async (name, args) => {
    if (name === 'list_member_case_assignment_candidates') return { status: 200, data: port.candidates };
    if (name === 'casework_revoke_access') {
      port.grants = port.grants.filter((grant) => grant.id !== args.p_grant_id);
      return { status: 200, data: { id: args.p_grant_id } };
    }
    if (name === 'get_grievance_identity_visibility') return { status: 200, data: { private: false, canChange: port.identityAllowed } };
    if (name === 'coordinator_update_case') {
      if (typeof args.p_articles === 'string') port.article = args.p_articles;
      if (typeof args.p_status === 'string') port.status = args.p_status;
    }
    return { status: 200, data: { id: args.p_case_id, caseId: args.p_case_id } };
  });
});
afterEach(async () => { await screen?.unmount(); setPlatform('ios'); vi.useRealTimers(); });


it('requires publication confirmation, preserves a refused draft, and reuses it after switching language', async () => {
  screen = await render(h(Case, { coordinator: true }));
  await tap('Record formal outcome');
  await tap('Settled');
  await type('Outcome summary', 'Agreed, with back pay.');
  await tap('Save outcome');
  expect(rpcWrites()).toHaveLength(0);
  await tap('I confirm the worker can see the outcome and summary');
  port.rpc.mockResolvedValueOnce({ status: 403, error: { code: '42501', message: 'mfa required' } });
  await tap('Save outcome');
  expect(port.announcements).toContain('The service requires a verified session. Complete verification and retry.');
  expect((find('Outcome summary') as HTMLTextAreaElement).value).toBe('Agreed, with back pay.');
  expect(find('Outcome summary').hasAttribute('readonly')).toBe(false);
  port.language = 'es'; await screen.rerender(h(Case, { coordinator: true }));
  expect((find('Resumen del resultado') as HTMLTextAreaElement).value).toBe('Agreed, with back pay.');
  await tap('Guardar resultado');
  expect(rpcWrites()).toHaveLength(2);
  expect(changed).toHaveBeenCalledOnce();
});

it('drops a late write receipt and retires the draft when the issue changes', async () => {
  screen = await render(h(Case, { coordinator: true }));
  await tap('Change issue status');
  await tap('Resolved');
  await type('Reason for change', 'Old issue draft');
  let release!: (value: { status: number; data: { id: string } }) => void;
  port.rpc.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  await tap('Save status');
  expect(rpcWrites()).toHaveLength(1);
  await screen.rerender(h(Case, { coordinator: true, id: 'case-b' }));
  await tap('Change issue status');
  expect((find('Reason for change') as HTMLTextAreaElement).value).toBe('');
  await act(async () => release({ status: 200, data: { id: 'case-a' } }));
  expect(changed).not.toHaveBeenCalled();
  expect(port.announcements).not.toContain('Issue change saved.');
  await screen.rerender(h(Case, { coordinator: true }));
  await tap('Change issue status');
  expect((find('Reason for change') as HTMLTextAreaElement).value).toBe('');
});

// #16618: the screen repeats the server's answer about the notices and claims none without it.
it.each<['en' | 'es', object[] | undefined, string]>([
  ['en', [{ member: 'told', steward: 'none' }], 'Told in Union Ground: the worker. No committee member is assigned to this issue.'],
  ['es', [{ member: 'told', steward: 'none' }], 'Recibieron un aviso en Union Ground: trabajador. Este asunto no tiene miembro del comité.'],
  ['en', undefined, 'This page can’t say who was told. Tell the worker and the committee member yourself.'],
])('says after a status change who was told (%s, %j)', async (language, told, line) => {
  screen = await render(h(Case, { coordinator: true }));
  await tap('Change issue status');
  await tap('Resolved');
  await type('Reason for change', 'Settled');
  port.rpc.mockResolvedValueOnce({ status: 200, data: { id: 'case-a', status: 'resolved', ...(told ? { told } : {}) } });
  await tap('Save status');
  port.language = language; await screen.rerender(h(Case, { coordinator: true }));
  expect(screen.container.textContent).toContain(line);
  if (!told) expect(screen.container.textContent).not.toContain('Told in Union Ground');
});

it('does not read or send a real write for a shared SAMPLE persona', async () => {
  port.sample = true;
  restore();
  screen = await render(h(Case, { coordinator: true }));
  await tap('Record formal outcome');
  expect(screen.container.textContent).toContain('Demo practice only. No issue change was sent.');
  expect(port.rpc).not.toHaveBeenCalled();
});

it('keeps the Android reminder value when the time dialog is dismissed, takes the next tap, and checks a lost receipt before any retry', async () => {
  setPlatform('android');
  const instant = Date.now() + 24 * 3600_000;
  screen = await render(h(Case, {}));
  await tap('More issue tools');
  expect(() => find('Issue identity')).toThrow();
  await tap('Follow-up reminders');
  expect(await vi.waitFor(() => find(/^Remind me on:/))).toBeTruthy();
  expect(screen.container.textContent).toContain('Group time zone: Los Angeles — Pacific Time');
  await type('Reminder title', 'Call employer');
  port.pick = [instant, instant];
  await tap(/^Remind me on:/); await tap('Pick date'); await tap('Pick time');
  const label = find(/^Remind me on:/).getAttribute('aria-label');
  port.pick = [instant + 3600_000, undefined];
  await tap(/^Remind me on:/); await tap('Pick date'); await tap('Pick time');
  expect(find(/^Remind me on:/).getAttribute('aria-label')).toBe(label);
  expect(port.zones).toEqual(Array(4).fill('America/Los_Angeles'));
  expect(rpcWrites()).toHaveLength(0);
  port.rpc.mockImplementationOnce(async () => {
    port.reminders.push({ id: 'saved-reminder', title: 'Call employer', remind_at: new Date(instant).toISOString(), status: 'scheduled' });
    throw new Error('connection dropped after save');
  });
  await tap('Create reminder');
  expect(rpcWrites()).toHaveLength(1);
  expect((find('Reminder title') as HTMLTextAreaElement).value).toBe('Call employer');
  expect(() => find('Retry the change')).toThrow();
  await tap('Refresh and check');
  expect(find('Complete reminder: Call employer')).toBeTruthy();
  expect(() => find('Retry the change')).toThrow();
  expect(rpcWrites()).toHaveLength(1);
  expect((find('Reminder title') as HTMLTextAreaElement).value).toBe('');
});

it.each([true, false])('after a lost reply and a remount past the reminder time, confirms only a reminder the refresh reads back (saved: %s)', async (saved) => {
  setPlatform('android');
  const due = Date.parse('2027-03-01T17:01:00.000Z');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(due - 60_000);
  const openReminders = async () => {
    screen = await render(h(Case, {}));
    await tap('More issue tools');
    await tap('Follow-up reminders');
    expect(await vi.waitFor(() => find(/^Remind me on:/))).toBeTruthy();
  };
  await openReminders();
  await type('Reminder title', 'Call employer');
  port.pick = [due, due];
  await tap(/^Remind me on:/); await tap('Pick date'); await tap('Pick time');
  port.rpc.mockImplementationOnce(async () => {
    if (saved) port.reminders.push({ id: 'saved-reminder', title: 'Call employer', remind_at: new Date(due).toISOString(), status: 'scheduled' });
    throw new Error('connection dropped after save');
  });
  await tap('Create reminder');
  expect(rpcWrites()).toHaveLength(1);

  await screen.unmount();
  vi.setSystemTime(due + 60_000);
  await openReminders();
  expect((find('Reminder title') as HTMLTextAreaElement).value).toBe('Call employer');
  expect(find('Retry creating reminder').getAttribute('aria-disabled')).toBe('true');
  await tap('Refresh and check');
  if (saved) {
    expect(find('Complete reminder: Call employer').getAttribute('aria-disabled')).toBe('true');
    expect(find('Retry creating reminder').getAttribute('aria-disabled')).not.toBe('true');
    await tap('Retry creating reminder');
    expect(screen.container.textContent).toContain('Issue change saved.');
    expect((find('Reminder title') as HTMLTextAreaElement).value).toBe('');
    expect(find('Complete reminder: Call employer').getAttribute('aria-disabled')).not.toBe('true');
    expect(find('Dismiss reminder: Call employer').getAttribute('aria-disabled')).not.toBe('true');
  } else {
    expect(find('Retry creating reminder').getAttribute('aria-disabled')).toBe('true');
    expect(find('Retry creating reminder').getAttribute('aria-description')).toBe('Choose a future date and time.');
    await tap('Retry creating reminder');
    expect((find('Reminder title') as HTMLTextAreaElement).value).toBe('Call employer');
    expect(find('Discard pending reminder')).toBeTruthy();
  }
  expect(rpcWrites()).toHaveLength(1);
});

// Without an answer the phone says that it could not confirm the save, reads the
// case again and keeps the typed words. The person saves again if needed.
it('reads the issue again after a status change without an answer, and sends it again only when asked', async () => {
  screen = await render(h(Case, { coordinator: true }));
  await tap('Change issue status');
  await tap('Resolved');
  await type('Reason for change', 'A final decision was issued.');
  port.rpc.mockResolvedValueOnce({ status: 502, error: { code: '42501' } });
  await tap('Save status');
  expect(rpcWrites()).toHaveLength(1);
  expect(refresh).toHaveBeenCalled();
  expect(screen.container.textContent).toContain(CASE_SAVES.status.en.unsure);
  expect(field('Reason for change').value).toBe('A final decision was issued.');
  expect(field('Reason for change').hasAttribute('readonly')).toBe(false);
  expect(() => find('Retry the change')).toThrow();
  await tap('Save status');
  expect(rpcWrites()).toHaveLength(2);
  expect(port.status).toBe('resolved');
  expect(changed).toHaveBeenCalledOnce();
});

it('refreshes open status and checklist panels after a sibling save, without losing drafts', async () => {
  screen = await render(h(Case, { both: true }));
  await tap('Change issue status');
  await tap('Active');
  await type('Reason for change', 'Reopen for worker follow-up.');
  expect(find('Save status').getAttribute('aria-disabled')).toBe('true');
  await tap('More issue tools');
  await tap('Stage checklists');
  expect(find('Review facts (required)')).toBeTruthy();
  await tap('Record formal outcome');
  await tap('Settled');
  await type('Outcome summary', 'The worker accepted the settlement.');
  await tap('I confirm the worker can see the outcome and summary');
  changed.mockResolvedValueOnce(null); // The sibling reads must not depend on a route render.
  port.rpc.mockImplementationOnce(async () => {
    port.status = 'resolved';
    port.checklistItem = 'Deliver settlement';
    return { status: 200, data: { caseId: 'case-a' } };
  });
  await tap('Save outcome');
  expect(screen.container.textContent).toContain('Current status: Resolved');
  expect(find('Save status').getAttribute('aria-disabled')).not.toBe('true');
  expect(find('Deliver settlement (required)')).toBeTruthy();
  expect((find('Reason for change') as HTMLTextAreaElement).value).toBe('Reopen for worker follow-up.');
  await tap('Save status');
  expect(port.status).toBe('active');
});

it('rereads open status and checklist panels when the issue route publishes an updated snapshot', async () => {
  screen = await render(h(Case, { both: true, snapshot: caseDetail }));
  await tap('Change issue status');
  await tap('More issue tools');
  await tap('Stage checklists');
  expect(screen.container.textContent).toContain('Current status: Active');
  expect(find('Review facts (required)')).toBeTruthy();
  port.status = 'resolved';
  port.checklistItem = 'Send the decision';
  await screen.rerender(h(Case, { both: true, snapshot: {
    ...caseDetail, item: { ...caseDetail.item, status: 'resolved', step: 'decision' },
  } }));
  expect(screen.container.textContent).toContain('Current status: Resolved');
  expect(find('Send the decision (required)')).toBeTruthy();
  expect(rpcWrites()).toEqual([]);
});

it('ignores the late receipt after a chapterless campaign lead changes organizations on the same issue', async () => {
  signIn('chapterless');
  screen = await render(h(Case, { coordinator: true }));
  await tap('Change issue status');
  await tap('Resolved');
  await type('Reason for change', 'Previous organization draft');
  let release!: (value: { status: number; data: { id: string } }) => void;
  port.rpc.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  await tap('Save status');
  leaveOrganization();
  await screen.rerender(h(Case, { coordinator: true }));
  await tap('Change issue status');
  await act(async () => release({ status: 200, data: { id: 'case-a' } }));
  expect((find('Reason for change') as HTMLTextAreaElement).value).toBe('');
  expect(changed).not.toHaveBeenCalled();
  expect(port.announcements).not.toContain('Issue change saved.');
});

async function prepareStatusChange() {
  screen = await render(h(Case, { coordinator: true }));
  await tap('Change issue status');
  await tap('Resolved');
  await type('Reason for change', 'The final decision was issued.');
}

it('keeps the draft editable when session proof is unavailable before dispatch', async () => {
  await prepareStatusChange();
  port.sessionUnavailable = true;
  await tap('Save status');
  expect(rpcWrites()).toEqual([]);
  expect(screen.container.textContent).toContain('Sign-in could not be verified.');
  expect((find('Reason for change') as HTMLTextAreaElement).value).toBe('The final decision was issued.');
  await type('Reason for change', 'Edited without losing the draft.');
  port.sessionUnavailable = false;
  await tap('Save status');
  expect(rpcWrites()).toEqual([['coordinator_update_case', expect.objectContaining({ p_reason: 'Edited without losing the draft.' })]]);
});

it('keeps recovery and the draft after a write when the post-dispatch session read is unavailable', async () => {
  await prepareStatusChange();
  port.rpc.mockImplementationOnce(async () => {
    port.sessionUnavailable = true;
    return { status: 200, data: { id: 'case-a' } };
  });
  await tap('Save status');
  expect(rpcWrites()).toHaveLength(1);
  expect(changed).not.toHaveBeenCalled();
  expect(screen.container.textContent).toContain('We could not confirm the change.');
  expect((find('Reason for change') as HTMLTextAreaElement).value).toBe('The final decision was issued.');
  // The case could not be read again, so nothing can be sent before that.
  expect(find('Save status').getAttribute('aria-disabled')).toBe('true');
  port.sessionUnavailable = false;
  await tap('Refresh and check');
  expect(rpcWrites()).toHaveLength(1);
  expect(screen.container.textContent).toContain(CASE_SAVES.status.en.unsure);
  expect((find('Reason for change') as HTMLTextAreaElement).value).toBe('The final decision was issued.');
  await tap('Save status');
  expect(port.status).toBe('resolved');
  expect(rpcWrites()).toHaveLength(2);
});

it('refuses to dispatch a staff issue write after a same-account replacement, before a route render', async () => {
  await prepareStatusChange();
  port.login = replacementLogin;
  await tap('Save status');
  expect(rpcWrites()).toHaveLength(0);
  expect(changed).not.toHaveBeenCalled();
});

it('drops a staff issue write acknowledgement when the same account changes login during the RPC', async () => {
  await prepareStatusChange();
  let finish!: (value: { status: number; data: { id: string } }) => void;
  port.rpc.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await tap('Save status');
  expect(rpcWrites()).toHaveLength(1);
  port.login = replacementLogin;
  await act(async () => finish({ status: 200, data: { id: 'case-a' } }));
  expect(changed).not.toHaveBeenCalled();
  expect(port.announcements).not.toContain('Issue change saved.');
  expect(screen.container.textContent).not.toContain('We could not confirm the change.');
  expect(() => find('Refresh and check')).toThrow();
});

it('keeps identity save feedback and refresh when the permission reread clears the editor', async () => {
  port.identityAllowed = true;
  screen = await render(h(Case));
  await tap('More issue tools');
  await tap('Issue identity');
  const rpc = port.rpc.getMockImplementation()!;
  let retired = false;
  port.rpc.mockImplementation(async (name, args) => {
    if (retired && name === 'get_grievance_identity_visibility') return { status: 403, error: { code: '42501' } };
    if (name !== 'set_grievance_identity_private') return rpc(name, args);
    retired = true;
    return { status: 200, data: { updated: true } };
  });
  changed.mockResolvedValueOnce(null);
  await tap('Hide identity from other committee members');
  expect(() => find('Hide identity from other committee members')).toThrow();
  expect(screen.container.textContent).not.toContain('Issue tools could not load.');
  expect(screen.container.textContent).toContain('The change was saved. Refresh the issue to see it.');
  await tap('Refresh and check');
  expect(refresh).toHaveBeenCalledOnce();
  expect(rpcWrites()).toEqual([['set_grievance_identity_private', { p_case: 'case-a', p_private: true }]]);
});

it('does not confirm an uncertain identity restore using a redacted reply', async () => {
  screen = await render(h(Case));
  const rpc = port.rpc.getMockImplementation()!;
  let canChange = true;
  port.rpc.mockImplementation(async (name, args) => {
    if (name === 'get_grievance_identity_visibility') return { status: 200, data: { private: true, canChange: canChange ? true : null } };
    if (name === 'set_grievance_identity_private') throw new Error('Lost receipt');
    return rpc(name, args);
  });
  await tap('More issue tools');
  await tap('Issue identity');
  await tap('Restore standard identity visibility');
  canChange = false;
  await tap('Refresh and check');
  expect(screen.container.textContent).toContain('We could not confirm the change.');
  expect(screen.container.textContent).not.toContain('Issue change saved.');
  expect(find('Refresh and check')).toBeTruthy();
  expect(() => find('Retry the change')).toThrow();
  expect(rpcWrites()).toHaveLength(1);
});

it('drops staff save feedback if the observed login changes during its route reread', async () => {
  await prepareStatusChange();
  let finish!: (value: MemberCaseDetail) => void;
  changed.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await tap('Save status');
  expect(changed).toHaveBeenCalledOnce();
  port.observedLogin = replacementLogin;
  await act(async () => finish(caseDetail));
  expect(port.announcements).not.toContain('Issue change saved.');
});

it('keeps stale feedback until this route reread publishes the same issue', async () => {
  await prepareStatusChange();
  const stale = 'The change was saved. Refresh the issue to see it.';
  changed.mockResolvedValueOnce(null);
  await tap('Save status');
  expect(screen.container.textContent).toContain(stale);
  refresh.mockResolvedValueOnce(null);
  await tap('Refresh and check');
  expect(screen.container.textContent).toContain(stale);

  let finish!: (value: null) => void;
  refresh.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await tap('Refresh and check');
  // A newer route read won; this exact read reports that it did not publish.
  await act(async () => finish(null));
  expect(screen.container.textContent).toContain(stale);

  refresh.mockResolvedValueOnce({ ...caseDetail, item: { ...caseDetail.item, id: 'case-b' } });
  await tap('Refresh and check');
  expect(screen.container.textContent).toContain(stale);

  await tap('Refresh and check');
  expect(screen.container.textContent).not.toContain(stale);
  expect(refresh).toHaveBeenCalledTimes(4);
  expect(rpcWrites()).toHaveLength(1);
});

it('shows what is stored after a lost answer and never calls it saved', async () => {
  await prepareStatusChange();
  port.rpc.mockImplementationOnce(async () => {
    port.status = 'resolved';
    throw new Error('Connection dropped after saving the status');
  });
  await tap('Save status');
  expect(screen.container.textContent).toContain('Current status: Resolved');
  expect([...screen.container.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent)).toContain(CASE_SAVES.status.en.unsure);
  expect(port.announcements).toContain(CASE_SAVES.status.en.unsure);
  expect(screen.container.textContent).not.toContain('Issue change saved.');
  expect(port.announcements).not.toContain('Issue change saved.');
  // What was typed stays until the person puts it away; there is nothing left to send.
  expect((find('Reason for change') as HTMLTextAreaElement).value).toBe('The final decision was issued.');
  expect(find('Save status').getAttribute('aria-disabled')).toBe('true');
  await tap('Discard pending change');
  expect((find('Reason for change') as HTMLTextAreaElement).value).toBe('');
  expect(screen.container.textContent).not.toContain(CASE_SAVES.status.en.unsure);
  expect(rpcWrites()).toHaveLength(1);
});

it.each([false, true])('confirms a remounted restriction only if the saved reason matches (%s)', async (matches) => {
  const reason = 'Pending issue restriction';
  screen = await render(h(Case, { coordinator: true }));
  await tap('Restrictions and access grants');
  await type('Reason for restriction', reason);
  port.rpc.mockRejectedValueOnce(new Error('Connection dropped while saving the restriction'));
  await tap('Restrict issue');
  expect(rpcWrites()).toHaveLength(1);

  await screen.unmount();
  port.restricted = true;
  port.restrictionReason = matches ? `  ${reason}  ` : 'A different saved restriction';
  screen = await render(h(Case, { coordinator: true }));
  await tap('Restrictions and access grants');
  await tap('Refresh and check');
  expect(rpcWrites()).toHaveLength(1);
  if (matches) {
    expect(screen.container.textContent).toContain('Issue change saved.');
    expect(() => find('Discard pending change')).toThrow();
    expect(find('Remove restriction')).toBeTruthy();
  } else {
    expect(screen.container.textContent).toContain('A different saved restriction');
    expect((find('Reason for restriction') as HTMLTextAreaElement).value).toBe(reason);
    expect(find('Save pending restriction reason').getAttribute('aria-disabled')).not.toBe('true');
    expect(find('Discard pending change')).toBeTruthy();
  }
});

it.each(['absent', 'ambiguous', 'lookup unavailable'])('revokes an existing grant when the grantee is %s, without exposing identifiers', async (kind) => {
  const grantee = '33333333-3333-4333-8333-333333333333';
  const grant = '44444444-4444-4444-8444-444444444444';
  port.restricted = true;
  port.grants = [
    { id: grant, grantee_user_id: grantee, granted_at: '2026-12-10T19:00:00Z' },
    { id: 'grant-mine', grantee_user_id: 'officer-a', granted_at: '2026-12-11T19:00:00Z' },
  ];
  if (kind === 'lookup unavailable') port.rpc.mockResolvedValueOnce({ status: 403, error: { code: '42501' } });
  if (kind === 'ambiguous') {
    port.candidates = [
      { userId: grantee, fullName: 'Pat Example', roles: ['coordinator'] },
      { userId: 'other-coordinator', fullName: 'Pat Ex\uFE00ample', roles: ['coordinator'] },
    ];
  }
  screen = await render(h(Case, { coordinator: true }));
  await tap('Restrictions and access grants');
  expect(screen.container.textContent).not.toContain(grantee);
  expect(screen.container.textContent).not.toContain(grant);
  expect(() => find(/^Pat Ex/)).toThrow();
  const self = find(/^Revoke access: Worker.*Dec 11/);
  expect(self.getAttribute('aria-disabled')).toBe('true');
  await press(self);
  expect(() => find(/^Confirm removal of access:/)).toThrow();
  await tap(/^Revoke access: Worker.*Dec 10/);
  await tap(/^Confirm removal of access: Worker.*Dec 10/);
  expect(rpcWrites()).toEqual([['casework_revoke_access', { p_grant_id: grant }]]);
  expect(port.grants.map((row) => row.id)).toEqual(['grant-mine']);
});

const firstGrant = {
  id: '44444444-4444-4444-8444-444444444444',
  grantee_user_id: '33333333-3333-4333-8333-333333333333',
  granted_by: '11111111-1111-4111-8111-111111111111',
  granted_at: '2026-12-10T19:00:05Z',
  reason: 'Cover intake',
};
const secondGrant = {
  ...firstGrant,
  id: '55555555-5555-4555-8555-555555555555',
  grantee_user_id: '66666666-6666-4666-8666-666666666666',
};

async function openAccess(id = 'case-a') {
  screen = await render(h(Case, { id, coordinator: true }));
  await tap(port.language === 'es' ? 'Restricciones y permisos de acceso' : 'Restrictions and access grants');
}

function deferCandidates() {
  let finish!: (result: { data: CaseAssignmentCandidate[]; status: number }) => void;
  port.rpc.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  return (data: CaseAssignmentCandidate[]) => act(async () => finish({ data, status: 200 }));
}

it.each(['en', 'es'] satisfies Array<'en' | 'es'>)('retries failed candidates by button and on reopen while grants remain usable (%s)', async (language) => {
  port.language = language;
  port.restricted = true;
  port.grants = [firstGrant];
  const rpc = port.rpc.getMockImplementation()!;
  let lookups = 0;
  port.rpc.mockImplementation(async (name, args) => {
    if (name !== 'list_member_case_assignment_candidates') return rpc(name, args);
    lookups += 1;
    if (lookups === 1 || lookups === 3) return { status: 502, error: { code: 'gateway' } };
    return { status: 200, data: [{ userId: 'coordinator-b', fullName: 'Pat Example', roles: ['coordinator'] }] };
  });
  const retry = language === 'en' ? 'Retry loading campaign leads' : 'Volver a cargar la lista de líderes de campaña';
  const panel = language === 'en' ? 'Restrictions and access grants' : 'Restricciones y permisos de acceso';
  const reason = language === 'en' ? 'Reason for granting access' : 'Motivo para dar acceso';
  const revoke = language === 'en' ? /^Revoke access:/ : /^Retirar acceso:/;
  const confirm = language === 'en' ? /^Confirm removal of access:/ : /^Confirmar la retirada de acceso:/;
  await openAccess();
  await tap(revoke);
  expect(find(confirm).getAttribute('aria-disabled')).not.toBe('true');
  await tap(retry);
  expect(find('Pat Example')).toBeTruthy();
  await type(reason, 'Cover the hearing');

  await tap(panel);
  await tap(panel);
  expect(find(retry)).toBeTruthy();
  expect(find(confirm).getAttribute('aria-disabled')).not.toBe('true');
  await tap(panel);
  await tap(panel);
  expect(lookups).toBe(4);
  expect(() => find(retry)).toThrow();
  expect((find(reason) as HTMLTextAreaElement).value).toBe('Cover the hearing');
  await tap(confirm);
  expect(rpcWrites()).toEqual([['casework_revoke_access', { p_grant_id: firstGrant.id }]]);
});

it('shows the same identifying details for each unnamed grant in its row and confirmation, and revokes each grant separately', async () => {
  const other = {
    ...secondGrant, granted_at: '2026-12-10T19:00:38Z', granted_by: '22222222-2222-4222-8222-222222222222',
    reason: `Cover appeal ${secondGrant.grantee_user_id}`,
  };
  port.restricted = true;
  port.caseZone = 'America/Chicago';
  port.grants = [firstGrant, other];
  port.grantors = [{ id: firstGrant.granted_by, full_name: 'Ana Example' }, { id: other.granted_by, full_name: 'Luis Example' }];
  await openAccess();
  const details = [
    /11:00:05 AM PST \/ Dec 10, 2026, 1:00:05 PM CST · Granted by: Ana Example · Reason: Cover intake$/,
    /11:00:38 AM PST \/ Dec 10, 2026, 1:00:38 PM CST · Granted by: Luis Example · Reason: Cover appeal \[ID hidden\]$/,
  ];
  for (const [index, label] of details.entries()) {
    await tap(new RegExp(`^Revoke access: Worker.*${label.source}`));
    const confirm = new RegExp(`^Confirm removal of access: Worker.*${label.source}`);
    expect(find(confirm).getAttribute('aria-disabled')).not.toBe('true');
    expect(screen.container.innerHTML).not.toMatch(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/i);
    await tap(confirm);
    expect(rpcWrites()[index]).toEqual(['casework_revoke_access', { p_grant_id: [firstGrant, other][index]!.id }]);
  }
  expect(port.grants).toHaveLength(0);
});

const collisionScenarios: Array<['en' | 'es', boolean]> = [['en', false], ['es', true]];
it.each(collisionScenarios)('blocks confirmation for visually identical grant labels (%s, self grant: %s)', async (language, self) => {
  port.language = language;
  port.restricted = true;
  port.grants = [
    firstGrant,
    { ...secondGrant, grantee_user_id: self ? 'officer-a' : secondGrant.grantee_user_id, reason: 'Ｃover \u200B intake' },
  ];
  await openAccess();
  await tap(language === 'en' ? /^Revoke access: .*Cover intake$/ : /^Retirar acceso: .*Cover intake$/);
  const confirm = find(language === 'en' ? /^Confirm removal of access:/ : /^Confirmar la retirada de acceso:/);
  const explanation = language === 'en'
    ? 'Grants with the same details cannot be safely distinguished on mobile.'
    : 'No se pueden distinguir de forma segura en el móvil los permisos con los mismos datos.';
  expect(confirm.getAttribute('aria-disabled')).toBe('true');
  expect(confirm.getAttribute('aria-description')).toBe(explanation);
  expect(screen.container.textContent).toContain(explanation);
  await press(confirm);
  expect(rpcWrites()).toEqual([]);
});

it('requires a fresh selection after an unconfirmed revocation and blocks a new collision', async () => {
  port.restricted = true;
  port.grants = [firstGrant];
  await openAccess();
  await tap(/^Revoke access: Worker/);
  port.rpc.mockRejectedValueOnce(new Error('Connection dropped while revoking the grant'));
  await tap(/^Confirm removal of access:/);
  port.grants.push(secondGrant);
  await tap('Refresh and check');
  expect(() => find('Retry the change')).toThrow();
  expect(screen.container.textContent).toContain('select the grant again to retry.');
  await tap('Discard pending change');
  await tap(/^Revoke access: Worker/);
  expect(find(/^Confirm removal of access:/).getAttribute('aria-disabled')).toBe('true');
  await tap(/^Confirm removal of access:/);
  expect(rpcWrites()).toEqual([['casework_revoke_access', { p_grant_id: firstGrant.id }]]);
});

it('revokes and rereads grants even when every candidate lookup stays pending', async () => {
  port.restricted = true;
  port.grants = [firstGrant];
  const rpc = port.rpc.getMockImplementation()!;
  port.rpc.mockImplementation((name, args) => name === 'list_member_case_assignment_candidates' ? new Promise(() => {}) : rpc(name, args));
  await openAccess();
  expect(screen.container.textContent).toContain('Loading campaign leads for new grants');
  await tap(/^Revoke access: Worker.*Cover intake$/);
  await tap(/^Confirm removal of access: Worker.*Cover intake$/);
  expect(rpcWrites()).toEqual([['casework_revoke_access', { p_grant_id: firstGrant.id }]]);
  expect(screen.container.textContent).toContain('No active grants.');
  expect(screen.container.textContent).toContain('Issue change saved.');
});

it('enriches the open confirmation and rechecks ambiguity when candidates arrive in the same scope', async () => {
  port.restricted = true;
  port.grants = [firstGrant, { ...secondGrant, reason: 'Cove\u200Br  intake' }];
  const finish = deferCandidates();
  await openAccess();
  await tap(/^Revoke access: Worker.*Cover intake$/);
  expect(find(/^Confirm removal of access: Worker.*Cover intake$/).getAttribute('aria-disabled')).toBe('true');
  await finish([{ userId: firstGrant.grantee_user_id, fullName: 'Pat Example', roles: ['coordinator'] }]);
  expect(find(/^Revoke access: Pat Example · Campaign lead.*Cover intake$/)).toBeTruthy();
  expect(find(/^Confirm removal of access: Pat Example · Campaign lead.*Cover intake$/).getAttribute('aria-disabled')).not.toBe('true');
  expect(rpcWrites()).toEqual([]);
});

it.each(['case', 'login'])('ignores late candidate names after the %s changes', async (boundary) => {
  port.restricted = true;
  port.grants = [firstGrant];
  const finish = deferCandidates();
  await openAccess();
  if (boundary === 'case') {
    await screen.rerender(h(Case, { id: 'case-b', coordinator: true }));
    await tap('Restrictions and access grants');
  } else {
    // A same-account replacement before the provider's next render.
    port.login = replacementLogin;
  }
  await finish([{ userId: firstGrant.grantee_user_id, fullName: 'Old scope name', roles: ['coordinator'] }]);
  expect(find(/^Revoke access: Worker/)).toBeTruthy();
  expect(screen.container.textContent).not.toContain('Old scope name');
});

// #15200: restricting, lifting a
// restriction and granting access are grievance coordinator actions.
const stewardAccessCases: Array<['en' | 'es', boolean, string, string[], string]> = [
  ['en', false, 'Standard access', ['Restrict issue'], 'Only the campaign lead can change who sees this issue.'],
  ['en', true, 'Restricted access', ['Remove restriction', 'Grant access', 'Revoke access'], 'Only the campaign lead can change who sees this issue.'],
  ['es', true, 'Acceso restringido', ['Quitar restricción', 'Dar acceso', 'Retirar acceso'], 'Solo quien sea líder de campaña puede cambiar quién ve este asunto.'],
];
it.each(stewardAccessCases)('shows the issue committee member the access controls disabled with the reason (%s, restricted %s)', async (language, restricted, state, controls, reason) => {
  port.language = language;
  port.restricted = restricted;
  screen = await render(h(() => { useCaseDraftOwner('case-a'); return h(StewardCaseAccessLimits, { caseID: 'case-a', onChanged: changed, onRefresh: refresh }); }));
  await tap(language === 'en' ? 'Restrictions and access grants' : 'Restricciones y permisos de acceso');
  expect(screen.container.textContent).toContain(state);
  expect(screen.container.textContent).toContain(reason);
  for (const name of controls) {
    const control = find(name);
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(control.getAttribute('aria-description')).toBe(reason);
    await press(control);
  }
  expect(rpcWrites()).toHaveLength(0);
});

it('says the server\'s coordinator-only refusal and keeps the typed reason', async () => {
  screen = await render(h(Case, { coordinator: true }));
  await tap('Restrictions and access grants');
  await type('Reason for restriction', 'Sensitive witness statements');
  port.rpc.mockResolvedValueOnce({ status: 403, error: { code: '42501', message: 'only the grievance coordinator can change who sees this case', details: 'casework_access_coordinator_only' } });
  await tap('Restrict issue');
  expect(rpcWrites()).toHaveLength(1);
  expect(screen.container.textContent).toContain('Only the campaign lead can change who sees this issue.');
  expect((find('Reason for restriction') as HTMLTextAreaElement).value).toBe('Sensitive witness statements');
});
const everywhere: ['ios' | 'android', 'en' | 'es'][] = [['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']];
const moments: ('before the press' | 'in the last moment')[] = ['before the press', 'in the last moment'];
type Answer = 'a colleague comes first' | 'access ends' | 'stored, answer lost' | 'lost before it is stored' | 'old database';
const plain = (text: string | null) => (text ?? '').replace(/[\u00a0\u202f]/gu, ' ');

const RESTRICTION_WORDS = {
  en: { open: 'Restrictions and access grants', reason: 'Reason for restriction', restrict: 'Restrict issue', replace: 'Replace the saved reason', lift: 'Remove restriction', drop: 'Discard my reason', saved: 'Issue change saved.', check: 'Refresh and check', again: 'Retry the change',
    changed: 'This issue is already restricted, so your reason was not saved. Saved reason: A colleague’s reason. Your reason is still here. Press again to replace the saved one.',
    notLifted: 'The restriction was changed after you opened this page, so it was not removed. Saved reason: A colleague’s reason. Press again to remove it.',
    unsure: 'We couldn’t confirm that your change to the restriction was saved. Saved reason: A colleague’s reason.', gone: 'The issue or item is no longer available to you.',
    removed: 'The restriction was removed after you opened this page, so your reason was not saved. The issue has standard access now.' },
  es: { open: 'Restricciones y permisos de acceso', reason: 'Motivo de la restricción', restrict: 'Restringir asunto', replace: 'Reemplazar el motivo guardado', lift: 'Quitar restricción', drop: 'Descartar mi motivo', saved: 'Se guardó el cambio del asunto.', check: 'Actualizar y comprobar', again: 'Volver a intentar el cambio',
    changed: 'Este asunto ya está restringido, así que no se guardó tu motivo. Motivo guardado: A colleague’s reason. Tu motivo sigue aquí. Vuelve a pulsar para reemplazar el guardado.',
    notLifted: 'La restricción cambió después de que abriste esta página, así que no se quitó. Motivo guardado: A colleague’s reason. Vuelve a pulsar para quitarla.',
    unsure: 'No pudimos confirmar si se guardó tu cambio de la restricción. Motivo guardado: A colleague’s reason.', gone: 'El asunto o elemento ya no está disponible para ti.',
    removed: 'La restricción se quitó después de que abriste esta página, así que no se guardó tu motivo. Ahora el asunto tiene acceso estándar.' },
};
describe.each(everywhere)('a restriction saved over the one the page showed, on %s in %s', (platform, language) => {
  const words = RESTRICTION_WORDS[language];
  const MINE = 'My own typed reason';
  let answers: Answer[] = [];
  let sent: Record<string, unknown>[] = [];
  const store = (restricted: boolean, reason: string | null, at: string | null) => Object.assign(port, { restricted, restrictionReason: reason, restrictedAt: at });
  const colleague = () => { store(true, 'A colleague’s reason.', '2026-12-24T15:01:00.123456+00:00'); };
  const shown = () => screen.container.textContent ?? '';
  const open = async () => { screen = await render(h(Case, { coordinator: true })); await tap(words.open); };
  const fill = async () => { await open(); await type(words.reason, MINE); };
  beforeEach(() => {
    setPlatform(platform); port.language = language;
    answers = []; sent = [];
    port.rpc.mockImplementation(async (name, args) => {
      if (name !== 'casework_set_restriction') return { status: 200, data: name === 'list_member_case_assignment_candidates' ? [] : null };
      sent.push(args);
      const answer = answers.shift();
      if (answer === 'old database' && 'p_expected_restricted_at' in args) return { status: 404, error: { code: 'PGRST202', message: 'no function' } };
      if (answer === 'lost before it is stored') return { status: 502, error: { code: '', message: 'gateway' } };
      if (answer === 'a colleague comes first') colleague();
      if (answer === 'access ends') { colleague(); port.caseGone = true; }
      if ('p_expected_restricted_at' in args && args.p_expected_restricted_at !== port.restrictedAt) return { status: 409, error: { code: 'PT409', message: 'restriction changed', details: 'case_restriction_changed' } };
      store(args.p_restricted === true, args.p_restricted ? String(args.p_reason) : null, args.p_restricted ? '2026-12-24T15:09:00.123456+00:00' : null);
      return answer === 'stored, answer lost' ? { status: 502, error: { code: '', message: 'gateway' } } : { status: 200, data: { id: 'case-a' } };
    });
  });

  it('names what the page showed: none, then the moment it was set', async () => {
    await fill(); await tap(words.restrict);
    expect(shown()).toContain(words.saved);
    await tap(words.lift);
    expect(sent).toEqual([
      { p_case_id: 'case-a', p_restricted: true, p_reason: MINE, p_expected_restricted_at: null },
      { p_case_id: 'case-a', p_restricted: false, p_reason: '', p_expected_restricted_at: '2026-12-24T15:09:00.123456+00:00' },
    ]);
    expect(port.restricted).toBe(false);
  });

  it('uses the form without a version where the database does not know the other', async () => {
    answers = ['old database'];
    await fill(); await tap(words.restrict);
    expect(sent.map((args) => 'p_expected_restricted_at' in args)).toEqual([true, false]);
    expect(port.restrictionReason).toBe(MINE);
  });

  it.each(moments)('keeps the reason a colleague saved %s and the typed one, and replaces it only on a new press', async (moment) => {
    await fill();
    if (moment === 'before the press') colleague(); else answers = ['a colleague comes first'];
    await tap(words.restrict);
    expect(port.restrictionReason).toBe('A colleague’s reason.');
    expect(sent).toHaveLength(moment === 'before the press' ? 0 : 1);
    expect(shown()).toContain(words.changed); expect(port.announcements).toContain(words.changed);
    expect(field(words.reason).value).toBe(MINE); expect(field(words.reason).hasAttribute('readonly')).toBe(false);
    expect(() => find(words.lift)).toThrow();
    await tap(words.replace);
    expect(port.restrictionReason).toBe(MINE);
    expect(sent.at(-1)).toMatchObject({ p_restricted: true, p_expected_restricted_at: '2026-12-24T15:01:00.123456+00:00' });
    expect(shown()).toContain(words.saved);
  });

  it('keeps the field while the typed reason is written anew, and gives it up only when asked', async () => {
    await fill(); colleague(); await tap(words.restrict);
    await type(words.reason, '');
    expect(field(words.reason).value).toBe('');
    expect(find(words.replace).getAttribute('aria-disabled')).toBe('true');
    await tap(words.drop);
    expect(() => field(words.reason)).toThrow();
    expect(find(words.lift)).toBeTruthy();
    expect(shown()).not.toContain(words.changed);
    expect(port.restrictionReason).toBe('A colleague’s reason.');
  });

  it.each(moments)('does not lift the restriction a colleague set anew %s before it was shown', async (moment) => {
    store(true, 'The first reason', '2026-12-24T14:00:00.5+00:00');
    await open();
    if (moment === 'before the press') colleague(); else answers = ['a colleague comes first'];
    await tap(words.lift);
    expect(port.restricted).toBe(true);
    expect(shown()).toContain(words.notLifted); expect(port.announcements).toContain(words.notLifted);
    await tap(words.lift);
    expect(port.restricted).toBe(false);
    expect(shown()).toContain(words.saved);
  });

  it('says so when the restriction was lifted while a reason was typed to replace it', async () => {
    await fill(); colleague(); await tap(words.restrict);
    store(false, null, null);
    await tap(words.replace);
    expect(sent).toHaveLength(0);
    expect(shown()).toContain(words.removed);
    expect(field(words.reason).value).toBe(MINE);
    await tap(words.restrict);
    expect(port.restrictionReason).toBe(MINE);
  });

  it('counts the same restriction, and one that is lifted already, as saved', async () => {
    await fill(); store(true, MINE, '2026-12-24T15:01:00.5+00:00');
    await tap(words.restrict);
    expect(shown()).toContain(words.saved);
    store(false, null, null);
    await tap(words.lift);
    expect(sent).toHaveLength(0);
    expect(shown()).toContain(words.saved); expect(find(words.restrict)).toBeTruthy();
  });

  it('never denies a press without an answer when a colleague restricted the issue meanwhile', async () => {
    answers = ['lost before it is stored'];
    await fill(); await tap(words.restrict);
    colleague();
    await tap(words.check); await tap(words.again);
    expect(sent).toHaveLength(1);
    expect(shown()).toContain(words.unsure); expect(shown()).not.toContain(words.changed);
    await tap(words.replace);
    expect(port.restrictionReason).toBe(MINE);
  });

  it.each(moments)('tells who may no longer open the issue neither the reason nor that it is restricted, %s', async (moment) => {
    await fill();
    if (moment === 'before the press') { colleague(); port.caseGone = true; } else answers = ['access ends'];
    await tap(words.restrict);
    expect(shown()).toContain(words.gone); expect(port.announcements.at(-1)).toContain(words.gone);
    for (const text of ['A colleague’s reason.', words.replace, words.lift]) expect(`${shown()} ${port.announcements.join(' ')}`).not.toContain(text);
    expect(refresh).toHaveBeenCalled();
  });
});

// Record 15869: the outcome form empties and grows by a line when it is saved,
// and "Case change saved." stood below the visible part of the phone.
describe.each<'ios' | 'android'>(['ios', 'android'])('what became of an issue tool on %s', (os) => {
  const bringIntoView = vi.fn<KeyboardReveal['bringIntoView']>();
  const page: KeyboardReveal = { reveal: () => undefined, release: () => undefined, bringIntoView };
  const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, OUTCOME_LAYOUT_MS + 40); }); });
  const words = {
    en: { tool: 'Record formal outcome', pick: 'Settled', summary: 'Outcome summary', confirm: 'I confirm the worker can see the outcome and summary', save: 'Save outcome', saved: 'Issue change saved.', unsure: 'We could not confirm the change.' },
    es: { tool: 'Registrar el resultado formal', pick: 'Resuelto por acuerdo', summary: 'Resumen del resultado', confirm: 'Confirmo que la persona afiliada puede ver el resultado y el resumen', save: 'Guardar resultado', saved: 'Se guardó el cambio del asunto.', unsure: 'No pudimos confirmar el cambio.' },
  };
  // The stand-in's views are the page's own elements.
  const shown = () => {
    const view: unknown = bringIntoView.mock.calls[0]?.[0];
    return view instanceof HTMLElement ? view.textContent : null;
  };
  async function fill(language: 'en' | 'es', outer?: string) {
    port.language = language;
    const tools = h(Case, { coordinator: true });
    screen = await render(h(RevealContext.Provider, { value: page }, outer ? h(CaseToolDisclosure, { caseID: 'case-1', part: 'outer', label: outer, children: tools }) : tools));
    if (outer) await tap(outer);
    await tap(words[language].tool);
    await tap(words[language].pick);
    await type(words[language].summary, 'Agreed, with back pay.');
    await tap(words[language].confirm);
    await settle();
    expect(bringIntoView).not.toHaveBeenCalled();
  }
  beforeEach(() => { setPlatform(os); bringIntoView.mockReset(); });

  it.each([false, true])('distinguishes the field held at Save from a new field (moved: %s)', async (moved) => {
    await fill('en');
    let focus = 'summary';
    Object.assign(TextInput, { State: { currentlyFocusedInput: () => focus } });
    try {
      let answer!: () => void;
      port.rpc.mockImplementationOnce(() => new Promise((resolve) => {
        answer = () => resolve({ status: 200, data: { caseId: 'case-a' } });
      }));
      await tap('Save outcome');
      if (moved) focus = 'another field';
      await act(async () => { answer(); });
      await settle();
      expect(screen.container.textContent).toContain(words.en.saved);
      expect(bringIntoView).toHaveBeenCalledTimes(moved ? 0 : 1);
    } finally {
      Reflect.deleteProperty(TextInput, 'State');
    }
  });

  // Nothing is sent, so there is no wait in which the field held at the press could be noted.
  it('shows that an earlier save is confirmed while a newer field is still held', async () => {
    await fill('en');
    let focus = 'summary';
    Object.assign(TextInput, { State: { currentlyFocusedInput: () => focus } });
    try {
      port.rpc.mockImplementationOnce(async (_name, args) => {
        port.outcome = { outcome: String(args.p_outcome), summary: String(args.p_summary), recorded_by: 'officer-a', updated_at: '2026-12-24T15:00:00Z' };
        port.status = 'resolved';
        throw new Error('connection dropped after save');
      });
      await tap('Save outcome');
      await screen.unmount();
      screen = await render(h(RevealContext.Provider, { value: page }, h(Case, { coordinator: true })));
      await tap('Record formal outcome');
      await tap('Refresh and check');
      await settle();
      bringIntoView.mockReset();
      focus = 'another field';
      await tap('Retry recording outcome');
      await settle();
      expect(screen.container.textContent).toContain(words.en.saved);
      expect(bringIntoView).toHaveBeenCalledOnce();
    } finally {
      Reflect.deleteProperty(TextInput, 'State');
    }
  });

  it.each<'en' | 'es'>(['en', 'es'])('brings the saved outcome into view once (%s)', async (language) => {
    await fill(language);
    await tap(words[language].save);
    await settle();
    expect(bringIntoView).toHaveBeenCalledOnce();
    expect(shown()).toBe(words[language].saved);
  });

  it.each<'en' | 'es'>(['en', 'es'])('brings a change it could not confirm into view (%s)', async (language) => {
    await fill(language);
    port.rpc.mockRejectedValueOnce(new Error('Connection dropped while saving the outcome'));
    await tap(words[language].save);
    await settle();
    expect(bringIntoView).toHaveBeenCalledOnce();
    expect(shown()).toContain(words[language].unsure);
  });

  it('does the same for a changed issue status', async () => {
    screen = await render(h(RevealContext.Provider, { value: page }, h(Case, { coordinator: true })));
    await tap('Change issue status');
    await tap('Resolved');
    await type('Reason for change', 'The final decision was issued.');
    await tap('Save status');
    await settle();
    expect(bringIntoView).toHaveBeenCalledOnce();
    expect(shown()).toBe('Issue change saved.');
  });

  it.each([
    ['the tool', undefined, 'Record formal outcome'],
    ['the tool around it', 'All tools', 'All tools'],
  ])('leaves the page alone when %s was folded while it saved, and shows the line when it is opened', async (_name, outer, folds) => {
    await fill('en', outer);
    let answer: (value: { status: number; data: unknown }) => void = () => undefined;
    port.rpc.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await tap('Save outcome');
    await tap(folds);
    await act(async () => { answer({ status: 200, data: { caseId: 'case-a' } }); await Promise.resolve(); });
    await settle();
    expect(bringIntoView).not.toHaveBeenCalled();
    await tap(folds);
    await settle();
    expect(bringIntoView).toHaveBeenCalledOnce();
    expect(shown()).toBe('Issue change saved.');
  });
});

// #16058: an outcome a colleague recorded meanwhile is shown, and never replaced unseen.
// The stand-in keeps the rule of 20261221067245, and can be a database that does not know it yet.
const OUTCOME_WORDS = {
  en: { open: 'Record formal outcome', summary: 'Outcome summary', denied: 'Denied', save: 'Save outcome', saved: 'Issue change saved.',
    confirm: 'I confirm the worker can see the outcome and summary', check: 'Refresh and check', again: 'Retry the change', retry: 'Retry recording outcome',
    line: 'Settled. Recorded by Ada Reyes, Dec 24, 2026, 7:00 AM PST.', unnamed: 'Settled. Recorded by another campaign lead, Dec 24, 2026, 7:00 AM PST.',
    own: 'Settled. Recorded by you, Dec 24, 2026, 7:00 AM PST.', nobody: 'Settled. Dec 24, 2026, 7:00 AM PST.' },
  es: { open: 'Registrar el resultado formal', summary: 'Resumen del resultado', denied: 'Denegado', save: 'Guardar resultado', saved: 'Se guardó el cambio del asunto.',
    confirm: 'Confirmo que la persona afiliada puede ver el resultado y el resumen', check: 'Actualizar y comprobar', again: 'Volver a intentar el cambio', retry: 'Volver a intentar registrar el resultado',
    line: 'Resuelto por acuerdo. Registrado por Ada Reyes, 24 dic 2026, 7:00 a. m. PST.', unnamed: 'Resuelto por acuerdo. Registrado por otra persona con el rol de líder de campaña, 24 dic 2026, 7:00 a. m. PST.',
    own: 'Resuelto por acuerdo. Registrado por ti, 24 dic 2026, 7:00 a. m. PST.', nobody: 'Resuelto por acuerdo. 24 dic 2026, 7:00 a. m. PST.' },
};
const THEIRS = { outcome: 'settled', summary: 'Back pay restored.', recorded_by: 'ada', updated_at: '2026-12-24T15:00:00.123456+00:00' };
const MINE = 'Denied at step 1.';
const CHANGED = { en: coordinatorOutcomeCatalogue.en['coordinatorOutcome.changed'], es: coordinatorOutcomeCatalogue.es['coordinatorOutcome.changed'] };
// After a press without an answer: it may have been stored and then replaced, so it is never denied.
const UNSURE = { en: coordinatorOutcomeCatalogue.en['coordinatorOutcome.unconfirmed'], es: coordinatorOutcomeCatalogue.es['coordinatorOutcome.unconfirmed'] };
const CANNOT_SAY = { en: closingNoticeText('en', null), es: closingNoticeText('es', null) };
const sides = [['ios', 'en', true], ['android', 'es', true], ['android', 'en', false], ['ios', 'es', false]] satisfies ['ios' | 'android', 'en' | 'es', boolean][];

describe.each(sides)('an issue outcome on %s in %s (version known to the database: %s)', (platform, language, known) => {
  const words = OUTCOME_WORDS[language];
  const versions: unknown[] = [];
  let answers: ('lost before it is stored' | 'stored, answer lost')[];
  const theirs = () => { port.outcome = { ...THEIRS }; port.status = 'resolved'; port.version = THEIRS.updated_at; };
  const stored = () => port.outcome && [port.outcome.recorded_by, port.outcome.summary];
  const fill = async () => {
    screen = await render(h(Case, { coordinator: true }));
    await tap(words.open);
    await tap(words.denied); await type(words.summary, MINE); await tap(words.confirm);
  };
  beforeEach(() => {
    setPlatform(platform); port.language = language; port.grantors = [{ id: 'ada', full_name: 'Ada Reyes' }];
    versions.length = 0; answers = [];
    port.rpc.mockImplementation(async (name, args) => {
      if (name !== 'coordinator_record_case_outcome') return { data: null, status: 200 };
      if ('p_expected_updated_at' in args && !known) return { error: { code: 'PGRST202', message: 'Could not find the function' }, status: 404 };
      versions.push(args.p_expected_updated_at);
      const answer = answers.shift();
      if (answer === 'lost before it is stored') return { error: { code: '', message: 'gateway' }, status: 502 };
      if (known && args.p_expected_updated_at !== port.version) return { error: { code: 'PT409', message: 'case changed' }, status: 409 };
      port.version = '2026-12-24T15:05:00.5+00:00'; port.status = 'resolved';
      port.outcome = { outcome: String(args.p_outcome), summary: String(args.p_summary), recorded_by: 'officer-a', updated_at: port.version };
      return answer ? { error: { code: '', message: 'gateway' }, status: 502 } : { data: { caseId: 'case-a' }, status: 200 };
    });
  });
  const shownAndAskedAgain = (unanswered: boolean) => {
    const [said, never] = unanswered ? [UNSURE[language], CHANGED[language]] : [CHANGED[language], UNSURE[language]];
    expect(stored()).toEqual(['ada', THEIRS.summary]);
    expect(screen.container.textContent).toContain(said);
    expect(port.announcements).toContain(said);
    expect(port.announcements).not.toContain(never);
    // The rest of the case is read again too.
    expect(refresh).toHaveBeenCalled();
    expect(screen.container.textContent).toContain(words.line);
    expect(screen.container.textContent).toContain(THEIRS.summary);
    expect(field(words.summary).value).toBe(MINE);
    expect(field(words.summary).hasAttribute('readonly')).toBe(false);
    // The earlier confirmation does not cover the outcome that is shown now.
    expect(find(words.save).getAttribute('aria-disabled')).toBe('true');
  };

  it('shows a colleague’s outcome and replaces it only after a new confirmation', async () => {
    await fill();
    theirs();
    await tap(words.save);
    shownAndAskedAgain(false);
    await tap(words.confirm); await tap(words.save);
    expect(stored()).toEqual(['officer-a', MINE]);
    expect(versions.at(-1)).toBe(known ? THEIRS.updated_at : undefined);
    expect(screen.container.textContent).toContain(words.saved);
  });

  const presses: (typeof answers)[number][] = ['lost before it is stored', 'stored, answer lost'];
  it.each(presses)('does the same when an earlier press got no answer, and never denies it (%s)', async (press) => {
    answers = [press];
    await fill();
    await tap(words.save);
    theirs();
    await tap(words.check);
    expect(screen.container.textContent).toContain(words.line);
    refresh.mockClear();
    await tap(words.again);
    shownAndAskedAgain(true);
  });

  it.each(presses)('does the same after the screen was left in between (%s)', async (press) => {
    answers = [press];
    await fill();
    await tap(words.save);
    theirs();
    await screen.unmount();
    screen = await render(h(Case, { coordinator: true }));
    await tap(words.open);
    await tap(words.check);
    refresh.mockClear();
    await tap(words.retry);
    shownAndAskedAgain(true);
  });

  // Which outcome is stored decides, not who recorded it.
  const saveUnansweredAndComeBack = async (meanwhile: () => void) => {
    await tap(words.denied); await type(words.summary, MINE); await tap(words.confirm);
    await tap(words.save);
    meanwhile();
    await screen.unmount();
    screen = await render(h(Case, { coordinator: true }));
    await tap(words.open);
    await tap(words.check);
    await tap(words.retry);
  };

  it('asks again before it replaces another outcome of the same person, recorded on another device', async () => {
    answers = ['lost before it is stored'];
    screen = await render(h(Case, { coordinator: true }));
    await tap(words.open);
    await saveUnansweredAndComeBack(() => { theirs(); port.outcome = { ...THEIRS, recorded_by: 'officer-a' }; });
    expect(stored()).toEqual(['officer-a', THEIRS.summary]);
    expect(screen.container.textContent).toContain(words.own);
    expect(field(words.summary).value).toBe(MINE);
    expect(find(words.save).getAttribute('aria-disabled')).toBe('true');
    await tap(words.confirm); await tap(words.save);
    expect(stored()).toEqual(['officer-a', MINE]);
  });

  it('does not ask twice about a colleague’s outcome that the confirmation was given over', async () => {
    answers = ['lost before it is stored'];
    theirs();
    screen = await render(h(Case, { coordinator: true }));
    await tap(words.open);
    expect(screen.container.textContent).toContain(words.line);
    await saveUnansweredAndComeBack(() => undefined);
    expect(stored()).toEqual(['officer-a', MINE]);
    expect(screen.container.textContent).toContain(words.saved);
  });

  it('calls the person’s own outcome saved when the unanswered press had stored it, and sends it once', async () => {
    answers = ['stored, answer lost'];
    await fill();
    await tap(words.save);
    await tap(words.check);
    expect(screen.container.textContent).toContain(words.saved);
    // Nobody knows who was told: the answer that said it was lost.
    expect(screen.container.textContent).toContain(CANNOT_SAY[language]);
    expect(screen.container.textContent).not.toContain(CHANGED[language]);
    expect(versions).toHaveLength(1);
  });

  // The page reads the case again by itself, too: a confirmation given before does not cover what came up.
  it('asks for the confirmation again when a colleague’s outcome comes up by itself', async () => {
    await fill();
    theirs();
    await screen.rerender(h(Case, { coordinator: true, snapshot: { ...caseDetail } }));
    await vi.waitFor(() => expect(screen.container.textContent).toContain(words.line));
    expect(field(words.summary).value).toBe(MINE);
    expect(find(words.save).getAttribute('aria-disabled')).toBe('true');
    await tap(words.save);
    expect(stored()).toEqual(['ada', THEIRS.summary]);
    await tap(words.confirm); await tap(words.save);
    expect(stored()).toEqual(['officer-a', MINE]);
  });

  it('says that the issue still has to be refreshed when the own outcome was found but the page could not be read', async () => {
    answers = ['lost before it is stored'];
    await fill();
    await tap(words.save);
    await tap(words.check);
    Object.assign(port, { status: 'resolved', version: THEIRS.updated_at, outcome: { outcome: 'denied', summary: MINE, recorded_by: 'officer-a', updated_at: THEIRS.updated_at } });
    refresh.mockResolvedValue(null);
    await tap(words.again);
    expect(screen.container.textContent).toContain(language === 'en' ? 'The change was saved. Refresh the issue to see it.' : 'Se guardó el cambio. Actualiza el asunto para verlo.');
    expect(screen.container.textContent).not.toContain(words.saved);
    expect(field(words.summary).value).toBe('');
  });

  it('says who recorded it: a name, the role, the reader, or nobody', async () => {
    const authors: [string | null, typeof port.grantors, string][] = [['ada', port.grantors, words.line], ['ada', [], words.unnamed], ['officer-a', [], words.own], [null, [], words.nobody]];
    for (const [recorded_by, grantors, line] of authors) {
      Object.assign(port, { outcome: { ...THEIRS, recorded_by }, grantors });
      screen = await render(h(Case, { coordinator: true }));
      await tap(words.open);
      expect(screen.container.textContent).toContain(line);
      await screen.unmount();
    }
  });
});

// #16739: the name of who recorded it is worth a short wait, not the whole form.
it.each<'en' | 'es'>(['en', 'es'])('shows the recorded outcome with the role when the read of the name hangs (%s)', async (language) => {
  vi.useFakeTimers();
  port.language = language; port.namesHang = true; port.outcome = { ...THEIRS };
  const words = OUTCOME_WORDS[language];
  screen = await render(h(Case, { coordinator: true }));
  await tap(words.open);
  await act(async () => { await vi.advanceTimersByTimeAsync(5_001); });
  expect(screen.container.textContent).toContain(words.unnamed);
  await tap(words.denied);
  expect(field(words.summary).hasAttribute('readonly')).toBe(false);
});

it('refuses for another change of the issue too, and keeps what was entered', async () => {
  screen = await render(h(Case, { coordinator: true }));
  const words = OUTCOME_WORDS.en;
  await tap(words.open); await tap(words.denied); await type(words.summary, MINE); await tap(words.confirm);
  port.rpc.mockResolvedValueOnce({ error: { code: 'PT409', message: 'case changed' }, status: 409 });
  await tap(words.save);
  expect(screen.container.textContent).toContain(CHANGED.en);
  expect(field(words.summary).value).toBe(MINE);
  expect(find(words.save).getAttribute('aria-disabled')).toBe('true');
});

it.each<'en' | 'es'>(['en', 'es'])('says after a status change without an answer that is stored now that it cannot say who was told (%s)', async (language) => {
  port.language = language;
  const words = language === 'en' ? { open: 'Change issue status', pick: 'Resolved', reason: 'Reason for change', save: 'Save status', saved: 'Issue change saved.' }
    : { open: 'Cambiar el estado del asunto', pick: 'Resuelto', reason: 'Motivo del cambio', save: 'Guardar estado', saved: 'Se guardó el cambio del asunto.' };
  screen = await render(h(Case, { coordinator: true }));
  await tap(words.open); await tap(words.pick); await type(words.reason, 'Settled');
  port.rpc.mockImplementationOnce(async () => { port.status = 'resolved'; return { error: { code: '', message: 'gateway' }, status: 502 }; });
  await tap(words.save);
  expect(screen.container.textContent).not.toContain(words.saved);
  expect(screen.container.textContent).toContain(CANNOT_SAY[language]);
});

// A press without an answer may have stored nothing: whoever gives it up is not asked to tell anybody.
it.each<['en' | 'es', 'outcome' | 'status']>([['en', 'outcome'], ['es', 'outcome'], ['en', 'status'], ['es', 'status']])('says nothing about who was told when an unanswered change is discarded (%s, %s)', async (language, kind) => {
  port.language = language;
  const words = OUTCOME_WORDS[language];
  const status: [string, string, string, string] = language === 'en' ? ['Change issue status', 'Resolved', 'Reason for change', 'Save status'] : ['Cambiar el estado del asunto', 'Resuelto', 'Motivo del cambio', 'Guardar estado'];
  const discard = language === 'en' ? 'Discard pending change' : 'Descartar el cambio pendiente';
  const lost = { error: { code: '', message: 'gateway' }, status: 502 };
  screen = await render(h(Case, { coordinator: true }));
  if (kind === 'outcome') {
    await tap(words.open); await tap(words.denied); await type(words.summary, MINE); await tap(words.confirm);
    port.rpc.mockResolvedValueOnce(lost);
    await tap(words.save);
  } else {
    await tap(status[0]); await tap(status[1]); await type(status[2], 'Settled');
    port.rpc.mockResolvedValueOnce(lost);
    await tap(status[3]);
  }
  await tap(discard);
  expect(screen.container.textContent).not.toContain(CANNOT_SAY[language]);
  expect(field(kind === 'outcome' ? words.summary : status[2]).value).toBe('');
});

// A press gives up after 20 seconds, but its answer can still come. What it says about who was
// told belongs to that press, never under a later one.
it.each<['en' | 'es', 'outcome' | 'status', 'found' | 'sent again']>([['en', 'outcome', 'found'], ['es', 'outcome', 'sent again'], ['en', 'status', 'sent again'], ['es', 'status', 'found']])(
  'keeps who was told by the newest press when an earlier one answers late (%s, %s, the earlier one %s)', async (language, kind, path) => {
    port.language = language;
    const words = OUTCOME_WORDS[language];
    const status = language === 'en' ? { open: 'Change issue status', resolved: 'Resolved', active: 'Active', reason: 'Reason for change', save: 'Save status' }
      : { open: 'Cambiar el estado del asunto', resolved: 'Resuelto', active: 'Activo', reason: 'Motivo del cambio', save: 'Guardar estado' };
    const answer = (steward: 'told' | 'not_told') => ({ status: 200, data: { id: 'case-a', caseId: 'case-a', told: [{ caseId: 'case-a', change: 'closed', member: 'told', steward }] } });
    const fill = async (second: boolean) => {
      if (kind === 'outcome') { await tap(words.denied); await type(words.summary, second ? `${MINE} Corrected.` : MINE); await tap(words.confirm); }
      else { await tap(second ? status.active : status.resolved); await type(status.reason, 'Settled'); }
    };
    const save = kind === 'outcome' ? words.save : status.save;
    const late = closingNoticeText(language, answer('told').data.told);
    const newest = closingNoticeText(language, answer('not_told').data.told);
    screen = await render(h(Case, { coordinator: true }));
    await tap(kind === 'outcome' ? words.open : status.open);
    await fill(false);
    let answerLate: (value: ReturnType<typeof answer>) => void = () => undefined;
    port.rpc.mockImplementationOnce((_name, args) => {
      if (path === 'found') {
        Object.assign(port, { status: 'resolved', version: '2026-12-24T15:05:00.5+00:00' });
        if (kind === 'outcome') port.outcome = { outcome: String(args.p_outcome), summary: String(args.p_summary), recorded_by: 'officer-a', updated_at: port.version };
      }
      return new Promise((resolve) => { answerLate = resolve; });
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await tap(save);
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1); });
    } finally { vi.useRealTimers(); }
    if (kind === 'outcome') await tap(words.check);
    port.rpc.mockResolvedValueOnce(answer('not_told'));
    if (path === 'found') {
      expect(screen.container.textContent).toContain(CANNOT_SAY[language]);
      await fill(true);
      await tap(save);
    } else await tap(kind === 'outcome' ? words.again : save);
    expect(rpcWrites()).toHaveLength(2);
    expect(screen.container.textContent).toContain(newest);
    await act(async () => { answerLate(answer('told')); await Promise.resolve(); });
    expect(screen.container.textContent).toContain(newest);
    expect(screen.container.textContent).not.toContain(late);
  });

it('leaves the line alone when a press answers after its change was found again or given up', async () => {
  for (const end of ['found', 'given up']) {
    screen = await render(h(Case, { coordinator: true }));
    await tap('Change issue status'); await tap('Resolved'); await type('Reason for change', 'Settled');
    let answerLate: (value: { status: number; data: unknown }) => void = () => undefined;
    port.rpc.mockImplementationOnce(() => { if (end === 'found') port.status = 'resolved'; return new Promise((resolve) => { answerLate = resolve; }); });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await tap('Save status');
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1); });
    } finally { vi.useRealTimers(); }
    if (end === 'given up') await tap('Discard pending change');
    const told = [{ caseId: 'case-a', change: 'closed', member: 'told', steward: 'told' }];
    await act(async () => { answerLate({ status: 200, data: { id: 'case-a', told } }); await Promise.resolve(); });
    expect(screen.container.textContent).not.toContain(closingNoticeText('en', told));
    if (end === 'found') expect(screen.container.textContent).toContain(CANNOT_SAY.en);
    await screen.unmount();
    port.status = 'active';
  }
});

// The first press reaches the server only after the check: it closes the case, and the repeated
// one finds nothing to change and answers an empty list. Somebody was told, or was not: never silent.
const languages: ('en' | 'es')[] = ['en', 'es'];
const orders = ['before the repeat', 'first', 'last', 'after the screen was left'];
it.each(languages.flatMap((language) => orders.map((order): ['en' | 'es', string] => [language, order])))(
  'says that it cannot say who was told when a repeated status change found nothing left to do (%s, the earlier answer comes %s)', async (language, order) => {
    port.language = language;
    const words = OUTCOME_WORDS[language];
    const [open, resolved, reason, save]: [string, string, string, string] = language === 'en' ? ['Change issue status', 'Resolved', 'Reason for change', 'Save status']
      : ['Cambiar el estado del asunto', 'Resuelto', 'Motivo del cambio', 'Guardar estado'];
    const answers: ((told: unknown[]) => void)[] = [];
    const held = () => new Promise<{ status: number; data: unknown }>((resolve) => { answers.push((told) => resolve({ status: 200, data: { id: 'case-a', told } })); });
    const answer = (index: number, told: unknown[]) => act(async () => { answers[index]?.(told); await Promise.resolve(); });
    const earlier = [{ caseId: 'case-a', change: 'closed', member: 'told', steward: 'not_told' }];
    port.rpc.mockImplementationOnce(held).mockImplementationOnce(() => { port.status = 'resolved'; return held(); });
    screen = await render(h(Case, { coordinator: true }));
    await tap(open); await tap(resolved); await type(reason, 'Settled');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await tap(save);
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1); });
    } finally { vi.useRealTimers(); }
    if (order === 'after the screen was left') {
      await screen.unmount();
      screen = await render(h(Case, { coordinator: true }));
      await tap(open);
    }
    if (order === 'before the repeat') await answer(0, earlier);
    await tap(save);
    expect(answers).toHaveLength(2);
    if (order === 'first') await answer(0, earlier);
    await answer(1, []);
    if (order === 'last' || order === 'after the screen was left') await answer(0, earlier);
    await vi.waitFor(() => expect(screen.container.textContent).toContain(words.saved));
    expect(screen.container.textContent).toContain(CANNOT_SAY[language]);
  });

// #16618: the status is saved for the case as the screen showed it.
// The stand-in keeps the rule of 20261221067245: every save gives the case a new version.
const CASE_SAVES = {
  status: {
    en: { open: 'Change issue status', reason: 'Reason for change', save: 'Save status', beside: 'Current status: Active',
      changed: 'This issue has changed since you opened it, so the status was not saved. Your reason is still here. Check the issue as it is now, then save again.',
      unsure: 'We couldn’t confirm that the status was saved. Your reason is still here. Check the issue before trying again.' },
    es: { open: 'Cambiar el estado del asunto', reason: 'Motivo del cambio', save: 'Guardar estado', beside: 'Estado actual: Activo',
      changed: 'Este asunto cambió después de que lo abriste, así que no se guardó el estado. Tu motivo sigue aquí. Revisa cómo está el asunto ahora y luego guarda de nuevo.',
      unsure: 'No pudimos confirmar si se guardó el estado. Tu motivo sigue aquí. Revisa el asunto antes de volver a intentarlo.' },
  },
};
type CaseSave = ['ios' | 'android', 'en' | 'es', 'status'];
const caseSaves: CaseSave[] = [
  ['ios', 'en', 'status'], ['ios', 'es', 'status'], ['android', 'en', 'status'], ['android', 'es', 'status'],
];

describe.each(caseSaves)('an issue saved on %s in %s for the version it showed: %s', (platform, language, kind) => {
  const words = CASE_SAVES[kind][language];
  const common = { more: language === 'en' ? 'More issue tools' : 'Más herramientas del asunto', saved: OUTCOME_WORDS[language].saved, check: OUTCOME_WORDS[language].check };
  const TYPED = 'Article 2, Article 5';
  let saves = 0;
  let sent: Record<string, unknown>[] = [];
  let answers: ('lost before it is stored' | 'stored, answer lost' | 'a colleague comes first')[] = [];
  const newVersion = () => { saves += 1; port.version = `2026-12-24T15:0${saves}:00.5+00:00`; };
  // For the status it is another change of the case: with two values nobody can be replaced.
  const colleague = () => { newVersion(); };
  const stored = () => (port.status);
  const mine = 'resolved';
  const open = async () => {
    screen = await render(h(Case, { coordinator: kind === 'status' }));
    await tap(words.open);
  };
  const fill = async () => {
    await open();
    await tap(language === 'en' ? 'Resolved' : 'Resuelto');
    await type(words.reason, 'After the meeting');
  };
  beforeEach(() => {
    setPlatform(platform); port.language = language;
    saves = 0; sent = []; answers = [];
    port.rpc.mockImplementation(async (name, args) => {
      if (name !== 'coordinator_update_case') return { data: name === 'get_grievance_identity_visibility' ? { private: false, canChange: false } : [], status: 200 };
      sent.push(args);
      const answer = answers.shift();
      if (answer === 'lost before it is stored') return { error: { code: '', message: 'gateway' }, status: 502 };
      if (answer === 'a colleague comes first') colleague();
      if ('p_expected_updated_at' in args && args.p_expected_updated_at !== port.version) return { error: { code: 'PT409', message: 'case changed' }, status: 409 };
      if (typeof args.p_articles === 'string') port.article = args.p_articles;
      if (typeof args.p_status === 'string') port.status = args.p_status;
      newVersion();
      return answer ? { error: { code: '', message: 'gateway' }, status: 502 } : { data: { id: 'case-a', told: [] }, status: 200 };
    });
  });
  const shown = () => screen.container.textContent ?? '';
  const kept = () => {
    expect(field(words.reason).value).toBe('After the meeting');
    expect(field(words.reason).disabled).toBe(false);
    expect(shown()).toContain(words.beside);
  };

  it('names the version it showed, and leaves the rest of the issue as it is', async () => {
    const version = port.version;
    await fill(); await tap(words.save);
    expect(sent).toEqual([{ p_case_id: 'case-a', p_reason: 'After the meeting', p_status: 'resolved', p_articles: null,
      p_step: null, p_deadline: '-infinity', p_expected_updated_at: version }]);
    expect(stored()).toBe(mine);
    expect(shown()).toContain(common.saved);
  });

  it.each(['before the press', 'in the last moment'])('replaces nothing unseen when a colleague saved %s, keeps what was typed, and saves on a new press', async (moment) => {
    await fill();
    const before = stored();
    if (moment === 'before the press') colleague(); else answers = ['a colleague comes first'];
    await tap(words.save);
    expect(stored()).toBe(before);
    expect(sent).toHaveLength(moment === 'before the press' ? 0 : 1);
    expect(shown()).toContain(words.changed);
    expect(port.announcements).toContain(words.changed);
    expect(refresh).toHaveBeenCalled();
    kept();
    await tap(words.save);
    expect(stored()).toBe(mine);
    expect(shown()).toContain(common.saved);
  });

  it('does not call it saved when a colleague stored the same before the first press', async () => {
    await fill();
    port.status = 'resolved';
    newVersion();
    await tap(words.save);
    expect(sent).toHaveLength(0);
    expect(shown()).toContain(words.changed);
    expect(shown()).not.toContain(common.saved);
    expect(field(words.reason).value).toBe('After the meeting');
  });

  it('says after a lost answer that it could not confirm the save, shows what is stored, and does not call it saved', async () => {
    answers = ['stored, answer lost'];
    await fill(); await tap(words.save);
    expect(shown()).toContain(words.unsure);
    expect(port.announcements).toContain(words.unsure);
    expect(refresh).toHaveBeenCalled();
    for (const said of [shown(), ...port.announcements]) expect(said).not.toContain(common.saved);
    expect(field(words.reason).value).toBe('After the meeting');
    expect(stored()).toBe(mine);
    // It is stored: nothing is left to send.
    expect(find(words.save).getAttribute('aria-disabled')).toBe('true');
    expect(sent).toHaveLength(1);
  });

  it('keeps the typed words when it was not stored, and a new press names the version on screen', async () => {
    answers = ['lost before it is stored'];
    await fill(); await tap(words.save);
    expect(shown()).toContain(words.unsure);
    expect(field(words.reason).value).toBe('After the meeting');
    expect(field(words.reason).disabled).toBe(false);
    const version = port.version;
    await tap(words.save);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.p_expected_updated_at).toBe(version);
    expect(stored()).toBe(mine);
    expect(shown()).toContain(common.saved);
    expect(shown()).not.toContain(words.unsure);
  });

  // The known cost: somebody may be warned about their own change.
  it('sends nothing over an own save that was stored late, shows it, and does not deny it', async () => {
    answers = ['lost before it is stored'];
    await fill(); await tap(words.save);
    port.status = 'resolved';
    newVersion();
    await tap(words.save);
    expect(sent).toHaveLength(1);
    expect(shown()).toContain(words.unsure);
    expect(shown()).not.toContain(words.changed);
    expect(shown()).not.toContain(common.saved);
    expect(field(words.reason).value).toBe('After the meeting');
    expect(find(words.save).getAttribute('aria-disabled')).toBe('true');
  });

  it.each(['on the same screen', 'after the screen was left'])('never denies a press without an answer when a colleague saved meanwhile (%s)', async (way) => {
    answers = ['lost before it is stored'];
    await fill(); await tap(words.save);
    colleague();
    if (way !== 'on the same screen') {
      await screen.unmount(); await open();
      // The screen has read the case with the colleague's change and shows it beside the words.
      expect(shown()).toContain(words.unsure);
      kept();
      await tap(words.save);
      expect(stored()).toBe(mine);
      return;
    }
    await tap(words.save);
    expect(sent).toHaveLength(1);
    expect(shown()).toContain(words.unsure);
    expect(shown()).not.toContain(words.changed);
    kept();
    await tap(words.save);
    expect(stored()).toBe(mine);
  });

  it('keeps the words on screen, and sends nothing, until the issue could be read again', async () => {
    answers = ['lost before it is stored'];
    await fill();
    port.holds = [null, Promise.reject(new Error('offline'))];
    await tap(words.save);
    expect(field(words.reason).value).toBe('After the meeting');
    expect(shown()).not.toContain(common.saved);
    expect(find(words.save).getAttribute('aria-disabled')).toBe('true');
    colleague();
    await tap(common.check);
    expect(shown()).toContain(words.unsure);
    kept();
    expect(sent).toHaveLength(1);
    await tap(words.save);
    expect(stored()).toBe(mine);
  });

  // While a save is unconfirmed, a check that merely fails changes nothing
  // on screen, whoever started it. A good check, a real refusal or Discard ends it.
  const unsaid = language === 'en' ? 'We could not confirm the change. Refresh and check what was saved before choosing to retry.'
    : 'No pudimos confirmar el cambio. Actualiza y comprueba qué se guardó antes de decidir si lo vuelves a intentar.';
  const discard = (language === 'en' ? 'Discard pending change' : 'Descartar el cambio pendiente');
  const beside = language === 'en' ? { reminders: 'Follow-up reminders', lists: 'Stage checklists', item: 'Review facts (required)', create: 'Create reminder' }
    : { reminders: 'Recordatorios de seguimiento', lists: 'Listas de verificación por paso', item: 'Review facts (obligatorio)', create: 'Crear recordatorio' };
  const page = (snapshot?: MemberCaseDetail) => h(Case, { coordinator: kind === 'status', ...(snapshot ? { snapshot } : {}) });
  // The page publishes the case anew: the tools read it again without a press, as after the return to the app.
  const byItself = async () => { await screen.rerender(page({ ...caseDetail })); await act(async () => { await Promise.resolve(); }); };
  type Check = 'the button' | 'by itself';
  const checks: Record<Check, () => Promise<void>> = { 'the button': () => tap(common.check), 'by itself': byItself };
  const loseSave = async () => {
    answers = ['lost before it is stored'];
    await fill();
    port.holds = [null, Promise.reject(new Error('offline'))];
    await tap(words.save);
    port.offline = true;
  };
  const writes = () => port.rpc.mock.calls.filter(([name]) => !name.startsWith('get_')).length;
  const stands = (count = 1) => {
    expect(field(words.reason).value).toBe('After the meeting');
    expect(field(words.reason).disabled).toBe(true);
    expect(find(language === 'en' ? 'Resolved' : 'Resuelto').getAttribute('aria-disabled')).toBe('true');
    expect(shown()).toContain(unsaid);
    expect(shown()).not.toContain(common.saved);
    find(common.check); find(discard);
    expect(find(words.save).getAttribute('aria-disabled')).toBe('true');
    expect(sent).toHaveLength(count);
  };
  const twice: [Check, Check][] = [['the button', 'the button'], ['the button', 'by itself'], ['by itself', 'the button'], ['by itself', 'by itself']];

  it.each(twice)('keeps the words, the reason and the message through two failed checks (%s, then %s), then saves once against the version just read', async (first, second) => {
    await loseSave();
    stands();
    for (const check of [first, second]) {
      await checks[check](); stands();
      await tap(words.save); stands();
    }
    port.offline = false;
    colleague();
    await tap(common.check);
    expect(shown()).toContain(words.unsure);
    expect(shown()).not.toContain(unsaid);
    kept();
    const version = port.version;
    await tap(words.save);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.p_expected_updated_at).toBe(version);
    expect(stored()).toBe(mine);
    expect(shown()).toContain(common.saved);
  });

  it('gives the words back when a check that started by itself is a good one', async () => {
    await loseSave();
    await byItself(); stands();
    port.offline = false; colleague();
    await byItself();
    expect(shown()).toContain(words.unsure);
    expect(shown()).not.toContain(unsaid);
    kept();
    expect(sent).toHaveLength(1);
  });

  it.each<Check>(['the button', 'by itself'])('closes the form when the second check is refused (%s)', async (check) => {
    await loseSave();
    await tap(common.check); stands();
    port.offline = false; port.caseGone = true;
    await checks[check]();
    const unavailable = language === 'en' ? 'The issue or item is no longer available to you. Refresh the issue.' : 'El asunto o elemento ya no está disponible para ti. Actualiza el asunto.';
    expect(() => field(words.reason)).toThrow();
    for (const gone of ['After the meeting', TYPED, 'Article 2', unsaid, words.unsure]) expect(shown()).not.toContain(gone);
    expect(shown()).toContain(unavailable);
    expect(port.announcements.filter((said) => said === unavailable)).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  // The tools alone, as when only their own read fails. Offline the case page opens no case at all: caseWordsAfterReopen.screen.test.tsx.
  it('keeps the words when the tools are drawn anew between two failed checks of their own', async () => {
    await loseSave();
    await tap(common.check); stands();
    await screen.unmount(); await open();
    stands();
    expect(port.announcements).toContain(unsaid);
    // Nothing was read here yet, so nothing is said about what the case holds now.
    for (const claim of ['Article 9', 'No contract articles', 'no tiene artículos', 'Current status', 'Estado actual']) expect(shown()).not.toContain(claim);
    await tap(common.check); stands();
    await byItself(); stands();
    port.offline = false; colleague();
    await tap(common.check);
    expect(shown()).toContain(words.unsure);
    kept();
    const version = port.version;
    await tap(words.save);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.p_expected_updated_at).toBe(version);
    expect(stored()).toBe(mine);
  });

  it('closes the form when the tools are drawn anew and their read is refused', async () => {
    await loseSave();
    await screen.unmount();
    port.offline = false; port.caseGone = true;
    screen = await render(page());
    await tap(words.open);
    expect(() => field(words.reason)).toThrow();
    expect(shown()).not.toContain(unsaid);
    expect(sent).toHaveLength(1);
  });

  it.each(['a session check in the middle of the save', 'a sign-in that could not be read after it'])('gives the words back only after a good check: %s', async (what) => {
    await fill();
    const server = port.rpc.getMockImplementation()!;
    let answer: () => void = () => undefined;
    port.rpc.mockImplementationOnce(async (name, args) => { sent.push(args); port.offline = true; if (what.startsWith('a sign-in')) { port.sessionUnavailable = true; return { data: { id: 'case-a', told: [] }, status: 200 }; }
      return new Promise((resolve) => { answer = () => { resolve({ error: { code: '', message: 'gateway' }, status: 502 }); }; }); });
    await tap(words.save);
    if (what.startsWith('a session')) {
      boot(); await screen.rerender(page());
      restore(); await screen.rerender(page());
      await act(async () => { answer(); await Promise.resolve(); });
      await tap(words.open);
    }
    port.rpc.mockImplementation(server);
    stands();
    await byItself(); stands();
    port.offline = false; port.sessionUnavailable = false; colleague();
    await tap(common.check);
    expect(shown()).toContain(words.unsure);
    kept();
    expect(sent).toHaveLength(1);
  });

  it('lets go of the words on Discard after a failed check, reads the issue again, and hides the tools when that fails as before', async () => {
    await loseSave();
    await tap(common.check); stands();
    await tap(discard);
    expect(shown()).not.toContain(unsaid);
    expect(() => field(words.reason)).toThrow();
    expect(sent).toHaveLength(1);
    port.offline = false;
    await tap(common.check);
    expect(field(words.reason).value).toBe('');
  });

  it('hides the tools after a failed check when no save is unconfirmed', async () => {
    await fill();
    port.offline = true;
    await byItself();
    expect(() => field(words.reason)).toThrow();
    port.offline = false;
    await tap(common.check);
    expect(field(words.reason).value).toBe('After the meeting');
    expect(field(words.reason).disabled).toBe(false);
    expect(sent).toHaveLength(0);
  });

  // #17080: the case was read well after a save without an answer. Until a save is answered or the words are given up,
  // the form, its warning and Discard stay, whatever else happens on the screen.
  const loseThenRead = async () => {
    answers = ['lost before it is stored'];
    await fill(); await tap(words.save);
    unlocked();
  };
  // What was typed is there and can be changed.
  const unlocked = () => {
    expect(field(words.reason).value).toBe('After the meeting');
    expect(field(words.reason).disabled).toBe(false);
  };
  const unavailable = language === 'en' ? 'The issue or item is no longer available to you. Refresh the issue.' : 'El asunto o elemento ya no está disponible para ti. Actualiza el asunto.';
  const verify = language === 'en' ? 'The service requires a verified session. Complete verification and retry.' : 'El servicio requiere una sesión verificada. Completa la verificación y vuelve a intentarlo.';
  const warned = () => { expect(shown()).toContain(words.unsure); find(discard); };
  const rewrite = async (value: string) => { await type(words.reason, value); expect(field(words.reason).value).toBe(value); };

  it.each<Check>(['the button', 'by itself'])('keeps the words, locked, when a later check fails after a good one, until the next good one (%s)', async (check) => {
    await loseThenRead(); warned();
    port.offline = true;
    await byItself(); stands();
    expect(port.announcements.filter((said) => said === unsaid)).toHaveLength(1);
    await tap(words.save); stands();
    await checks[check](); stands();
    port.offline = false; colleague();
    await checks[check]();
    warned(); kept();
    expect(shown()).not.toContain(unsaid);
    const version = port.version;
    await tap(words.save);
    expect(sent[1]!.p_expected_updated_at).toBe(version);
    expect(stored()).toBe(mine);
    expect(shown()).toContain(common.saved);
    expect(shown()).not.toContain(words.unsure);
    expect(() => find(discard)).toThrow();
  });

  it.each(['at once', 'after a failed one'])('closes the form, and says so once, when a later check is refused after a good one (%s)', async (when) => {
    await loseThenRead();
    if (when !== 'at once') { port.offline = true; await byItself(); stands(); port.offline = false; }
    port.announcements = [];
    port.caseGone = true;
    await byItself();
    expect(() => field(words.reason)).toThrow();
    for (const gone of ['After the meeting', TYPED, unsaid, words.unsure]) expect(shown()).not.toContain(gone);
    await byItself(); await byItself();
    expect(port.announcements.filter((said) => said === unavailable)).toHaveLength(1);
    // A check that merely fails then brings nothing back.
    port.caseGone = false; port.offline = true;
    await byItself();
    expect(() => field(words.reason)).toThrow();
    expect(port.announcements).not.toContain(unsaid);
  });

  it('closes the form for good when the next press finds the issue gone', async () => {
    await loseThenRead();
    port.announcements = [];
    port.caseGone = true;
    await tap(words.save);
    const closed = () => {
      expect(() => field(words.reason)).toThrow();
      expect(shown()).not.toContain('After the meeting');
      expect(port.announcements.filter((said) => said === unavailable)).toHaveLength(1);
      expect(port.announcements).not.toContain(unsaid);
    };
    closed();
    await byItself(); closed();
    port.caseGone = false; port.offline = true;
    await byItself(); closed();
    // Refused, failed, refused again: still said once.
    port.offline = false; port.caseGone = true;
    await byItself(); closed();
    expect(sent).toHaveLength(1);
  });

  it('remembers a first save without an answer also when its own check found the issue gone', async () => {
    await fill();
    port.rpc.mockImplementationOnce(async (name, args) => { sent.push(args); port.caseGone = true; return { error: { code: '', message: 'gateway' }, status: 502 }; });
    await tap(words.save);
    expect(() => field(words.reason)).toThrow();
    expect(shown()).toContain(unavailable);
    port.caseGone = false;
    await byItself();
    warned(); unlocked();
    // It is available again, so that no longer stands over the form.
    expect(shown()).not.toContain(unavailable);
    colleague();
    await tap(words.save);
    warned();
    expect(shown()).not.toContain(words.changed);
    expect(sent).toHaveLength(1);
  });

  it('reads the issue again when the words are discarded after a failed check', async () => {
    await loseThenRead();
    port.offline = true;
    await byItself(); stands();
    port.offline = false; colleague();
    const reads = port.holds.push(null);
    await tap(discard);
    await act(async () => { await Promise.resolve(); });
    expect(port.holds).toHaveLength(reads - 1);
    expect(field(words.reason).value).toBe('');
  });

  it('shows the words, locked, when the screen was left after a good check and nothing can be read on return', async () => {
    await loseThenRead();
    await rewrite('After the second meeting'); await rewrite('After the meeting');
    await screen.unmount();
    port.offline = true;
    await open(); stands();
    port.offline = false; colleague();
    await tap(common.check);
    warned(); kept();
  });

  it('keeps Discard and the warning through an edit, and does not deny the first save when it was stored late', async () => {
    await loseThenRead();
    await rewrite('After the second meeting'); warned();
    port.status = 'resolved';
    newVersion();
    await tap(words.save);
    expect(sent).toHaveLength(1);
    warned();
    for (const said of [shown(), ...port.announcements]) { expect(said).not.toContain(words.changed); expect(said).not.toContain(common.saved); }
    expect(field(words.reason).value).toBe('After the second meeting');
    await tap(discard);
    expect(shown()).not.toContain(words.unsure);
    expect(field(words.reason).value).toBe('');
    expect(() => find(discard)).toThrow();
  });

  it('keeps them through two refusals for a newer issue with an edit between', async () => {
    await loseThenRead();
    for (const reason of ['Second', 'Third']) {
      colleague();
      await tap(words.save); warned();
      await rewrite(reason); warned();
    }
    expect(shown()).not.toContain(words.changed);
    expect(sent).toHaveLength(1);
    await tap(words.save);
    expect(stored()).toBe(mine);
    expect(() => find(discard)).toThrow();
  });

  it('keeps them when the next press is refused for another reason', async () => {
    await loseThenRead();
    port.rpc.mockResolvedValueOnce({ error: { code: '42501', message: 'mfa required' }, status: 403 });
    await tap(words.save);
    expect(shown()).toContain(verify); warned(); unlocked();
    colleague();
    await tap(words.save);
    warned();
    expect(shown()).not.toContain(words.changed);
  });

  it('asks as usual again once a later save was answered', async () => {
    await loseThenRead();
    await tap(words.save);
    expect(stored()).toBe(mine);
    await type(words.reason, 'Another change');
    await tap(language === 'en' ? 'Active' : 'Activo');
    expect(shown()).not.toContain(words.unsure);
    expect(() => find(discard)).toThrow();
    newVersion();
    await tap(words.save);
    expect(shown()).toContain(words.changed);
  });

  it('keeps the words and their warning through a session check', async () => {
    await loseThenRead();
    boot(); await screen.rerender(page());
    expect(shown()).not.toContain(words.unsure);
    restore(); await screen.rerender(page());
    await tap(words.open);
    warned(); unlocked();
  });

  it.each(['a sign-out', 'a change of campaign'])('lets go of the words and their warning after %s', async (what) => {
    await loseThenRead();
    if (what === 'a sign-out') signOut(); else leaveOrganization();
    await screen.rerender(page());
    await screen.unmount();
    restore();
    await open();
    expect(field(words.reason).value).toBe('');
    expect(shown()).not.toContain(words.unsure);
    expect(() => find(discard)).toThrow();
    port.offline = true;
    await byItself();
    expect(() => field(words.reason)).toThrow();
  });

  // Given up before it was sent: what a colleague stores then is not this person's, also when it is the same.
  it('credits nobody with the same value stored by a colleague while the read before the save hung', async () => {
    await fill();
    port.holds = [new Promise<void>(() => undefined)];
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      await tap(words.save);
      port.status = 'resolved';
      newVersion();
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1); });
    } finally { vi.useRealTimers(); }
    expect(sent).toHaveLength(0);
    expect(shown()).toContain(words.unsure);
    expect(shown()).not.toContain(common.saved);
    expect(field(words.reason).value).toBe('After the meeting');
  });

  // The two orders in which an earlier version let a late save through: the first save waits at the server.
  it.each(['before', 'after'])('never lets a late first save and a second one both go through (the first arrives %s the second)', async (when) => {
    await fill();
    let arrive: () => Promise<unknown> = async () => undefined;
    const server = port.rpc.getMockImplementation()!;
    port.rpc.mockImplementationOnce((name, args) => new Promise((resolve) => { arrive = async () => { const answer = await server(name, args); resolve(answer); return answer; }; }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      await tap(words.save);
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1); });
    } finally { vi.useRealTimers(); }
    expect(shown()).toContain(words.unsure);
    if (when === 'before') await act(async () => { await arrive(); });
    const second = mine;
    await tap(words.save);
    if (when === 'after') {
      expect(stored()).toBe(second);
      const version = port.version;
      await act(async () => { await arrive(); });
      expect(stored()).toBe(second);
      expect(port.version).toBe(version);
      return;
    }
    // The first one is stored now, and shown before it is replaced.
    expect(stored()).toBe(mine);
    expect(sent).toHaveLength(1);
  });
});

it.each(['the answer never comes', 'the answer comes late, too'])('does not call a status saved that was given up and stored late, and sends nothing over it (%s)', async (answer) => {
  const words = CASE_SAVES.status.en;
  let answerLate: () => void = () => undefined;
  port.rpc.mockImplementationOnce(() => new Promise((resolve) => { answerLate = () => { resolve({ data: { id: 'case-a', told: [] }, status: 200 }); }; }));
  screen = await render(h(Case, { coordinator: true }));
  await tap('Change issue status'); await tap('Resolved'); await type('Reason for change', 'First');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  try {
    await tap('Save status');
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1); });
    await tap('Discard pending change');
    Object.assign(port, { status: 'resolved', version: '2026-12-24T15:01:00+00:00' });
    if (answer !== 'the answer never comes') await act(async () => { answerLate(); await Promise.resolve(); });
  } finally { vi.useRealTimers(); }
  await tap('Resolved'); await type('Reason for change', 'Second');
  await tap('Save status');
  expect(rpcWrites()).toHaveLength(1);
  expect(screen.container.textContent).toContain('Current status: Resolved');
  expect(screen.container.textContent).not.toContain('Issue change saved.');
  expect(screen.container.textContent).toContain(words.changed);
});
