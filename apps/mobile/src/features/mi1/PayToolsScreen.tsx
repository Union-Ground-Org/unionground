import { normalizePayScaleGrade, normalizePayScaleStep } from '../../../../../src/features/pay/catalog.js';
import { defineRetainedSurface, useRetainedDraft, type Held, type RetainedDraft } from '../../lib/retainedDraft';
import { withReadDeadline } from '../../lib/readDeadline';
import { dollarsToCents } from '../../../../../src/features/pay/money.js';
import { isIsoDate, normalizeGrade, normalizeStepNumber } from '../../../../../src/features/pay/rules.js';
import { findMarkedRate, isMarkedStep, offerMarkedRate } from '../../../../../src/features/pay/mark.js';
import { zoneDay } from '../../../../../src/lib/zoneTime.js';
import { useSessionViewerTimeZone } from '../../lib/useSessionViewerTimeZone';
import { useZoneCalendarDay } from '../../lib/useZoneCalendarDay';
import type { PayMark, PayMarkOwner } from '../../services/payMark';
import { usePayMark, type KeptPayMark } from './usePayMark';
import { useBusinessDraftState } from '../../lib/useBusinessDraftState';
import { parseBoolean, parseString, useKeptDraftState } from '../../lib/keptDrafts';
import { useBusinessOperation } from '../../lib/useBusinessWriter';
import { BUSINESS_SAVED_STALE, checkBusinessContinuation, settleBusinessWrite } from '../../lib/businessWriteContinuation';
import { useNativeUi } from '../../lib/useNativeUi';
import type { NativeUiKey, NativeUiText } from '../../lib/nativeUiCopy';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text, TextInput } from '../../components/Text';
import { ActionsWithDock } from '../../components/KeyboardActionDock';
import { useKeyboardRevealBlocks, useScreenKeyboardRevealBlocks, type RevealBlock } from '../../components/keyboardRevealBlocks';

import { Body, Button, ButtonRow, Card, Group, GroupRow, Heading, Screen, StateMessage, StatusPill } from '../../components/ui';
import { DateField } from '../../components/DateField';
import { SavedWorkWaiting } from '../../components/SavedWorkCheckFailed';
import {
  authorizePay,
  buildNativePayActor,
  calculatePay,
  createMemoryPayCatalog,
  createPayRpcAdapter,
  createPayTools,
  describePayCalculationForAccessibility,
  describePayComparisonForAccessibility,
  PAY_NATIVE_PERSISTENCE,
  payStatusPillLabel,
  payStatusPillState,
  presentCalculation,
  presentCatalog,
  presentLoading,
  presentRetry,
  toPayActor,
  type NativeOrganizationActor,
} from '../../lib/mi1PayShared';
import { deviceCalendarDay } from '../../lib/evidenceTimestamp';
import { useAccessibilityAnnouncementQueue } from '../../lib/announce';
import { haptics } from '../../services/haptics';
import { getSupabaseClient } from '../../services/supabase';
import { bindBusinessApi } from '../../services/businessWriters';
import { useBusinessRequests, useBusinessWriter, useBusinessState } from '../../lib/useBusinessWriter';
import { useApp } from '../../state/AppProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { minimumTouchTarget, pairedFieldsMaxFontScale, spacing } from '../../theme/tokens';
import { typeface } from '../../theme/typeface';
import { mi1Styles as styles } from './mi1Styles';
import { useMemberOrganizationCurrency } from '../../services/memberSwitches';

function numberOrZero(value: string): number {
  return value.trim() ? Number(value) : 0;
}

const PAY_BUCKET_LABELS: Record<string, NativeUiKey> = {
  regular: 'Regular',
  overtime: 'Overtime',
  night: 'Night',
  weekend: 'Weekend',
  standby: 'Standby',
};

/** A pay bucket's name in the member's language; an unknown bucket shows its key. */
function payBucketLabel(kind: string, t: NativeUiText): string {
  const key = PAY_BUCKET_LABELS[kind];
  return key ? t(key) : kind;
}

/**
 * Every status pill on this screen. Both the worker copy and the ramp state are
 * resolved from the presentation's machine state: left to the pill's own label
 * rule the whole pay vocabulary falls through to 'active', and a failed run
 * looks like a finished one. A card whose outcome has its own words passes them
 * as `label`.
 */
function PayStatusPill({ state, label }: { state: string; label?: string }) {
  // #9502: the machine-state words are app-owned copy, shown in the member's language.
  const { catalogLabel } = useNativeUi();
  return <StatusPill label={label ?? catalogLabel(payStatusPillLabel(state))} state={payStatusPillState(state)} />;
}

export function PayToolsRoute() {
  const writer = useBusinessWriter();
  const { mode, dashboard, previewHat, organizationRoles, organizationID, session, sampleHat, storeDemo } = useApp();
  const actor = useMemo(() => buildNativePayActor({
    userId: dashboard?.member.id ?? null,
    organizationId: organizationID,
    chapterId: dashboard?.member.chapterID ?? null,
    roles: organizationRoles,
    selectedHat: previewHat,
    authenticated: mode === 'authenticated' || mode === 'preview',
    mfaSatisfied: mode === 'authenticated' || mode === 'preview',
  }), [dashboard?.member.chapterID, dashboard?.member.id, mode, organizationID, organizationRoles, previewHat]);
  const api = useMemo(() => {
    if (mode === 'preview') {
      return { loadCatalog: async () => ({ ok: true, catalog: createMemoryPayCatalog() }) };
    }
    const client = getSupabaseClient();
    return client ? bindBusinessApi(client, writer, createPayRpcAdapter, ['list_pay_scale_grades', 'list_pay_scale_steps']) : null;
    // A change of session mode (a sign-in, a sign-out) builds the client again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, writer]);
  const userID = mode === 'authenticated' ? session?.user.id ?? null : null;
  const practice = Boolean(sampleHat) || storeDemo;
  const markOwner = useMemo(() => (userID && organizationID ? { userID, organizationID, practice } : null), [userID, organizationID, practice]);
  return <PayToolsScreen actor={actor} api={api} markOwner={markOwner} />;
}

type PayCatalog = ReturnType<typeof createMemoryPayCatalog>;
type PayCatalogWrite = { ok: boolean; reason?: string };
// Grades and rates publish independently. Only the submitted half is locked
// while the session check unmounts the editor and the original request finishes.
const emptyGrade = { grade: '', title: '', jobFamily: '', stepCount: '', description: '' };
const emptyRate = { rateGrade: '', stepNumber: '', effectiveOn: '', hourlyRate: '' };
const gradeSurface = defineRetainedSurface<Held<typeof emptyGrade>>('pay-grade', { retireOnChapterSwitch: true });
const rateSurface = defineRetainedSurface<Held<typeof emptyRate>>('pay-rate', { retireOnChapterSwitch: true });
type PayCatalogApi = {
  loadCatalog: () => Promise<{ ok: boolean; catalog?: PayCatalog }>;
  upsertGrade?: (actor: unknown, record: unknown) => Promise<PayCatalogWrite>;
  upsertStep?: (actor: unknown, record: unknown) => Promise<PayCatalogWrite>;
};

function PayFormCard({ reveal, details, children }: PropsWithChildren<{ reveal: RevealBlock; details?: ReactNode }>) {
  return <Card><View {...reveal.block} style={styles.stack}>{children}</View>{details}</Card>;
}

// #12816 (ios-advisor-348, ios-coordinator-398, ios-steward-374): grade and
// step were typed even when the published scale was loaded. With a published
// scale they are picked from it; "None" leaves the field empty, as an empty
// text field did. With nothing published the typed field (`fallback`) stays.
function ScaleChoice({ label, options, value, onChange, fallback, required = false }: {
  label: string;
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
  fallback: ReactNode;
  /** One of the options has to be picked, so "None" is not offered. */
  required?: boolean;
}) {
  const theme = useTheme();
  const { t } = useNativeUi();
  if (options.length === 0) return <>{fallback}</>;
  const choices: readonly string[] = required ? options : ['', ...options];
  return (
    <>
      <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{label}</Text>
      <View style={styles.wrap} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {choices.map((option) => {
          const name = option || t('None');
          return <Button key={option || 'none'} label={name} accessibilityLabel={`${label}: ${name}`} selected={value === option} variant="secondary" fitWords onPress={() => onChange(option)} />;
        })}
      </View>
    </>
  );
}

// #12809 (ios-member-318, android-admin-273, android-vp-312): money, percent
// and hour fields were bare boxes whose only hint was "Optional". The unit now
// sits beside the number; the field's spoken name already says what it holds.
type PayUnit = 'money' | 'percent' | 'hours' | 'times';
const PayCurrencyContext = createContext('USD');

function currencySymbol(currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).formatToParts(0).find((part) => part.type === 'currency')?.value ?? currency;
  } catch {
    return currency; // swallow-ok: an engine without this currency's data shows its code instead
  }
}

