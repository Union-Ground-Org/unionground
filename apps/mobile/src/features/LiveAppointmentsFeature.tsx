import { Ionicons } from '@expo/vector-icons';
import { useIsFocused, useNavigation } from 'expo-router';
import { useBusinessRequests, useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../components/Text';

import { Body, Button, Card, Heading, Screen, StateMessage, StatusPill } from '../components/ui';
import { canOpenFeature } from '../lib/featureCatalog';
import { explicitLiveStaffHat } from '../lib/hatFunctions';
import { useScreenBackInterceptor } from '../lib/screenBack';
import { appointmentDay, appointmentRangeLabel, canCancelOwnAppointment } from '../lib/appointmentBooking';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { wrapMeta } from '../lib/lineBreaks';
import { settleBusinessWrite } from '../lib/businessWriteContinuation';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import { appointmentCancelRefusal, cancelMobileAppointment, loadMobileOwnAppointmentIDs, type AppointmentCancelRefusal } from '../services/appointmentBooking';
import { appointmentListSections, appointmentMonths } from '../lib/appointmentSections';
import { MEMBER_APPOINTMENT_LIST_LIMIT, SUPERVISED_APPOINTMENT_LIST_LIMIT } from '../lib/appointmentListLimits';
import { haptics } from '../services/haptics';
import {
  calendarExportWasSaved,
  exportToDeviceCalendar,
  isCalendarExportAvailable,
} from '../services/nativeCalendarExport';
import {
  loadMobileAppointmentHistory,
  loadMobileAppointments,
  loadMobileSupervisedAppointments,
  prepareAuthorizedAppointmentCalendarExport,
  type MobileAppointment,
  type MobileAppointmentHistory,
} from '../services/supabase';
import {
  APPOINTMENT_CARD_ACCESSIBILITY_HINT,
  appointmentCardLabels,
  appointmentDisplayStatus,
  appointmentHistoryLabels,
  appointmentStatusTone,
} from '../lib/appointmentCardAccessibility';
import { offersAppointmentCalendarExport } from '../lib/calendarExportOffer';
import { appointmentHistoryFailureText, calendarExportFailureText } from '../lib/calendarExportFailure';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { useApp } from '../state/AppProvider';
import { AppointmentBookingCard } from './AppointmentBookingCard';
import { AppointmentHoursCard } from './AppointmentHoursCard';
import type { StatusTone } from '../theme/statusRamp';
import { useTheme } from '../theme/ThemeProvider';
import { radii, spacing } from '../theme/tokens';

import { typeface } from '../theme/typeface';
// Record 14771: what the person reads when a cancel did not go through. A
// definite refusal changed nothing; any other failure may have landed.
const CANCEL_REFUSAL_MESSAGES = {
  signin: 'Sign in again, with two-step verification if your account uses it, then cancel. Nothing was changed.',
  ended: 'This one-on-one has already ended, so it can’t be cancelled. Nothing was changed.',
  unavailable: 'This one-on-one can’t be cancelled: it may already be cancelled, or it isn’t yours. Nothing was changed. Refresh the list to see where it stands.',
  unconfirmed: 'We couldn’t confirm the cancellation. Refresh the list to check before you try again.',
} satisfies Record<AppointmentCancelRefusal, NativeUiKey>;
// Record 14901: Cancel is offered only before the start, and the server takes a
// cancel until the end, so the phone re-reads the clock itself.
const CANCEL_STARTED_MESSAGE: NativeUiKey = 'This one-on-one has already started, so it can’t be cancelled. Nothing was changed.';

function appointmentEventTone(action: string): StatusTone {
  if (action === 'completed') return 'ok';
  if (action === 'no_show' || action === 'reassigned') return 'due';
  if (action === 'booked' || action === 'rescheduled') return 'info';
  return 'neutral';
}

export function LiveAppointmentsFeature() {
  const { catalogLabel, language, locale, regionalFormats, t } = useNativeUi();
  // Every appointment time reads on the reader's own group clock (#9446).
  const { viewerZone } = useSessionViewerTimeZone();
  const theme = useTheme();
  const { dashboard, authorizedRoles, chapterRoles, organizationRoles, captureAuthenticatedSessionGuard, mode, sampleHat, liveSampleBackend } = useApp();
  const chapterID = dashboard?.member.chapterID;
  const activeRole = explicitLiveStaffHat(authorizedRoles);
  const canSupervise = activeRole !== null && ['coordinator', 'advisor', 'admin'].includes(activeRole);
  const listLimit = canSupervise ? SUPERVISED_APPOINTMENT_LIST_LIMIT : MEMBER_APPOINTMENT_LIST_LIMIT;
  // #9082: booking hours for an account the steward appointment desk admits
  // (set_appointment_windows still checks the steward role), and booking for
  // everyone reading their own appointments.
  const canSetHours = canOpenFeature(mode, 'steward-appointments', chapterRoles, organizationRoles);
  const [appointments, setAppointments] = useState<MobileAppointment[] | null>(null);
  const [history, setHistory] = useState<MobileAppointmentHistory | null>(null);
  const [selectedID, setSelectedID] = useState<string | null>(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [calendarBusy, setCalendarBusy] = useState(false);
  // Record 14771: the person's own appointments that can still be cancelled.
  const [ownIDs, setOwnIDs] = useState<ReadonlySet<string>>(() => new Set());
  const [cancelBusyID, setCancelBusyID] = useState<string | null>(null);
  // Record 14901: render state lags a second dialog confirmed before the first
  // call settles, so the in-flight guard is a ref, as useBusinessOperation's is.
  const cancelInFlight = useRef(false);
  const [cancelOutcome, setCancelOutcome] = useState<{ tone: 'status' | 'error'; text: string } | null>(null);
  const announceCancelOutcome = useAccessibilityAnnouncementQueue('appointments-cancel');
  // The error card is not a live region, so a failed calendar handoff is spoken on both platforms.
  const announceCalendarFailure = useAccessibilityAnnouncementQueue('appointments-calendar');
  const announceHistoryFailure = useAccessibilityAnnouncementQueue('appointments-history');
  // Ledger 807: a failure line still waiting to be spoken belongs to the
  // history that failed; opening another one, or reloading the list, cancels it.
  const cancelHistoryAnnouncement = useRef<(() => void) | null>(null);
  const historyRequest = useRef(0);
  useEffect(() => () => {
    historyRequest.current += 1;
    cancelHistoryAnnouncement.current?.();
  }, []);
  const closeHistory = useCallback(() => {
    historyRequest.current += 1;
    cancelHistoryAnnouncement.current?.();
    cancelHistoryAnnouncement.current = null;
    setSelectedID(null);
    setHistory(null);
    setHistoryHasMore(false);
    setHistoryBusy(false);
    setHistoryError(null);
  }, []);
  const onHistoryBack = useCallback(() => { closeHistory(); return true; }, [closeHistory]);
  const isFocused = useIsFocused();
  // History opens inside this route, so Back closes it before popping Appointments.
  const historyOwnsBack = isFocused && selectedID !== null;
  useScreenBackInterceptor(historyOwnsBack ? onHistoryBack : null);
  const navigation = useNavigation<{ setOptions: (options: { gestureEnabled: boolean }) => void }>();
  useEffect(() => {
    if (!historyOwnsBack || Platform.OS !== 'ios') return undefined;
    navigation.setOptions({ gestureEnabled: false });
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [historyOwnsBack, navigation]);
  const calendarReady = useMemo(() => isCalendarExportAvailable(), []);
  // Item 4 of the calendar-export record: SAMPLE/PREVIEW fixtures never offer
  // export into a real device calendar.
  const calendarOffer = useMemo(() => ({
    mode, sampleHat, liveSampleBackend, calendarReady,
  }), [calendarReady, liveSampleBackend, mode, sampleHat]);
  // #12829: Upcoming soonest first; past and closed newest first, under month
  // headers. #12808: the same reference time marks passed meetings and Today.
  const appointmentSections = useMemo(() => {
    const referenceTime = Date.now();
    return { ...appointmentListSections(appointments ?? [], referenceTime), referenceTime, todayKey: appointmentDay(referenceTime, viewerZone) };
  }, [appointments, viewerZone]);
  const pastMonths = useMemo(() => appointmentMonths(appointmentSections.pastOrClosed, viewerZone, locale, regionalFormats), [appointmentSections, viewerZone, locale, regionalFormats]);
  async function addToCalendar(item: MobileAppointment) {
    setCalendarBusy(true);
    setError(null);
    try {
      const sessionStillCurrent = captureAuthenticatedSessionGuard();
      const payload = await prepareAuthorizedAppointmentCalendarExport(item.id, Date.now());
      const result = await exportToDeviceCalendar(payload, sessionStillCurrent);
      if (result === 'unavailable') setError('No calendar app on this phone could take that one-on-one.');
      else if (calendarExportWasSaved(result)) void haptics.success();
    } catch (failure) {
      const copy = catalogLabel(calendarExportFailureText(failure, 'appointment'));
      setError(copy);
      announceCalendarFailure(copy);
    } finally {
      setCalendarBusy(false);
    }
  }
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, canSupervise);
  const appointmentReads = useRef(0);
  const refreshAppointments = useCallback(async () => {
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return false;
    const at = ++appointmentReads.current;
    const active = () => at === appointmentReads.current && ticket.isCurrent();
    closeHistory();
    setAppointments(null);
    setError(null);
    setLoadFailed(false);
    try {
      // Read alongside the list; a failed read of the person's own ids only
      // hides Cancel, and the list still shows.
      const ownRead = canSupervise ? Promise.resolve(new Set<string>()) : loadMobileOwnAppointmentIDs(writer.userId).catch(() => new Set<string>());
      const items = await (canSupervise ? loadMobileSupervisedAppointments() : loadMobileAppointments());
      const own = await ownRead;
      if (!active()) return false;
      setOwnIDs(own);
      setAppointments(items);
      return true;
    } catch {
      if (active()) { setLoadFailed(true); setError('One-on-ones could not be refreshed.'); }
      return false;
    }
  }, [canSupervise, chapterID, closeHistory, requests, writer]);
  function showCancelOutcome(tone: 'status' | 'error', text: string) {
    setCancelOutcome({ tone, text });
    announceCancelOutcome(text);
  }
  // Record 14771: the shared native confirmation, with the destructive style
  // the standards give for cancelling an appointment (5.3).
  // Record 14901: the list's reference time is fixed when the list is read, so
  // Cancel checks the start against the clock when pressed and when confirmed.
  function refuseStartedCancel(item: MobileAppointment): boolean {
    if (Date.parse(item.startsAt) > Date.now()) return false;
    showCancelOutcome('error', t(CANCEL_STARTED_MESSAGE));
    void refreshAppointments();
    return true;
  }
  function confirmCancel(item: MobileAppointment) {
    if (refuseStartedCancel(item)) return;
    Alert.alert(t('Cancel this one-on-one?'), t('The committee will be told. To meet at another time, book a new one-on-one.'), [
      { text: t('Keep one-on-one'), style: 'cancel' },
      { text: t('Cancel one-on-one'), style: 'destructive', onPress: () => { void cancelAppointment(item); } },
    ]);
  }
  async function cancelAppointment(item: MobileAppointment) {
    if (cancelInFlight.current) return;
    if (refuseStartedCancel(item)) return;
    cancelInFlight.current = true;
    const current = requests.capture().isCurrent;
    setCancelBusyID(item.id);
    setCancelOutcome(null);
    try {
      await cancelMobileAppointment(writer, item.id);
      showCancelOutcome('status', t('One-on-one cancelled. The committee has been told.'));
      await settleBusinessWrite(writer, { current,
        accepted: () => {},
        stale: () => showCancelOutcome('status', t('One-on-one cancelled. Refresh to see it under Past and closed.')),
        refresh: async () => {
          const refreshed = await refreshAppointments();
          if (refreshed) void haptics.success();
          return refreshed;
        },
      });
    } catch (failure) {
      showCancelOutcome('error', t(CANCEL_REFUSAL_MESSAGES[appointmentCancelRefusal(failure)]));
    } finally {
      cancelInFlight.current = false;
      setCancelBusyID(null);
    }
  }
  useEffect(() => { void refreshAppointments(); return () => { appointmentReads.current += 1; }; }, [refreshAppointments, reload]);
  function showHistoryFailure(failure: unknown) {
    const copy = catalogLabel(appointmentHistoryFailureText(failure));
    setHistoryError(copy);
    cancelHistoryAnnouncement.current = announceHistoryFailure(copy);
  }
  async function openHistory(id: string) {
    closeHistory();
    const request = historyRequest.current;
    setSelectedID(id);
    setError(null);
    try {
      const nextHistory = await loadMobileAppointmentHistory(id);
      if (request === historyRequest.current) {
        setHistory(nextHistory);
        setHistoryHasMore(Boolean(nextHistory.nextBefore && nextHistory.nextBeforeID));
      }
    } catch (failure) {
      if (request === historyRequest.current) showHistoryFailure(failure);
    }
  }
  async function loadOlderHistory() {
    const appointmentID = selectedID;
    const cursor = history?.nextBefore && history.nextBeforeID
      ? { createdAt: history.nextBefore, id: history.nextBeforeID }
      : null;
    if (!appointmentID || !cursor || historyBusy || !historyHasMore) return;
    const request = historyRequest.current;
    cancelHistoryAnnouncement.current?.();
    cancelHistoryAnnouncement.current = null;
    setHistoryBusy(true);
    setHistoryError(null);
    setError(null);
    try {
      const older = await loadMobileAppointmentHistory(appointmentID, cursor);
      if (request !== historyRequest.current) return;
      setHistory((current) => current ? {
        ...current,
        items: [...current.items, ...older.items.filter((item) => !current.items.some((existing) => existing.id === item.id))],
        nextBefore: older.nextBefore,
        nextBeforeID: older.nextBeforeID,
      } : older);
      setHistoryHasMore(Boolean(older.nextBefore && older.nextBeforeID));
    } catch (failure) {
      if (request === historyRequest.current) showHistoryFailure(failure);
    } finally {
      if (request === historyRequest.current) setHistoryBusy(false);
    }
  }
  function renderHistory(id: string) {
    if (history === null) {
      return historyError ? (
        <>
          <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{historyError}</Body>
          <Button label={t('Retry history')} variant="secondary" onPress={() => { void openHistory(id); }} />
        </>
      ) : <StateMessage loading skeletonRows={1} title={t('Loading history')} body={t('Loading one-on-one meetings.')} />;
    }
    return (
      <>
        <Heading level={3}>{t('One-on-one history')}</Heading>
        <Body muted>{t('Latest meeting first.')}</Body>
        {history.items.length === 0 ? <Body muted>{t('No changes were recorded for this one-on-one.')}</Body> : history.items.map((item, index) => {
          const { eventLabel, actorLabel } = appointmentHistoryLabels(item.action, item.actorKind, t);
          return (
            <View key={item.id} style={styles.timelineRow}>
              <View style={[styles.timelineDot, { backgroundColor: theme.primary }]} />
              <View style={styles.flex}>
                <StatusPill label={eventLabel} tone={appointmentEventTone(item.action)} />
                <Body muted>{actorLabel} · {appointmentRangeLabel(item.createdAt, null, viewerZone, locale, regionalFormats) ?? t('Time unavailable')}</Body>
                {index < history.items.length - 1 ? <View style={[styles.timelineLine, { backgroundColor: theme.border }]} /> : null}
              </View>
            </View>
          );
        })}
        {historyHasMore ? <Button label={t(historyBusy ? 'Loading older…' : 'Load older history')} busy={historyBusy} disabled={historyBusy} variant="secondary" onPress={() => { void loadOlderHistory(); }} /> : null}
        {historyError ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{historyError}</Body> : null}
      </>
    );
  }
  function appointmentCards(items: MobileAppointment[]) {
    return items.map((item) => {
      // The heading and the accessible name share one formatted appointment range, so
      // what VoiceOver and TalkBack speak is exactly what the card paints.
      const scheduleLabel = appointmentRangeLabel(item.startsAt, item.endsAt, viewerZone, locale, regionalFormats) ?? t('Time unavailable');
      const displayStatus = appointmentDisplayStatus(item, appointmentSections.referenceTime);
      // ios-steward-313, ios-advisor-239: today's meetings looked like next week's.
      const today = displayStatus === 'confirmed' && appointmentSections.todayKey !== null && appointmentDay(item.startsAt, viewerZone) === appointmentSections.todayKey;
      const labels = appointmentCardLabels({ ...item, status: displayStatus }, canSupervise, scheduleLabel, t);
      const { typeLabel, statusLabel, detailLine } = labels;
      const accessibilityLabel = today ? `${t('Today')}, ${labels.accessibilityLabel}` : labels.accessibilityLabel;
      const expanded = item.id === selectedID;
      return (
        // Add to calendar is a sibling of the history control, never inside it, so a
        // screen reader reaches it as its own focus target instead of swallowing it
        // into the card-wide history button.
        //
        // A labelled button hides its children from the accessibility tree, so the
        // button's own name carries the type, status, date and time the sighted
        // reader sees (iPhone device window 9 finding); the verb lives in the hint.
        <Card key={item.id}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityHint={t(expanded ? 'Hide history' : APPOINTMENT_CARD_ACCESSIBILITY_HINT)}
            accessibilityState={{ expanded }}
            onPress={() => { if (expanded) closeHistory(); else void openHistory(item.id); }}
          >
            {/* The type, the time and the detail line keep the card's own
                8 pt line gap (#13103: ios-member-283, android-coordinator-229);
                the pressable wrapper had dropped it to none. */}
            {({ pressed }) => <View style={[styles.cardLines, { opacity: pressed ? 0.82 : 1 }]}>
              <View style={styles.workChipRow}>
                <Text style={[styles.eyebrow, { color: theme.primary }]}>{typeLabel}</Text>
                <View style={styles.pillRow}>
                  {today ? <StatusPill label={t('Today')} tone="due" /> : null}
                  <StatusPill label={statusLabel} tone={appointmentStatusTone(displayStatus, canSupervise)} />
                </View>
              </View>
              {/* #14914: "3:45 p. / m. ET" split at the default text size in Spanish;
                  each clock time and its zone stay on one line. */}
              <Heading level={3}>{wrapMeta(scheduleLabel)}</Heading>
              <Body muted>{detailLine}</Body>
              {/* #12816 (android-advisor-271, android-member-263): "View history" read as a
                  third grey name in the people line. It is the card's own action, so it
                  sits on its own line in the link colour with a chevron that turns. */}
              <View style={styles.historyToggle}>
                <Text style={[styles.historyLabel, { color: theme.primary }]}>{t(expanded ? 'Hide history' : 'View history')}</Text>
                <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={theme.primary} accessibilityElementsHidden importantForAccessibility="no" />
              </View>
            </View>}
          </Pressable>
          {offersAppointmentCalendarExport(calendarOffer, item, Date.now()) ? <View style={styles.workChipRow}><Button label={t('Add to calendar')} variant="secondary" disabled={calendarBusy} disabledReason={t('Wait for the current action to finish.')} onPress={() => { void addToCalendar(item); }} /></View> : null}
          {!canSupervise && canCancelOwnAppointment(item, ownIDs, appointmentSections.referenceTime)
            ? <View style={styles.workChipRow}><Button label={t('Cancel one-on-one')} accessibilityLabel={`${t('Cancel one-on-one')}: ${scheduleLabel}`} variant="destructive" busy={cancelBusyID === item.id} disabled={cancelBusyID !== null} disabledReason={t('Wait for the current action to finish.')} onPress={() => confirmCancel(item)} /></View>
            : null}
          {expanded ? renderHistory(item.id) : null}
        </Card>
      );
    });
  }
  return (
    <Screen>
      <Heading>{catalogLabel('One-on-ones')}</Heading>
      <Body muted>{language === 'es'
        ? `Se muestran hasta ${listLimit} reuniones individuales con las fechas programadas más recientes.`
        : `Shows up to ${listLimit} one-on-ones with the latest scheduled dates.`}</Body>
      <Body muted>{t(canSupervise
        ? 'Upcoming and past campaign one-on-ones.'
        : 'Your upcoming and past one-on-ones.')} {t('The calendar never shows why a time is not open.')}</Body>
      {error ? <Card><Body style={{ color: theme.destructive }}>{catalogLabel(error)}</Body><Button label={t('Try again')} onPress={() => setReload((value) => value + 1)} /></Card> : null}
      {cancelOutcome ? <Card>
        <Body accessibilityRole={cancelOutcome.tone === 'error' ? 'alert' : undefined} style={cancelOutcome.tone === 'error' ? { color: theme.destructive } : undefined}>{cancelOutcome.text}</Body>
        {cancelOutcome.tone === 'error' ? <Button label={t('Refresh')} variant="secondary" onPress={() => { setCancelOutcome(null); void refreshAppointments(); }} /> : null}
      </Card> : null}
      {canSetHours ? <AppointmentHoursCard t={t} locale={locale} regionalFormats={regionalFormats} /> : null}
      {canSupervise ? null : <AppointmentBookingCard t={t} locale={locale} regionalFormats={regionalFormats} onBooked={refreshAppointments} />}
      {appointments === null && !loadFailed ? <StateMessage loading title={t('Loading one-on-ones')} body={t('Loading your one-on-ones.')} /> : appointments === null ? null : appointments.length === 0 ? <StateMessage title={t('No one-on-ones')} body={t('Booked meetings will appear here.')} /> : (
        <>
          {appointmentSections.upcoming.length ? <Heading level={2}>{t('Upcoming')}</Heading> : null}
          {appointmentCards(appointmentSections.upcoming)}
          {appointmentSections.pastOrClosed.length ? <Heading level={2}>{t('Past and closed')}</Heading> : null}
          {pastMonths.map((month) => <View key={month.key} style={styles.monthGroup}>
            {month.label ? <Heading level={3}>{month.label}</Heading> : null}
            {appointmentCards(month.items)}
          </View>)}
        </>
      )}
      <Card>
        <View style={styles.workChipRow}>
          <Heading level={3}>{t('Expanded booking')}</Heading>
          <View style={[styles.liveStatus, { backgroundColor: theme.muted }]}><Text style={[styles.liveStatusText, { color: theme.mutedForeground }]}>{language === 'es' ? t('appointments.expandedBooking.planned') : 'planned'}</Text></View>
        </View>
        <Body muted>{t('Multi-attendee scheduling and additional meeting formats are not active. Current participant one-on-ones and their audit history remain available here.')}</Body>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  // A month's header sits with its cards at the screen's own spacing.
  monthGroup: { gap: spacing.lg },
  // The same gap Card gives its own children (ui.tsx `card`).
  cardLines: { gap: spacing.sm },
  historyToggle: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  historyLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  eyebrow: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  // A status that does not fit beside the type takes the next line; at large text it ran off the card.
  workChipRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, justifyContent: 'space-between' },
  pillRow: { flexDirection: 'row', flexShrink: 1, flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  flex: { flex: 1 },
  liveStatus: { borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 4 },
  liveStatusText: { fontSize: 11, lineHeight: 15, ...typeface.controlStrong, textTransform: 'capitalize' },
  timelineRow: { minHeight: 58, flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  timelineDot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 },
  timelineLine: { position: 'absolute', left: -17, top: 23, bottom: -15, width: StyleSheet.hairlineWidth },
});
