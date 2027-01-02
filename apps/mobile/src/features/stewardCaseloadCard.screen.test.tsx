// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import type { ChapterCaseDeadline, ChapterCaseRow } from '../services/chapterCaseQueue';

// REQ-UNIONGROUND-COORDINATOR-CASELOAD-BALANCING-20261218 (#14676):
// the phone Case queue's Caseload by steward. Open and overdue cases per
// steward of the chapter, from the queue's own active cases, the chapter's
// average, the mark on stewards well above it, and Reassign through the
// phone's Case assignment card with the updated_case access entry after it.
const state = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  mode: 'authenticated' as string,
  roster: [] as unknown[] | Error,
  chapters: [] as { id: string; name: string }[] | Error,
  stewards: vi.fn<(chapterID: string) => Promise<unknown[]>>(),
  receipt: 'recorded' as string,
  recordCaseAccess: vi.fn<(...args: unknown[]) => Promise<string>>(),
  push: vi.fn<(href: string) => void>(),
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/StatusPill', () => ({ StatusPill: ({ label }: { label: string }) => h('span', null, `[${label}]`) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ destructive: '#a00' }) }));
vi.mock('../lib/useNativeUi', () => ({
  useNativeUi: () => ({ language: state.language, locale: state.language === 'es' ? 'es-US' : 'en-US', t: (key: string, values: Record<string, string> = {}) => key.replace(/\{(\w+)\}/gu, (whole, name: string) => values[name] ?? whole) }),
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ mode: state.mode, session: { user: { id: 'coordinator-1' } }, organizationID: 'org-1' }) }));
vi.mock('../lib/useBusinessWriter', () => ({ useBusinessWriter: () => ({ userId: 'coordinator-1' }) }));
vi.mock('../services/staffRoster', () => ({
  loadStaffRoster: async () => { if (state.roster instanceof Error) throw state.roster; return state.roster; },
  loadChapterStewards: (chapterID: string) => state.stewards(chapterID),
}));
vi.mock('../services/chapterCaseQueue', () => ({
  loadCoordinatorChapters: async () => { if (state.chapters instanceof Error) throw state.chapters; return state.chapters; },
}));
vi.mock('../services/caseAccessHistory', () => {
  state.recordCaseAccess.mockImplementation(async () => state.receipt);
  return { recordCaseAccess: (...args: unknown[]) => state.recordCaseAccess(...args), CASE_ACCESS_FAILURE_COPY: { updated_case: { refused: 'The issue was saved, but its access-history entry was refused.' } } };
});
vi.mock('./CaseStewardAssignment', () => ({
  CaseStewardAssignment: ({ caseID, onSaved }: { caseID: string; onSaved: () => Promise<void> }) =>
    h('button', { type: 'button', 'aria-label': `Save assignment for ${caseID}`, onClick: () => { void onSaved(); } }, 'assignment card'),
}));

import { StewardCaseloadCard } from './StewardCaseloadCard';

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount(); screen = null;
  state.language = 'en'; state.mode = 'authenticated'; state.roster = []; state.receipt = 'recorded'; state.chapters = []; state.stewards.mockReset();
});

const CHAPTER = 'chapter-a';
const row = (id: string, stewardID: string | null, extra: Partial<ChapterCaseRow> = {}): ChapterCaseRow => ({
  id, reference: `G-${id}`, title: null, caseType: 'Discipline', step: 'Step 1', status: 'active', updatedAt: null, ownerID: `member-${id}`,
  stewardID, stewardName: stewardID ? `Name ${stewardID}` : null, deadline: '2099-01-01', deadlineTimeZone: 'America/New_York', ...extra,
});
const rows = [row('1', 's1', { deadline: '2020-01-01' }), row('2', 's1'), row('3', 's1'), row('4', 's1'), row('5', null)];
const roster = [
  { userId: 's1', fullName: 'Name s1', chapterId: CHAPTER, roles: ['steward'] },
  { userId: 's2', fullName: 'Ben committee member', chapterId: CHAPTER, roles: ['steward'] },
  { userId: 's9', fullName: 'Other Campaign', chapterId: 'chapter-b', roles: ['steward'] },
];
const show = async (props: Partial<{ deadlines: readonly ChapterCaseDeadline[] | null | 'failed'; capped: boolean; onRefresh: () => void }> = {}) => {
  screen = await render(h(StewardCaseloadCard, { chapterID: CHAPTER, rows, deadlines: [], capped: false, onRefresh: () => undefined, ...props }));
  await press(document.body);
  return screen;
};

