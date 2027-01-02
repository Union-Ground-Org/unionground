// @vitest-environment jsdom
import { Buffer } from 'node:buffer';
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as standIn from '../testing/reactNativeStandIn';
import type { StaffCaseScope, StaffCaseWrite } from '../services/staffCaseIntake';

const wire = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  language: 'en',
  patterns: vi.fn(),
  opened: vi.fn<(scope: StaffCaseScope) => Promise<StaffCaseWrite>>(),
  fromIssue: vi.fn<(scope: StaffCaseScope, issueId: string, fields: { title: string; description: string }) => Promise<StaffCaseWrite>>(),
  search: vi.fn(),
  recent: vi.fn(),
  unassigned: vi.fn(),
  claim: vi.fn(),
  push: vi.fn(),
  writer: vi.fn(),
}));

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp(wire.app) };
});
vi.mock('expo-router', () => ({ useRouter: () => ({ push: wire.push }) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'test-attempt' }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ border: '#ccc', foreground: '#222' }) }));
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/DateField', () => ({ DateField: ({ fallback }: { fallback: ReactNode }) => fallback, calendarDayDate: () => null }));
vi.mock('../components/ui', () => ({
  Body: ({ children }: { children: ReactNode }) => h('p', {}, children),
  Heading: ({ children }: { children: ReactNode }) => h('h2', {}, children),
  Card: ({ children }: { children: ReactNode }) => h('section', {}, children),
  Button: ({ label, onPress, disabled, disabledReason, busy }: {
    label: string; onPress: () => void; disabled?: boolean; disabledReason?: string; busy?: boolean;
  }) => h('div', {}, h('button', { onClick: onPress, disabled: disabled || busy }, label), disabled && disabledReason ? h('p', {}, disabledReason) : null),
}));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: wire.language, catalogLabel: (key: string) => key }) }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/Chicago' }) }));
vi.mock('../lib/useAlertAnnouncement', () => ({ useAlertAnnouncement: vi.fn() }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => null }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (...args: unknown[]) => wire.writer(...args) }));
vi.mock(import('../services/staffCaseIntake'), async (loadOriginal) => ({
  ...await loadOriginal(),
  loadStewardSignals: wire.patterns,
  openStaffCase: wire.opened,
  openStaffCaseFromIssue: wire.fromIssue,
  searchCaseMemberCandidates: wire.search,
  checkRecentStaffCases: wire.recent,
  listUnassignedCases: wire.unassigned,
  claimCase: wire.claim,
}));

const { beginResumeDraftChapterSwitch, captureResumeDraftChapterSwitches, CHAPTER_SWITCH_HOLD_MS, syncResumeDraftContext } = await import('../lib/resumeDraftHolder');
const { issueIntakeWaits, StaffCaseIntake } = await import('./StaffCaseIntake');
const { UnassignedChapterCases } = await import('./StaffCaseSources');
const { useAlertAnnouncement } = await import('../lib/useAlertAnnouncement');
const { getExposed, press, render } = standIn;
const enterText = standIn.type;
const CASE_ID = '12345678-1234-1234-1234-123456789abc';
const SESSION_ID = '02345678-1234-4234-8234-123456789abc';
const NEXT_SESSION_ID = '12345678-1234-4234-8234-123456789abc';
const candidate = { id: 'member', label: 'Pat Example · Harbor', ambiguous: false };

function session(actor = 'steward', chapter = 'harbor', organization = 'org', sessionID = 'login', rotation = 0) {
  const id = sessionID === 'login' ? SESSION_ID : NEXT_SESSION_ID;
  const accessToken = `header.${Buffer.from(JSON.stringify({ session_id: id, rotation })).toString('base64url')}.signature`;
  return {
    mode: 'authenticated', session: { user: { id: actor }, access_token: accessToken }, sessionID: id,
    notificationHistoryScope: sessionID, chapterMemberships: [{ chapterID: chapter, organizationID: organization, selected: true }],
    dashboard: { member: { id: actor, chapterID: chapter } }, organizationID: organization,
    authorizedRoles: ['steward'], chapterRoles: ['steward'], chosenStaffRole: 'steward',
    resumeDraftReads: { dashboard: true, memberships: true, staff: true },
    captureAccountSessionGuard: () => () => wire.app.sessionID === id && wire.app.mode === 'authenticated',
  };
}

