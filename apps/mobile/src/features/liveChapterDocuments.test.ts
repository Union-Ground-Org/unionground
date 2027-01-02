import * as React from 'react';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';
// The survey card and unit editors import the shared draft hook, whose attempt keys come from expo-crypto (#9240 pull request D).
// LiveLivedInScreens' task cards open the shared BottomSheet (#13178), whose
// safe-area and gesture imports need the native runtime; it is proven in
// bottomSheet.screen.test.tsx.
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('../components/SectionBeside', () => ({ useSectionPair: () => null, SectionBeside: 'SectionBeside' }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));

// BUG-UG-NATIVE-CHAPTER-DOCUMENTS-HAVE-NO-OPEN-ACTION-20261111 (#8283):
// My chapter listed a published contract with no way to open it. The shipped
// screen (shared by Android and iPhone) runs on a small synchronous hook host,
// as in eventsListKeepsPosition.test.ts; the chapter reads are mocked and the
// document read is the same port the screen uses, so no permission is widened.
const host = vi.hoisted(() => {
  type Slot = { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void };
  const slots: Slot[] = []; let cursor = 0; const pending: Array<() => void> = [];
  const changed = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) => !a || !b || a.length !== b.length || a.some((value, i) => value !== b[i]);
  const slot = () => { const index = cursor++; return slots[index] ?? (slots[index] = {}); };
  return {
    start: () => { cursor = 0; },
    dispose: () => { slots.forEach((entry) => entry.cleanup?.()); slots.length = 0; pending.length = 0; },
    flush: () => { pending.splice(0).forEach((effect) => effect()); },
    useState: (initial: unknown) => {
      const entry = slot(); if (!('value' in entry)) entry.value = typeof initial === 'function' ? (initial as () => unknown)() : initial;
      return [entry.value, (next: unknown) => { entry.value = typeof next === 'function' ? (next as (value: unknown) => unknown)(entry.value) : next; }];
    },
    useRef: (initial: unknown) => { const entry = slot(); if (!('value' in entry)) entry.value = { current: initial }; return entry.value; },
    useMemo: (factory: () => unknown, deps: readonly unknown[]) => { const entry = slot(); if (changed(entry.deps, deps)) { entry.value = factory(); entry.deps = deps; } return entry.value; },
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => {
      const entry = slot(); if (changed(entry.deps, deps)) { entry.deps = deps; pending.push(() => { entry.cleanup?.(); entry.cleanup = effect() || undefined; }); }
    },
    // The handler the screen registers for header Back and Android hardware Back.
    back: { handler: null as null | (() => boolean) },
    // The stack options the screen sets; iOS's edge swipe is gestureEnabled.
    navigation: { setOptions: vi.fn() },
    epoch: 0,
    receipt: vi.fn(),
    history: vi.fn(),
    document: vi.fn(),
    app: { captureAuthenticatedSessionGuard: (): (() => boolean) => { const epoch = host.epoch; return () => host.epoch === epoch; }, authorizedRoles: ['member'], dashboard: { member: { chapterID: 'chapter-a' } }, memberLanguage: 'en' as 'en' | 'es', mode: 'live', sampleHat: null as 'member' | null, liveSampleBackend: false },
  };
});
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null, NativeCoachMark: () => null, NativeOrgStartGuide: () => null }));
vi.mock('react', async (original) => ({ ...await original<typeof React>(), useState: host.useState, useRef: host.useRef, useMemo: host.useMemo, useCallback: (callback: unknown, deps: readonly unknown[]) => host.useMemo(() => callback, deps), useEffect: host.useEffect, useLayoutEffect: host.useEffect }));
// #13175: the staff survey results reached through LiveLivedInScreens draw a Pareto chart with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', () => ({ View: 'View', Text: 'Text', TextInput: 'TextInput', Pressable: 'Pressable', Platform: { OS: 'android' }, StyleSheet: { create: (value: unknown) => value } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => host.navigation }));
vi.mock('../lib/screenBack', () => ({ useScreenBackInterceptor: (handler: null | (() => boolean)) => { host.back.handler = handler; } }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York' }) }));
vi.mock('../components/ui', () => ({ Body: 'Body', Button: 'Button', Card: 'Card', Heading: 'Heading', Notice: 'Notice', Screen: 'Screen', StateMessage: 'StateMessage' }));
vi.mock('./RightsResumeReading', () => ({ ContinueReadingCard: 'ContinueReadingCard', RightsReadingSections: 'RightsReadingSections', rightsBookmarks: {}, useRightsBookmark: () => null, useRightsReadingScope: () => null }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: 'WorkflowActions' }));
vi.mock('../components/AskCompassButton', () => ({ AskCompassButton: 'AskCompassButton' }));
vi.mock('../components/AttachmentPanel', () => ({ AttachmentPanel: 'AttachmentPanel' }));
vi.mock('../components/QuarterlySurveyGate', () => ({ QuarterlySurveyGate: 'QuarterlySurveyGate' }));
vi.mock('./ContextualPulseCard', () => ({ ContextualPulseCard: 'ContextualPulseCard', useNativeContextualPulse: () => null }));
vi.mock('./learning/LearningContentManager', () => ({ LearningContentManager: 'LearningContentManager' }));
vi.mock('./learning/LearningLibrarySection', () => ({ LearningLibrarySection: 'LearningLibrarySection' }));
vi.mock('./TaskDocumentHandoffProvider', () => ({ useTaskDocumentHandoff: () => ({ active: false, pending: null }) }));
vi.mock('./CaseRowTopicCards', () => ({ ChapterCaseRowTopicCard: 'ChapterCaseRowTopicCard' }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => null }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), select: vi.fn() } }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => stubSessionWriter(() => null, 'member-a'), loadMobileMemberReportCard: vi.fn() }));
vi.mock('../services/memberSurveys', () => ({ loadMobileMemberSurveys: vi.fn(), saveMobileSurveySession: vi.fn(), submitMobileSurveySession: vi.fn() }));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(), isCalendarExportAvailable: () => false }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../state/AppProvider', () => ({ useApp: () => host.app }));
vi.mock('../services/livedIn', () => ({
  loadMobileChapterHistory: host.history, loadMobileChapterDocument: host.document, markMobileBroadcastRead: host.receipt,
}));

