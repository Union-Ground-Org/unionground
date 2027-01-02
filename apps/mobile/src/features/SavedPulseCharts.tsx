import { PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
import { useFocusEffect } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type PropsWithChildren, type ReactNode } from 'react';
import { Alert, AppState, Platform, Pressable, ScrollView, View } from 'react-native';
import { Modal } from '../components/AdaptiveModal';
import { FittedText } from '../components/FittedText';
import { TextInput } from '../components/Text';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import { pulseHandoutBytes } from '../../../../src/features/pulse/pulseHandout.js';
import { displayOrganizationName, loadOrganizationName } from '../../../../src/lib/organizationName.js';
import { mobileRegionalDeadline } from '../lib/organizationRegionalFormats';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { ChartExportFrame, PulseChartSlide, chartRasterSize, chartExportable, chartExportReason, chartReport, chartSlide } from '../components/PulseChartReport';
import { PulseMonthComparison } from '../components/PulseMonthComparison';
import { PulseChartSuggestion } from '../components/PulseChartSuggestion';
import { useLiftedCopy } from '../components/liftedCopy';
import { useScreenKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import type Svg from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SavedChartGraphic, savedChartSourceText } from '../components/SavedChartGraphic';
import { SheetRevealContext, useSheetReveal } from '../components/sheetReveal';
import { SheetSafeArea } from '../components/SheetSafeArea';
import { Body, Button, ButtonRow, Card, Heading, Screen, StateMessage } from '../components/ui';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { explicitLiveStaffHat } from '../lib/hatFunctions';
import type { NativeLanguage, NativeUiKey, NativeUiText } from '../lib/nativeUiCopy';
import { ReadDeadlineError, withReadDeadline } from '../lib/readDeadline';
import { useReduceMotion } from '../lib/reduceMotion';
import { useTextScale } from '../lib/textScale';
import { defineRetainedSurface, readRetainedDraft, retainedDraftScopeIsActive, settleRetainedDraft, subscribeResumeDrafts, useRetainedDraftKey, writeRetainedDraft } from '../lib/resumeDraftHolder';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { BASE_STARTER_CASE_TYPES } from '../../../../src/lib/caseTypes.js';
import { boardGroup, boardLink } from '../../../../src/features/pulse/pulseBoard.js';
import { pulseRowLabel } from '../../../../src/features/pulse/pulseCharts.js';
import { timelineScope } from '../../../../src/features/pulse/pulseTimeline.js';
import { SavedChartRecovery, SavedChartRetry } from './SavedChartRecovery';
import { ChartMonthDetail } from './ChartMonthDetail';
import { CHART_FORMS, MEASURE_LABELS, NEW_CHART, chartReference, chartShareable, type ChartFigures, type ChartSpec, type SavedChart } from '../lib/savedPulseCharts';
import { matchingSavedPulseCharts } from '../lib/pulseStrip';
import { CHART_SHARE_DESTINATION_LIMIT, ChartReadError, ChartRestoreError, ChartSaveError, ChartShareError, archiveChart, chartDestinations, chartOptions, exportChartPDF, exportChartPNG, listArchivedCharts, listCharts, loadChart, previewChart, pulseChartClient, restoreChart, saveChart, shareChart, type ArchivedChart, type ChartRpc } from '../services/savedPulseCharts';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

const CHART_TITLE_MAX = 100;
const CHART_LIMIT_PER_CHAPTER = 30;
const chartSaveCopy: Record<ChartSaveError['reason'], NativeUiKey> = {
  connection: 'The connection dropped, so we couldn’t confirm that your chart was saved. Check your saved charts before trying again.',
  title: 'Use a title of 1 to {max} characters without <, > or control characters.',
  limit: 'You have {count} saved charts in this campaign. Archive one before adding another.',
  settings: 'These chart settings are no longer valid. Check the measure and breakdown before saving.',
  draftAlreadySaved: 'This chart was already saved with its original settings. Close this editor and open the chart from your saved charts to make changes.',
  retryUnavailable: 'This save can no longer be retried. Close the editor and check your saved charts before starting again.',
  createKeyClock: 'Check the date and time on your phone, then try saving again.',
  createRetryLimit: 'You reached the temporary limit for saving charts. Wait a while, then try again.',
  createKeyInvalid: 'Check for an app update before trying to save this chart again.',
  authenticationRequired: 'Sign in again, with two-step verification if your account uses it, before saving this chart.',
  fullSignIn: 'Sign in with your password before saving this chart.',
  scope: 'You can’t share this chart with that audience. Choose a different audience.',
  population: 'This chart’s population is no longer available. Choose another population or unit.',
  unavailable: 'This chart is no longer available in your current workspace.',
  signIn: 'Sign in again before saving this chart.',
  practice: PRACTICE_ONLY,
  permission: 'Your current access does not let you save this chart.',
  unconfirmed: 'We couldn’t confirm that your chart was saved. Check your saved charts before trying again.',
};
const chartRestoreCopy: Record<ChartRestoreError['reason'], NativeUiKey> = {
  limit: 'You have {count} saved charts in this campaign. Archive one before restoring this chart.',
  unavailable: 'This chart is no longer available in your current workspace.',
  authenticationRequired: 'Sign in again, with two-step verification if your account uses it, before restoring this chart.',
  fullSignIn: 'Sign in with your password before restoring this chart.',
  signIn: 'Sign in again before restoring this chart.',
  unconfirmed: 'We couldn’t confirm that your chart was restored. Refresh your saved charts to check.',
};
const chartShareCopy: Record<ChartShareError['reason'], NativeUiKey> = {
  connection: 'The connection dropped, so we couldn’t confirm the chart was sent. Check Messages before trying again.',
  service: 'The service couldn’t confirm the chart was sent. Check Messages before trying again.',
  destination: 'That destination is no longer available for this chart. Choose another destination.',
  noSteward: 'No committee member is available for this conversation. Choose another destination.',
  chart: 'This chart is no longer available to share. Reopen it from your saved charts.',
  verification: 'Sign in again, with two-step verification if your account uses it, before sending this chart.',
  fullSignIn: 'Sign in with your password before sending this chart.',
  signIn: 'Your sign-in couldn’t be verified. Sign in again before sending this chart.',
  permission: 'The service refused to send this chart with your current access.',
  limit: 'You’ve reached the temporary message limit. Wait a few minutes before sending this chart.',
  unconfirmed: 'We couldn’t confirm the chart was sent. Check Messages before trying again.',
};
const chartExportCopy: readonly NativeUiKey[] = [
  'Chart could not be verified. Refresh and try again.',
  'Chart unavailable.',
  'Figures changed. Review the updated chart, then export again.',
  'Picture is not ready.',
  'Chart picture is too large.',
  'Picture sharing is unavailable on this device.',
  'PDF sharing is unavailable on this device.',
  'Chart PDF is too large.',
  'Finish sharing the previous chart first.',
  'Chart heading too long.',
];

type ChartFilter = { group: string; label: string; breakdown: 'month' | 'unit'; savedId: string };
type ChartBoard = { filter: ChartFilter | null; setFilter: (filter: ChartFilter | null) => void };
type ChartState = { charts: SavedChart[]; board: ChartBoard; options: Awaited<ReturnType<typeof chartOptions>> | null; canOpenArchive: boolean; client: ChartRpc; hat: string; refresh: () => void; valid: () => boolean; replace: (prior: SavedChart, next: SavedChart) => void };
type RestoreFailure = { id: string; reason: ChartRestoreError['reason'] };
type ChartDraftFields = Pick<SavedChart, 'title' | 'spec' | 'scope'> & {
  saveError: ChartSaveError['reason'] | null;
};
type ChartDraft = ChartDraftFields & {
  saving: boolean;
  chart: SavedChart;
  request: { inFlight: boolean };
};
type CreateDraft = ChartDraftFields & {
  ownsLogin: () => boolean;
  state: 'open' | 'hidden' | 'saved';
  createKey?: string;
  unconfirmed: boolean;
};
const createDraftSurface = defineRetainedSurface<CreateDraft>('pulse-chart-create');
const needsChartList = (error: CreateDraft['saveError']) => error === 'draftAlreadySaved' || error === 'retryUnavailable';
function saveFailure(error: unknown) {
  return (error instanceof ChartSaveError ? error : new ChartSaveError(error)).reason;
}

