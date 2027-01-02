// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { Alert, Linking } from 'react-native';
import { queueAccessibilityAnnouncement } from '../lib/announce';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetPasswordSignIn, passwordSignIn } from '../testing/passwordSignIn';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { INCIDENT_NOTES_READERS, INCIDENT_NOTES_RETENTION, NOT_FOR_EMERGENCIES } from '../lib/sensitiveInputDisclosure';
import { nativeUiText } from '../lib/nativeUiCopy';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// UX-UG-BLOCKED-BUTTON-GIVES-NO-REASON-STAFF-DESKS-20261122 (#9468,
// M2-9 and the purpose miss): staff Save contact stayed grey until a member,
// a purpose and, for a follow-up, a date were given, with nothing saying so.
const app = vi.hoisted(() => ({
  released: true,
  language: 'en' as 'en' | 'es', person: 'steward-1', organization: 'org-1', role: 'steward', organizationRoles: ['steward', 'coordinator'], membershipOrganizationRoles: undefined as string[] | undefined,
  locked: false, privacyCovered: false, sessionRestricted: false, sessionPinRestrictionConfirmed: false, sessionRestrictionPending: false, assuranceUnavailable: false, signOutBusy: false,
  country: null as string | null,
}));
const adapter = vi.hoisted(() => ({
  load: vi.fn<() => Promise<unknown>>(),
  acknowledgeHandoff: vi.fn<(actor: unknown, id: string) => Promise<unknown>>(),
  declineHandoff: vi.fn<(actor: unknown, id: string) => Promise<unknown>>(),
  listHandoffs: vi.fn<(actor: unknown, filters?: unknown) => Promise<unknown>>(),
  initiateHandoff: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  searchHandoffMembers: vi.fn<() => Promise<unknown>>(),
  searchHandoffStewards: vi.fn<() => Promise<unknown>>(),
  recordHrContact: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  saveOnboardingStep: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  loadOnboardingOversight: vi.fn<() => Promise<unknown>>().mockResolvedValue({ state: 'unavailable' }),
  saveEmergencyChecklist: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  alertEmergencySteward: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  createAccommodation: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  // Record 14110: a changed request reads its history.
  listAccommodationHistory: vi.fn<(actor: unknown, requestId: string) => Promise<unknown>>().mockResolvedValue([]),
  saveMentorshipGoal: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  updateMemberOnboarding: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
}));
const writeProof = vi.hoisted(() => vi.fn<() => Promise<'current' | 'unavailable'>>().mockResolvedValue('current'));
const pushRoute = vi.hoisted(() => vi.fn<(path: string) => void>());
type MemberSupportModule = typeof import('../../../../src/features/memberSupport/index.js');
vi.mock('../../../../src/features/memberSupport/index.js', async (importOriginal) => {
  const actual = await importOriginal<MemberSupportModule>();
  return { ...actual, createMemberSupportAdapter: () => adapter };
});
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, StateMessage: (props: Parameters<typeof ui.StateMessage>[0] & { action?: ReactNode }) =>
    h('div', { 'aria-live': 'polite' }, h(ui.StateMessage, props), props.action) };
});
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
const searchSpoken = vi.hoisted(() => vi.fn((_words: string) => () => undefined));
vi.mock('../lib/announce', () => ({ queueAccessibilityAnnouncement: vi.fn(() => () => undefined), useAccessibilityAnnouncementQueue: () => searchSpoken }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://portal.example.test' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: pushRoute }), router: { push: pushRoute } }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), warning: vi.fn(), select: vi.fn() } }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
// Use the real group clock with a unit west of its chapter and organization.
vi.mock('../services/groupTimeZones', () => ({
  HELD_ZONES: { released: false },
  readGroupTimeZones: async () => app.released ? {
    released: true, organization: { timeZone: 'Europe/Berlin' },
    chapters: [{ chapterId: 'chapter-1', timeZone: 'America/Chicago' }],
    memberClock: { chapterId: 'chapter-1', timeZone: 'America/Los_Angeles' },
  } : { released: false },
}));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
    mode: 'authenticated', memberLanguage: app.language, session: { user: { id: app.person } },
    dashboard: { member: { id: app.person, chapterID: 'chapter-1' } }, organizationID: app.organization, chosenStaffRole: app.role,
    chapterMemberships: [{ chapterID: 'chapter-1', selected: true, organizationRoles: app.membershipOrganizationRoles ?? app.organizationRoles }], authorizedRoles: app.organizationRoles,
    organizationRoles: app.organizationRoles, chapterRoles: ['steward', 'coordinator'],
    locked: app.locked, privacyCovered: app.privacyCovered, sessionRestricted: app.sessionRestricted, sessionPinRestrictionConfirmed: app.sessionPinRestrictionConfirmed,
    sessionRestrictionPending: app.sessionRestrictionPending, assuranceUnavailable: app.assuranceUnavailable, signOutBusy: app.signOutBusy,
    regionalFormats: app.country ? { country: app.country } : null,
  }) };
});
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ ...stubSessionWriter(() => null, app.person), check: writeProof }), getSupabaseClient: () => null }));

import type { NativeOversight } from './onboardingOversightModel';
import { HrPanel, MemberSupportScreen } from './MemberSupportScreen';
import { HANDOFF_PEOPLE_FAILURE, handoffSendFailure, settleMemberSupportCommit } from './memberSupportNotice';
import { discardSupportCopyHandoff, SUPPORT_COPY_HANDOFF_MAX_AGE_MS } from '../services/memberSupportCopy';

let view: Rendered | null = null;
afterEach(async () => {
  await view?.unmount();
  view = null;
  clearHeldDrafts();
  discardSupportCopyHandoff();
  vi.restoreAllMocks();
  app.released = true;
  Object.assign(app, {
    language: 'en', person: 'steward-1', organization: 'org-1', role: 'steward', organizationRoles: ['steward', 'coordinator'], membershipOrganizationRoles: undefined,
    locked: false, privacyCovered: false, sessionRestricted: false, sessionRestrictionPending: false, assuranceUnavailable: false, signOutBusy: false,
    country: null,
  });
  setPlatform('ios');
  writeProof.mockReset().mockResolvedValue('current');
  adapter.loadOnboardingOversight.mockReset().mockResolvedValue({ state: 'unavailable' });
});

const model: Parameters<typeof HrPanel>[0]['model'] = {
  state: 'ready', staff: true, configurationStaff: true, hrTargets: ['member-7'],
  supportAccess: { mode: 'steward', hasCoveringSteward: null }, supportSummary: null, viewerUserId: 'steward-1', hrDirectory: null, hrContacts: [], emergencyChecklists: [], accommodations: [],
  accommodationSummary: { open: 0 }, onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [],
  mentorshipDirectory: [{ userId: 'member-7', label: 'Avery Lake', chapterId: 'chapter-1' }], handoffs: { items: [], nextCursor: null },
};
const memberModel: typeof model = {
  ...model, staff: false, configurationStaff: false, supportAccess: { mode: 'member', hasCoveringSteward: true },
  hrTargets: [], mentorshipDirectory: [],
};

const files = vi.hoisted(() => ({
  create: vi.fn(), write: vi.fn<(bytes: Uint8Array) => void>(), cleanup: vi.fn<() => Promise<void>>(),
  share: vi.fn<() => Promise<void>>(), pick: vi.fn<() => Promise<unknown>>(), remove: vi.fn(),
}));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: files.share }));
vi.mock('expo-file-system', () => ({ Directory: { pickDirectoryAsync: files.pick } }));
vi.mock('../services/attachments', () => ({
  createOpaqueAttachmentCacheFile: async () => ({ uri: 'file://protected/opaque.pdf', write: files.write }),
  cleanupLocalURI: files.cleanup,
}));

const personalWorkspace = () => ({
  ...memberModel, memberCopyAvailable: true, memberUserId: app.person, viewerUserId: app.person,
  organizationId: app.organization, memberDisplayName: 'Ana Díaz', organizationName: 'Tamarack',
  emergencyChecklists: [{ id: 'own', memberUserId: app.person, scenario: 'unsafe_work', notes: 'Saved', updatedAt: '2026-08-01T12:00:00Z', completedSteps: [] }],
});

it.each<'en' | 'es'>(['en', 'es'])('offers two separate personal PDFs in %s', async (language: 'en' | 'es') => {
  Object.assign(app, { role: 'member', organizationRoles: [], language });
  adapter.load.mockReset().mockResolvedValue(personalWorkspace());
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  expect(getExposed(container, language === 'es' ? 'Guardar mi copia: Mis notas de emergencia' : 'Save my copy: My emergency notes')).toBeTruthy();
  await press(getExposed(container, nativeUiText(language)('HR contact')));
  expect(getExposed(container, language === 'es' ? 'Guardar mi copia: Mis contactos con Recursos Humanos' : 'Save my copy: My HR contacts').getAttribute('aria-disabled')).toBe('true');
});

// #14158 (A5): under who can read a member's records, a member in a
// United States organization can open the rights guide's own words on
// retaliation, as Member questions, Voting and Collective actions offer it.
describe('the retaliation guide under who can read these records', () => {
  const link = 'Read what the rights guide says about retaliation';
  async function openAs(role: 'member' | 'steward', country: string | null) {
    Object.assign(app, role === 'member' ? { role: 'member', organizationRoles: [] } : {}, { country });
    adapter.load.mockReset().mockResolvedValue(role === 'member' ? personalWorkspace() : model);
    pushRoute.mockReset();
    view = await render(h(MemberSupportScreen, {}));
    return view.container;
  }

  it.each<'rights' | 'HR contact' | 'Accommodations'>(['rights', 'HR contact', 'Accommodations'])('opens the guide from %s for a worker in the United States', async (tab) => {
    const container = await openAs('member', 'US');
    if (tab !== 'rights') await press(getExposed(container, tab));
    expect(container.textContent).toContain('The rights guide is general information, not legal advice.');
    expect(pushRoute).not.toHaveBeenCalled();
    await press(getExposed(container, link));
    await vi.waitFor(() => expect(pushRoute).toHaveBeenCalledExactlyOnceWith('/feature/rights?source=rights%3Aretaliation'));
  });

  it('shows no link where the rights guide has no retaliation guide', async () => {
    const container = await openAs('member', 'CA');
    expect(container.textContent).not.toContain(link);
  });

  it('shows no link on the committee view of covered workers', async () => {
    const container = await openAs('steward', 'US');
    expect(container.textContent).not.toContain(link);
  });
});

