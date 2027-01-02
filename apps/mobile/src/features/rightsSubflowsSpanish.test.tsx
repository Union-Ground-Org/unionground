import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import type { LivedInRights } from '../services/livedIn';
import { act, createElement as h, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubPlainRequire } from '../testing/plainRequire';
import { exposedNames, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

// UX-UG-NATIVE-RIGHTS-SUBFLOWS-POLISH-BATCH-20261111 (#8305): the
// rights screen's saved-place (bookmark) and steward-request subflows follow
// the saved member language on iPhone and Android. Chapter-published lesson
// titles, steps and scripts stay in their publication language.
const app = vi.hoisted(() => ({ language: 'es' as 'en' | 'es', epoch: 0, chapterTerm: undefined as string | undefined }));
const load = vi.hoisted(() => ({ rights: vi.fn(), request: vi.fn(), save: vi.fn(), clear: vi.fn(), progress: vi.fn() }));
const place = vi.hoisted(() => ({ available: true, bookmark: { lessonID: 'weingarten', anchor: 'steps' } as { lessonID: string; anchor: string } | null }));
// The survey card and unit editors import the shared draft hook, whose attempt keys come from expo-crypto (#9240 pull request D).
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
// #13175: the staff survey results reached through LiveLivedInScreens draw a Pareto chart with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../lib/config', () => ({ mobileConfig: { supabaseUrl: '' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }) }));
vi.mock('../lib/screenBack', () => ({ useScreenBackInterceptor: () => {} }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  memberLanguage: app.language, mode: 'authenticated', session: { user: { id: 'member-a' }, access_token: 'fixture-a' }, organizationID: 'org-a',
  regionalFormats: { country: 'US', dateOrder: 'MDY', clock: 'h12' },
  chapterMemberships: [{ chapterID: `chapter-${app.epoch}`, selected: true }],
  sessionRestricted: false, captureAuthenticatedSessionGuard: () => { const epoch = app.epoch; return () => epoch === app.epoch; }, authorizedRoles: ['member'],
  dashboard: { member: { chapterID: `chapter-${app.epoch}` } }, sampleHat: null, liveSampleBackend: false,
}) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../components/PinnedHeader', () => ({ usePinnedHeaderChrome: () => null }));
// No explicit type argument on original(): Semgrep's TypeScript parser
// rejects `original<…>()` and the security scan fails on the parse error.
vi.mock('./RightsResumeReading', async (original) => ({
  ...(await original() as Record<string, unknown>),
  rightsBookmarks: {},
  useRightsReadingScope: () => ({ key: 'scope' }),
  useRightsBookmark: () => ({ available: place.available, bookmark: place.bookmark, readFailed: false, save: load.save, clear: load.clear, refresh: () => {} }),
}));
const referral = vi.hoisted(() => ({
  log: false, filing: false, directory: false, kind: 'incident', closed: undefined as (() => void) | undefined,
}));
vi.mock('../services/payProofLog', () => ({
  loadMobileEvidenceLog: async () => ({
    enabled: true, timeZone: 'America/Chicago', cases: [],
    entries: [{ id: 'e1', entryKind: referral.kind, title: 'Private entry', notes: 'Private notes',
      sharedWithSteward: false, attachedCaseId: null, files: [], recordedAt: '2026-12-14T22:20:00Z' }],
  }),
}));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ open, onClose, onClosed, children }: {
    open: boolean; onClose: () => void; onClosed?: () => void; children: ReactNode;
  }) => {
    if (!open) return null;
    if (onClosed) referral.closed = onClosed;
    return h('div', { role: 'dialog' }, h('button', { 'aria-label': 'Close sheet', onClick: onClose }), children);
  },
}));
vi.mock('../components/SourceLine', () => ({ SourceLine: () => null }));
vi.mock('../services/memberSwitches', async (original) => ({
  ...(await original() as typeof import('../services/memberSwitches')),
  useMemberOrganizationSwitchRead: (key: string, fallback: boolean) => key === 'features.rights.pay_and_proof_log'
    ? referral.log : key === 'features.cases.wage_claim_deadlines' ? referral.filing : key === 'features.rights.where_to_file' ? referral.directory : fallback,
  useMemberChapterLabel: (active: boolean) => active ? app.chapterTerm : undefined,
}));
vi.mock('./TaskDocumentHandoffProvider', () => ({ useTaskDocumentHandoff: () => ({ active: false, pending: null }) }));
vi.mock('./WorkFilterPresetsCard', () => ({ WorkFilterButton: () => null, WorkFilterPresetsCard: () => null }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null, NativeCoachMark: () => null, NativeOrgStartGuide: () => null }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('../components/AskCompassButton', () => ({ AskCompassButton: () => null }));
vi.mock('../components/AttachmentPanel', () => ({ AttachmentPanel: () => null }));
vi.mock('../components/QuarterlySurveyGate', () => ({ QuarterlySurveyGate: () => null }));
vi.mock('./ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({ onScrollProgress: undefined }) }));
vi.mock('./learning/LearningContentManager', () => ({ LearningContentManager: () => null }));
vi.mock('./learning/LearningLibrarySection', () => ({ LearningLibrarySection: () => null }));
vi.mock('./CaseRowTopicCards', () => ({ ChapterCaseRowTopicCard: () => null }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => null }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), select: vi.fn(), warning: vi.fn() } }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => null, session?.user?.id ?? 'member-a'),  loadMobileMemberReportCard: vi.fn() }));
vi.mock('../services/memberSurveys', () => ({ loadMobileMemberSurveys: vi.fn(), saveMobileSurveySession: vi.fn(), submitMobileSurveySession: vi.fn() }));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(), isCalendarExportAvailable: () => false }));
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: () => null }));
vi.mock('../services/livedIn', async (original) => ({
  loadMobileRightsHistory: load.rights, requestMobileSteward: load.request, saveMobileRightsProgress: load.progress,
  rewardKindLabel: (await original() as typeof import('../services/livedIn')).rewardKindLabel,
}));