function chartCreateKey() {
  const timestamp = Date.now().toString(16).padStart(12, '0');
  // Keep the RFC variant and remaining random bits from Expo's UUIDv4.
  return `${timestamp.slice(0, 8)}-${timestamp.slice(8)}-7${randomUUID().slice(15)}`;
}

const ChartContext = createContext<ChartState | null>(null);
type CaptureChartLogin = ReturnType<typeof useApp>['captureAccountSessionGuard'];
function createChartWriteTracker(captureLogin: CaptureChartLogin) {
  const pending = new Set<{ ownsLogin: () => boolean }>();
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  return {
    begin(userID: string | null) {
      const write = { ownsLogin: captureLogin(userID) };
      pending.add(write);
      notify();
      return () => { if (pending.delete(write)) notify(); };
    },
    hasPending: () => [...pending].some((write) => write.ownsLogin()),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
// Keep writes with the AppProvider's login guard, outside the token-keyed chart
// scope. A tab remount or refreshed token cannot drop an in-flight request.
const chartWriteTrackers = new WeakMap<CaptureChartLogin, ReturnType<typeof createChartWriteTracker>>();
function useChartWriteTracker() {
  const { captureAccountSessionGuard, session } = useApp();
  let tracker = chartWriteTrackers.get(captureAccountSessionGuard);
  if (!tracker) {
    tracker = createChartWriteTracker(captureAccountSessionGuard);
    chartWriteTrackers.set(captureAccountSessionGuard, tracker);
  }
  return { tracker, userID: session?.user.id ?? null };
}
export function useSavedPulseChartWritePending() {
  const { tracker } = useChartWriteTracker();
  useSyncExternalStore(tracker.subscribe, tracker.hasPending, () => false);
  return tracker.hasPending;
}
function useBeginChartWrite() {
  const { tracker, userID } = useChartWriteTracker();
  return () => tracker.begin(userID);
}
export function useSavedPulseChartCount() { return useContext(ChartContext)?.charts.length ?? 0; }
// The verified built charts for the Customize sheet; null until verified.
export function useSavedPulseCharts(): SavedChart[] | null { return useContext(ChartContext)?.charts ?? null; }
// Where the chart-list read stands, so a sheet line can name the control that
// is really on screen: pending (bounded by the read deadline), failed (with
// Retry saved charts shown) or known.
export type SavedPulseChartsStatus = 'pending' | 'failed' | 'known';
const ChartStatusContext = createContext<SavedPulseChartsStatus>('pending');
export function useSavedPulseChartsStatus(): SavedPulseChartsStatus { return useContext(ChartStatusContext); }
export function usePulseChartActor() {
  const app = useApp();
  const hat = explicitLiveStaffHat(app.authorizedRoles ?? []) ?? 'member';
  return { app, hat, key: JSON.stringify([app.mode, app.session?.access_token, app.organizationID, app.dashboard?.member.chapterID, hat, app.authorizedRoles, app.sessionRestricted]) };
}
export function SavedPulseProvider({ children }: PropsWithChildren) {
  const { key } = usePulseChartActor();
  return <SavedPulseScope key={key}>{children}</SavedPulseScope>;
}
// A pair can overlap on November but not October. Track the common labels
// per visible chart, not just whether the chart has any partner.
function sharedChartLabels(charts: SavedChart[]) {
  const first = new Map<string, string>();
  const linked = new Map<string, Set<string>>();
  function add(id: string, label: string) {
    const labels = linked.get(id) ?? new Set<string>();
    labels.add(label);
    linked.set(id, labels);
  }
  for (const chart of charts) {
    const group = boardGroup(chart);
    if (!group || chart.figures.rows.length < 2) continue;
    for (const { label } of chart.figures.rows) {
      const key = JSON.stringify([group, label]);
      const other = first.get(key);
      if (other === undefined) first.set(key, chart.id);
      else if (other !== chart.id) { add(other, label); add(chart.id, label); }
    }
  }
  return linked;
}
function SavedPulseScope({ children }: PropsWithChildren) {
  const { app, hat } = usePulseChartActor();
  const [charts, setCharts] = useState<SavedChart[]>([]);
  const replace = (prior: SavedChart, next: SavedChart) => setCharts(list => list.map(item => item === prior ? next : item));
  // Share a label, never a value. The actor key scopes it to the current
  // account, organization, chapter and role; every new read starts clear.
  const [filter, setFilter] = useState<ChartFilter | null>(null);
  const [failed, setFailed] = useState(false);
  const [verified, setVerified] = useState(false);
  const [options, setOptions] = useState<ChartState['options']>(null);
  const [attempt, retry] = useState(0);
  const alive = useRef(false);
  const valid = useCallback(() => alive.current, []);
  const refresh = useCallback(() => retry((value) => value + 1), []);
  const client = useMemo(() => {
    if (!app.session?.access_token) return null;
    try { return pulseChartClient(app.session); } catch { return null; }
  }, [app.session]);
  // Stable captured-session port; a role/account/organization change remounts
  // this boundary. No async completion may paint into the successor scope.
  const clientRef = useRef(client);
  useFocusEffect(useCallback(() => {
    let current = true;
    alive.current = true;
    setFilter(null);
    setCharts([]); setFailed(false); setVerified(false); setOptions(null);
    const captured = clientRef.current;
    if (app.mode === 'authenticated' && captured && !app.sessionRestricted) {
      // The existing read deadline: a list read that never answers reaches the
      // failure state and its Retry instead of holding Customize shut (#9394).
      void withReadDeadline(listCharts(captured, hat)).then((next) => {
        if (!current || !alive.current) return;
        setCharts(next); setVerified(true);
        // A platform workspace may list no charts without having a union
        // chart context. Only the server-checked options enable the builder.
        void withReadDeadline(chartOptions(captured, hat)).then((value) => { if (current && alive.current) setOptions(value); })
          .catch(() => { if (current && alive.current) setOptions(null); });
      })
        .catch(() => { if (current && alive.current) setFailed(true); });
    }
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') { current = false; alive.current = false; setFilter(null); setCharts([]); setVerified(false); setOptions(null); }
      else retry((value) => value + 1);
    });
    return () => { current = false; alive.current = false; setCharts([]); setVerified(false); setOptions(null); listener.remove(); };
  }, [app.mode, app.sessionRestricted, hat, attempt]));
  const shown = verified && clientRef.current && app.mode === 'authenticated' && !app.sessionRestricted;
  const canOpenArchive = Boolean(app.dashboard?.member.chapterID);
  return <ChartStatusContext.Provider value={failed ? 'failed' : shown ? 'known' : 'pending'}><ChartContext.Provider value={shown ? { charts, board: { filter, setFilter }, options, canOpenArchive, client: clientRef.current!, hat, refresh, valid, replace } : null}>
    <SavedChartRetry.Provider value={failed ? refresh : null}>{children}</SavedChartRetry.Provider>
  </ChartContext.Provider></ChartStatusContext.Provider>;
}

function Choices<T extends string>({ label, values, value, onChange, labels, display, disabled }: { label: string; values: readonly T[]; value: T; onChange: (value: T) => void; labels?: Partial<Record<T, string>>; /** What the choice shows when its spoken label is longer. */ display?: Partial<Record<T, string>>; disabled: boolean }) {
  const { t } = useNativeUi();
  const theme = useTheme();
  return <View style={{ gap: spacing.sm }}><Heading fitWords level={3}>{label}</Heading><View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>{values.map((item) => <Pressable key={item} accessibilityRole="radio" accessibilityLabel={`${label}: ${labels?.[item] ?? item}`} accessibilityState={{ checked: value === item, disabled }} accessibilityHint={disabled ? t('Wait for the current chart change to finish.') : undefined} disabled={disabled} onPress={() => onChange(item)} style={{ minHeight: minimumTouchTarget, borderRadius: radii.sm, borderWidth: 1, borderColor: theme.foreground, padding: spacing.sm, justifyContent: 'center', backgroundColor: value === item ? theme.primary : theme.card }}><FittedText line="wrapped" style={{ color: value === item ? theme.primaryForeground : theme.cardForeground }}>{display?.[item] ?? labels?.[item] ?? item}</FittedText></Pressable>)}</View></View>;
}
type SheetProps = PropsWithChildren<{ title: string; onClose: () => void; closeDisabled?: boolean; keyboardActions?: boolean }>;
export function Sheet({ children, onClose, ...props }: SheetProps) {
  const reduce = useReduceMotion();
  return <Modal visible animationType={reduce ? 'none' : 'slide'} presentationStyle="pageSheet" onRequestClose={onClose} accessibilityViewIsModal>
    <SheetSafeArea><SheetPage {...props} onClose={onClose}>{children}</SheetPage></SheetSafeArea>
  </Modal>;
}
function SheetPage({ children, title, onClose, closeDisabled = false, keyboardActions = false }: SheetProps) {
  const { t } = useNativeUi();
  const theme = useTheme(), insets = useSafeAreaInsets(), reduce = useReduceMotion();
  const { scroll, content, reveal } = useSheetReveal(insets.top + spacing.lg, !reduce);
  const contents = <><Button fitWords keepPill label={t('Close')} variant="secondary" disabled={closeDisabled} disabledReason={t('Wait for the current chart change to finish.')} onPress={onClose} /><Heading fitWords whole>{title}</Heading>{children}</>;
  if (keyboardActions) return <Screen layout="sheet">{contents}</Screen>;
  return <ScrollView ref={scroll} innerViewRef={content} style={{ backgroundColor: theme.card }} contentContainerStyle={{ gap: spacing.md, paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg, paddingLeft: insets.left + spacing.lg, paddingRight: insets.right + spacing.lg }} keyboardShouldPersistTaps="handled"><SheetRevealContext value={reveal}>{contents}</SheetRevealContext></ScrollView>;
}