describe('saving a personal PDF', () => {
  async function open(platform: 'ios' | 'android') {
    setPlatform(platform);
    Object.assign(app, { role: 'member', organizationRoles: [] });
    vi.clearAllMocks();
    adapter.load.mockReset().mockResolvedValue(personalWorkspace());
    files.create.mockReturnValue({ write: files.write, delete: files.remove });
    files.pick.mockResolvedValue({ createFile: files.create });
    view = await render(h(MemberSupportScreen, {}));
    return getExposed(view.container, 'Save my copy: My emergency notes');
  }

  it('hands iOS only freshly read notes and cleans up even when the sheet is dismissed', async () => {
    const button = await open('ios');
    await type(getExposed(view!.container, 'Private incident notes'), 'UNSAVED');
    const fresh = personalWorkspace();
    fresh.emergencyChecklists[0]!.notes = 'FRESH';
    adapter.load.mockResolvedValueOnce(fresh);
    await press(button);
    await vi.waitFor(() => expect(files.cleanup).toHaveBeenCalledWith('file://protected/opaque.pdf'));
    expect(files.share).toHaveBeenCalledWith('file://protected/opaque.pdf', expect.objectContaining({ mimeType: 'application/pdf' }));
    const body = new TextDecoder().decode(files.write.mock.calls[0]![0]);
    expect(body).toContain('FRESH');
    expect(body).not.toMatch(/UNSAVED|Saved/);
    expect(adapter.saveEmergencyChecklist).not.toHaveBeenCalled();
    expect(adapter.alertEmergencySteward).not.toHaveBeenCalled();
  });

  it('removes an iOS file on handoff failure and offers a retry', async () => {
    const button = await open('ios');
    files.share.mockRejectedValueOnce(new Error('failed'));
    await act(async () => {
      await press(button);
      await vi.waitFor(() => expect(files.cleanup).toHaveBeenCalledOnce());
    });
    expect(view!.container.textContent).toContain('We couldn’t make your copy. Try again.');
  });

  it('rechecks the person after writing the protected file', async () => {
    const button = await open('ios');
    files.write.mockImplementationOnce(() => { writeProof.mockResolvedValue('unavailable'); });
    await act(async () => {
      await press(button);
      await vi.waitFor(() => expect(files.cleanup).toHaveBeenCalledOnce());
    });
    expect(files.share).not.toHaveBeenCalled();
  });

  it('writes to the Android folder only after the worker chooses it', async () => {
    const button = await open('android');
    await press(button);
    await vi.waitFor(() => expect(files.write).toHaveBeenCalledOnce());
    expect(files.create).toHaveBeenCalledWith('My emergency notes.pdf', 'application/pdf');
    expect(files.share).not.toHaveBeenCalled();
  });

  it('creates nothing after Android cancellation', async () => {
    const button = await open('android');
    files.pick.mockRejectedValueOnce(Object.assign(new Error('cancel'), { code: 'ERR_PICKER_CANCELLED' }));
    await press(button);
    await vi.waitFor(() => expect(files.pick).toHaveBeenCalledOnce());
    expect(files.create).not.toHaveBeenCalled();
    expect(view!.container.textContent).not.toContain('We couldn’t make your copy.');
  });

  it.each<'person' | 'organization' | 'role'>(['person', 'organization', 'role'])('abandons the Android picker on a change of %s', async (field: 'person' | 'organization' | 'role') => {
    const button = await open('android');
    let choose!: (folder: unknown) => void;
    files.pick.mockReturnValueOnce(new Promise((resolve) => { choose = resolve; }));
    await press(button);
    await vi.waitFor(() => expect(files.pick).toHaveBeenCalledOnce());
    app[field] = 'other';
    await view!.rerender(h(MemberSupportScreen, {}));
    await act(async () => choose({ createFile: files.create }));
    expect(files.create).not.toHaveBeenCalled();
    expect(files.write).not.toHaveBeenCalled();
  });

  it('completes an Android copy after the folder picker raises and drops the privacy cover', async () => {
    const button = await open('android');
    let choose!: (folder: unknown) => void;
    files.pick.mockReturnValueOnce(new Promise((resolve) => { choose = resolve; }));
    const fresh = personalWorkspace();
    fresh.emergencyChecklists[0]!.notes = 'AFTER_PICKER';
    adapter.load.mockResolvedValueOnce(fresh);

    await press(button);
    await vi.waitFor(() => expect(files.pick).toHaveBeenCalledOnce());
    // Opening Android's system folder picker backgrounds the app and raises the privacy cover.
    app.privacyCovered = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    await act(async () => choose({ createFile: files.create }));
    // Nothing may be read, created or written while covered.
    expect(adapter.load).toHaveBeenCalledOnce();
    expect(files.create).not.toHaveBeenCalled();
    expect(files.write).not.toHaveBeenCalled();

    // Returning to the foreground clears the cover, then performs a fresh read and write.
    app.privacyCovered = false;
    await view!.rerender(h(MemberSupportScreen, {}));
    await vi.waitFor(() => expect(files.write).toHaveBeenCalledOnce());
    expect(adapter.load).toHaveBeenCalledTimes(2);
    expect(files.create).toHaveBeenCalledWith('My emergency notes.pdf', 'application/pdf');
    expect(new TextDecoder().decode(files.write.mock.calls[0]![0])).toContain('AFTER_PICKER');
    expect(view!.container.textContent).not.toContain('We couldn’t make your copy.');
  });

  it('completes an Android HR copy after the folder picker raises and drops the privacy cover', async () => {
    setPlatform('android');
    Object.assign(app, { role: 'member', organizationRoles: [] });
    vi.clearAllMocks();
    const hrWorkspace = () => ({
      ...personalWorkspace(),
      hrContacts: [{
        id: 'hr-own', memberUserId: app.person, writtenByMe: true, memberLabel: 'Ana Díaz',
        channel: 'email', purpose: 'Leave notice', disposition: 'reached', note: 'My own note',
        occurredAt: '2026-08-01T12:00:00Z', followUpOn: null,
      }],
    });
    adapter.load.mockReset().mockResolvedValue(hrWorkspace());
    files.create.mockReturnValue({ write: files.write, delete: files.remove });
    let choose!: (folder: unknown) => void;
    files.pick.mockReturnValueOnce(new Promise((resolve) => { choose = resolve; }));
    view = await render(h(MemberSupportScreen, {}));
    await press(getExposed(view.container, 'HR contact'));
    await press(getExposed(view.container, 'Save my copy: My HR contacts'));
    await vi.waitFor(() => expect(files.pick).toHaveBeenCalledOnce());
    app.privacyCovered = true;
    await view.rerender(h(MemberSupportScreen, {}));
    await act(async () => choose({ createFile: files.create }));
    expect(files.create).not.toHaveBeenCalled();
    app.privacyCovered = false;
    await view.rerender(h(MemberSupportScreen, {}));
    await vi.waitFor(() => expect(files.write).toHaveBeenCalledOnce());
    expect(files.create).toHaveBeenCalledWith('My HR contacts.pdf', 'application/pdf');
    expect(new TextDecoder().decode(files.write.mock.calls[0]![0])).toContain('Leave notice');
  });

  it('shows the existing failure message and writes nothing if the session is refused after returning from Android folder selection', async () => {
    const button = await open('android');
    let choose!: (folder: unknown) => void;
    files.pick.mockReturnValueOnce(new Promise((resolve) => { choose = resolve; }));
    await press(button);
    await vi.waitFor(() => expect(files.pick).toHaveBeenCalledOnce());
    app.privacyCovered = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    await act(async () => choose({ createFile: files.create }));
    writeProof.mockResolvedValueOnce('unavailable');
    app.privacyCovered = false;
    await view!.rerender(h(MemberSupportScreen, {}));
    await vi.waitFor(() => expect(view!.container.textContent).toContain('We couldn’t make your copy. Try again.'));
    expect(files.create).not.toHaveBeenCalled();
    expect(files.write).not.toHaveBeenCalled();
  });

  it('cancels an Android copy and shows the retry failure after unlock when the app locks during folder selection', async () => {
    const button = await open('android');
    let choose!: (folder: unknown) => void;
    files.pick.mockReturnValueOnce(new Promise((resolve) => { choose = resolve; }));
    await press(button);
    await vi.waitFor(() => expect(files.pick).toHaveBeenCalledOnce());
    app.privacyCovered = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    app.locked = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    await act(async () => choose({ createFile: files.create }));
    app.privacyCovered = false;
    await view!.rerender(h(MemberSupportScreen, {}));
    expect(files.create).not.toHaveBeenCalled();
    expect(files.write).not.toHaveBeenCalled();

    app.locked = false;
    await view!.rerender(h(MemberSupportScreen, {}));
    expect(files.create).not.toHaveBeenCalled();
    expect(files.write).not.toHaveBeenCalled();
    expect(view!.container.textContent).toContain('We couldn’t make your copy. Try again.');

    const freshButton = getExposed(view!.container, 'Save my copy: My emergency notes');
    expect(freshButton.getAttribute('aria-busy')).not.toBe('true');
    await press(freshButton);
    await vi.waitFor(() => expect(files.write).toHaveBeenCalledOnce());
    expect(view!.container.textContent).not.toContain('We couldn’t make your copy.');
  });

  it('cancels a picked Android folder if the app locks before the privacy cover drops', async () => {
    const button = await open('android');
    let choose!: (folder: unknown) => void;
    files.pick.mockReturnValueOnce(new Promise((resolve) => { choose = resolve; }));
    await press(button);
    await vi.waitFor(() => expect(files.pick).toHaveBeenCalledOnce());
    app.privacyCovered = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    await act(async () => choose({ createFile: files.create }));
    expect(files.create).not.toHaveBeenCalled();

    app.locked = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    app.privacyCovered = false;
    app.locked = false;
    await view!.rerender(h(MemberSupportScreen, {}));
    expect(files.create).not.toHaveBeenCalled();
    expect(files.write).not.toHaveBeenCalled();
    expect(view!.container.textContent).toContain('We couldn’t make your copy. Try again.');
  });

  // BUG-UNIONGROUND-ANDROID-SUPPORT-COPY-LOST-ACROSS-RESUME-20261219 (#14828):
  // on a phone the resume after the picker clears protected state (`booting`)
  // and unmounts Member support, so the pick must outlive this screen.
  async function pickAcrossRemount(answer: (choose: (folder: unknown) => void, refuse: (error: unknown) => void) => void) {
    const button = await open('android');
    let choose!: (folder: unknown) => void;
    let refuse!: (error: unknown) => void;
    files.pick.mockReturnValueOnce(new Promise((resolve, reject) => { choose = resolve; refuse = reject; }));
    await press(button);
    await vi.waitFor(() => expect(files.pick).toHaveBeenCalledOnce());
    app.privacyCovered = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    // The resume's `booting` read unmounts the route while the picker is open.
    await view!.unmount();
    view = null;
    await act(async () => answer(choose, refuse));
    app.privacyCovered = false;
  }

  it('finishes an Android copy after the resume unmounts and remounts Worker support', async () => {
    const fresh = personalWorkspace();
    fresh.emergencyChecklists[0]!.notes = 'AFTER_REMOUNT';
    await pickAcrossRemount((choose) => choose({ createFile: files.create }));
    expect(files.create).not.toHaveBeenCalled();
    adapter.load.mockReset().mockResolvedValue(fresh);
    view = await render(h(MemberSupportScreen, {}));
    await vi.waitFor(() => expect(files.write).toHaveBeenCalledOnce());
    expect(files.create).toHaveBeenCalledWith('My emergency notes.pdf', 'application/pdf');
    expect(new TextDecoder().decode(files.write.mock.calls[0]![0])).toContain('AFTER_REMOUNT');
    expect(view.container.textContent).not.toContain('We couldn’t make your copy.');
  });

  it('shows the retry failure after a remount when the picker fails while Worker support is gone', async () => {
    await pickAcrossRemount((_choose, refuse) => refuse(new Error('picker failed')));
    view = await render(h(MemberSupportScreen, {}));
    await vi.waitFor(() => expect(view!.container.textContent).toContain('We couldn’t make your copy. Try again.'));
    expect(files.create).not.toHaveBeenCalled();
  });

  it('retires a folder chosen across a remount when Worker support comes back locked', async () => {
    await pickAcrossRemount((choose) => choose({ createFile: files.create }));
    app.locked = true;
    view = await render(h(MemberSupportScreen, {}));
    app.locked = false;
    await view.rerender(h(MemberSupportScreen, {}));
    await vi.waitFor(() => expect(view!.container.textContent).toContain('We couldn’t make your copy. Try again.'));
    expect(files.create).not.toHaveBeenCalled();
    expect(files.write).not.toHaveBeenCalled();
  });

  it('never hands a folder chosen across a remount to another reader', async () => {
    await pickAcrossRemount((choose) => choose({ createFile: files.create }));
    app.person = 'member-2';
    adapter.load.mockReset().mockResolvedValue(personalWorkspace());
    view = await render(h(MemberSupportScreen, {}));
    await vi.waitFor(() => expect(getExposed(view!.container, 'Save my copy: My emergency notes')).toBeTruthy());
    expect(files.create).not.toHaveBeenCalled();
    expect(files.write).not.toHaveBeenCalled();
  });

  it('drops a folder chosen across a remount that waited longer than two minutes', async () => {
    const start = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(start);
    await pickAcrossRemount((choose) => choose({ createFile: files.create }));
    vi.spyOn(Date, 'now').mockReturnValue(start + SUPPORT_COPY_HANDOFF_MAX_AGE_MS + 1);
    view = await render(h(MemberSupportScreen, {}));
    await vi.waitFor(() => expect(getExposed(view!.container, 'Save my copy: My emergency notes').getAttribute('aria-busy')).not.toBe('true'));
    expect(files.create).not.toHaveBeenCalled();
    expect(view.container.textContent).not.toContain('We couldn’t make your copy.');
  });

  it('cleans up an open iOS share sheet cleanly if the privacy cover flashes during sharing', async () => {
    const button = await open('ios');
    let finishShare!: () => void;
    files.share.mockReturnValueOnce(new Promise<void>((resolve) => { finishShare = resolve; }));
    await press(button);
    await vi.waitFor(() => expect(files.share).toHaveBeenCalledOnce());
    app.privacyCovered = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    app.privacyCovered = false;
    await view!.rerender(h(MemberSupportScreen, {}));
    await act(async () => finishShare());
    await vi.waitFor(() => expect(files.cleanup).toHaveBeenCalledWith('file://protected/opaque.pdf'));
    expect(view!.container.textContent).not.toContain('We couldn’t make your copy.');
  });

  it.each<'locked' | 'privacyCovered'>(['locked', 'privacyCovered'])('aborts an in-flight iOS copy when %s activates before sharing and cleans up the cache file', async (signal) => {
    const button = await open('ios');
    let finishCheck!: (verdict: 'current') => void;
    files.write.mockImplementationOnce(() => {
      writeProof.mockImplementationOnce(() => new Promise<'current'>((resolve) => { finishCheck = resolve; }));
    });
    await press(button);
    await vi.waitFor(() => expect(finishCheck).toBeTypeOf('function'));
    app[signal] = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    await act(async () => finishCheck('current'));
    await vi.waitFor(() => expect(files.cleanup).toHaveBeenCalledWith('file://protected/opaque.pdf'));
    expect(files.share).not.toHaveBeenCalled();
  });

  it('deletes a created Android file if lock activates before writing bytes', async () => {
    const button = await open('android');
    let finishCheck!: (verdict: 'current') => void;
    files.create.mockImplementationOnce(() => {
      writeProof.mockImplementationOnce(() => new Promise<'current'>((resolve) => { finishCheck = resolve; }));
      return { write: files.write, delete: files.remove };
    });
    await press(button);
    await vi.waitFor(() => expect(finishCheck).toBeTypeOf('function'));
    app.locked = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    await act(async () => finishCheck('current'));
    await vi.waitFor(() => expect(files.remove).toHaveBeenCalledOnce());
    expect(files.write).not.toHaveBeenCalled();
    app.locked = false;
    await view!.rerender(h(MemberSupportScreen, {}));
    expect(view!.container.textContent).toContain('We couldn’t make your copy. Try again.');
  });

  it('aborts an Android write when privacy cover activates after folder selection during write', async () => {
    const button = await open('android');
    let finishCheck!: (verdict: 'current') => void;
    files.create.mockImplementationOnce(() => {
      writeProof.mockImplementationOnce(() => new Promise<'current'>((resolve) => { finishCheck = resolve; }));
      return { write: files.write, delete: files.remove };
    });
    await press(button);
    await vi.waitFor(() => expect(finishCheck).toBeTypeOf('function'));
    app.privacyCovered = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    await act(async () => finishCheck('current'));
    await vi.waitFor(() => expect(files.remove).toHaveBeenCalledOnce());
    expect(files.write).not.toHaveBeenCalled();
  });

  it('retires an in-flight phone copy when a workspace reload withdraws capability out of order', async () => {
    const button = await open('ios');
    let resolveCopyRead!: (workspace: unknown) => void;
    adapter.load
      .mockReturnValueOnce(new Promise((resolve) => { resolveCopyRead = resolve; }))
      .mockResolvedValueOnce({ ...personalWorkspace(), memberCopyAvailable: false });
    adapter.saveEmergencyChecklist.mockResolvedValueOnce({ saved: true });
    await press(button);
    await vi.waitFor(() => expect(resolveCopyRead).toBeTypeOf('function'));
    await press(getExposed(view!.container, 'Save progress'));
    await vi.waitFor(() => expect(view!.container.querySelector('[aria-label="Save my copy: My emergency notes"]')).toBeNull());
    await act(async () => resolveCopyRead(personalWorkspace()));
    expect(files.write).not.toHaveBeenCalled();
    expect(files.share).not.toHaveBeenCalled();
    expect(files.cleanup).not.toHaveBeenCalled();
  });

  it.each<'locked' | 'privacyCovered' | 'sessionRestricted' | 'sessionRestrictionPending'>([
    'locked', 'privacyCovered', 'sessionRestricted', 'sessionRestrictionPending',
  ])('hides Save my copy while %s is active', async (signal) => {
    await open('ios');
    app[signal] = true;
    await view!.rerender(h(MemberSupportScreen, {}));
    expect(view!.container.querySelector('[aria-label="Save my copy: My emergency notes"]')).toBeNull();
  });
});

it.each<['en' | 'es', boolean, string, string]>([
  ['en', false, 'In progress', 'Status unavailable'],
  ['es', false, 'En curso', 'Estado no disponible'],
  ['en', true, 'In progress', 'Status unavailable'],
  ['es', true, 'En curso', 'Estado no disponible'],
])('gives onboarding progress a readable status in %s (live roster: %s)', async (language, live, inProgress, unavailable) => {
  app.language = language;
  const raw = 'review_waiting_v2';
  const roster = [
    { id: 'plan-1', memberUserId: 'member-7', memberLabel: 'Avery Lake', status: 'in_progress', completedStepIds: ['step-1'] },
    { id: 'plan-2', memberUserId: 'member-8', memberLabel: 'Morgan Lane', status: raw, completedStepIds: [] },
  ];
  const workspace: typeof model = {
    ...model,
    onboardingProgram: [
      { id: 'step-1', title: 'Welcome', description: '', position: 10, active: true },
      { id: 'step-2', title: 'Meet the committee', description: '', position: 20, active: true },
    ],
    onboardingPlan: { id: 'own-plan', status: raw, completedStepIds: [] },
    onboardingRoster: roster,
  };
  adapter.load.mockReset().mockResolvedValue(workspace);
  adapter.listHandoffs.mockReset().mockResolvedValue(workspace.handoffs);
  if (live) {
    const oversight: NativeOversight = {
      state: 'ready', stalledAfterDays: 14, stalledBelowPercent: 50, staffOverridesEnabled: false,
      totalSteps: 2, steps: workspace.onboardingProgram, memberCount: 2,
      members: roster.map((entry) => ({
        ...entry, planId: entry.id, completedSteps: entry.completedStepIds.length,
        percentComplete: entry.completedStepIds.length * 50, autoEnrolled: false, stalled: false,
      })),
    };
    adapter.loadOnboardingOversight.mockResolvedValue(oversight);
  }
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  await press(getExposed(container, /^(?:Onboarding|Incorporación)$/u));
  const text = container.textContent ?? '';
  expect(text).toContain(inProgress);
  expect(text.split(unavailable)).toHaveLength(3);
  expect(text).not.toMatch(/review[_ ]waiting[_ ]v2/i);
});

