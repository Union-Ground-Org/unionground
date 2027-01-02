// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { Alert } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keyboard, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { blurField, focusField, keyboardActionDock, keyboardReveal, lastRevealedBlock, lastRevealTarget, liftLeavesCovered, resetKeyboardReveal } from '../testing/keyboardRevealStandIn';
import { nativeUiText, type NativeUiKey } from '../lib/nativeUiCopy';
import { queueAccessibilityAnnouncement } from '../lib/announce';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { ALERT_EARLIER_OPEN, ALERT_EARLIER_RESOLVED, ALERT_NOT_ARRIVED, ALERT_NOT_CONFIRMED, ALERT_REACHED_NOBODY, ALERT_SENT_UNSHOWN } from './memberSupportNotice';

// UX-UNIONGROUND-NATIVE-PHONE-FORMS-KEYBOARD-COVERS-ACTION-UNDER-FIELD-20261130
// (record 11071): iOS lifts only a focused field above the keyboard. In Member
// support the private incident notes lift Save progress and the steward alert,
// and the accommodation request lifts Submit request; each limit line sits
// above its field, read before typing.
const app = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es', person: 'steward-1', organization: 'org-1', role: 'steward', organizationRoles: ['steward', 'coordinator'],
}));
const adapter = vi.hoisted(() => ({
  load: vi.fn<() => Promise<unknown>>(),
  initiateHandoff: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  acknowledgeHandoff: vi.fn<(actor: unknown, id: string) => Promise<unknown>>(),
  declineHandoff: vi.fn<(actor: unknown, id: string) => Promise<unknown>>(),
  listHandoffs: vi.fn<(actor: unknown, filters?: unknown) => Promise<unknown>>(),
  searchHandoffMembers: vi.fn<() => Promise<unknown>>(),
  searchHandoffStewards: vi.fn<() => Promise<unknown>>(),
  recordHrContact: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  saveHrDirectory: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  saveOnboardingStep: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  loadOnboardingOversight: vi.fn<() => Promise<unknown>>().mockResolvedValue({ state: 'unavailable' }),
  alertEmergencySteward: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  resolveEmergencyChecklist: vi.fn<(actor: unknown, id: string) => Promise<unknown>>(),
  saveEmergencyChecklist: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
  createAccommodation: vi.fn<(actor: unknown, input: unknown) => Promise<unknown>>(),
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
vi.mock('react-native', async () => (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/ui', async () => {
  const ui = (await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen;
  return { ...ui, StateMessage: (props: Parameters<typeof ui.StateMessage>[0] & { action?: ReactNode }) =>
    h('div', { 'aria-live': 'polite' }, h(ui.StateMessage, props), props.action) };
});
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/announce', () => ({ queueAccessibilityAnnouncement: vi.fn(() => () => undefined), useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://portal.example.test' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: pushRoute }) }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), warning: vi.fn(), select: vi.fn() } }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
    mode: 'authenticated', memberLanguage: app.language, session: { user: { id: app.person } },
    dashboard: { member: { id: app.person, chapterID: 'chapter-1' } }, organizationID: app.organization, chosenStaffRole: app.role,
    chapterMemberships: [{ chapterID: 'chapter-1', selected: true }], authorizedRoles: app.organizationRoles,
    organizationRoles: app.organizationRoles, chapterRoles: ['steward', 'coordinator'],
  }) };
});
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ ...stubSessionWriter(() => null, app.person), check: writeProof }), getSupabaseClient: () => null }));

import { HrPanel, MemberSupportScreen } from './MemberSupportScreen';

let view: Rendered | null = null;
beforeEach(() => resetKeyboardReveal());
afterEach(async () => {
  await view?.unmount();
  view = null;
  clearHeldDrafts();
  vi.restoreAllMocks();
  Object.assign(app, { language: 'en', person: 'steward-1', organization: 'org-1', role: 'steward', organizationRoles: ['steward', 'coordinator'] });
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

function expectSingleDockedRefusal(container: HTMLElement, dock: HTMLElement, reason: string) {
  // Count hidden copies too: a mounted native Notice queues its own announcement.
  const copies = [...container.querySelectorAll('*')].filter((node) => node.children.length === 0 && node.textContent === reason);
  expect(copies).toHaveLength(1);
  expect(dock.contains(copies[0]!)).toBe(true);
}

describe.each<'ios' | 'android'>(['ios', 'android'])('other Worker support forms on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('docks every remaining text-based action in %s', async (language) => {
    app.language = language;
    app.organizationRoles = ['steward'];
    setPlatform(platform);
    const t = nativeUiText(language);
    adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
    adapter.load.mockReset().mockResolvedValue({
      ...model,
      accommodations: [{ id: 'request-a', memberLabel: 'Avery Lake', memberUserId: 'member-7', requestType: 'schedule',
        status: 'submitted', canReview: true, description: 'Alternate shift', staffNote: '', submittedAt: null }],
      mentorshipPairs: [{ id: 'pair-a', mentorLabel: 'Robin Lee', menteeLabel: 'Avery Lake', status: 'active',
        startedOn: null, outcome: '', goals: [], notes: [] }],
    });
    const { container } = view = await render(h(MemberSupportScreen, {}));
    for (const [tab, fields] of [
      [t('Accommodations'), [[t('Accommodation staff note'), t('Review')]]],
      [language === 'es' ? t('memberSupport.tabs.onboarding') : t('Onboarding'), [
        [t('Onboarding step title'), t('Add onboarding step')], [t('Onboarding step description'), t('Add onboarding step')],
        [t('Onboarding step position'), t('Add onboarding step')],
      ]],
      [t('Mentorship'), [
        [t('New goal for {name}', { name: 'Avery Lake' }), t('Add goal')],
        [t('New note for {name}', { name: 'Avery Lake' }), t('Add note')],
        [t('Outcome for {name}', { name: 'Avery Lake' }), t('Complete pairing')],
      ]],
      [t('Handoffs'), [[t('Search workers for handoff'), t('Search workers')],
        [t('Search receiving committee members'), t('Search receiving committee members')], [t('Handoff note'), t('Send handoff')]]],
    ] satisfies [string, [string, string][]][]) {
      await press(getExposed(container, tab));
      for (const [label, action] of fields) {
        const input = container.querySelector<HTMLElement>(`input[aria-label="${label}"], textarea[aria-label="${label}"]`);
        expect(input, label).not.toBeNull();
        await focusField(input!);
        expect(lastRevealedBlock().querySelector(`[role="button"][aria-label="${action}"]`), label).not.toBeNull();
        await liftLeavesCovered();
        expect(getExposed(keyboardActionDock(container)!, action)).toBeTruthy();
        await blurField(input!);
      }
    }
  });
});