function UnitInput({ unit, children }: PropsWithChildren<{ unit: PayUnit }>) {
  const theme = useTheme();
  const { locale, t } = useNativeUi();
  const currency = useContext(PayCurrencyContext);
  const mark = unit === 'money' ? currencySymbol(currency, locale) : unit === 'percent' ? '%' : unit === 'times' ? '×' : t('hrs');
  const text = <Text accessibilityElementsHidden importantForAccessibility="no" style={[styles.fieldLabel, { color: theme.mutedForeground }]}>{mark}</Text>;
  return <View style={styles.row}>{unit === 'money' ? text : null}<View style={styles.rowTitle}>{children}</View>{unit === 'money' ? null : text}</View>;
}

// Optional inputs fold away until asked for (android-steward-321,
// ios-steward-376). A group that holds a value stays open with no Hide
// control, so nothing that counts in the estimate is ever out of sight.
function FoldedFields({ openLabel, closeLabel, filled, children }: PropsWithChildren<{ openLabel: string; closeLabel: string; filled: boolean }>) {
  const [open, setOpen] = useState(false);
  if (filled) return <>{children}</>;
  return <>
    <Button fitWords keepPill label={open ? closeLabel : openLabel} variant="secondary" selected={open} onPress={() => setOpen(!open)} />
    {open ? children : null}
  </>;
}

// #12813: Pay tools opens on its entries, one
// list of rows, each opening its own short form below. A form that holds a
// typed value stays shown, so nothing typed is out of sight.
type PayTool = 'tables' | 'compare' | 'estimate' | 'publish';
function PayToolRow({ title, purpose, shown, last, onPress }: { title: string; purpose: string; shown: boolean; last: boolean; onPress: () => void }) {
  const theme = useTheme();
  // The list row Forms and Work compose too, part for part (ledger 1424 folds
  // the three into one shared part once the phone Kit exists, standards 2.16).
  return <GroupRow last={last}>
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={purpose} accessibilityState={{ expanded: shown }} onPress={onPress}
      style={({ pressed }) => [payPair.listRow, { opacity: pressed ? 0.7 : 1 }]}>
      <View style={payPair.listRowText}>
        <Text style={[payPair.listRowTitle, { color: theme.foreground }]}>{title}</Text>
        <Body muted>{purpose}</Body>
      </View>
      <Text accessibilityElementsHidden importantForAccessibility="no" style={[payPair.listRowTitle, { color: theme.mutedForeground }]}>›</Text>
    </Pressable>
  </GroupRow>;
}

// Ledger 1463: above the paired-fields font scale (the cutoff #13606 uses for
// the workload form) the rate and the hours take one row each, so at large
// text their labels and placeholders are not squeezed; below it they wrap
// only by width.
export function payPairStacked(fontScale: number): boolean {
  return fontScale > pairedFieldsMaxFontScale;
}

const payPair = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  stack: { gap: 12 },
  rateRow: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.sm },
  cell: { flexGrow: 1, flexBasis: 140 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: minimumTouchTarget },
  listRowText: { flex: 1, minWidth: 0 },
  listRowTitle: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  // #16170: a rate and its "This is my pay" share a line while both fit it.
  markRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  markRowText: { flexGrow: 1, flexShrink: 1, flexBasis: 190 },
});

type ScaleRow = { grade: string; stepNumber: number };
/** A published rate as Pay-scale tables lists it (presentCatalog's success rows). */
type PublishedRateRow = ScaleRow & { effectiveOn: string; hourly: string };

// #9495 (#11278): pay figures are in the organization's currency, whose
// scale is unknown until it is read, so the tools wait for it.
export function PayToolsScreen({ actor, api = null, markOwner = null }: {
  actor: NativeOrganizationActor;
  api?: PayCatalogApi | null;
  /** Who a "This is my pay" mark is kept for; without one no rate can be marked. */
  markOwner?: PayMarkOwner | null;
}) {
  const currency = useMemberOrganizationCurrency();
  const { t } = useNativeUi();
  if (!currency) {
    return <Screen><StateMessage title={t('Amounts are unavailable')} body={t("Your organization's billing currency has not loaded, so pay figures can't be shown or entered. Reopen Pay tools to try again.")} /></Screen>;
  }
  return <PayCurrencyContext.Provider value={currency}><PayToolsScreenBody key={currency} actor={actor} api={api} currency={currency} markOwner={markOwner} /></PayCurrencyContext.Provider>;
}