// BUG-UNIONGROUND-NATIVE-BE-HEARD-DISCLOSURES-AND-MEMBER-SUPPORT-STATES-SPANISH-20261126
it.each<{
  language: 'en' | 'es';
  loading: string;
  detail: string;
  unavailable: string;
  stillPossible: string;
  retry: string;
}>([
  {
    language: 'en', loading: 'Loading worker support', detail: 'Getting your latest information.',
    unavailable: 'Worker support is not available', stillPossible: 'You can still alert a committee member below. Press Try again to read this page again.', retry: 'Try again',
  },
  {
    language: 'es', loading: 'Cargando Apoyo para trabajadores', detail: 'Obteniendo tu información más reciente.',
    unavailable: 'Apoyo para trabajadores no está disponible', stillPossible: 'Todavía puedes alertar al comité más abajo. Toca Reintentar para volver a leer esta página.', retry: 'Reintentar',
  },
])('shows the Worker support load and retry states in $language', async ({ language, loading, detail, unavailable, stillPossible, retry }) => {
  app.language = language;
  let resolveLoad!: (workspace: { state: 'unavailable' }) => void;
  const pending = new Promise<{ state: 'unavailable' }>((resolve) => { resolveLoad = resolve; });
  adapter.load.mockReset().mockReturnValueOnce(pending).mockResolvedValue(model);
  adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  const headings = () => [...container.querySelectorAll('[role="heading"]')].map((element) => element.textContent);
  // #12797: the loading form shows its words beside a spinner, not as a heading.
  expect.soft(container.textContent).toContain(loading);
  expect.soft(headings()).not.toContain(loading);
  expect.soft(container.querySelector('[role="progressbar"]')).not.toBeNull();
  expect.soft(container.textContent).toContain(detail);

  await act(async () => { resolveLoad({ state: 'unavailable' }); });
  expect.soft(headings()).toContain(unavailable);
  expect.soft(container.textContent).toContain(stillPossible);
  await press(getExposed(container, retry));
  expect(adapter.load).toHaveBeenCalledTimes(2);
  expect(headings()).not.toContain(unavailable);
});

it.each<{
  language: 'en' | 'es'; platform: 'ios' | 'android'; tab: string; label: string; hint: string; near: string; full: string;
}>([
  {
    language: 'en', platform: 'ios', tab: 'Accommodations', label: 'Requested accommodation',
    hint: 'Up to 4000 characters. Pasted text beyond the limit is cut.',
    near: '3200 of 4000 characters', full: 'Limit reached: 4000 characters.',
  },
  {
    language: 'es', platform: 'android', tab: 'Adaptaciones', label: 'Adaptación solicitada',
    hint: 'Hasta 4000 caracteres. Si pegas más, se recorta lo que sobra.',
    near: '3200 de 4000 caracteres', full: 'Llegó al límite de 4000 caracteres.',
  },
])('states the accommodation request limit before typing in $language', async ({ language, platform, tab, label, hint, near, full }) => {
  app.language = language;
  setPlatform(platform);
  adapter.load.mockReset().mockResolvedValue({ ...memberModel });
  adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  await press(getExposed(container, tab));
  const description = getExposed(container, label);
  expect(description.getAttribute('aria-description')).toBe(hint);
  expect(container.textContent).toContain(hint);
  expect(description.getAttribute('maxlength')).toBe('4000');
  await type(description, 'a'.repeat(3200));
  expect(container.textContent).toContain(near);
  await type(description, 'a'.repeat(4000));
  expect(getExposed(container, full).getAttribute('role')).toBe('alert');
});

describe('Worker support save refusals', () => {
  const refusals = [
    {
      error: { code: 'PGRST301', message: 'JWT expired', details: null, hint: null },
      en: 'We couldn’t verify your sign-in. Sign in again to save this change.',
      es: 'No pudimos verificar tu sesión. Inicia sesión de nuevo para guardar este cambio.',
    },
    {
      error: { code: '42501', message: 'active organization membership required' },
      en: 'You don’t have access to save this change.',
      es: 'No tienes acceso para guardar este cambio.',
    },
    {
      error: { code: '22023', message: 'invalid emergency checklist' },
      en: 'Check the details you entered before saving again.',
      es: 'Revisa los datos que ingresaste antes de volver a guardar.',
    },
    {
      error: { code: '', message: 'TypeError: Network request failed' },
      en: 'Check your connection. We couldn’t confirm this change.',
      es: 'Revisa tu conexión. No pudimos confirmar este cambio.',
    },
  ];

  describe.each<'en' | 'es'>(['en', 'es'])('in %s', (language) => {
    it.each(refusals)('keeps the checklist draft and explains $error.message beside Save', async (refusal) => {
      app.language = language;
      app.role = 'member';
      app.organizationRoles = [];
      adapter.load.mockReset().mockResolvedValue({ ...memberModel });
      adapter.saveEmergencyChecklist.mockReset().mockRejectedValue(refusal.error);
      view = await render(h(MemberSupportScreen, {}));
      const { container } = view;
      const t = nativeUiText(language);
      const notes = getExposed(container, t('Private incident notes'));
      const save = getExposed(container, t('Save progress'));
      await type(notes, 'Notes still being edited');
      await press(save);

      expect(container.textContent).toContain(refusal[language]);
      expect(save.parentElement?.nextElementSibling?.textContent).toBe(refusal[language]);
      expect((notes as HTMLTextAreaElement).value).toBe('Notes still being edited');
      expect(adapter.saveEmergencyChecklist).toHaveBeenCalledOnce();
      expect(adapter.load).toHaveBeenCalledOnce();
    });

    it('keeps contact fields and puts date input feedback beside Save contact', async () => {
      app.language = language;
      app.role = 'member';
      app.organizationRoles = [];
      adapter.load.mockReset().mockResolvedValue({ ...memberModel });
      adapter.recordHrContact.mockReset().mockRejectedValue({ code: '22007', message: 'invalid input syntax for type date' });
      view = await render(h(MemberSupportScreen, {}));
      const { container } = view;
      const t = nativeUiText(language);
      await press(getExposed(container, t('HR contact')));
      const followUp = [...container.querySelectorAll('[role="radio"]')].find((option) => option.textContent === t('Follow-up due'));
      expect(followUp).toBeDefined();
      await press(followUp!);
      const date = getExposed(container, t('Follow-up date'));
      await type(date, 'bad-date');
      const purpose = getExposed(container, t('Contact purpose'));
      const note = getExposed(container, t('Contact note'));
      await type(purpose, 'Confirm the January schedule');
      await type(note, 'Ask about Friday');
      const save = getExposed(container, t('Save contact'));
      await press(save);

      expect(save.nextElementSibling?.textContent).toBe(refusals[2]![language]);
      expect((purpose as HTMLInputElement).value).toBe('Confirm the January schedule');
      expect((note as HTMLTextAreaElement).value).toBe('Ask about Friday');
      expect((date as HTMLInputElement).value).toBe('bad-date');
      expect(adapter.recordHrContact.mock.lastCall?.[1]).toMatchObject({ followUpOn: 'bad-date' });
      expect(adapter.recordHrContact).toHaveBeenCalledOnce();
    });
  });
});

// BUG-UNIONGROUND-NATIVE-MEMBER-SUPPORT-SUCCESS-NOTICES-SPANISH-20261125
// BUG-UNIONGROUND-NATIVE-MEMBER-SUPPORT-PANEL-CONTROLS-SPANISH-20261125
it.each<{
  tab: RegExp;
  action: string;
  heading: string;
  operation: 'saveEmergencyChecklist' | 'createAccommodation' | 'recordHrContact'
    | 'saveOnboardingStep' | 'saveMentorshipGoal' | 'updateMemberOnboarding';
  receipt: string;
  field?: string;
  choice?: string;
}>([
  {
    tab: /^(?:Emergency rights|Derechos de emergencia)$/u, action: 'Guardar progreso', heading: 'Lista de derechos de emergencia', operation: 'saveEmergencyChecklist',
    receipt: 'Se guardó el avance de la lista de verificación.',
  },
  {
    tab: /^(?:Accommodations|Adaptaciones)$/u, action: 'Enviar solicitud', heading: 'Solicitud de adaptación', operation: 'createAccommodation',
    field: 'Adaptación solicitada', receipt: 'Se envió la solicitud de adaptación.',
  },
  {
    tab: /^(?:HR contact|Contacto con RR\. HH\.)$/u, action: 'Guardar contacto', heading: 'Registrar contacto con RR. HH.', operation: 'recordHrContact',
    field: 'Propósito del contacto', choice: 'Avery Lake', receipt: 'Se registró el contacto con RR. HH.',
  },
  {
    tab: /^(?:Onboarding|Incorporación)$/u, action: 'Añadir paso de incorporación', heading: 'Programa y supervisión', operation: 'saveOnboardingStep',
    field: 'Título del paso de incorporación', receipt: 'Se guardó el paso de incorporación.',
  },
  {
    tab: /^(?:Mentorship|Mentoría)$/u, action: 'Añadir meta', heading: 'Metas', operation: 'saveMentorshipGoal',
    field: 'Nueva meta para Avery Lake', receipt: 'Se guardó la meta de mentoría.',
  },
  {
    tab: /^(?:Onboarding|Incorporación)$/u, action: 'Marcar “Welcome” como completado para Avery Lake', heading: 'Progreso de los trabajadores', operation: 'updateMemberOnboarding',
    receipt: 'Se marcó el paso como completado.',
  },
])('shows the Spanish control and receipt for $action', async ({ tab, heading, action, operation, field, choice, receipt }) => {
  app.language = 'es';
  app.organizationRoles = ['steward'];
  const workspace: typeof model = {
    ...model,
    mentorshipPairs: [{
      id: 'pair-1', mentorLabel: 'Morgan Lane', menteeLabel: 'Avery Lake', status: 'active',
      startedOn: null, outcome: '', goals: [], notes: [],
    }],
  };
  const oversight: NativeOversight = {
    state: 'ready', stalledAfterDays: 14, stalledBelowPercent: 50, staffOverridesEnabled: true,
    totalSteps: 1, steps: [{ id: 'step-1', title: 'Welcome', position: 10 }], memberCount: 1,
    members: [{
      planId: 'plan-1', memberUserId: 'member-7', memberLabel: 'Avery Lake',
      status: 'not_started', completedStepIds: [], completedSteps: 0, percentComplete: 0,
      autoEnrolled: false, stalled: false,
    }],
  };
  adapter.load.mockReset().mockResolvedValue(workspace);
  adapter.listHandoffs.mockReset().mockResolvedValue(workspace.handoffs);
  adapter.loadOnboardingOversight.mockReset().mockResolvedValue(oversight);
  adapter[operation].mockReset().mockResolvedValue(undefined);
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  await press(getExposed(container, tab));
  expect.soft([...container.querySelectorAll('[role="heading"]')].map((item) => item.textContent)).toContain(heading);
  if (choice) {
    const radio = [...container.querySelectorAll('[role="radio"]')].find((item) => item.textContent === choice);
    expect(radio).toBeDefined();
    await press(radio!);
  }
  if (operation === 'saveEmergencyChecklist') {
    expect(getExposed(container, 'Notas privadas del incidente').getAttribute('placeholder')).toBe('Notas privadas del incidente');
    const alert = vi.spyOn(Alert, 'alert');
    await press(getExposed(container, 'Avisar ahora al comité'));
    const [title, message, buttons] = alert.mock.calls[0] ?? [];
    expect(title).toBe('¿Avisar ahora al comité?');
    expect(message).toContain('Si alguien está en peligro, llama primero al 911.');
    expect(buttons?.map(({ text }) => text)).toEqual(['Todavía no', 'Enviar alerta']);
  }
  if (operation === 'updateMemberOnboarding') {
    await press(getExposed(container, 'Omitir “Welcome” para Avery Lake'));
    const reason = getExposed(container, '¿Por qué omitir “Welcome” para Avery Lake?');
    expect(reason.getAttribute('placeholder')).toBe('Motivo para omitir (el personal lo ve en el progreso de trabajadores)');
    expect(getExposed(container, 'Omitir con este motivo').getAttribute('aria-disabled')).toBe('true');
    await press(getExposed(container, 'Cancelar'));
  }
  if (field) await type(getExposed(container, field), 'Review the schedule');
  await press(getExposed(container, action));
  expect(adapter[operation]).toHaveBeenCalledOnce();
  expect(container.textContent).toContain(receipt);
});

it.each<{
  language: 'en' | 'es';
  proof: 'current' | 'unavailable';
  receipt: string;
  expectedLoads: number;
}>([
  { language: 'en', proof: 'current', receipt: 'Checklist progress saved.', expectedLoads: 2 },
  {
    language: 'es', proof: 'unavailable', expectedLoads: 1,
    receipt: 'El cambio se guardó. Se verá al volver a abrir esta pantalla.',
  },
])('shows the $language checklist receipt when confirmation is $proof', async ({ language, proof, receipt, expectedLoads }) => {
  app.language = language;
  adapter.load.mockReset().mockResolvedValue(model);
  adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
  adapter.saveEmergencyChecklist.mockReset().mockResolvedValue(undefined);
  view = await render(h(MemberSupportScreen, {}));
  writeProof.mockResolvedValue(proof);
  await press(getExposed(view.container, nativeUiText(language)('Save progress')));
  expect(adapter.saveEmergencyChecklist).toHaveBeenCalledOnce();
  expect(adapter.load).toHaveBeenCalledTimes(expectedLoads);
  expect(view.container.textContent).toContain(receipt);
});