// #15694 (#15698): a sent handoff clears its member and
// Steward, so words added to the note meanwhile could reach the next Steward.
it('holds the handoff note while it is being sent, keeps everything when that fails, and starts the next handoff empty', async () => {
  app.organizationRoles = ['steward'];
  adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
  adapter.load.mockReset().mockResolvedValue(model);
  adapter.searchHandoffMembers.mockReset().mockResolvedValue([{ userId: 'member-7', displayName: 'Avery Lake' }]);
  adapter.searchHandoffStewards.mockReset().mockResolvedValue([{ userId: 'steward-2', displayName: 'Robin Lee' }]);
  let refuse!: () => void;
  adapter.initiateHandoff.mockReset().mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = () => reject(new Error('offline')); }));
  const { container } = view = await render(h(MemberSupportScreen, {}));
  const field = (label: string) => container.querySelector<HTMLInputElement>(`input[aria-label="${label}"], textarea[aria-label="${label}"]`)!;
  const button = (label: string) => container.querySelector(`[role="button"][aria-label="${label}"]`)!;
  await press(getExposed(container, 'Handoffs'));
  await type(field('Search workers for handoff'), 'Avery');
  await press(button('Search workers'));
  await press([...container.querySelectorAll('[role="radio"]')].find((item) => item.textContent?.includes('Avery Lake'))!);
  await type(field('Search receiving committee members'), 'Robin');
  await press(button('Search receiving committee members'));
  await press([...container.querySelectorAll('[role="radio"]')].find((item) => item.textContent?.includes('Robin Lee'))!);
  await type(field('Handoff note'), 'Shift change on Monday');
  await press(button('Send handoff'));
  expect(adapter.initiateHandoff.mock.lastCall?.[1]).toEqual({ memberUserId: 'member-7', toStewardId: 'steward-2', note: 'Shift change on Monday' });
  expect([field('Handoff note').disabled, field('Handoff note').value]).toEqual([true, 'Shift change on Monday']);
  refuse();
  await press(document.body);
  await press(document.body);
  expect([field('Handoff note').disabled, field('Handoff note').value]).toEqual([false, 'Shift change on Monday']);
  const chosen = () => [...container.querySelectorAll('[role="radio"][aria-checked="true"], [role="radio"][aria-selected="true"]')]
    .map((item) => item.textContent).filter((name) => /Avery Lake|Robin Lee/.test(name ?? ''));
  expect(chosen()).toHaveLength(2);

  adapter.initiateHandoff.mockResolvedValueOnce({});
  await press(button('Send handoff'));
  await press(document.body);
  await press(document.body);
  expect(adapter.initiateHandoff).toHaveBeenCalledTimes(2);
  expect([field('Handoff note').disabled, field('Handoff note').value]).toEqual([false, '']);
  expect(chosen()).toEqual([]);
});

describe.each<'ios' | 'android'>(['ios', 'android'])('HR forms above the keyboard on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('lifts each directory field with Save HR directory and docks its refusal in %s', async (language) => {
    app.language = language;
    setPlatform(platform);
    adapter.load.mockReset().mockResolvedValue(model);
    adapter.saveHrDirectory.mockReset().mockRejectedValue({ code: '', message: 'TypeError: Network request failed' });
    view = await render(h(MemberSupportScreen, {}));
    const { container } = view;
    const t = nativeUiText(language);
    await press(getExposed(container, t('HR contact')));
    const name = getExposed(container, t('HR contact name'));
    await type(name, 'Workplace HR');
    const fields: NativeUiKey[] = ['HR contact name', 'HR contact email', 'HR contact phone', 'HR contact hours'];
    for (const key of fields) {
      const field = getExposed(container, t(key));
      await focusField(field);
      expect(lastRevealedBlock().contains(field)).toBe(true);
      expect(lastRevealedBlock().contains(getExposed(container, t('Save HR directory')))).toBe(true);
      await blurField(field);
    }
    await focusField(name);
    await liftLeavesCovered();
    const dock = keyboardActionDock(container)!;
    await press(getExposed(dock, t('Save HR directory')));
    expect(adapter.saveHrDirectory).toHaveBeenCalledOnce();
    expect(adapter.saveHrDirectory.mock.lastCall?.[1]).toMatchObject({ name: 'Workplace HR' });
    expectSingleDockedRefusal(container, dock, t('Check your connection. We couldn’t confirm this change.'));
    expect((name as HTMLInputElement).value).toBe('Workplace HR');
  });

  it.each<'en' | 'es'>(['en', 'es'])('lifts each contact field with Save contact and docks its refusal in %s', async (language) => {
    app.language = language;
    app.role = 'member';
    app.organizationRoles = [];
    setPlatform(platform);
    adapter.load.mockReset().mockResolvedValue({ ...memberModel });
    adapter.recordHrContact.mockReset().mockRejectedValue({ code: '', message: 'TypeError: Network request failed' });
    view = await render(h(MemberSupportScreen, {}));
    const { container } = view;
    const t = nativeUiText(language);
    await press(getExposed(container, t('HR contact')));
    const followUp = [...container.querySelectorAll('[role="radio"]')].find((item) => item.textContent === t('Follow-up due'));
    expect(followUp).toBeDefined();
    await press(followUp!);
    const purpose = getExposed(container, t('Contact purpose'));
    const date = getExposed(container, t('Follow-up date'));
    await type(purpose, 'Confirm schedule');
    const fields: NativeUiKey[] = ['Contact purpose', 'Follow-up date', 'Contact note'];
    for (const key of fields) {
      const field = getExposed(container, t(key));
      await focusField(field);
      expect(lastRevealedBlock().contains(field)).toBe(true);
      expect(lastRevealedBlock().contains(getExposed(container, t('Save contact')))).toBe(true);
      await blurField(field);
    }
    await focusField(date);
    await liftLeavesCovered();
    const dock = keyboardActionDock(container)!;
    expect(dock.textContent).toContain(t('Enter the follow-up date as YYYY-MM-DD.'));
    expect(adapter.recordHrContact).not.toHaveBeenCalled();
    await type(date, '2026-12-02');
    await press(getExposed(dock, t('Save contact')));
    expect(adapter.recordHrContact).toHaveBeenCalledOnce();
    expect(adapter.recordHrContact.mock.lastCall?.[1]).toMatchObject({ purpose: 'Confirm schedule', followUpOn: '2026-12-02' });
    expectSingleDockedRefusal(container, dock, t('Check your connection. We couldn’t confirm this change.'));
    expect((purpose as HTMLInputElement).value).toBe('Confirm schedule');
  });

  it.each<'en' | 'es'>(['en', 'es'])('explains why the in-page Save contact waits for a refresh in %s', async (language) => {
    app.language = language;
    setPlatform(platform);
    adapter.load.mockReset().mockResolvedValue(model);
    adapter.saveHrDirectory.mockReset().mockResolvedValue({});
    adapter.recordHrContact.mockReset();
    view = await render(h(MemberSupportScreen, {}));
    const { container } = view;
    const t = nativeUiText(language);
    await press(getExposed(container, t('HR contact')));
    // Something has to be saved: with nothing to send there is nothing to refresh.
    await type(getExposed(container, t('HR contact name')) as HTMLInputElement, 'Pat HR');
    writeProof.mockResolvedValue('unavailable');
    await press(getExposed(container, t('Save HR directory')));
    expect(getExposed(container, t('Refresh'))).toBeTruthy();

    const reason = t('The change was saved. Reopen this screen to see it.');
    const saveContact = getExposed(container, t('Save contact'));
    expect(saveContact.getAttribute('aria-disabled')).toBe('true');
    expect(saveContact.getAttribute('aria-description')).toBe(reason);
    await press(saveContact);
    expect(adapter.recordHrContact).not.toHaveBeenCalled();

    await focusField(getExposed(container, t('Contact purpose')));
    await liftLeavesCovered();
    const dock = keyboardActionDock(container)!;
    expect(dock.textContent).toContain(reason);
  });
});


