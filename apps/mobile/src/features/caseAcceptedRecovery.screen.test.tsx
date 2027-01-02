// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { staffCaseTestSession } from '../testing/staffCaseFixtures';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import palette from '../theme/palette.json';
import { calendarDay } from '../services/coordinatorCaseWrites';

const port = vi.hoisted(() => ({
  caseDeadline: '2026-12-01', grant: false, pick: Date.parse('2026-12-15T17:00:00Z'),
  write: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  proof: 'current' as 'current' | 'unavailable' | 'changed',
  decision: 'approved' as 'approved' | 'denied',
  assignment: 'steward-a' as string | null,
  assignmentRead: vi.fn<() => Promise<import('../services/caseAssignment').CaseAssignmentState>>(),
}));
const currentLogin = () => () => true;
vi.mock('../lib/useSessionViewerTimeZone', async () => {
  const { heldClock } = await import('../testing/heldClock');
  return { useSessionViewerTimeZone: () => heldClock };
});
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-operation-key' }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
// #9240 PR E: the case cards' drafts wait in the draft holder; sync this
// fixture into it on each render, as the provider does, and start each
// test with nothing held.
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
  memberLanguage: 'en', mode: 'authenticated', session: staffCaseTestSession('person-a'), captureAccountSessionGuard: currentLogin,
  organizationID: 'org-a', dashboard: { member: { chapterID: 'chapter-a' } },
  chapterMemberships: [{ chapterID: 'chapter-a', selected: true }],
  authorizedRoles: ['coordinator'], chapterRoles: ['coordinator'],
  organizationRoles: port.grant ? ['coordinator'] : [], chosenStaffRole: 'coordinator',
  resumeDraftReads: { dashboard: true, memberships: true, staff: true },
}) };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({
  ...stubSessionWriter(() => ({}), 'person-a'), session: async () => staffCaseTestSession('person-a'), check: async () => port.proof,
}) }));
vi.mock('../services/coordinatorCaseWrites', async original => ({
  ...(await original() as typeof import('../services/coordinatorCaseWrites')),
  addCoordinatorCaseNote: (...args: unknown[]) => String(args[2]).trim() ? port.write('coordinator-note', ...args) : Promise.reject(new Error('Empty note refused')),
  logCoordinatorCaseContact: (...args: unknown[]) => port.write('coordinator-contact', ...args),
  readCaseDeadline: async () => port.caseDeadline,
  changeCaseDeadline: async (...args: unknown[]) => { await port.write('coordinator-deadline', ...args); port.caseDeadline = calendarDay((args[1] as { deadline: Date }).deadline); },
}));
vi.mock('../services/caseAssignment', async original => ({
  ...(await original() as typeof import('../services/caseAssignment')),
  loadCaseAssignment: () => port.assignmentRead(),
  assignCaseSteward: async (...args: unknown[]) => { await port.write('assignment', ...args); port.assignment = args[2] as string | null; },
}));
vi.mock('../services/stewardCaseNote', async original => ({
  ...(await original() as typeof import('../services/stewardCaseNote')),
  addStewardCaseNote: async (...args: unknown[]) => { await port.write('steward-note', ...args); return 'saved-note'; },
}));
vi.mock('../lib/nativeDateTimePicker', async () => {
  const { Pressable, Text } = await import('../testing/reactNativeStandIn');
  return { loadNativeDateTimePicker: () => ({ mode, onChange }: { mode: string; onChange: (event: { type: string; nativeEvent: { timestamp: number } }) => void }) =>
    h(Pressable, { accessibilityLabel: `Pick ${mode}`, onPress: () => onChange({ type: 'set', nativeEvent: { timestamp: port.pick } }) }, h(Text, null, mode)) };
});
import { CoordinatorCaseWritesCard } from './CoordinatorCaseWritesCard';
import { CaseStewardAssignment } from './CaseStewardAssignment';
import { StewardCaseNoteCard } from './StewardCaseNoteCard';

