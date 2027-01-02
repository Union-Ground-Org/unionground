// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { retireRefusedResumeDraftScope, retireResumeDraftScope } from '../lib/resumeDraftHolder';
import type { CaseActionPort, RetaliationDraft } from '../services/memberCaseActions';
import { memberCaseActionsCopy } from './memberCaseActionsCopy';

const login = '1baf12f1-398a-46cb-942e-96461019e562';
const reportID = '2baf12f1-398a-46cb-942e-96461019e562';
const app = vi.hoisted(() => ({
  member: 'member-a', organizationID: 'org-a', chapterID: 'chapter-a', language: 'en' as 'en' | 'es',
  hat: 'member', signedIn: true, country: 'US', navigate: vi.fn(),
  write: vi.fn(), list: vi.fn(), withdraw: vi.fn(), submit: vi.fn(),
  readReady: true, caseVerified: true, pickedAt: '2026-12-16T18:00:00Z',
  timeline: [] as { id: string; body: string; occurredOn: string | null }[],
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-crypto', () => ({ randomUUID: vi.fn().mockReturnValue('operation-key') }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: app.navigate }) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 50, bottom: 20 }) }));
vi.mock('../components/ScreenKeyboardReveal', () => ({ useRevealAboveKeyboard: () => ({ reveal() {}, release() {} }) }));
vi.mock('../services/privateFileAccess', () => ({ privateFileApiOrigin: () => 'https://app.unionground.example' }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
    mode: app.signedIn ? 'authenticated' : 'signedOut', memberLanguage: app.language,
    sessionID: login, session: app.signedIn ? { user: { id: app.member } } : null,
    organizationID: app.organizationID, chapterMemberships: [{ chapterID: app.chapterID, selected: true }],
    dashboard: { member: { id: app.member, language: app.language, chapterID: app.chapterID } },
    resumeDraftReads: { dashboard: app.readReady, memberships: true, staff: true },
    authorizedRoles: [app.hat], chapterRoles: ['member', 'steward'], chosenStaffRole: app.hat,
    regionalFormats: { country: app.country },
    captureAccountSessionGuard: (actor: string) => () => app.signedIn && app.member === actor,
  }) };
});
vi.mock('../theme/ThemeProvider', async () => {
  const { resolveTheme } = await import('../theme/tokens');
  return { useTheme: () => resolveTheme('union-ground', false) };
});
vi.mock('../lib/nativeDateTimePicker', async () => {
  const { Pressable } = await import('../testing/reactNativeStandIn');
  return { loadNativeDateTimePicker: () => ({ onChange, value }: { value: Date; onChange: (event: unknown) => void }) => h('div', null,
    h(Pressable, { accessibilityLabel: 'Pick a calendar day', onPress: () => onChange({ type: 'set', nativeEvent: { timestamp: Date.parse(app.pickedAt) } }) }),
    h(Pressable, { accessibilityLabel: 'Dismiss date picker', onPress: () => onChange({ type: 'dismissed', nativeEvent: { timestamp: value.getTime() + 86_400_000 } }) }),
  ) };
});
vi.mock('../services/memberCaseActions', async original => {
  const actions: typeof import('../services/memberCaseActions') = await original();
  return {
    ...actions,
    addMemberCaseUpdate: (...args: unknown[]) => app.write(...args),
    listMemberRetaliationReports: (...args: unknown[]) => app.list(...args),
    submitMemberRetaliationReport: (...args: unknown[]) => app.submit(...args),
    withdrawMemberRetaliationReport: (...args: unknown[]) => app.withdraw(...args),
    verifyMemberCaseAccess: async () => true,
    memberCaseRefresh: async (_port: unknown, publish: (updates: unknown[]) => boolean) => publish(app.timeline),
  };
});
import { MemberCaseActions } from './MemberCaseActions';
import { randomUUID } from 'expo-crypto';