// The limit line is read before the field and is not part of the lifted block.
function limitLineAbove(container: HTMLElement, block: HTMLElement, field: HTMLElement, line: string) {
  const node = Array.from(container.querySelectorAll('*')).find((element) => element.children.length === 0 && element.textContent === line);
  expect(node).toBeTruthy();
  expect(block.contains(node!)).toBe(false);
  expect(node!.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

describe.each<'ios' | 'android'>(['ios', 'android'])('Worker support keeps its buttons above the keyboard on %s', (platform) => {
  it.each<{ language: 'en' | 'es'; limit: string }>([
    { language: 'en', limit: 'Up to 4000 characters. Pasted text beyond the limit is cut.' },
    { language: 'es', limit: 'Hasta 4000 caracteres. Si pegas más, se recorta lo que sobra.' },
  ])('lifts the incident notes with Save progress and the committee member alert in $language', async ({ language, limit }) => {
    app.language = language;
    app.role = 'member';
    app.organizationRoles = [];
    setPlatform(platform);
    adapter.load.mockReset().mockResolvedValue({ ...memberModel });
    view = await render(h(MemberSupportScreen, {}));
    const { container } = view;
    const t = nativeUiText(language);
    const notes = getExposed(container, t('Private incident notes'));
    await focusField(notes);
    const block = lastRevealedBlock();
    const target = lastRevealTarget();
    expect(block.contains(notes)).toBe(true);
    expect(block.contains(getExposed(container, t('Save progress')))).toBe(true);
    expect(block.contains(getExposed(container, t('Alert a committee member now')))).toBe(true);
    limitLineAbove(container, block, notes, limit);
    await blurField(notes);
    expect(keyboardReveal.release).toHaveBeenCalledExactlyOnceWith(target);
    // Lifting only scrolls: nothing was saved.
    expect(adapter.saveEmergencyChecklist).not.toHaveBeenCalled();
  });

  it.each<{ language: 'en' | 'es'; tab: string; label: string; submit: string; limit: string }>([
    { language: 'en', tab: 'Accommodations', label: 'Requested accommodation', submit: 'Submit request', limit: 'Up to 4000 characters. Pasted text beyond the limit is cut.' },
    { language: 'es', tab: 'Adaptaciones', label: 'Adaptación solicitada', submit: nativeUiText('es')('Submit request'), limit: 'Hasta 4000 caracteres. Si pegas más, se recorta lo que sobra.' },
  ])('lifts the accommodation request with Submit request in $language', async ({ language, tab, label, submit, limit }) => {
    app.language = language;
    setPlatform(platform);
    adapter.load.mockReset().mockResolvedValue({ ...memberModel });
    adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
    view = await render(h(MemberSupportScreen, {}));
    const { container } = view;
    await press(getExposed(container, tab));
    const description = getExposed(container, label);
    await focusField(description);
    const block = lastRevealedBlock();
    const target = lastRevealTarget();
    expect(block.contains(description)).toBe(true);
    expect(block.contains(getExposed(container, submit))).toBe(true);
    limitLineAbove(container, block, description, limit);
    await blurField(description);
    expect(keyboardReveal.release).toHaveBeenCalledExactlyOnceWith(target);
    expect(adapter.createAccommodation).not.toHaveBeenCalled();
  });
});

// UX-UNIONGROUND-NATIVE-LARGEST-TEXT-SHORT-IPHONE-ACTION-STAYS-UNDER-KEYBOARD-20261130
// (#11092): at the largest text on a short iPhone the notes,
// their near-limit counter and three stacked actions cannot all clear the
// keyboard. When the page reports that, the actions dock on the keyboard; the
// geometry of that case runs in src/components/keyboardActionDock.test.tsx.
describe.each<'ios' | 'android'>(['ios', 'android'])('Worker support docks its actions on the keyboard on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('docks Save progress, the alert and Mark alert resolved for notes with an open alert in %s', async (language) => {
    app.language = language;
    app.role = 'member';
    app.organizationRoles = [];
    setPlatform(platform);
    adapter.load.mockReset().mockResolvedValue({ ...memberModel, emergencyChecklists: [
      { id: 'mine', memberUserId: 'steward-1', scenario: 'disciplinary_meeting', status: 'alerted', completedSteps: [0], notes: 'a'.repeat(3900), alertedAt: null },
    ] });
    adapter.saveEmergencyChecklist.mockReset().mockResolvedValue({});
    view = await render(h(MemberSupportScreen, {}));
    const { container } = view;
    const t = nativeUiText(language);
    const notes = getExposed(container, t('Private incident notes'));
    await focusField(notes);
    expect(keyboardActionDock(container)).toBeNull();
    await liftLeavesCovered();
    const dock = keyboardActionDock(container)!;
    expect(getExposed(dock, t('Save progress'))).toBeTruthy();
    expect(getExposed(dock, t('Committee alerted'))).toBeTruthy();
    expect(getExposed(dock, t('Mark alert resolved'))).toBeTruthy();
    // Each action is announced once: the page's own copies are hidden.
    expect(container.querySelectorAll(`[aria-label="${t('Save progress')}"]`)).toHaveLength(2);
    expect([...container.querySelectorAll(`[aria-label="${t('Save progress')}"]`)].filter((node) => !node.closest('[aria-hidden="true"]'))).toHaveLength(1);
    // The docked Save works, without closing the keyboard first.
    await press(getExposed(dock, t('Save progress')));
    expect(adapter.saveEmergencyChecklist).toHaveBeenCalledOnce();
    await blurField(notes);
    expect(keyboardActionDock(container)).toBeNull();
  });

  it('docks Submit request for a long accommodation request', async () => {
    app.language = 'en';
    setPlatform(platform);
    adapter.load.mockReset().mockResolvedValue({ ...memberModel });
    adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
    view = await render(h(MemberSupportScreen, {}));
    const { container } = view;
    await press(getExposed(container, 'Accommodations'));
    const description = getExposed(container, 'Requested accommodation');
    await focusField(description);
    await liftLeavesCovered();
    expect(getExposed(keyboardActionDock(container)!, 'Submit request')).toBeTruthy();
    await blurField(description);
    expect(keyboardActionDock(container)).toBeNull();
  });

  it.each<{ language: 'en' | 'es'; reason: string }>([
    { language: 'en', reason: 'Check your connection. We couldn’t confirm this change.' },
    { language: 'es', reason: 'Revisa tu conexión. No pudimos confirmar este cambio.' },
  ])('keeps an accommodation submission refusal with its form in $language', async ({ language, reason }) => {
    app.language = language;
    setPlatform(platform);
    const t = nativeUiText(language);
    const announced = vi.mocked(queueAccessibilityAnnouncement);
    announced.mockClear();
    adapter.load.mockReset().mockResolvedValue({
      ...model,
      accommodations: [{ id: 'request-a', memberLabel: 'Avery Lake', memberUserId: 'member-7', requestType: 'schedule',
        status: 'submitted', canReview: true, description: 'Alternate shift', staffNote: '', submittedAt: null }],
    });
    adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
    adapter.createAccommodation.mockReset().mockRejectedValue({ code: '', message: 'TypeError: Network request failed' });
    const { container } = view = await render(h(MemberSupportScreen, {}));
    await press(getExposed(container, t('Accommodations')));
    const description = getExposed(container, t('Requested accommodation')) as HTMLTextAreaElement;
    const draft = 'Move the start of my shift.';
    await type(description, draft);
    await focusField(description);
    const form = lastRevealedBlock();
    await liftLeavesCovered();
    let dock = keyboardActionDock(container)!;
    await press(getExposed(dock, t('Submit request')));
    expect(adapter.createAccommodation).toHaveBeenCalledWith(expect.anything(), { requestType: 'schedule', description: draft });
    expect(description.value).toBe(draft);
    expectSingleDockedRefusal(container, dock, reason);

    await blurField(description);
    expect(keyboardActionDock(container)).toBeNull();
    expect(form.contains(getExposed(container, t('Submit request')))).toBe(true);
    expectSingleDockedRefusal(container, form, reason);

    await focusField(getExposed(container, t('Accommodation staff note')));
    await liftLeavesCovered();
    dock = keyboardActionDock(container)!;
    expect(getExposed(dock, t('Review'))).toBeTruthy();
    expect(dock.textContent).not.toContain(reason);
    expectSingleDockedRefusal(container, form, reason);
    expect(announced.mock.calls.filter(([message]) => message === reason)).toHaveLength(1);
  });
});