import { LiveLivedInScreen } from './LiveLivedInScreens';

type Node = React.ReactElement<Record<string, unknown> & { children?: React.ReactNode }>;
function elements(node: React.ReactNode): Node[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!React.isValidElement(node)) return [];
  const element = node as Node;
  return [element, ...elements(element.props.children)];
}
function textOf(tree: React.ReactNode): string {
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree);
  if (Array.isArray(tree)) return tree.map(textOf).join(' ');
  return React.isValidElement(tree) ? textOf((tree as Node).props.children) : '';
}
function render(sourceID?: string): React.ReactNode {
  host.start();
  const outer = LiveLivedInScreen({ featureKey: 'chapter', sourceID }) as Node;
  const tree = (outer.type as (props: unknown) => React.ReactNode)(outer.props);
  host.flush();
  return tree;
}
async function settle() { for (let i = 0; i < 12; i += 1) await Promise.resolve(); }
async function rendered(sourceID?: string) { render(sourceID); await settle(); return render(sourceID); }
type ButtonProps = { label?: string; accessibilityLabel?: string; onPress?: () => void };
const button = (tree: React.ReactNode, match: (props: ButtonProps) => boolean) =>
  elements(tree).find((node) => node.type === 'Button' && match(node.props as ButtonProps))?.props as ButtonProps | undefined;