it.each<{
  language: 'en' | 'es';
  accommodations: string[];
  channels: string[];
  dispositions: string[];
  spoken: string[];
}>([
  {
    language: 'en',
    accommodations: ['Schedule', 'Equipment', 'Workspace', 'Leave', 'Communication', 'Remote work', 'Other'],
    channels: ['Email', 'Phone', 'Meeting', 'Letter', 'Portal', 'Other'],
    dispositions: ['Planned', 'Attempted', 'Reached', 'Follow-up due', 'Resolved'],
    spoken: ['Accommodation type, Remote work, 6 of 7', 'HR contact channel, Phone, 2 of 6', 'HR contact disposition, Follow-up due, 4 of 5'],
  },
  {
    language: 'es',
    accommodations: ['Horario', 'Equipo', 'Espacio de trabajo', 'Licencia', 'Comunicación', 'Trabajo remoto', 'Otro'],
    channels: ['Correo electrónico', 'Teléfono', 'Reunión', 'Carta', 'Portal web', 'Otro'],
    dispositions: ['Planificado', 'Intentado', 'Contacto realizado', 'Seguimiento pendiente', 'Resuelto'],
    spoken: ['Tipo de adaptación, Trabajo remoto, 6 de 7', 'Medio de contacto con RR. HH., Teléfono, 2 de 6', 'Resultado del contacto con RR. HH., Seguimiento pendiente, 4 de 5'],
  },
])('names Worker support choices and history for a worker in $language', async ({ language, accommodations, channels, dispositions, spoken }) => {
  app.language = language;
  app.person = 'member-7';
  app.role = 'member';
  app.organizationRoles = ['member'];
  setPlatform('android');
  adapter.load.mockReset().mockResolvedValue({
    ...memberModel, viewerUserId: 'member-7',
    accommodations: [{ id: 'accommodation-1', memberUserId: 'member-7', memberLabel: 'Avery Lake', requestType: 'remote_work',
      description: 'Work from home on Tuesday', status: 'submitted', staffNote: '', submittedAt: null }],
    hrContacts: [{ id: 'contact-1', memberLabel: 'Avery Lake', channel: 'phone', purpose: 'Work schedule',
      disposition: 'follow_up_due', note: '', occurredAt: null, followUpOn: '2026-12-01' }],
  });
  adapter.recordHrContact.mockReset().mockResolvedValue(undefined);
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  const radios = () => [...container.querySelectorAll('[role="radio"]')];
  const radioTexts = () => radios().map((item) => item.textContent);
  await press(getExposed(container, nativeUiText(app.language)('Accommodations')));
  expect(radioTexts()).toEqual(accommodations);
  expect(radios()[5]?.getAttribute('aria-label')).toBe(spoken[0]);
  expect(container.querySelector('[data-testid="accommodation-request"]')?.textContent).toContain(accommodations[5]);

  await press(getExposed(container, nativeUiText(app.language)('HR contact')));
  expect(radioTexts()).toEqual([...channels, ...dispositions]);
  expect(radios()[1]?.getAttribute('aria-label')).toBe(spoken[1]);
  expect(radios()[9]?.getAttribute('aria-label')).toBe(spoken[2]);
  const savedContact = getExposed(container, 'Work schedule').parentElement;
  expect(savedContact?.textContent).toContain(channels[1]);
  expect(savedContact?.textContent).toContain(dispositions[3]);

  await press(radios()[1]!);
  await press(radios()[9]!);
  expect(radios()[9]?.getAttribute('aria-selected')).toBe('true');
  await type(getExposed(container, nativeUiText(language)('Contact purpose')), 'Shift schedule');
  await type(getExposed(container, nativeUiText(language)('Follow-up date')), '2026-12-01');
  await press(getExposed(container, nativeUiText(language)('Save contact')));
  expect(adapter.recordHrContact).toHaveBeenCalledOnce();
  expect(adapter.recordHrContact.mock.calls[0]?.[1]).toMatchObject({
    channel: 'phone', disposition: 'follow_up_due', purpose: 'Shift schedule', followUpOn: '2026-12-01',
  });
});

it.each<{
  language: 'en' | 'es';
  platform: 'ios' | 'android';
  submittedDay: string;
  fallback: string;
  active: string;
  completed: string;
  cancelled: string;
}>([
  { language: 'en', platform: 'ios', submittedDay: 'Aug 1, 2026', fallback: 'Date unavailable',
    active: 'Active · Started Jan 1, 2026', completed: 'Pairing completed · Date unavailable',
    cancelled: 'Pairing cancelled · Started Jan 1, 2026' },
  { language: 'es', platform: 'android', submittedDay: '1 ago 2026', fallback: 'Fecha no disponible',
    active: 'Activo · Inició el 1 ene 2026', completed: 'Emparejamiento completado · Fecha no disponible',
    cancelled: 'Emparejamiento cancelado · Inició el 1 ene 2026' },
])('formats Worker support dates and mentorship status in $language on $platform',
  async ({ language, platform, submittedDay, fallback, active, completed, cancelled }) => {
    Object.assign(app, { language, person: 'member-7', role: 'member', organizationRoles: ['member'] });
    setPlatform(platform);
    const submission = {
      memberUserId: 'member-7', memberLabel: 'Avery Lake', requestType: 'schedule',
      description: 'Shift schedule', status: 'submitted', staffNote: '',
    };
    const pair = { mentorLabel: 'Morgan Lake', menteeLabel: 'Avery Lake', outcome: '', goals: [], notes: [] };
    adapter.load.mockReset().mockResolvedValue({
      ...memberModel, viewerUserId: 'member-7',
      accommodations: [
        { ...submission, id: 'one', submittedAt: '2026-08-02T06:30:00+00:00' },
        { ...submission, id: 'two', submittedAt: null },
      ],
      mentorshipPairs: [
        { ...pair, id: 'active', status: 'active', startedOn: '2026-01-01' },
        { ...pair, id: 'completed', status: 'completed', startedOn: null },
        { ...pair, id: 'cancelled', status: 'cancelled', startedOn: '2026-01-01' },
      ],
    });
    view = await render(h(MemberSupportScreen, {}));
    const { container } = view;
    await press(getExposed(container, nativeUiText(app.language)('Accommodations')));
    const requests = container.querySelectorAll('[data-testid="accommodation-request"]');
    expect.soft(requests[0]?.textContent).toContain(submittedDay);
    expect.soft(requests[1]?.textContent).toContain(fallback);
    await press(getExposed(container, nativeUiText(app.language)('Mentorship')));
    expect.soft(container.textContent).toContain(active);
    expect.soft(container.textContent).toContain(completed);
    expect.soft(container.textContent).toContain(cancelled);
  });

const REASON_LANGUAGES: Array<'en' | 'es'> = ['en', 'es'];

it.each<['ios' | 'android', 'en' | 'es', string, boolean, RegExp]>([
  ['ios', 'en', '2026-11-20T20:05:00Z', true, /five an hour.*again by Nov 20, 2026.*1:05 PM PST/],
  ['android', 'es', '2026-11-20T20:05:00.001Z', true, /cinco por hora.*a más tardar el 20 nov 2026.*1:06.*PST/],
  ['android', 'en', '2026-03-08T09:59:50Z', true, /five an hour.*again by Mar 8, 2026.*4:00 AM PDT/],
  ['ios', 'es', '2026-11-20T20:05:50Z', false, /cinco por hora.*a más tardar el 20 nov 2026.*4:06.*EST/],
  ['android', 'es', '2026-11-20T20:05:00Z', false, /cinco por hora.*a más tardar el 20 nov 2026.*4:05.*EST/],
  ['ios', 'en', '2026-11-20T20:05:00Z', false, /five an hour.*again by Nov 20, 2026.*4:05 PM EST/],
  ['android', 'en', '2026-11-20T20:05:00.001Z', false, /five an hour.*again by Nov 20, 2026.*4:06 PM EST/],
])('explains a sixth alert on %s in %s at %s', async (platform, language, at, released, expected) => {
  setPlatform(platform);
  Object.assign(app, { language, released, organizationRoles: [] });
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(at));
  adapter.load.mockReset().mockResolvedValue(memberModel);
  adapter.alertEmergencySteward.mockReset().mockRejectedValue({ code: '22023', message: 'emergency steward alert rate limited' });
  const alert = vi.spyOn(Alert, 'alert');
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  await press(getExposed(container, nativeUiText(language)('Alert a committee member now')));
  await act(async () => { alert.mock.lastCall?.[2]?.[1]?.onPress?.(); });
  expect(adapter.alertEmergencySteward).toHaveBeenCalledOnce();
  expect(adapter.load).toHaveBeenCalledOnce();
  expect(container.textContent).toMatch(expected);
});

// #13791: while held, the group clock is Eastern. The released unit is in
// Los Angeles. The same instant falls on different days on those two clocks.
describe.each<'ios' | 'android'>(['ios', 'android'])('support clock on %s', platform => {
  it.each<['en' | 'es', boolean, string, RegExp]>([
    ['en', false, 'Nov 20, 2026', /Nov 20, 2026.*1:30 AM EST/],
    ['es', false, '20 nov 2026', /20 nov 2026.*1:30.*EST/],
    ['en', true, 'Nov 19, 2026', /Nov 19, 2026.*10:30 PM PST/],
    ['es', true, '19 nov 2026', /19 nov 2026.*10:30.*PST/],
  ])('uses one reader clock for requests, history, HR and handoffs in %s (released: %s)', async (language, released, day, stamp) => {
    setPlatform(platform);
    Object.assign(app, { language, released, organizationRoles: ['steward'] });
    const t = nativeUiText(language);
    const at = '2026-11-20T06:30:00Z';
    adapter.load.mockReset().mockResolvedValue({
      ...model,
      accommodations: [{ id: 'chair', memberLabel: 'Avery Lake', requestType: 'equipment', status: 'approved', submittedAt: at }],
      hrContacts: [{ id: 'hr', channel: 'phone', purpose: 'Shift schedule', occurredAt: at }],
    });
    adapter.listAccommodationHistory.mockResolvedValueOnce([
      { fromStatus: 'submitted', toStatus: 'approved', role: 'steward', changedAt: at, hasReason: false },
    ]);
    adapter.listHandoffs.mockReset().mockResolvedValue({ nextCursor: null, items: [
      { id: 'transfer', memberName: 'Taylor Hill', direction: 'outgoing', status: 'acknowledged', createdAt: at },
    ] });
    view = await render(h(MemberSupportScreen, {}));
    const { container } = view;
    await press(getExposed(container, t('Accommodations')));
    expect.soft(container.querySelector('[data-testid="accommodation-request"]')?.textContent).toContain(day);
    await press(getExposed(container, language === 'en' ? 'History (1), Avery Lake’s request' : 'Historial (1), solicitud de Avery Lake'));
    expect.soft(container.querySelector('[data-testid="accommodation-history"]')?.textContent).toMatch(stamp);
    await press(getExposed(container, t('HR contact')));
    expect.soft(getExposed(container, 'Shift schedule').parentElement?.textContent).toContain(day);
    await press(getExposed(container, t('Handoffs')));
    expect.soft(getExposed(container, 'Taylor Hill').parentElement?.textContent).toContain(day);
  });
});

it.each<['en' | 'es', string, string, string]>([
  ['en', 'Enter at least 2 characters to search.', 'No workers match “Zed”.', 'No receiving committee members match “Zed”.'],
  ['es', 'Escribe al menos 2 caracteres para buscar.', 'Ningún trabajador coincide con “Zed”.', 'Ningún miembro del comité receptor coincide con “Zed”.'],
])('explains too-short and empty handoff searches in %s', async (language, hint, memberEmpty, stewardEmpty) => {
  app.language = language;
  const t = nativeUiText(language);
  app.organizationRoles = ['steward'];
  adapter.load.mockReset().mockResolvedValue(model);
  adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
  adapter.searchHandoffMembers.mockReset().mockResolvedValue([]);
  adapter.searchHandoffStewards.mockReset().mockResolvedValue([]);
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  await press(getExposed(container, t('Handoffs')));
  const memberInput = getExposed(container, t('Search workers for handoff'));
  const stewardInput = getExposed(container, t('Search receiving committee members'));
  expect(memberInput.getAttribute('aria-description')).toBe(hint);
  expect(stewardInput.getAttribute('aria-description')).toBe(hint);
  expect(container.textContent).toContain(hint);
  // #10918: each dimmed search action says why, too.
  for (const label of [t('Search workers'), t('Search receiving committee members')]) {
    const search = [...container.querySelectorAll('[role="button"]')].find((control) => control.getAttribute('aria-label') === label)!;
    expect(search.getAttribute('aria-disabled')).toBe('true');
    expect(search.getAttribute('aria-description')).toBe(hint);
  }
  await type(memberInput, 'Zed');
  searchSpoken.mockClear();
  await press(getExposed(container, t('Search workers')));
  expect(container.textContent).toContain(memberEmpty);
  await type(stewardInput, 'Zed');
  const stewardSearch = [...container.querySelectorAll('[role="button"]')].find((control) => control.getAttribute('aria-label') === t('Search receiving committee members'))!;
  await press(stewardSearch);
  expect(container.textContent).toContain(stewardEmpty);
  // What was typed is drawn, never said by itself.
  expect(searchSpoken.mock.calls.map(([words]) => words)).toEqual([t('No workers match this search.'), t('No receiving committee members match this search.')]);
  await type(memberInput, 'Avery');
  expect(container.textContent).not.toContain(memberEmpty);
  expect(container.textContent).toContain(stewardEmpty);
  adapter.searchHandoffMembers.mockRejectedValueOnce(new Error('network'));
  await press(getExposed(container, t('Search workers')));
  expect(container.textContent).toContain(language === 'es'
    ? 'No se pudo completar la búsqueda de trabajadores.'
    : 'Worker search could not be completed.');
  expect(container.textContent).not.toMatch(/match “Avery”|coincide con “Avery”/);
});