// #11098: a save from the dock that is refused shows its reason with
// the docked actions, not under the dock in the page.
describe.each<'ios' | 'android'>(['ios', 'android'])('Worker support keeps a save refusal with the docked actions on %s', (platform) => {
  it.each<{ language: 'en' | 'es'; reason: string }>([
    { language: 'en', reason: 'Check your connection. We couldn’t confirm this change.' },
    { language: 'es', reason: 'Revisa tu conexión. No pudimos confirmar este cambio.' },
  ])('shows the refusal in the dock in $language', async ({ language, reason }) => {
    app.language = language;
    app.role = 'member';
    app.organizationRoles = [];
    setPlatform(platform);
    adapter.load.mockReset().mockResolvedValue({ ...memberModel });
    adapter.saveEmergencyChecklist.mockReset().mockRejectedValue({ code: '', message: 'TypeError: Network request failed' });
    view = await render(h(MemberSupportScreen, {}));
    const { container } = view;
    const t = nativeUiText(language);
    const notes = getExposed(container, t('Private incident notes'));
    await focusField(notes);
    await liftLeavesCovered();
    await press(getExposed(keyboardActionDock(container)!, t('Save progress')));
    const dock = keyboardActionDock(container)!;
    expect(dock.textContent).toContain(reason);
    // Its page copy is hidden while docked: the reason is announced once.
    const copies = [...container.querySelectorAll('*')].filter((node) => node.children.length === 0 && node.textContent === reason);
    expect(copies.filter((node) => !node.closest('[aria-hidden="true"]'))).toHaveLength(1);
    await blurField(notes);
    expect(keyboardActionDock(container)).toBeNull();
    expect(container.textContent).toContain(reason);
  });
});