function PayToolsScreenBody({ actor, api, currency, markOwner }: {
  markOwner: PayMarkOwner | null;
  actor: NativeOrganizationActor;
  api: PayCatalogApi | null;
  currency: string;
}) {
  const { block, relay } = useScreenKeyboardRevealBlocks();
  const compareReveal = block('compare-pay', { dock: true });
  const estimateReveal = block('estimate-pay', { dock: true });
  const pairStacked = payPairStacked(useWindowDimensions().fontScale);
  const ui = useNativeUi();
  const { catalogLabel, locale, t } = ui;
  const effectiveDateLabel = (day: string) => deviceCalendarDay(day, locale) ?? t('Date unavailable');
  const theme = useTheme();
  const payActor = useMemo(() => toPayActor(actor), [actor]);
  const announcementOwner = `pay-tools:${actor.userId ?? ''}:${actor.organizationId ?? ''}:${actor.selectedHat ?? ''}:${actor.mfaSatisfied}`;
  const queueAnnouncement = useAccessibilityAnnouncementQueue(
    announcementOwner,
  );
  const writeGate = authorizePay({ actor: payActor, organizationId: payActor.selectedOrganizationId, capability: 'write_catalog' });
  const fresh = writeGate.ok && Boolean(api?.upsertGrade && api.upsertStep);
  const item = JSON.stringify([actor.userId, actor.organizationId, actor.chapterId, currency]);
  const gradeDraft = useRetainedDraft({ surface: gradeSurface, item, empty: emptyGrade, scope: 'organization', fresh });
  const rateDraft = useRetainedDraft({ surface: rateSurface, item, empty: emptyRate, scope: 'organization', fresh });
  const publishing = gradeDraft.value !== emptyGrade || rateDraft.value !== emptyRate;
  const [openTools, setOpenTools] = useState<readonly PayTool[]>(publishing ? ['publish'] : []);
  const [catalog, setCatalog] = useBusinessDraftState(() => createMemoryPayCatalog());
  const [catalogState, setCatalogState] = useBusinessDraftState<'loading' | 'ready' | 'retry'>('ready');
  const catalogRequest = useRef(0);
  const tools = useMemo(() => createPayTools({ actor: payActor, catalog, currency }), [catalog, payActor, currency]);
  // #15149: the typed calculator inputs survive a return to the foreground
  // (kept by the feature route through the session check that unmounts this
  // screen); they are never sent, so nothing is held.
  const [hourlyRate, setHourlyRate] = useKeptDraftState('pay-tools.hourlyRate', '', parseString);
  const [regularHours, setRegularHours] = useKeptDraftState('pay-tools.regularHours', '', parseString);
  const [overtimeHours, setOvertimeHours] = useKeptDraftState('pay-tools.overtimeHours', '', parseString);
  const [overtimeMultiplier, setOvertimeMultiplier] = useKeptDraftState('pay-tools.overtimeMultiplier', '', parseString);
  const [nightHours, setNightHours] = useKeptDraftState('pay-tools.nightHours', '', parseString);
  const [nightMultiplier, setNightMultiplier] = useKeptDraftState('pay-tools.nightMultiplier', '', parseString);
  const [weekendHours, setWeekendHours] = useKeptDraftState('pay-tools.weekendHours', '', parseString);
  const [weekendMultiplier, setWeekendMultiplier] = useKeptDraftState('pay-tools.weekendMultiplier', '', parseString);
  const [standbyHours, setStandbyHours] = useKeptDraftState('pay-tools.standbyHours', '', parseString);
  const [standbyHourlyRate, setStandbyHourlyRate] = useKeptDraftState('pay-tools.standbyHourlyRate', '', parseString);
  const [amountPaid, setAmountPaid] = useKeptDraftState('pay-tools.amountPaid', '', parseString);
  const [raisePercent, setRaisePercent] = useKeptDraftState('pay-tools.raisePercent', '', parseString);
  const [unpaidPeriods, setUnpaidPeriods] = useKeptDraftState('pay-tools.unpaidPeriods', '', parseString);
  const [grade, setGrade] = useKeptDraftState('pay-tools.grade', '', parseString);
  const [stepNumber, setStepNumber] = useKeptDraftState('pay-tools.stepNumber', '', parseString);
  const [effectiveOn, setEffectiveOn] = useKeptDraftState('pay-tools.effectiveOn', '', parseString);
  const [hoursPerYear, setHoursPerYear] = useKeptDraftState('pay-tools.hoursPerYear', '', parseString);
  const [checksPerYear, setChecksPerYear] = useKeptDraftState('pay-tools.checksPerYear', '', parseString);
  const [result, setResult] = useBusinessDraftState<any>(null);
  const [comparison, setComparison] = useBusinessDraftState<any>(null);
  const [leftGrade, setLeftGrade] = useKeptDraftState('pay-tools.leftGrade', '', parseString);
  const [leftStep, setLeftStep] = useKeptDraftState('pay-tools.leftStep', '', parseString);
  const [leftDate, setLeftDate] = useKeptDraftState('pay-tools.leftDate', '', parseString);
  const [rightGrade, setRightGrade] = useKeptDraftState('pay-tools.rightGrade', '', parseString);
  const [rightStep, setRightStep] = useKeptDraftState('pay-tools.rightStep', '', parseString);
  const [rightDate, setRightDate] = useKeptDraftState('pay-tools.rightDate', '', parseString);
  const [comparisonHoursPerYear, setComparisonHoursPerYear] = useKeptDraftState('pay-tools.comparisonHoursPerYear', '', parseString);
  const [comparisonChecksPerYear, setComparisonChecksPerYear] = useKeptDraftState('pay-tools.comparisonChecksPerYear', '', parseString);

  const reloadCatalog = useCallback(async () => {
    const request = ++catalogRequest.current;
    setResult(null);
    setComparison(null);
    if (!actor.organizationId) {
      setCatalog(createMemoryPayCatalog());
      setCatalogState('ready');
      return;
    }
    if (!api) {
      setCatalog(createMemoryPayCatalog());
      setCatalogState('retry');
      return;
    }
    setCatalogState('loading');
    const loaded = await api.loadCatalog();
    if (request !== catalogRequest.current) return;
    if (!loaded.ok || !loaded.catalog) {
      setCatalog(createMemoryPayCatalog());
      setCatalogState('retry');
      setResult((current: { state?: unknown } | null) => current?.state === 'loading'
        ? presentRetry('Wage and back-pay calculator')
        : current);
      return;
    }
    setCatalog(loaded.catalog);
    setCatalogState('ready');
    setResult((current: { state?: unknown } | null) => current?.state === 'loading' ? null : current);
  }, [actor.organizationId, api, setResult, setComparison, setCatalog, setCatalogState]);

  useEffect(() => {
    void reloadCatalog();
    return () => {
      catalogRequest.current += 1;
    };
  }, [reloadCatalog]);

  const catalogView = catalogState === 'loading'
    ? presentLoading('Pay-scale tables')
    : catalogState === 'retry'
      ? presentRetry('Pay-scale tables')
      : presentCatalog(tools.query({}), { currency });
  const scaleRows: readonly ScaleRow[] = catalogView.state === 'success' && 'rows' in catalogView && Array.isArray(catalogView.rows) ? catalogView.rows : [];
  const gradeOptions: readonly string[] = [...new Set(scaleRows.map((row) => String(row.grade)))];
  const stepOptions = (forGrade: string): string[] => [...new Set(scaleRows
    .filter((row) => !forGrade || String(row.grade) === forGrade)
    .map((row) => Number(row.stepNumber)))]
    .sort((a, b) => a - b)
    .map(String);
  // A new grade keeps the chosen step only when that grade publishes it.
  const pickGrade = (setGradeValue: (next: string) => void, step: string, setStep: (next: string) => void) => (next: string) => {
    setGradeValue(next);
    if (step && !stepOptions(next).includes(step)) setStep('');
  };

  // #16170: the rate this person marked as theirs. It stands in for the
  // comparison's From fields and the estimate's grade and step only while they
  // are empty and unchanged, and does not count as a typed value. "Changed" is
  // kept with the fields, so a cleared choice stays cleared through a resume.
  const keptMark = usePayMark(markOwner);
  const { viewerZone } = useSessionViewerTimeZone();
  const today: string = zoneDay(useZoneCalendarDay([viewerZone]), viewerZone) ?? '';
  const [fromTouched, setFromTouched] = useKeptDraftState('pay-tools.fromTouched', false, parseBoolean);
  const [publishedTouched, setPublishedTouched] = useKeptDraftState('pay-tools.publishedTouched', false, parseBoolean);
  const scaleRead = catalogView.state === 'success' || (catalogView.state === 'empty' && !('reason' in catalogView && catalogView.reason));
  const publishedRates = scaleRows as readonly PublishedRateRow[];
  const markedRate: MarkedRate = scaleRead && keptMark ? findMarkedRate(publishedRates, keptMark.mark, today) : null;
  const from = offerMarkedRate({ grade: leftGrade, step: leftStep, date: leftDate }, fromTouched, markedRate?.row ?? null);
  const published = offerMarkedRate({ grade, step: stepNumber }, publishedTouched, markedRate?.row ?? null);
  const editFrom = (change: Partial<Record<'grade' | 'step' | 'date', string>>) => {
    const next = { ...from, ...change };
    setLeftGrade(next.grade);
    setLeftStep(next.step);
    setLeftDate(next.date);
    setFromTouched(true);
  };
  const editPublished = (change: Partial<Record<'grade' | 'step', string>>) => {
    const next = { ...published, ...change };
    setGrade(next.grade);
    setStepNumber(next.step);
    setPublishedTouched(true);
  };
  // As pickGrade: a new grade keeps the step only when it publishes it.
  const keptStep = (nextGrade: string, step: string) => (step && !stepOptions(nextGrade).includes(step) ? '' : step);

  function runEstimate() {
    const hourly = Number(hourlyRate);
    const usesCatalogRate = !hourlyRate.trim() && (published.grade.trim() || published.step.trim());
    if (usesCatalogRate && catalogState !== 'ready') {
      const presented = catalogState === 'loading'
        ? presentLoading('Wage and back-pay calculator')
        : presentRetry('Wage and back-pay calculator');
      setResult(presented);
      queueAnnouncement(describePayCalculationForAccessibility(presented, ui));
      void haptics.warning();
      return;
    }
    const rules = {
      ...(overtimeMultiplier.trim() ? { overtimeMultiplier: Number(overtimeMultiplier) } : {}),
      ...(nightMultiplier.trim() ? { nightMultiplier: Number(nightMultiplier) } : {}),
      ...(weekendMultiplier.trim() ? { weekendMultiplier: Number(weekendMultiplier) } : {}),
      ...(standbyHourlyRate.trim() ? { standbyHourlyCents: Math.round(Number(standbyHourlyRate) * 100) } : {}),
      ...(hoursPerYear.trim() ? { hoursPerYear: Number(hoursPerYear) } : {}),
      ...(checksPerYear.trim() ? { checksPerYear: Number(checksPerYear) } : {}),
    };
    const presented = presentCalculation(calculatePay({
      actor: payActor,
      catalog,
      organizationId: payActor.selectedOrganizationId,
      rules,
      currency,
      input: {
        hourlyRate: hourlyRate.trim() ? hourly : undefined,
        hours: {
          regular: numberOrZero(regularHours),
          overtime: numberOrZero(overtimeHours),
          night: numberOrZero(nightHours),
          weekend: numberOrZero(weekendHours),
          standby: numberOrZero(standbyHours),
        },
        amountPaid: amountPaid.trim() ? Number(amountPaid) : undefined,
        raisePercent: raisePercent.trim() ? Number(raisePercent) : undefined,
        unpaidPayPeriods: unpaidPeriods.trim() ? Number(unpaidPeriods) : 0,
        grade: published.grade.trim() || undefined,
        stepNumber: published.step.trim() ? Number(published.step) : undefined,
        effectiveOn: effectiveOn || undefined,
      },
    }), { currency });
    setResult(presented);
    queueAnnouncement(describePayCalculationForAccessibility(presented, ui));
    void (presented.state === 'success' ? haptics.success() : haptics.warning());
  }

  function runComparison() {
    if (catalogState !== 'ready') {
      const presented = catalogState === 'loading'
        ? presentLoading('Pay-scale comparison')
        : presentRetry('Pay-scale comparison');
      setComparison(presented);
      queueAnnouncement(describePayComparisonForAccessibility(presented, ui));
      void haptics.warning();
      return;
    }
    const presented = tools.presentCompare(
      {
        grade: from.grade.trim() || undefined,
        stepNumber: from.step.trim() ? Number(from.step) : undefined,
        effectiveOn: from.date || undefined,
      },
      {
        grade: rightGrade.trim() || undefined,
        stepNumber: rightStep.trim() ? Number(rightStep) : undefined,
        effectiveOn: rightDate || undefined,
      },
      {
        hoursPerYear: comparisonHoursPerYear.trim() ? Number(comparisonHoursPerYear) : undefined,
        checksPerYear: comparisonChecksPerYear.trim() ? Number(comparisonChecksPerYear) : undefined,
      },
    );
    setComparison(presented);
    queueAnnouncement(describePayComparisonForAccessibility(presented, ui));
    void (presented.state === 'success' ? haptics.success() : haptics.warning());
  }

  const comparisonDetails = comparison ? (
    <>
      <PayStatusPill state={comparison.state} />
      {comparison.message && !compareReveal.docked ? <Body muted>{catalogLabel(comparison.message)}</Body> : null}
      {comparison.state === 'success' ? (
        <>
          <Body>{t('From {grade} · Step {step} · {hourly} · effective {date} · annual {annual}', { grade: comparison.left.grade, step: comparison.left.stepNumber, hourly: comparison.left.hourly, date: effectiveDateLabel(comparison.left.effectiveOn), annual: comparison.left.annual })}</Body>
          <Body>{t('To {grade} · Step {step} · {hourly} · effective {date} · annual {annual}', { grade: comparison.right.grade, step: comparison.right.stepNumber, hourly: comparison.right.hourly, date: effectiveDateLabel(comparison.right.effectiveOn), annual: comparison.right.annual })}</Body>
          <Body>{t('Hourly difference {amount}', { amount: comparison.hourlyDelta })}</Body>
          <Body>{t('Annual difference {amount}', { amount: comparison.annualDelta })}</Body>
          <Body>{t('Per-paycheck difference {amount}', { amount: comparison.perCheckDelta })}</Body>
        </>
      ) : null}
      {comparison.state === 'retry' ? <Button label={t('Retry catalog')} onPress={reloadCatalog} variant="secondary" /> : null}
    </>
  ) : null;

  const catalogTitle = t('Pay-scale tables');
  const compareFilled = [leftGrade, leftStep, leftDate, rightGrade, rightStep, rightDate, comparisonHoursPerYear, comparisonChecksPerYear].some((value) => value.trim() !== '');
  const estimateFilled = [hourlyRate, regularHours, overtimeHours, overtimeMultiplier, nightHours, nightMultiplier, weekendHours, weekendMultiplier, standbyHours, standbyHourlyRate,
    amountPaid, raisePercent, unpaidPeriods, grade, stepNumber, effectiveOn, hoursPerYear, checksPerYear].some((value) => value.trim() !== '');
  const shownTool = (tool: PayTool) => openTools.includes(tool) || (tool === 'compare' && compareFilled) || (tool === 'estimate' && estimateFilled) || (tool === 'publish' && publishing);
  const payToolList: { key: PayTool; title: string; purpose: string }[] = [
    { key: 'tables', title: catalogTitle, purpose: t('See the pay rates your organization has published.') },
    { key: 'compare', title: t('Compare pay scales'), purpose: t('Compare two published grades, steps, or effective dates using explicit contract rules.') },
    { key: 'estimate', title: t('Estimate wages and back pay'), purpose: t('Work out pay owed from hours and a rate or a published step.') },
    ...(writeGate.ok && payActor.selectedOrganizationId ? [{ key: 'publish' as const, title: t('Publish pay-scale records'), purpose: t('Add your organization\'s grades and rates.') }] : []),
  ];

  return (
    <Screen>
      {relay}
      <Heading>{catalogLabel('Pay tools')}</Heading>
      <Body muted>{t('Estimates use a published scale or the rate you enter. They are not payroll or a stored issue.')}</Body>
      <Group>
        {payToolList.map((tool, index) => <PayToolRow key={tool.key} title={tool.title} purpose={tool.purpose} shown={shownTool(tool.key)} last={index === payToolList.length - 1}
          onPress={() => setOpenTools((open) => (open.includes(tool.key) ? open.filter((key) => key !== tool.key) : [...open, tool.key]))} />)}
      </Group>
      {shownTool('tables') ? <Card>
        {/* The rates straight away, no status pill and no button
            repeating the title; the disclaimer shows once. A catalog that is
            empty or did not load says so in words (2.8: a pill only for a real
            status). */}
        <Heading level={2}>{catalogTitle}</Heading>
        {keptMark && scaleRead && (publishedRates.length > 0 || keptMark.mark) ? <MyPay kept={keptMark} rate={markedRate} gradeOptions={gradeOptions} stepOptions={stepOptions} announce={queueAnnouncement} /> : null}
        {catalogView.message ? <Body muted>{catalogLabel(catalogView.message)}</Body> : null}
        {/* #12813 (ios-coordinator-399): the card says what it holds before its rates. */}
        <Body muted>{t('Union Ground loads no pay rates of its own. Each organization adds its own contract rates.')}</Body>
        {catalogView.state === 'success' && 'rows' in catalogView && Array.isArray(catalogView.rows) ? (
          <View>
            {publishedRates.map((row) => (
              <PublishedRate key={`${row.grade}-${row.stepNumber}-${row.effectiveOn}`} row={row} kept={keptMark} rate={markedRate} announce={queueAnnouncement} />
            ))}
          </View>
        ) : null}
        {catalogState === 'retry' ? <Button label={t('Try again')} onPress={reloadCatalog} variant="secondary" /> : null}
      </Card> : null}
      {shownTool('compare') ? <PayFormCard reveal={compareReveal} details={comparisonDetails}>
        <Heading level={2}>{t('Pay-scale comparison')}</Heading>
        <Body muted>{t('Compare two published employer grades, steps, or effective dates to see a wage gap. Enter the hours and paychecks that apply to you.')}</Body>
        {from.offered ? <Body muted>{t('Filled in from My pay. You can change it.')}</Body> : null}
        <ScaleChoice label={t('From grade')} options={gradeOptions} value={from.grade} onChange={(next) => editFrom({ grade: next, step: keptStep(next, from.step) })} fallback={<>
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('From grade')}</Text>
          <TextInput
            {...compareReveal.fieldFor('leftGrade')}
            accessibilityLabel={t('From grade')}
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            value={from.grade}
            onChangeText={(next) => editFrom({ grade: next })}
            placeholder={t('Published grade')}
            placeholderTextColor={theme.quietForeground}
            style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
          />
        </>} />
        <ScaleChoice label={t('From step')} options={stepOptions(from.grade)} value={from.step} onChange={(next) => editFrom({ step: next })} fallback={<>
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('From step')}</Text>
          <TextInput
            {...compareReveal.fieldFor('leftStep')}
            accessibilityLabel={t('From step')}
            keyboardType="number-pad"
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            value={from.step}
            onChangeText={(next) => editFrom({ step: next })}
            placeholder={t('Published step')}
            placeholderTextColor={theme.quietForeground}
            style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
          />
        </>} />
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('From date')}</Text>
        <DateField label={t('From date')} value={from.date} onChange={(next) => editFrom({ date: next })} fallback={<TextInput
            {...compareReveal.fieldFor('leftDate')}
            accessibilityLabel={t('From date')}
            keyboardType="numbers-and-punctuation"
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            value={from.date}
            onChangeText={(next) => editFrom({ date: next })}
            placeholder={t('YYYY-MM-DD')}
            placeholderTextColor={theme.quietForeground}
            style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
          />} />
        <ScaleChoice label={t('To grade')} options={gradeOptions} value={rightGrade} onChange={pickGrade(setRightGrade, rightStep, setRightStep)} fallback={<>
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('To grade')}</Text>
          <TextInput
            {...compareReveal.fieldFor('rightGrade')}
            accessibilityLabel={t('To grade')}
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            value={rightGrade}
            onChangeText={setRightGrade}
            placeholder={t('Published grade')}
            placeholderTextColor={theme.quietForeground}
            style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
          />
        </>} />
        <ScaleChoice label={t('To step')} options={stepOptions(rightGrade)} value={rightStep} onChange={setRightStep} fallback={<>
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('To step')}</Text>
          <TextInput
            {...compareReveal.fieldFor('rightStep')}
            accessibilityLabel={t('To step')}
            keyboardType="number-pad"
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            value={rightStep}
            onChangeText={setRightStep}
            placeholder={t('Published step')}
            placeholderTextColor={theme.quietForeground}
            style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
          />
        </>} />
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('To date')}</Text>
        <DateField label={t('To date')} value={rightDate} onChange={setRightDate} fallback={<TextInput
            {...compareReveal.fieldFor('rightDate')}
            accessibilityLabel={t('To date')}
            keyboardType="numbers-and-punctuation"
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            value={rightDate}
            onChangeText={setRightDate}
            placeholder={t('YYYY-MM-DD')}
            placeholderTextColor={theme.quietForeground}
            style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
          />} />
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Comparison annual hours')}</Text>
        <UnitInput unit="hours"><TextInput
          {...compareReveal.fieldFor('comparisonHoursPerYear')}
          accessibilityLabel={t('Comparison annual hours')}
          keyboardType="number-pad"
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={comparisonHoursPerYear}
          onChangeText={setComparisonHoursPerYear}
          placeholder={t('For example, {value}', { value: '2080' })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        /></UnitInput>
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Comparison paychecks per year')}</Text>
        <TextInput
          {...compareReveal.fieldFor('comparisonChecksPerYear')}
          accessibilityLabel={t('Comparison paychecks per year')}
          keyboardType="number-pad"
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={comparisonChecksPerYear}
          onChangeText={setComparisonChecksPerYear}
          placeholder={t('For example, {value}', { value: '26' })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        />
        <ActionsWithDock reveal={compareReveal} notice={comparison ? <Body>{describePayComparisonForAccessibility(comparison, ui)}</Body> : null}>
          <Button label={t('Compare rates')} onPress={runComparison} />
        </ActionsWithDock>
      </PayFormCard> : null}
      {shownTool('estimate') ? <><PayFormCard reveal={estimateReveal}>
        {/* #12839 (ios-member-317): a card title one step above its fields' bold 15pt labels, so it leads the form. */}
        <Heading level={2}>{t('Wage and back-pay calculator')}</Heading>
        {/* #12813 (android-admin-274, ios-steward-044): the instructions lead the form they explain. */}
        <Body muted>{t('Enter hours and either a direct rate or a published grade, step, and calculation date.')}</Body>
        {/* #12813: the rate and the hours sit side by side, wrapping to one column when narrow
            or, with large text, one row each (ledger 1463). */}
        <View style={pairStacked ? payPair.stack : payPair.row}>
          <View style={pairStacked ? undefined : payPair.cell}>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Hourly rate')}</Text>
            <UnitInput unit="money"><TextInput
              {...estimateReveal.fieldFor('hourlyRate')}
              accessibilityLabel={t('Hourly rate')}
              keyboardType="decimal-pad"
              keyboardAppearance={theme.appearance}
              selectionColor={theme.primary}
              value={hourlyRate}
              onChangeText={setHourlyRate}
              placeholder={t('Enter a rate you already know')}
              placeholderTextColor={theme.quietForeground}
              style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
            /></UnitInput>
          </View>
          <View style={pairStacked ? undefined : payPair.cell}>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Regular hours')}</Text>
            <UnitInput unit="hours"><TextInput
              {...estimateReveal.fieldFor('regularHours')}
              accessibilityLabel={t('Regular hours')}
              keyboardType="decimal-pad"
              keyboardAppearance={theme.appearance}
              selectionColor={theme.primary}
              value={regularHours}
              onChangeText={setRegularHours}
              placeholder={t('For example, {value}', { value: '80' })}
              placeholderTextColor={theme.quietForeground}
              style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
            /></UnitInput>
          </View>
        </View>
        <FoldedFields
          openLabel={t('Add overtime, night, weekend or standby hours')}
          closeLabel={t('Hide extra hours')}
          filled={[overtimeHours, overtimeMultiplier, nightHours, nightMultiplier, weekendHours, weekendMultiplier, standbyHours, standbyHourlyRate].some((value) => value.trim() !== '')}
        >
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('{label} (optional)', { label: t('Overtime hours') })}</Text>
        <UnitInput unit="hours"><TextInput
          {...estimateReveal.fieldFor('overtimeHours')}
          accessibilityLabel={t('{label} (optional)', { label: t('Overtime hours') })}
          keyboardType="decimal-pad"
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={overtimeHours}
          onChangeText={setOvertimeHours}
          placeholder={t('For example, {value}', { value: '4' })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        /></UnitInput>
        {numberOrZero(overtimeHours) > 0 ? (
          <>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Overtime multiplier')}</Text>
            <UnitInput unit="times"><TextInput
              {...estimateReveal.fieldFor('overtimeMultiplier')}
              accessibilityLabel={t('Overtime multiplier')}
              keyboardType="decimal-pad"
              keyboardAppearance={theme.appearance}
              selectionColor={theme.primary}
              value={overtimeMultiplier}
              onChangeText={setOvertimeMultiplier}
              placeholder={t('For example, {value}', { value: '1.5' })}
              placeholderTextColor={theme.quietForeground}
              style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
            /></UnitInput>
          </>
        ) : null}
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('{label} (optional)', { label: t('Night hours') })}</Text>
        <UnitInput unit="hours"><TextInput
          {...estimateReveal.fieldFor('nightHours')}
          accessibilityLabel={t('{label} (optional)', { label: t('Night hours') })}
          keyboardType="decimal-pad"
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={nightHours}
          onChangeText={setNightHours}
          placeholder={t('For example, {value}', { value: '8' })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        /></UnitInput>
        {numberOrZero(nightHours) > 0 ? (
          <>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Night multiplier')}</Text>
            <UnitInput unit="times"><TextInput
              {...estimateReveal.fieldFor('nightMultiplier')}
              accessibilityLabel={t('Night multiplier')}
              keyboardType="decimal-pad"
              keyboardAppearance={theme.appearance}
              selectionColor={theme.primary}
              value={nightMultiplier}
              onChangeText={setNightMultiplier}
              placeholder={t('For example, {value}', { value: '1.1' })}
              placeholderTextColor={theme.quietForeground}
              style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
            /></UnitInput>
          </>
        ) : null}
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('{label} (optional)', { label: t('Weekend hours') })}</Text>
        <UnitInput unit="hours"><TextInput
          {...estimateReveal.fieldFor('weekendHours')}
          accessibilityLabel={t('{label} (optional)', { label: t('Weekend hours') })}
          keyboardType="decimal-pad"
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={weekendHours}
          onChangeText={setWeekendHours}
          placeholder={t('For example, {value}', { value: '8' })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        /></UnitInput>
        {numberOrZero(weekendHours) > 0 ? (
          <>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Weekend multiplier')}</Text>
            <UnitInput unit="times"><TextInput
              {...estimateReveal.fieldFor('weekendMultiplier')}
              accessibilityLabel={t('Weekend multiplier')}
              keyboardType="decimal-pad"
              keyboardAppearance={theme.appearance}
              selectionColor={theme.primary}
              value={weekendMultiplier}
              onChangeText={setWeekendMultiplier}
              placeholder={t('For example, {value}', { value: '1.25' })}
              placeholderTextColor={theme.quietForeground}
              style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
            /></UnitInput>
          </>
        ) : null}
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('{label} (optional)', { label: t('Standby hours') })}</Text>
        <UnitInput unit="hours"><TextInput
          {...estimateReveal.fieldFor('standbyHours')}
          accessibilityLabel={t('{label} (optional)', { label: t('Standby hours') })}
          keyboardType="decimal-pad"
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={standbyHours}
          onChangeText={setStandbyHours}
          placeholder={t('For example, {value}', { value: '12' })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        /></UnitInput>
        {numberOrZero(standbyHours) > 0 ? (
          <>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Standby hourly rate')}</Text>
            <UnitInput unit="money"><TextInput
              {...estimateReveal.fieldFor('standbyHourlyRate')}
              accessibilityLabel={t('Standby hourly rate')}
              keyboardType="decimal-pad"
              keyboardAppearance={theme.appearance}
              selectionColor={theme.primary}
              value={standbyHourlyRate}
              onChangeText={setStandbyHourlyRate}
              placeholder={t('For example, {value}', { value: '3.00' })}
              placeholderTextColor={theme.quietForeground}
              style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
            /></UnitInput>
          </>
        ) : null}
        </FoldedFields>
        {published.offered ? <Body muted>{t('Filled in from My pay. You can change it.')}</Body> : null}
        <ScaleChoice label={t('Grade')} options={gradeOptions} value={published.grade} onChange={(next) => editPublished({ grade: next, step: keptStep(next, published.step) })} fallback={<>
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Grade')}</Text>
          <TextInput
            {...estimateReveal.fieldFor('grade')}
            accessibilityLabel={t('Grade')}
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            value={published.grade}
            onChangeText={(next) => editPublished({ grade: next })}
            placeholder={t('Optional when entering a rate')}
            placeholderTextColor={theme.quietForeground}
            style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
          />
        </>} />
        <ScaleChoice label={t('Step')} options={stepOptions(published.grade)} value={published.step} onChange={(next) => editPublished({ step: next })} fallback={<>
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Step')}</Text>
          <TextInput
            {...estimateReveal.fieldFor('stepNumber')}
            accessibilityLabel={t('Step')}
            keyboardType="number-pad"
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            value={published.step}
            onChangeText={(next) => editPublished({ step: next })}
            placeholder={t('Optional when entering a rate')}
            placeholderTextColor={theme.quietForeground}
            style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
          />
        </>} />
        {!hourlyRate.trim() && (published.grade.trim() || published.step.trim()) ? (
          <>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Calculation date')}</Text>
            <DateField label={t('Calculation date')} value={effectiveOn} onChange={setEffectiveOn} fallback={<TextInput
                {...estimateReveal.fieldFor('effectiveOn')}
                accessibilityLabel={t('Calculation date')}
                keyboardType="numbers-and-punctuation"
                keyboardAppearance={theme.appearance}
                selectionColor={theme.primary}
                value={effectiveOn}
                onChangeText={setEffectiveOn}
                placeholder={t('YYYY-MM-DD; required with grade and step')}
                placeholderTextColor={theme.quietForeground}
                style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
              />} />
          </>
        ) : null}
        <FoldedFields
          openLabel={t('Add back pay or a raise')}
          closeLabel={t('Hide back pay and raise')}
          filled={[amountPaid, raisePercent, unpaidPeriods, hoursPerYear, checksPerYear].some((value) => value.trim() !== '')}
        >
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('{label} (optional)', { label: t('Amount already paid') })}</Text>
        <UnitInput unit="money"><TextInput
          {...estimateReveal.fieldFor('amountPaid')}
          accessibilityLabel={t('{label} (optional)', { label: t('Amount already paid') })}
          keyboardType="decimal-pad"
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={amountPaid}
          onChangeText={setAmountPaid}
          placeholder={t('For example, {value}', { value: '1250.00' })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        /></UnitInput>
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('{label} (optional)', { label: t('Raise percent') })}</Text>
        <UnitInput unit="percent"><TextInput
          {...estimateReveal.fieldFor('raisePercent')}
          accessibilityLabel={t('{label} (optional)', { label: t('Raise percent') })}
          keyboardType="decimal-pad"
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={raisePercent}
          onChangeText={setRaisePercent}
          placeholder={t('For example, {value}', { value: '3' })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        /></UnitInput>
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('{label} (optional)', { label: t('Unpaid pay periods') })}</Text>
        <TextInput
          {...estimateReveal.fieldFor('unpaidPeriods')}
          accessibilityLabel={t('{label} (optional)', { label: t('Unpaid pay periods') })}
          keyboardType="number-pad"
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={unpaidPeriods}
          onChangeText={setUnpaidPeriods}
          placeholder={t('For example, {value}', { value: '2' })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        />
        {raisePercent.trim() ? (
          <>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('{label} (required)', { label: t('Annual hours') })}</Text>
            <UnitInput unit="hours"><TextInput
              {...estimateReveal.fieldFor('hoursPerYear')}
              accessibilityLabel={t('{label} (required)', { label: t('Annual hours') })}
              keyboardType="number-pad"
              keyboardAppearance={theme.appearance}
              selectionColor={theme.primary}
              value={hoursPerYear}
              onChangeText={setHoursPerYear}
              placeholder={t('For example, {value}', { value: '2080' })}
              placeholderTextColor={theme.quietForeground}
              style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
            /></UnitInput>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('{label} (required)', { label: t('Paychecks per year') })}</Text>
            <TextInput
              {...estimateReveal.fieldFor('checksPerYear')}
              accessibilityLabel={t('{label} (required)', { label: t('Paychecks per year') })}
              keyboardType="number-pad"
              keyboardAppearance={theme.appearance}
              selectionColor={theme.primary}
              value={checksPerYear}
              onChangeText={setChecksPerYear}
              placeholder={t('For example, {value}', { value: '26' })}
              placeholderTextColor={theme.quietForeground}
              style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
            />
          </>
        ) : null}
        </FoldedFields>
        <ActionsWithDock reveal={estimateReveal} notice={result ? <Body>{describePayCalculationForAccessibility(result, ui)}</Body> : null}>
          <Button label={t('Estimate')} onPress={runEstimate} />
        </ActionsWithDock>
      </PayFormCard>
      {result ? <Card>
        <PayStatusPill state={result.state} />
        {result.message && !estimateReveal.docked ? <Body muted>{catalogLabel(result.message)}</Body> : null}
        {result?.state === 'success' ? (
          <>
            <Body>{t('Hourly rate {amount}', { amount: result.rate.hourly })}</Body>
            {result.rate.annual ? <Body>{t('Annual pay {amount}', { amount: result.rate.annual })}</Body> : null}
            {result.cards.map((card: any) => (
              <Body key={card.kind}>{payBucketLabel(card.kind, t)} · {card.hours} h × {card.rate} = {card.amount}</Body>
            ))}
            <Body>{t('Gross owed {amount}', { amount: result.grossOwed })}</Body>
            {result.amountPaid ? <Body>{t('Amount already paid {amount}', { amount: result.amountPaid })}</Body> : null}
            <Body>{t('Wage underpayment {amount}', { amount: result.underpayment })}</Body>
            {result.raise ? (
              <>
                <Body>{t('Raise {percent}%', { percent: result.raise.percent })}</Body>
                <Body>{t('Current annual pay {amount}', { amount: result.raise.nowAnnual })}</Body>
                <Body>{t('New annual pay {amount}', { amount: result.raise.newAnnual })}</Body>
                <Body>{t('Annual raise difference {amount}', { amount: result.raise.annualDelta })}</Body>
                <Body>{t('Per-paycheck difference {amount}', { amount: result.raise.perCheckDelta })}</Body>
                <Body>{t('Raise retroactive pay {amount}', { amount: result.raise.retro })}</Body>
              </>
            ) : null}
            <Body>{t('Back pay {amount}', { amount: result.backPay })}</Body>
          </>
        ) : null}
        <Body muted>{result.disclaimer ? catalogLabel(result.disclaimer) : t("Estimates use the rates you entered or a published employer scale. They are not payroll or legal advice. Talk with an organizer before relying on a figure.")}</Body>
      </Card> : null}</> : null}
      {shownTool('publish') ? <CatalogPublisherCard
        key={payActor.selectedOrganizationId ?? 'no-organization'}
        actor={payActor}
        api={api}
        canWrite={writeGate.ok}
        gradeDraft={gradeDraft}
        rateDraft={rateDraft}
        currency={currency}
        announcementOwner={`${announcementOwner}:catalog`}
        onPublished={reloadCatalog}
      /> : null}
    </Screen>
  );
}