describe.each(REASON_LANGUAGES)('staff Save contact, in %s', (language) => {
  const t = nativeUiText(language);
  const shown = () => view?.container.textContent ?? '';
  const radio = (name: string) => [...view!.container.querySelectorAll('[role="radio"]')].find((item) => item.textContent === name)!;

  it('names the missing worker, purpose and follow-up date in turn, and saves only when all are given', async () => {
    app.language = language;
    const commit = vi.fn(async () => true);
    view = await render(h(HrPanel, { model, actor: {}, adapter: {} as never, busy: false, disabled: false, commit }));
    const save = () => getExposed(view!.container, t('Save contact'));
    await press(save());
    expect(shown()).toContain(t('Choose the worker this contact was with.'));
    await press(radio('Avery Lake'));
    expect(save().getAttribute('aria-description')).toBe(t('Enter the purpose of this contact.'));
    await type(getExposed(view.container, t('Contact purpose')), 'Schedule question');
    await press(radio(t('Follow-up due')));
    expect(shown()).toContain(t('Follow-up date (YYYY-MM-DD)'));
    await press(save());
    expect(shown()).toContain(t('Enter the follow-up date as YYYY-MM-DD.'));
    expect(commit).not.toHaveBeenCalled();
    await type(getExposed(view.container, t('Follow-up date')), '2026-12-01');
    await press(save());
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('explains that a refresh comes before correcting missing staff contact fields', async () => {
    app.language = language;
    const commit = vi.fn();
    view = await render(h(HrPanel, { model, actor: {}, adapter: {} as never, busy: false, disabled: true, commit }));
    await press(getExposed(view.container, t('Save contact')));
    expect(shown()).toContain(t('The change was saved. Reopen this screen to see it.'));
    expect(shown()).not.toContain(t('Choose the worker this contact was with.'));
    expect(commit).not.toHaveBeenCalled();
  });
});

const draftCases: {
  tab: string;
  save: string;
  operation: 'recordHrContact' | 'saveOnboardingStep';
  fields: string[];
  draft: string[];
  newer: string[];
  cleared: string[];
}[] = [
  {
    tab: 'HR contact', save: 'Save contact', operation: 'recordHrContact',
    fields: ['Contact purpose', 'Contact note', 'Follow-up date'],
    draft: ['Confirm schedule', 'Spoke after lunch', '2026-11-25'],
    newer: ['Ask about overtime', 'Call on Thursday', '2026-11-26'],
    cleared: ['', '', ''],
  },
  {
    tab: 'Onboarding', save: 'Add onboarding step', operation: 'saveOnboardingStep',
    fields: ['Onboarding step title', 'Onboarding step description', 'Onboarding step position'],
    draft: ['Meet the safety rep', 'Arrange an introduction', '30'],
    newer: ['Review the checklist', 'Bring a question', '50'],
    cleared: ['', '', '40'],
  },
];

describe.each(draftCases)('$tab draft settlement (record #9469)', ({ tab, save, operation, fields, draft, newer, cleared }) => {
  const control = (name: string) => getExposed(view!.container, name);
  const values = () => fields.map((field) => (control(field) as HTMLInputElement).value);
  const fill = async (next: string[]) => {
    for (const [index, field] of fields.entries()) await type(control(field), next[index]!);
  };

  async function openEditor() {
    await press(control(tab));
    if (operation === 'recordHrContact') {
      for (const name of ['Avery Lake', 'Follow-up due']) {
        const radio = [...view!.container.querySelectorAll('[role="radio"]')].find((item) => item.textContent === name);
        expect(radio).toBeDefined();
        await press(radio!);
      }
    }
  }

  async function mountEditor() {
    adapter.load.mockReset().mockResolvedValue(model);
    adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
    view = await render(h(MemberSupportScreen, {}));
    await openEditor();
    return adapter[operation].mockReset();
  }

  async function submitPending() {
    const write = await mountEditor();
    let finish!: () => void;
    write.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    await fill(draft);
    const button = control(save);
    const pressReached = vi.fn<() => void>();
    button.addEventListener('click', pressReached);
    await act(async () => {
      button.click();
      button.click();
    });
    button.removeEventListener('click', pressReached);
    expect(pressReached).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenCalledOnce();
    expect(values()).toEqual(draft);
    return async () => { await act(async () => { finish(); }); };
  }

  it.each<'ios' | 'android'>(['ios', 'android'])('keeps the draft and retry payload after network and timeout errors on %s', async (platform) => {
    setPlatform(platform);
    const write = (await mountEditor())
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockRejectedValueOnce(new DOMException('Request timed out', 'TimeoutError'))
      .mockResolvedValueOnce(undefined);
    await fill(draft);
    for (const attempt of [1, 2]) {
      await press(control(save));
      expect(write).toHaveBeenCalledTimes(attempt);
      expect(view!.container.textContent).toContain(attempt === 1
        ? 'Check your connection. We couldn’t confirm this change.'
        : 'That change was not confirmed. Try again.');
      expect(values()).toEqual(draft);
    }
    await press(control(save));
    expect(write).toHaveBeenCalledTimes(3);
    expect(write.mock.calls[1]).toEqual(write.mock.calls[0]);
    expect(write.mock.calls[2]).toEqual(write.mock.calls[0]);
    expect(values()).toEqual(cleared);
  });

  it('ignores a second press and resets only fields untouched while pending', async () => {
    const finish = await submitPending();
    await type(control(fields[1]!), newer[1]!);
    await type(control(fields[2]!), newer[2]!);
    await type(control(fields[2]!), draft[2]!);
    await finish();
    expect(values()).toEqual([cleared[0], newer[1], draft[2]]);
  });

  it.each<'role' | 'organization' | 'person'>(['role', 'organization', 'person'])(
    'retires the pending reply after a %s switch', async (key) => {
      const finish = await submitPending();
      app[key] = { role: 'coordinator', organization: 'org-2', person: 'steward-2' }[key];
      await view!.rerender(h(MemberSupportScreen, {}));
      await openEditor();
      await fill(draft);
      const reads = adapter.load.mock.calls.length;

      await finish();
      expect(values()).toEqual(draft);
      expect(adapter.load).toHaveBeenCalledTimes(reads);
      expect(view!.container.textContent).not.toMatch(/recorded\.|step saved\.|not confirmed|Refresh/u);
    },
  );

  it('retires the confirmation read and its refresh receipt on a role switch', async () => {
    const finish = await submitPending();
    let finishRead!: (workspace: typeof model) => void;
    adapter.load.mockImplementationOnce(() => new Promise<typeof model>((resolve) => { finishRead = resolve; }));
    await finish();
    expect(adapter.load).toHaveBeenCalledTimes(2);

    app.role = 'coordinator';
    await view!.rerender(h(MemberSupportScreen, {}));
    await openEditor();
    await fill(draft);
    await act(async () => { finishRead({ ...model, state: 'retired' }); });

    expect(values()).toEqual(draft);
    expect(view!.container.textContent).not.toMatch(/recorded\.|step saved\.|not confirmed|Refresh/u);
  });

  it('shows the saved record in the reopened editor and keeps its new draft', async () => {
    const finish = await submitPending();
    await press(control('Accommodations'));
    await openEditor();
    await fill(newer);

    const savedLabel = draft[0]!;
    const refreshed: typeof model = operation === 'recordHrContact'
      ? { ...model, hrContacts: [{
          id: 'saved-contact', memberLabel: 'Avery Lake', channel: 'email',
          purpose: savedLabel, disposition: 'follow_up_due', note: draft[1]!,
          occurredAt: '2026-11-24T13:00:00Z', followUpOn: draft[2]!,
        }] }
      : { ...model, onboardingProgram: [{
          id: 'saved-step', title: savedLabel, description: draft[1]!, position: Number(draft[2]), active: true,
        }] };
    const reads = adapter.load.mock.calls.length;
    adapter.load.mockResolvedValueOnce(refreshed);

    await finish();

    expect(control(savedLabel)).toBeTruthy();
    expect(values()).toEqual(newer);
    expect(adapter.load).toHaveBeenCalledTimes(reads + 1);
    expect(view!.container.textContent).not.toMatch(/recorded\.|step saved\.|not confirmed|Refresh/u);
  });

  it('keeps the reopened draft available to edit if the confirmation read fails', async () => {
    const finish = await submitPending();
    await press(control('Accommodations'));
    await openEditor();
    await fill(newer);
    adapter.load.mockResolvedValueOnce({ ...model, state: 'error' });

    await finish();

    expect(values()).toEqual(newer);
    expect(control('Refresh')).toBeTruthy();
    await press(control(save));
    expect(adapter[operation]).toHaveBeenCalledOnce();
    expect(view!.container.textContent).not.toMatch(/recorded\.|step saved\./u);
    // #13874 area 12: the blocked Add onboarding step now says why on a press;
    // nothing else claims the write was unconfirmed.
    if (operation === 'saveOnboardingStep') expect(view!.container.textContent).toContain('An earlier change is not confirmed yet. Press Refresh first.');
    else expect(view!.container.textContent).not.toMatch(/not confirmed/u);
  });

  // #16739: a stored save is no unsaved draft, also when the page cannot be read after it.
  it.each(['breaks off', 'has no page'])('empties the form after a stored save when the reading after it %s', async (how) => {
    const finish = await submitPending();
    if (how === 'breaks off') adapter.load.mockRejectedValueOnce(new Error('fetch failed: The request timed out.'));
    else adapter.load.mockResolvedValueOnce({ ...model, state: 'error' });

    await finish();

    expect(values()).toEqual(cleared);
    expect(view!.container.textContent).toMatch(/(?:recorded|step saved)\. This page may be out of date\. Press Refresh\./u);
    expect(view!.container.textContent).not.toMatch(/That change was not confirmed/u);
    expect(control('Refresh')).toBeTruthy();
  });

  it('ignores a reply after screen unmount', async () => {
    const finish = await submitPending();
    await view!.unmount();
    view = await render(h(MemberSupportScreen, {}));
    await openEditor();
    await fill(draft);
    const reads = adapter.load.mock.calls.length;

    await finish();
    expect(values()).toEqual(draft);
    // The reply says nothing here, but what it changed is read, once and quietly.
    expect(adapter.load).toHaveBeenCalledTimes(reads + 1);
    expect(view!.container.textContent).not.toMatch(/recorded\.|step saved\.|not confirmed|Refresh/u);
  });
});

it.each<{
  language: 'en' | 'es';
  request: string;
  requestHistory: string;
  typeLabels: [string, string];
  contactHeadings: string[];
  statuses: string[];
}>([
  {
    language: 'en', request: 'Accommodation request', requestHistory: 'Request history · 6',
    typeLabels: ['Remote work', 'Request type unavailable'],
    contactHeadings: ['HR directory is not configured', 'Configure HR directory', 'Record HR contact', 'Contact history · 1'],
    statuses: ['Request submitted', 'Request under review', 'Request approved', 'Request denied', 'Request withdrawn', 'Request status unavailable'],
  },
  {
    language: 'es', request: 'Solicitud de adaptación', requestHistory: 'Historial de solicitudes · 6',
    typeLabels: ['Trabajo remoto', 'Tipo de solicitud no disponible'],
    contactHeadings: ['El directorio de RR. HH. aún no está configurado', 'Configurar el directorio de RR. HH.',
      'Registrar contacto con RR. HH.', 'Historial de contactos · 1'],
    statuses: ['Solicitud enviada', 'Solicitud en revisión', 'Solicitud aprobada', 'Solicitud denegada', 'Solicitud retirada', 'Estado de la solicitud no disponible'],
  },
])('names accommodation types, statuses and panel headings in $language', async ({ language, request, requestHistory, typeLabels, contactHeadings, statuses }) => {
  app.language = language;
  const savedStatuses = ['submitted', 'under_review', 'approved', 'denied', 'withdrawn', 'future_status'];
  const accommodations = savedStatuses.map((status, index) => ({
    id: `request-${index}`, memberUserId: 'member-7', memberLabel: 'Avery Lake',
    requestType: index === 0 ? 'remote_work' : index === savedStatuses.length - 1 ? 'future_request_type' : 'schedule',
    description: `Schedule adjustment ${index + 1}`, status, staffNote: '', submittedAt: null,
  }));
  adapter.load.mockReset().mockResolvedValue({ ...model, accommodations,
    hrContacts: [{ id: 'contact-1', memberLabel: 'Avery Lake', channel: 'phone', purpose: 'Shift schedule',
      disposition: 'reached', note: '', occurredAt: null, followUpOn: null }],
  });
  adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;

  await press(getExposed(container, nativeUiText(app.language)('Accommodations')));
  const statusHeadings = [...container.querySelectorAll('[role="heading"][data-testid="accommodation-request-status"]')];
  expect(statusHeadings.map((heading) => heading.textContent)).toEqual(statuses);
  const cards = container.querySelectorAll('[data-testid="accommodation-request"]');
  expect(cards[0]?.textContent).toContain(`Avery Lake · ${typeLabels[0]} ·`);
  expect(cards[cards.length - 1]?.textContent).toContain(`Avery Lake · ${typeLabels[1]} ·`);
  expect(cards[cards.length - 1]?.textContent).not.toMatch(/future[_ ]request[_ ]type/iu);
  expect(getExposed(container, request).getAttribute('role')).toBe('heading');
  expect(getExposed(container, requestHistory).getAttribute('role')).toBe('heading');

  await press(getExposed(container, nativeUiText(app.language)('HR contact')));
  for (const heading of [...contactHeadings, 'Shift schedule']) {
    expect(getExposed(container, heading).getAttribute('role')).toBe('heading');
  }
  if (language === 'es') {
    const directoryHeading = getExposed(container, 'El directorio de RR. HH. aún no está configurado');
    expect(directoryHeading.parentElement?.textContent).toContain('Aquí no se muestran datos de contacto de ejemplo.');
  }
});

it('uses the Spanish heading for an empty accommodation history', async () => {
  app.language = 'es';
  app.organizationRoles = ['member'];
  adapter.load.mockReset().mockResolvedValue({ ...memberModel });
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  await press(getExposed(container, nativeUiText(app.language)('Accommodations')));
  const emptyHeading = getExposed(container, 'No hay solicitudes de adaptación');
  expect(emptyHeading.getAttribute('role')).toBe('heading');
  expect(emptyHeading.parentElement?.textContent).toContain('Aquí verás la solicitud que envíes y cada cambio de estado.');
  expect(getExposed(container, 'Historial de solicitudes · 0').getAttribute('role')).toBe('heading');
});

it.each<{
  language: 'en' | 'es';
  contactDate: string;
  contactFallback: string;
  contactFollowUp: string;
  unknownContactMethod: string;
  unknownContactStatus: string;
  handoffDate: string;
  dateFallback: string;
  direction: string;
  status: string;
  missingDirection: string;
  missingStatus: string;
  unknownDirection: string;
  unknownStatus: string;
}>([
  {
    language: 'en', contactDate: 'Phone · Aug 1, 2026', contactFallback: 'Email · Date unavailable',
    contactFollowUp: 'Follow-up due', unknownContactMethod: 'Contact method unavailable', unknownContactStatus: 'Contact status unavailable',
    handoffDate: 'Dec 31, 2025', dateFallback: 'Date unavailable',
    direction: 'Outgoing', status: 'Handoff acknowledged', missingDirection: 'Overseen', missingStatus: 'Handoff cancelled',
    unknownDirection: 'Unknown direction', unknownStatus: 'Unknown status',
  },
  {
    language: 'es', contactDate: 'Teléfono · 1 ago 2026', contactFallback: 'Correo electrónico · Fecha no disponible',
    contactFollowUp: 'Seguimiento pendiente', unknownContactMethod: 'Método de contacto no disponible', unknownContactStatus: 'Estado del contacto no disponible',
    handoffDate: '31 dic 2025', dateFallback: 'Fecha no disponible',
    direction: 'Saliente', status: 'Traspaso confirmado', missingDirection: 'Supervisado', missingStatus: 'Traspaso cancelado',
    unknownDirection: 'Dirección desconocida', unknownStatus: 'Estado desconocido',
  },
])('formats saved HR contact and Handoff history in $language', async (expected) => {
  app.language = expected.language;
  const contact = { memberLabel: 'Avery Lake', disposition: 'reached', note: '', followUpOn: null };
  adapter.load.mockReset().mockResolvedValue({
    ...model,
    hrContacts: [
      { ...contact, id: 'contact-1', channel: 'phone', purpose: 'Shift schedule', occurredAt: '2026-08-02T06:30:00+00:00' },
      { ...contact, id: 'contact-2', channel: 'email', disposition: 'follow_up_due', purpose: 'Leave question', occurredAt: null },
      { ...contact, id: 'contact-3', channel: 'future_contact_method', disposition: 'future_contact_status',
        purpose: 'Equipment question', note: 'Worker asked for a call back.', occurredAt: null },
    ],
  });
  const handoff = {
    memberId: 'member-7', fromStewardName: 'Morgan Lane', toStewardName: 'Taylor Hill',
    note: '', canAcknowledge: false, canDecline: false, canCancel: false,
  };
  adapter.listHandoffs.mockReset().mockResolvedValue({
    nextCursor: null,
    items: [
      { ...handoff, id: 'handoff-1', memberName: 'Avery Lake', direction: 'outgoing',
        status: 'acknowledged', createdAt: '2026-01-01T07:30:00+00:00' },
      { ...handoff, id: 'handoff-2', memberName: 'Riley Park', direction: 'overseen',
        status: 'cancelled', createdAt: 'not-a-date' },
      { ...handoff, id: 'handoff-3', memberName: 'Jamie Reed', direction: 'future-direction',
        status: 'constructor', createdAt: null },
    ],
  });
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  await press(getExposed(container, nativeUiText(app.language)('HR contact')));
  expect.soft(getExposed(container, 'Shift schedule').parentElement?.textContent).toContain(expected.contactDate);
  const followUp = getExposed(container, 'Leave question').parentElement?.textContent;
  expect.soft(followUp).toContain(expected.contactFallback);
  expect.soft(followUp).toContain(expected.contactFollowUp);
  const unfamiliar = getExposed(container, 'Equipment question').parentElement?.textContent;
  expect.soft(unfamiliar).toContain(`${expected.unknownContactMethod} · ${expected.dateFallback}`);
  expect.soft(unfamiliar).toContain(expected.unknownContactStatus);
  expect.soft(unfamiliar).toContain('Worker asked for a call back.');
  expect.soft(unfamiliar).not.toMatch(/future[_ ]contact[_ ](?:method|status)/iu);

  await press(getExposed(container, nativeUiText(expected.language)('Handoffs')));
  const dated = getExposed(container, 'Avery Lake').parentElement?.textContent;
  expect.soft(dated).toContain(`Morgan Lane → Taylor Hill · ${expected.direction}`);
  expect.soft(dated).toContain(expected.status);
  expect.soft(dated).toContain(expected.handoffDate);
  const undated = getExposed(container, 'Riley Park').parentElement?.textContent;
  expect.soft(undated).toContain(`Morgan Lane → Taylor Hill · ${expected.missingDirection}`);
  expect.soft(undated).toContain(expected.missingStatus);
  expect.soft(undated).toContain(expected.dateFallback);
  const unknown = getExposed(container, 'Jamie Reed').parentElement?.textContent;
  expect.soft(unknown).toContain(expected.unknownDirection);
  expect.soft(unknown).toContain(expected.unknownStatus);
});

// BUG-UNIONGROUND-NATIVE-MEMBER-SUPPORT-HANDOFF-SPANISH-20261125
it.each<{
  language: 'en' | 'es';
  tab: string;
  headings: string[];
  filters: string[];
  pendingRadio: string;
  pendingSummary: string;
  actions: string[];
  empty: string;
  unavailable: string;
}>([
  {
    language: 'en', tab: 'Handoffs', headings: ['Committee handoffs', 'Start a handoff', 'Handoff history'],
    filters: ['All', 'Pending', 'Acknowledged', 'Declined', 'Cancelled'],
    pendingRadio: 'Handoff status, Pending, 2 of 5',
    pendingSummary: 'Latest page · 1 pending',
    actions: ['Search workers', 'Search receiving committee members', 'Send handoff', 'Acknowledge handoff', 'Decline handoff', 'Cancel handoff', 'Load older handoffs'],
    empty: 'No handoffs match this filter', unavailable: 'Handoff history is temporarily unavailable',
  },
  {
    language: 'es', tab: 'Traspasos', headings: ['Traspasos de miembros del comité', 'Iniciar un traspaso', 'Historial de traspasos'],
    filters: ['Todos', 'Pendientes', 'Confirmados', 'Rechazados', 'Cancelados'],
    pendingRadio: 'Estado del traspaso, Pendientes, 2 de 5',
    pendingSummary: 'Última página · Pendientes (1)',
    actions: ['Buscar trabajadores', 'Buscar a quien recibe', 'Enviar traspaso', 'Confirmar traspaso', 'Rechazar traspaso', 'Cancelar traspaso', 'Cargar traspasos anteriores'],
    empty: 'Ningún traspaso coincide con este filtro', unavailable: 'El historial de traspasos no está disponible temporalmente',
  },
])('localizes handoff history controls and states in $language', async (expected) => {
  app.language = expected.language;
  app.organizationRoles = ['steward'];
  setPlatform('android');
  adapter.load.mockReset().mockResolvedValue(model);
  adapter.listHandoffs.mockReset().mockResolvedValueOnce({
    items: [{
      id: 'handoff-1', memberId: 'member-7', memberName: 'Avery Lake',
      fromStewardName: 'Morgan Lane', toStewardName: 'Taylor Hill',
      direction: 'incoming', status: 'pending', note: '', createdAt: '2026-01-01T03:30:00Z',
      canAcknowledge: true, canDecline: true, canCancel: true,
    }],
    nextCursor: { id: 'handoff-1', createdAt: '2026-01-01T03:30:00Z' },
  });
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  const tab = [...container.querySelectorAll('[role="tablist"] [role="button"]')]
    .find((element) => element.textContent === 'Handoffs' || element.textContent === expected.tab)!;
  expect.soft(tab.textContent).toBe(expected.tab);
  await press(tab);
  expect.soft([...container.querySelectorAll('[role="heading"]')].map((element) => element.textContent))
    .toEqual(expect.arrayContaining(expected.headings));
  const buttons = [...container.querySelectorAll('[role="button"]')].map((element) =>
    element.getAttribute('aria-label') ?? element.textContent);
  expect.soft(buttons).toEqual(expect.arrayContaining(expected.actions));
  expect.soft(container.textContent).toContain(expected.pendingSummary);

  const filters = [...container.querySelectorAll('[role="radio"]')];
  expect.soft(filters.map((filter) => filter.textContent)).toEqual(expected.filters);
  expect.soft(filters[1]?.getAttribute('aria-label')).toBe(expected.pendingRadio);
  adapter.listHandoffs.mockResolvedValueOnce(model.handoffs);
  await press(filters[1]!);
  expect(adapter.listHandoffs.mock.lastCall?.[1]).toEqual({ status: 'pending' });
  expect.soft(container.textContent).toContain(expected.empty);

  adapter.listHandoffs.mockRejectedValueOnce(new Error('Network unavailable'));
  await press(filters[2]!);
  expect(adapter.listHandoffs.mock.lastCall?.[1]).toEqual({ status: 'acknowledged' });
  expect.soft(container.textContent).toContain(expected.unavailable);
});

it.each<['en' | 'es', string, string, string, string, string, string]>([
  ['en', 'Handoffs', 'Loading handoff history', 'No handoff history', 'No handoffs match this filter',
    'The new committee member takes over only after they confirm the handoff. Completed handoffs stay in history.',
    'You’ll see the handoffs you sent, received, or can review here.'],
  ['es', 'Traspasos', 'Cargando el historial de traspasos', 'No hay traspasos en el historial', 'Ningún traspaso coincide con este filtro',
    'El nuevo miembro del comité se hace cargo solo después de confirmar el traspaso. Los traspasos completados quedan en el historial.',
    'Aquí verás los traspasos que hayas enviado, recibido o puedas revisar.'],
])('waits for the selected handoff filter before showing an empty result in %s', async (language, tab, loading, empty, filteredEmpty, intro, emptyHelp) => {
  setPlatform('android');
  app.language = language;
  app.organizationRoles = ['steward'];
  let finish!: (page: unknown) => void;
  const pending = new Promise((resolve) => { finish = resolve; });
  adapter.load.mockReset().mockResolvedValue(model);
  adapter.listHandoffs.mockReset().mockResolvedValueOnce(model.handoffs).mockReturnValueOnce(pending);
  view = await render(h(MemberSupportScreen, {}));
  await press(getExposed(view.container, tab));
  expect(view.container.textContent).toContain(empty);
  expect.soft(view.container.textContent).toContain(intro);
  expect.soft(view.container.textContent).toContain(emptyHelp);
  await press(view.container.querySelectorAll('[role=radio]')[1]! as HTMLElement);
  expect(adapter.listHandoffs.mock.lastCall?.[1]).toEqual({ status: 'pending' });
  expect(view.container.textContent).toContain(loading);
  expect(view.container.textContent).not.toContain(empty);
  await act(async () => { finish(model.handoffs); });
  expect(view.container.textContent).not.toContain(loading);
  expect(view.container.textContent).not.toContain(empty);
  expect(view.container.textContent).toContain(filteredEmpty);
  expect(view.container.textContent).not.toContain(emptyHelp);
});

it.each<['en' | 'es', string, string]>([
  ['en', 'Try again', 'Worker support is not available'],
  ['es', 'Reintentar', 'Apoyo para trabajadores no está disponible'],
])('ends a hung Worker support workspace read and retries in %s', async (language, retry, unavailable) => {
  app.language = language;
  adapter.load.mockReset().mockReturnValueOnce(new Promise<never>(() => {})).mockResolvedValue(model);
  adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    view = await render(h(MemberSupportScreen, {}));
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
    expect(view.container.textContent).toContain(unavailable);
    await press(getExposed(view.container, retry));
    expect(adapter.load).toHaveBeenCalledTimes(2);
    expect(view.container.textContent).not.toContain(unavailable);
  } finally { vi.useRealTimers(); }
});

it('clears the handoff error and stale summary when the initial history retry succeeds', async () => {
  app.organizationRoles = ['steward'];
  adapter.load.mockReset().mockResolvedValue(model);
  adapter.listHandoffs.mockReset().mockRejectedValueOnce(new Error('Network unavailable'))
    .mockResolvedValue(model.handoffs);
  view = await render(h(MemberSupportScreen, {}));
  await press(getExposed(view.container, 'Handoffs'));
  expect(view.container.textContent).toContain('Handoff history needs a refresh.');
  await press(getExposed(view.container, 'Try again'));
  expect(view.container.textContent).not.toContain('Handoff history needs a refresh.');
  expect(view.container.textContent).toContain('No handoff history');
});

it.each<['en' | 'es', string, string, string]>([
  ['en', 'Handoffs', 'Try again', 'Handoff history is temporarily unavailable'],
  ['es', 'Traspasos', 'Reintentar', 'El historial de traspasos no está disponible temporalmente'],
])('bounds a hung handoff read and opens the filtered history again in %s', async (language, tab, retry, unavailable) => {
  app.language = language;
  app.organizationRoles = ['steward'];
  adapter.load.mockReset().mockResolvedValue(model);
  adapter.listHandoffs.mockReset().mockResolvedValueOnce(model.handoffs)
    .mockReturnValueOnce(new Promise<never>(() => {})).mockResolvedValue(model.handoffs);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    view = await render(h(MemberSupportScreen, {}));
    await press(getExposed(view.container, tab));
    await press(view.container.querySelectorAll('[role=radio]')[1]! as HTMLElement);
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
    expect([...view.container.querySelectorAll('[aria-live=polite]')].some((region) => region.textContent?.includes(unavailable))).toBe(true);
    await press(getExposed(view.container, retry));
    expect(adapter.listHandoffs.mock.calls.slice(1).map(([, filters]) => filters)).toEqual([{ status: 'pending' }, { status: 'pending' }]);
    expect(view.container.textContent).not.toContain(unavailable);
  } finally { vi.useRealTimers(); }
});