const contract = { id: 'contract-1', kind: 'contract', title: 'Quillmere contract quick reference', summary: 'Overtime quick reference', version: 1, updatedAt: '2026-11-01T14:00:00Z' };
const BODY = 'Overtime must be paid at the agreed rate.';
const readControl = (tree: React.ReactNode) => button(tree, (props) => props.accessibilityLabel === `Read ${contract.title}`);
const listedDocumentCopy = [
  {
    language: 'en',
    readLabel: 'Read',
    readDocument: `Read ${contract.title}`,
    markReadLabel: 'Mark read',
    returnLabel: 'All campaign documents',
    archiveDescription: 'Read your campaign’s documents and worker briefings.',
    missingTitle: 'That document is no longer available',
    missingBody: 'It was removed or you can no longer read it.',
  },
  {
    language: 'es',
    readLabel: 'Leer',
    readDocument: `Leer «${contract.title}»`,
    markReadLabel: 'Marcar como leído',
    returnLabel: 'Todos los documentos de la campaña',
    archiveDescription: 'Lee los documentos de tu campaña y los comunicados para trabajadores.',
    missingTitle: 'Ese documento ya no está disponible',
    missingBody: 'Se eliminó o ya no puedes leerlo.',
  },
] satisfies { language: typeof host.app.memberLanguage; [key: string]: string }[];

beforeEach(() => {
  host.dispose(); host.back.handler = null; host.navigation.setOptions.mockReset();
  host.history.mockReset(); host.document.mockReset();
  host.epoch = 0; host.receipt.mockReset();
  host.app.memberLanguage = 'en';
  host.app.sampleHat = null;
  host.history.mockResolvedValue({ documents: [contract], records: [], broadcasts: [] });
  host.document.mockResolvedValue({ ...contract, body: BODY });
});