type MarkedRate = ReturnType<typeof findMarkedRate<PublishedRateRow>>;

/** Saves a mark, says what happened aloud, and answers whether it was refused. */
function useMarkSaver(kept: KeptPayMark | null, announce: (message: string) => unknown) {
  const { t } = useNativeUi();
  const [busy, setBusy] = useState(false);
  // Kept with the mark it left in place, so the refusal goes when that mark changes.
  const [refused, setRefused] = useState<{ mark: PayMark | null } | null>(null);
  async function save(next: PayMark | null): Promise<boolean> {
    if (!kept || busy) return false;
    setBusy(true);
    const saved = await kept.save(next);
    setBusy(false);
    setRefused(saved ? null : { mark: kept.mark });
    announce(!saved ? t('This phone did not save the change, so My pay stays as it was. Try again.')
      : next ? t('My pay is now {grade}, step {step}.', { grade: next.grade, step: next.stepNumber }) : t('My pay was removed.'));
    void (saved ? haptics.success() : haptics.warning());
    return saved;
  }
  return { busy, save, refusal: refused && refused.mark === kept?.mark ? t('This phone did not save the change, so My pay stays as it was. Try again.') : null };
}

// #16170: the marked rate leads the Pay-scale tables card, with Change and Remove.
function MyPay({ kept, rate, gradeOptions, stepOptions, announce }: {
  kept: KeptPayMark;
  rate: MarkedRate;
  gradeOptions: readonly string[];
  stepOptions: (grade: string) => string[];
  announce: (message: string) => unknown;
}) {
  const { locale, t } = useNativeUi();
  const { busy, save, refusal } = useMarkSaver(kept, announce);
  const [changing, setChanging] = useState<{ grade: string } | null>(null);
  const { mark } = kept;
  const row = rate?.row ?? null;
  return <View style={payPair.stack}>
    <Heading level={3}>{t('My pay')}</Heading>
    {mark ? null : <Body>{t('Choose This is my pay on your grade and step, and it will show here first.')}</Body>}
    {row ? <Body style={typeface.controlStrong}>{t('{grade} · Step {step} · {hourly} · effective {date}', { grade: row.grade, step: row.stepNumber, hourly: row.hourly, date: deviceCalendarDay(row.effectiveOn, locale) ?? t('Date unavailable') })}</Body> : null}
    {rate?.state === 'upcoming' ? <Body>{t('This rate has not started yet.')}</Body> : null}
    {mark && rate?.state === 'unpublished' ? <Body>{t('{grade}, step {step} is no longer in the published pay scale. Nothing else was chosen for you.', { grade: mark.grade, step: mark.stepNumber })}</Body> : null}
    <Body muted>{t('Only you can see this. It is your own note, not a record of your official pay.')} {t(kept.practice ? 'In the demo it is practice and is not kept for the next visitor.' : 'Kept on this phone until you sign out.')}</Body>
    {mark && changing ? <>
      <ScaleChoice required label={t('My grade')} options={gradeOptions} value={changing.grade} onChange={(grade) => setChanging({ grade })} fallback={null} />
      {/* Choosing the step is the change; there is nothing more to confirm. */}
      {changing.grade ? <ScaleChoice required label={t('My step')} options={stepOptions(changing.grade)} value={changing.grade === mark.grade ? String(mark.stepNumber) : ''} fallback={null}
        onChange={(step) => { void save({ grade: changing.grade, stepNumber: Number(step) }).then((saved) => { if (saved) setChanging(null); }); }} /> : null}
      <Button label={t('Cancel')} variant="secondary" busy={busy} onPress={() => setChanging(null)} />
    </> : mark ? <ButtonRow>
      {gradeOptions.length > 0 ? <Button label={t('Change')} accessibilityLabel={t('Change My pay')} variant="secondary" busy={busy} onPress={() => setChanging({ grade: gradeOptions.includes(mark.grade) ? mark.grade : '' })} /> : null}
      <Button label={t('Remove')} accessibilityLabel={t('Remove My pay')} variant="secondary" busy={busy} onPress={() => { void save(null); }} />
    </ButtonRow> : null}
    {refusal ? <Body accessibilityRole="alert">{refusal}</Body> : null}
  </View>;
}