// BUG-UNIONGROUND-NATIVE-MEMBER-SUPPORT-SPANISH-20261125
it.each<{
  language: 'en' | 'es';
  tabs: string[];
  intro: string;
  acknowledge: string;
  decline: string;
  success: string;
  failure: string;
}>([
  {
    language: 'en',
    tabs: ['Emergency rights', 'Accommodations', 'HR contact', 'Onboarding', 'Mentorship', 'Handoffs'],
    intro: 'Urgent guidance, accommodation intake, HR outreach, onboarding, and mentorship in one private place.',
    acknowledge: 'Acknowledge handoff',
    decline: 'Decline handoff',
    success: 'Handoff acknowledged and responsibility updated.',
    failure: 'That change was not confirmed. Try again.',
  },
  {
    language: 'es',
    tabs: ['Derechos de emergencia', 'Adaptaciones', 'Contacto con RR. HH.', 'Incorporación', 'Mentoría', 'Traspasos'],
    intro: 'Guía para situaciones urgentes, solicitudes de adaptación, contacto con RR. HH., incorporación y mentoría en un espacio privado.',
    acknowledge: 'Confirmar traspaso',
    decline: 'Rechazar traspaso',
    success: 'Se confirmó el traspaso y se actualizó la responsabilidad.',
    failure: 'No se pudo confirmar el cambio. Inténtalo de nuevo.',
  },
])('uses the selected language for Worker support tabs and handoff outcomes in $language', async (expected) => {
  app.language = expected.language;
  vi.mocked(queueAccessibilityAnnouncement).mockClear();
  app.organizationRoles = ['steward'];
  adapter.load.mockReset().mockResolvedValue(model);
  adapter.listHandoffs.mockReset().mockResolvedValue({
    items: [{
      id: 'handoff-1', memberId: 'member-7', memberName: 'Avery Lake',
      fromStewardName: 'Morgan Lane', toStewardName: 'Taylor Hill',
      direction: 'incoming', status: 'pending', note: '', createdAt: null,
      canAcknowledge: true, canDecline: true, canCancel: true,
    }],
    nextCursor: null,
  });
  adapter.acknowledgeHandoff.mockReset().mockResolvedValue(undefined);
  adapter.declineHandoff.mockReset().mockRejectedValue(new Error('Network unavailable'));
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  expect.soft([...container.querySelectorAll('[role="tablist"] [role="button"]')].map((tab) => tab.textContent))
    .toEqual(expected.tabs);
  expect.soft(container.textContent).toContain(expected.intro);
  await press(getExposed(container, expected.tabs[5]!));
  if (expected.language === 'es') {
    const note = getExposed(container, 'Nota del traspaso');
    expect(note.getAttribute('placeholder')).toBe('Solo el contexto que necesita quien lo recibirá como miembro del comité');
    const alert = vi.spyOn(Alert, 'alert');
    await press(getExposed(container, 'Cancelar traspaso'));
    expect(alert).toHaveBeenCalledOnce();
    const [title, message, buttons] = alert.mock.calls[0] ?? [];
    expect(title).toBe('¿Cancelar el traspaso?');
    expect(message).toBe('Quien lo recibe como miembro del comité ya no podrá confirmar este traspaso.');
    expect(buttons?.map(({ text, style }) => ({ text, style }))).toEqual([
      { text: 'Conservar traspaso', style: 'cancel' },
      { text: 'Cancelar traspaso', style: 'destructive' },
    ]);
    expect(typeof buttons?.[1]?.onPress).toBe('function');
  }
  await press(getExposed(container, expected.acknowledge));
  expect(adapter.acknowledgeHandoff.mock.calls.map(([, id]) => id)).toEqual(['handoff-1']);
  expect.soft(container.textContent).toContain(expected.success);
  expect.soft(vi.mocked(queueAccessibilityAnnouncement).mock.calls.map(([message]) => message))
    .toContain(expected.success);

  await press(getExposed(container, expected.decline));
  expect(adapter.declineHandoff.mock.calls.map(([, id]) => id)).toEqual(['handoff-1']);
  expect.soft(container.textContent).toContain(expected.failure);
});

it('explains in Spanish when an Advisor can review handoffs', async () => {
  app.language = 'es';
  app.role = 'advisor';
  app.organizationRoles = ['advisor'];
  adapter.load.mockReset().mockResolvedValue(model);
  adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
  view = await render(h(MemberSupportScreen, {}));
  await press(getExposed(view.container, 'Traspasos'));
  expect(view.container.textContent).toContain('Con este rol puedes revisar traspasos, pero no iniciar uno.');
  expect(view.container.textContent).not.toContain('Iniciar un traspaso');
});