// Record 16179: without a connection "Alert a Steward now" failed in silence;
// the only sign was a general line two screens up.
describe.each<'ios' | 'android'>(['ios', 'android'])('a failed alert to a committee member on %s', (platform) => {
  const lost = { code: '', message: 'TypeError: Network request failed' };
  const saved = { id: 'mine', memberUserId: 'steward-1', scenario: 'disciplinary_meeting', status: 'draft', completedSteps: [1], notes: 'Saved before.', alertedAt: null as string | null, stewardsNotified: null as number | null };
  const announced = vi.mocked(queueAccessibilityAnnouncement);
  const workspace = (own: (typeof saved & { attemptId?: string }) | null) => ({ ...memberModel, emergencyChecklists: own ? [{ ...own, completedSteps: [...own.completedSteps] }] : [] });
  const shown = (container: HTMLElement, words: string) => [...container.querySelectorAll('*')]
    .filter((node) => node.children.length === 0 && node.textContent === words && !node.closest('[aria-hidden="true"]'));
  const sendAlert = async (container: HTMLElement, name: string) => {
    const dialog = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    await press(getExposed(container, name));
    const send = dialog.mock.calls[0]?.[2]?.find((button) => button.style === 'destructive');
    await act(async () => { send?.onPress?.(); });
    dialog.mockRestore();
  };
  const open = async (language: 'en' | 'es' = 'en') => {
    app.language = language;
    app.role = 'member';
    app.organizationRoles = [];
    setPlatform(platform);
    announced.mockClear();
    adapter.alertEmergencySteward.mockReset().mockRejectedValue(lost);
    adapter.resolveEmergencyChecklist.mockReset().mockRejectedValue(lost);
    view = await render(h(MemberSupportScreen, {}));
    return { container: view.container, t: nativeUiText(language) };
  };
  afterEach(() => { vi.useRealTimers(); });

  it.each<'en' | 'es'>(['en', 'es'])('says beside the button that a committee member may not have it, and reads it back on request in %s', async (language) => {
    vi.useFakeTimers();
    adapter.load.mockReset().mockResolvedValue(workspace(saved));
    const { container, t } = await open(language);
    await type(getExposed(container, t('Private incident notes')), 'They want an answer by 6 PM.');
    await sendAlert(container, t('Alert a committee member now'));

    const words = t(ALERT_NOT_CONFIRMED);
    expect(shown(container, words)).toHaveLength(1);
    // In the block of the button, and nowhere else on the page.
    const block = getExposed(container, t('Alert a committee member now')).closest('[data-reveal-block]')!;
    expect(block.contains(shown(container, words)[0]!)).toBe(true);
    expect(container.textContent).not.toContain(t('Check your connection. We couldn’t confirm this change.'));
    expect(announced.mock.calls.filter(([message]) => message === words)).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(keyboardReveal.bringIntoView).toHaveBeenCalled();

    // The read says it did not arrive: the typed notes stay, nothing is sent again.
    await press(getExposed(container, t('Check my alert')));
    expect(shown(container, t(ALERT_NOT_ARRIVED))).toHaveLength(1);
    expect(shown(container, words)).toHaveLength(0);
    expect((getExposed(container, t('Private incident notes')) as HTMLTextAreaElement).value).toBe('They want an answer by 6 PM.');
    expect(adapter.alertEmergencySteward).toHaveBeenCalledOnce();

    // The second one arrived although its answer was lost.
    await sendAlert(container, t('Alert a committee member now'));
    adapter.load.mockResolvedValue(workspace({ ...saved, status: 'alerted', notes: 'They want an answer by 6 PM.', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z' }));
    await press(getExposed(container, t('Check my alert')));
    expect(getExposed(container, t('Committee alerted'))).toBeTruthy();
    expect(shown(container, words)).toHaveLength(0);
    expect(container.textContent).toContain(t('Urgent committee member alert sent.'));
    expect(adapter.alertEmergencySteward).toHaveBeenCalledTimes(2);
  });

  it('knows an alert that a committee member has already resolved as arrived', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace({ ...saved, status: 'resolved', attemptId: 'd354fc9c-2bba-403e-9e48-4b61b7909fd3', alertedAt: '2026-12-01T12:00:00Z' }));
    const { container, t } = await open();
    await sendAlert(container, 'Alert a committee member now');
    await press(getExposed(container, 'Check my alert'));
    expect(shown(container, ALERT_NOT_ARRIVED)).toHaveLength(1);
    await sendAlert(container, 'Alert a committee member now');
    adapter.load.mockResolvedValue(workspace({ ...saved, status: 'resolved', completedSteps: [], notes: '', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z' }));
    await press(getExposed(container, 'Check my alert'));
    expect(shown(container, ALERT_NOT_ARRIVED)).toHaveLength(0);
    expect(container.textContent).toContain(t('Urgent committee member alert sent.'));
  });

  it('keeps the page, the notes and the words when the check gets no answer either', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    await type(getExposed(container, 'Private incident notes'), 'Room 4.');
    await sendAlert(container, 'Alert a committee member now');
    adapter.load.mockResolvedValue({ ...memberModel, state: 'error' });
    await press(getExposed(container, 'Check my alert'));
    expect(shown(container, ALERT_NOT_CONFIRMED)).toHaveLength(1);
    expect((getExposed(container, 'Private incident notes') as HTMLTextAreaElement).value).toBe('Room 4.');
    expect(getExposed(container, 'Alert a committee member now')).toBeTruthy();
    expect(announced.mock.calls.filter(([message]) => message === ALERT_NOT_CONFIRMED)).toHaveLength(2);
  });

  it('says that a refused alert was not sent, with nothing to check', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    adapter.alertEmergencySteward.mockRejectedValue({ code: '42501', message: 'permission denied' });
    await sendAlert(container, 'Alert a committee member now');
    expect(shown(container, 'Your alert was not sent. No committee member has been told. You don’t have access to send it here.')).toHaveLength(1);
    expect(container.querySelector('[aria-label="Check my alert"]')).toBeNull();
    adapter.alertEmergencySteward.mockRejectedValue({ code: '22023', message: 'emergency steward alert rate limited' });
    await sendAlert(container, 'Alert a committee member now');
    const block = getExposed(container, 'Alert a committee member now').closest('[data-reveal-block]')!;
    expect(block.textContent).toContain('Your alert was not sent. Committee alerts are limited to five an hour');
  });

  it('says that the alert was sent when only the page could not be read again', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    adapter.alertEmergencySteward.mockResolvedValue({ id: 'mine' });
    adapter.load.mockResolvedValue({ ...memberModel, state: 'error' });
    await sendAlert(container, 'Alert a committee member now');
    expect(shown(container, ALERT_SENT_UNSHOWN)).toHaveLength(1);
    expect(container.textContent).not.toContain('Nothing was changed.');
    adapter.load.mockResolvedValue(workspace({ ...saved, status: 'alerted', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z' }));
    await press(getExposed(container, 'Check my alert'));
    expect(getExposed(container, 'Committee alerted')).toBeTruthy();
    expect(shown(container, ALERT_SENT_UNSHOWN)).toHaveLength(0);
    // Nothing is left to refresh: the alert can be marked resolved at once.
    await press(getExposed(container, 'Mark alert resolved'));
    expect(adapter.resolveEmergencyChecklist).toHaveBeenCalledOnce();
    expect(adapter.alertEmergencySteward).toHaveBeenCalledOnce();
  });

  // Seen on a Pixel 10a, December 31, 2026: "Checklist progress saved." stood three drags above the button, and nothing said it.
  describe.each<'en' | 'es'>(['en', 'es'])('saved progress in %s', (language) => {
    const moves = () => keyboardReveal.bringIntoView.mock.calls.map(([target]) => (target as HTMLElement | null)?.textContent ?? '');
    const later = () => act(async () => { vi.advanceTimersByTime(600); });
    const t = nativeUiText(language);
    const told = t('Checklist progress saved.');
    const said = () => announced.mock.calls.filter(([words]) => words === told);
    const situation = (label: string, at: number) => (platform === 'android' ? `${t('Emergency scenario')}, ${label}, ${language === 'es' ? `${at} de 3` : `${at} of 3`}` : label);
    const first = () => press(getExposed(view!.container, situation(language === 'es' ? 'Reunión disciplinaria' : 'Disciplinary meeting', 1)));
    const third = () => press(getExposed(view!.container, situation(language === 'es' ? 'Trabajo inseguro' : 'Unsafe work', 3)));
    beforeEach(() => {
      vi.useFakeTimers();
      adapter.load.mockReset().mockResolvedValue(workspace(saved));
      adapter.saveEmergencyChecklist.mockReset().mockResolvedValue({});
    });

    it('is told under its button, comes into view once and is said once', async () => {
      const { container } = await open(language);
      await press(getExposed(container, t('Save progress')));
      const [answer, ...more] = shown(container, told);
      expect(more).toEqual([]);
      expect(getExposed(container, t('Save progress')).compareDocumentPosition(answer!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(answer!.closest('[aria-live]')).toBeNull();
      await later();
      expect(moves().length).toBeGreaterThan(0);
      expect(new Set(moves())).toEqual(new Set([told]));
      expect(said()).toHaveLength(1);
      // Looking at another situation and coming back does not move the page again.
      const before = moves().length;
      await third();
      await first();
      await later();
      expect(moves()).toHaveLength(before);
      expect(said()).toHaveLength(1);
      // A second save is a new answer.
      await press(getExposed(container, t('Save progress')));
      await later();
      expect(moves().length).toBeGreaterThan(before);
      expect(said()).toHaveLength(2);
      expect(adapter.saveEmergencyChecklist).toHaveBeenCalledTimes(2);
    });

    it('never moves the page while the keyboard is up, and stands above it', async () => {
      const { container } = await open(language);
      const notes = getExposed(container, t('Private incident notes'));
      await type(notes, 'They asked me to sign.');
      await focusField(notes);
      await liftLeavesCovered();
      vi.spyOn(Keyboard, 'isVisible').mockReturnValue(true);
      await press(getExposed(keyboardActionDock(container)!, t('Save progress')));
      await later();
      expect(moves()).toEqual([]);
      expect(keyboardActionDock(container)!.textContent).toContain(told);
      expect(said()).toHaveLength(1);
    });

    it('is told on the page when the worker has gone to another situation meanwhile', async () => {
      let answer!: () => void;
      adapter.saveEmergencyChecklist.mockImplementation(() => new Promise((resolve) => { answer = () => resolve({}); }));
      const { container } = await open(language);
      await press(getExposed(container, t('Save progress')));
      await third();
      expect(shown(container, told)).toEqual([]);
      await act(async () => { answer(); });
      await later();
      expect(shown(container, told)).toHaveLength(1);
      expect(said()).toHaveLength(1);
    });
  });

  // Seen on a Pixel: the answer stands at the top of the page, above the button at its foot.
  it.each<['en' | 'es', boolean]>([['en', false], ['en', true], ['es', false], ['es', true]])('brings the answer to a sent alert into view in %s (newer notes kept: %s)', async (language, newerKept) => {
    vi.useFakeTimers();
    const inSight = () => keyboardReveal.bringIntoView.mock.calls.map(([target]) => (target as HTMLElement | null)?.textContent ?? '');
    adapter.load.mockReset().mockResolvedValue(workspace(saved));
    const { container, t } = await open(language);
    adapter.alertEmergencySteward.mockResolvedValue({ id: 'mine', newerKept });
    adapter.load.mockResolvedValue(workspace({ ...saved, status: 'alerted', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z' }));
    await sendAlert(container, t('Alert a committee member now'));
    await act(async () => { vi.advanceTimersByTime(600); });
    const answer = t(newerKept
      ? 'Urgent committee member alert sent. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.'
      : 'Urgent committee member alert sent.');
    expect(inSight().at(-1)).toBe(answer);
  });

  it('shows the words and the check with the actions docked on the keyboard', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    const notes = getExposed(container, 'Private incident notes');
    await focusField(notes);
    await liftLeavesCovered();
    await sendAlert(keyboardActionDock(container)!, 'Alert a committee member now');
    const dock = keyboardActionDock(container)!;
    expect(shown(dock, ALERT_NOT_CONFIRMED)).toHaveLength(1);
    expect(shown(container, ALERT_NOT_CONFIRMED)).toHaveLength(1);
    expect(announced.mock.calls.filter(([message]) => message === ALERT_NOT_CONFIRMED)).toHaveLength(1);
    await blurField(notes);
    expect(shown(container, ALERT_NOT_CONFIRMED)).toHaveLength(1);
    expect(announced.mock.calls.filter(([message]) => message === ALERT_NOT_CONFIRMED)).toHaveLength(1);
  });

  it.each<'en' | 'es'>(['en', 'es'])('never calls an alert that told nobody sent, and lets it be sent again in %s', async (language) => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container, t } = await open(language);
    const nobody = { ...saved, scenario: 'disciplinary_meeting', status: 'alerted', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z', stewardsNotified: 0 };
    adapter.alertEmergencySteward.mockResolvedValue({ id: 'mine', status: 'alerted', stewardsNotified: 0 });
    adapter.load.mockResolvedValue(workspace(nobody));
    await sendAlert(container, t('Alert a committee member now'));
    expect(shown(container, t(ALERT_REACHED_NOBODY))).toHaveLength(1);
    expect(shown(container, t('No committee member notified'))).toHaveLength(1);
    expect(container.textContent).not.toContain(t('Urgent committee member alert sent.'));
    expect(container.textContent).not.toContain(t('Committee alerted'));
    expect(container.textContent).toContain(t('Read the script out loud and ask for a coworker to be present; the employer may say no. Reach an organizer or, if a union is already recognized, its representative. Your campaign Admin can name a committee member.'));
    expect(announced.mock.calls.filter(([message]) => message === t(ALERT_REACHED_NOBODY))).toHaveLength(1);

    // Sent again without an answer: the alert on the page is still the first one.
    adapter.alertEmergencySteward.mockRejectedValue(lost);
    await sendAlert(container, t('Alert a committee member now'));
    expect(shown(container, t(ALERT_NOT_CONFIRMED))).toHaveLength(1);
    expect(shown(container, t(ALERT_REACHED_NOBODY))).toHaveLength(0);
    await press(getExposed(container, t('Check my alert')));
    expect(shown(container, t(ALERT_NOT_ARRIVED))).toHaveLength(1);
    // The next one arrived without an answer, and told nobody either.
    await sendAlert(container, t('Alert a committee member now'));
    adapter.load.mockResolvedValue(workspace({ ...nobody, attemptId: 'd354fc9c-2bba-403e-9e48-4b61b7909fd3', alertedAt: '2026-12-24T23:09:00Z' }));
    await press(getExposed(container, t('Check my alert')));
    expect(shown(container, t(ALERT_REACHED_NOBODY))).toHaveLength(1);

    adapter.alertEmergencySteward.mockResolvedValue({ id: 'mine', status: 'alerted', stewardsNotified: 2 });
    adapter.load.mockResolvedValue(workspace({ ...nobody, stewardsNotified: 2 }));
    await sendAlert(container, t('Alert a committee member now'));
    expect(getExposed(container, t('Committee alerted'))).toBeTruthy();
    expect(container.textContent).toContain(t('Urgent committee member alert sent.'));
    expect(shown(container, t(ALERT_REACHED_NOBODY))).toHaveLength(0);
  });

  // As on the website: only 0 means nobody. An alert from before the count
  // existed carries none, and the server gives every new one a number.
  it.each<[string, number | null | undefined]>([['one committee member', 1], ['no number', null], ['an answer without the field', undefined]])('calls an alert with %s sent', async (_name, count) => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    adapter.alertEmergencySteward.mockResolvedValue(count === undefined ? { id: 'mine' } : { id: 'mine', stewardsNotified: count });
    adapter.load.mockResolvedValue(workspace({ ...saved, status: 'alerted', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z', stewardsNotified: count ?? null }));
    await sendAlert(container, 'Alert a committee member now');
    expect(getExposed(container, 'Committee alerted')).toBeTruthy();
    expect(shown(container, 'Urgent committee member alert sent.')).toHaveLength(1);
    expect(shown(container, ALERT_REACHED_NOBODY)).toHaveLength(0);
  });

  it('shows an earlier alert that told nobody when the page opens, without moving the page', async () => {
    vi.useFakeTimers();
    adapter.load.mockReset().mockResolvedValue(workspace({ ...saved, scenario: 'unsafe_work', status: 'alerted', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z', stewardsNotified: 0 }));
    const { container } = await open();
    await press(getExposed(container, platform === 'android' ? 'Emergency scenario, Unsafe work, 3 of 3' : 'Unsafe work'));
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(shown(container, ALERT_REACHED_NOBODY)).toHaveLength(1);
    expect(shown(container, 'Move away from immediate danger when you can do so safely.')).toHaveLength(1);
    expect(shown(container, 'Your campaign Admin can name a committee member.')).toHaveLength(1);
    expect(keyboardReveal.bringIntoView).not.toHaveBeenCalled();
    expect(announced).not.toHaveBeenCalled();
    expect(getExposed(container, 'Alert a committee member now')).toBeTruthy();
    expect(getExposed(container, 'Mark alert resolved')).toBeTruthy();
  });

  it('keeps an unreadable page honest about an alert that told nobody', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    adapter.alertEmergencySteward.mockResolvedValue({ id: 'mine', stewardsNotified: 0 });
    adapter.load.mockResolvedValue({ ...memberModel, state: 'error' });
    await sendAlert(container, 'Alert a committee member now');
    expect(shown(container, ALERT_REACHED_NOBODY)).toHaveLength(1);
    expect(shown(container, ALERT_SENT_UNSHOWN)).toHaveLength(0);
    expect(getExposed(container, 'Check my alert')).toBeTruthy();
  });

  it('says that the alert was sent when the page may no longer be read', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    adapter.alertEmergencySteward.mockResolvedValue({ id: 'mine', stewardsNotified: 1 });
    adapter.load.mockResolvedValue({ ...memberModel, state: 'unauthorized' });
    await sendAlert(container, 'Alert a committee member now');
    expect(shown(container, 'Urgent committee member alert sent.')).toHaveLength(1);
    expect(container.textContent).not.toContain('Check my alert');
  });

  it('knows an alert that arrived and was resolved although the page was read in between', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    await sendAlert(container, 'Alert a committee member now');
    adapter.load.mockResolvedValueOnce({ ...memberModel, state: 'error' });
    await press(getExposed(container, 'Check my alert'));
    adapter.load.mockResolvedValue(workspace({ ...saved, status: 'resolved', completedSteps: [], notes: '', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z' }));
    await press(getExposed(container, 'Check my alert'));
    expect(shown(container, ALERT_NOT_ARRIVED)).toHaveLength(0);
    expect(shown(container, 'Urgent committee member alert sent.')).toHaveLength(1);
  });

  it('keeps words typed after a lost alert when the check finds that alert', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    await type(getExposed(container, 'Private incident notes'), 'Room 4.');
    await sendAlert(container, 'Alert a committee member now');
    await type(getExposed(container, 'Private incident notes'), 'Room 4. They took my badge.');
    adapter.load.mockResolvedValue(workspace({ ...saved, status: 'alerted', completedSteps: [], notes: 'Room 4.', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z' }));
    await press(getExposed(container, 'Check my alert'));
    expect(getExposed(container, 'Committee alerted')).toBeTruthy();
    expect((getExposed(container, 'Private incident notes') as HTMLTextAreaElement).value).toBe('Room 4. They took my badge.');
  });

  it('keeps the page, the notes and the words when Refresh gets no answer after a sent alert', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    adapter.alertEmergencySteward.mockResolvedValue({ id: 'mine', stewardsNotified: 1 });
    adapter.load.mockResolvedValue({ ...memberModel, state: 'error' });
    await sendAlert(container, 'Alert a committee member now');
    await type(getExposed(container, 'Private incident notes'), 'Room 4.');
    await press(getExposed(container, 'Refresh'));
    expect(shown(container, ALERT_SENT_UNSHOWN)).toHaveLength(1);
    expect(container.textContent).not.toContain('Nothing was changed.');
    expect((getExposed(container, 'Private incident notes') as HTMLTextAreaElement).value).toBe('Room 4.');
    adapter.load.mockResolvedValue(workspace({ ...saved, status: 'alerted', completedSteps: [], notes: '', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z', stewardsNotified: 1 }));
    await press(getExposed(container, 'Refresh'));
    expect(shown(container, 'Urgent committee member alert sent.')).toHaveLength(1);
    expect(container.querySelector('[aria-label="Refresh"]')).toBeNull();
    expect((getExposed(container, 'Private incident notes') as HTMLTextAreaElement).value).toBe('Room 4.');
    expect(adapter.alertEmergencySteward).toHaveBeenCalledOnce();
  });

  it.each(['another situation', 'another tab'])('tells a failed alert at the top when the worker went to %s meanwhile', async (place) => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    let fail: (error: unknown) => void = () => {};
    adapter.alertEmergencySteward.mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));
    await sendAlert(container, 'Alert a committee member now');
    const situation = (label: string, at: number) => (platform === 'android' ? `Emergency scenario, ${label}, ${at} of 3` : label);
    await press(place === 'another tab' ? container.querySelector('[data-testid="member-support-tab-hr"]')! : getExposed(container, situation('Unsafe work', 3)));
    await act(async () => { fail(lost); });
    expect(shown(container, ALERT_NOT_CONFIRMED)).toHaveLength(1);
    expect(shown(container, ALERT_NOT_CONFIRMED)[0]!.closest('[data-reveal-block]')?.textContent ?? '').not.toContain('Alert a committee member now');
    await press(getExposed(container, 'Check my alert'));
    expect(shown(container, ALERT_NOT_ARRIVED)).toHaveLength(1);
    // Back at its own situation the words stand beside its button, once.
    await press(place === 'another tab' ? container.querySelector('[data-testid="member-support-tab-rights"]')! : getExposed(container, situation('Disciplinary meeting', 1)));
    expect(shown(container, ALERT_NOT_ARRIVED)).toHaveLength(1);
    expect(getExposed(container, 'Alert a committee member now').closest('[data-reveal-block]')!.textContent).toContain(ALERT_NOT_ARRIVED);
  });

  it('does not take an earlier resolved alert for the last of two without an answer', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    await sendAlert(container, 'Alert a committee member now');
    await sendAlert(container, 'Alert a committee member now');
    adapter.load.mockResolvedValue(workspace({ ...saved, status: 'resolved', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z', stewardsNotified: 1 }));
    await press(getExposed(container, 'Check my alert'));
    expect(shown(container, ALERT_EARLIER_RESOLVED)).toHaveLength(1);
    expect(container.textContent).not.toContain('Urgent committee member alert sent.');
    // The next one starts anew: that alert is known now.
    await sendAlert(container, 'Alert a committee member now');
    await press(getExposed(container, 'Check my alert'));
    expect(shown(container, ALERT_NOT_ARRIVED)).toHaveLength(1);
  });

  it('still knows the first lost alert after a second one was refused', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    await sendAlert(container, 'Alert a committee member now');
    adapter.alertEmergencySteward.mockRejectedValueOnce({ code: '42501', message: 'permission denied' });
    await sendAlert(container, 'Alert a committee member now');
    await sendAlert(container, 'Alert a committee member now');
    adapter.load.mockResolvedValue(workspace({ ...saved, status: 'resolved', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z', stewardsNotified: 1 }));
    await press(getExposed(container, 'Check my alert'));
    expect(shown(container, ALERT_EARLIER_RESOLVED)).toHaveLength(1);
  });

  // Follow-up to the gate's final of #16199.
  it.each<'en' | 'es'>(['en', 'es'])('does not say that no committee member was told when only the second alert was refused in %s', async (language) => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container, t } = await open(language);
    await sendAlert(container, t('Alert a committee member now'));
    adapter.alertEmergencySteward.mockRejectedValueOnce({ code: '42501', message: 'permission denied' });
    await sendAlert(container, t('Alert a committee member now'));
    expect(shown(container, t(ALERT_EARLIER_OPEN))).toHaveLength(1);
    adapter.load.mockResolvedValue(workspace({ ...saved, status: 'resolved', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z', stewardsNotified: 1 }));
    await press(getExposed(container, t('Check my alert')));
    expect(shown(container, t(ALERT_EARLIER_RESOLVED))).toHaveLength(1);
  });

  it('offers to load the page again when a check replaced its loading and failed', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    await sendAlert(container, 'Alert a committee member now');
    adapter.load.mockResolvedValueOnce({ ...memberModel, state: 'unauthorized' });
    await press(getExposed(container, 'Check my alert'));
    adapter.load.mockReturnValueOnce(new Promise(() => {}));
    await press(getExposed(container, 'Try again'));
    adapter.load.mockResolvedValueOnce({ ...memberModel, state: 'error' });
    await press(getExposed(container, 'Check my alert'));
    expect(shown(container, ALERT_NOT_CONFIRMED)).toHaveLength(1);
    await press(getExposed(container, 'Try again'));
    expect(getExposed(container, 'Alert a committee member now')).toBeTruthy();
  });

  it('keeps the lost alerts of two organizations apart', async () => {
    const old = '2026-12-01T12:00:00Z';
    const resolved = workspace({ ...saved, status: 'resolved', attemptId: 'd354fc9c-2bba-403e-9e48-4b61b7909fd3', alertedAt: old, stewardsNotified: 1 });
    adapter.load.mockReset().mockResolvedValue(resolved);
    const { container } = await open();
    await sendAlert(container, 'Alert a committee member now');
    app.organization = 'org-2';
    adapter.load.mockResolvedValue(workspace(null));
    await view!.rerender(h(MemberSupportScreen, {}));
    adapter.alertEmergencySteward.mockResolvedValueOnce({ id: 'other', stewardsNotified: 1 });
    await sendAlert(container, 'Alert a committee member now');
    app.organization = 'org-1';
    adapter.load.mockResolvedValue(resolved);
    await view!.rerender(h(MemberSupportScreen, {}));
    await press(getExposed(container, 'Check my alert'));
    expect(shown(container, ALERT_NOT_ARRIVED)).toHaveLength(1);
  });

  it('does not call a lost alert sent that told nobody and was resolved elsewhere', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    await sendAlert(container, 'Alert a committee member now');
    adapter.load.mockResolvedValue(workspace({ ...saved, status: 'resolved', completedSteps: [], notes: '', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z', stewardsNotified: 0 }));
    await press(getExposed(container, 'Check my alert'));
    expect(shown(container, ALERT_REACHED_NOBODY)).toHaveLength(1);
    expect(container.textContent).not.toContain('Urgent committee member alert sent.');
  });

  it('keeps the check with the words when the page may no longer be read', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace(null));
    const { container } = await open();
    await sendAlert(container, 'Alert a committee member now');
    adapter.load.mockResolvedValue({ ...memberModel, state: 'unauthorized' });
    await press(getExposed(container, 'Check my alert'));
    expect(shown(container, ALERT_NOT_CONFIRMED)).toHaveLength(1);
    expect(getExposed(container, 'Check my alert')).toBeTruthy();
  });

  it('says beside Mark alert resolved that it was not confirmed', async () => {
    adapter.load.mockReset().mockResolvedValue(workspace({ ...saved, status: 'alerted', attemptId: 'a71bb910-319d-4a73-b528-086d5af6ec73', alertedAt: '2026-12-24T23:01:00Z' }));
    const { container } = await open();
    await press(getExposed(container, 'Mark alert resolved'));
    const block = getExposed(container, 'Mark alert resolved').closest('[data-reveal-block]')!;
    const words = shown(container, 'Check your connection. We couldn’t confirm this change.');
    expect(words).toHaveLength(1);
    expect(block.contains(words[0]!)).toBe(true);
  });

  it('settles a lost alert once a reload shows it arrived and after resolve, so a later refusal keeps its own reason', async () => {
    adapter.load.mockReset().mockResolvedValueOnce(workspace(null));
    const { container } = await open();
    await sendAlert(container, 'Alert a committee member now');
    adapter.saveEmergencyChecklist.mockReset().mockResolvedValueOnce({});
    adapter.load.mockResolvedValueOnce(workspace({ ...saved, status: 'alerted', attemptId: 'd354fc9c-2bba-403e-9e48-4b61b7909fd3', alertedAt: '2026-12-25T10:00:00Z', stewardsNotified: 2 }));
    await press(getExposed(container, 'Save progress'));
    adapter.resolveEmergencyChecklist.mockReset().mockResolvedValueOnce({});
    adapter.load.mockResolvedValueOnce(workspace({ ...saved, status: 'resolved', attemptId: 'd354fc9c-2bba-403e-9e48-4b61b7909fd3', alertedAt: '2026-12-25T10:00:00Z', stewardsNotified: 2 }));
    await press(getExposed(container, 'Mark alert resolved'));
    adapter.alertEmergencySteward.mockRejectedValueOnce({ code: '22023', message: 'emergency steward alert rate limited' });
    await sendAlert(container, 'Alert a committee member now');
    expect(container.textContent).toContain('Committee alerts are limited to five an hour');
    expect(container.textContent).not.toContain(ALERT_EARLIER_OPEN);
  });
});


// 
// (#13808): a save from the phone keeps "Show to members" as it was, and a
// steward sees that the contact is hidden instead of "not configured".
describe('HR directory visibility on save', () => {
  const directory = { name: 'Workplace HR', title: 'Partner', department: 'People', email: 'hr@example.test', phone: '555 0100', hours: 'Weekdays', notes: 'Call first' };
  type Visibility = { hrDirectory: typeof directory | null; hrDirectoryHidden: boolean };
  it.each<[string, Visibility, boolean]>([
    ['hidden on the website', { hrDirectory: null, hrDirectoryHidden: true }, false],
    ['shown to workers', { hrDirectory: directory, hrDirectoryHidden: false }, true],
    ['not set up yet', { hrDirectory: null, hrDirectoryHidden: false }, true],
  ])('keeps a directory %s as it was', async (_label, state, enabled) => {
    adapter.load.mockReset().mockResolvedValue({ ...model, ...state });
    adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
    adapter.saveHrDirectory.mockReset().mockResolvedValue({});
    view = await render(h(MemberSupportScreen, {}));
    const { container } = view;
    const t = nativeUiText('en');
    await press(getExposed(container, t('HR contact')));
    expect(container.textContent?.includes(t('HR directory is hidden from workers'))).toBe(state.hrDirectoryHidden);
    expect(container.textContent?.includes(t('HR directory is not configured'))).toBe(!state.hrDirectory && !state.hrDirectoryHidden);
    // A save that changes nothing is not sent (#15526).
    await type(getExposed(container, t('HR contact hours')), 'Mornings');
    await press(getExposed(container, t('Save HR directory')));
    expect(adapter.saveHrDirectory).toHaveBeenCalledOnce();
    expect(adapter.saveHrDirectory.mock.lastCall?.[1]).toMatchObject({ enabled, hours: 'Mornings' });
  });

  it.each<'en' | 'es'>(['en', 'es'])('says above the keyboard, once, that the directory was saved in %s', async (language) => {
    app.language = language;
    adapter.load.mockReset().mockResolvedValue({ ...model, hrDirectory: directory, hrDirectoryHidden: false });
    adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
    adapter.saveHrDirectory.mockReset().mockResolvedValue({});
    view = await render(h(MemberSupportScreen, {}));
    const { container } = view;
    const t = nativeUiText(language);
    await press(getExposed(container, t('HR contact')));
    const hours = getExposed(container, t('HR contact hours'));
    await type(hours, 'Mornings');
    await focusField(hours);
    await liftLeavesCovered();
    const dock = keyboardActionDock(container)!;
    await press(getExposed(dock, t('Save HR directory')));
    const said = [...container.querySelectorAll('*')].filter((node) => node.children.length === 0 && node.textContent === t('HR directory saved.'));
    expect(said).toHaveLength(1);
    expect(keyboardActionDock(container)!.contains(said[0]!)).toBe(true);
  });

  it('says a hidden directory stays hidden in Spanish', async () => {
    app.language = 'es';
    adapter.load.mockReset().mockResolvedValue({ ...model, hrDirectory: null, hrDirectoryHidden: true });
    adapter.listHandoffs.mockReset().mockResolvedValue(model.handoffs);
    view = await render(h(MemberSupportScreen, {}));
    const { container } = view;
    const t = nativeUiText('es');
    await press(getExposed(container, t('HR contact')));
    expect(container.textContent).toContain('El directorio de RR. HH. está oculto para los trabajadores');
    expect(container.textContent).toContain('Al guardar aquí sigue oculto. Se puede volver a mostrar en el sitio web.');
  });
});
