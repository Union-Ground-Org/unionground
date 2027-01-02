// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { staffCaseTestSession } from '../testing/staffCaseFixtures';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({
  grant: false, pick: Date.parse('2026-12-15T17:00:00Z'),
  write: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  check: vi.fn<() => Promise<'current' | 'unavailable' | 'changed'>>(),
  stepsRead: vi.fn<() => Promise<{ procedure: null }>>(),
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
  ...stubSessionWriter(() => ({}), 'person-a'), session: async () => staffCaseTestSession('person-a'), check: () => port.check(),
}) }));
vi.mock('../services/coordinatorCaseWrites', async original => ({
  ...(await original() as typeof import('../services/coordinatorCaseWrites')),
  addCoordinatorCaseNote: (...args: unknown[]) => String(args[2]).trim() ? port.write('coordinator-note', ...args) : Promise.reject(new Error('Empty note refused')),
  logCoordinatorCaseContact: (...args: unknown[]) => port.write('coordinator-contact', ...args),
  changeCaseDeadline: (...args: unknown[]) => port.write('coordinator-deadline', ...args),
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
beforeEach(() => { port.grant = false; port.proof = 'current'; port.check.mockReset().mockImplementation(async () => port.proof); port.stepsRead.mockReset().mockResolvedValue({ procedure: null }); port.pick = Date.parse('2026-12-15T17:00:00Z'); port.decision = 'approved'; port.assignment = 'steward-a'; port.assignmentRead.mockReset().mockImplementation(async () => ({ caseID: 'case-a', subjectUserID: 'member-a', organizationID: 'org-a', stewardUserID: port.assignment, stewards: [{ userId: 'steward-a', fullName: 'First committee member', roles: ['steward'] }, { userId: 'steward-b', fullName: 'Second committee member', roles: ['steward'] }] })); port.write.mockReset().mockResolvedValue(undefined); });
afterEach(async () => { await act(async () => { for (const finish of releases) finish(); }); releases.clear(); await view?.unmount(); view = null; setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('complete issue operation on %s', platform => {
  beforeEach(() => setPlatform(platform));
  it.each<'note' | 'coordinator' | 'assignment'>(['note','coordinator','assignment'])('keeps %s writes held while a read-only Refresh checks proof', async surface => {
    const follow = vi.fn(async () => null);
    const noteSaved = vi.fn(async ():Promise<'shown'> => 'shown');
    port.proof='unavailable';
    view=await render(surface==='note' ? h(StewardCaseNoteCard,{caseID:'case-a',onSaved:noteSaved,onRefresh:noteSaved})
      : surface==='coordinator' ? h(CoordinatorCaseWritesCard,{caseID:'case-a',currentDeadline:null,onChanged:follow,onRefresh:follow})
      : h(CaseStewardAssignment,{caseID:'case-a'}));await settle();
    if(surface==='assignment') {
      await press(getExposed(view.container,'Second committee member'));
      await press(getExposed(view.container,'I confirm this assignment is correct for this issue.'));
      await press(getExposed(view.container,'Save assignment'));
    } else {
      await type(getExposed(view.container,'Issue note'),'First accepted note.');
      await press(getExposed(view.container,surface==='note'?'Save issue note':'Add issue note'));
    }
    await settle();expect(port.write).toHaveBeenCalledOnce();
    if(surface==='assignment') {
      await press(getExposed(view.container,'First committee member'));
      await press(getExposed(view.container,'I confirm this assignment is correct for this issue.'));
    }
    else await type(getExposed(view.container,'Issue note'),'Another note.');
    const proof=deferred();port.check.mockImplementation(async()=>{await proof.promise;return 'unavailable';});
    await press(getExposed(view.container,'Refresh the issue'));await settle();
    const label=surface==='note'?/^(Save issue note|Saving…)$/ : surface==='coordinator'?'Add issue note' : /^(Save assignment|Saving assignment…)$/;
    expect(getExposed(view.container,label).getAttribute('aria-disabled')).toBe('true');
    expect(getExposed(view.container,label).textContent).not.toContain('Saving');
    await press(getExposed(view.container,label));expect(port.write).toHaveBeenCalledOnce();
    await act(async()=>proof.finish());await settle();
    expect(getExposed(view.container,label).getAttribute('aria-disabled')).not.toBe('true');
  });
  it.each<'proof' | 'follow-up'>(['proof', 'follow-up'])('holds a note through its %s and refuses overlap', async (boundary) => {
    const proof = deferred(); const reading = deferred();
    const noteSaved = vi.fn(async (): Promise<'shown'> => { if (boundary === 'follow-up') await reading.promise; return 'shown'; });
    view = await render(h(StewardCaseNoteCard, { caseID: 'case-a', onSaved: noteSaved, onRefresh: noteSaved })); await settle();
    port.check.mockImplementation(async () => { if (boundary === 'proof') await proof.promise; return 'current'; });
    await type(getExposed(view.container, 'Issue note'), 'First accepted note.');
    const action = /^(Save issue note|Saving…)$/;
    await press(getExposed(view.container, action)); await settle();
    expect(port.write).toHaveBeenCalledOnce();
    expect(getExposed(view.container, action).textContent).toContain('Saving');
    expect((getExposed(view.container, 'Issue note') as HTMLTextAreaElement).disabled).toBe(true);
    expect(getExposed(view.container, action).getAttribute('aria-disabled')).toBe('true');
    await press(getExposed(view.container, action)); expect(port.write).toHaveBeenCalledOnce();
    await act(async () => { proof.finish(); reading.finish(); }); await settle();
    expect(getExposed(view.container, action).getAttribute('aria-disabled')).not.toBe('true');
  });
});
