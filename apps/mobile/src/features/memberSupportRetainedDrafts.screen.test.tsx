// @vitest-environment jsdom
// BUG-UNIONGROUND-PHONE-MEMBER-SUPPORT-AND-QA-LOSE-TYPED-TEXT-ON-LEAVE-20261225 (#16353):
// Free-text drafts in Member support survive leaving and returning for the same
// person, organization, chapter and hat, clear after a successful save or when
// typed back to initial state, keep text on failed save with the cause beside
// the button, and clear on sign-out or person, organization, chapter or hat switch.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteResumeDraftReadFailure } from '../lib/resumeDraftHolder';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';

const app = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  person: 'steward-1',
  organization: 'org-1',
  chapter: 'chapter-1',
  role: 'steward' as string | null,
  roles: ['steward', 'coordinator'] as string[],
  confirmed: true,
}));

const adapter = vi.hoisted(() => ({
  load: vi.fn<() => Promise<unknown>>(),
  listHandoffs: vi.fn<() => Promise<unknown>>(),
  searchHandoffMembers: vi.fn<() => Promise<unknown>>(),
  searchHandoffStewards: vi.fn<() => Promise<unknown>>(),
  initiateHandoff: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  saveEmergencyChecklist: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  createAccommodation: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  transitionAccommodation: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  listAccommodationHistory: vi.fn<() => Promise<unknown>>().mockResolvedValue([]),
  recordHrContact: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  saveHrDirectory: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  saveOnboardingStep: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  loadOnboardingOversight: vi.fn<() => Promise<unknown>>().mockResolvedValue({ state: 'unavailable' }),
  saveMentorshipGoal: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  addMentorshipNote: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  transitionMentorshipPair: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
}));

type MemberSupportModule = typeof import('../../../../src/features/memberSupport/index.js');
vi.mock('../../../../src/features/memberSupport/index.js', async (importOriginal) => {
  const actual = await importOriginal<MemberSupportModule>();
  return { ...actual, createMemberSupportAdapter: () => adapter };
});
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return {
    ...ui,
    StateMessage: (props: Parameters<typeof ui.StateMessage>[0] & { action?: ReactNode }) =>
      h('div', { 'aria-live': 'polite' }, h(ui.StateMessage, props), props.action),
  };
});
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/announce', () => ({ queueAccessibilityAnnouncement: vi.fn(() => () => undefined), useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://portal.example.test' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), warning: vi.fn(), select: vi.fn() } }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('./StewardAwayCard', () => ({ StewardAwayCard: () => null }));
vi.mock('../services/stewardAlerts', () => ({ loadStewardAlertWords: () => Promise.resolve(null) }));
vi.mock('../services/groupTimeZones', () => ({
  HELD_ZONES: { released: false },
  readGroupTimeZones: async () => ({ released: false }),
}));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return {
    useApp: () => syncedApp({
      mode: 'authenticated',
      memberLanguage: app.language,
      session: { user: { id: app.person } },
      dashboard: { member: { id: app.person, chapterID: app.chapter } },
      organizationID: app.organization,
      chosenStaffRole: app.role,
      chapterMemberships: [{ chapterID: app.chapter, organizationID: app.organization, selected: true }],
      authorizedRoles: app.roles,
      organizationRoles: app.roles,
      chapterRoles: app.roles,
      locked: false,
      privacyCovered: false,
      sessionRestricted: false,
      sessionPinRestrictionConfirmed: false,
      sessionRestrictionPending: false,
      assuranceUnavailable: false,
      signOutBusy: false,
      regionalFormats: null,
      resumeDraftReads: { dashboard: app.confirmed, memberships: app.confirmed, staff: app.confirmed },
      refresh: async () => {}, refreshing: false,
    }),
  };
});
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => ({ ...stubSessionWriter(() => null, app.person), check: async () => 'current' }),
  getSupabaseClient: () => null,
}));

import { MemberSupportScreen } from './MemberSupportScreen';

let view: Rendered | null = null;
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const input = (label: string) => getExposed(view!.container, label) as HTMLTextAreaElement;