// BUG-UNIONGROUND-NATIVE-MEMBER-SUPPORT-DISCLOSURES-AND-STATUS-SPANISH-20261126
it.each<{ language: 'en' | 'es'; field: string; disclosure: string[]; hint: string; near: string; full: string }>([
  {
    language: 'en', field: 'Private incident notes',
    disclosure: [INCIDENT_NOTES_READERS, INCIDENT_NOTES_RETENTION, NOT_FOR_EMERGENCIES],
    hint: 'Up to 4000 characters. Pasted text beyond the limit is cut.',
    near: '3200 of 4000 characters', full: 'Limit reached: 4000 characters.',
  },
  {
    language: 'es', field: 'Notas privadas del incidente',
    disclosure: [
      'Solo tú puedes leer las notas guardadas. Mientras haya una alerta abierta, los miembros del comité que te cubren también pueden leer esta lista y tus notas.',
      'Las notas guardadas se conservan hasta que las elimines o elimines tu cuenta.',
      'Este no es un servicio de emergencias. Si alguien está en peligro, llama al 911.',
    ],
    hint: 'Hasta 4000 caracteres. Si pegas más, se recorta lo que sobra.',
    near: '3200 de 4000 caracteres', full: 'Llegó al límite de 4000 caracteres.',
  },
])('shows private incident note disclosures and the text limit in $language', async ({ language, field, disclosure, hint, near, full }) => {
  app.language = language;
  setPlatform(language === 'es' ? 'android' : 'ios');
  adapter.load.mockReset().mockResolvedValue(model);
  adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
  view = await render(h(MemberSupportScreen, {}));
  const notes = getExposed(view.container, field);
  // #12808: the 911 line is a Notice, which the stand-in draws as a View.
  const sentences = [...view.container.querySelectorAll('span, div')]
    .filter((span) => disclosure.some((text) => text === span.textContent));
  expect(sentences.map((span) => span.textContent)).toEqual(disclosure);
  for (const sentence of sentences) {
    expect(sentence.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  expect(notes.getAttribute('aria-description')).toBe(hint);
  expect(view.container.textContent).toContain(hint);
  expect(notes.getAttribute('maxlength')).toBe('4000');
  await type(notes, 'a'.repeat(3200));
  expect(view.container.textContent).toContain(near);
  await type(notes, 'a'.repeat(4000));
  expect(getExposed(view.container, full).getAttribute('role')).toBe('alert');
});

it.each<['en' | 'es', string, string, string]>([
  ['en', 'Alert resolved', '1 of 4 steps checked', '2 of 4 steps checked'],
  ['es', 'Alerta resuelta', '1 de 4 pasos marcados', '2 de 4 pasos marcados'],
])('keeps the resolved alert separate from unsaved checklist edits in %s', async (language, status, before, after) => {
  app.language = language;
  app.role = 'member';
  app.organizationRoles = [];
  adapter.saveEmergencyChecklist.mockReset();
  adapter.load.mockReset().mockResolvedValue({
    ...memberModel,
    emergencyChecklists: [
      { id: 'mine', scenario: 'disciplinary_meeting', status: 'resolved', completedSteps: [0], notes: '', alertedAt: null },
    ],
  });
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  expect(container.textContent).toContain(status);
  expect(container.textContent).toContain(before);
  const unchecked = container.querySelector<HTMLElement>('[role="checkbox"][aria-checked="false"]')!;
  await press(unchecked);
  expect(container.textContent).toContain(after);
  expect(container.textContent).toContain(status);
  expect(adapter.saveEmergencyChecklist).not.toHaveBeenCalled();
});

it('localizes Spanish panel explanations and step counts', async () => {
  app.language = 'es';
  adapter.load.mockReset().mockResolvedValue({
    ...model,
    emergencyChecklists: [
      { id: 'mine', memberUserId: 'steward-1', scenario: 'disciplinary_meeting', status: 'alerted', completedSteps: [0], notes: '', alertedAt: null },
      { id: 'other', memberUserId: 'member-7', scenario: 'disciplinary_meeting', status: 'alerted', completedSteps: [0, 1], notes: 'Keep this author text.', alertedAt: null },
    ],
  });
  adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  expect.soft(container.textContent).toContain('Se avisó al comité');
  expect.soft(container.textContent).toContain('1 de 4 pasos marcados');
  expect.soft(container.textContent).toContain('Trabajador · Reunión disciplinaria');
  expect.soft(container.textContent).toContain('Se guardaron 2 de 4 pasos de la lista de verificación.');
  expect.soft(container.textContent).toContain('Keep this author text.');
  expect.soft(container.textContent).toContain('Pregunta si podría llevar a una medida disciplinaria, pide que esté presente un compañero o compañera de trabajo');
  await press(getExposed(container, 'Respuesta previa a la disciplina'));
  expect.soft(container.textContent).toContain('0 de 4 pasos marcados');
  expect.soft(container.textContent).toContain('Aprovecha el plazo de respuesta para entender los cargos');
  await press(getExposed(container, 'Trabajo inseguro'));
  expect.soft(container.textContent).toContain('Atiende primero cualquier peligro inmediato');

  await press(getExposed(container, 'Adaptaciones'));
  expect.soft(container.textContent).toContain('No añadas un diagnóstico ni un historial médico');
  await press(getExposed(container, 'Incorporación'));
  for (const text of [
    'Los planes solo comienzan cuando un trabajador o alguien del personal inicia uno.',
    'Sin iniciar', 'Paso 1', 'En este momento, tu campaña no tiene pasos de incorporación activados.',
    'Hasta que añadas un paso activo', 'En Union Ground encuentras tus derechos',
    'Abre tu perfil (Ajustes en la web, Cuenta en la aplicación)',
    'Usa «Buscar a mi miembro del comité» en Inicio', 'empieza con la primera lección',
    'No se ha iniciado ningún plan.',
  ]) expect.soft(container.textContent).toContain(text);
  await press(getExposed(container, 'Mentoría'));
  expect.soft(container.textContent).toContain('Elige a dos trabajadores activos de la organización seleccionada.');
  expect.soft(container.textContent).toContain('Alguien del personal puede crear un emparejamiento formal.');
});

it.each<{ language: 'en' | 'es'; tab: string; button: string; instruction: string }>([
  { language: 'en', tab: 'Onboarding', button: 'Open Settings', instruction: 'Find “Onboarding reminders” under “What reaches you”.' },
  { language: 'es', tab: 'Incorporación', button: 'Abrir Ajustes', instruction: 'Busca «Recordatorios de bienvenida» en «Qué te llega».' },
])('shows where to change onboarding reminders in $language', async ({ language, tab, button, instruction }) => {
  app.language = language;
  pushRoute.mockClear();
  adapter.load.mockReset().mockResolvedValue({ ...memberModel });
  view = await render(h(MemberSupportScreen, {}));
  const tabs = view.container.querySelector('[data-testid="member-support-tabs"]');
  const onboarding = getExposed(view.container, tab);
  expect(tabs?.querySelector('[data-testid="member-support-tab-onboarding"]')).toBe(onboarding);
  expect(tabs?.querySelector('[data-testid="member-support-tab-hr"]')).toBeTruthy();
  await press(onboarding);

  expect(view.container.textContent).toContain(instruction);
  await press(getExposed(view.container, button));
  expect(pushRoute).toHaveBeenCalledExactlyOnceWith('/account');
});

it.each<{ language: 'en' | 'es'; tab: string; copy: string[] }>([
  {
    language: 'en', tab: 'Onboarding',
    copy: [
      'In progress', 'Completed', 'Showing 1 of 3 workers.', '0 of 2 steps (0%) · Not started',
      'Stalled: under 50% complete more than 14 days after onboarding was assigned',
      'Enrolled automatically', 'Staff changes to worker onboarding are turned off in Feature switches & limits.',
    ],
  },
  {
    language: 'es', tab: 'Incorporación',
    copy: [
      'En curso', 'Paso completado', 'Mostrando 1 de 3 trabajadores.', '0 de 2 pasos (0%) · Sin iniciar',
      'Estancado: menos del 50% completado más de 14 días después de asignar la incorporación',
      'Inscripción automática', 'Los cambios del personal en la incorporación de trabajadores están desactivados en Interruptores de funciones y límites.',
    ],
  },
])('shows onboarding statuses and oversight with counts in $language', async ({ language, tab, copy }) => {
  app.language = language;
  app.organizationRoles = ['steward'];
  const step = { id: 'step-1', title: 'Welcome', description: 'Private incident notes', position: 10, active: true };
  adapter.load.mockReset().mockResolvedValue({
    ...model, onboardingProgram: [step],
    onboardingPlan: { id: 'plan-1', status: 'in_progress', completedStepIds: ['step-1'] },
  });
  adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
  const oversight: NativeOversight = {
    state: 'ready', stalledAfterDays: 14, stalledBelowPercent: 50, staffOverridesEnabled: false,
    totalSteps: 2, steps: [step], memberCount: 3,
    members: [{
      planId: 'plan-2', memberUserId: 'member-7', memberLabel: 'Avery Lake',
      status: 'not_started', completedStepIds: [], completedSteps: 0, percentComplete: 0,
      autoEnrolled: true, stalled: true,
    }],
  };
  adapter.loadOnboardingOversight.mockReset().mockResolvedValue(oversight);
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  await press(getExposed(container, tab));
  const rendered = [...container.querySelectorAll('span, [role="heading"]')].map((element) => element.textContent);
  for (const text of [...copy, step.title, step.description, 'Avery Lake']) {
    expect.soft(rendered).toContain(text);
  }
});

it('shows saved mentorship notes beyond the fourth', async () => {
  const notes = Array.from({ length: 6 }, (_, index) => ({
    id: `note-${index + 1}`, authorLabel: 'Morgan Lane', body: `Mentorship note ${index + 1}`,
  }));
  adapter.load.mockReset().mockResolvedValue({
    ...model,
    mentorshipPairs: [{ id: 'pair-1', mentorLabel: 'Morgan Lane', menteeLabel: 'Avery Lake', status: 'active', startedOn: null, outcome: '', goals: [], notes }],
  });
  adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  await press(getExposed(container, 'Mentorship'));
  for (const note of notes) expect(container.textContent).toContain(`${note.authorLabel}: ${note.body}`);
});

// A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129
// (#10918): Member support's forms dimmed their actions with no stated cause,
// including a pairing of one member with themselves, which no visible line
// explained. Each dimmed action now gives its reason as its hint.
it.each<'en' | 'es'>(['en', 'es'])('says why each empty Worker support action is dimmed in %s', async (language) => {
  app.language = language;
  app.organizationRoles = ['steward'];
  const t = nativeUiText(language);
  adapter.load.mockReset().mockResolvedValue({
    ...model,
    mentorshipPairs: [{ id: 'pair-1', mentorLabel: 'Morgan Lane', menteeLabel: 'Avery Lake', status: 'active', startedOn: null, outcome: '', goals: [], notes: [] }],
  });
  adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
  view = await render(h(MemberSupportScreen, {}));
  const { container } = view;
  const action = (label: string) => [...container.querySelectorAll('[role="button"]')].find((control) => control.getAttribute('aria-label') === label);
  const expectReason = (label: string, reason: string) => {
    const control = action(label);
    expect(control, label).toBeDefined();
    expect(control!.getAttribute('aria-disabled'), label).toBe('true');
    expect(control!.getAttribute('aria-description'), label).toBe(reason);
  };
  await press(getExposed(container, t('Accommodations')));
  expectReason(t('Submit request'), t('Describe the request first.'));
  await press(getExposed(container, t('Mentorship')));
  expectReason(t('Add goal'), t('Write a goal first.'));
  expectReason(t('Add note'), t('Write a note first.'));
  expectReason(t('Create mentorship pair'), t('Choose a mentor and a mentee first.'));
  // The only member in the directory chosen as both mentor and mentee.
  for (const radio of [...container.querySelectorAll('[role="radio"]')].filter((item) => item.textContent === 'Avery Lake')) await press(radio);
  expectReason(t('Create mentorship pair'), t('The mentor and mentee must be different people.'));
  await press(getExposed(container, t('Handoffs')));
  expectReason(t('Send handoff'), t('Choose a worker and a receiving committee member first.'));
  if (language === 'es') {
    expect(t('Describe the request first.')).toBe('Describe primero la solicitud.');
    expect(t('The mentor and mentee must be different people.')).toBe('La persona mentora y la persona que recibe mentoría deben ser personas distintas.');
  }
});


// #13858: exercise the shared native screen on both platforms, in both languages.
describe.each<'ios' | 'android'>(['ios', 'android'])('HR directory parity on %s', (platform) => {
  it.each<[string, string | null]>([
    ['(555) 010-0123', 'tel:5550100123'],
    ['555-0100', 'tel:5550100'],
    [' +44 20 7946 0123 ', 'tel:+442079460123'],
    ['0044 20 7946 0123', 'tel:00442079460123'],
    ['011 44 20 7946 0123', 'tel:011442079460123'],
    ['+1 (555) 010-0123 ext. 007', 'tel:+15550100123'],
    ['555-010-0123 EXT 42', 'tel:5550100123'],
    ['555-010-0123 extension 42', 'tel:5550100123'],
    ['555-010-0123x42', 'tel:5550100123'],
    ['555.010.0123 #42', 'tel:5550100123'],
    ['+44 20 7946 0123;ext=007', 'tel:+442079460123'],
    ['', null], ['HR 555-010-0123', null], ['555-010-0123 ext', null],
    ['555-010-0123 ext 4 or 5', null], ['5550100123/5550100124', null],
    ['5550100123,42', null], ['5550100123;42', null],
    ['5550100123?body=42', null], ['tel:5550100123', null],
    ['++15550100123', null], ['555+0100123', null],
    ['+44 (0)20 7946 0123', null], ['(5550100123', null],
    ['0044 (0)20 7946 0123', null], ['00 44 (0)20 7946 0123 ext. 007', null],
    ['011 44 (0)20 1234', null], ['011 44 (0)20 1234x007', null],
    ['5550100123;ext=007,9', null], ['5550100123 ext. 007;9', null],
    ['5550100123\n42', null], ['+0123456789', null],
    ['1234567890123456', null], ['*5550100123#', null],
  ])('opens only an unambiguous HR number: %j', async (phone, expected) => {
    setPlatform(platform);
    const open = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    view = await render(h(HrPanel, { model: { ...memberModel, hrDirectory: {
      name: 'HR', title: '', department: '', phone, email: '', hours: '', notes: '',
    } }, actor: {}, adapter: {} as never, busy: false, disabled: false, commit: vi.fn() }));
    expect(view.container.textContent).toContain(phone);
    if (expected) {
      await press(getExposed(view.container, 'Call'));
      expect(open).toHaveBeenCalledExactlyOnceWith(expected);
      expect(open.mock.calls[0]?.[0]).toMatch(/^tel:\+?\d+$/u);
    } else {
      expect(view.container.querySelector('[aria-label="Call"]')).toBeNull();
      expect(open).not.toHaveBeenCalled();
    }
  });

  it.each<'en' | 'es'>(['en', 'es'])('keeps the authored contact after an OS phone refusal in %s', async (language) => {
    app.language = language;
    setPlatform(platform);
    const t = nativeUiText(language);
    const phone = '+1 (555) 010-0123 ext. 007';
    const open = vi.spyOn(Linking, 'openURL').mockRejectedValue(new Error('Phone opener unavailable'));
    const commit = vi.fn();
    const directory = { name: 'HR', title: '', department: '', phone, email: 'hr@example.test', hours: '', notes: '' };
    view = await render(h(HrPanel, { model: { ...memberModel, hrDirectory: directory },
      actor: {}, adapter: {} as never, busy: false, disabled: false, commit }));
    await press(getExposed(view.container, t('Call')));
    expect(open).toHaveBeenCalledExactlyOnceWith('tel:+15550100123');
    expect(view.container.textContent).toContain(phone);
    expect(directory.phone).toBe(phone);
    expect(commit).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain(t('Could not open the phone app. Use the phone number shown above.'));
    open.mockResolvedValue(true);
    await press(getExposed(view.container, t('Email')));
    expect(open).toHaveBeenLastCalledWith('mailto:hr%40example.test');
  });

  it.each<'en' | 'es'>(['en', 'es'])('shows the contact and opens only its phone and email in %s', async (language) => {
    app.language = language;
    app.role = 'member';
    app.organizationRoles = [];
    setPlatform(platform);
    const open = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    adapter.load.mockResolvedValue({ ...memberModel, hrDirectory: {
      name: 'Avery Lake', title: 'HR specialist', department: 'People services',
      phone: '+1 (555) 010-0123', email: 'hr@example.test', hours: 'Weekdays', notes: 'Ask for a one-on-one.',
    } });
    view = await render(h(MemberSupportScreen, {}));
    await press(getExposed(view.container, language === 'es' ? 'Contacto con RR. HH.' : 'HR contact'));
    expect(view.container.textContent).toContain('HR specialist · People services');
    expect(view.container.textContent).toContain('Ask for a one-on-one.');
    expect(view.container.textContent).not.toContain(nativeUiText(language)('Configure HR directory'));
    await press(getExposed(view.container, language === 'es' ? 'Llamar' : 'Call'));
    expect(open).toHaveBeenLastCalledWith('tel:+15550100123');
    await press(getExposed(view.container, nativeUiText(language)('Email')));
    expect(open).toHaveBeenLastCalledWith('mailto:hr%40example.test');
    await press(getExposed(view.container, language === 'es' ? 'Incorporación' : 'Onboarding'));
    expect(view.container.textContent).toContain(language === 'es'
      ? 'Configura la incorporación en el sitio web: edita, ordena o activa los pasos, consulta los recuentos por campaña y configura los recordatorios.'
      : 'Set up onboarding on the website: edit, reorder or switch steps, view counts by campaign and set reminders.');
  });

  it('omits missing contact actions and explains an OS refusal without logging a contact', async () => {
    setPlatform(platform);
    const open = vi.spyOn(Linking, 'openURL').mockRejectedValue(new Error('No mail app'));
    view = await render(h(HrPanel, { model: { ...memberModel, hrDirectory: {
      name: 'HR', title: '', department: '', phone: '', email: 'hr@example.test', hours: '', notes: '',
    } }, actor: {}, adapter: {} as never, busy: false, disabled: false, commit: vi.fn() }));
    expect(view.container.textContent).not.toContain('Call');
    await press(getExposed(view.container, 'Email'));
    expect(open).toHaveBeenCalledOnce();
    expect(view.container.textContent).toContain('Could not open the email app. Use the email address shown above.');
  });
});


it.each<'en' | 'es'>(['en', 'es'])('edits the directory details without changing its visibility or actor in %s', async (language) => {
  app.language = language;
  const t = nativeUiText(language);
  const actor = { userId: 'steward-1', role: 'steward' };
  const save = vi.fn().mockResolvedValue(undefined);
  const commit = vi.fn(async (write: () => Promise<unknown>) => { await write(); return true; });
  view = await render(h(HrPanel, { model: { ...model, hrDirectoryHidden: true }, actor,
    adapter: { saveHrDirectory: save } as never, busy: false, disabled: false, commit }));
  const values = { name: 'Avery Lake', title: 'HR specialist', department: 'People services', notes: 'One-on-one required.' };
  for (const [field, value] of Object.entries(values)) {
    const label = { name: 'HR contact name', title: 'HR contact title', department: 'HR contact department', notes: 'HR contact notes' }[field] as Parameters<typeof t>[0];
    await type(getExposed(view.container, t(label)), value);
  }
  expect(view.container.textContent).not.toContain('Call');
  await press(getExposed(view.container, t('Save HR directory')));
  expect(save).toHaveBeenCalledWith(actor, expect.objectContaining({ ...values, enabled: false }));
});

// #15783: a Steward who holds the role in a chapter only can be sent a handoff.
describe('Handoffs for a campaign committee member (#15783)', () => {
  const chapterSteward: typeof model = { ...model, configurationStaff: false };
  const refused = Object.assign(new Error('not authorized'), { code: '42501' });
  const incoming = {
    id: 'handoff-9', memberId: 'member-7', memberName: 'Avery Lake', fromStewardName: 'Riley Park', toStewardName: 'Jordan Vale',
    direction: 'incoming', status: 'pending', note: '', createdAt: '2026-01-01T03:30:00Z', canAcknowledge: true, canDecline: true, canCancel: false,
  };
  const open = async (list: () => Promise<unknown>) => {
    Object.assign(app, { organizationRoles: [] });
    adapter.load.mockReset().mockResolvedValue(chapterSteward);
    adapter.listHandoffs.mockReset().mockImplementation(list);
    view = await render(h(MemberSupportScreen));
    return view.container;
  };
  const tabs = (container: HTMLElement) => container.querySelector('[data-testid="member-support-tabs"]')?.textContent ?? container.textContent ?? '';

  it('opens the tab once the server lists theirs, and lets them accept but not start one', async () => {
    const container = await open(async () => ({ items: [incoming], nextCursor: null }));
    await press(getExposed(container, 'Handoffs'));
    expect(container.textContent).toContain('Avery Lake');
    expect(container.textContent).toContain('Handoffs sent to you appear here. A campaign lead, Admin or campaign chair starts a handoff.');
    expect(container.textContent).not.toContain('Start a handoff');
    adapter.acknowledgeHandoff.mockReset().mockResolvedValue({ status: 'acknowledged' });
    await press(getExposed(container, 'Acknowledge handoff'));
    expect(adapter.acknowledgeHandoff).toHaveBeenCalledWith(expect.anything(), 'handoff-9');
  });

  it('opens the tab with its retry when the read only failed', async () => {
    const container = await open(async () => { throw new Error('offline'); });
    await press(getExposed(container, 'Handoffs'));
    expect(container.textContent).toContain('Handoff history is temporarily unavailable');
  });

  it('closes the tab when the retry is refused', async () => {
    const container = await open(async () => { throw new Error('offline'); });
    await press(getExposed(container, 'Handoffs'));
    adapter.listHandoffs.mockImplementation(async () => { throw refused; });
    await press(getExposed(container, 'Try again'));
    expect(tabs(container)).not.toContain('Handoffs');
    expect(container.textContent).toContain('Emergency rights checklist');
  });

  it('keeps the note and says to search again when a person is no longer right', async () => {
    app.organizationRoles = ['steward'];
    adapter.load.mockReset().mockResolvedValue(model);
    adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
    adapter.searchHandoffMembers.mockReset().mockResolvedValue([{ userId: 'member-7', displayName: 'Avery Lake' }]);
    adapter.searchHandoffStewards.mockReset().mockResolvedValue([{ userId: 'steward-9', displayName: 'Jordan Vale' }]);
    adapter.initiateHandoff.mockReset().mockRejectedValue({ code: 'P0002', message: 'not found' });
    view = await render(h(MemberSupportScreen));
    const { container } = view;
    const button = (label: string) => [...container.querySelectorAll('[role="button"]')].find((control) => control.getAttribute('aria-label') === label)!;
    const choice = (name: string) => [...container.querySelectorAll('[role="radio"]')].find((control) => control.textContent?.includes(name))!;
    await press(getExposed(container, 'Handoffs'));
    await type(getExposed(container, 'Search workers for handoff'), 'Avery');
    await press(button('Search workers'));
    await press(choice('Avery Lake'));
    await type(getExposed(container, 'Search receiving committee members'), 'Jordan');
    await press(button('Search receiving committee members'));
    await press(choice('Jordan Vale'));
    await type(getExposed(container, 'Handoff note'), 'Prefers a call after six.');
    await press(button('Send handoff'));
    expect(adapter.initiateHandoff).toHaveBeenCalledWith(expect.anything(), { memberUserId: 'member-7', toStewardId: 'steward-9', note: 'Prefers a call after six.' });
    expect(container.textContent).toContain(HANDOFF_PEOPLE_FAILURE);
    expect((getExposed(container, 'Handoff note') as HTMLInputElement).value).toBe('Prefers a call after six.');
  });

  it('closes the tab when "Load older" is refused', async () => {
    const container = await open(async () => ({ items: [incoming], nextCursor: { createdAt: incoming.createdAt, id: incoming.id } }));
    await press(getExposed(container, 'Handoffs'));
    adapter.listHandoffs.mockImplementation(async () => { throw refused; });
    await press(getExposed(container, 'Load older handoffs'));
    expect(tabs(container)).not.toContain('Handoffs');
    expect(container.textContent).toContain('Emergency rights checklist');
  });

  it('closes the tab when the filtered list is refused after an accept', async () => {
    const container = await open(async () => ({ items: [incoming], nextCursor: null }));
    await press(getExposed(container, 'Handoffs'));
    await press([...container.querySelectorAll('[role="radio"]')].find((node) => node.textContent === 'Pending')!);
    expect(container.textContent).toContain('Avery Lake');
    // The role ends between the page's own read and the filtered one.
    adapter.listHandoffs.mockImplementation(async (...args: unknown[]) => {
      if ((args[1] as { status?: string } | undefined)?.status) throw refused;
      return { items: [incoming], nextCursor: null };
    });
    adapter.acknowledgeHandoff.mockReset().mockResolvedValue({ status: 'acknowledged' });
    await press(getExposed(container, 'Acknowledge handoff'));
    expect(adapter.listHandoffs.mock.lastCall?.[1]).toEqual({ status: 'pending' });
    expect(tabs(container)).not.toContain('Handoffs');
    expect(container.textContent).not.toContain('Handoff history is temporarily unavailable');
    expect(container.textContent).toContain('Emergency rights checklist');
  });

  // The app's role lists hold only the chosen role; the membership holds all.
  it.each<'ios' | 'android'>(['ios', 'android'])('leaves the handoffs of an Admin who chose committee member to the Admin role, on %s', async (platform) => {
    setPlatform(platform);
    app.membershipOrganizationRoles = ['admin'];
    const container = await open(async () => ({ items: [incoming], nextCursor: null }));
    expect(tabs(container)).toContain('Mentorship');
    expect(tabs(container)).not.toContain('Handoffs');
    expect(adapter.listHandoffs).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  // Regional rep has no Member support desk, so a chapter Steward keeps Handoffs.
  it.each<'ios' | 'android'>(['ios', 'android'])('keeps the Handoffs tab for a campaign committee member who also holds Regional rep, on %s', async (platform) => {
    setPlatform(platform);
    app.membershipOrganizationRoles = ['regional_rep'];
    const container = await open(async () => ({ items: [incoming], nextCursor: null }));
    expect(tabs(container)).toContain('Handoffs');
    expect(adapter.listHandoffs).toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  // The answer of a server without the migration.
  it.each<'ios' | 'android'>(['ios', 'android'])('shows no Handoffs tab and no error when the server refuses, on %s', async (platform) => {
    setPlatform(platform);
    const container = await open(async () => { throw refused; });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).not.toMatch(/handoff/i);
    expect(adapter.listHandoffs).toHaveBeenCalled();
    expect(tabs(container)).toContain('Mentorship');
    expect(tabs(container)).not.toContain('Handoffs');
  });

  it.each<['en' | 'es', string]>([
    ['en', 'That worker or committee member can no longer be part of this handoff. Search again and choose who should receive it.'],
    ['es', 'Ese trabajador o miembro del comité ya no puede formar parte de este traspaso. Busca de nuevo y elige quién debe recibirlo.'],
  ])('says in %s when a person of the handoff is no longer right', async (language, words) => {
    const settled = await settleMemberSupportCommit(async () => { throw handoffSendFailure({ code: 'P0002', message: 'not found' }); }, 'sent', async () => undefined);
    expect(settled).toMatchObject({ ok: false, notice: { message: HANDOFF_PEOPLE_FAILURE, tone: 'error' } });
    expect(nativeUiText(language)(HANDOFF_PEOPLE_FAILURE)).toBe(words);
    expect(handoffSendFailure(refused)).toBe(refused);
  });
});

// #15526: a PIN session is asked for the password; the page is drawn again.
describe('what a worker typed in Worker support, through the password sign-in', () => {
  afterEach(forgetPasswordSignIn);
  const words = 'Something the worker wrote at some length';
  const refusal = { code: '42501', message: 'step-up required' };
  const open = async (tab: 'HR contact' | 'Accommodations' | null, extra: Partial<typeof model> = {}) => {
    Object.assign(app, { role: 'member', organizationRoles: [], person: 'member-1' });
    adapter.load.mockReset().mockResolvedValue({ ...personalWorkspace(), emergencyChecklists: [], ...extra });
    view = await render(h(MemberSupportScreen, {}));
    if (tab) await press(getExposed(view.container, tab));
  };
  const field = (label: string) => getExposed(view!.container, label) as HTMLTextAreaElement;
  const leave = () => passwordSignIn(() => view!.unmount());

  it('a request for a change at work is back after the refusal, once', async () => {
    adapter.createAccommodation.mockReset().mockRejectedValueOnce(refusal);
    await open('Accommodations');
    await type(field('Requested accommodation'), words);
    await press(getExposed(view!.container, 'Submit request'));
    await leave();
    // The tab it was typed in is open again by itself.
    await open(null);
    expect(field('Requested accommodation').value).toBe(words);
    // #16353: leaving with unsent text keeps it; clearing it retires the draft
    // and the one-time step-up handoff does not bring it back.
    await type(field('Requested accommodation'), '');
    await view!.unmount();
    await open('Accommodations');
    expect(field('Requested accommodation').value).toBe('');
  });
  it('a request whose answer was lost is not back as unsent', async () => {
    adapter.createAccommodation.mockReset().mockRejectedValueOnce(new TypeError('Network request failed'));
    await open('Accommodations');
    await type(field('Requested accommodation'), words);
    await press(getExposed(view!.container, 'Submit request'));
    await leave();
    await open('Accommodations');
    expect(field('Requested accommodation').value).toBe('');
  });
  it('an HR contact is back whole after the refusal, and not after a save without an answer', async () => {
    adapter.recordHrContact.mockReset().mockRejectedValueOnce(refusal).mockRejectedValueOnce(new TypeError('Network request failed'));
    await open('HR contact');
    await type(field('Contact purpose'), 'Schedule');
    await type(field('Contact note'), words);
    await press(getExposed(view!.container, 'Save contact'));
    await leave();
    await open('HR contact');
    expect([field('Contact purpose').value, field('Contact note').value]).toEqual(['Schedule', words]);
    await press(getExposed(view!.container, 'Save contact'));
    expect(adapter.recordHrContact).toHaveBeenCalledTimes(2);
    await leave();
    await open('HR contact');
    expect([field('Contact purpose').value, field('Contact note').value]).toEqual(['', '']);
  });
  it('emergency notes are back over the saved ones they were typed over, not over newer ones', async () => {
    const saved = (notes: string): Partial<typeof model> => ({ emergencyChecklists: personalWorkspace().emergencyChecklists.map((row) => ({ ...row, memberUserId: 'member-1', notes })) as never });
    await open(null, saved('Saved'));
    await press([...view!.container.querySelectorAll('[role="radio"]')].find((node) => node.textContent === 'Unsafe work')!);
    expect(field('Private incident notes').value).toBe('Saved');
    await type(field('Private incident notes'), words);
    await leave();
    await open(null, saved('Saved'));
    expect(field('Private incident notes').value).toBe(words);
    await leave();
    await open(null, saved('Saved on the website'));
    expect(view!.container.innerHTML).not.toContain(words);
  });
});
