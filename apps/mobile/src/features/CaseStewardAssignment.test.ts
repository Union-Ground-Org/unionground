// @vitest-environment jsdom
import { replacementLogin, staffCaseTestSession } from '../testing/staffCaseFixtures';
import { stubSessionWriter } from '../testing/stubSessionWriter';
// BUG-UG-NATIVE-COORDINATOR-ROLE-SHOWS-NO-CASE-QUEUE-20261118 (,
// part 2): an organization-wide Grievance Coordinator opens a case from the
// phone's Case queue and assigns or changes its steward, through the
// website's reads and write: the server's candidate list, assign_member_case
// with the coordinator left unchanged, then onSaved, which hands the case
// screen its updated_case access-history entry (caseAccessHistory.screen.test).
// The backend is a stand-in that keeps the case row and records calls.
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';

const db = vi.hoisted(() => {
  const state = {
    row: { id: 'case-4', user_id: 'member-9', organization_id: 'org-harrow', steward_user_id: 'steward-a' } as Record<string, unknown>,
    candidates: [
      { userId: 'steward-a', fullName: 'Avery Lind', roles: ['steward'] },
      { userId: 'steward-b', fullName: 'Bo Okafor', roles: ['coordinator', 'steward'] },
      { userId: 'coordinator-c', fullName: 'Cam Reyes', roles: ['coordinator'] },
    ] as unknown,
    rpcCalls: [] as [string, Record<string, unknown>][],
    assignError: null as null | { code: string; message: string },
    clientError: null as Error | null,
    // Whether this database can compare the Steward at the save (#15639).
    compares: false,
    // #16618: this database compares the Grievance coordinator, too; and who comes first at the save.
    comparesCoordinator: false, atTheSave: null as null | (() => void), caseGone: false,
    assignStatus: 400, assignCommittedBeforeError: false,
    loadError: null as null | { message: string },
    candidateError: null as null | { code: string; message: string },
    assignAnswer: {} as null | Record<string, string>,
  };
  const backend = {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => (table === 'member_cases' && state.caseGone ? { data: null, error: null } : table === 'member_cases' && !state.loadError ? { data: { ...state.row }, error: null } : { data: null, error: state.loadError ?? { message: 'unexpected table' } }),
      };
      return query;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      state.rpcCalls.push([name, args]);
      if (name === 'list_member_case_assignment_candidates') return state.candidateError ? { data: null, error: state.candidateError } : state.loadError ? { data: null, error: state.loadError } : { data: state.candidates, error: null };
      if (name === 'casework_list_escalation_flags') return state.compares ? { data: [], error: null } : { data: null, error: { code: 'PGRST202', message: 'no function' } };
      if (name === 'assign_member_case') { state.atTheSave?.(); state.atTheSave = null; }
      if (name === 'assign_member_case' && 'p_expected_coordinator_id' in args) {
        if (!state.comparesCoordinator) return { data: null, error: { code: 'PGRST202', message: 'no function' }, status: 404 };
        if (args.p_expected_coordinator_id !== state.row.coordinator_user_id) {
          return { data: null, error: { code: 'PT409', message: 'coordinator assignment changed', details: 'case_coordinator_changed' }, status: 409 };
        }
      }
      if (name === 'assign_member_case' && 'p_expected_steward_id' in args && args.p_expected_steward_id !== state.row.steward_user_id) {
        return { data: null, error: { code: 'PT409', message: 'steward assignment changed', details: 'case_steward_changed' }, status: 409 };
      }
      if (name === 'assign_member_case') {
        if (!state.assignError || state.assignCommittedBeforeError) {
          if (args.p_steward !== '00000000-0000-0000-0000-000000000000') state.row.steward_user_id = args.p_steward;
          if (args.p_coordinator !== '00000000-0000-0000-0000-000000000000') state.row.coordinator_user_id = args.p_coordinator;
        }
        return { data: state.assignError ? null : state.assignAnswer, error: state.assignError, status: state.assignError ? state.assignStatus : 200 };
      }
      return { data: null, error: { message: 'unexpected rpc' } };
    },
  };
  return { state, backend };
});
const language = vi.hoisted(() => ({ member: 'en', check: vi.fn<() => Promise<'current' | 'unavailable' | 'changed'>>(), auth: vi.fn<() => Promise<ReturnType<typeof staffCaseTestSession>>>() }));

const currentLogin = () => () => true;
vi.mock('../services/supabase', async () => {
  const fixture = await (() => ({ getSupabaseClient: () => db.backend }))();
  return { ...fixture, createCapturedSessionRpcClient: fixture.getSupabaseClient, captureSessionWriter: () => ({
    ...stubSessionWriter(() => {
      if (db.state.clientError) throw db.state.clientError;
      return fixture.getSupabaseClient();
    }),
    check: language.check,
    session: async () => {
      if (db.state.clientError) throw db.state.clientError;
      return language.auth();
    },
  }) };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: language.member, mode: 'authenticated', session: staffCaseTestSession('member-a'), captureAccountSessionGuard: currentLogin, dashboard: { member: { language: language.member } } }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ destructive: '#a00' }) }));
vi.mock('../lib/announce', () => {
  const announce = vi.fn(() => () => {});
  return { queueAccessibilityAnnouncement: announce, useAccessibilityAnnouncementQueue: () => announce };
});
vi.mock('../components/ui', () => ({
  Body: ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) => createElement('p', { role: accessibilityRole }, children),
  Heading: ({ children }: { children?: ReactNode }) => createElement('h2', null, children),
  Card: ({ children }: { children?: ReactNode }) => createElement('section', null, children),
  Button: ({ label, onPress, disabled, busy, selected, variant }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; selected?: boolean; variant?: string }) => createElement('button', { onClick: onPress, disabled: disabled || busy, 'aria-pressed': selected, 'data-variant': variant ?? 'primary' }, label),
}));

import { CaseStewardAssignment } from './CaseStewardAssignment';
import { queueAccessibilityAnnouncement } from '../lib/announce';
import { nativeUiText } from '../lib/nativeUiCopy';
import { assignmentNoticeText, assignmentUnknownText } from '../../../../src/lib/assignmentNoticeText.js';