const workspace = () => ({
  state: 'ready',
  staff: app.role !== null,
  configurationStaff: app.role !== null,
  hrTargets: ['member-7'],
  supportAccess: { mode: app.role !== null ? 'steward' : 'member', hasCoveringSteward: true },
  supportSummary: null,
  viewerUserId: app.person,
  hrDirectory: { name: 'Pat HR', title: 'Director', department: 'HR', email: 'hr@example.test', phone: '555-0100', hours: '9-5', notes: 'Saved directory note' },
  hrContacts: [],
  emergencyChecklists: [{
    id: 'chk-1', memberUserId: app.person, scenario: 'disciplinary_meeting', status: 'in_progress',
    completedSteps: [0], notes: 'Saved note', alertedAt: null,
  }],
  accommodations: [{
    id: 'acc-1', canReview: true, memberUserId: 'member-7', memberLabel: 'Avery Lake',
    requestType: 'schedule', description: 'Start at 9 AM', status: 'submitted',
    staffNote: 'Initial staff note', submittedAt: '2026-12-01T15:00:00Z', updatedAt: '2026-12-01T15:00:00Z',
  }],
  accommodationSummary: { open: 1 },
  onboardingProgram: [{ id: 'step-1', title: 'First step', description: 'Desc', position: 10, active: true }],
  onboardingPlan: null,
  onboardingRoster: [],
  mentorshipPairs: [{
    id: 'pair-1', menteeUserId: 'member-7', mentorLabel: 'Jordan Mentor', menteeLabel: 'Avery Lake',
    status: 'active', startedOn: '2026-11-01', outcome: '', goals: [], notes: [],
  }],
  mentorshipDirectory: [{ userId: 'member-7', label: 'Avery Lake', chapterId: app.chapter }],
  handoffs: { items: [], nextCursor: null },
});

async function openSupport(tabTestId?: string) {
  adapter.load.mockResolvedValue(workspace());
  adapter.listHandoffs.mockResolvedValue({ items: [], nextCursor: null });
  view = await render(h(MemberSupportScreen, {}));
  await settle();
  if (tabTestId) {
    const tabButton = view.container.querySelector<HTMLElement>(`[data-testid="member-support-tab-${tabTestId}"]`)!;
    await press(tabButton);
    await settle();
  }
}

async function leaveAndReturn(tabTestId?: string) {
  await view!.unmount();
  view = null;
  await openSupport(tabTestId);
}

beforeEach(() => {
  clearHeldDrafts();
  Object.assign(app, {
    confirmed: true,
    language: 'en',
    person: 'steward-1',
    organization: 'org-1',
    chapter: 'chapter-1',
    role: 'steward',
    roles: ['steward', 'coordinator'],
  });
  vi.clearAllMocks();
  adapter.listAccommodationHistory.mockResolvedValue([]);
  adapter.loadOnboardingOversight.mockResolvedValue({ state: 'unavailable' });
  adapter.saveEmergencyChecklist.mockResolvedValue({ saved: true });
  adapter.createAccommodation.mockResolvedValue({ id: 'acc-new' });
  adapter.transitionAccommodation.mockResolvedValue({ id: 'acc-1' });
  adapter.recordHrContact.mockResolvedValue({ id: 'hr-new' });
  adapter.saveHrDirectory.mockResolvedValue({ saved: true });
  adapter.saveOnboardingStep.mockResolvedValue({ id: 'step-new' });
  adapter.saveMentorshipGoal.mockResolvedValue({ id: 'goal-new' });
  adapter.addMentorshipNote.mockResolvedValue({ id: 'note-new' });
  adapter.transitionMentorshipPair.mockResolvedValue({ id: 'pair-1' });
  adapter.initiateHandoff.mockResolvedValue({ id: 'handoff-new' });
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  clearHeldDrafts();
  setPlatform('ios');
});