// The Pulse data reload and the foreground session check both unmount slots.
// Keep only the create draft/receipt in the app's memory holder; chart reads,
// their credentials and figures still follow each mounted Pulse workspace.
function useChartCreateDraft(context: ChartState | null, enabled: boolean, t: NativeUiText) {
  const beginWrite = useBeginChartWrite();
  const { app, hat } = usePulseChartActor();
  const item = JSON.stringify([hat, app.sharedDemoVisit?.key ?? null]);
  const key = useRetainedDraftKey(app, createDraftSurface, item, 'organization');
  const read = useCallback(() => enabled && !app.sessionRestricted ? readRetainedDraft(key) : null, [enabled, app.sessionRestricted, key]);
  const stored = useSyncExternalStore(subscribeResumeDrafts, read, () => null);
  const entry = stored?.value.ownsLogin() ? stored : null;

  useEffect(() => {
    if (!stored) return;
    if (!stored.value.ownsLogin()) settleRetainedDraft(stored, null);
    else if (stored.value.state === 'saved' && context?.valid() && settleRetainedDraft(stored, null)) context.refresh();
  }, [context, stored]);

  function open() {
    if (!context?.valid() || !retainedDraftScopeIsActive(key)) return;
    const current = read();
    if (current?.value.ownsLogin()) {
      if (!current.pending && current.value.state === 'hidden') writeRetainedDraft(key, { ...current.value, state: 'open' });
      return;
    }
    if (current) settleRetainedDraft(current, null);
    const ownsLogin = app.captureAccountSessionGuard(app.session?.user.id ?? null);
    if (ownsLogin()) writeRetainedDraft(key, {
      ownsLogin, state: 'open', unconfirmed: false,
      title: t(MEASURE_LABELS[NEW_CHART.measure]), spec: NEW_CHART, scope: 'personal', saveError: null,
    });
  }
  function change(fields: Partial<ChartDraftFields>) {
    if (!entry || entry !== read() || entry.pending || !entry.value.ownsLogin() || needsChartList(entry.value.saveError)) return;
    writeRetainedDraft(key, { ...entry.value, ...fields });
  }
  function close() {
    if (!entry || entry !== read() || entry.pending || !entry.value.ownsLogin()) return;
    if (needsChartList(entry.value.saveError)) {
      if (settleRetainedDraft(entry, null) && context?.valid()) context.refresh();
    } else if (entry.value.unconfirmed) writeRetainedDraft(key, { ...entry.value, state: 'hidden' });
    else settleRetainedDraft(entry, null);
  }
  async function save() {
    if (!entry || entry !== read() || entry.pending || !entry.value.ownsLogin() || !context?.valid() || needsChartList(entry.value.saveError)) return;
    const { title, spec, scope } = entry.value;
    const createKey = entry.value.createKey ?? chartCreateKey();
    const ticket = writeRetainedDraft(key, { ...entry.value, createKey, saveError: null }, true);
    if (!ticket) return;
    const finishWrite = beginWrite();
    // The editor's deadline can report an unconfirmed save before the RPC
    // finishes. Release practice only when the request itself settles.
    const saveRequest = (async () =>
      saveChart(context.client, context.hat, { title, spec, scope, pinned: false, home: false, createKey })
    )().finally(finishWrite);
    try {
      await withReadDeadline(saveRequest);
      // The slot may be gone, or a new slot may have read the list before the
      // acknowledgement. Leave a receipt for that catalogue to refresh.
      settleRetainedDraft(ticket, ticket.value.ownsLogin() ? { ...ticket.value, state: 'saved' } : null);
    } catch (error) {
      const failure = saveFailure(error);
      // A create replay whose chart was removed or moved cannot use this key
      // again. Close retires this draft and refreshes the verified list.
      const reason = failure === 'unavailable' && ticket.value.unconfirmed ? 'retryUnavailable' : failure;
      // A refusal of this retry cannot settle an earlier lost reply.
      const unconfirmed = ticket.value.unconfirmed || reason === 'connection' || reason === 'unconfirmed';
      settleRetainedDraft(ticket, ticket.value.ownsLogin() ? {
        ...ticket.value, unconfirmed, createKey: unconfirmed ? createKey : undefined, saveError: reason,
      } : null);
    }
  }
  return { entry, ready: enabled && !app.sessionRestricted && retainedDraftScopeIsActive(key), open, change, close, save };
}

const CHART_CARD_DETAILS = {
  en: {
    months: 'months', own: 'Your figures', local: 'Organization', chapter: 'Campaign',
    breakdown: { month: 'by month', meeting: 'by meeting', unit: 'by unit' },
    scope: { personal: 'personal', chapter: 'campaign', organization: 'organization' },
    audience: { personal: 'personal', chapter: 'for the campaign', organization: 'for the organization' },
  },
  es: {
    months: 'meses', own: 'Tus cifras', local: 'Organización', chapter: 'Campaña',
    breakdown: { month: 'por mes', meeting: 'por reunión', unit: 'por unidad' },
    scope: { personal: 'personal', chapter: 'para la campaña', organization: 'para la organización' },
    audience: { personal: 'personal', chapter: 'para la campaña', organization: 'para la organización' },
  },
};

export function chartCardDetails({ spec, scope }: SavedChart, language: NativeLanguage) {
  const copy = CHART_CARD_DETAILS[language];
  return [
    spec.period.replace('m', ` ${copy.months}`),
    copy.breakdown[spec.breakdown] ?? spec.breakdown,
    spec.measure === 'my_actions' ? copy.own : spec.level === 'local' ? copy.local : copy.chapter,
    copy.audience[scope] ?? scope,
  ].join(' · ');
}

// order: the person's saved Pulse layout (#8927), built-chart ids in its
// order. Without it (Home, or no saved layout) the slot is unchanged.
export type PulseBuildAction = { resume: boolean; open: () => void };
type PulseCustomizePanel = { open: boolean; close: () => void; render: (build: PulseBuildAction | null) => ReactNode };