let view: standIn.Rendered;
const find = (label: string) => getExposed(view.container, label);
const button = (label: string) => find(label) as HTMLButtonElement;
const title = () => find(wire.language === 'en' ? 'Issue title' : 'Título del asunto') as HTMLInputElement;
const pressLabel = (label: string) => press(button(label));
const mount = (role: 'steward' | 'coordinator' = 'steward') => h(StaffCaseIntake, { key: role, role });
const renderAgain = () => view.rerender(mount());

type Choice = { text: string; style?: string; onPress?: () => void };
type Question = [string?, string?, Choice[]?];
// The system's own question, which the screen reader speaks. Kept here, and answered by the test.
function questions() {
  const asked: Question[] = [];
  const spy = vi.spyOn(standIn.Alert, 'alert').mockImplementation((...question: Question) => { asked.push(question); });
  return { asked, end: () => spy.mockRestore(), answer: (text: string) => act(async () => { asked.at(-1)?.[2]?.find((choice) => choice.text === text)?.onPress?.(); }) };
}

const saidAloud = () => vi.mocked(useAlertAnnouncement).mock.calls.map(([words]) => words ?? '');
async function startDraft() {
  await pressLabel('Open issue for a worker');
  await enterText(find('Worker name'), 'Pat');
  await pressLabel('Find workers');
  await pressLabel(candidate.label);
  await enterText(title(), 'Schedule changed');
  await pressLabel('Choose an issue type');
  await pressLabel('Scheduling');
}

beforeEach(async () => {
  vi.clearAllMocks();
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  wire.app = session();
  wire.language = 'en';
  wire.search.mockResolvedValue({ rows: [candidate], capped: false });
  wire.opened.mockResolvedValue({ kind: 'unconfirmed' });
  wire.recent.mockResolvedValue([]);
  view = await render(mount());
});
afterEach(async () => {
  await view.unmount();
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  vi.useRealTimers();
});

