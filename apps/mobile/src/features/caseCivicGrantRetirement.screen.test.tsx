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
  steward: 'steward-a',
  proof: 'current' as 'current' | 'unavailable' | 'changed',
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
  readCaseDeadline: async () => null,
  changeCaseDeadline: (...args: unknown[]) => port.write('coordinator-deadline', ...args),
}));
vi.mock('../services/caseAssignment', async original => ({
  ...(await original() as typeof import('../services/caseAssignment')),
  loadCaseAssignment: async () => ({ stewardUserID: port.steward, stewards: [{ userId: 'steward-b', fullName: 'Second committee member', roles: ['steward'] }] }),
  assignCaseSteward: async (...args: unknown[]) => { await port.write('assignment', ...args); port.steward = String(args[2]); },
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
beforeEach(() => { port.grant = false; port.steward = 'steward-a'; port.proof = 'current'; port.pick = Date.parse('2026-12-15T17:00:00Z'); port.write.mockReset().mockResolvedValue(undefined); });
afterEach(async () => { await act(async () => { for (const finish of releases) finish(); }); releases.clear(); await view?.unmount(); view = null; setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('confirmed organization campaign lead grant on %s', (platform: 'ios' | 'android') => {
  async function pick(label: string, mode: 'date' | 'datetime' = 'datetime') {
    await press(getExposed(view!.container, `${label}: ${mode === 'date' ? 'Choose a date' : 'Choose date and time'}`));
    if (platform === 'android') { await press(getExposed(view!.container, 'Pick date')); if (mode === 'datetime') await press(getExposed(view!.container, 'Pick time')); }
    else await press(getExposed(view!.container, `Pick ${mode}`));
  }
  it.each<'contact' | 'deadline'>(['contact', 'deadline'])('holds campaign lead %s and settles its own fields after the grant', async (operation: 'contact' | 'deadline') => {
    setPlatform(platform); const held = deferred(); port.write.mockImplementation(async () => held.promise);
    const changed = vi.fn(async () => null);
    const element = () => h(CoordinatorCaseWritesCard, { caseID: 'case-a', currentDeadline: null, onChanged: changed, onRefresh: changed });
    view = await render(element());
    const field = operation === 'contact' ? 'Contact summary' : 'Reason for change';
    const action = operation === 'contact' ? 'Log contact' : 'Save the new deadline';
    await type(getExposed(view.container, field), 'The campaign lead accepted this change.');
    if (operation === 'contact') {
      // #12809: type and direction start unchosen.
      await press(getExposed(view.container, 'Management')); await press(getExposed(view.container, 'Phone')); await press(getExposed(view.container, 'Outbound'));
      port.pick = Date.parse('2026-11-18T15:00:00Z');
    }
    await pick(operation === 'contact' ? 'Contacted at' : 'Next deadline', operation === 'contact' ? 'datetime' : 'date');
    await press(getExposed(view.container, action)); expect(port.write).toHaveBeenCalledOnce();
    port.grant = true; await view.rerender(element()); await settle();
    await press(getExposed(view.container, action)); expect(port.write).toHaveBeenCalledOnce();
    await act(async () => held.finish()); await settle();
    expect((getExposed(view.container, field) as HTMLTextAreaElement).value).toBe(''); expect(changed).not.toHaveBeenCalled();
  });
  it.each<'unavailable' | 'changed' | 'grant'>(['unavailable', 'changed', 'grant'])('keeps an accepted committee member note under %s proof and clears its sent draft', async (proof: 'unavailable' | 'changed' | 'grant') => {
    setPlatform(platform); const held = deferred(); port.write.mockImplementation(async () => held.promise);
    const saved = vi.fn(async (): Promise<'shown'> => 'shown');
    const element = () => h(StewardCaseNoteCard, { caseID: 'case-a', onSaved: saved, onRefresh: saved });
    view = await render(element()); await type(getExposed(view.container, 'Issue note'), 'The accepted committee member note.');
    await press(getExposed(view.container, 'Save issue note')); expect(port.write).toHaveBeenCalledOnce();
    if (proof === 'grant') { port.grant = true; await view.rerender(element()); }
    else port.proof = proof;
    await act(async () => held.finish()); await settle();
    expect((getExposed(view.container, 'Issue note') as HTMLTextAreaElement).value).toBe('');
    expect(view.container.textContent).toContain(proof === 'unavailable' ? 'Issue note saved, but the issue timeline could not be updated.' : 'Issue note saved.');
    expect(saved).not.toHaveBeenCalled();
    await press(getExposed(view.container, 'Save issue note')); expect(port.write).toHaveBeenCalledOnce();
  });
  it('keeps a campaign lead note locked until its own write settles, then clears the accepted draft', async () => {
    setPlatform(platform); const held = deferred(); port.write.mockImplementation(async () => held.promise);
    const changed = vi.fn(async () => null);
    const element = () => h(CoordinatorCaseWritesCard, { caseID: 'case-a', currentDeadline: null, onChanged: changed, onRefresh: changed });
    view = await render(element()); await type(getExposed(view.container, 'Issue note'), 'The composing campaign lead note.');
    await press(getExposed(view.container, 'Add issue note')); expect(port.write).toHaveBeenCalledOnce();
    port.grant = true; await view.rerender(element()); await settle();
    expect(getExposed(view.container, 'Add issue note').getAttribute('aria-disabled')).toBe('true');
    await press(getExposed(view.container, 'Add issue note')); expect(port.write).toHaveBeenCalledOnce();
    await act(async () => held.finish()); await settle();
    expect((getExposed(view.container, 'Issue note') as HTMLTextAreaElement).value).toBe('');
    expect(view.container.textContent).toContain('Issue note saved.'); expect(changed).not.toHaveBeenCalled();
    await press(getExposed(view.container, 'Add issue note')); expect(port.write).toHaveBeenCalledOnce();
  });
  it('keeps an assignment locked and drops its acknowledgement when the scope retires', async () => {
    setPlatform(platform); const held = deferred(); port.write.mockImplementation(async () => held.promise);
    const saved = vi.fn(); const element = () => h(CaseStewardAssignment, { caseID: 'case-a', onSaved: saved });
    view = await render(element()); await settle();
    await press(getExposed(view.container, 'Second committee member')); await press(getExposed(view.container, 'I confirm this assignment is correct for this issue.'));
    await press(getExposed(view.container, 'Save assignment')); expect(port.write).toHaveBeenCalledOnce();
    port.grant = true; await view.rerender(element()); await settle();
    expect(getExposed(view.container, /^(Save assignment|Saving assignment…)$/).getAttribute('aria-disabled')).toBe('true');
    await act(async () => held.finish()); await settle();
    expect(view.container.textContent).not.toContain('Assignment saved.'); expect(saved).not.toHaveBeenCalled();
    await press(getExposed(view.container, 'Save assignment')); expect(port.write).toHaveBeenCalledOnce();
  });
});