const copy = memberCaseActionsCopy.en;
let view: Rendered | undefined;
let caseID: string;
let caseRevision: { updates?: { id: string }[] };
let viewerZone: string | null;
const refreshCase = vi.fn();
const retryClock = vi.fn();
const writer = stubSessionWriter(() => ({}), 'member-a');
const element = () => h(MemberCaseActions, {
  caseID, actorID: app.member, sessionID: login, viewerZone, retryClock, caseVerified: app.caseVerified, caseRevision,
  writer, clientForSession: () => ({}) as SupabaseClient, prepareNoteRefresh: () => refreshCase,
});
const label = (name: string | RegExp) => name === copy.submitReport
  ? view!.container.querySelector<HTMLElement>(`[aria-label="${copy.submitReport}"]`)!
  : getExposed(view!.container, name);
const contains = (text: string) => expect(view!.container.textContent).toContain(text);
const absent = (name: string) => expect(view!.container.querySelector(`[aria-label="${name}"]`)).toBeNull();
const body = (name = copy.noteBody) => (label(name) as HTMLTextAreaElement).value;
const click = (name: string | RegExp) => press(label(name));
const note = () => click(copy.note);
const visibleReport = { id: reportID, status: 'submitted', createdAt: '2026-12-17T04:30:12Z', incidentAt: '2026-12-17T04:00:09Z',
  managementPerson: 'Supervisor', adverseAction: 'Shift removed' };
const peer = { ...visibleReport, id: '3baf12f1-398a-46cb-942e-96461019e562', status: 'in_review',
  managementPerson: 'Ｓuper\u200bvisor\uFE0F', adverseAction: 'SHIFT　removed' };
async function reportFields() {
  await type(label(copy.managementPerson), 'Supervisor');
  await type(label(copy.protectedActivity), 'I raised a concern');
  await type(label(copy.adverseAction), 'My shift was removed');
}
async function pickIncident() {
  await click(/Incident date and time · /);
  await click('Pick a calendar day');
  await click('Pick a calendar day');
}

beforeEach(() => {
  clearHeldDrafts();
  Object.assign(app, { member: 'member-a', organizationID: 'org-a', chapterID: 'chapter-a', language: 'en', country: 'US', hat: 'member', signedIn: true });
  Object.assign(app, { readReady: true, caseVerified: true, pickedAt: '2026-12-16T18:00:00Z', timeline: [] });
  setPlatform('android');
  caseID = 'case-a';
  caseRevision = { updates: [{ id: 'note-old' }] };
  viewerZone = 'America/Los_Angeles';
  app.navigate.mockReset();
  app.write.mockReset().mockResolvedValue({ kind: 'confirmed', verified: true });
  app.withdraw.mockReset().mockResolvedValue({ kind: 'confirmed', verified: true });
  app.submit.mockReset().mockResolvedValue({ kind: 'confirmed', verified: true });
  app.list.mockReset().mockResolvedValue({ kind: 'read', value: [] });
  refreshCase.mockReset().mockReturnValue(true);
  retryClock.mockClear();
  vi.mocked(randomUUID).mockReset().mockReturnValue('operation-key');
});
afterEach(async () => { await view?.unmount(); view = undefined; setPlatform('ios'); });