let view: Rendered | null = null;
const releases = new Set<() => void>();
function deferred() { let finish = () => {}; const promise = new Promise<void>(resolve => { finish = resolve; }); releases.add(finish); return { promise, finish }; }
const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); };
beforeEach(() => { clearHeldDrafts(); });
beforeEach(() => { port.caseDeadline = '2026-12-01'; port.grant = false; port.proof = 'current'; port.pick = Date.parse('2026-12-15T17:00:00Z'); port.decision = 'approved'; port.assignment = 'steward-a'; port.assignmentRead.mockReset().mockImplementation(async () => ({ caseID: 'case-a', subjectUserID: 'member-a', organizationID: 'org-a', stewardUserID: port.assignment, stewards: [{ userId: 'steward-a', fullName: 'First committee member', roles: ['steward'] }, { userId: 'steward-b', fullName: 'Second committee member', roles: ['steward'] }] })); port.write.mockReset().mockResolvedValue(undefined); });
afterEach(async () => { await act(async () => { for (const finish of releases) finish(); }); releases.clear(); await view?.unmount(); view = null; setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('accepted issue recovery on %s', platform => {
  beforeEach(() => setPlatform(platform));
  async function grant(element: () => ReturnType<typeof h>) {
    port.grant = true; await view!.rerender(element()); await settle();
  }
  async function pick(label: string, mode: 'date' | 'datetime' = 'datetime') {
    await press(getExposed(view!.container, `${label}: ${mode === 'date' ? 'Choose a date' : 'Choose date and time'}`));
    if (platform === 'android') { await press(getExposed(view!.container, 'Pick date')); if (mode === 'datetime') await press(getExposed(view!.container, 'Pick time')); }
    else await press(getExposed(view!.container, `Pick ${mode}`));
  }
  it('keeps a saved assignment and a read-only retry until the Overview refreshes', async () => {
    const saved = vi.fn(async () => null);
    const refresh = vi.fn<() => Promise<{ id: string } | null>>().mockResolvedValueOnce(null).mockResolvedValue({ id: 'case-a' });
    view = await render(h(CaseStewardAssignment, { caseID: 'case-a', onSaved: saved, onRefresh: refresh })); await settle();
    await press(getExposed(view.container, 'Second committee member'));
    await press(getExposed(view.container, 'I confirm this assignment is correct for this issue.'));
    await press(getExposed(view.container, 'Save assignment')); await settle();
    expect(view.container.textContent).toContain('Assigned committee member: Second committee member');
    expect(view.container.textContent).toContain('Assignment saved. Refresh to see it.');
    await press(getExposed(view.container, 'Refresh the issue')); await settle();
    expect(view.container.textContent).toContain('Assignment saved. Refresh to see it.');
    await press(getExposed(view.container, 'Refresh the issue')); await settle();
    expect(view.container.textContent).not.toContain('Refresh to see it.');
    expect(view.container.textContent).not.toContain('Refresh the issue');
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(saved).toHaveBeenCalledOnce();
    expect(port.write).toHaveBeenCalledOnce();
  });
  it('replaces the assignment Refresh instruction after its confirming read succeeds', async () => {
    port.proof = 'unavailable'; const saved = vi.fn();
    view = await render(h(CaseStewardAssignment, { caseID: 'case-a', onSaved: saved })); await settle();
    await press(getExposed(view.container, 'Second committee member'));
    await press(getExposed(view.container, 'I confirm this assignment is correct for this issue.'));
    await press(getExposed(view.container, 'Save assignment')); await settle();
    expect(view.container.textContent).toContain('Assignment saved. Refresh to see it.');
    port.proof = 'current'; await press(getExposed(view.container, 'Refresh the issue')); await settle();
    expect(view.container.textContent).toContain('Assigned committee member: Second committee member');
    expect(view.container.textContent).toContain('Assignment saved.');
    expect(view.container.textContent).not.toContain('Assignment saved. Refresh to see it.');
    expect(view.container.textContent).not.toContain('Refresh the issue');
    expect(port.write).toHaveBeenCalledOnce(); expect(saved).not.toHaveBeenCalled();
  });
  it('uses the accepted assignment as its baseline and offers a guarded read-only Refresh', async () => {
    port.proof = 'unavailable'; const saved = vi.fn();
    view = await render(h(CaseStewardAssignment, { caseID: 'case-a', onSaved: saved })); await settle();
    await press(getExposed(view.container, 'Second committee member'));
    await press(getExposed(view.container, 'I confirm this assignment is correct for this issue.'));
    await press(getExposed(view.container, 'Save assignment')); await settle();
    expect(view.container.textContent).toContain('Assigned committee member: Second committee member');
    await press(getExposed(view.container, 'First committee member'));
    await press(getExposed(view.container, 'I confirm this assignment is correct for this issue.'));
    expect(getExposed(view.container, 'Save assignment').getAttribute('aria-disabled')).not.toBe('true');
    const reads = port.assignmentRead.mock.calls.length;
    port.proof = 'changed'; await press(getExposed(view.container, 'Refresh the issue')); await settle();
    expect(port.assignmentRead).toHaveBeenCalledTimes(reads);
    port.proof = 'current'; await press(getExposed(view.container, 'Refresh the issue')); await settle();
    expect(port.assignmentRead).toHaveBeenCalledTimes(reads + 1);
    expect(port.write).toHaveBeenCalledOnce(); expect(saved).not.toHaveBeenCalled();
    await press(getExposed(view.container, 'Save assignment')); await settle();
    expect(port.assignment).toBe('steward-a'); expect(port.write).toHaveBeenCalledTimes(2);
  });
  it('never lets a pre-save assignment load restore the former committee member', async () => {
    const reading = deferred(); const writing = deferred(); const saved = vi.fn();
    const element = () => h(CaseStewardAssignment, { caseID: 'case-a', onSaved: saved });
    view = await render(element()); await settle();
    const before = await port.assignmentRead();
    port.write.mockImplementationOnce(async () => writing.promise);
    await press(getExposed(view.container, 'Second committee member'));
    await press(getExposed(view.container, 'I confirm this assignment is correct for this issue.'));
    await press(getExposed(view.container, 'Save assignment')); await settle();
    port.assignmentRead.mockImplementationOnce(async () => { await reading.promise; return before; });
    await grant(element);
    await act(async () => writing.finish()); await settle();
    expect(view.container.textContent).toContain('Assigned committee member: Second committee member');
    await act(async () => reading.finish()); await settle();
    expect(view.container.textContent).toContain('Assigned committee member: Second committee member');
  });
  it('keeps note Refresh through a validation error after an accepted unavailable proof', async () => {
    port.proof = 'unavailable'; const refresh = vi.fn(async (): Promise<'shown'> => 'shown');
    view = await render(h(StewardCaseNoteCard, { caseID: 'case-a', onSaved: refresh, onRefresh: refresh }));
    await type(getExposed(view.container, 'Issue note'), 'Accepted note.'); await press(getExposed(view.container, 'Save issue note')); await settle();
    await press(getExposed(view.container, 'Save issue note')); await settle();
    expect(view.container.textContent).toContain('Write a note of');
    port.proof = 'current'; await press(getExposed(view.container, 'Refresh the issue')); await settle();
    expect(refresh).toHaveBeenCalledOnce(); expect(port.write).toHaveBeenCalledOnce();
  });
  it('keeps campaign lead Refresh after invalid input and compares against the accepted deadline', async () => {
    port.proof = 'unavailable'; const refresh = vi.fn(async () => null);
    view = await render(h(CoordinatorCaseWritesCard, { caseID: 'case-a', currentDeadline: '2026-12-01', onChanged: refresh, onRefresh: refresh }));
    await type(getExposed(view.container, 'Reason for change'), 'First accepted change'); await pick('Next deadline', 'date');
    await press(getExposed(view.container, 'Save the new deadline')); await settle();
    await press(getExposed(view.container, 'Save the new deadline')); await settle();
    expect(getExposed(view.container, 'Refresh the issue')).toBeDefined();
    await type(getExposed(view.container, 'Reason for change'), 'Second intentional change'); port.pick = Date.parse('2026-12-20T17:00:00Z'); await pick('Next deadline', 'date');
    await press(getExposed(view.container, 'Save the new deadline')); await settle();
    expect(port.write.mock.calls.at(-1)?.[2]).toMatchObject({ currentDeadline: '2026-12-15' });
  });
  it('retires the local deadline baseline once newer server props arrive', async () => {
    port.proof = 'unavailable'; const refresh = vi.fn(async () => null); let currentDeadline: string | null = '2026-12-01';
    const element = () => h(CoordinatorCaseWritesCard, { caseID: 'case-a', currentDeadline, onChanged: refresh, onRefresh: refresh });
    view = await render(element());
    await type(getExposed(view.container, 'Reason for change'), 'First accepted change'); await pick('Next deadline', 'date');
    await press(getExposed(view.container, 'Save the new deadline')); await settle();
    currentDeadline = '2026-12-15'; await view.rerender(element()); await settle();
    currentDeadline = '2026-12-01'; port.caseDeadline = '2026-12-01'; await view.rerender(element()); await settle();
    await type(getExposed(view.container, 'Reason for change'), 'Change after a later server reset'); await pick('Next deadline', 'date');
    await press(getExposed(view.container, 'Save the new deadline')); await settle();
    expect(port.write.mock.calls.at(-1)?.[2]).toMatchObject({ currentDeadline: '2026-12-01' });
  });
});