describe('My campaign documents (native, Android and iPhone)', () => {
  it.each<{ language: typeof host.app.memberLanguage; documentLabel: string; recordLabel: string; unknownDocument: string; unknownRecord: string; version: string }>([
    { language: 'en', documentLabel: 'Contract', recordLabel: 'Management contact', unknownDocument: 'Campaign document', unknownRecord: 'Campaign record', version: 'Version 1' },
    { language: 'es', documentLabel: 'Contrato', recordLabel: 'Contacto con la gerencia', unknownDocument: 'Documento de la campaña', unknownRecord: 'Registro de la campaña', version: 'Versión 1' },
  ])('uses readable document and record types in the worker archive and reader in $language', async ({
    language, documentLabel, recordLabel, unknownDocument, unknownRecord, version,
  }) => {
    host.app.memberLanguage = language;
    host.app.sampleHat = 'member';
    host.history.mockResolvedValue({
      documents: [contract, { ...contract, id: 'other-1', kind: 'constructor', title: 'Quillmere reference' }],
      records: [
        { id: 'record-1', kind: 'management_contact', title: 'Bargaining check-in', body: 'Meeting notes', occurredAt: contract.updatedAt },
        { id: 'record-2', kind: 'future_record', title: 'Additional notes', body: 'Meeting notes', occurredAt: contract.updatedAt },
      ],
      broadcasts: [],
    });
    const archive = await rendered();
    const rows = elements(archive).filter(({ props }) => typeof props.label === 'string' && typeof props.status === 'string');
    // Record 12808 (ios-member-300): documents keep their version pill; a record names its kind
    // as the eyebrow and its date as the grey meta line, never in the pill.
    expect(rows.map(({ props }) => props.label)).toEqual([documentLabel, unknownDocument]);
    expect(rows[0]?.props.status).toBe(version);
    expect(textOf(archive)).toContain(recordLabel);
    expect(textOf(archive)).toContain(unknownRecord);
    expect(textOf(archive)).toContain('Bargaining check-in');

    button(archive, (props) => props.label === (language === 'es' ? 'Leer' : 'Read'))!.onPress!();
    const reader = textOf(await rendered()).replace(/\s+/g, ' ');
    expect(reader).toContain(`${documentLabel} · ${version}`);
    expect(reader).toContain(contract.title);
    expect(reader).toContain(BODY);
  });

  it.each([
    { language: 'en', error: 'Campaign history or the read receipt could not be confirmed.', retry: 'Try again', loading: 'Loading campaign history' },
    { language: 'es', error: 'No se pudo confirmar el historial de la campaña o el registro de lectura.', retry: 'Reintentar', loading: 'Cargando el historial de la campaña' },
  ] satisfies { language: typeof host.app.memberLanguage; error: string; retry: string; loading: string }[])('explains a failed demo archive read and retries in $language', async ({ language, error, retry, loading }) => {
    host.app.memberLanguage = language;
    host.app.sampleHat = 'member';
    host.history.mockRejectedValueOnce(new Error('offline'));

    const failed = await rendered();
    expect(textOf(failed)).toContain(error);
    expect(elements(failed).some(node => node.props.title === loading)).toBe(false);
    button(failed, (props) => props.label === retry)!.onPress!();

    const recovered = await rendered();
    expect(textOf(recovered)).toContain(contract.title);
    expect(textOf(recovered)).not.toContain(error);
    expect(host.history).toHaveBeenCalledTimes(2);
    expect(host.receipt).not.toHaveBeenCalled();
  });

  // #12797 (android-member-142, ios-steward-027, android-steward-314): while the
  // archive reads, My chapter draws the shared loading form with its own words,
  // not a bare headline over the generic "Getting your latest history."
  it.each([
    { language: 'en', title: 'Loading campaign history', body: 'Getting the campaign’s documents, records and briefings.' },
    { language: 'es', title: 'Cargando el historial de la campaña', body: 'Obteniendo los documentos, registros y comunicados de la campaña.' },
  ] satisfies { language: typeof host.app.memberLanguage; title: string; body: string }[])('draws the shared loading form while the archive reads in $language', async ({ language, title, body }) => {
    host.app.memberLanguage = language;
    host.history.mockReturnValueOnce(new Promise(() => {}));
    const loading = await rendered();
    const state = elements(loading).find((node) => node.type === 'StateMessage' && node.props.title === title);
    expect(state?.props).toMatchObject({ loading: true, body });
    expect(textOf(loading)).not.toContain('Getting your latest history.');
  });

  // #12813 (ios-member-133, android-member-143): each record printed its full
  // minutes, about two screens per card. The body now folds behind one tap.
  it.each([
    { language: 'en', more: 'Read the whole record', less: 'Show less of the record' },
    { language: 'es', more: 'Leer todo el registro', less: 'Ver menos del registro' },
  ] satisfies { language: typeof host.app.memberLanguage; more: string; less: string }[])('folds each record body behind one tap in $language', async ({ language, more, less }) => {
    host.app.memberLanguage = language;
    const minutes = 'Minutes. '.repeat(60);
    host.history.mockResolvedValueOnce({ documents: [], records: [{ id: 'record-1', kind: 'management_contact', title: 'Bargaining check-in', body: minutes, occurredAt: contract.updatedAt }], broadcasts: [] });
    const archive = await rendered();
    const folded = elements(archive).filter((node) => node.props.text === minutes);
    expect(folded).toHaveLength(1);
    expect(folded[0]!.props).toMatchObject({ moreLabel: more, lessLabel: less });
  });

  it.each(['current', 'retired after write', 'retired during reload'])('binds the read receipt and guards its continuation: %s', async (retirement) => {
    const broadcast = { id: 'broadcast-1', sender: 'Campaign', title: 'Campaign news', body: 'A published briefing', publishedAt: contract.updatedAt, readAt: null };
    const history = { documents: [contract], records: [], broadcasts: [broadcast] };
    host.history.mockResolvedValue(history);
    const list = await rendered();
    if (retirement === 'retired after write') host.receipt.mockImplementationOnce(async () => { host.epoch += 1; });
    host.history.mockImplementationOnce(async () => {
      if (retirement === 'retired during reload') host.epoch += 1;
      return { ...history, broadcasts: [{ ...broadcast, title: 'Reloaded briefing', readAt: contract.updatedAt }] };
    });
    button(list, (props) => props.label === 'Mark read')!.onPress!();
    await settle();
    const next = render();
    expect(host.receipt).toHaveBeenCalledWith(expect.objectContaining({ userId: 'member-a', client: expect.any(Function) }), 'broadcast-1');
    expect(host.history).toHaveBeenCalledTimes(retirement === 'retired after write' ? 1 : 2);
    expect(textOf(next).includes('Reloaded briefing')).toBe(retirement === 'current');
  });

  it.each(listedDocumentCopy)('opens a listed contract and returns to the archive in $language', async ({ language, readLabel, readDocument, returnLabel, archiveDescription }) => {
    host.app.memberLanguage = language;
    const list = await rendered();
    const read = button(list, (props) => props.accessibilityLabel === readDocument);
    expect(read?.label).toBe(readLabel);
    expect.soft(textOf(list)).toContain(archiveDescription);
    expect(host.back.handler).toBeNull();

    read!.onPress!();
    const reader = await rendered();
    expect(host.document).toHaveBeenCalledWith(contract.id);
    expect(textOf(reader)).toContain(BODY);

    const backToList = button(reader, (props) => props.label === returnLabel)?.onPress;
    expect(backToList).toBeDefined();
    backToList?.();
    const back = await rendered();
    expect(button(back, (props) => props.accessibilityLabel === readDocument)).toBeDefined();
    expect(textOf(back)).not.toContain(BODY);
  });

  it.each(listedDocumentCopy)('explains when an open contract disappears and returns to the archive in $language', async ({ language, readDocument, markReadLabel, returnLabel, archiveDescription, missingTitle, missingBody }) => {
    host.app.memberLanguage = language;
    const broadcast = { id: 'broadcast-1', sender: 'Campaign', title: 'Campaign news', body: 'A published briefing', publishedAt: contract.updatedAt, readAt: null };
    const refreshed = { documents: [], records: [], broadcasts: [{ ...broadcast, readAt: contract.updatedAt }] };
    host.history.mockResolvedValueOnce({ ...refreshed, documents: [contract], broadcasts: [broadcast] });
    let finishRefresh!: (value: typeof refreshed) => void;
    const refresh = new Promise<typeof refreshed>((resolve) => { finishRefresh = resolve; });
    host.history.mockReturnValueOnce(refresh);

    const list = await rendered();
    button(list, (props) => props.label === markReadLabel)!.onPress!();
    button(list, (props) => props.accessibilityLabel === readDocument)!.onPress!();
    expect(textOf(await rendered())).toContain(BODY);
    expect(host.history).toHaveBeenCalledTimes(2);

    finishRefresh(refreshed);
    const missing = await rendered();
    const notice = elements(missing).find((node) => node.type === 'StateMessage');
    expect.soft(notice?.props.title).toBe(missingTitle);
    expect.soft(notice?.props.body).toBe(missingBody);
    expect(textOf(missing)).not.toContain(BODY);
    const backToList = button(missing, (props) => props.label === returnLabel)?.onPress;
    expect(backToList).toBeDefined();
    backToList?.();
    expect(textOf(await rendered())).toContain(archiveDescription);
  });

  it('lets header Back and the Android back button close the reader before leaving My campaign', async () => {
    readControl(await rendered())!.onPress!();
    expect(textOf(await rendered())).toContain(BODY);
    expect(host.back.handler).toBeTypeOf('function');

    expect(host.back.handler!()).toBe(true);
    const list = await rendered();
    expect(readControl(list)).toBeDefined();
    expect(textOf(list)).not.toContain(BODY);
    // On the list, Back is the stack's again: no interceptor is registered.
    expect(host.back.handler).toBeNull();
  });

  it('keeps the iPhone edge swipe from leaving My campaign while a listed document is open, and restores it for the list', async () => {
    readControl(await rendered())!.onPress!();
    await rendered();
    // The swipe is a stack gesture the interceptor never sees, so it stands down.
    expect(host.navigation.setOptions.mock.calls).toEqual([[{ gestureEnabled: false }]]);

    host.back.handler!();
    await rendered();
    expect(host.navigation.setOptions.mock.calls).toEqual([[{ gestureEnabled: false }], [{ gestureEnabled: true }]]);

    // Leaving My chapter with a document open restores it as well.
    readControl(await rendered())!.onPress!();
    await rendered();
    host.dispose();
    expect(host.navigation.setOptions.mock.calls.at(-1)).toEqual([{ gestureEnabled: true }]);
  });

  it.each<{ language: 'en' | 'es'; returnLabel: string }>([
    { language: 'en', returnLabel: 'All campaign sources' },
    { language: 'es', returnLabel: 'Todas las fuentes de la campaña' },
  ])('offers the linked source return action in $language and leaves the swipe alone', async ({ language, returnLabel }) => {
    host.app.memberLanguage = language;
    // The list loads, then the linked document's body.
    await rendered(`doc:${contract.id}`);
    const linked = await rendered(`doc:${contract.id}`);
    expect(textOf(linked)).toContain(BODY);
    expect(button(linked, (props) => props.label === returnLabel)).toBeDefined();
    expect(host.back.handler).toBeNull();
    expect(host.navigation.setOptions).not.toHaveBeenCalled();
  });

  it.each<{ language: 'en' | 'es'; body: string; returnLabel: string }>([
    { language: 'en', body: 'It is no longer available.', returnLabel: 'All campaign sources' },
    { language: 'es', body: 'Ya no está disponible.', returnLabel: 'Todas las fuentes de la campaña' },
  ])('explains a missing linked source in $language and returns to the campaign list', async ({ language, body, returnLabel }) => {
    host.app.memberLanguage = language;
    const sourceID = 'doc:missing';
    const missing = await rendered(sourceID);
    expect.soft(elements(missing).find((node) => node.type === 'StateMessage')?.props.body).toBe(body);
    const back = button(missing, (props) => props.label === returnLabel)?.onPress;
    expect(back).toBeDefined();
    expect(host.document).not.toHaveBeenCalled();

    back?.();
    expect(textOf(await rendered(sourceID))).toContain(contract.title);
  });

  it('refuses a document the reader cannot load, without showing it, and a retry reads a later success', async () => {
    host.document.mockRejectedValueOnce(Object.assign(new Error('permission denied'), { code: '42501' }));
    readControl(await rendered())!.onPress!();
    const refused = await rendered();
    expect(elements(refused).some((node) => node.type === 'StateMessage' && (node.props as { title?: string }).title === 'That approved source is unavailable')).toBe(true);
    expect(textOf(refused)).not.toContain(BODY);

    button(refused, (props) => props.label === 'Try again')!.onPress!();
    const retried = await rendered();
    expect(host.document).toHaveBeenCalledTimes(2);
    expect(textOf(retried)).toContain(BODY);
  });


  it('opens a listed contract from its named Read control, shows its full body and returns to the same list', async () => {
    const list = await rendered();
    expect(readControl(list)?.label).toBe('Read');
    expect(host.back.handler).toBeNull();

    readControl(list)!.onPress!();
    const reader = await rendered();
    expect(host.document).toHaveBeenCalledWith(contract.id);
    expect(textOf(reader)).toContain(BODY);

    button(reader, (props) => props.label === 'All campaign documents')!.onPress!();
    const back = await rendered();
    expect(readControl(back)).toBeDefined();
    expect(textOf(back)).not.toContain(BODY);
  });


  it('leaves the swipe alone for a linked source, so it still leaves My campaign', async () => {
    // The list loads, then the linked document's body.
    await rendered(`doc:${contract.id}`);
    const linked = await rendered(`doc:${contract.id}`);
    expect(textOf(linked)).toContain(BODY);
    expect(host.back.handler).toBeNull();
    expect(host.navigation.setOptions).not.toHaveBeenCalled();
  });
});