describe('native worker issue actions', () => {
  it('requires a published refresh and a separate retry for an unconfirmed note', async () => {
    app.write.mockResolvedValueOnce({ kind: 'uncertain' });
    refreshCase.mockReturnValueOnce(false);
    view = await render(element());
    await note();
    await type(label(copy.noteBody), 'Keep this note');
    await click(copy.saveNote);
    contains(copy.uncertainNote);
    expect(body()).toBe('Keep this note');
    absent(copy.saveNote);
    absent(copy.retryNote);
    await click(copy.refreshCase);
    contains(copy.refreshFailed);
    absent(copy.retryNote);
    expect(app.write).toHaveBeenCalledOnce();
    await click(copy.refreshCase);
    expect(app.write).toHaveBeenCalledOnce();
    await click(copy.retryNote);
    expect(app.write).toHaveBeenCalledTimes(2);
    contains(copy.noteSaved);
    expect(body()).toBe('');
  });

  // The note was in the timeline, and the form offered to save it again.
  it.each<[string, { id: string; body: string; occurredOn: string | null }[], boolean]>([
    ['the note that was sent', [{ id: 'note-new', body: 'Keep this note', occurredOn: '2026-12-24' }], true],
    ['an older note with the same words', [{ id: 'note-old', body: 'Keep this note', occurredOn: null }], false],
    ['another new note', [{ id: 'note-new', body: 'Something else', occurredOn: null }], false],
  ])('after a lost answer the refreshed timeline holds %s: saved or not', async (_what, timeline, saved) => {
    app.write.mockResolvedValueOnce({ kind: 'uncertain' });
    view = await render(element());
    await note();
    await type(label(copy.noteBody), 'Keep this note ');
    await click(copy.saveNote);
    contains(copy.uncertainNote);
    app.timeline = [{ id: 'note-old', body: 'Keep this note', occurredOn: null }, ...timeline];
    await click(copy.refreshCase);
    if (saved) {
      contains(copy.noteSaved);
      absent(copy.retryNote);
      expect(body()).toBe('');
    } else {
      expect(label(copy.retryNote)).toBeTruthy();
      expect(body()).toBe('Keep this note ');
    }
    expect(app.write).toHaveBeenCalledOnce();
  });

  it('keeps a refused first save editable and tells what happened', async () => {
    app.write.mockResolvedValueOnce({ kind: 'refused', reason: 'access' });
    view = await render(element());
    await note();
    await type(label(copy.noteBody), 'An editable note');
    await click(copy.saveNote);
    contains(copy.access);
    expect(body()).toBe('An editable note');
    expect((label(copy.noteBody) as HTMLTextAreaElement).disabled).toBe(false);
    await type(label(copy.noteBody), 'Amended note');
    expect(body()).toBe('Amended note');
  });

  it('states the date limits before save and keeps a validation refusal editable', async () => {
    app.write.mockResolvedValueOnce({ kind: 'refused', reason: 'invalid' });
    app.pickedAt = '1999-12-31T18:00:00Z';
    view = await render(element());
    await note();
    contains(copy.noteDayRange('January 1, 2000', 'December 31, 2100'));
    await type(label(copy.noteBody), 'Keep this note');
    await click(/Date it happened/);
    await click('Pick a calendar day');
    await click(copy.saveNote);
    expect(app.write).not.toHaveBeenCalled();

    app.pickedAt = '2026-12-16T18:00:00Z';
    await click(/Date it happened/);
    await click('Pick a calendar day');
    await click(copy.saveNote);
    contains(copy.invalid);
    expect(body()).toBe('Keep this note');
    expect((label(copy.noteBody) as HTMLTextAreaElement).disabled).toBe(false);
    absent(copy.retryNote);
    await click(copy.clearDay);
    await click(copy.saveNote);
    expect(app.write.mock.lastCall?.[1]).toEqual({ body: 'Keep this note', occurredOn: '', known: ['note-old'] });
    contains(copy.noteSaved);
  });

  it('refreshes an accepted dated note during a proof outage even after losing the clock', async () => {
    app.write.mockResolvedValueOnce({ kind: 'confirmed', verified: false });
    view = await render(element());
    await note();
    await type(label(copy.noteBody), 'Accepted note');
    await click(/Date it happened/);
    await click('Pick a calendar day');
    await click(copy.saveNote);
    expect(app.write.mock.lastCall?.[1]).toMatchObject({ occurredOn: '2026-12-16' });
    viewerZone = null;
    await view.rerender(element());
    contains(copy.savedRefreshFailed);
    expect(body()).toBe('Accepted note');
    absent(copy.saveNote);
    absent(copy.retryNote);
    expect(refreshCase).not.toHaveBeenCalled();
    await click(copy.refreshCase);
    expect(refreshCase).toHaveBeenCalledOnce();
    expect(app.write).toHaveBeenCalledOnce();
    contains(copy.noteSaved);
    expect(body()).toBe('');
  });

  it('reads the timeline for an unconfirmed dated note without enabling a write retry when the clock is missing', async () => {
    app.write.mockResolvedValueOnce({ kind: 'uncertain' });
    view = await render(element());
    await note();
    await type(label(copy.noteBody), 'Unconfirmed dated note');
    await click(/Date it happened/);
    await click('Pick a calendar day');
    await click(copy.saveNote);
    viewerZone = null;
    await view.rerender(element());
    await click(copy.refreshCase);
    expect(refreshCase).toHaveBeenCalledOnce();
    expect(label(copy.retryNote).getAttribute('aria-disabled')).toBe('true');
    await click(copy.retryNote);
    expect(app.write).toHaveBeenCalledOnce();
  });

  it('preserves the prior date on a dismissal and lets the worker type and save afterwards', async () => {
    view = await render(element());
    await note();
    await click(/Date it happened/);
    await click('Pick a calendar day');
    await click(/Date it happened.*2026-12-16/);
    await click('Dismiss date picker');
    expect(label(/Date it happened.*2026-12-16/)).toBeTruthy();
    absent('Dismiss date picker');
    await type(label(copy.noteBody), 'This happened on Wednesday');
    await click(copy.saveNote);
    expect(app.write.mock.calls[0]?.[1]).toEqual({ body: 'This happened on Wednesday', occurredOn: '2026-12-16', known: ['note-old'] });
  });

  it('keeps the draft across a language or staff hat change and clears it on discard', async () => {
    view = await render(element());
    await note();
    await type(label(copy.noteBody), 'Typed under my worker access');
    await act(async () => retireResumeDraftScope(app.member));
    app.hat = 'steward';
    app.language = 'es';
    await view.rerender(element());
    const es = memberCaseActionsCopy.es;
    expect(body(es.noteBody)).toBe('Typed under my worker access');
    await click(es.discard);
    expect(body(es.noteBody)).toBe('');
  });

  it.each(['sign-out', 'actor', 'organization', 'chapter', 'case'])('retires the draft when the %s scope changes', async (change) => {
    view = await render(element());
    await note();
    await type(label(copy.noteBody), 'Private draft');
    if (change === 'sign-out') app.signedIn = false;
    if (change === 'actor') app.member = 'member-b';
    if (change === 'organization') app.organizationID = 'org-b';
    if (change === 'chapter') app.chapterID = 'chapter-b';
    if (change === 'case') caseID = 'case-b';
    await view.rerender(element());
    // Returning to the original scope may not restore the retired draft.
    if (change === 'case') await note(); // commit the new accessed case
    Object.assign(app, { member: 'member-a', organizationID: 'org-a', chapterID: 'chapter-a', signedIn: true });
    caseID = 'case-a';
    await view.rerender(element());
    if (!view.container.querySelector(`[aria-label="${copy.noteBody}"]`)) await note();
    expect(body()).toBe('');
  });

  it('shows a zoned report and requires a separate confirmation before withdrawal', async () => {
    const row = visibleReport;
    app.list.mockResolvedValueOnce({ kind: 'read', value: [row] }).mockResolvedValueOnce({ kind: 'read', value: [row] })
      .mockResolvedValueOnce({ kind: 'failed', reason: 'unavailable' });
    view = await render(element());
    await click(copy.safety);
    contains('PST');
    contains('Dec 16');
    expect(view.container.textContent).not.toContain(reportID);
    await click(copy.rightsGuide);
    expect(app.navigate).toHaveBeenCalledWith('/feature/rights?source=rights%3Aretaliation');
    await click(copy.withdraw);
    await type(label(copy.withdrawReason), 'I am withdrawing this report');
    await click(copy.reviewWithdrawal);
    contains(copy.withdrawHelp);
    expect(view.container.textContent?.match(/8:30:12 PM PST/gu)).toHaveLength(2);
    expect(view.container.textContent?.match(/8:00:09 PM PST/gu)).toHaveLength(2);
    expect(app.withdraw).not.toHaveBeenCalled();
    await click(copy.confirmWithdrawal);
    expect(app.withdraw.mock.calls[0]?.[1]).toEqual({ reportID, reason: 'I am withdrawing this report' });
    expect(view.container.textContent).not.toContain('Shift removed');
    contains(copy.reportsUnavailable);
    contains(copy.savedRefreshFailed);
    absent(copy.withdraw);
    absent(copy.confirmWithdrawal);
  });

  it('blocks visually identical active reports, including unavailable details and Unicode variants', async () => {
    app.list.mockResolvedValue({ kind: 'read', value: [visibleReport, peer] });
    view = await render(element());
    await click(copy.safety);
    expect(label(copy.withdraw).getAttribute('aria-description')).toBe(copy.withdrawAmbiguous);
    await click(copy.withdraw);
    contains(copy.withdrawAmbiguous);
    absent(copy.reviewWithdrawal);
    app.list.mockResolvedValue({ kind: 'read', value: [{ ...visibleReport, contentUnavailable: true }, { ...peer, contentUnavailable: true }] });
    await click(copy.refreshReports);
    expect(label(copy.withdraw).getAttribute('aria-description')).toBe(copy.withdrawAmbiguous);
    expect(app.withdraw).not.toHaveBeenCalled();
  });

  it('rechecks the withdrawal target before dispatch and blocks a retry when a peer report appears', async () => {
    app.list.mockResolvedValue({ kind: 'read', value: [visibleReport] });
    app.withdraw.mockResolvedValueOnce({ kind: 'uncertain' });
    view = await render(element());
    await click(copy.safety);
    await click(copy.withdraw);
    await type(label(copy.withdrawReason), 'I changed my mind');
    await click(copy.reviewWithdrawal);
    app.list.mockResolvedValueOnce({ kind: 'read', value: [visibleReport, peer] });
    await click(copy.confirmWithdrawal);
    contains(copy.withdrawAmbiguous);
    expect(app.withdraw).not.toHaveBeenCalled();

    await click(copy.refreshReports);
    await click(copy.reviewWithdrawal);
    await click(copy.confirmWithdrawal);
    contains(copy.uncertainWithdrawal);
    app.list.mockResolvedValueOnce({ kind: 'read', value: [visibleReport, peer] });
    await click(copy.refreshReports);
    contains(copy.withdrawAmbiguous);
    absent(copy.retryWithdrawal);
    expect(app.withdraw).toHaveBeenCalledOnce();
  });

  it('conceals a submitted draft on a dashboard refusal, then requires a fresh published read and retries the original key', async () => {
    vi.mocked(randomUUID).mockReturnValueOnce('operation-key').mockReturnValue('different-key');
    app.submit.mockResolvedValueOnce({ kind: 'uncertain' });
    view = await render(element());
    await click(copy.safety);
    await reportFields();
    await pickIncident();
    await click(copy.submitReport);
    expect(app.submit.mock.calls[0]?.[2]).toBe('operation-key');
    contains(copy.uncertainReport);
    absent(copy.submitReport);
    app.readReady = false;
    app.caseVerified = false;
    await act(async () => retireRefusedResumeDraftScope(app.member, { code: '42501' }, 'dashboard'));
    await view.rerender(element());
    absent(copy.managementPerson);
    app.readReady = true;
    await view.rerender(element());
    absent(copy.managementPerson); // Dashboard alone does not verify this case.
    app.caseVerified = true;
    app.list.mockResolvedValueOnce({ kind: 'failed', reason: 'unavailable' });
    await view.rerender(element());
    absent(copy.retryReport);
    await click(copy.refreshReports); // Initial list can restore the form, not arm retry.
    expect(body(copy.managementPerson)).toBe('Supervisor');
    contains(copy.uncertainReport);
    absent(copy.retryReport);
    app.list.mockResolvedValueOnce({ kind: 'failed', reason: 'unavailable' });
    await click(copy.refreshReports);
    absent(copy.retryReport);
    await click(copy.refreshReports);
    await click(copy.retryReport);
    expect(app.submit.mock.calls[1]?.slice(1)).toEqual(app.submit.mock.calls[0]?.slice(1));
    expect(randomUUID).toHaveBeenCalledOnce();
  });

  it('keeps a dispatched report and its retry key on its own issue after navigation', async () => {
    let finish!: (answer: unknown) => void;
    app.submit.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    vi.mocked(randomUUID).mockReturnValueOnce('operation-key').mockReturnValue('different-key');
    view = await render(element());
    await click(copy.safety);
    await reportFields();
    await pickIncident();
    await click(copy.submitReport);
    const [port, payload, key] = app.submit.mock.calls[0] as [CaseActionPort, RetaliationDraft, string];

    caseID = 'case-b';
    await view.rerender(element());
    await click(copy.safety);
    expect(body(copy.managementPerson)).toBe('');
    expect(port.current()).toBe(false);
    const readsOnSecondCase = app.list.mock.calls.length;
    await act(async () => finish({ kind: 'stale', dispatched: true }));
    expect(app.list).toHaveBeenCalledTimes(readsOnSecondCase);
    expect(view.container.textContent).not.toContain(copy.uncertainReport);

    caseID = 'case-a';
    await view.rerender(element());
    await click(copy.safety);
    contains(copy.uncertainReport);
    expect(body(copy.managementPerson)).toBe('Supervisor');
    absent(copy.submitReport);
    absent(copy.retryReport);
    await click(copy.refreshReports);
    await click(copy.retryReport);
    expect(app.submit.mock.calls[1]?.slice(1)).toEqual([payload, key]);
    expect(randomUUID).toHaveBeenCalledOnce();
  });

  it('keeps an accepted report locked through an unavailable proof and a failed refresh', async () => {
    app.submit.mockResolvedValueOnce({ kind: 'confirmed', verified: false });
    view = await render(element());
    await click(copy.safety);
    await reportFields();
    await pickIncident();
    await click(copy.submitReport);
    contains(copy.savedRefreshFailed);
    expect(body(copy.managementPerson)).toBe('Supervisor');
    absent(copy.submitReport);
    absent(copy.retryReport);
    app.list.mockResolvedValueOnce({ kind: 'failed', reason: 'unavailable' });
    await click(copy.refreshReports);
    contains(copy.savedRefreshFailed);
    expect(body(copy.managementPerson)).toBe('Supervisor');
    absent(copy.retryReport);
    await click(copy.refreshReports);
    contains(copy.reportSaved);
    expect(body(copy.managementPerson)).toBe('');
    expect(app.submit).toHaveBeenCalledOnce();
  });

  it.each(['unavailable', 'verify'])('conceals stale Safety rows on a %s refresh and restores the draft after verification', async reason => {
    app.list.mockResolvedValueOnce({ kind: 'read', value: [visibleReport] });
    view = await render(element());
    await click(copy.safety);
    contains('Shift removed');
    await type(label(copy.managementPerson), 'Unsent draft');
    app.list.mockResolvedValueOnce({ kind: 'failed', reason });
    await click(copy.refreshReports);
    expect(view.container.textContent).not.toContain('Shift removed');
    absent(copy.withdraw);
    contains(reason === 'verify' ? copy.verify : copy.reportsUnavailable);
    app.list.mockResolvedValueOnce({ kind: 'read', value: [{ ...visibleReport, adverseAction: 'Verified detail' }] });
    await click(copy.refreshReports);
    contains('Verified detail');
    expect(body(copy.managementPerson)).toBe('Unsent draft');
  });

  it('loads fresh rows after reopens and parent reads without losing typed report or withdrawal text', async () => {
    app.list.mockResolvedValueOnce({ kind: 'read', value: [visibleReport] });
    view = await render(element());
    await click(copy.safety);
    await reportFields();
    await click(copy.withdraw);
    await type(label(copy.withdrawReason), 'Keep this reason');
    await click(copy.reviewWithdrawal);
    expect(label(copy.confirmWithdrawal)).toBeTruthy();

    await click(copy.safety);
    app.list.mockResolvedValueOnce({ kind: 'read', value: [{ ...visibleReport, adverseAction: 'Fresh detail after reopen' }] });
    await click(copy.safety);
    absent(copy.confirmWithdrawal);
    expect(view.container.textContent).not.toContain('Shift removed');
    contains('Fresh detail after reopen');
    expect(body(copy.withdrawReason)).toBe('Keep this reason');
    expect(body(copy.managementPerson)).toBe('Supervisor');

    app.list.mockResolvedValueOnce({ kind: 'read', value: [{ ...visibleReport, status: 'in_review', adverseAction: 'Fresh detail from sibling action' }] });
    caseRevision = { updates: [{ id: 'note-old' }] };
    await view.rerender(element());
    contains('Fresh detail from sibling action');
    expect(label(copy.reviewWithdrawal).getAttribute('aria-description')).toBe(copy.access);
    expect(body(copy.managementPerson)).toBe('Supervisor');
    expect(app.list).toHaveBeenCalledTimes(3);
  });

  it('asks for the day without a time zone, and names the zone of a time as people write it', async () => {
    view = await render(element());
    await note();
    await click(copy.safety);
    expect(view.container.querySelector('[aria-label^="Date it happened (optional)"]')!.getAttribute('aria-label')).not.toMatch(/·|Los_Angeles/);
    expect(view.container.querySelector('[aria-label^="Incident date and time · P"]')!.getAttribute('aria-label')).toMatch(/· P[SD]T/);
    expect(view.container.textContent).not.toContain('America/');
  });

  it('hides both date pickers while the group clock is unresolved and rechecks incident time after a zone change', async () => {
    viewerZone = null;
    view = await render(element());
    await note();
    await click(copy.safety);
    contains(copy.clockUnavailable);
    expect(view.container.textContent).not.toContain('America/New_York');
    expect(view.container.querySelector('[aria-label^="Date it happened"]')).toBeNull();
    expect(view.container.querySelector('[aria-label^="Incident date and time"]')).toBeNull();
    await reportFields();
    expect(label(copy.submitReport).getAttribute('aria-description')).toBe(copy.clockUnavailable);
    await click(copy.submitReport);
    expect(app.submit).not.toHaveBeenCalled();
    viewerZone = 'America/Los_Angeles';
    await view.rerender(element());
    await pickIncident();
    viewerZone = 'America/Chicago';
    await view.rerender(element());
    expect(label(copy.submitReport).getAttribute('aria-description')).toBe(copy.recheckIncidentTime);
    await click(copy.submitReport);
    expect(app.submit).not.toHaveBeenCalled();
    await pickIncident();
    await click(copy.submitReport);
    expect(app.submit.mock.calls[0]?.[1]).toMatchObject({ incidentZone: 'America/Chicago' });
  });

  it('does not show the US guide or disclaimer for organizations outside the US', async () => {
    app.country = 'CA';
    view = await render(element());
    await click(copy.safety);
    absent(copy.rightsGuide);
    expect(view.container.textContent).not.toContain(copy.rightsDisclaimer);
  });

  it('has bilingual member-facing copy without raw identifiers or legacy brands', () => {
    const { en, es } = memberCaseActionsCopy;
    expect(Object.keys(en).sort()).toEqual(Object.keys(es).sort());
    for (const value of [...Object.values(en), ...Object.values(es)]) {
      if (typeof value !== 'string') continue;
      expect(value.trim()).not.toBe('');
      expect(value).not.toMatch(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/iu);
    }
  });
});