export function SavedChartSlot({ position, order = null, customize, query = '', catalogueShown = true }: {
  position: 'pinned' | 'catalogue' | 'home'; order?: readonly string[] | null; customize?: PulseCustomizePanel; query?: string; catalogueShown?: boolean;
}) {
  const context = useContext(ChartContext);
  const beginWrite = useBeginChartWrite();
  const textScale = useTextScale();
  const { language, locale, t } = useNativeUi();
  const visible = useMemo(() => position === 'home' ? [] :
    matchingSavedPulseCharts(context?.charts, order, catalogueShown, query, locale, (chart) => chartCardDetails(chart, language)),
  [context?.charts, order, catalogueShown, query, locale, language, position]);
  const shared = useMemo(() => sharedChartLabels(visible), [visible]);
  const source = context?.board.filter?.savedId;
  const lostSource = position !== 'home' && source !== undefined && !shared.has(source);
  const setFilter = context?.board.setFilter;
  useEffect(() => {
    if (lostSource) setFilter?.(null);
  }, [lostSource, setFilter]);
  const create = useChartCreateDraft(context, position === 'catalogue', t);
  const [editing, setEditing] = useState<ChartDraft | null>(null);
  const activeRequest = useRef<ChartDraft['request'] | null>(null);
  const [sharing, setSharing] = useState<SavedChart | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [restoreFailure, setRestoreFailure] = useState<RestoreFailure | null>(null);
  const restoreInFlight = useRef(false);
  const [notice, setNotice] = useState<{ key: NativeUiKey } | null>(null);
  const [writeBusy, setBusy] = useState(false);
  const busy = writeBusy || restoring !== null;
  const pending = useRef(false);
  const [error, setError] = useState<{ key: NativeUiKey } | null>(null);
  const errorText = error ? t(error.key) : '';
  const announceError = useAccessibilityAnnouncementQueue(useId());
  const announceFilter = useAccessibilityAnnouncementQueue(useId());
  // A refresh can hide the slot without clearing the current error.
  const announcedError = useRef<typeof error>(null);
  const canAnnounce = context !== null;
  useAlertAnnouncement(notice ? t(notice.key) : null, notice);
  const restoreError = restoreFailure && context
    ? t(chartRestoreCopy[restoreFailure.reason], { count: CHART_LIMIT_PER_CHAPTER }) : null;
  useAlertAnnouncement(restoreError, restoreFailure);
  useEffect(() => {
    if (!error) {
      announcedError.current = null;
      return;
    }
    if (canAnnounce && errorText && announcedError.current !== error) {
      return announceError(errorText, () => { announcedError.current = error; });
    }
  }, [announceError, canAnnounce, error, errorText]);
  const build = context?.options && create.ready && (!create.entry || create.entry.value.state === 'hidden')
    ? { resume: Boolean(create.entry), open: create.open } : null;
  const creating = context?.options && create.entry?.value.state === 'open' && !editing ? create.entry : null;
  // Keep the same native modal mounted from Customize into the builder.
  // Presenting another sheet while iOS is dismissing the first can lose it.
  const panel = creating || customize?.open ? <Sheet title={t(creating ? 'Add a chart' : 'Customize your Pulse')}
      onClose={creating ? create.close : () => customize?.close()} closeDisabled={creating?.pending} keyboardActions={Boolean(creating)}>
    {creating && context ? <ChartBuilder draft={creating.value} saving={creating.pending} chart={null} context={context}
      onChange={create.change} onSave={create.save} /> : customize?.render(build)}
  </Sheet> : null;
  // The options sheet remains open while a successful save refreshes the
  // chart list. Keep its sibling position even when the list is withdrawn.
  const chartNotice = notice ? <Body fitWords>{t(notice.key)}</Body> : null;
  if (!context) return <>{panel}{chartNotice}{position === 'home' ? <SavedChartRecovery /> : null}</>;
  const { charts, canOpenArchive, client, hat, refresh, valid } = context;
  const canBuild = Boolean(context.options);
  const board = shared.size && !lostSource ? context.board : null;
  const filter = board?.filter;
  const selectedLabel: string | null | undefined = filter && (filter.breakdown === 'month' ? pulseRowLabel(filter.label, language) : filter.label);
  const matches = filter && shared.get(filter.savedId)?.has(filter.label);
  const trimmedQuery = query.trim();
  const shown = position === 'home' ? charts.filter((chart) => chart.home && !chart.figures.unavailable)
    : visible.filter((chart) => chart.pinned === (position === 'pinned'));
  const newerSettings = t('This chart uses newer settings. This version can’t edit, pin or unpin it.');
  // A draft survives backgrounding. Check the original ID on return, even
  // when the draft now previews a different, still permitted measure.
  const currentChart = editing && charts.find((item) => item.id === editing.chart.id);
  const editBlocked = !currentChart || currentChart.figures.unavailable ? t(chartSaveCopy.unavailable)
    : currentChart.readOnlySpec ? newerSettings : null;
  function openEditor(chart: SavedChart) {
    if (pending.current || restoreInFlight.current) return;
    const request = { inFlight: false };
    activeRequest.current = request;
    setEditing({
      chart, request, title: chart.title, spec: chart.spec, scope: chart.scope, saving: false, saveError: null,
    });
  }
  function closeEditor(request: ChartDraft['request']) {
    if (activeRequest.current !== request) return;
    activeRequest.current = null;
    setEditing(null);
  }
  function changeDraft(request: ChartDraft['request'], fields: Partial<ChartDraftFields & { saving: boolean }>) {
    setEditing((current) => current?.request === request ? { ...current, ...fields } : current);
  }
  async function saveEdit(draft: ChartDraft) {
    const { request, chart, title, spec, scope } = draft;
    if (editBlocked || request.inFlight || !valid() || activeRequest.current !== request) return;
    request.inFlight = true;
    const finishWrite = beginWrite();
    changeDraft(request, { saving: true, saveError: null });
    try {
      await saveChart(client, hat, { id: chart.id, title, spec, scope, pinned: chart.pinned, home: chart.home });
      if (activeRequest.current === request) {
        if (valid()) refresh();
        closeEditor(request);
      }
    } catch (error) {
      changeDraft(request, { saveError: saveFailure(error) });
    } finally {
      request.inFlight = false;
      changeDraft(request, { saving: false });
      finishWrite();
    }
  }
  const perform = async (action: () => Promise<unknown>, success?: NativeUiKey) => {
    if (pending.current || restoreInFlight.current || !valid()) return;
    pending.current = true;
    const finishWrite = beginWrite();
    setBusy(true); setError(null); setNotice(null);
    // A feedback deadline does not cancel the RPC. A delayed pin or Home
    // request still carries the old full specification, so keep Edit and the
    // other mutations locked until the server request itself settles.
    const request = Promise.resolve().then(action).then(() => {
      if (valid()) {
        setError(null);
        if (success) setNotice({ key: success });
        refresh();
      }
    }).finally(() => { pending.current = false; setBusy(false); finishWrite(); });
    try {
      await withReadDeadline(request);
    } catch {
      if (valid()) setError({ key: 'We couldn’t confirm the chart change. In Your charts, choose Refresh saved charts to check.' });
    }
  };
  async function restore(id: string) {
    if (!valid() || pending.current || restoreInFlight.current) return;
    restoreInFlight.current = true;
    setRestoring(id); setRestoreFailure(null); setNotice(null);
    const finishWrite = beginWrite();
    const request = restoreChart(client, hat, id).then(() => {
      if (valid()) {
        setRestoreFailure(null);
        setNotice({ key: 'Chart restored.' });
        refresh();
      }
    }).catch((cause: unknown) => {
      if (valid()) setRestoreFailure({ id, reason: cause instanceof ChartRestoreError ? cause.reason : 'unconfirmed' });
      throw cause;
    }).finally(() => { restoreInFlight.current = false; setRestoring(null); finishWrite(); });
    try {
      await withReadDeadline(request);
    } catch (cause) {
      if (valid() && cause instanceof ReadDeadlineError) setRestoreFailure({ id, reason: 'unconfirmed' });
    }
  }
  // Record 12862 (ios-advisor-114, android-steward-376, ios-steward-477, android-vp-103): a pinned or Home slot with nothing to show draws no empty
  // View, which would take a whole Screen gap of its own between the header and the next item.
  if (position !== 'catalogue' && !shown.length && !errorText && !chartNotice && !(canBuild && editing) && !sharing) return panel;
  if (position === 'catalogue' && trimmedQuery && !shown.length && !errorText && !chartNotice && !(canBuild && editing) && !sharing && !archiveOpen) return panel;
  return <>{panel}<View style={{ gap: spacing.md }}>
    {position === 'catalogue' ? <>
      <Heading fitWords level={2}>{t('Your charts')}</Heading>
      {!customize && build ? <Button fitWords keepPill label={t(build.resume ? 'Resume chart save' : 'Add a chart')} onPress={build.open} /> : null}
      {/* #12851 (android-advisor-166, android-member-189): the two list actions at equal widths. */}
      <ButtonRow>
        <Button fitWords label={t('Refresh saved charts')} variant="secondary" onPress={refresh} />
        {canOpenArchive ? <Button fitWords label={t(archiveOpen ? 'Hide archived charts' : 'Archived charts')} variant="secondary" onPress={() => setArchiveOpen(!archiveOpen)} /> : null}
      </ButtonRow>
      {canOpenArchive && archiveOpen ? <ArchivedPulseCharts context={context} restoring={restoring} blocked={writeBusy}
        failure={restoreFailure} restoreError={restoreError} onRestore={restore} />
        : restoreError ? <Body fitWords>{restoreError}</Body> : null}
    </> : shown.length ? <Heading fitWords level={2}>{t(position === 'home' ? 'Your pinned charts' : 'Pinned charts')}</Heading> : null}
    {board && shown.length > 0 ?
      // #14614: at larger text Clear filter goes under these words instead of squeezing them small beside it.
      <View style={{ minHeight: minimumTouchTarget, gap: spacing.sm, ...(textScale < 1.4 ? { flexDirection: 'row', alignItems: 'center' } : null) }}>
        <Body style={textScale < 1.4 ? { flex: 1 } : null} fitWords>{selectedLabel
          ? matches ? t('Matching charts: {label}', { label: selectedLabel }) : t('Selected: {name}', { name: selectedLabel })
          : t('Select a month or workplace to filter matching charts.')}</Body>
        {filter ? <Button fitWords keepPill variant="quiet" label={t('Clear filter')}
          accessibilityLabel={t(position === 'pinned' ? 'Clear chart filter from Pinned charts' : 'Clear chart filter from Your charts')} onPress={() => {
          board.setFilter(null);
          announceFilter(t('Chart filter cleared.'));
        }} /> : null}
      </View> : null}
    {shown.map((chart) => {
      const sharedLabels = shared.get(chart.id);
      const link = board && sharedLabels ? boardLink(board, chart) : null;
      const unaffected = filter && link?.index == null;
      return <Card key={chart.id}><Heading fitWords level={3}>{chart.title}</Heading>
      <View>
        <Body fitWords muted>{chartCardDetails(chart, language)}</Body>
        {shared.size > 0 ? <Body fitWords muted accessible={Boolean(unaffected)} accessibilityElementsHidden={!unaffected} importantForAccessibility={unaffected ? 'auto' : 'no-hide-descendants'}>{unaffected ? t('Not filtered') : ' '}</Body> : null}
      </View>
      <SavedChartGraphic embedded link={link && sharedLabels ? { ...link, sharedLabels } : null} figures={chart.figures} form={chart.spec.form} title={chart.title} period={chart.spec.period} level={chart.spec.level} arrivalKey={`saved-chart:${chart.id}`}
        monthDetail={position === 'home' ? undefined : row => <ChartMonthDetail key={row.label} chart={chart} row={row}
          editor={{ client, hat, valid, beginWrite, busy, replace: context.replace, Sheet }} />} />
      <Body fitWords muted>{t('Counted from {source}', { source: savedChartSourceText(chart.figures.countedFrom, language) || t('currently unavailable records.') })}</Body>
      <Body fitWords muted>{chart.figures.person ? t('Personal figures. Sharing is disabled.') : t('Every viewer uses their own access. Groups under {count} are withheld.', { count: chart.figures.floor })}</Body>
      {position !== 'home' ? <>
        {chart.figures.unavailable ? null : chart.readOnlySpec ? <Body fitWords>{newerSettings}</Body> : <>
          <PulseMonthComparison title={chart.title} spec={chart.spec} figures={chart.figures} options={context.options} client={client} hat={hat} />
          {canBuild ? <Button fitWords keepPill label={t('Edit {title}', { title: chart.title })} variant="secondary" disabled={busy} disabledReason={t('Wait for the current chart change to finish.')} onPress={() => openEditor(chart)} /> : null}
          <Button fitWords keepPill label={t(chart.pinned ? 'Unpin {title}' : 'Pin {title}', { title: chart.title })} variant="secondary" disabled={busy}
            disabledReason={t('Wait for the current chart change to finish.')} onPress={() => { void perform(() => saveChart(client, hat, { ...chart, pinned: !chart.pinned, home: false })); }} />
          {chart.pinned ? <Button fitWords keepPill label={t(chart.home ? 'Remove {title} from Home' : 'Also show {title} on Home', { title: chart.title })} variant="secondary" disabled={busy}
            disabledReason={t('Wait for the current chart change to finish.')} onPress={() => { void perform(() => saveChart(client, hat, { ...chart, home: !chart.home })); }} /> : null}
        </>}
        {chartShareable(chart) ? <Button fitWords keepPill label={t('Share {title}', { title: chart.title })} variant="secondary" disabled={busy} disabledReason={t('Wait for the current chart change to finish.')} onPress={() => setSharing(chart)} /> : null}
        {chart.owned ? <Button fitWords keepPill label={t('Archive {title}', { title: chart.title })} variant="secondary" disabled={busy}
          disabledReason={t('Wait for the current chart change to finish.')}
          onPress={() => Alert.alert(t('Archive {title}?', { title: chart.title }), t('You can restore it from Archived charts.'), [
            { text: t('Cancel'), style: 'cancel' },
            { text: t('Archive'), onPress: () => { void perform(() => archiveChart(client, chart.id), 'Chart archived. You can restore it from Archived charts.'); } },
          ])} /> : null}
      </> : null}</Card>;
    })}
    {errorText ? <Body fitWords>{errorText}</Body> : null}
    {chartNotice}
    {canBuild && editing ? <Sheet key={editing.chart.id} title={t('Edit chart')} onClose={() => closeEditor(editing.request)} keyboardActions>
      {editBlocked ? <Body fitWords>{editBlocked}</Body> :
        <ChartBuilder draft={editing} saving={editing.saving} chart={editing.chart} context={context}
          onChange={(fields) => changeDraft(editing.request, fields)} onSave={() => saveEdit(editing)} />}
    </Sheet> : null}
    {sharing ? <ChartShare key={sharing.id} chart={sharing} context={context} onClose={() => setSharing(null)} /> : null}
  </View></>;
}