describe('native staff issue intake', () => {
  it('opens a group draft without choosing a worker or copying a pooled name', async () => {
    expect(wire.patterns).not.toHaveBeenCalled();
    wire.patterns.mockResolvedValue({ enabled: true, viewer: 'staff',
      signals: [{ family: 'repeated_wage_practice', userId: 'secret', title: 'Confidential' }] });
    await view.rerender(h(StaffCaseIntake, { key: 'steward', role: 'steward', payPatterns: true }));
    await pressLabel('Start a group issue');
    expect(title().value).toBe('Group issue: recurring pay differences');
    expect(view.container.textContent).not.toMatch(/secret|Confidential/);
    expect(wire.search).not.toHaveBeenCalled();
    expect(wire.opened).not.toHaveBeenCalled();
  });

  it('keeps an uncertain draft through a language or client reference change and a failed issue refresh', async () => {
    await startDraft();
    await pressLabel('Open issue');
    expect(button('Open issue').disabled).toBe(true);
    expect(title().value).toBe('Schedule changed');
    wire.language = 'es';
    wire.app = session('steward', 'harbor', 'org', 'login', 1);
    wire.writer.mockReturnValue({ userId: 'steward', client: vi.fn() });
    await renderAgain();
    expect(title().value).toBe('Schedule changed');
    expect(button('Abrir asunto').disabled).toBe(true);
    wire.recent.mockRejectedValue(new Error('connection'));
    await pressLabel('Actualizar');
    expect(view.container.textContent).toContain('Se interrumpió la conexión.');
    expect(title().value).toBe('Schedule changed');
    expect(button('Abrir asunto').disabled).toBe(true);
    expect(wire.opened).toHaveBeenCalledTimes(1);
    wire.recent.mockResolvedValueOnce([]);
    await pressLabel('Actualizar');
    expect(button('Abrir asunto').disabled).toBe(true);
    wire.opened.mockResolvedValueOnce({ kind: 'confirmed', id: CASE_ID, number: null, assigned: true });
    await pressLabel('Volver a abrir de todos modos');
    expect(view.container.textContent).toContain('No se recibió un número público de asunto.');
    expect(view.container.textContent).not.toContain(CASE_ID);
    await pressLabel('Ver asunto');
    expect(wire.push).toHaveBeenCalledWith(`/issue/${CASE_ID}`);
    await pressLabel('Abrir un asunto para un trabajador');
    expect(title().value).toBe('');
  });

  // #16739: the page of the issue reads it once when the server may no longer allow it. The words stay here.
  it.each<[string, StaffCaseWrite, number]>([
    ['no permission', { kind: 'refused', cause: 'permission', lost: true }, 1],
    ['a wrong field', { kind: 'refused', cause: 'invalid' }, 0],
    ['the PIN sign-in', { kind: 'refused', cause: 'permission' }, 0],
    ['no answer', { kind: 'unconfirmed' }, 0],
  ])('tells the issue it was begun from about a refusal for access only (%s)', async (_why, result, told) => {
    const onRefused = vi.fn();
    const fromIssue = { issueId: 'issue-1', title: 'Dock door', description: 'It sticks open.', raisedOn: '', members: [{ userId: 'member-1', name: 'Pat Example' }], intro: 'From the issue', onConverted: () => undefined, onRefused };
    await view.rerender(h(StaffCaseIntake, { key: 'issue', role: 'steward', fromIssue }));
    await pressLabel('Pat Example');
    await pressLabel('Choose an issue type');
    await pressLabel('Scheduling');
    wire.fromIssue.mockResolvedValue(result);
    await pressLabel('Open issue');
    expect(wire.fromIssue).toHaveBeenCalledTimes(1);
    expect(onRefused).toHaveBeenCalledTimes(told);
    expect(title().value).toBe('Dock door');
  });

  // #16739: the workplace issue page says so when these words go with a role.
  it('knows of unsaved words in an issue begun from an issue, of that issue only, until the role ends', async () => {
    const fromIssue = { issueId: 'issue-1', title: 'Dock door', description: 'It sticks open.', raisedOn: '2026-12-14', members: [], intro: 'From the issue', onConverted: () => undefined };
    const fromHere = () => h(StaffCaseIntake, { key: 'issue', role: 'steward', fromIssue });
    await view.rerender(fromHere());
    expect(issueIntakeWaits('issue-1')).toBe(false);
    await enterText(title(), 'Dock door, second report');
    expect(issueIntakeWaits('issue-1')).toBe(true);
    expect(issueIntakeWaits('issue-2')).toBe(false);
    expect(issueIntakeWaits('1')).toBe(false);
    wire.app = { ...wire.app, authorizedRoles: [], chapterRoles: [] };
    await view.rerender(fromHere());
    expect(issueIntakeWaits('issue-1')).toBe(false);
  });

  it('keeps a definite refusal editable and clears the draft on discard', async () => {
    await startDraft();
    wire.opened.mockResolvedValueOnce({ kind: 'refused', cause: 'case-type' });
    await pressLabel('Open issue');
    expect(view.container.textContent).toContain('The issue type is no longer available.');
    expect(button('Open issue').disabled).toBe(false);
    await enterText(title(), 'Revised title');
    expect(title().value).toBe('Revised title');
    const question = questions();
    await pressLabel('Discard draft');
    await question.answer('Discard');
    question.end();
    await pressLabel('Open issue for a worker');
    expect(title().value).toBe('');
  });

  it.each<[boolean, string, string]>([[true, 'Issue opened: GR-77.', 'Issue opened.'], [false, 'Issue opened without an assigned committee member: GR-77.', 'Issue opened without an assigned committee member.']])('says an issue was opened without its number (assigned: %s)', async (assigned, drawn, said) => {
    await startDraft();
    wire.opened.mockResolvedValueOnce({ kind: 'confirmed', id: CASE_ID, number: 'GR-77', assigned });
    await pressLabel('Open issue');
    expect(view.container.textContent).toContain(drawn);
    expect(saidAloud()).toContain(said);
    expect(saidAloud().filter((words) => words.includes('GR-'))).toEqual([]);
  });

  // #15869: one press erased everything a Steward had typed.
  it.each([
    ['en', 'Discard draft', 'Discard this draft?', 'The text you entered will be removed from this phone.', ['Keep draft', 'Discard'], 'Open issue for a worker'],
    ['es', 'Descartar borrador', '¿Descartar este borrador?', 'Se borrará de este teléfono el texto que escribiste.', ['Conservar borrador', 'Descartar'], 'Abrir un asunto para un trabajador'],
  ])('asks before it erases what was typed, and never about an empty form (%s)', async (language, discard, question, body, choices, start) => {
    wire.language = language;
    const { asked, answer, end } = questions();
    await renderAgain();
    await pressLabel(start);
    await pressLabel(discard);
    expect(asked).toEqual([]);
    await pressLabel(start);
    await enterText(title(), 'Written warning');
    await pressLabel(discard);
    expect(asked).toEqual([[question, body, [{ text: choices[0], style: 'cancel' }, { text: choices[1], style: 'destructive', onPress: expect.any(Function) as unknown }]]]);
    await answer(choices[0]!);
    expect(title().value).toBe('Written warning');
    await answer(choices[1]!);
    await pressLabel(start);
    expect(title().value).toBe('');
    end();
  });

  it('asks for the worker again when the chosen one is no longer eligible, and keeps the rest', async () => {
    await startDraft();
    wire.opened.mockResolvedValueOnce({ kind: 'refused', cause: 'changed' });
    await pressLabel('Open issue');
    expect(view.container.textContent).toContain('is no longer eligible in this campaign');
    expect(view.container.textContent).not.toContain('Choose another worker');
    // The old results go too: the same name must be searched again.
    expect(view.container.textContent).not.toContain(candidate.label);
    expect(find('Worker name')).toBeTruthy();
    expect(title().value).toBe('Schedule changed');
  });

  it('says only that the second try was refused when a shared name stops the retry', async () => {
    await startDraft();
    await pressLabel('Open issue');
    wire.opened.mockResolvedValueOnce({ kind: 'refused', cause: 'ambiguous' });
    await pressLabel('Open again anyway');
    expect(view.container.textContent).toContain('This second try was refused');
    expect(view.container.textContent).toContain('We could not confirm that the issue opened.');
    expect(view.container.textContent).not.toMatch(/the issue was not opened|Choose the worker again/);
    expect(button('Open issue').disabled).toBe(true);
  });

  it.each([
    ['en', 'Another worker of this campaign has the same display name'], ['es', 'Otra persona de esta campaña aparece con el mismo nombre'],
  ])('says that a shared name stopped the issue, and asks for the worker again (%s)', async (language, words) => {
    await startDraft();
    wire.opened.mockResolvedValueOnce({ kind: 'refused', cause: 'ambiguous' });
    await pressLabel('Open issue');
    wire.language = language;
    await renderAgain();
    expect(view.container.textContent).toContain(words);
    expect(view.container.textContent).not.toContain(candidate.label);
    expect(title().value).toBe('Schedule changed');
  });

  it('keeps the lock of an unconfirmed issue when opening it again is refused', async () => {
    await startDraft();
    await pressLabel('Open issue');
    wire.opened.mockResolvedValueOnce({ kind: 'refused', cause: 'changed' });
    await pressLabel('Open again anyway');
    expect(wire.opened).toHaveBeenCalledTimes(2);
    expect(view.container.textContent).toContain('We could not confirm that the issue opened.');
    expect(view.container.textContent).toContain(candidate.label);
    expect(button('Open issue').disabled).toBe(true);
  });

  it.each([
    ['other actor', () => session('other')],
    ['other campaign', () => session('steward', 'hill')],
    ['other organization', () => session('steward', 'harbor', 'other')],
    ['replacement login', () => session('steward', 'harbor', 'org', 'next-login')],
  ])('drops the uncertain draft for a %s', async (_change, next) => {
    await startDraft();
    await pressLabel('Open issue');
    wire.app = next();
    await renderAgain();
    await pressLabel('Open issue for a worker');
    expect(title().value).toBe('');
    expect(view.container.textContent).not.toContain('Open again anyway');
  });

  it('retires on sign-out even if the same actor signs back in', async () => {
    await startDraft();
    wire.app = { mode: 'signedOut', session: null, organizationID: null, authorizedRoles: [] };
    await renderAgain();
    wire.app = session();
    await renderAgain();
    await pressLabel('Open issue for a worker');
    expect(title().value).toBe('');
  });

  it('retires a pending draft and receipt when replacing the desk under the same login', async () => {
    const roles = ['steward', 'coordinator'];
    wire.app = { ...session(), authorizedRoles: roles, chapterRoles: roles };
    await renderAgain();
    await startDraft();
    let finishWrite!: (result: StaffCaseWrite) => void;
    wire.opened.mockImplementationOnce(() => new Promise((resolve) => { finishWrite = resolve; }));
    await pressLabel('Open issue');

    wire.app = { ...wire.app, chosenStaffRole: 'coordinator' };
    await view.rerender(mount('coordinator'));
    await act(async () => { finishWrite({ kind: 'confirmed', id: CASE_ID, number: 'GR-OLD', assigned: true }); });
    expect(view.container.textContent).not.toContain('GR-OLD');

    wire.app = { ...wire.app, chosenStaffRole: 'steward' };
    await renderAgain();
    await pressLabel('Open issue for a worker');
    expect(title().value).toBe('');
    expect(view.container.textContent).not.toContain('Open again anyway');
  });

  it('clears on chapter-switch intent and ignores a late receipt before the selected campaign changes', async () => {
    await startDraft();
    let finishWrite!: (result: StaffCaseWrite) => void;
    let current!: () => boolean;
    wire.opened.mockImplementationOnce((scope) => {
      current = scope.current;
      return new Promise((resolve) => { finishWrite = resolve; });
    });
    await pressLabel('Open issue');
    expect(current()).toBe(true);
    let switchFinished!: () => void;
    act(() => { switchFinished = beginResumeDraftChapterSwitch('steward', SESSION_ID); });
    expect(current()).toBe(false);
    expect(view.container.textContent).toContain('Wait until your campaign has finished switching.');
    await act(async () => { finishWrite({ kind: 'confirmed', id: CASE_ID, number: 'GR-001', assigned: true }); });
    act(() => { switchFinished(); });
    expect(view.container.textContent).not.toContain('GR-001');
    await pressLabel('Open issue for a worker');
    expect(title().value).toBe('');
  });

  it.each(['sign-out', 'replacement login'])('releases a stalled switch on %s without affecting a later switch', async (boundary) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let oldFinish!: () => void;
    act(() => { oldFinish = beginResumeDraftChapterSwitch('steward', SESSION_ID); });
    expect(view.container.textContent).toContain('Wait until your campaign has finished switching.');
    expect(vi.getTimerCount()).toBe(1);

    if (boundary === 'sign-out') {
      wire.app = { mode: 'signedOut', session: null, organizationID: null, authorizedRoles: [] };
      await renderAgain();
      expect(vi.getTimerCount()).toBe(0);
    }
    wire.app = session('steward', 'harbor', 'org', 'next-login');
    await renderAgain();
    expect(button('Open issue for a worker').disabled).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    let nextFinish!: () => void;
    act(() => { nextFinish = beginResumeDraftChapterSwitch('steward', NEXT_SESSION_ID); });
    act(() => { oldFinish(); });
    expect(view.container.textContent).toContain('Wait until your campaign has finished switching.');
    expect(vi.getTimerCount()).toBe(1);
    act(() => { nextFinish(); });
    expect(button('Open issue for a worker').disabled).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('only lets a confirmed refresh release switches that it covered and expires a stalled switch', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let oldFinish!: () => void;
    act(() => { oldFinish = beginResumeDraftChapterSwitch('steward', SESSION_ID); });
    const refreshed = captureResumeDraftChapterSwitches('steward', SESSION_ID);
    act(() => { beginResumeDraftChapterSwitch('steward', SESSION_ID); });
    act(() => { refreshed(); });
    expect(view.container.textContent).toContain('Wait until your campaign has finished switching.');
    expect(vi.getTimerCount()).toBe(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(CHAPTER_SWITCH_HOLD_MS - 1); });
    expect(view.container.textContent).toContain('Wait until your campaign has finished switching.');
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(button('Open issue for a worker').disabled).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    act(() => { beginResumeDraftChapterSwitch('steward', SESSION_ID); oldFinish(); });
    expect(view.container.textContent).toContain('Wait until your campaign has finished switching.');
    const refreshedAgain = captureResumeDraftChapterSwitches('steward', SESSION_ID);
    act(() => { refreshedAgain(); });
    expect(button('Open issue for a worker').disabled).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  // #15752: an issue counts an emoji once, as the grievance does. Taken over by
  // UTF-16 units, the end of a text with emoji was cut without a word.
  it('takes the whole title and description over from a worksite issue, and sends them whole', async () => {
    const words = { title: `${'🚨'.repeat(120)} LAST WORDS`, description: `${'🚨'.repeat(5000)} LAST WORDS` };
    wire.fromIssue.mockResolvedValue({ kind: 'unconfirmed' });
    await view.rerender(h(StaffCaseIntake, { key: 'issue', role: 'steward', fromIssue: {
      // No day: this file's stand-in calendar accepts none.
      ...words, issueId: 'issue-1', raisedOn: '', intro: 'From an issue', onConverted: () => undefined,
      members: [{ userId: 'member', name: 'Pat Example' }],
    } }));
    expect(title().value).toBe(words.title);
    expect((find('Description (optional)') as HTMLTextAreaElement).value).toBe(words.description);
    await pressLabel('Pat Example');
    await pressLabel('Choose an issue type');
    await pressLabel('Scheduling');
    await pressLabel('Open issue');
    expect(wire.fromIssue).toHaveBeenCalledOnce();
    expect(wire.fromIssue.mock.calls[0]?.[2]).toMatchObject(words);
  });

  it('blocks ambiguous choices and requires a narrower search at the cap', async () => {
    await pressLabel('Open issue for a worker');
    await enterText(find('Worker name'), 'Pat');
    wire.search.mockResolvedValueOnce({ rows: [{ ...candidate, ambiguous: true }], capped: false });
    await pressLabel('Find workers');
    expect(button(candidate.label).disabled).toBe(true);
    await enterText(find('Worker name'), 'Pa');
    wire.search.mockResolvedValueOnce({ rows: [candidate], capped: true });
    await pressLabel('Find workers');
    expect(view.container.textContent).toContain('20-result limit');
    expect(view.container.textContent).not.toContain(candidate.label);
    expect(button('Open issue').disabled).toBe(true);
  });
});

it('lets a committee member claim an issue again when the server returns it to the unassigned queue', async () => {
  const row = { id: CASE_ID, number: 'GR-001', title: 'Schedule changed', caseType: '', step: '', deadline: '' };
  wire.unassigned.mockResolvedValueOnce({ rows: [row], capped: false });
  let publishClaimRefresh!: (page: { rows: typeof row[]; capped: boolean }) => void;
  wire.unassigned.mockImplementationOnce(() => new Promise((resolve) => { publishClaimRefresh = resolve; }));
  wire.claim.mockResolvedValue({ kind: 'confirmed', id: CASE_ID, number: row.number, assigned: true });
  await view.rerender(h(UnassignedChapterCases));
  await pressLabel('Claim issue');
  expect(wire.claim).toHaveBeenCalledTimes(1);
  // The case number is drawn, never said by itself.
  expect(view.container.textContent).toContain('Issue claimed: GR-001.');
  expect(saidAloud()).toContain('Issue claimed.');
  expect(saidAloud().filter((words) => words.includes('GR-'))).toEqual([]);
  expect(view.container.textContent).not.toContain(row.title);
  await act(async () => { publishClaimRefresh({ rows: [], capped: false }); });
  expect(view.container.textContent).toContain('No unassigned issues are visible');

  wire.unassigned.mockResolvedValueOnce({ rows: [row], capped: false }).mockResolvedValueOnce({ rows: [], capped: false });
  await pressLabel('Refresh');
  expect(view.container.textContent).toContain(row.title);
  expect(button('Claim issue').disabled).toBe(false);
  await pressLabel('Claim issue');
  expect(wire.claim).toHaveBeenNthCalledWith(2, expect.objectContaining({ chapter: 'harbor' }), CASE_ID);
});
