// @vitest-environment jsdom
import { act, createContext, createElement as h, useContext, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlusChooser } from './usePlusChooser';
import type { PlusTab } from '../lib/plusChooser';
import type { KeyboardReveal } from '../components/keyboardRevealContext';
import { OUTCOME_LAYOUT_MS } from '../components/useOutcomeInView';
import type { CaseAccessAction, CaseAccessOutcome, CaseAccessTarget } from '../services/caseAccessHistory';
import type { ChapterActiveCases } from '../services/chapterCaseQueue';
import { CoordinatorWriteError, type OwnCaseContact } from '../services/coordinatorCaseWrites';
import type { CaseTypeCatalog } from '../lib/caseStepLabels';
import { nativeUiText } from '../lib/nativeUiCopy';
import { beginStepUpLogin, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import { originalLogin, replacementLogin, staffCaseTestSession } from '../testing/staffCaseFixtures';
import type { useApp } from '../state/AppProvider';
import { exposedNames, getExposed, Platform, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

type App = ReturnType<typeof useApp>;
type ChooserApp = Pick<App, 'mode' | 'sessionRestricted' | 'locked' | 'privacyCovered' | 'sampleHat'
  | 'chosenStaffRole' | 'authorizedRoles' | 'chapterRoles' | 'organizationRoles' | 'organizationID'> & {
  session: { user: { id: string } } | null;
  dashboard: { member: { chapterID: string | null } } | null;
  chapterMemberships: Pick<App['chapterMemberships'][number], 'chapterID' | 'organizationID' | 'selected'>[];
  memberLanguage: 'en' | 'es';
};

const port = vi.hoisted(() => ({
  loadCases: vi.fn<() => Promise<ChapterActiveCases>>(),
  logContact: vi.fn<(writer: unknown, input: { caseID: string; type: string; with: string; key: string; direction: string; summary: string; contactedAt: Date }) => Promise<void>>(),
  findContact: vi.fn<(writer: unknown, input: { caseID: string; with: string; key: string; summary: string; contactedAt: Date }) => Promise<OwnCaseContact | null>>(),
  recordAccess: vi.fn<(writer: unknown, action: CaseAccessAction, target: CaseAccessTarget) => Promise<CaseAccessOutcome>>(),
  push: vi.fn<(href: string) => void>(),
  // What the sheet was asked to bring into view, by its words.
  shown: [] as string[],
  zone: 'America/Los_Angeles',
  caseTypes: null as CaseTypeCatalog | null,
}));

const memberApp: ChooserApp = {
  mode: 'authenticated',
  session: staffCaseTestSession('member-a'),
  sessionRestricted: false,
  locked: false,
  privacyCovered: false,
  dashboard: { member: { chapterID: 'chapter-a' } },
  sampleHat: null,
  chosenStaffRole: null,
  authorizedRoles: [],
  chapterRoles: [],
  organizationRoles: [],
  organizationID: 'org-a',
  chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-a', selected: true }],
  memberLanguage: 'en',
};
const stewardApp: ChooserApp = { ...memberApp, authorizedRoles: ['steward'], chapterRoles: ['steward'] };
const coordinatorApp: ChooserApp = { ...memberApp, authorizedRoles: ['coordinator'], chapterRoles: ['coordinator'] };
const AppContext = createContext<ChooserApp>(memberApp);

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({
  useRouter: () => ({ navigate: vi.fn(), push: port.push }),
  usePathname: () => '/home',
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => useContext(AppContext) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/windowInsets', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: port.zone }) }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => port.caseTypes }));
vi.mock('../services/haptics', () => ({ haptics: { select: () => Promise.resolve(), success: () => Promise.resolve() } }));
vi.mock('../components/ui', async () => import('../testing/uiStandIn'));
vi.mock('../components/DateTimeField', () => ({
  DateTimeField: ({ label, timeZone }: { label: string; timeZone?: string }) => h('div', { 'data-testid': 'date-time-field', 'data-timezone': timeZone ?? '' }, label),
}));
vi.mock('../components/BottomSheet', async () => {
  const { RevealContext } = await import('../components/keyboardRevealContext');
  const reveal: KeyboardReveal = {
    reveal: () => undefined, release: () => undefined,
    bringIntoView: (target) => { port.shown.push(target instanceof HTMLElement ? target.textContent ?? '' : 'nothing'); },
  };
  return { BottomSheet: ({ open, title, children, footer, onClose, testID }: { open: boolean; title: string; children?: ReactNode; footer?: ReactNode; onClose: () => void; testID?: string }) => (
    open ? h('section', { 'data-testid': testID ?? 'sheet' }, h('h2', null, title), h('button', { onClick: onClose }, 'Close'), h(RevealContext.Provider, { value: reveal }, children), footer) : null
  ) };
});
const stableWriter = { userId: 'member-a', isCurrent: async () => true, check: async () => 'current', client: async () => ({}) };
vi.mock('../services/supabase', () => ({}));
type UseBusinessWriterModule = typeof import('../lib/useBusinessWriter');
vi.mock('../lib/useBusinessWriter', async (original) => ({
  ...await original<UseBusinessWriterModule>(),
  useBusinessWriter: () => stableWriter,
  useBusinessRequests: (_writer: unknown, scope: unknown) => useRequestGeneration(scope),
}));
vi.mock('../services/chapterCaseQueue', () => ({
  loadChapterActiveCases: () => port.loadCases(),
}));
type CoordinatorWritesModule = typeof import('../services/coordinatorCaseWrites');
vi.mock('../services/coordinatorCaseWrites', async (original) => ({
  ...await original<CoordinatorWritesModule>(),
  logCoordinatorCaseContact: (writer: unknown, input: { caseID: string; type: string; with: string; key: string; direction: string; summary: string; contactedAt: Date }) => port.logContact(writer, input),
  findOwnCaseContact: (writer: unknown, input: { caseID: string; with: string; key: string; summary: string; contactedAt: Date }) => port.findContact(writer, input),
}));
type CaseAccessModule = typeof import('../services/caseAccessHistory');
vi.mock('../services/caseAccessHistory', async (original) => ({
  ...await original<CaseAccessModule>(),
  recordCaseAccess: (writer: unknown, action: CaseAccessAction, target: CaseAccessTarget) => port.recordAccess(writer, action, target),
}));

function Probe({ tab }: { tab: PlusTab }) {
  const { choices, choose } = usePlusChooser(tab);
  return h('div', { id: 'choices' },
    choices.map((choice) => h('button', { key: choice.key, onClick: () => choose(choice.key) }, choice.label)));
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('#13762 Area 5 — Log a call choice in + chooser', () => {
  let screen: Rendered | undefined;

  beforeEach(() => {
    setPlatform('android');
    Platform.Version = 36;
    port.loadCases.mockReset().mockResolvedValue({
      rows: [
        { id: 'case-1', ownerID: 'member-b', reference: 'G-101', title: 'Overtime dispute', caseType: 'Discipline', step: 'Step 1', status: 'active', updatedAt: '2026-12-14T10:00:00Z' },
        { id: 'case-2', ownerID: 'member-c', reference: 'G-102', title: 'Schedule notice', caseType: 'Scheduling', step: 'Step 2', status: 'active', updatedAt: '2026-12-13T10:00:00Z' },
      ],
      others: [],
      capped: false,
    });
    port.logContact.mockReset().mockResolvedValue(undefined);
    port.findContact.mockReset().mockResolvedValue(null);
    port.recordAccess.mockReset().mockResolvedValue('recorded');
    port.push.mockReset();
    port.zone = 'America/Los_Angeles';
    port.caseTypes = null;
  });

  afterEach(async () => {
    await screen?.unmount();
    screen = undefined;
  });

  it('offers Log a call only to campaign leads with a confirmed campaign (never workers or committee members)', async () => {
    screen = await render(h(AppContext.Provider, { value: memberApp }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).not.toContain('Log a call');

    await screen.rerender(h(AppContext.Provider, { value: stewardApp }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).not.toContain('Log a call');

    await screen.rerender(h(AppContext.Provider, { value: coordinatorApp }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).toEqual(['Task', 'Meeting', 'Log a call', 'Ask the Guide']);

    await screen.rerender(h(AppContext.Provider, { value: { ...coordinatorApp, dashboard: { member: { chapterID: null } } } }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).not.toContain('Log a call');

    await screen.rerender(h(AppContext.Provider, { value: { ...coordinatorApp, locked: true } }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).not.toContain('Log a call');
  });

  it('opens the shared Log a call sheet, lets the campaign lead pick an issue, logs a phone contact, and offers Open issue', async () => {
    await import('./LogCallSheetBody');
    const { LogCallSheet } = await import('../components/LogCallSheet');

    function Host({ app }: { app: ChooserApp }) {
      return h(AppContext.Provider, { value: app },
        h(Probe, { tab: 'home' }),
        h(LogCallSheet, { enabled: true }));
    }

    screen = await render(h(Host, { app: coordinatorApp }));
    await press(getExposed(screen.container, 'Log a call'));
    await flush();
    const sheet = () => screen!.container.querySelector('[data-testid="log-call-sheet"]')!;
    expect(sheet()).not.toBeNull();
    expect(sheet().textContent).toContain('G-101');

    // Pick G-101
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    await press(getExposed(sheet(), 'Management'));
    const textarea = sheet().querySelector('textarea') ?? sheet().querySelector('input')!;
    await type(textarea, 'Called HR about step 1 response.');
    await press(getExposed(sheet(), 'Log contact'));
    await flush();

    expect(port.logContact).toHaveBeenCalledTimes(1);
    expect(port.logContact.mock.calls[0]![1]).toMatchObject({
      caseID: 'case-1',
      type: 'phone',
      direction: 'outbound',
      summary: 'Called HR about step 1 response.',
    });
    expect(port.recordAccess).toHaveBeenCalledTimes(1);
    expect(sheet().textContent).toContain('Contact logged.');

    await press(getExposed(sheet(), 'Open issue'));
    expect(port.push).toHaveBeenCalledWith('/issue/case-1');
  });

  // #15046: the save has no 20-second read deadline, so a slow save is logged
  // once and shows no failure (a deadline that did not stop the request could
  // fail the sheet while the write landed, and saving again logged it twice).
  it('logs a save slower than 20 seconds once, with no failure shown', async () => {
    await import('./LogCallSheetBody');
    const { LogCallSheet } = await import('../components/LogCallSheet');
    function Host({ app }: { app: ChooserApp }) {
      return h(AppContext.Provider, { value: app }, h(Probe, { tab: 'home' }), h(LogCallSheet, { enabled: true }));
    }
    screen = await render(h(Host, { app: coordinatorApp }));
    await press(getExposed(screen.container, 'Log a call'));
    await flush();
    const sheet = () => screen!.container.querySelector('[data-testid="log-call-sheet"]')!;
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    await press(getExposed(sheet(), 'Management'));
    const textarea = sheet().querySelector('textarea') ?? sheet().querySelector('input')!;
    await type(textarea, 'Called HR, slow line.');
    vi.useFakeTimers();
    try {
      port.logContact.mockImplementationOnce(() => new Promise<void>((resolve) => { setTimeout(resolve, 25_000); }));
      await press(getExposed(sheet(), 'Log contact'));
      await act(async () => { await vi.advanceTimersByTimeAsync(25_000); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    } finally {
      vi.useRealTimers();
    }
    await flush();
    expect(port.logContact).toHaveBeenCalledTimes(1);
    expect(sheet().textContent).toContain('Contact logged.');
    expect(sheet().textContent).not.toContain('We could not confirm this contact was logged.');
  });

  // #16114: after a lost answer the sheet looks for the contact on the case.
  it.each<{ language: 'en' | 'es'; choice: string; save: string; again: string; absent: string; unread: string; named: string }>([
    { language: 'en', choice: 'Log a call', save: 'Log contact', again: 'Save again', absent: 'We read the issue’s contacts again and it is not there.', unread: 'the issue’s contacts could not be read.', named: 'The contact was logged: Phone, Dec 14, 2026, 7:00 AM ' },
    { language: 'es', choice: 'Registrar una llamada', save: 'Registrar contacto', again: 'Guardar de nuevo', absent: 'Volvimos a leer los contactos del asunto y no está.', unread: 'no se pudieron leer los contactos del asunto.', named: 'El contacto se registró: Teléfono, 14 dic 2026' },
  ])('looks for a call whose answer was lost, sends it only when it is not there, and names it ($language)', async ({ language, choice, save, again, absent, unread, named }) => {
    await import('./LogCallSheetBody');
    const { LogCallSheet } = await import('../components/LogCallSheet');
    screen = await render(h(AppContext.Provider, { value: { ...coordinatorApp, memberLanguage: language } }, h(Probe, { tab: 'home' }), h(LogCallSheet, { enabled: true })));
    await press(getExposed(screen.container, choice));
    await flush();
    const sheet = () => screen!.container.querySelector('[data-testid="log-call-sheet"]')!;
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    await press(getExposed(sheet(), language === 'es' ? 'La gerencia' : 'Management'));
    await type(sheet().querySelector('textarea')!, 'Called HR about step 1.');
    port.logContact.mockRejectedValue(new Error('Network request failed'));
    await press(getExposed(sheet(), save)); await flush(); await flush();
    expect(sheet().textContent).toContain(absent);
    expect(port.findContact.mock.calls[0]![1]).toMatchObject({ caseID: 'case-1', summary: 'Called HR about step 1.' });
    // While the case cannot be read nothing is sent a second time.
    port.findContact.mockRejectedValueOnce(new Error('offline'));
    await press(getExposed(sheet(), again)); await flush(); await flush();
    expect(sheet().textContent).toContain(unread);
    expect(port.logContact).toHaveBeenCalledTimes(1);
    expect((sheet().querySelector('textarea') as HTMLTextAreaElement).value).toBe('Called HR about step 1.');
    port.findContact.mockResolvedValueOnce({ type: 'phone', contactedAt: '2026-12-14T15:00:00+00:00' });
    await press(getExposed(sheet(), again)); await flush(); await flush();
    expect(port.logContact).toHaveBeenCalledTimes(1);
    expect(sheet().textContent).toContain(named);
    expect(port.recordAccess).toHaveBeenCalledTimes(1);
  });

  // #15869: with whom it was is asked, never preset, and the same call keeps its key.
  it.each<{ language: 'en' | 'es'; choice: string }>([{ language: 'en', choice: 'Log a call' }, { language: 'es', choice: 'Registrar una llamada' }])('asks with whom a call was and sends it again under the same key ($language)', async ({ language, choice }) => {
    const t = nativeUiText(language);
    await import('./LogCallSheetBody');
    const { LogCallSheet } = await import('../components/LogCallSheet');
    screen = await render(h(AppContext.Provider, { value: { ...coordinatorApp, memberLanguage: language } }, h(Probe, { tab: 'home' }), h(LogCallSheet, { enabled: true })));
    await press(getExposed(screen.container, choice)); await flush();
    const sheet = () => screen!.container.querySelector('[data-testid="log-call-sheet"]')!;
    const tap = async (name: string) => { await press(getExposed(sheet(), name)); await flush(); await flush(); };
    const sent = () => port.logContact.mock.calls.map(([, input]) => input);
    await tap('G-101 · Overtime dispute');
    await type(sheet().querySelector('textarea')!, 'Called about step 1.');
    await tap(t('Log contact'));
    expect(sent()).toEqual([]);
    expect(sheet().textContent).toContain(t('Choose with whom the contact was.'));
    await tap(t('The worker')); await tap(t('Internal')); await tap(t('Log contact'));
    expect(sent()).toEqual([]);
    expect(sheet().textContent).toContain(t('An internal contact is not with the worker. Change the direction or with whom it was.'));
    await tap(t('Inbound'));
    port.logContact.mockRejectedValue(new Error('Network request failed'));
    await tap(t('Log contact')); await tap(t('Save again'));
    expect(sent()).toHaveLength(2);
    expect(sent()[0]).toMatchObject({ with: 'member', direction: 'inbound', key: expect.stringMatching(/^[0-9a-f-]{36}$/) as string });
    expect(sent()[1]?.key).toBe(sent()[0]?.key);
    expect(port.findContact.mock.calls[0]?.[1]).toMatchObject({ key: sent()[0]?.key });
    // Discarded and written once more, it is another contact.
    await tap(t('Discard'));
    await tap(t('The worker')); await type(sheet().querySelector('textarea')!, 'Called about step 1.');
    await tap(t('Log contact'));
    expect(sent()).toHaveLength(3);
    expect(sent()[2]?.key).not.toBe(sent()[0]?.key);
  });

  it('keeps the campaign lead honest on a failed issue load with Try again instead of an empty list', async () => {
    port.loadCases.mockRejectedValueOnce(new Error('offline'));
    await import('./LogCallSheetBody');
    const { LogCallSheet } = await import('../components/LogCallSheet');

    screen = await render(h(AppContext.Provider, { value: coordinatorApp },
      h(Probe, { tab: 'home' }),
      h(LogCallSheet, { enabled: true })));
    await press(getExposed(screen.container, 'Log a call'));
    await flush();
    const sheet = () => screen!.container.querySelector('[data-testid="log-call-sheet"]')!;
    expect(sheet().textContent).toContain('Issues could not be loaded.');
    expect(sheet().textContent).not.toContain('No active issues');
    await press(getExposed(sheet(), 'Try again'));
    await flush();
    expect(sheet().textContent).toContain('G-101');
  });

  it('renders the Log a call choice and sheet in Spanish when memberLanguage is es', async () => {
    await import('./LogCallSheetBody');
    const { LogCallSheet } = await import('../components/LogCallSheet');

    screen = await render(h(AppContext.Provider, { value: { ...coordinatorApp, memberLanguage: 'es' } },
      h(Probe, { tab: 'home' }),
      h(LogCallSheet, { enabled: true })));
    expect(exposedNames(screen.container)).toContain('Registrar una llamada');
    await press(getExposed(screen.container, 'Registrar una llamada'));
    await flush();
    const sheet = () => screen!.container.querySelector('[data-testid="log-call-sheet"]')!;
    expect(sheet().textContent).toContain('Elige un asunto');
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    await press(getExposed(sheet(), 'La gerencia'));
    const textarea = sheet().querySelector('textarea') ?? sheet().querySelector('input')!;
    await type(textarea, 'Llamada con RR. HH.');
    await press(getExposed(sheet(), 'Registrar contacto'));
    await flush();
    expect(sheet().textContent).toContain('Contacto registrado.');
  });

  it('hides Log a call for ambiguous hats, unconfirmed memberships, or other-org selections, and closes if access is lost while open', async () => {
    await import('./LogCallSheetBody');
    const { LogCallSheet } = await import('../components/LogCallSheet');

    function Host({ app }: { app: ChooserApp }) {
      return h(AppContext.Provider, { value: app },
        h(Probe, { tab: 'home' }),
        h(LogCallSheet, { enabled: true }));
    }

    screen = await render(h(Host, {
      app: { ...coordinatorApp, authorizedRoles: ['steward', 'coordinator'], chapterRoles: ['steward', 'coordinator'] },
    }));
    expect(exposedNames(screen.container)).not.toContain('Log a call');

    await screen.rerender(h(Host, {
      app: { ...coordinatorApp, chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-a', selected: false }] },
    }));
    expect(exposedNames(screen.container)).not.toContain('Log a call');

    await screen.rerender(h(Host, {
      app: { ...coordinatorApp, chapterMemberships: [{ organizationID: 'org-b', chapterID: 'chapter-a', selected: true }] },
    }));
    expect(exposedNames(screen.container)).not.toContain('Log a call');

    await screen.rerender(h(Host, { app: { ...coordinatorApp, session: null } }));
    expect(exposedNames(screen.container)).not.toContain('Log a call');

    await screen.rerender(h(Host, { app: coordinatorApp }));
    await press(getExposed(screen.container, 'Log a call'));
    await flush();
    expect(screen.container.querySelector('[data-testid="log-call-sheet"]')).not.toBeNull();

    // Losing single-hat confirmation while open closes the sheet immediately.
    await screen.rerender(h(Host, {
      app: { ...coordinatorApp, authorizedRoles: ['steward', 'coordinator'], chapterRoles: ['steward', 'coordinator'] },
    }));
    expect(screen.container.querySelector('[data-testid="log-call-sheet"]')).toBeNull();
    expect(exposedNames(screen.container)).not.toContain('Log a call');
  });

  it('binds drafts per issue so Change issue from A to B never carries A summary or direction onto B', async () => {
    await import('./LogCallSheetBody');
    const { LogCallSheet } = await import('../components/LogCallSheet');

    screen = await render(h(AppContext.Provider, { value: coordinatorApp },
      h(Probe, { tab: 'home' }),
      h(LogCallSheet, { enabled: true })));
    await press(getExposed(screen.container, 'Log a call'));
    await flush();
    const sheet = () => screen!.container.querySelector('[data-testid="log-call-sheet"]')!;

    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    await press(getExposed(sheet(), 'Management'));
    await press(getExposed(sheet(), 'Inbound'));
    const inputA = sheet().querySelector('textarea') as HTMLTextAreaElement;
    await type(inputA, 'Confidential note for worker B only');

    await press(getExposed(sheet(), 'Change issue'));
    await press(getExposed(sheet(), 'G-102 · Schedule notice'));
    await press(getExposed(sheet(), 'Management'));
    const inputB = sheet().querySelector('textarea') as HTMLTextAreaElement;
    expect(inputB.value).toBe('');

    // Submitting B without typing is rejected; typing B's own summary submits B's summary and default Outbound direction.
    await press(getExposed(sheet(), 'Log contact'));
    await flush();
    expect(port.logContact).not.toHaveBeenCalled();

    await type(inputB, 'Left voicemail for worker C');
    await press(getExposed(sheet(), 'Log contact'));
    await flush();
    expect(port.logContact).toHaveBeenCalledTimes(1);
    expect(port.logContact.mock.calls[0]![1]).toMatchObject({
      caseID: 'case-2',
      direction: 'outbound',
      summary: 'Left voicemail for worker C',
    });
  });

  it('keeps the access receipt alive if dismissed while saving and offers receipt-only retry without logging twice', async () => {
    await import('./LogCallSheetBody');
    const { LogCallSheet } = await import('../components/LogCallSheet');

    let finishSave!: () => void;
    port.logContact.mockImplementationOnce(() => new Promise<void>((resolve) => { finishSave = resolve; }));
    port.recordAccess.mockResolvedValueOnce('unconfirmed').mockResolvedValueOnce('recorded');

    screen = await render(h(AppContext.Provider, { value: coordinatorApp },
      h(Probe, { tab: 'home' }),
      h(LogCallSheet, { enabled: true })));
    await press(getExposed(screen.container, 'Log a call'));
    await flush();
    const sheet = () => screen!.container.querySelector('[data-testid="log-call-sheet"]')!;

    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    await press(getExposed(sheet(), 'Management'));
    await type(sheet().querySelector('textarea')!, 'Followed up with manager.');
    await press(getExposed(sheet(), 'Log contact'));
    // Dismiss while saving: LogCallSheetBody unmounts and disposes its request ticket.
    await press(getExposed(sheet(), 'Close'));
    expect(screen.container.querySelector('[data-testid="log-call-sheet"]')).toBeNull();

    // Contact write now resolves after dismiss: access receipt MUST still be written with exact target.
    await act(async () => {
      finishSave();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(port.recordAccess).toHaveBeenCalledTimes(1);
    expect(port.recordAccess).toHaveBeenCalledWith(stableWriter, 'updated_case', {
      caseID: 'case-1',
      subjectUserID: 'member-b',
      actorUserID: 'member-a',
      organizationID: 'org-a',
    });

    // Reopening the sheet surfaces the failed receipt notice and receipt-only retry.
    await press(getExposed(screen.container, 'Log a call'));
    await flush();
    expect(sheet().textContent).toContain('access-history entry');
    await press(getExposed(sheet(), 'Try again'));
    await flush();
    expect(port.recordAccess).toHaveBeenCalledTimes(2);
    expect(port.logContact).toHaveBeenCalledTimes(1);
    expect(sheet().textContent).not.toContain('access-history entry');
  });

  it('offers receipt-only Try again on the saved view when updated_case fails while mounted', async () => {
    await import('./LogCallSheetBody');
    const { LogCallSheet } = await import('../components/LogCallSheet');

    port.recordAccess.mockResolvedValueOnce('unconfirmed').mockResolvedValueOnce('recorded');

    screen = await render(h(AppContext.Provider, { value: coordinatorApp },
      h(Probe, { tab: 'home' }),
      h(LogCallSheet, { enabled: true })));
    await press(getExposed(screen.container, 'Log a call'));
    await flush();
    const sheet = () => screen!.container.querySelector('[data-testid="log-call-sheet"]')!;

    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    await press(getExposed(sheet(), 'Management'));
    await type(sheet().querySelector('textarea')!, 'Confirmed issue step date.');
    await press(getExposed(sheet(), 'Log contact'));
    await flush();

    expect(sheet().textContent).toContain('Contact logged.');
    expect(sheet().textContent).toContain('access-history entry');
    await press(getExposed(sheet(), 'Try again'));
    await flush();
    expect(port.recordAccess).toHaveBeenCalledTimes(2);
    expect(port.logContact).toHaveBeenCalledTimes(1);
    expect(sheet().textContent).not.toContain('access-history entry');
  });

  it('localizes null-title issues with neutralCaseLine and organization catalog in Spanish and passes the viewer group time zone', async () => {
    port.caseTypes = [{ key: 'grievance', labelEn: 'Issue', labelEs: 'Asunto', active: true }];
    port.loadCases.mockResolvedValueOnce({
      rows: [
        { id: 'case-3', ownerID: 'member-d', reference: 'G-103', title: null, caseType: 'grievance', step: 'Step 1', status: 'active', updatedAt: '2026-12-14T10:00:00Z' },
        { id: 'case-4', ownerID: 'member-e', reference: 'G-104', title: null, caseType: 'Discipline', step: 'Intake', status: 'active', updatedAt: '2026-12-13T10:00:00Z' },
      ],
      others: [],
      capped: false,
    });
    await import('./LogCallSheetBody');
    const { LogCallSheet } = await import('../components/LogCallSheet');

    screen = await render(h(AppContext.Provider, { value: { ...coordinatorApp, memberLanguage: 'es' } },
      h(Probe, { tab: 'home' }),
      h(LogCallSheet, { enabled: true })));
    await press(getExposed(screen.container, 'Registrar una llamada'));
    await flush();
    const sheet = () => screen!.container.querySelector('[data-testid="log-call-sheet"]')!;
    const names = exposedNames(sheet());
    expect(names).toContain('G-103 · Asunto · Paso 1');
    expect(names).toContain('G-104 · Disciplina · Recepción');
    expect(names.some((name) => name.includes('grievance'))).toBe(false);

    await press(getExposed(sheet(), 'G-103 · Asunto · Paso 1'));
    const picker = sheet().querySelector('[data-testid="date-time-field"]')!;
    expect(picker.getAttribute('data-timezone')).toBe('America/Los_Angeles');
  });

  it('pages long issue lists, separates issues of other campaigns, and discloses capped queues with a Issue queue route', async () => {
    const own = Array.from({ length: 25 }, (_, i) => ({
      id: `case-${i + 1}`,
      ownerID: `member-${i + 1}`,
      reference: `G-${101 + i}`,
      title: `Own issue ${i + 1}`,
      caseType: 'Discipline',
      step: 'Step 1',
      status: 'active',
      updatedAt: '2026-12-14T10:00:00Z',
    }));
    const others = [
      { id: 'shared-1', ownerID: 'member-s1', reference: 'S-201', title: 'Shared issue 1', caseType: 'Safety', step: 'Step 2', status: 'active', updatedAt: '2026-12-14T10:00:00Z', chapterID: 'chapter-b', chapterName: 'Birch' },
    ];
    port.loadCases.mockResolvedValueOnce({ rows: own, others, capped: true });
    await import('./LogCallSheetBody');
    const { LogCallSheet } = await import('../components/LogCallSheet');

    screen = await render(h(AppContext.Provider, { value: coordinatorApp },
      h(Probe, { tab: 'home' }),
      h(LogCallSheet, { enabled: true })));
    await press(getExposed(screen.container, 'Log a call'));
    await flush();
    const sheet = () => screen!.container.querySelector('[data-testid="log-call-sheet"]')!;

    expect(sheet().textContent).toContain('Active issues in this campaign');
    expect(sheet().textContent).toContain('Active issues in other campaigns');
    expect(sheet().textContent).toContain('Showing the first 26 active issues.');
    expect(exposedNames(sheet())).toContain('G-120 · Own issue 20');
    expect(exposedNames(sheet())).not.toContain('G-121 · Own issue 21');
    expect(exposedNames(sheet())).toContain('S-201 · Shared issue 1 · Birch');

    await press(getExposed(sheet(), 'Show more'));
    expect(exposedNames(sheet())).toContain('G-125 · Own issue 25');

    await press(getExposed(sheet(), 'Issue queue'));
    expect(port.push).toHaveBeenCalledWith('/feature/coordinator');
  });
});

// #16042: a half-written summary went with the sheet, whichever way it was closed.
describe('a call summary in a sheet that was closed', () => {
  let screen: Rendered | undefined;
  let app: ChooserApp;
  const reads = { dashboard: true, memberships: true, staff: true };
  // As the provider does: the holder judges each sign-in, place and role before the screens render.
  const synced = (next: ChooserApp, facts = reads, login = originalLogin) =>
    syncResumeDraftContext({ ...next, sessionID: login, resumeDraftReads: facts });
  const signedOut: ChooserApp = { ...memberApp, mode: 'signedOut', session: null, dashboard: null, organizationID: null, chapterMemberships: [] };
  const checking: ChooserApp = { ...coordinatorApp, mode: 'booting', dashboard: null, organizationID: null, chapterMemberships: [], authorizedRoles: [], chapterRoles: [] };
  const sheet = () => screen!.container.querySelector('[data-testid="log-call-sheet"]')!;
  const summary = () => sheet().querySelector('textarea') as HTMLTextAreaElement;
  const list = () => exposedNames(sheet());
  const row = (id: string, reference: string, title: string) => ({ id, ownerID: 'member-b', reference, title, caseType: 'Discipline', step: 'Step 1', status: 'active', updatedAt: '2026-12-14T10:00:00Z' });

  async function show(next: ChooserApp, facts = reads, login = originalLogin) {
    const { LogCallSheet } = await import('../components/LogCallSheet');
    app = next;
    synced(app, facts, login);
    const page = h(AppContext.Provider, { value: app }, h(Probe, { tab: 'home' }), h(LogCallSheet, { enabled: true }));
    if (screen) await screen.rerender(page); else screen = await render(page);
  }
  const open = async () => { await press(getExposed(screen!.container, 'Log a call')); await flush(); };
  const close = () => press(getExposed(sheet(), 'Close'));
  async function write(words: string, name = 'G-101 · Overtime dispute') {
    await open();
    await press(getExposed(sheet(), name));
    await press(getExposed(sheet(), 'Management'));
    await press(getExposed(sheet(), 'Inbound'));
    await type(summary(), words);
  }

  beforeEach(async () => {
    await import('./LogCallSheetBody');
    setPlatform('android');
    port.loadCases.mockReset().mockResolvedValue({ rows: [row('case-1', 'G-101', 'Overtime dispute'), row('case-2', 'G-102', 'Schedule notice')], others: [], capped: false });
    port.findContact.mockReset().mockResolvedValue(null);
    port.logContact.mockReset().mockResolvedValue(undefined);
    port.recordAccess.mockReset().mockResolvedValue('recorded');
    synced(signedOut);
    await show(coordinatorApp);
  });
  afterEach(async () => { await screen?.unmount(); screen = undefined; });

  it.each<'ios' | 'android'>(['ios', 'android'])('is there again on %s, with its issue and direction, and only for that issue', async (os) => {
    setPlatform(os);
    await write('Manager agreed to pull the');
    await close();
    await open();
    expect(summary().value).toBe('Manager agreed to pull the');
    expect(sheet().textContent).toContain('G-101');
    await press(getExposed(sheet(), 'Change issue'));
    await press(getExposed(sheet(), 'G-102 · Schedule notice'));
    expect(summary().value).toBe('');
    await press(getExposed(sheet(), 'Change issue'));
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    await press(getExposed(sheet(), 'Log contact'));
    await flush();
    expect(port.logContact.mock.calls.at(-1)?.[1]).toMatchObject({ caseID: 'case-1', direction: 'inbound', summary: 'Manager agreed to pull the' });
  });

  it('is gone once it is logged, and nothing is kept of an issue that was only opened', async () => {
    await write('Logged in full');
    await press(getExposed(sheet(), 'Log contact'));
    await flush();
    await close();
    await open();
    expect(list()).toContain('G-101 · Overtime dispute');
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    expect(summary().value).toBe('');
    await close();
    await open();
    expect(list()).toContain('G-102 · Schedule notice');
  });

  it('keeps the selected issue and direction if the session check comes before the summary', async () => {
    await open();
    await press(getExposed(sheet(), 'G-102 · Schedule notice'));
    await press(getExposed(sheet(), 'Management'));
    await press(getExposed(sheet(), 'Inbound'));
    await show(checking, { dashboard: false, memberships: false, staff: false });
    await show(coordinatorApp);
    await type(summary(), 'After resuming');
    await press(getExposed(sheet(), 'Log contact'));
    expect(port.logContact.mock.calls[0]?.[1]).toMatchObject({ caseID: 'case-2', direction: 'inbound' });
  });

  it('waits through a session check, and while a refresh has no answer', async () => {
    await write('Before the phone locked');
    await show(checking, { dashboard: false, memberships: false, staff: false });
    expect(sheet()).toBeNull();
    // Its reads are confirmed one render before it is signed in again.
    await show({ ...checking, dashboard: coordinatorApp.dashboard, chapterMemberships: coordinatorApp.chapterMemberships });
    await show(coordinatorApp);
    expect(summary().value).toBe('Before the phone locked');
    await show(coordinatorApp, { dashboard: false, memberships: false, staff: false });
    await type(summary(), 'Typed without a signal');
    await close();
    await open();
    expect(summary().value).toBe('Typed without a signal');
  });

  it.each<[string, ChooserApp]>([
    ['another person', { ...coordinatorApp, session: staffCaseTestSession('member-z', replacementLogin) }],
    ['another organization', { ...coordinatorApp, organizationID: 'org-b', chapterMemberships: [{ organizationID: 'org-b', chapterID: 'chapter-a', selected: true }] }],
    ['another campaign', { ...coordinatorApp, dashboard: { member: { chapterID: 'chapter-b' } }, chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-b', selected: true }] }],
  ])('is never shown to %s, nor after the way back', async (_who, other) => {
    await write('Private to this issue');
    await close();
    for (const next of [other, coordinatorApp]) {
      await show(next);
      await open();
      expect(sheet().textContent).not.toContain('Private to this issue');
      await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
      expect(summary().value).toBe('');
      await close();
    }
  });

  it('is gone after signing out, also for the same person', async () => {
    await write('Private to this sign-in');
    await show(signedOut);
    await show(coordinatorApp, reads, 'login-2');
    await open();
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    expect(summary().value).toBe('');
  });

  it.each<[string, boolean]>([['landed', true], ['had no answer', false]])('says a save that %s after closing is not confirmed until it is known', async (_how, landed) => {
    let finish!: (error?: Error) => void;
    port.logContact.mockImplementationOnce(() => new Promise<void>((resolve, reject) => { finish = (error) => (error ? reject(error) : resolve()); }));
    await write('Sent just before closing');
    await press(getExposed(sheet(), 'Log contact'));
    await close();
    await open();
    expect(summary().value).toBe('Sent just before closing');
    expect(sheet().textContent).toContain('We could not confirm this contact was logged.');
    await act(async () => { finish(landed ? undefined : new Error('offline')); });
    await flush();
    if (landed) {
      expect(sheet().textContent).not.toContain('We could not confirm');
      expect(list()).toContain('G-101 · Overtime dispute');
    } else {
      expect(summary().value).toBe('Sent just before closing');
      expect(getExposed(sheet(), 'Save again')).toBeTruthy();
      // The other case is not held up by it.
      await press(getExposed(sheet(), 'Change issue'));
      await press(getExposed(sheet(), 'G-102 · Schedule notice'));
      expect(summary().value).toBe('');
    }
    expect(port.logContact).toHaveBeenCalledTimes(1);
  });
  it('holds Save again while the save from before closing still runs, so the call is logged once', async () => {
    let finish!: () => void;
    port.logContact.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    port.findContact.mockReset().mockResolvedValue(null);
    await write('Sent just before closing');
    await press(getExposed(sheet(), 'Log contact'));
    await close();
    await open();
    // Not on the case yet: the first request is still on its way.
    if (exposedNames(sheet()).includes('Save again')) await press(getExposed(sheet(), 'Save again'));
    await flush(); await flush();
    expect(port.logContact).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); });
    await flush();
    expect(sheet().textContent).not.toContain('We could not confirm');
    expect(port.logContact).toHaveBeenCalledTimes(1);
  });

  it('hands only the unsent issue to the verified password login; a late denial cannot remove it', async () => {
    let deny!: () => void;
    port.logContact.mockImplementationOnce(() => new Promise<void>((_, reject) => {
      deny = () => reject(new CoordinatorWriteError('coordinatorRole'));
    }));
    await write('Unsent in B', 'G-102 · Schedule notice');
    await press(getExposed(sheet(), 'Change issue'));
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    await press(getExposed(sheet(), 'Management'));
    await type(summary(), 'Sent in A');
    await press(getExposed(sheet(), 'Log contact'));
    await show(checking, { dashboard: false, memberships: false, staff: false });
    beginStepUpLogin('member-a', originalLogin).finish(replacementLogin);
    await show({ ...coordinatorApp, session: staffCaseTestSession('member-a', replacementLogin) }, reads, replacementLogin);
    expect(sheet()).toBeNull();
    await open();
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    expect(summary().value).toBe('');
    await press(getExposed(sheet(), 'Change issue'));
    await press(getExposed(sheet(), 'G-102 · Schedule notice'));
    await act(async () => { deny(); });
    expect(summary().value).toBe('Unsent in B');
  });

  it.each<'coordinatorRole' | 'mfa' | 'unavailable'>(['coordinatorRole', 'mfa', 'unavailable'])('applies a delayed %s denial at the right scope after switching issues', async reason => {
    let deny!: () => void;
    port.logContact.mockImplementationOnce(() => new Promise<void>((_, reject) => {
      deny = () => reject(new CoordinatorWriteError(reason));
    }));
    await write('Other summary', 'G-102 · Schedule notice');
    await press(getExposed(sheet(), 'Change issue'));
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    await press(getExposed(sheet(), 'Management'));
    await type(summary(), 'Pending summary');
    await press(getExposed(sheet(), 'Log contact'));
    await show({ ...coordinatorApp, privacyCovered: true });
    await show(coordinatorApp);
    await press(getExposed(sheet(), 'Change issue'));
    await press(getExposed(sheet(), 'G-102 · Schedule notice'));
    await act(async () => { deny(); });
    if (reason === 'unavailable') {
      expect(summary().value).toBe('Other summary');
      await press(getExposed(sheet(), 'Change issue'));
    } else {
      expect(sheet()).toBeNull();
      await open();
      await press(getExposed(sheet(), 'G-102 · Schedule notice'));
      expect(summary().value).toBe('');
      await press(getExposed(sheet(), 'Change issue'));
    }
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    expect(summary().value).toBe('');
  });

  async function lockWithCall() {
    let loseReply!: () => void;
    port.logContact.mockImplementationOnce(() => new Promise<void>((_, reject) => {
      loseReply = () => reject(new CoordinatorWriteError('failed'));
    }));
    await open();
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    await press(getExposed(sheet(), 'Management'));
    await type(summary(), 'Sol');
    await press(getExposed(sheet(), 'Log contact'));
    await show({ ...checking, privacyCovered: true, locked: true }, { dashboard: false, memberships: false, staff: false });
    expect(sheet()).toBeNull();
    return async () => { await act(async () => { loseReply(); }); };
  }

  it.each<'en' | 'es'>(['en', 'es'])('checks the original call after lock and a lost reply, even with a fresh time (%s)', async language => {
    const es = language === 'es';
    setPlatform(es ? 'ios' : 'android');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-14T15:00:00.123Z'));
      const loseReply = await lockWithCall();
      const sent = port.logContact.mock.calls[0]![1];
      vi.setSystemTime(new Date('2026-12-14T15:00:33Z'));
      await show({ ...coordinatorApp, memberLanguage: language });
      await press(getExposed(screen!.container, es ? 'Registrar una llamada' : 'Log a call'));
      await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
      expect(summary().value).toBe('');
      expect(getExposed(sheet(), es ? 'Guardando…' : 'Saving…').getAttribute('aria-disabled')).toBe('true');
      await press(getExposed(sheet(), es ? 'La gerencia' : 'Management'));
      await type(summary(), 'Sol');
      vi.setSystemTime(new Date('2026-12-14T15:01:36Z'));
      await loseReply();
      expect(port.findContact).not.toHaveBeenCalled();
      const again = es ? 'Guardar de nuevo' : 'Save again';
      expect(sheet().textContent).toContain(es ? 'No pudimos confirmar' : 'We could not confirm');
      expect(summary().value).toBe('Sol');
      port.findContact.mockRejectedValueOnce(new Error('offline'));
      await press(getExposed(sheet(), again));
      expect(sheet().textContent).toContain(es ? 'no se pudieron leer los contactos del asunto' : 'the issue’s contacts could not be read');
      expect(port.logContact).toHaveBeenCalledTimes(1);
      port.findContact.mockImplementationOnce(async (_, candidate) =>
        candidate.contactedAt.getTime() === sent.contactedAt.getTime() ? { type: sent.type, contactedAt: sent.contactedAt.toISOString() } : null);
      await press(getExposed(sheet(), again));
      expect(port.findContact.mock.calls[1]?.[1]).toEqual(sent);
      expect(sheet().textContent).toContain(es ? 'El contacto se registró: Teléfono' : 'The contact was logged: Phone');
      expect(port.logContact).toHaveBeenCalledTimes(1);
      expect(port.recordAccess).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('still checks the original instant after discarding a retyping mistake', async () => {
    const lose = await lockWithCall();
    await lose();
    await show(coordinatorApp);
    await open();
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    const sent = port.logContact.mock.calls[0]![1];
    port.findContact.mockImplementation(async (_, candidate) =>
      candidate.summary === sent.summary && candidate.contactedAt.getTime() === sent.contactedAt.getTime()
        ? { type: sent.type, contactedAt: sent.contactedAt.toISOString() } : null);
    await press(getExposed(sheet(), 'Management'));
    await type(summary(), 'Slo');
    await press(getExposed(sheet(), 'Save again'));
    expect(sheet().textContent).toContain('No contact matched');
    await press(getExposed(sheet(), 'Discard'));
    expect(summary().value).toBe('');
    await press(getExposed(sheet(), 'Management'));
    await type(summary(), 'Sol');
    port.findContact.mockRejectedValueOnce(new Error('offline'));
    await press(getExposed(sheet(), /^(Log contact|Save again)$/u));
    expect(port.logContact).toHaveBeenCalledTimes(1);
    expect(sheet().textContent).toContain('the issue’s contacts could not be read');
    await press(getExposed(sheet(), 'Save again'));
    expect(port.findContact.mock.calls.map(([, candidate]) => candidate.summary)).toEqual(['Slo', 'Sol', 'Sol']);
    expect(sheet().textContent).toContain('The contact was logged: Phone');
    expect(port.logContact).toHaveBeenCalledTimes(1);
  });

  it('keeps a lost reply under cover silent, checks only its issue and rechecks a non-match before writing', async () => {
    const loseReply = await lockWithCall();
    await loseReply();
    expect(sheet()).toBeNull();
    expect(port.findContact).not.toHaveBeenCalled();
    await show(coordinatorApp);
    await open();
    await press(getExposed(sheet(), 'G-102 · Schedule notice'));
    expect(list()).toContain('Log contact');
    expect(sheet().textContent).not.toContain('We could not confirm');
    await press(getExposed(sheet(), 'Change issue'));
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    expect(summary().value).toBe('');
    expect(sheet().textContent).toContain('We could not confirm the last contact was logged.');
    await press(getExposed(sheet(), 'Management'));
    await type(summary(), 'Sol');
    await press(getExposed(sheet(), 'Save again'));
    expect(sheet().textContent).toContain('No contact matched those details.');
    expect(port.logContact).toHaveBeenCalledTimes(1);
    await press(getExposed(sheet(), 'Save again'));
    expect(port.findContact).toHaveBeenCalledTimes(2);
    expect(port.findContact.mock.invocationCallOrder[1]).toBeLessThan(port.logContact.mock.invocationCallOrder[1]!);
    expect(port.logContact).toHaveBeenCalledTimes(2);
    expect(sheet().textContent).toContain('Contact logged.');
    await close();
    await open();
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    expect(list()).toContain('Log contact');
  });

  // After a lock only the instant and the key are left of an unanswered call.
  const again = async (language: 'en' | 'es', words: string) => {
    const t = nativeUiText(language);
    const lose = await lockWithCall();
    await lose();
    await show({ ...coordinatorApp, memberLanguage: language });
    await press(getExposed(screen!.container, language === 'es' ? 'Registrar una llamada' : 'Log a call')); await flush();
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    expect(sheet().textContent).toContain(language === 'es' ? 'Vuelve a indicar con quién fue' : 'Enter with whom it was');
    await press(getExposed(sheet(), t('Management')));
    await type(summary(), words);
    const tap = async (name: string) => { await press(getExposed(sheet(), name)); await flush(); await flush(); };
    return { t, tap, sent: () => port.logContact.mock.calls.map(([, input]) => input) };
  };

  it.each<'en' | 'es'>(['en', 'es'])('sends a call entered again after a lock under the key of the lost one, so only one of them is stored (%s)', async (language) => {
    const { t, tap, sent } = await again(language, 'Sol');
    await tap(t('Save again'));
    expect(sent()).toHaveLength(1);
    await tap(t('Save again'));
    expect(sent()).toHaveLength(2);
    expect(sent()[1]?.key).toBe(sent()[0]?.key);
    expect(port.findContact.mock.calls.map(([, input]) => input.key)).toEqual([sent()[0]?.key, sent()[0]?.key]);
  });

  it.each<'en' | 'es'>(['en', 'es'])('names an earlier call that is stored with other details, keeps the new words and sends them only as another call (%s)', async (language) => {
    const { t, tap, sent } = await again(language, 'Another call');
    port.findContact.mockResolvedValueOnce({ type: 'email', contactedAt: '2026-12-14T15:00:00Z', differs: true });
    await tap(t('Save again'));
    expect(sheet().textContent).toContain(language === 'es' ? 'Tu contacto anterior se registró: Correo electrónico, 14 dic 2026' : 'Your earlier contact was logged: Email, Dec 14, 2026');
    expect(sheet().textContent).toContain(language === 'es' ? 'Regístralo solo si es otro contacto.' : 'Log it only if it is another contact.');
    expect(sheet().textContent).not.toContain(t('Contact logged.'));
    expect(summary().value).toBe('Another call');
    expect(summary().disabled).toBe(false);
    expect(sent()).toHaveLength(1);
    // Closed and opened again, the words still stand under what is known of the earlier call.
    await close();
    await press(getExposed(screen!.container, language === 'es' ? 'Registrar una llamada' : 'Log a call')); await flush();
    expect(summary().value).toBe('Another call');
    expect(sheet().textContent).toContain(language === 'es' ? 'Tu contacto anterior se registró: Correo electrónico, 14 dic 2026' : 'Your earlier contact was logged: Email, Dec 14, 2026');
    expect(sent()).toHaveLength(1);
    // The stored call gets its access-history entry, as any found one does.
    expect(port.recordAccess).toHaveBeenCalledTimes(1);
    await tap(t('Log contact'));
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toMatchObject({ summary: 'Another call', with: 'management' });
    expect(sent()[1]?.key).not.toBe(sent()[0]?.key);
    expect(sheet().textContent).toContain(t('Contact logged.'));
  });

  describe.each<['en' | 'es', 'ios' | 'android']>([['en', 'ios'], ['es', 'ios'], ['en', 'android'], ['es', 'android']])('Discard beside an earlier call that is stored with other details (%s on %s)', (language, os) => {
    const earlier = language === 'es' ? 'Tu contacto anterior se registró' : 'Your earlier contact was logged';
    const openAgain = async () => { await press(getExposed(screen!.container, language === 'es' ? 'Registrar una llamada' : 'Log a call')); await flush(); };
    const named = async () => {
      const call = await again(language, 'The same call');
      setPlatform(os);
      expect(list()).not.toContain(call.t('Discard'));
      port.findContact.mockResolvedValueOnce({ type: 'email', contactedAt: '2026-12-14T15:00:00Z', differs: true });
      await call.tap(call.t('Save again'));
      expect(sheet().textContent).toContain(earlier);
      return call;
    };

    it('takes away only the new words, for good, and sends nothing', async () => {
      const { t, tap, sent } = await named();
      expect(sheet().textContent).toContain(language === 'es' ? 'Si es el mismo, Descartar quita solo lo que ingresaste aquí.' : 'If it is the same one, Discard removes only what is entered here.');
      await tap(t('Discard'));
      expect(summary().value).toBe('');
      expect(sheet().textContent).not.toContain(earlier);
      expect(list()).not.toContain(t('Discard'));
      await close();
      await openAgain();
      expect(list()).toContain('G-101 · Overtime dispute');
      await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
      expect(summary().value).toBe('');
      expect(sheet().textContent).not.toContain(earlier);
      expect(sent()).toHaveLength(1);
      expect(port.findContact).toHaveBeenCalledTimes(1);
      expect(port.recordAccess).toHaveBeenCalledTimes(1);
      // The next call is a new one, with a key of its own.
      await tap(t('Management'));
      await type(summary(), 'The next call');
      await tap(t('Log contact'));
      expect(sent()).toHaveLength(2);
      expect(sent()[1]).toMatchObject({ summary: 'The next call' });
      expect(sent()[1]?.key).not.toBe(sent()[0]?.key);
    });

    it('is there after the window was closed and opened again, and leaves the words of another issue', async () => {
      const { t, tap } = await named();
      await tap(t('Change issue'));
      await tap('G-102 · Schedule notice');
      expect(list()).not.toContain(t('Discard'));
      await type(summary(), 'Another issue');
      await tap(t('Change issue'));
      await tap('G-101 · Overtime dispute');
      await close();
      await openAgain();
      expect(summary().value).toBe('The same call');
      await tap(t('Discard'));
      expect(summary().value).toBe('');
      await tap(t('Change issue'));
      await tap('G-102 · Schedule notice');
      expect(summary().value).toBe('Another issue');
    });

    it('waits while the words are being sent as another call, and keeps them when that is refused', async () => {
      const { t, tap, sent } = await named();
      let refuse!: () => void;
      port.logContact.mockImplementationOnce(() => new Promise<void>((_, reject) => { refuse = () => reject(new CoordinatorWriteError('stepUp')); }));
      await tap(t('Log contact'));
      try {
        expect(getExposed(sheet(), t('Discard')).getAttribute('aria-disabled')).toBe('true');
        await press(getExposed(sheet(), t('Discard')));
        expect(summary().value).toBe('The same call');
      } finally { await act(async () => { refuse(); }); }
      await flush();
      expect(sheet().textContent).toContain(t('Sign in with your password to change this issue. Nothing was saved.'));
      expect(summary().value).toBe('The same call');
      await tap(t('Discard'));
      expect(summary().value).toBe('');
      expect(sent()).toHaveLength(2);
    });
  });

  it('does not warn about an earlier call when the first attempt was refused', async () => {
    await write('Sol');
    port.logContact.mockRejectedValueOnce(new CoordinatorWriteError('stepUp'));
    await press(getExposed(sheet(), 'Log contact'));
    expect(sheet().textContent).toContain('Sign in with your password');
    await show({ ...checking, locked: true }, { dashboard: false, memberships: false, staff: false });
    await show(coordinatorApp);
    await open();
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    expect(list()).toContain('Log contact');
    expect(sheet().textContent).not.toContain('We could not confirm');
  });

  it.each(['Discard', 'another lock'])('checks the original call after a refused retry and %s', async (reset) => {
    const { tap, sent } = await again('en', 'Sol');
    const original = sent()[0]!;
    await tap('Save again');
    port.logContact.mockRejectedValueOnce(new CoordinatorWriteError('stepUp'));
    await tap('Save again');
    expect(sent()).toHaveLength(2);
    expect(sheet().textContent).toContain('Sign in with your password');
    if (reset === 'Discard') {
      await tap('Discard');
    } else {
      await show({ ...checking, locked: true }, { dashboard: false, memberships: false, staff: false });
      await show(coordinatorApp);
      await open();
      await tap('G-101 · Overtime dispute');
    }
    expect(summary().value).toBe('');
    await tap('Management');
    await type(summary(), 'Sol');
    port.findContact.mockResolvedValueOnce({ type: 'phone', contactedAt: original.contactedAt.toISOString() });
    await press(getExposed(sheet(), /^(Log contact|Save again)$/u));
    expect(sent()).toHaveLength(2);
    expect(port.findContact.mock.calls[2]?.[1]).toEqual(original);
    expect(sheet().textContent).toContain('The contact was logged: Phone');
  });

  it('looks again when the lost call arrives just before the one entered instead of it', async () => {
    const { t, tap, sent } = await again('en', 'Another call');
    await tap(t('Save again'));
    port.logContact.mockRejectedValueOnce(new CoordinatorWriteError('failed'));
    port.findContact.mockResolvedValueOnce(null).mockResolvedValueOnce({ type: 'phone', contactedAt: '2026-12-14T15:00:00Z', differs: true });
    await tap(t('Save again'));
    expect(sent()).toHaveLength(2);
    expect(sheet().textContent).toContain('Your earlier contact was logged: Phone');
    expect(summary().value).toBe('Another call');
    expect(list()).toContain('Log contact');
  });

  it.each<[string, ChooserApp]>([
    ['sign-out', signedOut],
    ['role loss', memberApp],
    ['another person', { ...coordinatorApp, session: staffCaseTestSession('member-z') }],
    ['another campaign', { ...coordinatorApp, dashboard: { member: { chapterID: 'chapter-b' } }, chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-b', selected: true }] }],
    ['a replacement login', { ...coordinatorApp, session: staffCaseTestSession('member-a', replacementLogin) }],
  ])('a late lost reply cannot restore a mark after %s', async (_reason, next) => {
    const loseReply = await lockWithCall();
    await show(next, reads, next.session === coordinatorApp.session ? originalLogin : replacementLogin);
    await loseReply();
    await show(coordinatorApp);
    await open();
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    expect(summary().value).toBe('');
    expect(list()).toContain('Log contact');
    expect(port.findContact).not.toHaveBeenCalled();
  });

  it('keeps only the pending issue blocked after lock and does not delete re-entered text on settlement', async () => {
    let finish!: () => void;
    port.logContact.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    await write('Private pre-lock words');
    await press(getExposed(sheet(), 'Log contact'));
    await show({ ...checking, locked: true }, { dashboard: false, memberships: false, staff: false });
    await show(coordinatorApp);
    await write('Re-entered');
    expect(summary().value).toBe('Re-entered');
    await press(getExposed(sheet(), 'Saving…'));
    expect(port.logContact).toHaveBeenCalledTimes(1);
    await press(getExposed(sheet(), 'Change issue'));
    await press(getExposed(sheet(), 'G-102 · Schedule notice'));
    await press(getExposed(sheet(), 'Management'));
    await type(summary(), 'Different issue');
    await press(getExposed(sheet(), 'Log contact'));
    expect(port.logContact.mock.calls.map(([, input]) => input.caseID)).toEqual(['case-1', 'case-2']);
    await close();
    await act(async () => { finish(); });
    await open();
    await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
    expect(summary().value).toBe('Re-entered');
    expect(list()).toContain('Log contact');
  });

  // Seen on an iPhone 16e (December 31, 2026): at the largest text the warning
  // and every answer stood above or below what the window showed.
  describe('the window shows what it has to say', () => {
    const laidOut = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, OUTCOME_LAYOUT_MS + 20); }); });
    const after = (one: Element, other: Element) => Boolean(one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING);
    const words = {
      en: { choice: 'Log a call', lost: 'We could not confirm the last contact was logged.', again: 'Save again', none: 'No contact matched those details.', found: 'The contact was logged: Phone', log: 'Log contact', empty: 'Choose a contact type and direction' },
      es: { choice: 'Registrar una llamada', lost: 'No pudimos confirmar que se registró el último contacto.', again: 'Guardar de nuevo', none: 'Ningún contacto coincidió con esos datos.', found: 'El contacto se registró: Teléfono', log: 'Registrar contacto', empty: 'Elige' },
    };
    const notice = (text: string) => [...sheet().querySelectorAll('[role="alert"]')].find((one) => one.textContent?.includes(text))!;
    const openIn = async (language: 'en' | 'es') => {
      await show({ ...coordinatorApp, memberLanguage: language });
      await press(getExposed(screen!.container, words[language].choice));
      await flush();
      await press(getExposed(sheet(), 'G-101 · Overtime dispute'));
      await laidOut();
    };
    beforeEach(() => { port.shown = []; });

    describe.each<['en' | 'es', 'ios' | 'android']>([['en', 'ios'], ['es', 'ios'], ['en', 'android'], ['es', 'android']])('%s on %s', (language, os) => {
      const say = words[language];
      it('asks for the details above them when it is opened again, and shows each answer to Save again', async () => {
        const lose = await lockWithCall();
        setPlatform(os);
        await lose();
        await openIn(language);
        expect(after(notice(say.lost), sheet().querySelector('[role="radiogroup"]')!)).toBe(true);
        expect(port.shown).toEqual([expect.stringContaining(say.lost)]);
        expect(notice(say.lost).textContent).toContain(language === 'es' ? 'Vuelve a indicar con quién fue' : 'Enter with whom it was');
        await press(getExposed(sheet(), language === 'es' ? 'La gerencia' : 'Management'));
        await type(summary(), 'Sol');
        await laidOut();
        expect(port.shown).toHaveLength(1);
        await press(getExposed(sheet(), say.again));
        await laidOut();
        expect(sheet().textContent).not.toContain(say.lost);
        expect(after(summary(), notice(say.none))).toBe(true);
        expect(port.shown.at(-1)).toContain(say.none);
        port.findContact.mockResolvedValueOnce({ type: 'phone', contactedAt: '2026-12-14T15:00:00Z' });
        await press(getExposed(sheet(), say.again));
        await laidOut();
        expect(port.shown.at(-1)).toContain(say.found);
        expect(port.logContact).toHaveBeenCalledTimes(1);
      });
    });

    it('never moves the field or the page while somebody writes: the warning then stands by the button, and stays there', async () => {
      const lose = await lockWithCall();
      await openIn('en');
      await act(async () => { summary().focus(); });
      await type(summary(), 'Sol');
      await lose();
      await laidOut();
      expect(after(summary(), notice(words.en.lost))).toBe(true);
      await act(async () => { summary().blur(); });
      await laidOut();
      expect(after(summary(), notice(words.en.lost))).toBe(true);
      expect(port.shown.filter((text) => text.includes(words.en.lost))).toHaveLength(0);
    });

    it('shows why an empty summary was refused, at each press', async () => {
      await openIn('en');
      await press(getExposed(sheet(), 'Management'));
      for (let time = 1; time <= 2; time += 1) {
        await press(getExposed(sheet(), 'Log contact'));
        await laidOut();
        expect(port.shown).toHaveLength(time);
        expect(port.shown.at(-1)).toContain(words.en.empty);
      }
      expect(port.logContact).not.toHaveBeenCalled();
    });
  });
});