describe.each<{ platform: 'ios' | 'android'; language: 'en' | 'es'; labels: Record<string, string> }>([
  {
    platform: 'ios',
    language: 'en',
    labels: {
      rightsNotes: 'Private incident notes',
      saveProgress: 'Save progress',
      alertSteward: 'Alert a committee member now',
      accDesc: 'Requested accommodation',
      submitAcc: 'Submit request',
      accStaffNote: 'Accommodation staff note',
      deny: 'Deny',
      hrPurpose: 'Contact purpose',
      hrNote: 'Contact note',
      hrDirNotes: 'HR contact notes',
      saveDir: 'Save HR directory',
      onbTitle: 'Onboarding step title',
      onbDesc: 'Onboarding step description',
      addStep: 'Add onboarding step',
      goal: 'New goal for Avery Lake',
      addGoal: 'Add goal',
      mentNote: 'New note for Avery Lake',
      addNote: 'Add note',
      outcome: 'Outcome for Avery Lake',
      completePair: 'Complete pairing',
      handoffNote: 'Handoff note',
    },
  },
  {
    platform: 'android',
    language: 'es',
    labels: {
      rightsNotes: 'Notas privadas del incidente',
      saveProgress: 'Guardar progreso',
      alertSteward: 'Avisar ahora al comité',
      accDesc: 'Adaptación solicitada',
      submitAcc: 'Enviar solicitud',
      accStaffNote: 'Nota del personal sobre la adaptación',
      deny: 'Rechazar',
      hrPurpose: 'Propósito del contacto',
      hrNote: 'Nota del contacto',
      hrDirNotes: 'Notas del contacto de RR. HH.',
      saveDir: 'Guardar directorio de RR. HH.',
      onbTitle: 'Título del paso de incorporación',
      onbDesc: 'Descripción del paso de incorporación',
      addStep: 'Añadir paso de incorporación',
      goal: 'Nueva meta para Avery Lake',
      addGoal: 'Añadir meta',
      mentNote: 'Nueva nota para Avery Lake',
      addNote: 'Añadir nota',
      outcome: 'Resultado para Avery Lake',
      completePair: 'Completar emparejamiento',
      handoffNote: 'Nota del traspaso',
    },
  },
])('Worker support retained drafts ($platform, $language)', ({ platform, language, labels }) => {
  beforeEach(() => {
    setPlatform(platform);
    app.language = language;
  });

  it('retains emergency rights notes across leave/return, clears when typed back or saved, and keeps text on refusal', async () => {
    await openSupport('rights');
    await type(input(labels.rightsNotes!), 'Witnessed supervisor warning');
    await leaveAndReturn('rights');
    expect(input(labels.rightsNotes!).value).toBe('Witnessed supervisor warning');

    // Failed save keeps typed text and states cause beside Save progress.
    adapter.saveEmergencyChecklist.mockRejectedValueOnce({ code: '22023', message: 'invalid emergency checklist' });
    await press(getExposed(view!.container, labels.saveProgress!));
    await settle();
    expect(input(labels.rightsNotes!).value).toBe('Witnessed supervisor warning');
    expect(view!.container.textContent).toMatch(/invalid|no pudo|couldn’t|guard|save/iu);

    // Typed back to initial saved note retires the draft.
    await type(input(labels.rightsNotes!), 'Saved note');
    await leaveAndReturn('rights');
    expect(input(labels.rightsNotes!).value).toBe('Saved note');

    // Successful save clears the draft.
    await type(input(labels.rightsNotes!), 'Final incident note');
    await press(getExposed(view!.container, labels.saveProgress!));
    await settle();
    await leaveAndReturn('rights');
    expect(input(labels.rightsNotes!).value).toBe('Saved note');
  });

  it('does not bring back a request that was saved when the person left during the read after it', async () => {
    await openSupport('accommodations');
    await type(input(labels.accDesc!), 'A later start on Mondays');
    adapter.load.mockReturnValue(new Promise(() => undefined));
    await press(getExposed(view!.container, labels.submitAcc!));
    await settle();
    expect(adapter.createAccommodation).toHaveBeenCalledOnce();
    await leaveAndReturn('accommodations');
    expect(input(labels.accDesc!).value).toBe('');
  });

  it('leaves the fields out while kept words cannot be checked, says why once, keeps the alert usable, and brings the words back', async () => {
    const element = () => h(MemberSupportScreen, {});
    const count = () => view!.container.querySelectorAll('textarea, input').length;
    await openSupport('rights');
    await type(input(labels.rightsNotes!), 'Typed before the connection broke');
    app.confirmed = false;
    noteResumeDraftReadFailure(Object.assign(new Error('offline'), { status: 0 }));
    await view!.rerender(element());
    await settle();
    expect(exposedNames(view!.container)).not.toContain(labels.rightsNotes);
    expect(exposedNames(view!.container)).not.toContain(labels.saveProgress);
    expect(exposedNames(view!.container)).toContain(labels.alertSteward);
    const said = language === 'es' ? 'No se pudo comprobar tu trabajo guardado.' : 'Your saved work could not be checked.';
    for (const tab of ['rights', 'accommodations', 'hr', 'onboarding', 'mentorship']) {
      await press(view!.container.querySelector<HTMLElement>(`[data-testid="member-support-tab-${tab}"]`)!);
      await settle();
      expect(view!.container.textContent!.split(said), tab).toHaveLength(2);
      expect(count(), tab).toBe(0);
    }
    app.confirmed = true;
    await view!.rerender(element());
    await press(view!.container.querySelector<HTMLElement>('[data-testid="member-support-tab-rights"]')!);
    await settle();
    expect(input(labels.rightsNotes!).value).toBe('Typed before the connection broke');
    expect(view!.container.textContent).not.toContain(said);
  });

  it.each(['ends in an error', 'never arrives'])('says it under the steps, not at unchanged notes, when the page %s on return', async (how) => {
    const notSaved = language === 'es' ? 'Aún no se ha guardado.' : 'Not saved yet.';
    const said = () => [...view!.container.querySelectorAll('*')].filter((line) => line.children.length === 0 && line.textContent === notSaved);
    const firstStep = () => view!.container.querySelector<HTMLElement>('[role="checkbox"]')!;
    await openSupport('rights');
    const before = firstStep().getAttribute('aria-checked');
    await press(firstStep());
    const changed = firstStep().getAttribute('aria-checked');
    expect(changed).not.toBe(before);
    await view!.unmount();
    adapter.load.mockReset().mockImplementation(async () => {
      if (how === 'never arrives') throw new TypeError('Network request failed');
      return { ...workspace(), state: 'error' };
    });
    view = await render(h(MemberSupportScreen, {}));
    await settle();
    const tab = view.container.querySelector<HTMLElement>('[data-testid="member-support-tab-rights"]');
    if (tab) { await press(tab); await settle(); }
    const step = firstStep();
    expect([step.getAttribute('aria-checked'), input(labels.rightsNotes!).value]).toEqual([changed, 'Saved note']);
    expect(said()).toHaveLength(1);
    expect(step.compareDocumentPosition(said()[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(said()[0]!.compareDocumentPosition(input(labels.rightsNotes!)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(input(labels.rightsNotes!).getAttribute('aria-description') ?? '').not.toContain(notSaved);
    expect(view.container.textContent!.split(notSaved)).toHaveLength(2);
  });

  it('says at each field that kept words are not saved or not sent yet, and stops once they are', async () => {
    const notSaved = language === 'es' ? 'Aún no se ha guardado.' : 'Not saved yet.';
    const unsent = language === 'es' ? 'Tus palabras sin enviar' : 'Your unsent words';
    const kept = language === 'es' ? 'Las notas guardadas se conservan' : 'Saved notes are kept until';
    const lines = (words: string) => [...view!.container.querySelectorAll('*')].filter((line) => line.children.length === 0 && line.textContent === words);
    const says = (label: string, words: string) => {
      expect(input(label).getAttribute('aria-description') ?? input(label).title, label).toContain(words);
      expect(lines(words), label).toHaveLength(1);
    };
    const silent = () => {
      expect([...lines(notSaved), ...lines(unsent)]).toHaveLength(0);
      expect(view!.container.textContent).not.toContain(notSaved);
    };
    await openSupport('rights');
    silent();
    // Ticking a checklist step alone shows Not saved yet under the steps (surviving
    // leave/return and clearing on save/unconfirmed send) without marking unchanged
    // incident notes or their retention copy as unsaved (#16436 / #16453).
    const stepBox = view!.container.querySelector<HTMLElement>('[role="checkbox"]');
    expect(stepBox).not.toBeNull();
    await press(stepBox!);
    expect(lines(notSaved)).toHaveLength(1);
    expect(input(labels.rightsNotes!).getAttribute('aria-description') ?? '').not.toContain(notSaved);
    expect(view!.container.textContent).not.toContain(`${notSaved} ${kept}`);
    await leaveAndReturn('rights');
    expect(lines(notSaved)).toHaveLength(1);
    expect(input(labels.rightsNotes!).getAttribute('aria-description') ?? '').not.toContain(notSaved);
    await press(view!.container.querySelector<HTMLElement>('[role="checkbox"]')!);
    silent();
    await type(input(labels.rightsNotes!), 'Written on the way out');
    await leaveAndReturn('rights');
    says(labels.rightsNotes!, notSaved);
    expect(view!.container.textContent).toContain(`${notSaved} ${kept}`);
    await press(getExposed(view!.container, labels.saveProgress!));
    await settle();
    silent();
    await type(input(labels.rightsNotes!), 'Other words');
    await type(input(labels.rightsNotes!), 'Saved note');
    silent();

    await leaveAndReturn('accommodations');
    await type(input(labels.accDesc!), 'A later start');
    await leaveAndReturn('accommodations');
    says(labels.accDesc!, unsent);
    // Nobody knows whether this one arrived, so it is not called unsent.
    adapter.createAccommodation.mockRejectedValueOnce(new TypeError('Network request failed'));
    await press(getExposed(view!.container, labels.submitAcc!));
    await settle();
    expect(input(labels.accDesc!).value).toBe('A later start');
    silent();

    const forms: [string, string, string][] = [['hr', labels.hrNote!, notSaved], ['hr', labels.hrDirNotes!, notSaved], ['onboarding', labels.onbTitle!, notSaved],
      ['mentorship', labels.goal!, notSaved], ['mentorship', labels.mentNote!, notSaved], ['mentorship', labels.outcome!, notSaved], ['handoffs', labels.handoffNote!, unsent]];
    for (const [tab, label, words] of forms) {
      // Coordinators start handoffs.
      if (tab === 'handoffs') { app.role = 'coordinator'; app.roles = ['coordinator']; }
      clearHeldDrafts();
      await leaveAndReturn(tab);
      silent();
      await type(input(label), 'Kept words');
      await leaveAndReturn(tab);
      says(label, words);
    }
  });

  // Record 16060: where the typed field itself was changed elsewhere, the member is asked first.
  it.each([['the ticks', false], ['the notes too', true]])('keeps typed words and follows the saved row in the fields nobody touched, when %s changed while the person was away', async (_what, notesToo) => {
    await openSupport('rights');
    await type(input(labels.rightsNotes!), 'Typed after the alert');
    await view!.unmount();
    view = null;
    const changed = workspace();
    if (notesToo) changed.emergencyChecklists[0]!.notes = 'Saved from another phone';
    changed.emergencyChecklists[0]!.completedSteps = [0, 1];
    adapter.load.mockResolvedValue(changed);
    view = await render(h(MemberSupportScreen, {}));
    await settle();
    await press(view.container.querySelector<HTMLElement>('[data-testid="member-support-tab-rights"]')!);
    await settle();
    const save = () => exposedNames(view!.container).includes(labels.saveProgress!);
    expect(save()).toBe(!notesToo);
    if (notesToo) {
      expect(input(labels.rightsNotes!).value).toBe('Saved from another phone');
      await press(getExposed(view.container, /^(Go on with what I typed|Seguir con lo que escribí)$/));
    }
    expect(input(labels.rightsNotes!).value).toBe('Typed after the alert');
    await press(getExposed(view.container, labels.saveProgress!));
    await settle();
    expect(adapter.saveEmergencyChecklist).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ completedSteps: notesToo ? [0] : [0, 1], notes: 'Typed after the alert' }));
  });

  it('does not put back an HR phone number somebody else changed while a typed directory note waited', async () => {
    await openSupport('hr');
    await type(input(labels.hrDirNotes!), 'Ask for the night desk');
    await view!.unmount();
    view = null;
    const changed = workspace();
    changed.hrDirectory.phone = '555-0199';
    adapter.load.mockResolvedValue(changed);
    view = await render(h(MemberSupportScreen, {}));
    await settle();
    await press(view.container.querySelector<HTMLElement>('[data-testid="member-support-tab-hr"]')!);
    await settle();
    expect(input(labels.hrDirNotes!).value).toBe('Ask for the night desk');
    await press(getExposed(view.container, labels.saveDir!));
    await settle();
    expect(adapter.saveHrDirectory).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ phone: '555-0199', notes: 'Ask for the night desk' }));
  });

  it('retains accommodation description and staff change note across leave/return and clears after save or revert', async () => {
    await openSupport('accommodations');
    await type(input(labels.accDesc!), 'Need ergonomic chair');
    await type(input(labels.accStaffNote!), 'Checking with supervisor');
    await leaveAndReturn('accommodations');
    expect(input(labels.accDesc!).value).toBe('Need ergonomic chair');
    expect(input(labels.accStaffNote!).value).toBe('Checking with supervisor');

    // Failed submit keeps text and survives leaving.
    adapter.createAccommodation.mockRejectedValueOnce({ code: '42501', message: 'denied' });
    await press(getExposed(view!.container, labels.submitAcc!));
    await settle();
    expect(input(labels.accDesc!).value).toBe('Need ergonomic chair');
    await leaveAndReturn('accommodations');
    expect(input(labels.accDesc!).value).toBe('Need ergonomic chair');

    // Successful submit clears the draft.
    await press(getExposed(view!.container, labels.submitAcc!));
    await settle();
    await leaveAndReturn('accommodations');
    expect(input(labels.accDesc!).value).toBe('');

    // Staff note typed back to initial value clears draft.
    await type(input(labels.accStaffNote!), 'Initial staff note');
    await leaveAndReturn('accommodations');
    expect(input(labels.accStaffNote!).value).toBe('Initial staff note');
  });

  it('retains HR contact, HR directory, onboarding step, mentorship goal/note/outcome, and handoff note across leave/return', async () => {
    await openSupport('hr');
    await type(input(labels.hrPurpose!), 'Schedule adjustment');
    await type(input(labels.hrNote!), 'Spoke with HR about shift swap');
    await type(input(labels.hrDirNotes!), 'Updated extension 442');
    await leaveAndReturn('hr');
    expect(input(labels.hrPurpose!).value).toBe('Schedule adjustment');
    expect(input(labels.hrNote!).value).toBe('Spoke with HR about shift swap');
    expect(input(labels.hrDirNotes!).value).toBe('Updated extension 442');

    // Onboarding step
    await press(view!.container.querySelector<HTMLElement>('[data-testid="member-support-tab-onboarding"]')!);
    await settle();
    await type(input(labels.onbTitle!), 'Review safety rules');
    await type(input(labels.onbDesc!), 'Walk the floor with safety rep');
    await leaveAndReturn('onboarding');
    expect(input(labels.onbTitle!).value).toBe('Review safety rules');
    expect(input(labels.onbDesc!).value).toBe('Walk the floor with safety rep');

    // Mentorship goal, note, outcome
    await press(view!.container.querySelector<HTMLElement>('[data-testid="member-support-tab-mentorship"]')!);
    await settle();
    await type(input(labels.goal!), 'Shadow an issue meeting');
    await type(input(labels.mentNote!), 'Checked in after shift');
    await type(input(labels.outcome!), 'Ready to represent unit');
    await leaveAndReturn('mentorship');
    expect(input(labels.goal!).value).toBe('Shadow an issue meeting');
    expect(input(labels.mentNote!).value).toBe('Checked in after shift');
    expect(input(labels.outcome!).value).toBe('Ready to represent unit');

    // Saving goal clears only goal, keeping note and outcome intact.
    await press(getExposed(view!.container, labels.addGoal!));
    await settle();
    await leaveAndReturn('mentorship');
    expect(input(labels.goal!).value).toBe('');
    expect(input(labels.mentNote!).value).toBe('Checked in after shift');
    expect(input(labels.outcome!).value).toBe('Ready to represent unit');

    // Handoff note (coordinator initiates handoffs)
    await view!.unmount();
    view = null;
    app.role = 'coordinator';
    app.roles = ['coordinator'];
    await openSupport('handoffs');
    await type(input(labels.handoffNote!), 'Worker prefers evening calls');
    await leaveAndReturn('handoffs');
    expect(input(labels.handoffNote!).value).toBe('Worker prefers evening calls');

    // Typed back to empty clears handoff note.
    await type(input(labels.handoffNote!), '');
    await leaveAndReturn('handoffs');
    expect(input(labels.handoffNote!).value).toBe('');
  });

  it('EmergencyPanel keeps typed notes when switching scenarios after a lost answer (idempotent save)', async () => {
    await openSupport('rights');
    await type(input(labels.rightsNotes!), 'Unconfirmed emergency note');
    adapter.saveEmergencyChecklist.mockRejectedValueOnce(new TypeError('Network request failed'));
    await press(getExposed(view!.container, labels.saveProgress!));
    await settle();
    expect(input(labels.rightsNotes!).value).toBe('Unconfirmed emergency note');

    // Switching scenarios without leaving keeps the typed emergency notes instead of dropping them silently.
    const radios = [...view!.container.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(radios.length).toBeGreaterThanOrEqual(2);
    await press(radios[1]!);
    await settle();
    await press(radios[0]!);
    await settle();
    expect(input(labels.rightsNotes!).value).toBe('Unconfirmed emergency note');
  });
});