function ArchivedPulseCharts({ context, onRestore, restoring, blocked, failure, restoreError }: {
  context: ChartState; onRestore: (id: string) => Promise<void>; restoring: string | null; blocked: boolean;
  failure: RestoreFailure | null; restoreError: string | null;
}) {
  const { client, hat, valid } = context;
  const { t } = useNativeUi();
  const [rows, setRows] = useState<ArchivedChart[]>([]);
  const [next, setNext] = useState<ArchivedChart | null>(null);
  const [reading, setReading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const readTicket = useRef<object | null>(null);
  const readError = readFailed ? t('Archived charts didn’t load. Try again.') : null;
  useAlertAnnouncement(readError);

  const load = useCallback(async (before: ArchivedChart | null) => {
    if (!valid() || readTicket.current) return;
    const ticket = {};
    readTicket.current = ticket;
    setReading(true); setReadFailed(false);
    try {
      const page = await withReadDeadline(listArchivedCharts(client, hat, before));
      if (readTicket.current !== ticket || !valid()) return;
      setRows((prior) => before ? [...prior, ...page.rows.filter((row) => !prior.some((item) => item.id === row.id))] : page.rows);
      setNext(page.next);
    } catch {
      if (readTicket.current === ticket && valid()) setReadFailed(true);
    } finally {
      if (readTicket.current === ticket) {
        readTicket.current = null;
        if (valid()) setReading(false);
      }
    }
  }, [client, hat, valid]);
  useEffect(() => {
    void load(null);
    return () => { readTicket.current = null; };
  }, [load]);

  const wait = t('Wait for the current chart change to finish.');
  return <View style={{ gap: spacing.sm }}>
    <Heading fitWords level={3}>{t('Archived charts')}</Heading>
    <Body fitWords>{t('You can have up to {count} active charts in this campaign.', { count: CHART_LIMIT_PER_CHAPTER })}</Body>
    {rows.map(({ id, title }) => <Card key={id}>
      <Body fitWords>{title}</Body>
      <Button fitWords keepPill label={t('Restore {title}', { title })} variant="secondary" busy={restoring === id}
        disabled={blocked || reading || (restoring !== null && restoring !== id)}
        disabledReason={reading ? t('Wait for archived charts to finish loading.') : wait}
        onPress={() => { if (!readTicket.current) void onRestore(id); }} />
      {failure?.id === id ? <Body fitWords>{restoreError}</Body> : null}
    </Card>)}
    {failure && !rows.some((row) => row.id === failure.id) ? <Body fitWords>{restoreError}</Body> : null}
    {readError ? <StateMessage fitWords title={t('Archived charts could not load')} body={readError}
      action={<Button fitWords keepPill label={t('Retry archived charts')} variant="secondary" disabled={restoring !== null} disabledReason={wait} onPress={() => { void load(next); }} />} />
      : next ? <Button fitWords keepPill label={t('Load more archived charts')} variant="secondary" busy={reading} disabled={restoring !== null}
        disabledReason={wait} onPress={() => { void load(next); }} />
        : reading ? <View accessibilityLiveRegion="polite"><Body fitWords>{t('Loading archived charts…')}</Body></View>
          : rows.length === 0 ? <Body fitWords>{t('No archived charts.')}</Body> : null}
  </View>;
}

function ChartBuilder({ draft, saving, chart, context, onChange, onSave }: {
  draft: ChartDraftFields; saving: boolean; chart: SavedChart | null; context: ChartState;
  onChange: (fields: Partial<ChartDraftFields>) => void; onSave: () => Promise<void>;
}) {
  const { title, spec, scope, saveError } = draft;
  const theme = useTheme();
  const { t, language } = useNativeUi();
  const { block, relay } = useScreenKeyboardRevealBlocks();
  const reveal = block('save-chart', { dock: true });
  const [options, setOptions] = useState<Awaited<ReturnType<typeof chartOptions>> | null>(null);
  const [choicesFailed, setChoicesFailed] = useState(false);
  const [choicesAttempt, retryChoices] = useState(0);
  const [preview, setPreview] = useState<{ spec: ChartSpec; figures: ChartFigures } | null>(null);
  // A draft change renders before the next read starts. Never offer a
  // suggestion or enable Save on the strength of the preceding preview.
  const figures = preview?.spec === spec ? preview.figures : null;
  // Reserve space while rechecking the draft. Collapsing the preview to
  // one line clamps the sheet's scroll position and moves the plot away.
  const [previewHeight, setPreviewHeight] = useState(0);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const { client, hat, valid } = context;
  const titleMissing = !title.trim();
  const titleLabel = t('Chart title (required, up to {count} characters)', { count: CHART_TITLE_MAX });
  const titleNeeded = t('Give your chart a title.');
  const saveNotice = titleMissing ? titleNeeded : saveError ? t(chartSaveCopy[saveError], { count: CHART_LIMIT_PER_CHAPTER, max: CHART_TITLE_MAX }) : '';
  // Ledger 841: only a save's own answer is announced here (iOS has no live
  // region). A missing title is explained by Save chart itself when pressed
  // (disabledReason), so typing cannot queue and then cancel an announcement.
  // Built from the save answer alone, so clearing the title while an answer
  // stands changes nothing announced (#12681).
  const saveErrorNotice = saveError ? t(chartSaveCopy[saveError], { count: CHART_LIMIT_PER_CHAPTER, max: CHART_TITLE_MAX }) : '';
  const announceSaveNotice = useAccessibilityAnnouncementQueue(useId());
  const announceForm = useAccessibilityAnnouncementQueue(useId());
  useEffect(() => {
    if (saveErrorNotice && Platform.OS === 'ios') return announceSaveNotice(saveErrorNotice);
  }, [announceSaveNotice, saveErrorNotice]);
  useEffect(() => {
    let active = true;
    setOptions(null);
    setChoicesFailed(false);
    void withReadDeadline(chartOptions(client, hat)).then((value) => {
      if (active && valid()) setOptions(value);
    }).catch(() => { if (active && valid()) setChoicesFailed(true); });
    return () => { active = false; };
  }, [client, hat, valid, choicesAttempt]);
  useEffect(() => {
    let active = true;
    setPreview(null);
    setPreviewFailed(false);
    void withReadDeadline(previewChart(client, hat, spec)).then((value) => {
      if (active && valid()) setPreview({ spec, figures: value });
    }).catch(() => { if (active && valid()) setPreviewFailed(true); });
    return () => { active = false; };
  }, [client, hat, spec, attempt, valid]);
  function replaceTitle(next: string) {
    onChange(saveError === 'title' ? { title: next, saveError: null } : { title: next });
  }
  function replaceMeasure(measure: ChartSpec['measure']) {
    onChange({
      title: t(MEASURE_LABELS[measure]), spec: { version: 1, measure, breakdown: 'month', period: spec.period, form: spec.form },
      scope: measure === 'my_actions' ? 'personal' : scope, saveError: saveError === 'title' ? null : saveError,
    });
  }
  const setSpec = (next: ChartSpec) => onChange({ spec: next });
  const setScope = (next: SavedChart['scope']) => onChange({ scope: next });
  const person = spec.measure === 'my_actions';
  const units = options?.units.filter((unit) => spec.level === 'local' || unit.current !== false) ?? [];
  const measureLabels = Object.fromEntries(options?.measures.map((measure) => [measure, t(MEASURE_LABELS[measure])]) ?? []);
  const populationLabels = { chapter: t('campaign'), local: t('organization') };
  const breakdownLabels = { month: t('month'), meeting: t('meeting'), unit: t('unit') };
  const spokenPeriods = { '3m': t('3 months'), '6m': t('6 months'), '12m': t('12 months') };
  const periodLabels = { '3m': t('3m'), '6m': t('6m'), '12m': t('12m') };
  const caseTypeLabels = { all: t('all'), Discipline: t('Discipline'), Scheduling: t('Scheduling'), Telework: t('Telework'), Safety: t('Safety'), Pay: t('Pay'), Other: t('Other') };
  const formLabels = { bars: t('bars'), line: t('line'), stack: t('stack'), meter: t('meter'), table: t('table') };
  const createLocked = !chart && (saving || needsChartList(saveError));
  const changedBasis = chart && (chart.goal || chart.notes?.some(note => note.text))
    && timelineScope(chart.spec, chart.scope) !== timelineScope(spec, scope);
  const saveDisabled = saving || createLocked || !options || !figures || figures.unavailable || titleMissing || Boolean(changedBasis);
  // Ledger 841: a blocked Save chart says why when pressed, in the order a
  // person would fix it. The title and save-answer reasons are already shown
  // beside it, so those are announced without a second line.
  const saveBlockedReason = saving ? undefined
    : createLocked || titleMissing ? saveNotice
      : !options ? t(choicesFailed ? 'Retry the chart choices before saving.' : 'Wait for the chart choices to load.')
        : !figures || figures.unavailable ? t(previewFailed || figures?.unavailable ? 'Retry the chart preview before saving.' : 'Wait for the chart preview to load.')
          : changedBasis ? t('Keep the same measure, filters and audience for notes and goals, or create a separate chart.') : undefined;
  const chartNotice = <View accessibilityLiveRegion="polite">{saveNotice ? <Body fitWords>{saveNotice}</Body> : null}</View>;
  return <>
    {relay}
    <Body fitWords>{t('Choose a recorded measure. Preview and the counted-from line update before you save.')}</Body>
    {!chart ? <Body fitWords>{t('You can save up to {count} charts per campaign.', { count: CHART_LIMIT_PER_CHAPTER })}</Body> : null}
    <Body fitWords>{titleLabel}</Body>
    <Body fitWords>{t('Chart titles can’t contain <, > or control characters.')}</Body>
    <View {...reveal.block} style={{ gap: spacing.md }}>
      <TextInput {...reveal.field} accessibilityLabel={titleLabel} value={title} editable={!createLocked} onChangeText={replaceTitle} maxLength={CHART_TITLE_MAX} keyboardAppearance={theme.appearance} selectionColor={theme.primary} placeholderTextColor={theme.quietForeground} style={{ color: theme.foreground, backgroundColor: theme.card, borderColor: theme.foreground, borderWidth: 1, borderRadius: radii.sm, minHeight: minimumTouchTarget, padding: spacing.sm }} />
      {options ? <>
        <Choices disabled={createLocked} label={t('Measure')} values={options.measures} labels={measureLabels} value={spec.measure} onChange={replaceMeasure} />
        {!person ? <Choices disabled={createLocked} label={t('Population')} values={options.levels} labels={populationLabels} value={spec.level ?? 'chapter'} onChange={(level) => { const next = { ...spec, level }; delete next.unitID; setSpec(next); }} /> : null}
        <Choices disabled={createLocked} label={t('Breakdown')} values={person ? ['month'] : spec.measure === 'meeting_turnout' ? ['month', 'meeting', ...(hat === 'admin' ? ['unit'] satisfies ChartSpec['breakdown'][] : [])] : ['month', ...(hat === 'admin' ? ['unit'] satisfies ChartSpec['breakdown'][] : [])]} labels={breakdownLabels} value={spec.breakdown} onChange={(breakdown) => setSpec({ ...spec, breakdown })} />
        {!person && units.length ? <Choices disabled={createLocked} label={t('Unit')} values={['all', ...units.map((unit) => unit.id)]} labels={Object.fromEntries([['all', t('All units')], ...units.map((unit) => [unit.id, unit.name])])} value={spec.unitID ?? 'all'} onChange={(unit) => { const { unitID: _prior, ...rest } = spec; setSpec(unit === 'all' ? rest : { ...rest, unitID: unit }); }} /> : null}
        {spec.measure === 'visible_cases' ? <Choices disabled={createLocked} label={t('Issue type')} values={['all', ...BASE_STARTER_CASE_TYPES]} labels={caseTypeLabels} value={spec.caseType ?? 'all'} onChange={(kind) => { const { caseType: _prior, ...rest } = spec; setSpec(kind === 'all' ? rest : { ...rest, caseType: kind }); }} /> : null}
        <Choices disabled={createLocked} label={t('Period')} values={['3m', '6m', '12m']} labels={spokenPeriods} display={periodLabels} value={spec.period} onChange={(period) => setSpec({ ...spec, period })} />
        <Choices disabled={createLocked} label={t('Chart form')} values={CHART_FORMS} labels={formLabels} value={spec.form} onChange={(form) => setSpec({ ...spec, form })} />
        <Choices disabled={createLocked} label={t('Who may open it')} values={person ? ['personal'] : hat === 'member' ? ['personal', 'chapter'] : ['personal', 'chapter', 'organization']} labels={CHART_CARD_DETAILS[language].scope} value={scope} onChange={setScope} />
      </> : choicesFailed ? <StateMessage fitWords title={t('Chart choices could not load')}
        body={t('Retry the choices to see the measures you can use.')}
        action={<Button fitWords keepPill label={t('Retry chart choices')} variant="secondary" onPress={() => retryChoices((value) => value + 1)} />} />
        : <Body fitWords>{t('Loading authorized measures…')}</Body>}
      <Heading fitWords level={2}>{t('Live preview')}</Heading>
      <View style={{ gap: spacing.md, minHeight: !figures && !previewFailed ? previewHeight : undefined }}
        onLayout={figures && !figures.unavailable ? (event) => setPreviewHeight(event.nativeEvent.layout.height) : undefined}>
        {options && figures && !saving && !createLocked ? <PulseChartSuggestion
          spec={spec} figures={figures} onApply={(form) => {
            setSpec({ ...spec, form });
            announceForm(form === 'line' ? t('Line chart selected for this draft.') : t('Bars selected for this draft.'));
          }} /> : null}
        {previewFailed || figures?.unavailable ? <StateMessage fitWords title={t('Chart preview could not load')}
          body={t('The preview didn’t load. Try again before saving.')}
          action={<Button fitWords keepPill label={t('Retry chart preview')} variant="secondary" onPress={() => retry((value) => value + 1)} />} />
          : figures ? <>
            {title.trim() ? <Heading fitWords level={3}>{title}</Heading> : null}
            <SavedChartGraphic embedded figures={figures} form={spec.form} title={title} period={spec.period} level={spec.level} arrivalKey={`saved-chart-preview:${chart?.id ?? 'new'}`} />
            <Body fitWords>{t('Counted from {source}', { source: savedChartSourceText(figures.countedFrom, language) })}</Body>
            {!saving && !createLocked ? <PulseMonthComparison title={title} spec={spec} figures={figures} options={options} client={client} hat={hat} /> : null}
            <Body fitWords muted>{person ? t('This measure describes you. It cannot be shared or exported.') : t('Every count shown covers at least {floor} different people. If one part is smaller, the whole breakdown is hidden, including filtered forms.', { floor: figures.floor })}</Body>
          </> : <Body fitWords>{t('Checking current figures…')}</Body>}
      </View>
      {!reveal.docked && chartNotice}
      <ActionsWithDock reveal={reveal} notice={saveNotice ? chartNotice : null}>
        <Button fitWords keepPill label={t(saving ? 'Saving chart…' : 'Save chart')} busy={saving} disabled={saveDisabled} disabledReason={saveBlockedReason}
          disabledReasonInline={saveBlockedReason !== saveNotice} onPress={() => { if (!saveDisabled) void onSave(); }} />
      </ActionsWithDock>
    </View>
  </>;
}

function ChartShare({ chart, context, onClose }: { chart: SavedChart; context: ChartState; onClose: () => void }) {
  const beginWrite = useBeginChartWrite();
  const { client, hat, valid } = context;
  const { sharedDemoVisit, organizationID, chapterMemberships, session } = useApp();
  const userID = session?.user.id ?? null;
  const { t, language, regionalFormats } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const [organization, setOrganization] = useState('');
  const [verifiedAt, setVerifiedAt] = useState<Date | null>(null);
  const [targets, setTargets] = useState<Awaited<ReturnType<typeof chartDestinations>>>([]);
  const [fresh, setFresh] = useState<SavedChart | null>(null);
  const [shareReadFailed, setShareReadFailed] = useState(false);
  const [shareReadAttempt, retryShareRead] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ copy: NativeUiKey } | null>(null);
  const [sendResult, setSendResult] = useState<'sent' | 'practice' | null>(null);
  const practiceNotice = sharedDemoVisit && sendResult === 'practice' ? t('Practice only. The demo did not send your chart.') : '';
  const exportBlockedReason = fresh ? chartExportReason(fresh, language) : undefined;
  const chapter = chapterMemberships?.find(item => item.selected && item.organizationID === organizationID)?.name;
  const stamp = mobileRegionalDeadline(verifiedAt, language, viewerZone, regionalFormats);
  const report = fresh && verifiedAt ? chartReport(fresh, language, organization,
    [chartCardDetails(fresh, language), fresh.spec.level !== 'local' && chapter].filter(Boolean).join(' · '),
    stamp ? t('Snapshot: {stamp}', { stamp }) : t('Snapshot time unavailable')) : null;
  const slide = report && chartSlide(report);
  const announcePractice = useAccessibilityAnnouncementQueue(useId());
  useAlertAnnouncement(error ? t(error.copy) : null, error);
  useEffect(() => {
    if (practiceNotice && Platform.OS === 'ios') return announcePractice(practiceNotice);
  }, [announcePractice, practiceNotice]);
  const svg = useRef<Svg | null>(null);
  const slideSvg = useRef<Svg | null>(null);
  const exporting = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    let active = true;
    mounted.current = true;
    setFresh(null);
    setTargets([]);
    setShareReadFailed(false);
    const nameRead: Promise<string | null> = loadOrganizationName(client, organizationID);
    void withReadDeadline(Promise.all([loadChart(client, hat, chart.id, true), chartDestinations(hat, userID), nameRead]))
      .then(([current, destinations, name]) => {
        if (!active || !valid()) return;
        if (current.id !== chart.id || !chartShareable(current)) { setShareReadFailed(true); return; }
        setOrganization(displayOrganizationName(name));
        setVerifiedAt(new Date());
        setFresh(current); setTargets(destinations);
      }).catch(() => { if (active && valid()) setShareReadFailed(true); });
    return () => { active = false; mounted.current = false; };
  }, [client, hat, chart.id, valid, shareReadAttempt, organizationID, userID]);
  async function send(kind: 'chapter' | 'message', id: string) {
    if (sharedDemoVisit) {
      if (valid()) { setError(null); setSendResult('practice'); }
      return;
    }
    const finishWrite = beginWrite();
    setBusy(true); setError(null); setSendResult(null);
    try { await shareChart(client, hat, chart.id, kind, id); if (valid()) setSendResult('sent'); }
    catch (failure) {
      if (valid()) setError({ copy: chartShareCopy[failure instanceof ChartShareError ? failure.reason : 'unconfirmed'] });
    }
    finally { if (valid()) setBusy(false); finishWrite(); }
  }
  async function exportFile(format: 'picture' | 'slide' | 'pdf') {
    const current = () => mounted.current && valid();
    if (!current() || exporting.current || busy || !report || (format === 'slide' && !slide)) return;
    exporting.current = true;
    setBusy(true); setError(null); setSendResult(null);
    let failure: NativeUiKey = 'Chart could not be verified. Refresh and try again.';
    try {
      const latest = await withReadDeadline(loadChart(client, hat, chart.id, true));
      if (!current()) return;
      if (latest.id !== chart.id || !chartExportable(latest)) {
        setFresh(null); setShareReadFailed(true);
        return;
      }
      // Never send a new snapshot until the person has reviewed it, or
      // rasterize the previous SVG after a change to any exported field.
      if (JSON.stringify(latest) !== JSON.stringify(fresh)) {
        setVerifiedAt(new Date()); setFresh(latest);
        throw new Error('Figures changed. Review the updated chart, then export again.');
      }
      if (format === 'pdf') {
        failure = 'The PDF could not be prepared. Try again or shorten the chart title.';
        const bytes: Uint8Array = pulseHandoutBytes(report);
        failure = 'The PDF export could not be confirmed. If you chose an app, check it before trying again.';
        await exportChartPDF(bytes, current, t('Share printable chart'));
      } else {
        const image = format === 'slide' ? slideSvg.current : svg.current;
        if (!image) throw new Error('Picture is not ready.');
        const size = chartRasterSize(latest, language, format === 'slide');
        failure = 'Picture is not ready.';
        const bytes = await withReadDeadline(new Promise<string>(resolve => image.toDataURL(resolve, size)));
        if (!current()) return;
        failure = 'The picture export could not be confirmed. If you chose an app, check it before trying again.';
        await exportChartPNG(bytes, current, t(format === 'slide' ? 'Share chart slide' : 'Share chart picture'));
      }
    } catch (reason) {
      if (!current()) return;
      const message = reason instanceof Error ? reason.message : undefined;
      setError({ copy: chartExportCopy.find(copy => copy === message) ?? failure });
    } finally {
      exporting.current = false;
      if (current()) setBusy(false);
    }
  }
  const visibleTargets = targets.filter((target) => target.kind !== 'chapter' || fresh?.scope === 'chapter');
  return <Sheet title={t('Share {title}', { title: chart.title })} onClose={onClose}><Body fitWords>{t('The live chart links to your figures instead of copying them. Each viewer sees it through their own current role, the quarterly survey requirement and the privacy minimum.')}</Body>
    {shareReadFailed ? <StateMessage fitWords title={t('Sharing options could not load')}
      body={t('The chart or its destinations couldn’t be checked. Try again.')}
      action={<Button fitWords keepPill label={t('Retry sharing options')} variant="secondary" onPress={() => retryShareRead((value) => value + 1)} />} />
      : !fresh ? <Body fitWords>{t('Checking the chart and sharing options…')}</Body> : null}
    {sendResult === 'sent' ? <Body fitWords>{t('Chart sent.')}</Body> : null}
    {practiceNotice ? <View accessibilityLiveRegion="polite"><Body fitWords>{practiceNotice}</Body></View> : null}
    {fresh && chartShareable(fresh) ? <>
      <ChartExportFrame size={fresh.figures.withheld ? null : chartRasterSize(fresh, language, false)}>
        <SavedChartGraphic ref={svg} figures={fresh.figures} form={fresh.spec.form} title={fresh.title} period={fresh.spec.period} level={fresh.spec.level} picture />
      </ChartExportFrame>
      {visibleTargets.length > 0 && <Body fitWords muted>{t('The list shows up to {limit} recent destinations of each kind.', { limit: CHART_SHARE_DESTINATION_LIMIT })}</Body>}
      {visibleTargets.map((target) => <Button fitWords keepPill key={`${target.kind}:${target.id}`} label={t(target.kind === 'chapter' ? 'Send to campaign space: {title}' : 'Send to direct message: {title}', { title: target.title === 'Campaign committee' ? t('Campaign committee') : target.title })} busy={busy} variant="secondary" onPress={() => { void send(target.kind, target.id); }} />)}
      {!visibleTargets.length ? <Body fitWords>{t(fresh.scope === 'chapter'
        ? 'No existing share destination is available. Open a campaign space or a direct conversation in Messages first.'
        : 'No existing share destination is available. Open a direct conversation in Messages first.')}</Body> : null}
      <Body fitWords muted>{t('Exported files go to the app you choose. That copy cannot update or be withdrawn. Small groups and personal measures cannot be exported.')}</Body>
      {exportBlockedReason ? <View accessibilityLiveRegion="polite"><Body fitWords>{exportBlockedReason}</Body></View> : null}
      <Button fitWords keepPill label={t('Export picture')} variant="secondary" busy={busy} disabled={Boolean(exportBlockedReason)}
        disabledReason={exportBlockedReason} disabledReasonInline={false} onPress={() => { void exportFile('picture'); }} />
      {report ? <>
        <Heading fitWords level={2}>{t('Full saved period')}</Heading>
        <Body fitWords muted>{t('Includes all {count} values, scope and source. Temporary comparisons are excluded.', { count: report.rows.length })}</Body>
        {slide ? <>
          <ChartExportFrame size={chartRasterSize(fresh, language, true)}>
            <PulseChartSlide slide={slide} ref={slideSvg} />
          </ChartExportFrame>
          <Button fitWords keepPill label={t('Export slide (PNG)')} busy={busy} variant="secondary" onPress={() => { void exportFile('slide'); }} />
        </> : <Body fitWords>{t('The full chart won’t fit on one slide. Use the printable PDF for every value.')}</Body>}
        <Button fitWords keepPill label={t('Export printable PDF')} busy={busy} onPress={() => { void exportFile('pdf'); }} />
      </> : null}
    </> : null}{error ? <Body fitWords accessibilityRole="alert">{t(error.copy)}</Body> : null}
  </Sheet>;
}