function PublishedRate({ row, kept, rate, announce }: { row: PublishedRateRow; kept: KeptPayMark | null; rate: MarkedRate; announce: (message: string) => unknown }) {
  const theme = useTheme();
  const { locale, t } = useNativeUi();
  const { busy, save, refusal } = useMarkSaver(kept, announce);
  const named = { grade: row.grade, step: row.stepNumber, date: deviceCalendarDay(row.effectiveOn, locale) ?? t('Date unavailable') };
  return <View style={[payPair.rateRow, { borderTopColor: theme.line }]}>
    <View style={payPair.markRow}>
      <View style={payPair.markRowText}><Body>{t('{grade} · Step {step} · {hourly} · effective {date}', { ...named, hourly: row.hourly })}</Body></View>
      {rate?.row === row ? <Body style={[typeface.controlStrong, { color: theme.primary }]}>{`✓ ${t('My pay')}`}</Body>
        // Another date of the marked step: the mark already covers it.
        : kept && !isMarkedStep(kept.mark, row) ? <Button fitWords label={t('This is my pay')} accessibilityLabel={t('This is my pay: {grade}, step {step}, effective {date}', named)}
          variant="quiet" busy={busy} onPress={() => { void save({ grade: row.grade, stepNumber: row.stepNumber }); }} /> : null}
    </View>
    {refusal ? <Body accessibilityRole="alert">{refusal}</Body> : null}
  </View>;
}