let root: Root; let host: HTMLDivElement; let onSaved = vi.fn();
const settle = async () => { for (let round = 0; round < 4; round += 1) await act(async () => { await Promise.resolve(); }); };
const button = (label: string) => [...host.querySelectorAll('button')].find((node) => node.textContent === label);
const click = async (label: string) => { const node = button(label); expect(node, label).toBeTruthy(); await act(async () => { node!.click(); }); await settle(); };
const mount = async () => {
  await act(async () => { root.render(createElement(CaseStewardAssignment, { caseID: 'case-4', onSaved })); });
  await settle();
};

beforeEach(() => {
  language.check.mockReset().mockResolvedValue('current');
  language.auth.mockReset().mockImplementation(async () => staffCaseTestSession('member-a'));
  db.state.clientError = null;
  vi.mocked(queueAccessibilityAnnouncement).mockClear();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  db.state.row = { id: 'case-4', user_id: 'member-9', organization_id: 'org-harrow', steward_user_id: 'steward-a' };
  db.state.candidates = [
    { userId: 'steward-a', fullName: 'Avery Lind', roles: ['steward'] },
    { userId: 'steward-b', fullName: 'Bo Okafor', roles: ['coordinator', 'steward'] },
    { userId: 'coordinator-c', fullName: 'Cam Reyes', roles: ['coordinator'] },
  ];
  db.state.assignAnswer = {};
  db.state.rpcCalls = []; db.state.assignError = null; db.state.assignStatus = 400; db.state.assignCommittedBeforeError = false; db.state.loadError = null; db.state.candidateError = null; db.state.compares = false; db.state.comparesCoordinator = false; language.member = 'en'; onSaved = vi.fn();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('a campaign lead assigns or changes an issue committee member on the phone (#9098 part 2)', () => {
  it.each(['en', 'es'])('keeps accepted staff writes stale through unavailable then changed proof without follow-ups in %s', async (locale) => {
    language.member = locale;
    const spanish = locale === 'es';
    await mount();
    vi.mocked(queueAccessibilityAnnouncement).mockClear();
    language.check.mockResolvedValueOnce('unavailable').mockResolvedValueOnce('changed');
    for (const person of ['Bo Okafor', spanish ? 'Sin asignar' : 'Unassigned']) {
      await click(person);
      await click(spanish ? 'Confirmo que esta asignación es correcta para este asunto.' : 'I confirm this assignment is correct for this issue.');
      await click(spanish ? 'Guardar asignación' : 'Save assignment');
      const stale = spanish ? 'La asignación se guardó. Actualiza para verla.' : 'Assignment saved. Refresh to see it.';
      if (person === 'Bo Okafor') expect(host.textContent).toContain(stale);
      else expect(host.textContent).not.toContain(stale);
      expect(host.textContent).toContain((spanish ? 'Comité asignado: ' : 'Assigned committee member: ') + 'Bo Okafor');
      expect(button(spanish ? 'Actualizar el asunto' : 'Refresh the issue')).toBeTruthy();
      expect(onSaved).not.toHaveBeenCalled();
      if (person === 'Bo Okafor') expect(queueAccessibilityAnnouncement).toHaveBeenLastCalledWith(nativeUiText(locale as 'en' | 'es')('Assignment saved. Refresh to see it.'));
      expect(db.state.rpcCalls.filter(([name]) => name === 'list_member_case_assignment_candidates')).toHaveLength(1);
    }
    expect(db.state.rpcCalls.filter(([name]) => name === 'assign_member_case')).toHaveLength(2);
    expect(language.check).toHaveBeenCalledTimes(2);
  });
  // #12816 (ios-coordinator-138): the chosen steward was drawn like every other
  // pill. The screen marks the choice as `selected`, which the shared Button
  // draws as the primary with a check (destructiveActions.account.test.ts).
  it('marks the chosen committee member, and the confirmation once given, as selected', async () => {
    await mount();
    const pressed = (label: string) => button(label)?.getAttribute('aria-pressed');
    expect(pressed('Avery Lind')).toBe('true');
    expect(pressed('Bo Okafor')).toBe('false');
    expect(pressed('Unassigned')).toBe('false');
    await click('Bo Okafor');
    expect(pressed('Bo Okafor')).toBe('true');
    expect(pressed('Avery Lind')).toBe('false');
    expect(pressed('I confirm this assignment is correct for this issue.')).toBe('false');
    await click('I confirm this assignment is correct for this issue.');
    expect(pressed('I confirm this assignment is correct for this issue.')).toBe('true');
  });
  it('retires an old issue acknowledgement before its receipt, draft reset and feedback', async () => {
    await mount(); await click('Bo Okafor'); await click('I confirm this assignment is correct for this issue.');
    let release!: (value: { data: null; error: null }) => void;
    const write = vi.spyOn(db.backend, 'rpc').mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    await click('Save assignment');
    const nextSaved = vi.fn();
    db.state.row.id = 'case-5';
    await act(async () => { root.render(createElement(CaseStewardAssignment, { caseID: 'case-5', onSaved: nextSaved })); });
    await settle();
    expect(button('Bo Okafor')?.disabled).toBe(false);
    await act(async () => { release({ data: null, error: null }); }); await settle();
    expect(onSaved).not.toHaveBeenCalled(); expect(nextSaved).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain('Assignment saved.');
    await click('Bo Okafor'); await click('I confirm this assignment is correct for this issue.');
    expect(button('Save assignment')?.disabled).toBe(false);
    await click('Save assignment'); expect(nextSaved).toHaveBeenCalledOnce();
    write.mockRestore();
  });
  it('lists only eligible committee members, needs a confirmation, and changes the committee member through assign_member_case', async () => {
    await mount();
    expect(db.state.rpcCalls[0]).toEqual(['list_member_case_assignment_candidates', { p_case_id: 'case-4' }]);
    expect(host.textContent).toContain('Assigned committee member: Avery Lind');
    expect(button('Cam Reyes')).toBeUndefined();
    expect(button('Save assignment')?.disabled).toBe(true);
    await click('Bo Okafor');
    expect(button('Save assignment')?.disabled).toBe(true);
    await click('I confirm this assignment is correct for this issue.');
    await click('Save assignment');
    expect(db.state.rpcCalls).toContainEqual(['assign_member_case', { p_case_id: 'case-4', p_steward: 'steward-b', p_coordinator: '00000000-0000-0000-0000-000000000000' }]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('Assignment saved.');
    expect(host.textContent).toContain('Assigned committee member: Bo Okafor');
    expect(button('Save assignment')?.disabled).toBe(true);
  });

  // #15811: the card says who was told only from the server's answer.
  it.each([
    ['en', { steward: 'told', formerSteward: 'not_told', member: 'told' }, 'Told in Union Ground: the committee member and the worker. Not told: the committee member who had the issue. Tell them yourself.'],
    ['en', null, 'The people on this issue were not told automatically. Tell them, and the worker, yourself.'],
    ['es', { steward: 'told', member: 'told' }, assignmentNoticeText('es', { steward: 'told', member: 'told' })],
  ])('says who was told after a save (%s, %j)', async (locale, answer, told) => {
    language.member = locale;
    db.state.assignAnswer = answer;
    const t = nativeUiText(locale as 'en' | 'es');
    await mount();
    await click('Bo Okafor'); await click(t('I confirm this assignment is correct for this issue.')); await click(t('Save assignment'));
    expect(host.textContent).toContain(told);
    expect(queueAccessibilityAnnouncement).toHaveBeenLastCalledWith(`${t('Assignment saved.')} ${told}`);
  });

  // #15639: the save names the Steward the card showed.
  it.each([
    ['en', 'I confirm this assignment is correct for this issue.', 'Save assignment', 'nothing was saved', 'Assigned committee member: Cam Reyes'],
    ['es', 'Confirmo que esta asignación es correcta para este asunto.', 'Guardar asignación', 'no se guardó nada', 'Cam Reyes'],
  ])('refuses a save when another person changed the committee member, shows who it is now, and takes a confirmed second save (%s)', async (locale, confirm, save, refused, now) => {
    language.member = locale;
    db.state.compares = true;
    db.state.candidates = [...db.state.candidates as object[], { userId: 'steward-c', fullName: 'Cam Reyes', roles: ['steward'] }].filter((person) => (person as { userId: string }).userId !== 'coordinator-c');
    await mount();
    await click('Bo Okafor'); await click(confirm);
    db.state.row.steward_user_id = 'steward-c';
    await click(save);
    expect(host.textContent).toContain(refused);
    expect(host.textContent).toContain(now);
    expect(db.state.row.steward_user_id).toBe('steward-c');
    expect(onSaved).not.toHaveBeenCalled();
    expect(button(save)?.disabled).toBe(true);
    await click(confirm); await click(save);
    expect(db.state.row.steward_user_id).toBe('steward-b');
    expect(db.state.rpcCalls.filter(([name]) => name === 'assign_member_case').map(([, args]) => args.p_expected_steward_id)).toEqual(['steward-a', 'steward-c']);
  });

  it('never puts an earlier committee member back when only the campaign lead was chosen', async () => {
    db.state.compares = true;
    await mount();
    await click('Avery Lind');
    await click('Choose the campaign lead'); await click('Cam Reyes');
    await click('I confirm this assignment is correct for this issue.');
    db.state.row.steward_user_id = 'steward-b';
    await click('Save assignment');
    expect(host.textContent).toContain('Assigned committee member: Bo Okafor');
    await click('I confirm this assignment is correct for this issue.'); await click('Save assignment');
    expect(db.state.row).toMatchObject({ steward_user_id: 'steward-b', coordinator_user_id: 'coordinator-c' });
  });

  it('keeps the new committee member on a second save when the one who left the issue was outside the list', async () => {
    db.state.compares = true;
    db.state.row.steward_user_id = 'steward-far';
    await mount();
    expect(host.textContent).toContain('A committee member outside your list');
    await click('Choose the campaign lead'); await click('Cam Reyes');
    await click('I confirm this assignment is correct for this issue.');
    db.state.row.steward_user_id = 'steward-b';
    await click('Save assignment');
    expect(host.textContent).toContain('nothing was saved');
    await click('I confirm this assignment is correct for this issue.'); await click('Save assignment');
    expect(db.state.row).toMatchObject({ steward_user_id: 'steward-b', coordinator_user_id: 'coordinator-c' });
  });

  it('never puts an earlier committee member back on a retry after a lost answer', async () => {
    db.state.compares = true;
    await mount();
    await click('Avery Lind');
    await click('Choose the campaign lead'); await click('Cam Reyes');
    await click('I confirm this assignment is correct for this issue.');
    db.state.assignError = { code: '', message: 'gateway' }; db.state.assignStatus = 502;
    await click('Save assignment');
    db.state.assignError = null;
    db.state.row.steward_user_id = 'steward-b';
    await click('Refresh the issue'); await click('Retry assignment');
    expect(db.state.row).toMatchObject({ steward_user_id: 'steward-b', coordinator_user_id: 'coordinator-c' });
  });

  it('drops a chosen committee member once the issue has them, so a later retry replaces nobody', async () => {
    db.state.compares = true;
    await mount();
    await click('Bo Okafor'); await click('I confirm this assignment is correct for this issue.');
    db.state.row.steward_user_id = 'steward-b';
    await click('Save assignment');
    expect(host.textContent).toContain('nothing was saved');
    await click('Choose the campaign lead'); await click('Cam Reyes');
    await click('I confirm this assignment is correct for this issue.');
    db.state.assignError = { code: '', message: 'gateway' }; db.state.assignStatus = 502;
    await click('Save assignment');
    db.state.assignError = null;
    db.state.row.steward_user_id = 'steward-far';
    await click('Refresh the issue'); await click('Retry assignment');
    expect(db.state.row).toMatchObject({ steward_user_id: 'steward-far', coordinator_user_id: 'coordinator-c' });
  });

  it('takes a new confirmation after a retry was refused', async () => {
    db.state.compares = true;
    await mount();
    await click('Bo Okafor'); await click('I confirm this assignment is correct for this issue.');
    db.state.assignError = { code: '', message: 'gateway' }; db.state.assignStatus = 502;
    await click('Save assignment');
    db.state.assignError = null;
    await click('Refresh the issue');
    db.state.row.steward_user_id = 'steward-far';
    await click('Retry assignment');
    expect(host.textContent).toContain('nothing was saved');
    expect(button('I confirm this assignment is correct for this issue.')?.disabled).toBe(false);
    await click('I confirm this assignment is correct for this issue.'); await click('Save assignment');
    expect(db.state.row.steward_user_id).toBe('steward-b');
  });

  it('clears the committee member with an explicit Unassigned choice', async () => {
    await mount();
    await click('Unassigned'); await click('I confirm this assignment is correct for this issue.'); await click('Save assignment');
    expect(db.state.rpcCalls).toContainEqual(['assign_member_case', { p_case_id: 'case-4', p_steward: null, p_coordinator: '00000000-0000-0000-0000-000000000000' }]);
    expect(host.textContent).toContain('Assigned committee member: Unassigned');
  });

  it('says when the server refuses a committee member outside the issue scope, and changes nothing', async () => {
    db.state.assignError = { code: '23514', message: 'Committee is outside issue scope or lacks role' };
    await mount();
    await click('Bo Okafor'); await click('I confirm this assignment is correct for this issue.'); await click('Save assignment');
    expect(host.textContent).toContain('That committee member can’t take this issue right now. They may not cover this worker, may no longer be a committee member, or may not have set up two-step verification. Nothing was changed. Choose someone else.');
    expect(onSaved).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Assigned committee member: Avery Lind');
  });

  // Seen on a phone, Dec 24, 2026: the answer was lost, the issue was checked,
  // and the second try was refused. The form then offered only that same person.
  it('lets the campaign lead choose someone else once a second try is refused', async () => {
    db.state.assignError = { code: '', message: 'connection lost' };
    db.state.assignStatus = 0;
    await mount();
    await click('Bo Okafor'); await click('I confirm this assignment is correct for this issue.'); await click('Save assignment');
    expect(button('Unassigned')?.disabled).toBe(true);
    await click('Refresh the issue');
    db.state.assignError = { code: '23514', message: 'steward is outside case scope or lacks role' };
    db.state.assignStatus = 400;
    await click('Retry assignment');
    expect(host.textContent).toContain('Choose someone else.');
    expect(button('Unassigned')?.disabled).toBe(false);
    expect(button('Discard pending assignment')).toBeUndefined();
    expect(button('Save assignment')).toBeDefined();
  });

  it('takes a new confirmation once a second try finds the committee member changed', async () => {
    db.state.assignError = { code: '', message: 'connection lost' };
    db.state.assignStatus = 0;
    await mount();
    await click('Bo Okafor'); await click('I confirm this assignment is correct for this issue.'); await click('Save assignment');
    await click('Refresh the issue');
    db.state.assignError = { code: 'PT409', message: 'steward assignment changed' };
    db.state.assignStatus = 409;
    await click('Retry assignment');
    expect(host.textContent).toContain('This issue has a different committee member since you opened it');
    expect(button('Discard pending assignment')).toBeUndefined();
    expect(button('I confirm this assignment is correct for this issue.')?.disabled).toBe(false);
    await click('I confirm this assignment is correct for this issue.');
    expect(button('Save assignment')?.disabled).toBe(false);
  });

  // #15965, line 2. The first save got no answer and is stored only after the
  // issue was read again, so the second one is refused because of the first.
  const words = {
    en: { bo: 'Bo Okafor', confirm: 'I confirm this assignment is correct for this issue.', save: 'Save assignment', refresh: 'Refresh the issue', retry: 'Retry assignment',
      saved: 'Assignment saved.', unsaved: 'nothing was saved', unknown: 'We couldn’t confirm the assignment.', other: /another person|someone else changed|somebody else/i },
    es: { bo: 'Bo Okafor', confirm: 'Confirmo que esta asignación es correcta para este asunto.', save: 'Guardar asignación', refresh: 'Actualizar el asunto', retry: 'Volver a intentar la asignación',
      saved: 'La asignación se guardó.', unsaved: 'no se guardó nada', unknown: 'No pudimos confirmar la asignación.', other: /otra persona cambió|alguien más/i },
  };
  const lostSave = async (say: typeof words.en) => {
    db.state.compares = true;
    await mount();
    await click(say.bo); await click(say.confirm);
    db.state.assignError = { code: '', message: 'gateway' }; db.state.assignStatus = 502;
    await click(say.save);
    db.state.assignError = null;
    await click(say.refresh);
    vi.mocked(queueAccessibilityAnnouncement).mockClear();
  };
  const spoken = () => vi.mocked(queueAccessibilityAnnouncement).mock.calls.map(([text]) => text);

  it.each([
    { path: 'Refresh', retry: false },
    { path: 'a retry refused as changed', retry: true },
  ])('keeps a read-only Overview retry when $path confirms a late save', async ({ retry }) => {
    db.state.compares = true;
    const refresh = vi.fn().mockResolvedValue(null);
    await act(async () => { root.render(createElement(CaseStewardAssignment, { caseID: 'case-4', onSaved, onRefresh: refresh })); });
    await settle();
    await click(words.en.bo); await click(words.en.confirm);
    db.state.assignError = { code: '', message: 'gateway' }; db.state.assignStatus = 502;
    await click(words.en.save);
    db.state.assignError = null;
    if (retry) await click(words.en.refresh);
    db.state.row.steward_user_id = 'steward-b';
    await click(retry ? words.en.retry : words.en.refresh);
    const notice = 'Assignment saved. Refresh to see it.';
    expect(host.textContent).toContain(notice);
    expect(spoken().at(-1)).toBe(`${notice} ${assignmentUnknownText('en')}`);
    expect(button('Discard pending assignment')).toBeUndefined();
    await click(words.en.refresh);
    expect(host.textContent).toContain(notice);
    refresh.mockResolvedValue({ id: 'case-4' });
    await click(words.en.refresh);
    expect(host.textContent).toContain(words.en.saved);
    expect(host.textContent).not.toContain(notice);
    expect(button(words.en.refresh)).toBeUndefined();
    expect(db.state.rpcCalls.filter(([name]) => name === 'assign_member_case')).toHaveLength(retry ? 2 : 1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it.each<'en' | 'es'>(['en', 'es'])('says the assignment is saved when the issue holds the person’s own late save, in %s', async (lang) => {
    language.member = lang; const say = words[lang];
    await lostSave(say);
    db.state.row.steward_user_id = 'steward-b';
    await click(say.retry);
    expect(host.textContent).toContain(say.saved);
    expect(host.textContent).not.toContain(say.unsaved);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    // #16739: only the lost answer said who was told, so nobody is said to know, on screen and spoken.
    expect(host.textContent).toContain(assignmentUnknownText(lang));
    expect(spoken()).toContain(`${say.saved} ${assignmentUnknownText(lang)}`);
    expect(spoken().join(' ')).not.toContain(say.unsaved);
    expect(button(say.bo)?.disabled).toBe(false);
    expect(button(say.confirm)).toBeUndefined();
    expect(db.state.row.steward_user_id).toBe('steward-b');
  });

  it.each<['en' | 'es', Record<string, string>, boolean]>([
    ['en', {}, true], ['es', {}, true], ['en', { member: 'told' }, true], ['es', { steward: 'told', formerSteward: 'self' }, false],
  ])('says what is known of who was told when the save is sent again, in %s after %j', async (lang, answer, unknown) => {
    language.member = lang; const say = words[lang];
    await lostSave(say);
    db.state.compares = false; db.state.assignAnswer = answer;
    await click(say.retry);
    expect(host.textContent).toContain(say.saved);
    expect((host.textContent ?? '').includes(assignmentUnknownText(lang))).toBe(unknown);
    expect((spoken().at(-1) ?? '').includes(assignmentUnknownText(lang))).toBe(unknown);
  });

  // #16739: the server names a person who changes from one role to the other once, in the new role.
  const swap = {
    en: { none: 'Unassigned', noCoordinator: 'No assigned campaign lead', open: 'Choose the campaign lead' },
    es: { none: 'Sin asignar', noCoordinator: 'Sin líder de campaña', open: 'Elegir líder de campaña' },
  };
  type Swap = ['en' | 'es', 'to campaign lead' | 'to committee member', Record<string, string>, boolean];
  const swapLanguages: ('en' | 'es')[] = ['en', 'es'];
  const swaps = swapLanguages.flatMap((lang): Swap[] => [
    [lang, 'to campaign lead', { coordinator: 'told', member: 'told' }, false],
    [lang, 'to campaign lead', { coordinator: 'not_told', formerCoordinator: 'told', member: 'self' }, false],
    // The lost save had taken them off as Steward before: what became of that is not known.
    [lang, 'to campaign lead', { coordinator: 'told' }, true],
    [lang, 'to campaign lead', {}, true],
    [lang, 'to committee member', { steward: 'told', formerSteward: 'told', member: 'told' }, false],
    [lang, 'to committee member', {}, true],
  ]);
  it.each(swaps)('says what is known when one person changes role and the save is sent again, in %s, %s, after %j', async (lang, way, answer, unknown) => {
    language.member = lang; const say = { ...words[lang], ...swap[lang] };
    db.state.compares = true; db.state.comparesCoordinator = true;
    const toCoordinator = way === 'to campaign lead';
    db.state.row = { ...db.state.row, steward_user_id: toCoordinator ? 'steward-b' : 'steward-a', coordinator_user_id: toCoordinator ? null : 'steward-b' };
    // Bo stands in both lists: the Stewards first, the Grievance coordinators after them.
    const bo = async (list: 'steward' | 'campaign lead') => {
      const both = [...host.querySelectorAll('button')].filter((node) => node.textContent === say.bo);
      expect(both).toHaveLength(2);
      await act(async () => { both[list === 'steward' ? 0 : 1]!.click(); }); await settle();
    };
    await mount();
    await click(say.open);
    if (toCoordinator) { await click(say.none); await bo('campaign lead'); } else { await bo('steward'); await click(say.noCoordinator); }
    await click(say.confirm);
    db.state.assignError = { code: '', message: 'gateway' }; db.state.assignStatus = 502;
    await click(say.save);
    expect(host.textContent).toContain(say.unknown);
    db.state.assignError = null; db.state.assignAnswer = answer;
    await click(say.refresh);
    vi.mocked(queueAccessibilityAnnouncement).mockClear();
    await click(say.retry);
    expect(db.state.rpcCalls.filter(([name]) => name === 'assign_member_case')).toHaveLength(2);
    expect(db.state.row).toMatchObject(toCoordinator ? { steward_user_id: null, coordinator_user_id: 'steward-b' } : { steward_user_id: 'steward-b', coordinator_user_id: null });
    expect(host.textContent).toContain(say.saved);
    expect(host.textContent).toContain(assignmentNoticeText(lang, answer));
    expect((host.textContent ?? '').includes(assignmentUnknownText(lang))).toBe(unknown);
    expect((spoken().at(-1) ?? '').includes(assignmentUnknownText(lang))).toBe(unknown);
  });

  it.each<'en' | 'es'>(['en', 'es'])('still refuses a real change by a colleague, keeps it, and names nobody, in %s', async (lang) => {
    language.member = lang; const say = words[lang];
    await lostSave(say);
    db.state.row.steward_user_id = 'steward-far';
    await click(say.retry);
    expect(db.state.row.steward_user_id).toBe('steward-far');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(say.unsaved);
    expect(host.textContent).not.toMatch(say.other);
    expect(button(say.bo)?.getAttribute('aria-pressed')).toBe('true');
    expect(button(say.save)?.disabled).toBe(true);
  });

  it('names nobody when another choice meets the person’s own earlier save', async () => {
    await lostSave(words.en);
    await click('Discard pending assignment');
    db.state.row.steward_user_id = 'steward-b';
    await click('Unassigned'); await click(words.en.confirm); await click('Save assignment');
    expect(db.state.row.steward_user_id).toBe('steward-b');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('nothing was saved');
    expect(host.textContent).not.toMatch(words.en.other);
    expect(host.textContent).toContain('Assigned committee member: Bo Okafor');
    await click(words.en.confirm); await click('Save assignment');
    expect(db.state.row.steward_user_id).toBeNull();
  });

  it('does not say saved for a colleague’s same choice when nothing of this person is unanswered', async () => {
    db.state.compares = true;
    await mount();
    await click('Bo Okafor'); await click(words.en.confirm);
    db.state.row.steward_user_id = 'steward-b';
    await click('Save assignment');
    expect(host.textContent).not.toContain('Assignment saved.');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('nothing was saved');
  });

  it('asks for a new confirmation when the issue could not be read after that refusal and a colleague has it by then', async () => {
    await lostSave(words.en);
    db.state.row.steward_user_id = 'steward-far';
    db.state.loadError = { message: 'offline' };
    await click(words.en.retry);
    db.state.loadError = null;
    await click('Try again'); await click('Refresh the issue');
    expect(button('Retry assignment')).toBeUndefined();
    expect(button('Save assignment')?.disabled).toBe(true);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('nothing was saved');
    expect(host.textContent).not.toMatch(words.en.other);
    expect(db.state.row.steward_user_id).toBe('steward-far');
    await click(words.en.confirm); await click('Save assignment');
    expect(db.state.row.steward_user_id).toBe('steward-b');
  });

  it('claims neither when the issue cannot be read after that refusal, and finds the save on the next look', async () => {
    await lostSave(words.en);
    db.state.row.steward_user_id = 'steward-b';
    db.state.loadError = { message: 'offline' };
    await click(words.en.retry);
    expect(host.textContent).not.toContain('Assignment saved.');
    expect(host.textContent).not.toContain('nothing was saved');
    db.state.loadError = null;
    await click('Try again');
    expect(host.textContent).toContain(words.en.unknown);
    await click('Refresh the issue');
    expect(host.textContent).toContain('Assignment saved.');
    expect(host.textContent).toContain('Assigned committee member: Bo Okafor');
  });

  it.each<[string, 'en' | 'es', number, string, boolean]>([
    ['no answer', 'en', 0, '', true],
    ['rate limit', 'es', 429, '', false],
    ['gateway fault with a refusal-like code', 'es', 502, '42501', true],
  ])('does not claim the assignment was unchanged after %s', async (scenario, lang, status, code, committed) => {
    language.member = lang;
    db.state.assignError = { code, message: scenario };
    db.state.assignStatus = status;
    db.state.assignCommittedBeforeError = committed;
    await mount();
    await click('Bo Okafor');
    await click(lang === 'en' ? 'I confirm this assignment is correct for this issue.' : 'Confirmo que esta asignación es correcta para este asunto.');
    await click(lang === 'en' ? 'Save assignment' : 'Guardar asignación');

    expect(db.state.row.steward_user_id).toBe(committed ? 'steward-b' : 'steward-a');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(lang === 'en'
      ? 'We couldn’t confirm the assignment. Your choice is still here: refresh the issue, then try again if it wasn’t saved.'
      : 'No pudimos confirmar la asignación. Tu elección sigue aquí: actualiza el asunto y vuelve a intentarlo si no se guardó.');
    expect(button('Bo Okafor')?.getAttribute('aria-pressed')).toBe('true');
    expect(onSaved).not.toHaveBeenCalled();
    if (committed) {
      await act(async () => root.render(null));
      await mount();
      expect(host.textContent).toContain(lang === 'en' ? 'Assigned committee member: Bo Okafor' : 'Comité asignado: Bo Okafor');
    }
  });

  it.each<['en' | 'es', 'local check' | 'service refusal', string]>([
    ['en', 'local check', 'We couldn’t verify your sign-in on this device, so the assignment wasn’t sent. Try again.'],
    ['es', 'local check', 'No pudimos verificar tu sesión en este dispositivo, por lo que no se envió la asignación. Vuelve a intentarlo.'],
    ['en', 'service refusal', 'The service couldn’t verify your sign-in. Sign in again to save the assignment.'],
    ['es', 'service refusal', 'El servicio no pudo verificar tu sesión. Vuelve a iniciar sesión para guardar la asignación.'],
  ])('explains and announces the %s save outcome for a %s', async (lang, cause, text) => {
    language.member = lang;
    if (cause === 'service refusal') {
      db.state.assignStatus = 401;
      db.state.assignError = { code: 'PGRST301', message: 'JWT expired' };
    }
    await mount();
    await click('Bo Okafor');
    await click(lang === 'en' ? 'I confirm this assignment is correct for this issue.' : 'Confirmo que esta asignación es correcta para este asunto.');
    const save = lang === 'en' ? 'Save assignment' : 'Guardar asignación';
    if (cause === 'local check') db.state.clientError = new WriterSessionChanged();

    await click(save);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(text);
    expect(vi.mocked(queueAccessibilityAnnouncement).mock.calls.at(-1)?.[0]).toBe(text);
    expect(db.state.rpcCalls.filter(([name]) => name === 'assign_member_case')).toHaveLength(cause === 'local check' ? 0 : 1);
    expect(db.state.row.steward_user_id).toBe('steward-a');
    expect(button('Bo Okafor')?.getAttribute('aria-pressed')).toBe('true');
    expect(button(save)?.disabled).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('offers a retry when the eligible committee members cannot load', async () => {
    db.state.loadError = { message: 'coordinator role and MFA required' };
    await mount();
    expect(host.textContent).toContain('Eligible assignees couldn’t be loaded.');
    db.state.loadError = null;
    await click('Try again');
    expect(host.textContent).toContain('Assigned committee member: Avery Lind');
  });

  it('has the issue page read again when a refresh or a refusal can show a committee member somebody else chose', async () => {
    db.state.compares = true;
    const onRefresh = vi.fn();
    await act(async () => { root.render(createElement(CaseStewardAssignment, { caseID: 'case-4', onSaved, onRefresh })); });
    await settle();
    expect(onRefresh).not.toHaveBeenCalled();
    const save = async () => { await click('Unassigned'); await click('I confirm this assignment is correct for this issue.'); await click('Save assignment'); };
    db.state.row.steward_user_id = 'steward-b';
    await save();
    expect(host.textContent).toContain('nothing was saved');
    expect(onRefresh).toHaveBeenCalledTimes(1);
    db.state.assignError = { code: '', message: 'gateway' }; db.state.assignStatus = 502;
    await click('I confirm this assignment is correct for this issue.'); await click('Save assignment');
    expect(onRefresh).toHaveBeenCalledTimes(1);
    await click('Refresh the issue');
    expect(onRefresh).toHaveBeenCalledTimes(2);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('speaks Spanish for a Spanish-language campaign lead', async () => {
    language.member = 'es';
    await mount();
    for (const text of ['Asignación del asunto', 'Comité asignado: Avery Lind', 'Elige al miembro del comité', 'Sin asignar', 'Guardar asignación']) expect(host.textContent).toContain(text);
  });

  it('is shown on the issue screen for the campaign lead hat only', () => {
    const screen = readFileSync(fileURLToPath(new NodeURL('../../app/issue/[id].tsx', import.meta.url)), 'utf8');
    expect(screen).toContain("{mode === 'authenticated' && coordinatorAccess && detail ? <CaseStewardAssignment caseID={item.id} onSaved={afterCaseWrite} onRefresh={refreshCase} /> : null}");
    expect(screen).toContain("const coordinatorAccess = liveStaffHat === 'coordinator';");
  });

  // #9098 part 2: the server's refusal reason reaches the screen.
  it.each<['en' | 'es', string, string]>([
    ['en', 'coordinator role and MFA required', 'This session can’t change the assignment for this issue. The assignment wasn’t saved.'],
    ['es', 'worker outside your scope', 'Tu sesión no permite cambiar la asignación de este asunto. No se guardó la asignación.'],
  ])('explains a 42501 refusal of the save in %s', async (lang, message, text) => {
    language.member = lang;
    db.state.assignStatus = 403;
    db.state.assignError = { code: '42501', message };
    await mount();
    await click('Bo Okafor');
    await click(lang === 'en' ? 'I confirm this assignment is correct for this issue.' : 'Confirmo que esta asignación es correcta para este asunto.');
    await click(lang === 'en' ? 'Save assignment' : 'Guardar asignación');
    expect(host.textContent).toContain(text);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('explains an issue that is no longer visible when saving', async () => {
    db.state.assignStatus = 404;
    db.state.assignError = { code: 'P0002', message: 'case not found' };
    await mount();
    await click('Bo Okafor'); await click('I confirm this assignment is correct for this issue.'); await click('Save assignment');
    expect(host.textContent).toContain('This issue is no longer available to you. Nothing was changed.');
  });

  it.each<[string, { code: string; message: string }, string]>([
    ['42501', { code: '42501', message: 'coordinator role and MFA required' }, 'Your role or two-step verification doesn’t allow issue assignment right now. Work as Campaign lead with two-step verification complete, then try again.'],
    ['P0002', { code: 'P0002', message: 'case not found' }, 'This issue is no longer available to you.'],
    ['an unknown code', { code: 'XX000', message: 'boom' }, 'Eligible assignees couldn’t be loaded.'],
  ])('explains %s when the eligible committee members cannot load', async (_label, error, text) => {
    db.state.candidateError = error;
    await mount();
    expect(host.textContent).toContain(text);
    expect(button('Try again')).toBeTruthy();
  });

  it('saves once on two presses in the same turn', async () => {
    await mount();
    await click('Bo Okafor'); await click('I confirm this assignment is correct for this issue.');
    const save = button('Save assignment');
    await act(async () => { save!.click(); save!.click(); });
    await settle();
    expect(db.state.rpcCalls.filter(([name]) => name === 'assign_member_case')).toHaveLength(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});


// #16618: a Grievance coordinator somebody else named meanwhile is never replaced unseen. The
// stand-in keeps the rule of 20261221067273.
const COORDINATOR_WORDS = {
  en: { choose: 'Choose the campaign lead', confirm: 'I confirm this assignment is correct for this issue.', save: 'Save assignment', refresh: 'Refresh the issue', retry: 'Retry assignment', saved: 'Assignment saved.',
    changed: 'This issue has a different campaign lead since you opened it, so nothing was saved just now. It is now: Luis Ortega. If you still want this change, confirm and save again.',
    nobody: 'Nobody has that role on the issue now.', gone: 'This issue is no longer available to you.' },
  es: { choose: 'Elegir líder de campaña', confirm: 'Confirmo que esta asignación es correcta para este asunto.', save: 'Guardar asignación', refresh: 'Actualizar el asunto', retry: 'Volver a intentar la asignación', saved: 'La asignación se guardó.',
    changed: 'Este asunto tiene otro líder de campaña desde que lo abriste, así que no se guardó nada en este momento. Ahora es: Luis Ortega. Si aún quieres este cambio, confirma y guarda de nuevo.',
    nobody: 'Ahora nadie tiene ese rol en el asunto.', gone: 'Este asunto ya no está disponible para ti.' },
};
describe.each<'en' | 'es'>(['en', 'es'])('a campaign lead saved over the one the card showed, in %s', (locale) => {
  const words = COORDINATOR_WORDS[locale];
  const saves = () => db.state.rpcCalls.filter(([name]) => name === 'assign_member_case').map(([, args]) => args);
  const luis = () => { db.state.row.coordinator_user_id = 'coordinator-l'; };
  const heard = () => vi.mocked(queueAccessibilityAnnouncement).mock.calls.map(([line]) => line);
  beforeEach(() => {
    language.member = locale;
    db.state.row.coordinator_user_id = null;
    vi.mocked(queueAccessibilityAnnouncement).mockClear();
    Object.assign(db.state, { compares: true, comparesCoordinator: true, atTheSave: null, caseGone: false });
    db.state.candidates = [...db.state.candidates as object[], { userId: 'coordinator-l', fullName: 'Luis Ortega', roles: ['coordinator'] }];
  });
  afterEach(() => { Object.assign(db.state, { comparesCoordinator: false, atTheSave: null, caseGone: false }); });
  const choose = async () => { await mount(); await click(words.choose); await click('Cam Reyes'); await click(words.confirm); };

  it('names both people the card showed, and only the committee member without a change of campaign lead', async () => {
    await choose(); await click(words.save);
    expect(saves()).toEqual([{ p_case_id: 'case-4', p_steward: '00000000-0000-0000-0000-000000000000', p_coordinator: 'coordinator-c', p_expected_steward_id: 'steward-a', p_expected_coordinator_id: null }]);
    await click('Bo Okafor'); await click(words.confirm); await click(words.save);
    expect(saves()[1]).toEqual({ p_case_id: 'case-4', p_steward: 'steward-b', p_coordinator: '00000000-0000-0000-0000-000000000000', p_expected_steward_id: 'steward-a' });
  });

  it('uses the form without the campaign lead where the database does not know the other', async () => {
    db.state.comparesCoordinator = false;
    await choose(); await click(words.save);
    expect(saves().map((args) => 'p_expected_coordinator_id' in args)).toEqual([true, false]);
    expect(db.state.row.coordinator_user_id).toBe('coordinator-c');
  });

  it.each(['before the press', 'in the last moment'])('replaces nobody a colleague named %s, says who it is, and saves after a new confirmation', async (moment) => {
    await choose();
    if (moment === 'before the press') luis(); else db.state.atTheSave = luis;
    await click(words.save);
    expect(db.state.row.coordinator_user_id).toBe('coordinator-l');
    expect(saves()).toHaveLength(moment === 'before the press' ? 0 : 1);
    expect(host.textContent).toContain(words.changed);
    expect([...host.querySelectorAll('[role="alert"]')].map((node) => node.textContent)).toContain(words.changed);
    expect(onSaved).not.toHaveBeenCalled();
    expect(button(words.save)?.disabled).toBe(true);
    await click(words.confirm); await click(words.save);
    expect(db.state.row).toMatchObject({ steward_user_id: 'steward-a', coordinator_user_id: 'coordinator-c' });
    expect(saves().at(-1)).toMatchObject({ p_expected_coordinator_id: 'coordinator-l' });
  });

  it('says so when nobody has the role any more', async () => {
    luis(); await choose();
    db.state.row.coordinator_user_id = null;
    await click(words.save);
    expect(saves()).toEqual([]);
    expect(host.textContent).toContain(words.nobody);
  });

  it('counts the same person as saved, and sends nothing', async () => {
    await choose(); db.state.row.coordinator_user_id = 'coordinator-c';
    await click(words.save);
    expect(saves()).toEqual([]);
    expect(host.textContent).toContain(words.saved); expect(heard()).toContain(words.saved);
  });

  it('asks for a new confirmation when a colleague named somebody after a press without an answer', async () => {
    await choose();
    db.state.assignError = { code: '', message: 'gateway' }; db.state.assignStatus = 502;
    await click(words.save);
    db.state.assignError = null; luis();
    await click(words.refresh);
    expect(host.textContent).toContain(words.changed);
    expect(button(words.save)?.disabled).toBe(true);
    await click(words.confirm); await click(words.save);
    expect(db.state.row.coordinator_user_id).toBe('coordinator-c');
  });

  it.each(['before the press', 'in the last moment'])('tells who may no longer open the issue only that, %s', async (moment) => {
    await choose();
    const gone = () => { luis(); db.state.caseGone = true; };
    if (moment === 'before the press') gone(); else db.state.atTheSave = gone;
    await click(words.save);
    expect(host.textContent).toContain(words.gone);
    for (const name of ['Luis Ortega', 'Cam Reyes', 'Avery Lind', words.changed]) expect(host.textContent).not.toContain(name);
    // Heard as well: the stand-in gives both kinds of announcement one ear.
    const spoken = heard();
    expect(spoken.at(-1)).toContain(words.gone);
    expect(spoken.join(' ')).not.toMatch(/different Grievance coordinator|cambió desde que lo abriste/);
  });

  it('says the same when it was the committee member who changed', async () => {
    await mount(); await click('Bo Okafor'); await click(words.confirm);
    db.state.atTheSave = () => { db.state.row.steward_user_id = 'steward-far'; db.state.caseGone = true; };
    await click(words.save);
    const spoken = heard();
    expect(spoken.at(-1)).toContain(words.gone);
    expect(host.textContent).toContain(words.gone);
    expect(`${spoken.join(' ')} ${host.textContent}`).not.toMatch(/different Steward|tiene otro Comité/);
  });
});

it('assigns a campaign lead and clears that role without touching the committee member', async () => {
  await mount();
  await click('Choose the campaign lead');
  await click('Cam Reyes');
  await click('I confirm this assignment is correct for this issue.');
  await click('Save assignment');
  expect(db.state.row).toMatchObject({ steward_user_id: 'steward-a', coordinator_user_id: 'coordinator-c' });
  await click('No assigned campaign lead');
  await click('I confirm this assignment is correct for this issue.');
  await click('Save assignment');
  expect(db.state.row).toMatchObject({ steward_user_id: 'steward-a', coordinator_user_id: null });
  expect(db.state.rpcCalls.filter(([name]) => name === 'assign_member_case').map(([, args]) => args)).toEqual([
    { p_case_id: 'case-4', p_steward: '00000000-0000-0000-0000-000000000000', p_coordinator: 'coordinator-c' },
    { p_case_id: 'case-4', p_steward: '00000000-0000-0000-0000-000000000000', p_coordinator: null },
  ]);
});

it('does not allow indistinguishable Unicode names or raw identifiers to be selected', async () => {
  db.state.candidates = [
    { userId: 'a', fullName: 'Ｃam  Reyes', roles: ['coordinator'] },
    { userId: 'b', fullName: 'cam reyes', roles: ['coordinator'] },
    { userId: 'c', fullName: '3af329d1-cf0d-492f-8b7c-1bd012fbcc65', roles: ['coordinator'] },
  ];
  await mount();
  await click('Choose the campaign lead');
  expect(host.textContent).not.toMatch(/Reyes|3af329d1/i);
  expect(host.textContent).toContain('This name is missing or indistinguishable.');
});

it('does not dispatch with a same-account replacement login, even before the route rerenders', async () => {
  await mount();
  await click('Bo Okafor');
  await click('I confirm this assignment is correct for this issue.');
  language.auth.mockResolvedValue(staffCaseTestSession('member-a', replacementLogin));
  await click('Save assignment');
  expect(db.state.rpcCalls.some(([name]) => name === 'assign_member_case')).toBe(false);
  expect(onSaved).not.toHaveBeenCalled();
});

it('does not publish an acknowledged assignment after a same-account replacement during the write', async () => {
  await mount();
  await click('Bo Okafor');
  await click('I confirm this assignment is correct for this issue.');
  let finish!: (reply: Awaited<ReturnType<typeof db.backend.rpc>>) => void;
  const write = vi.spyOn(db.backend, 'rpc').mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  try {
    await click('Save assignment');
    expect(write).toHaveBeenCalledWith('assign_member_case', expect.anything());
    language.auth.mockResolvedValue(staffCaseTestSession('member-a', replacementLogin));
    await act(async () => finish({ data: null, error: null, status: 204 }));
    expect(host.textContent).toContain('Assigned committee member: Avery Lind');
    expect(host.textContent).not.toContain('Assignment saved.');
    expect(onSaved).not.toHaveBeenCalled();
  } finally { write.mockRestore(); }
});

it('does not publish an assignment read if the original login was replaced while it was in flight', async () => {
  const real = db.backend.rpc;
  let finish!: () => void;
  const request = vi.spyOn(db.backend, 'rpc').mockImplementationOnce((...args) => new Promise((resolve) => {
    finish = () => { resolve(real(...args)); };
  }));
  try {
    await mount();
    expect(request).toHaveBeenCalledWith('list_member_case_assignment_candidates', { p_case_id: 'case-4' });
    language.auth.mockResolvedValue(staffCaseTestSession('member-a', replacementLogin));
    await act(async () => finish());
    expect(host.textContent).not.toContain('Assigned committee member: Avery Lind');
    expect(button('Bo Okafor')).toBeUndefined();
  } finally { request.mockRestore(); }
});

it('allows a token refresh within the same login', async () => {
  await mount();
  await click('Bo Okafor');
  await click('I confirm this assignment is correct for this issue.');
  language.auth.mockResolvedValue(staffCaseTestSession('member-a', undefined, 1));
  await click('Save assignment');
  expect(onSaved).toHaveBeenCalledOnce();
  expect(host.textContent).toContain('Assigned committee member: Bo Okafor');
});
