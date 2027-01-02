// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({
  grant: false, pick: Date.parse('2026-12-15T17:00:00Z'),
  write: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  proof: 'current' as 'current' | 'unavailable' | 'changed',
  decision: 'approved' as 'approved' | 'denied',
}));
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
  memberLanguage: 'en', mode: 'authenticated', session: { user: { id: 'person-a' }, access_token: 'fixture-a' },
  organizationID: 'org-a', dashboard: { member: { chapterID: 'chapter-a' } },
  chapterMemberships: [{ chapterID: 'chapter-a', selected: true }],
  authorizedRoles: ['coordinator'], chapterRoles: ['coordinator'],
  organizationRoles: port.grant ? ['coordinator'] : [], chosenStaffRole: 'coordinator',
  resumeDraftReads: { dashboard: true, memberships: true, staff: true },
}) };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({
  ...stubSessionWriter(() => ({}), 'person-a'), check: async () => port.proof,
}) }));
vi.mock('../services/coordinatorCaseWrites', async original => ({
  ...(await original() as typeof import('../services/coordinatorCaseWrites')),
  addCoordinatorCaseNote: (...args: unknown[]) => String(args[2]).trim() ? port.write('coordinator-note', ...args) : Promise.reject(new Error('Empty note refused')),
  logCoordinatorCaseContact: (...args: unknown[]) => port.write('coordinator-contact', ...args),
  changeCaseDeadline: (...args: unknown[]) => port.write('coordinator-deadline', ...args),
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
import { StewardCaseNoteCard } from './StewardCaseNoteCard';

let view: Rendered | null = null;
const releases = new Set<() => void>();
function deferred() { let finish = () => {}; const promise = new Promise<void>(resolve => { finish = resolve; }); releases.add(finish); return { promise, finish }; }
const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); };
beforeEach(() => { clearHeldDrafts(); });
beforeEach(() => { port.grant = false; port.proof = 'current'; port.pick = Date.parse('2026-12-15T17:00:00Z'); port.decision = 'approved'; port.write.mockReset().mockResolvedValue(undefined); });
afterEach(async () => { await act(async () => { for (const finish of releases) finish(); }); releases.clear(); await view?.unmount(); view = null; setPlatform('ios'); });

// R-9387R's mounted probe: the write has already been acknowledged, then a
// confirmed organization coordinator grant retires its ticket DURING reread.
// The same person/case stays mounted. Local status must settle without
// authorizing an old shared follow-up or offering the accepted draft again.
describe.each<'ios' | 'android'>(['ios', 'android'])('post-save reread retirement on %s', (platform: 'ios' | 'android') => {
  async function grant(element: () => ReturnType<typeof h>) {
    port.grant = true;
    await view!.rerender(element());
    await settle();
  }
  async function pickDue() {
    await press(getExposed(view!.container, 'Due date and time: Choose date and time'));
    if (platform === 'android') {
      await press(getExposed(view!.container, 'Pick date'));
      await press(getExposed(view!.container, 'Pick time'));
    } else await press(getExposed(view!.container, 'Pick datetime'));
  }
  beforeEach(() => setPlatform(platform));

  it.each<'save' | 'refresh'>(['save', 'refresh'])('committee member note settles its %s reread and permits a new note', async (boundary: 'save' | 'refresh') => {
    const reading = deferred();
    const saved = vi.fn(async (): Promise<'shown' | 'stale'> => boundary === 'save' ? (await reading.promise, 'shown') : 'stale');
    const refresh = vi.fn(async (): Promise<'shown'> => { await reading.promise; return 'shown'; });
    const element = () => h(StewardCaseNoteCard, { caseID: 'case-a', onSaved: saved, onRefresh: refresh });
    view = await render(element());
    await type(getExposed(view.container, 'Issue note'), 'First accepted committee member note.');
    await press(getExposed(view.container, 'Save issue note')); await settle();
    if (boundary === 'refresh') await press(getExposed(view.container, 'Refresh the issue'));
    expect(view.container.textContent).toContain('Updating the issue timeline…');
    await grant(element);
    await act(async () => reading.finish()); await settle();
    expect(view.container.textContent).not.toContain('Updating the issue timeline…');
    expect(view.container.textContent).toContain('Issue note saved, but the issue timeline could not be updated.');
    expect((getExposed(view.container, 'Issue note') as HTMLTextAreaElement).value).toBe('');
    expect(saved).toHaveBeenCalledOnce();
    await type(getExposed(view.container, 'Issue note'), 'Second intentional committee member note.');
    await press(getExposed(view.container, 'Save issue note')); await settle();
    expect(port.write).toHaveBeenCalledTimes(2);
  });

  it.each<'save' | 'refresh' | 'rejected reread'>(['save', 'refresh', 'rejected reread'])('campaign lead settles its %s and permits a new note', async (boundary: 'save' | 'refresh' | 'rejected reread') => {
    const reading = deferred();
    const changed = vi.fn(async () => {
      if (boundary !== 'refresh') await reading.promise;
      if (boundary === 'rejected reread') throw new Error('Read unavailable');
      return null;
    });
    const refresh = vi.fn(async () => { await reading.promise; return null; });
    const element = () => h(CoordinatorCaseWritesCard, { caseID: 'case-a', currentDeadline: null, onChanged: changed, onRefresh: refresh });
    view = await render(element()); await type(getExposed(view.container, 'Issue note'), 'First campaign lead note.');
    await press(getExposed(view.container, 'Add issue note')); await settle();
    if (boundary === 'refresh') await press(getExposed(view.container, 'Refresh the issue'));
    expect(view.container.textContent).toContain('Updating the issue…');
    await grant(element);
    await act(async () => reading.finish()); await settle();
    expect(view.container.textContent).not.toContain('Updating the issue…');
    expect(view.container.textContent).toContain('Issue note saved. This screen could not be refreshed.');
    expect(changed).toHaveBeenCalledOnce();
    expect((getExposed(view.container, 'Issue note') as HTMLTextAreaElement).value).toBe('');
    await type(getExposed(view.container, 'Issue note'), 'Second intentional campaign lead note.');
    await press(getExposed(view.container, 'Add issue note')); await settle();
    expect(port.write).toHaveBeenCalledTimes(2);
  });
});