import { LiveLivedInScreen } from './LiveLivedInScreens';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { notificationDestination } from '../lib/notificationKinds';
import { nativeUiText } from '../lib/nativeUiCopy';

const rights = (requestStatus: string | null, steps = ['Ask for a committee member', 'Stay calm']): LivedInRights => ({
  lessons: [{
    id: 'weingarten', label: 'Weingarten', title: 'Weingarten rights', description: 'Ask for a committee member before an investigatory meeting.',
    steps, script: 'I request my committee member.', completedSteps: [0], requestStatus,
  }],
  articles: [],
});

afterAll(stubPlainRequire({ '../lib/config': { mobileConfig: { supabaseUrl: '' } } }));
let screen: Rendered | null = null;
beforeEach(() => { app.language = 'es'; app.epoch = 0; app.chapterTerm = undefined; place.available = true; place.bookmark = { lessonID: 'weingarten', anchor: 'steps' }; load.rights.mockReset(); load.request.mockReset(); load.save.mockReset(); load.clear.mockReset(); load.progress.mockReset(); });
afterEach(async () => {
  await screen?.unmount(); screen = null; setPlatform('ios');
  referral.log = false; referral.filing = false; referral.directory = false; referral.closed = undefined;
});
async function retireScope() {
  const previousReads = load.rights.mock.calls.length;
  app.epoch += 1;
  await screen!.rerender(h(LiveLivedInScreen, { featureKey: 'rights' }));
  // A new chapter must read its own eligibility before the old reply settles.
  expect(load.rights).toHaveBeenCalledTimes(previousReads + 1);
}
const names = () => exposedNames(screen!.container).map((name) => name.startsWith('Read lesson:') ? 'Read lesson' : name.startsWith('Leer lección:') ? 'Leer lección' : name);
const named = (name: string) => [...screen!.container.querySelectorAll('[aria-label]')].find((node) => node.getAttribute('aria-label') === name || (['Read lesson', 'Leer lección'].includes(name) && node.getAttribute('aria-label')?.startsWith(`${name}:`))) as HTMLElement;
async function open(requestStatus: string | null = null, steps?: string[]) {
  load.rights.mockResolvedValue(rights(requestStatus, steps));
  screen = await render(h(LiveLivedInScreen, { featureKey: 'rights' }));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

describe.each<'ios' | 'android'>(['ios', 'android'])('private log referrals on %s', (platform) => {
  it('opens the private filing reminder in the released log without an entry or issue identifier', async () => {
    setPlatform(platform);
    app.language = 'en';
    const href = notificationDestination('deadlines', 'deadline.private.reminder');
    expect(href).toBe('/feature/rights?source=pay-and-proof');
    expect(notificationDestination('deadlines', 'casework.deadline.reminder')).toBe('/work');
    const sourceID = href?.split('source=')[1];
    const page = () => h(LiveLivedInScreen, { featureKey: 'rights', sourceID });
    load.rights.mockResolvedValue(rights(null));
    screen = await render(page());
    expect(screen.container.textContent).not.toContain('Private entry');
    referral.log = true;
    await screen.rerender(page());
    expect(names()).toContain('Open Pay and proof log');
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    referral.filing = true;
    await screen.rerender(page());
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(screen.container.querySelector('[role="dialog"]')?.textContent).toContain('Private entry');
    // The log opens; its filing buttons stay hidden for now (#15633).
    expect(names()).not.toContain('Retaliation filing deadlines');
    await press(named('Close sheet'));
    await screen.rerender(page());
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    await press(named('Read lesson'));
    expect(names()).toContain('All rights lessons');
    await press(named('All rights lessons'));
    expect(names()).toContain('Open Pay and proof log');
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    await press(named('Open Pay and proof log'));
    expect(screen.container.querySelector('[role="dialog"]')?.textContent).toContain('Private entry');
  });

  it.each<'en' | 'es'>(['en', 'es'])('opens the selected state agency and filing window after dismissal in %s', async (language) => {
    setPlatform(platform);
    app.language = language;
    const es = language === 'es';
    const log = es ? 'Abrir registro de pago y pruebas' : 'Open Pay and proof log';
    const action = es ? 'Dónde presentar en tu estado' : 'Where to file in your state';
    const retaliation = es ? 'Represalias laborales' : 'Labor retaliation';
    const wages = es ? 'Salarios impagos' : 'Unpaid wages';
    referral.log = true;
    referral.kind = 'incident';
    await open();
    await press(named(log));
    expect(screen!.container.textContent).toContain('Private entry');
    expect(names()).not.toContain(action);
    referral.directory = true;
    await screen!.rerender(h(LiveLivedInScreen, { featureKey: 'rights' }));

    for (const kind of ['incident', 'incident', 'pay_stub']) {
      referral.kind = kind;
      if (!named(action)) await press(named(log));
      await press(named(action));
      if (kind === 'incident') await press(named(retaliation));
      expect(screen!.container.querySelector('[role="dialog"]')).toBeNull();
      await act(async () => { referral.closed!(); });
      await act(async () => { await vi.dynamicImportSettled(); });
      expect(names()).toContain('California (CA)');
      await press(named('California (CA)'));
      await act(async () => { await vi.dynamicImportSettled(); });
      const text = screen!.container.querySelector('[role="dialog"]')!.textContent!;
      expect(text).not.toContain('Private notes');
      expect(text).toContain('California Department of Industrial Relations');
      expect(text).toContain(wages);
      expect(text).toContain(retaliation);
      expect(text.indexOf(retaliation) < text.indexOf(wages)).toBe(kind === 'incident');
      const firstWindow = text.split(es ? 'Plazo para presentar: ' : 'Filing window: ')[1];
      expect(firstWindow).toMatch(kind === 'incident' ? /^1 (year|año)/ : /^3 (years|años)/);
      await press(named('Close sheet'));
    }
  });
});

// #11607: a lesson's category label is an app-owned term and a join key.
// The card and the reading view show it in the reader's language, leave the
// legal terms of art as they are, and keep the stored label untouched.
it.each<['en' | 'es', string[], string]>([
  ['en', ['HARASSMENT', 'PIP / ACCURACY NOTICE', 'SAFETY', 'LOUDERMILL'], 'SAFETY · 1/2 STEPS'],
  ['es', ['ACOSO', 'PIP / AVISO DE EXACTITUD', 'SEGURIDAD', 'LOUDERMILL'], 'SEGURIDAD · 1/2 PASOS'],
])('shows rights lesson category labels in %s on the card and in the reading view', async (language, labels, readingEyebrow) => {
  app.language = language;
  place.bookmark = null;
  const lesson = rights(null).lessons[0]!;
  const lessons = [
    { ...lesson, id: 'harassment', label: 'Harassment' },
    { ...lesson, id: 'pip', label: 'PIP / Accuracy Notice' },
    { ...lesson, id: 'safety', label: 'Safety' },
    { ...lesson, id: 'loudermill', label: 'Loudermill' },
  ];
  load.rights.mockResolvedValue({ lessons, articles: [] });
  screen = await render(h(LiveLivedInScreen, { featureKey: 'rights' }));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  const text = screen.container.textContent ?? '';
  for (const label of labels) expect(text).toContain(label);
  if (language === 'es') for (const english of ['HARASSMENT', 'ACCURACY NOTICE', 'SAFETY']) expect(text).not.toContain(english);
  // #12808: the safety checklist comes first and says it is urgent; the
  // script to say aloud sits under its own label.
  const urgent = language === 'es' ? 'SEGURIDAD · URGENTE' : 'SAFETY · URGENT';
  expect(text.indexOf(urgent)).toBeGreaterThan(-1);
  expect(text.indexOf(urgent)).toBeLessThan(text.indexOf(labels[0]!));
  expect(text).not.toContain(language === 'es' ? 'DI ESTO' : 'SAY THIS');
  await press(named(nativeUiText(language)('Read lesson')));
  expect(screen!.container.textContent).toContain(language === 'es' ? 'DI ESTO' : 'SAY THIS');
  expect(screen.container.textContent).toContain(readingEyebrow);
  expect(lessons.map((row) => row.label)).toEqual(['Harassment', 'PIP / Accuracy Notice', 'Safety', 'Loudermill']);
});

it.each<['en' | 'es', string, string]>([
  ['en', 'Loading rights', 'Getting your latest history.'],
  ['es', 'Cargando derechos', 'Obteniendo tu historial más reciente.'],
])('keeps the rights loading heading and subtitle in %s', async (language, heading, subtitle) => {
  app.language = language;
  let finish!: (value: LivedInRights) => void;
  load.rights.mockReturnValue(new Promise<LivedInRights>((resolve) => { finish = resolve; }));
  screen = await render(h(LiveLivedInScreen, { featureKey: 'rights' }));
  const loading = screen.container.textContent;
  await act(async () => { finish(rights(null)); });
  expect(loading).toContain(heading);
  expect(loading).toContain(subtitle);
  expect(screen.container.textContent).not.toContain(subtitle);
});

it.each<['en' | 'es', string, string, string]>([
  ['en', 'Learn your rights, practice what to say, and get help from a committee member.', 'Branch content is shown in its published language.', 'Save my place works once a branch is selected for this account.'],
  ['es', 'Aprende tus derechos, practica qué decir y pide ayuda al comité.', 'El contenido de la campaña se muestra en el idioma publicado.', 'Podrás guardar tu posición cuando selecciones una campaña para esta cuenta.'],
])('uses the right term for rights guidance in %s without rewriting published text', async (language, intro, guidance, savedPlace) => {
  app.language = language;
  app.chapterTerm = 'Branch';
  place.available = false;
  place.bookmark = null;
  load.rights.mockResolvedValue({ ...rights(null), articles: [{
    id: 'article-a', slug: 'chapter-rights', ref: 'A-1', title: 'Campaign rights bulletin', body: 'Published campaign article text.', updatedAt: '2026-11-03T07:57:41Z',
  }] });
  screen = await render(h(LiveLivedInScreen, { featureKey: 'rights' }));
  expect(screen.container.textContent).toContain(intro);
  expect(screen.container.textContent).toContain(guidance);
  expect(screen.container.textContent).toContain('Campaign rights bulletin');
  expect(screen.container.textContent).toContain('Published campaign article text.');
  await press(named(nativeUiText(language)('Read lesson')));
  expect(screen.container.textContent).toContain(savedPlace);
});

it('uses Spanish for the update time on a linked rights article', async () => {
  load.rights.mockResolvedValue({ lessons: [], articles: [{
    id: 'article-a', slug: 'workplace-rights', ref: 'A-1', title: 'Workplace rights', body: 'Published article text.',
    updatedAt: '2026-11-03T07:57:41Z',
  }] });
  screen = await render(h(LiveLivedInScreen, { featureKey: 'rights', sourceID: 'kb:workplace-rights' }));
  await act(async () => { await Promise.resolve(); });
  expect(screen.container.textContent).toContain('Actualizado: 3 nov 2026');
  expect(screen.container.textContent).toContain('Published article text.');
});

describe.each(['ios', 'android'] as const)('rights saved place and committee member request on %s', (os) => {
  it('reloads acknowledged progress while its composing scope remains current', async () => {
    setPlatform(os); app.language = 'en';
    await open();
    await press(named(nativeUiText(app.language)('Read lesson')));
    await press(named('Stay calm'));
    expect(load.progress).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'weingarten', [0, 1]);
    expect(load.rights).toHaveBeenCalledTimes(2);
  });

  it('does not reload an acknowledged save after its composing scope retires', async () => {
    setPlatform(os); app.language = 'en';
    await open();
    await press(named(nativeUiText(app.language)('Read lesson')));
    let finish!: () => void;
    load.progress.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    await press(named('Stay calm'));
    await retireScope();
    await act(async () => { finish(); });
    expect(load.progress).toHaveBeenCalledTimes(1);
    expect(load.rights).toHaveBeenCalledTimes(2);
  });

  it('does not apply a history read completed after its composing scope retires', async () => {
    setPlatform(os); app.language = 'en';
    await open();
    await press(named(nativeUiText(app.language)('Read lesson')));
    let finish!: (value: LivedInRights) => void;
    load.rights.mockReturnValueOnce(new Promise<LivedInRights>((resolve) => { finish = resolve; }));
    await press(named('Stay calm'));
    await retireScope();
    await act(async () => { finish(rights(null, ['Replacement account detail'])); });
    expect(load.rights).toHaveBeenCalledTimes(3);
    expect(screen!.container.textContent).not.toContain('Replacement account detail');
    await press(named('Read lesson'));
    expect(screen!.container.textContent).toContain('Stay calm');
  });

  it('does not reload an acknowledged committee member request after its composing scope retires', async () => {
    setPlatform(os); app.language = 'en';
    await open();
    await press(named(nativeUiText(app.language)('Read lesson')));
    let finish!: () => void;
    load.request.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    await press(named('Request a committee member'));
    await retireScope();
    await act(async () => { finish(); });
    expect(load.request).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'weingarten');
    expect(load.rights).toHaveBeenCalledTimes(2);
  });

  it('does not apply the steward-request reload after its composing scope retires', async () => {
    setPlatform(os); app.language = 'en';
    await open();
    await press(named(nativeUiText(app.language)('Read lesson')));
    let finish!: (value: LivedInRights) => void;
    load.rights.mockReturnValueOnce(new Promise<LivedInRights>((resolve) => { finish = resolve; }));
    await press(named('Request a committee member'));
    await retireScope();
    await act(async () => { finish(rights('requested', ['Replacement account detail'])); });
    expect(load.rights).toHaveBeenCalledTimes(3);
    expect(screen!.container.textContent).not.toContain('Replacement account detail');
    await press(named('Read lesson'));
    expect(screen!.container.textContent).toContain('Stay calm');
  });

  it('holds a committee member request until its own pending write settles after workspace retirement', async () => {
    setPlatform(os);app.language='en';await open();
    await press(named(nativeUiText(app.language)('Read lesson')));let finish!:()=>void;
    load.request.mockReturnValue(new Promise<void>(resolve=>{finish=resolve;}));
    await press(named('Request a committee member'));expect(load.request).toHaveBeenCalledTimes(1);
    await retireScope();await press(named('Read lesson'));await press(named('Request a committee member'));expect(load.request).toHaveBeenCalledTimes(1);
    await act(async()=>{finish();});
    expect(names()).toContain('Request a committee member');
    expect(screen!.container.textContent).not.toContain('Committee requested');
    expect(load.request).toHaveBeenCalledOnce();
    await press(named('Request a committee member'));
    expect(load.request).toHaveBeenCalledTimes(2);
  });

  it('speaks the saved Spanish on the saved-place card and the committee member request, keeping the lesson as published', async () => {
    setPlatform(os);
    await open('acknowledged');
    const text = screen!.container.textContent ?? '';
    expect(text).toContain('Continuar leyendo');
    expect(text).toContain('Tu posición guardada en Weingarten rights.');
    expect(names()).toEqual(expect.arrayContaining(['Continuar leyendo', 'Borrar la posición guardada']));
    expect(text).toContain('1 de 2 pasos');
    // Chapter-published lesson content stays in its publication language.
    expect(text).toContain('Weingarten rights');
    await press(named('Leer lección'));
    expect(names()).toContain('El comité confirmó que recibió la solicitud');
    expect(screen!.container.textContent).toContain('Ask for a committee member before an investigatory meeting.');
    expect(text).not.toContain('Committee acknowledged');
    expect(text).not.toContain('Clear saved place');
  });

  it('offers the committee member request in Spanish and keeps the request wired to the lesson', async () => {
    setPlatform(os);
    load.request.mockResolvedValue(undefined);
    await open(null);
    await press(named('Leer lección'));
    expect(names()).toContain('Solicitar un miembro del comité');
    load.rights.mockResolvedValue(rights('requested'));
    await press(named('Solicitar un miembro del comité'));
    await act(async () => { await Promise.resolve(); });
    expect(load.request).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'weingarten');
    expect(names()).toContain('Se solicitó apoyo del comité');
  });

  it('reports a saved place that could not be cleared in Spanish', async () => {
    setPlatform(os);
    load.clear.mockRejectedValue(new Error('storage'));
    await open(null);
    await press(named('Borrar la posición guardada'));
    await act(async () => { await Promise.resolve(); });
    expect(screen!.container.textContent).toContain('No se pudo borrar tu posición guardada en este dispositivo. Inténtalo de nuevo.');
  });

  // Ledger 110: a one-step lesson counts in the singular, in both languages;
  // the two-step lesson above keeps '1 de 2 pasos'. #12808: a finished
  // one-step lesson says so in the singular.
  it('counts a one-step lesson in the singular', async () => {
    setPlatform(os);
    await open(null, ['Ask for a committee member']);
    const text = screen!.container.textContent ?? '';
    expect(text).toContain('Listo');
    expect(text).not.toContain('Todos los pasos listos');
  });

  it('counts a one-step lesson in the singular for an English profile too', async () => {
    setPlatform(os);
    app.language = 'en';
    await open(null, ['Ask for a committee member']);
    const text = screen!.container.textContent ?? '';
    expect(text).toContain('Done');
    expect(text).not.toContain('All steps done');
  });

  it('words the saved-place step eyebrow in the singular for one step', () => {
    const es = nativeUiText('es');
    expect(es('{label} · {done}/{total} STEP', { label: 'WEINGARTEN', done: 1, total: 1 })).toBe('WEINGARTEN · 1/1 PASO');
    expect(es('{label} · {done}/{total} STEPS', { label: 'WEINGARTEN', done: 1, total: 2 })).toBe('WEINGARTEN · 1/2 PASOS');
    // The saved-place card picks the key by the lesson's step count.
    expect(readFileSync(join(__dirname, 'RightsResumeReading.tsx'), 'utf8'))
      .toContain("lesson.steps.length === 1 ? '{label} · {done}/{total} STEP' : '{label} · {done}/{total} STEPS'");
  });

  it('keeps English for an English profile', async () => {
    setPlatform(os);
    app.language = 'en';
    await open('requested');
    expect(names()).toEqual(expect.arrayContaining(['Continue reading', 'Clear saved place']));
    expect(screen!.container.textContent).toContain('1 of 2 steps');
  });
});