export function LiveChartMessage({ body }: { body: string }) {
  const { key } = usePulseChartActor();
  const { t } = useNativeUi();
  const lifted = useLiftedCopy();
  const id = chartReference(body);
  if (!id) return null;
  // The hold menu's lifted copy shows a still card: no second read, no second announcement.
  if (lifted) return <Card><Heading fitWords level={3}>{t('Live chart')}</Heading></Card>;
  return <LiveChartReference key={`${key}:${id}`} id={id} />;
}

const liveChartReadCopy: Record<ChartReadError['reason'] | 'timeout', NativeUiKey> = {
  connection: 'The live chart didn’t load because the connection was interrupted. Check your connection and try again.',
  signIn: 'Sign in again to open the live chart.',
  verification: 'Verify your sign-in to open the live chart, using two-step verification if needed.',
  fullSignIn: 'Sign in with your password to open the live chart.',
  unavailable: 'This live chart isn’t available.',
  service: 'The chart service couldn’t answer. Try again.',
  timeout: 'The live chart took too long to load. Try again.',
  unknown: 'The live chart didn’t load. Try again.',
};

function LiveChartReference({ id }: { id: string }) {
  const { app, hat } = usePulseChartActor();
  const { language, t } = useNativeUi();
  const [chart, setChart] = useState<SavedChart | null>(null), [failure, setFailure] = useState<keyof typeof liveChartReadCopy | null>(null), [attempt, retry] = useState(0);
  const notice = failure ? t(liveChartReadCopy[failure]) : null;
  const announce = useAccessibilityAnnouncementQueue(useId());
  useEffect(() => {
    if (notice && Platform.OS === 'ios') return announce(notice);
  }, [announce, notice]);
  useFocusEffect(useCallback(() => {
    let active = true; setChart(null); setFailure(null);
    const session = app.session;
    if (!session || app.mode !== 'authenticated' || app.sessionRestricted) return;
    const readLiveChart = async () => {
      try {
        const next = await withReadDeadline(loadChart(pulseChartClient(session), hat, id));
        if (active) setChart(next);
      } catch (error) {
        if (active) setFailure(error instanceof ChartReadError ? error.reason : error instanceof ReadDeadlineError ? 'timeout' : 'unknown');
      }
    };
    void readLiveChart();
    const listener = AppState.addEventListener('change', (state) => { if (state !== 'active') { active = false; setChart(null); setFailure(null); } else retry((value) => value + 1); });
    return () => { active = false; setChart(null); listener.remove(); };
  }, [app.session, app.mode, app.sessionRestricted, hat, id, attempt]));
  return <Card>
    <Heading fitWords level={3}>{chart?.title ?? t('Live chart')}</Heading>
    {chart ? <>
      <SavedChartGraphic embedded figures={chart.figures} form={chart.spec.form} title={chart.title} period={chart.spec.period} level={chart.spec.level} arrivalKey={`saved-chart-live:${id}`}
        monthDetail={row => <ChartMonthDetail chart={chart} row={row} />} />
      <Body fitWords muted>{t('Counted from {source}', { source: savedChartSourceText(chart.figures.countedFrom, language) })}</Body>
    </> : <View accessibilityLiveRegion="polite">{notice
      ? <Body fitWords accessibilityRole="alert">{notice}</Body>
      : <Body fitWords>{t('Checking your current access…')}</Body>}</View>}
    <Button fitWords keepPill label={t('Refresh live chart')} variant="secondary" onPress={() => retry((value) => value + 1)} />
  </Card>;
}