function gradePublishIssue(grade: string, title: string, stepCount: number | null): NativeUiKey | undefined {
  if (!normalizeGrade(grade)) return 'Enter a catalog grade of 1 to 32 characters on one line.';
  const titleLength = title.trim().length;
  if (titleLength < 1 || titleLength > 120) return 'Enter a grade title of 1 to 120 characters.';
  if (stepCount !== null && !normalizeStepNumber(stepCount)) return 'Number of steps must be a whole number from 1 to 99.';
}

function ratePublishIssue(rate: { organizationId: string; grade: string; stepNumber: number; effectiveOn: string; hourlyRate: number }): NativeUiKey | undefined {
  if (!normalizeGrade(rate.grade)) return 'Enter a published rate grade of 1 to 32 characters on one line.';
  if (!normalizeStepNumber(rate.stepNumber)) return 'Step must be a whole number from 1 to 99.';
  if (!isIsoDate(rate.effectiveOn)) return 'Enter a valid effective date as YYYY-MM-DD.';
  const hourlyRateCents = dollarsToCents(rate.hourlyRate);
  if (hourlyRateCents === null || hourlyRateCents < 1 || hourlyRateCents > 100_000_00) return 'Enter an hourly rate from $0.01 to $100,000.';
  if (!normalizePayScaleStep(rate)) return 'Check the catalog fields and try again.';
}