describe('Caseload by committee member on the phone Issue queue (#14676)', () => {
  it('shows open and overdue issues per committee member, the average, the mark, and a committee member with none at zero', async () => {
    state.roster = roster;
    const { container } = await show();
    const text = container.textContent ?? '';
    expect(text).toContain('Caseload by committee member');
    expect(text).toContain('Campaign average: 2 open issues per committee member.');
    expect(text).toContain('1 open issue has no committee member.');
    expect(text).toContain('Name s14 open · 1 overdue');
    expect(text).toContain('[Well above average]');
    expect(text).toContain('Ben committee member0 open');
    expect(text).not.toContain('Other Campaign');
    expect(getExposed(container, 'Show issues, Name s1, 4 open, 1 overdue, Well above average')).toBeTruthy();
  });

  it('opens a committee member’s issues and reassigns one through the assignment card, recording the updated-case entry', async () => {
    state.roster = roster;
    const refresh = vi.fn();
    const { container } = await show({ onRefresh: refresh });
    await press(getExposed(container, /^Show issues, Name s1/));
    expect(container.textContent).toContain('G-1 · Overdue');
    await press(getExposed(container, 'Reassign G-2'));
    await press(getExposed(container, 'Save assignment for 2'));
    expect(state.recordCaseAccess).toHaveBeenCalledWith({ userId: 'coordinator-1' }, 'updated_case',
      { caseID: '2', subjectUserID: 'member-2', actorUserID: 'coordinator-1', organizationID: 'org-1' });
    await press(getExposed(container, 'Refresh the counts'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  // #14829 area 2: a case under an expanded steward opens its case file, with
  // its title beside the reference; Reassign stays.
  it('opens each issue file from the expanded committee member, beside Reassign', async () => {
    state.roster = roster;
    state.push.mockClear();
    const { container } = await show();
    await press(getExposed(container, /^Show issues, Name s1/));
    expect(getExposed(container, 'Reassign G-4')).toBeTruthy();
    await press(getExposed(container, 'Open G-4'));
    expect(state.push).toHaveBeenCalledExactlyOnceWith('/issue/4');
  });

  // #16459: the queue holds every chapter the coordinator covers; the counts are of
  // one chapter at a time, and a chapter only a shared case comes from is not offered.
  it.each<['en' | 'es', string, string]>([
    ['en', 'Campaign: Cedar', 'Campaign: Birch'],
    ['es', 'Campaña: Cedar', 'Campaña: Birch'],
  ])('counts another covered campaign on request in %s', async (language, before, after) => {
    state.language = language; state.roster = roster;
    state.chapters = [{ id: CHAPTER, name: 'Cedar' }, { id: 'chapter-b', name: 'Birch' }, { id: 'chapter-d', name: 'Dogwood' }];
    state.stewards.mockResolvedValue([{ userId: 's9', fullName: 'Other Campaign', chapterId: 'chapter-b', roles: ['steward'] }]);
    const others = [row('8', 's9', { chapterID: 'chapter-b', chapterName: 'Birch' }), row('9', null, { chapterID: 'chapter-c', chapterName: 'Shared only' })];
    screen = await render(h(StewardCaseloadCard, { chapterID: CHAPTER, rows, others, deadlines: [], capped: false, onRefresh: () => undefined }));
    const { container } = screen;
    await press(document.body);
    expect(container.textContent).toContain('Name s1');
    await press(getExposed(container, before));
    expect(container.textContent).not.toMatch(/Dogwood|Shared only/u);
    await press(getExposed(container, 'Birch'));
    await press(document.body);
    expect(state.stewards).toHaveBeenCalledExactlyOnceWith('chapter-b');
    expect(getExposed(container, after)).toBeTruthy();
    expect(container.textContent).toContain('Other Campaign');
    expect(container.textContent).not.toContain('Name s1');
  });

  it('stays with the open campaign when the covered campaigns do not load', async () => {
    state.roster = roster; state.chapters = new Error('offline');
    screen = await render(h(StewardCaseloadCard, { chapterID: CHAPTER, rows, others: [row('8', 's9', { chapterID: 'chapter-b' })], deadlines: [], capped: false, onRefresh: () => undefined }));
    await press(document.body);
    expect(screen.container.textContent).toContain('Name s1');
    expect(screen.container.textContent).not.toContain('Campaign:');
  });

  it('names an issue by its title when it has one', async () => {
    screen = await render(h(StewardCaseloadCard, { chapterID: CHAPTER, rows: [row('7', 's1', { title: 'Shift swap refused' })], deadlines: [], capped: false, onRefresh: () => undefined }));
    await press(document.body);
    await press(getExposed(screen.container, /^Show issues, Name s1/));
    expect(screen.container.textContent).toContain('G-7 · Shift swap refused');
    expect(getExposed(screen.container, 'Open G-7')).toBeTruthy();
  });

  it('says when the access-history entry after a reassignment was not recorded', async () => {
    state.receipt = 'refused';
    const { container } = await show();
    await press(getExposed(container, /^Show issues, Name s1/));
    await press(getExposed(container, 'Reassign G-3'));
    await press(getExposed(container, 'Save assignment for 3'));
    await press(document.body);
    expect(container.textContent).toContain('The issue was saved, but its access-history entry was refused.');
  });

  it('offers no Reassign outside a signed-in session', async () => {
    state.mode = 'preview';
    const { container } = await show();
    await press(getExposed(container, /^Show issues, Name s1/));
    expect(container.textContent).not.toContain('Reassign');
    expect(getExposed(container, 'Open G-1')).toBeTruthy();
  });

  it('hides overdue figures it could not read, says the count is capped, and keeps committee members with issues when the roster fails', async () => {
    state.roster = new Error('roster down');
    const { container } = await show({ deadlines: 'failed', capped: true });
    const text = container.textContent ?? '';
    expect(text).not.toContain('1 overdue');
    expect(text).not.toContain('Ben committee member');
    expect(text).toContain('Only the first 5 active issues of this campaign are counted.');
    expect(text).toContain('Overdue counts didn’t load, so none are shown. Open counts are current.');
    expect(text).toContain('The committee member list didn’t load, so only committee members with open issues are shown.');
  });

  // #14783: a row that is not active is not an open case.
  it('leaves an issue that is not active out of the counts', async () => {
    state.roster = roster;
    screen = await render(h(StewardCaseloadCard, { chapterID: CHAPTER, rows: [...rows, row('6', 's1', { status: 'resolved', deadline: '2020-01-01' })], deadlines: [], capped: false, onRefresh: () => undefined }));
    await press(document.body);
    expect(screen.container.textContent).toContain('Name s14 open · 1 overdue');
  });

  it('reads in Spanish', async () => {
    state.language = 'es';
    state.roster = roster;
    const { container } = await show();
    const text = container.textContent ?? '';
    expect(text).toContain('Carga de asuntos por miembro del comité');
    expect(text).toContain('Promedio de la campaña: 2 asuntos abiertos por miembro del comité.');
    expect(text).toContain('4 abiertos · 1 con plazo vencido');
    expect(text).toContain('[Muy por encima del promedio]');
    expect(text).toContain('1 asunto abierto no tiene miembro del comité.');
  });
});