describe('Worker support cross-actor, org, campaign, hat and sign-out isolation (#16353)', () => {
  it.each<['sign-out' | 'person' | 'organization' | 'chapter' | 'hat']>([
    ['sign-out'],
    ['person'],
    ['organization'],
    ['chapter'],
    ['hat'],
  ])('clears typed drafts on %s switch so they never leak across scopes or return after switching back', async (boundary) => {
    await openSupport('rights');
    await type(input('Private incident notes'), 'Confidential draft');
    await press(view!.container.querySelector<HTMLElement>('[data-testid="member-support-tab-accommodations"]')!);
    await settle();
    await type(input('Requested accommodation'), 'Private request draft');

    await view!.unmount();
    view = null;

    if (boundary === 'sign-out') {
      clearHeldDrafts();
    } else if (boundary === 'person') {
      app.person = 'steward-2';
    } else if (boundary === 'organization') {
      app.organization = 'org-2';
    } else if (boundary === 'chapter') {
      app.chapter = 'chapter-2';
    } else if (boundary === 'hat') {
      app.role = null;
      app.roles = [];
    }

    await openSupport('rights');
    expect(input('Private incident notes').value).toBe('Saved note');
    await press(view!.container.querySelector<HTMLElement>('[data-testid="member-support-tab-accommodations"]')!);
    await settle();
    expect(input('Requested accommodation').value).toBe('');

    // Switching back to the original actor/org/chapter/hat must stay clean (cleared, not hidden).
    await view!.unmount();
    view = null;
    Object.assign(app, {
      person: 'steward-1',
      organization: 'org-1',
      chapter: 'chapter-1',
      role: 'steward',
      roles: ['steward', 'coordinator'],
    });
    await openSupport('rights');
    expect(input('Private incident notes').value).toBe('Saved note');
    await press(view!.container.querySelector<HTMLElement>('[data-testid="member-support-tab-accommodations"]')!);
    await settle();
    expect(input('Requested accommodation').value).toBe('');
  });
});