function CatalogPublisherCard({ actor, api, canWrite, currency, announcementOwner, onPublished, gradeDraft, rateDraft }: {
  gradeDraft: RetainedDraft<typeof emptyGrade>;
  rateDraft: RetainedDraft<typeof emptyRate>;
  actor: ReturnType<typeof toPayActor>;
  api: PayCatalogApi | null;
  canWrite: boolean;
  // #11327: a published rate is in the organization's currency.
  currency: string;
  announcementOwner: string;
  onPublished: () => Promise<void>;
}) {
  const revealBlock = useKeyboardRevealBlocks();
  const gradeReveal = revealBlock('publish-grade', { dock: true });
  const rateReveal = revealBlock('publish-rate', { dock: true });
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer);
  const { t } = useNativeUi();
  const theme = useTheme();
  const { grade, title, jobFamily, stepCount, description } = gradeDraft.value;
  const { rateGrade, stepNumber, effectiveOn, hourlyRate } = rateDraft.value;
  const setEffectiveOn = (value: string) => rateDraft.set({ effectiveOn: value });
  const [busy, setBusy] = useBusinessState<'grade' | 'step' | null>(null);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, null);
  type PublishStatus = { kind: 'grade' | 'step'; state: 'success' | 'error'; message: string };
  const [receipt, setStatus] = useBusinessDraftState<PublishStatus | null>(null);
  const failure = gradeDraft.failed ?? rateDraft.failed;
  const status: PublishStatus | null = receipt ?? (failure ? {
    kind: gradeDraft.failed ? 'grade' : 'step', state: 'error',
    message: failure === 'invalid_input' ? t('Check the catalog fields and try again.') : t('The pay-scale record could not be published. Try again.'),
  } : null);
  const organizationId = actor.selectedOrganizationId;
  const queueAnnouncement = useAccessibilityAnnouncementQueue(announcementOwner);
  const hasWriters = typeof api?.upsertGrade === 'function' && typeof api?.upsertStep === 'function';

  // A receipt that arrives while this card is gone belongs to its next
  // authorized mount. Never run the old card's shared refresh after unmount.
  useEffect(() => {
    const kind = gradeDraft.acknowledged ? 'grade' : rateDraft.acknowledged ? 'step' : null;
    if (!kind) return;
    (kind === 'grade' ? gradeDraft : rateDraft).discard();
    setStatus({ kind, state: 'success', message: kind === 'grade' ? t('Grade published for the selected organization.') : t('Rate published for the selected organization.') });
    void onPublished();
  }, [gradeDraft, rateDraft, onPublished, setStatus, t]);

  async function publish<T>(kind: 'grade' | 'step', draft: RetainedDraft<T>, action: () => Promise<PayCatalogWrite>, checking = false) {
    await operate(kind, async () => {
      if (draft.pending && !checking) return;
      const attempt = draft.begin();
      if (!attempt) return;
      const current = requests.capture().isCurrent;
      setStatus(null);
      let result: PayCatalogWrite;
      try {
        result = await withReadDeadline(action());
      } catch {
        result = { ok: false, reason: 'catalog_unavailable' };
      }
      if (result.reason === 'catalog_unavailable') {
        attempt.settle('uncertain');
        return;
      }

      if (!result.ok) {
        const failed = result.reason ?? 'failed';
        attempt.settle(checking ? { failed, afterRead: { value: attempt.value, basis: '' } } : { failed });
        const message = failed === 'invalid_input' ? t('Check the catalog fields and try again.') : t('The pay-scale record could not be published. Try again.');
        setStatus({ kind, state: 'error', message });
        if (await checkBusinessContinuation(writer, current) === 'current') {
          queueAnnouncement(message);
          void haptics.warning();
        }
        return;
      }
      const message = kind === 'grade' ? t('Grade published for the selected organization.') : t('Rate published for the selected organization.');
      const proof = await settleBusinessWrite(writer, {
        current,
        accepted: () => setStatus({ kind, state: 'success', message }),
        stale: () => setStatus({ kind, state: 'success', message: t(BUSINESS_SAVED_STALE) }),
        refresh: () => {
          queueAnnouncement(message);
          void haptics.success();
          return withReadDeadline(onPublished());
        },
      });
      attempt.settle(proof === 'changed' || !current() ? 'acknowledged' : 'done');
    });
  }

  // Someone who cannot publish pay scales does not see a publishing card at all (#12864, ios-member-144).
  if (!canWrite || !organizationId) return null;
  if (!actor.mfaSatisfied) {
    return <StateMessage title={t('MFA required')} body={t('Complete MFA before publishing pay-scale records.')} />;
  }
  if (!hasWriters) {
    return <StateMessage title={t('Catalog publishing unavailable')} body={t('Publishing is unavailable in this preview or offline session.')} />;
  }

  if (!gradeDraft.shown || !rateDraft.shown) return <SavedWorkWaiting failure={gradeDraft.readFailure} line={t('Checking your current access…')} />;

  const steps = stepCount ? Number(stepCount) : null;
  const rate = {
    organizationId, grade: rateGrade, stepNumber: Number(stepNumber),
    effectiveOn: effectiveOn.trim(), hourlyRate: Number(hourlyRate),
  };
  const gradeRecord = { organizationId, grade, title, jobFamily: jobFamily || null, stepCount: steps, description: description || null };
  // A lost reply is not a refusal. Check again only reads the catalog; an
  // exact match confirms the write, a different record unlocks the draft.
  async function checkRecord(kind: 'grade' | 'step'): Promise<PayCatalogWrite> {
    const loaded = await api?.loadCatalog();
    if (!loaded?.ok || !loaded.catalog) return { ok: false, reason: 'catalog_unavailable' };
    const expected = kind === 'grade' ? normalizePayScaleGrade(gradeRecord) : normalizePayScaleStep(rate);
    const rows: unknown[] = kind === 'grade' ? loaded.catalog.listGrades(organizationId) : loaded.catalog.listSteps(organizationId);
    return { ok: rows.some((row) => JSON.stringify(row) === JSON.stringify(expected)) };
  }
  function held(kind: 'grade' | 'step') {
    const draft = kind === 'grade' ? gradeDraft : rateDraft;
    if (draft.pending === 'sending' || draft.acknowledged) return <Body accessibilityRole="alert">{t('Saving…')}</Body>;
    return <View>
      <Body accessibilityRole="alert">{t('Check your connection. We couldn’t confirm this change.')}</Body>
      <Button label={t('Check again')} busy={busy !== null} onPress={() => {
        if (kind === 'grade') void publish(kind, gradeDraft, () => checkRecord(kind), true);
        else void publish(kind, rateDraft, () => checkRecord(kind), true);
      }} />
    </View>;
  }
  const gradeIssue = gradePublishIssue(grade, title, steps);
  const rateIssue = ratePublishIssue(rate);
  const gradeReason = busy === null && gradeIssue ? t(gradeIssue) : undefined;
  const rateReason = busy === null && rateIssue ? t(rateIssue) : undefined;
  const gradeNotice = gradeReason ?? (status?.kind === 'grade' ? status.message : null);
  const rateNotice = rateReason ?? (status?.kind === 'step' ? status.message : null);
  const requiredLabel = (label: NativeUiKey) => t('{label} (required)', { label: t(label) });

  return (
    <Card>
      <Heading level={2}>{t('Publish pay-scale records')}</Heading>
      <Body muted>{t('Publish only organization-provided grades and rates. Your secure session supplies the selected organization.')}</Body>
      <Heading level={3}>{t('1. Publish a grade')}</Heading>
      {gradeDraft.pending && (busy !== 'grade' || gradeDraft.pending === 'uncertain') ? held('grade') : <View {...gradeReveal.block} style={styles.stack}>
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{requiredLabel('Catalog grade')}</Text>
        <TextInput
          {...gradeReveal.fieldFor('grade')}
          accessibilityLabel={requiredLabel('Catalog grade')}
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={grade}
          onChangeText={(grade) => gradeDraft.set({ grade })}
          placeholder={t('For example, {value}', { value: 'G7' })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        />
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{requiredLabel('Grade title')}</Text>
        <TextInput
          {...gradeReveal.fieldFor('title')}
          accessibilityLabel={requiredLabel('Grade title')}
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={title}
          onChangeText={(title) => gradeDraft.set({ title })}
          maxLength={120}
          placeholder={t('For example, {value}', { value: t('Direct support professional') })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        />
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('{label} (optional)', { label: t('Job family') })}</Text>
        <TextInput
          {...gradeReveal.fieldFor('jobFamily')}
          accessibilityLabel={t('{label} (optional)', { label: t('Job family') })}
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={jobFamily}
          onChangeText={(jobFamily) => gradeDraft.set({ jobFamily })}
          maxLength={80}
          placeholder={t('For example, {value}', { value: t('Health care') })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        />
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('{label} (optional)', { label: t('Number of steps') })}</Text>
        <TextInput
          {...gradeReveal.fieldFor('stepCount')}
          accessibilityLabel={t('{label} (optional)', { label: t('Number of steps') })}
          keyboardType="number-pad"
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={stepCount}
          onChangeText={(stepCount) => gradeDraft.set({ stepCount })}
          placeholder={t('Between {min} and {max}', { min: 1, max: 99 })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        />
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('{label} (optional)', { label: t('Grade description') })}</Text>
        <TextInput
          {...gradeReveal.fieldFor('description')}
          accessibilityLabel={t('{label} (optional)', { label: t('Grade description') })}
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={description}
          onChangeText={(description) => gradeDraft.set({ description })}
          maxLength={400}
          multiline
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        />
        <ActionsWithDock reveal={gradeReveal} notice={gradeNotice ? <Body>{gradeNotice}</Body> : null}>
          <Button
            label={t('Publish grade')}
            busy={busy === 'grade'}
            disabled={busy === 'step' || Boolean(gradeIssue)}
            disabledReason={gradeReason}
            disabledReasonInline={!gradeReveal.docked}
            onPress={() => {
              if (!api.upsertGrade) return;
              void publish('grade', gradeDraft, () => api.upsertGrade!(actor, gradeRecord));
            }}
          />
        </ActionsWithDock>
      </View>}
      {/* #13103 (ios-advisor-353): step 2 started the card's 8 pt below the
          Publish grade button, the gap between a label and its own field, so it
          read as part of step 1. A new step starts a section further down. */}
      <View style={styles.stepStart}><Heading level={3}>{t('2. Publish an effective rate')}</Heading></View>
      <Body muted>{t('Publish the grade first, then add each step and effective-date rate.')}</Body>
      {rateDraft.pending && (busy !== 'step' || rateDraft.pending === 'uncertain') ? held('step') : <View {...rateReveal.block} style={styles.stack}>
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{requiredLabel('Rate grade')}</Text>
        <TextInput
          {...rateReveal.fieldFor('rateGrade')}
          accessibilityLabel={requiredLabel('Rate grade')}
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={rateGrade}
          onChangeText={(rateGrade) => rateDraft.set({ rateGrade })}
          placeholder={t('Published grade')}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        />
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{requiredLabel('Catalog step')}</Text>
        <TextInput
          {...rateReveal.fieldFor('stepNumber')}
          accessibilityLabel={requiredLabel('Catalog step')}
          keyboardType="number-pad"
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={stepNumber}
          onChangeText={(stepNumber) => rateDraft.set({ stepNumber })}
          placeholder="1–99"
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        />
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{requiredLabel('Rate effective date')}</Text>
        <DateField label={requiredLabel('Rate effective date')} value={effectiveOn} onChange={setEffectiveOn} fallback={<TextInput
            {...rateReveal.fieldFor('effectiveOn')}
            accessibilityLabel={requiredLabel('Rate effective date')}
            keyboardType="numbers-and-punctuation"
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            value={effectiveOn}
            onChangeText={setEffectiveOn}
            placeholder={t('YYYY-MM-DD')}
            placeholderTextColor={theme.quietForeground}
            style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
          />} />
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{requiredLabel('Published hourly rate')}</Text>
        <UnitInput unit="money"><TextInput
          {...rateReveal.fieldFor('hourlyRate')}
          accessibilityLabel={requiredLabel('Published hourly rate')}
          keyboardType="decimal-pad"
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={hourlyRate}
          onChangeText={(hourlyRate) => rateDraft.set({ hourlyRate })}
          placeholder={t('For example, {value}', { value: '24.50' })}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        /></UnitInput>
        <ActionsWithDock reveal={rateReveal} notice={rateNotice ? <Body>{rateNotice}</Body> : null}>
          <Button
            label={t('Publish rate')}
            busy={busy === 'step'}
            disabled={busy === 'grade' || Boolean(rateIssue)}
            disabledReason={rateReason}
            disabledReasonInline={!rateReveal.docked}
            onPress={() => {
              if (!api.upsertStep) return;
              void publish('step', rateDraft, () => api.upsertStep!(actor, { ...rate, currency }));
            }}
          />
        </ActionsWithDock>
      </View>}
      {status && !(status.kind === 'grade' ? gradeReveal.docked : rateReveal.docked) ? (
        <View accessibilityLiveRegion="polite">
          <PayStatusPill state={status.state} label={status.state === 'success' ? t('Published') : t('Not published')} />
          <Body muted>{status.message}</Body>
        </View>
      ) : null}
    </Card>
  );
}
