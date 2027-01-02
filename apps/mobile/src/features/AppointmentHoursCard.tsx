import { asksForSignIn } from '../lib/sessionRestriction';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { useBusinessOperation } from '../lib/useBusinessWriter';
import { checkBusinessContinuation, settleBusinessWrite } from '../lib/businessWriteContinuation';
import { useBusinessWriter, useBusinessState, useBusinessRequests } from '../lib/useBusinessWriter';
import { useEffect, useRef } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../components/Text';

import { DisabledStateBoundary } from '../components/DisabledStateBoundary';
import { Body, Button, Card, Heading, StatusPill } from '../components/ui';
import { SwitchControl } from '../components/SwitchControl';
import {
  appointmentWindowsProblem,
  minuteLabel,
  nextNewWindow,
  scheduleZoneName,
  sortWindows,
  stepWeekday,
  stepWindow,
  WEEKDAY_NAMES,
  type AppointmentWindow,
} from '../lib/appointmentBooking';
import { keepDayHalves, keepHalvesTogether } from '../lib/lineBreaks';
import type { NativeUiKey, NativeUiText } from '../lib/nativeUiCopy';
import type { OrganizationRegionalFormats } from '../lib/organizationRegionalFormats';
import { haptics } from '../services/haptics';
import { useGroupTimeZones } from './NativeGroupTimeZones';
import { saveMobileAppointmentAccepting, saveMobileAppointmentWindows } from '../services/appointmentBooking';
import { loadMobileStewardAppointmentsDesk, type LivedInStewardAppointmentsDesk } from '../services/livedIn';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

type SavedHours = { accepting: boolean | null; timezone: string | null; windows: AppointmentWindow[] };
type DeskAvailability = LivedInStewardAppointmentsDesk['availability'];

function savedHours(availability: DeskAvailability): SavedHours {
  return {
    accepting: availability.accepting,
    timezone: availability.timezone,
    windows: sortWindows(availability.windows.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute }))),
  };
}
type Outcome = { tone: 'error' | 'status'; text: string } | null;

function bookingHoursFailure(error: unknown): NativeUiKey {
  const reply = error as { code?: string; message?: string } | null;
  if (reply?.code === '42501') {
    if (asksForSignIn(reply.message)) return 'Booking hours were not saved. Verify your sign-in and try again.';
    if (reply.message === 'steward role required') return 'This account cannot set booking hours. Sign in with a committee member account and try again.';
    return 'Booking hours could not be saved. Try again.';
  }
  if (reply?.code === '22023') return 'Booking hours were not saved. Check the weekly windows and try again.';
  // The RPC adapter drops HTTP status. A missing confirmation is not proof
  // that the replace-all write did not reach the server.
  return "We couldn't confirm your booking hours were saved. Check your saved hours before trying again.";
}

// BUG-UNIONGROUND-NATIVE-IOS-APPOINTMENTS-NO-HOURS-OR-BOOKING-20261117 (#9082):
// a steward sets weekly booking hours from Appointments, as the website's
// Steward desk > Appointments > Availability sheet does. What the card shows
// is always the server's copy, read again after every save.
// BUG-UG-NATIVE-STEWARD-DESK-APPOINTMENTS-HAS-NO-HOURS-EDITOR-20261118
// (#9100): the steward desk's Appointments shows this same card, seeded with
// the availability its own desk read already holds (`initial`), so both
// screens edit and show the same saved windows.
export function AppointmentHoursCard({ t, initial, locale = 'en-US', regionalFormats = null }: { t: NativeUiText; initial?: DeskAvailability; locale?: string; regionalFormats?: OrganizationRegionalFormats | null }) {
  // Record 14768: hours in the reader's language and the organization's clock.
  const clockTime = (minute: number) => minuteLabel(minute, locale, regionalFormats);
  const writer = useBusinessWriter();
  // Ledger 1146: once group clocks are released, a first save takes
  // the steward's group clock (private.person_time_zone), not the profile's.
  // Ledger 1158: until the read answers (or if it fails) the card cannot tell
  // released from held, so it names both possibilities ('unknown').
  const groupZoneRead = useGroupTimeZones();
  const groupZones = groupZoneRead.zones;
  const groupZonesStatus = groupZoneRead.status;
  const firstSaveZone: string | null | undefined | 'unknown' = groupZonesStatus !== 'answered' ? 'unknown'
    : groupZones.released ? (groupZones.personTimeZone ?? null) : undefined;
  const requests = useBusinessRequests(writer);
  const theme = useTheme();
  const [saved, setSaved] = useBusinessDraftState<SavedHours | null>(() => (initial ? savedHours(initial) : null));
  // The first read is skipped only when the caller handed over its own copy.
  const seeded = useRef(initial !== undefined);
  const [loadFailed, setLoadFailed] = useBusinessDraftState(false);
  const [reload] = useBusinessDraftState(0);
  const [editing, setEditing] = useBusinessDraftState(false);
  const [draft, setDraft] = useBusinessDraftState<AppointmentWindow[]>([]);
  const [accepting, setAccepting] = useBusinessDraftState(true);
  const [busy, setBusy] = useBusinessState(false);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, false);
  const [outcome, setOutcome] = useBusinessDraftState<Outcome>(null);
  // A second Save before React commits busy is refused here.

  const reads = useRef(0);
  // #13874 ledger 1776: which reread control holds `busy`. The pressed one
  // stays shown, alone, until its read ends; it never moves to the other.
  const [rereadBy, setRereadBy] = useBusinessState<'refresh' | 'retry' | null>(null);
  const refreshing = rereadBy !== null;
  const [needsRefresh, setNeedsRefresh] = useBusinessDraftState(false);
  async function reread() {
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return false;
    const at = ++reads.current;
    setLoadFailed(false);
    try {
      const desk = await loadMobileStewardAppointmentsDesk();
      if (at !== reads.current || !ticket.isCurrent()) return false;
      setSaved(savedHours(desk.availability)); setNeedsRefresh(false);
      return true;
    } catch { if (at === reads.current && ticket.isCurrent()) setLoadFailed(true); return false; }
  }
  useEffect(() => {
    if (seeded.current) { seeded.current = false; return; }
    void reread();
    return () => { reads.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The request scope and reload trigger own this read; the recreated callback must not fetch on each render.
  }, [reload, requests, setSaved, setLoadFailed]);
  async function refresh(by: 'refresh' | 'retry') {
    await operate(true, async () => {
      setRereadBy(by);
      try { const current = requests.capture().isCurrent; if (await checkBusinessContinuation(writer, current) === 'current') await reread(); }
      finally { setRereadBy(null); }
    });
  }

  function startEditing() {
    if (!saved) return;
    setDraft(saved.windows.map((window) => ({ ...window })));
    setAccepting(saved.accepting ?? true);
    setOutcome(null);
    setEditing(true);
  }

  function update(index: number, next: AppointmentWindow) {
    setDraft((windows) => windows.map((window, at) => (at === index ? next : window)));
  }

  async function save() {
    await operate(true, async () => {
    if (!saved) return;
    const current = requests.capture().isCurrent;
    const problem = appointmentWindowsProblem(draft);
    if (problem) {
      setOutcome({ tone: 'error', text: problem === 'overlap' ? t('Hours on the same day must not overlap.') : t('Each window needs an end at least 20 minutes after its start, on the same day. Use at most 28 windows.') });
      return;
    }

    setOutcome(null);
    let windowsSaved = false;
    try {
      await saveMobileAppointmentWindows(writer, sortWindows(draft));
      windowsSaved = true;
      if (current()) reads.current += 1;
      setNeedsRefresh(true);
      setSaved({ ...saved, windows: sortWindows(draft) });
      if (accepting !== (saved.accepting ?? true)) {
        try {
          await saveMobileAppointmentAccepting(writer, accepting);
        } catch (error) {
          setOutcome({ tone: 'error', text: t(bookingSwitchFailure(error)) });
          return;
        }
        setSaved({ ...saved, windows: sortWindows(draft), accepting });
      }
      if (await writer.isCurrent() && current()) void haptics.success();
      setEditing(false);
      setOutcome({ tone: 'status', text: t('Booking hours saved.') });
    } catch (error) {
      setOutcome({
        tone: 'error',
        text: windowsSaved
          ? t('Your hours were saved, but taking bookings could not be changed. Try again.')
          : t(bookingHoursFailure(error)),
      });
    } finally {
      // Read the server's copy again whatever happened, so the card never
      // shows hours the server does not hold.
      try {
        if (windowsSaved) await settleBusinessWrite(writer, {
          current, accepted: () => {},
          // Keep the receipt (including a partial save). The active read control owns the next step.
          stale: () => {},
          refresh: reread,
        });
      } finally {  }
    }

    });
  }

  // One reread control at a time: after a failed read Try again replaces Refresh.
  const showRetry = rereadBy === 'retry' || (loadFailed && rereadBy !== 'refresh');
  const showRefresh = needsRefresh && !showRetry;
  const outcomeView = outcome
    ? <Body accessibilityRole={outcome.tone === 'error' ? 'alert' : undefined} style={outcome.tone === 'error' ? { color: theme.destructive } : undefined}>{outcome.text}</Body>
    : null;

  return (
    <Card>
      <View style={[styles.row, styles.titleRow]}>
        <Heading level={3}>{t('Your booking hours')}</Heading>
        {/* Taking bookings is in good standing, green; Paused is due (standards 2.8). */}
        {saved ? <StatusPill label={saved.accepting === false ? t('Paused') : t('Taking bookings')} tone={saved.accepting === false ? 'due' : 'ok'} /> : null}
      </View>
      <Body muted>{t('Weekly windows workers can book with you.')}</Body>
      {showRefresh && !busy ? <Body>{t('Refresh to see your saved hours.')}</Body> : null}
      {showRefresh ? <Button label={t('Refresh')} busy={rereadBy === 'refresh'} disabled={busy} disabledReason={t('Wait for the current action to finish.')} variant="secondary" onPress={() => void refresh('refresh')} /> : null}
      {saved && !showRetry ? <Body muted>{scheduleZoneLine(t, saved.timezone, firstSaveZone)}</Body> : null}
      {showRetry ? <>
        {outcomeView}
        <Body style={{ color: theme.destructive }}>{t('Your booking hours could not be read.')}</Body>
        <Button label={t('Try again')} variant="secondary" busy={rereadBy === 'retry'} disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => void refresh('retry')} />
      </> : saved === null ? <Body muted>{t('Loading your booking hours…')}</Body> : !editing ? <>
        {saved.windows.length === 0
          ? <Body muted>{t('No weekly hours yet. Workers cannot book you until you add some.')}</Body>
          : saved.windows.map((window) => <Body key={`${window.weekday}-${window.startMinute}-${window.endMinute}`}>{keepDayHalves(`${dayLabel(t, window.weekday)} · ${clockTime(window.startMinute)}–${clockTime(window.endMinute)}`)}</Body>)}
        {outcomeView}
        <Button disabled={busy} disabledReason={refreshing ? t('Wait for your hours to refresh.') : t('Wait for the current action to finish.')} label={t('Set booking hours')} onPress={startEditing} />
      </> : <>
        <View style={styles.row}>
          <Text style={[styles.label, { color: theme.foreground }]}>{t('Workers can book time with me')}</Text>
          <DisabledStateBoundary disabled={busy} accessibilityRole="switch" accessibilityLabel={`${t('Workers can book time with me')}, ${t('Saving…')}`} checked={accepting}>
            <SwitchControl
              accessibilityLabel={t('Workers can book time with me')}
              value={accepting}
              disabled={busy}
              busy={busy}
              onValueChange={setAccepting}
            />
          </DisabledStateBoundary>
        </View>
        {draft.length === 0 ? <Body muted>{t('No weekly hours yet. Workers cannot book you until you add some.')}</Body> : null}
        {draft.map((window, index) => {
          const name = `${dayLabel(t, window.weekday)} ${clockTime(window.startMinute)}–${clockTime(window.endMinute)}`;
          return (
            <View key={index} style={[styles.window, { borderColor: theme.border }]}>
              <Text style={[styles.label, { color: theme.foreground }]}>{keepDayHalves(`${dayLabel(t, window.weekday)} · ${clockTime(window.startMinute)}–${clockTime(window.endMinute)}`)}</Text>
              <Stepper label={t('Day')} value={dayLabel(t, window.weekday)} earlier={t('Earlier day')} later={t('Later day')} context={name} disabled={busy} disabledReason={refreshing ? t('Wait for your hours to refresh.') : t('Wait for the current action to finish.')}
                onEarlier={() => update(index, stepWeekday(window, -1))} onLater={() => update(index, stepWeekday(window, 1))} />
              <Stepper label={t('Starts')} value={clockTime(window.startMinute)} earlier={t('Start earlier')} later={t('Start later')} context={name} disabled={busy} disabledReason={refreshing ? t('Wait for your hours to refresh.') : t('Wait for the current action to finish.')}
                onEarlier={() => update(index, stepWindow(window, 'start', -1))} onLater={() => update(index, stepWindow(window, 'start', 1))} />
              <Stepper label={t('Ends')} value={clockTime(window.endMinute)} earlier={t('End earlier')} later={t('End later')} context={name} disabled={busy} disabledReason={refreshing ? t('Wait for your hours to refresh.') : t('Wait for the current action to finish.')}
                onEarlier={() => update(index, stepWindow(window, 'end', -1))} onLater={() => update(index, stepWindow(window, 'end', 1))} />
              <Button label={t('Remove these hours')} accessibilityLabel={`${t('Remove these hours')}: ${name}`} variant="destructive" disabled={busy} disabledReason={refreshing ? t('Wait for your hours to refresh.') : t('Wait for the current action to finish.')}
                onPress={() => setDraft((windows) => windows.filter((_, at) => at !== index))} />
            </View>
          );
        })}
        {draft.length < 28 ? <Button label={t('Add hours')} variant="secondary" disabled={busy} disabledReason={refreshing ? t('Wait for your hours to refresh.') : t('Wait for the current action to finish.')} onPress={() => setDraft((windows) => [...windows, nextNewWindow(windows)])} /> : null}
        {outcomeView}
        <View style={styles.actions}>
          <Button label={t('Save hours')} busy={busy && !refreshing} onPress={() => { void save(); }} disabled={Boolean(busy)} disabledReason={refreshing ? t('Wait for your hours to refresh.') : undefined} />
          <Button label={t('Cancel')} variant="quiet" disabled={busy} disabledReason={refreshing ? t('Wait for your hours to refresh.') : t('Wait for the current action to finish.')} onPress={() => { setEditing(false); setOutcome(null); }} />
        </View>
      </>}
    </Card>
  );
}

function bookingSwitchFailure(error: unknown): NativeUiKey {
  const reply = error as { code?: string; message?: string } | null;
  if (reply?.code === '42501') {
    if (asksForSignIn(reply.message)) return 'Your hours were saved, but the booking setting did not change. Verify your sign-in and try again.';
    if (reply.message === 'steward role required') return 'Your hours were saved, but changing the booking setting requires a committee member account.';
    return 'Your hours were saved, but taking bookings could not be changed. Try again.';
  }
  if (reply?.code === '22023') {
    if (reply.message === 'unknown timezone') return 'Your hours were saved, but the booking setting did not change because the schedule time zone was not recognized.';
    return 'Your hours were saved, but taking bookings could not be changed. Try again.';
  }
  // The schedule RPC may have applied the toggle before its reply was lost.
  return "Your hours were saved, but we couldn't confirm the booking setting. Check the saved setting before trying again.";
}

/**
 * The schedule's own zone. With no schedule yet, the first save takes the profile's zone or Eastern, as set_appointment_windows does
 * while group clocks are held; once they are released it takes the steward's group zone (`firstSaveZone`, null when the read
 * named none).
 * #12333: the zone is said in words, never as its database identifier. A listed zone has its name
 * ("Pacific time"); any other zone is named by its place ("America/Puerto_Rico" reads "Puerto Rico time").
 */
function scheduleZoneLine(t: NativeUiText, zone: string | null, firstSaveZone?: string | null): string {
  if (!zone && firstSaveZone === 'unknown') return t("Your first save uses your group's time zone, or the one on your profile.");
  if (!zone && firstSaveZone === null) return t("Your first save uses your group's time zone.");
  if (!zone && firstSaveZone) {
    const group = scheduleZoneName(firstSaveZone);
    return group ? t("Your first save uses your group's time zone, {zone}.", { zone: t(group) })
      : t("Your first save uses your group's time zone, {place} time.", { place: zonePlace(firstSaveZone) });
  }
  if (!zone) return t('Your first save uses the time zone on your profile, or Eastern time if none is set.');
  const name = scheduleZoneName(zone);
  return name ? t('Hours are in {zone}.', { zone: t(name) }) : t('Hours are in {place} time.', { place: zonePlace(zone) });
}

function zonePlace(zone: string): string {
  return (zone.split('/').pop() || zone).replace(/_/g, ' ');
}

function dayLabel(t: NativeUiText, weekday: number): string {
  const name = WEEKDAY_NAMES[weekday];
  return name ? t(name) : `${weekday}`;
}

export function Stepper({ label, value, earlier, later, context, disabled, disabledReason, onEarlier, onLater }: {
  label: string; value: string; earlier: string; later: string; context: string; disabled: boolean;
  /** What the two steps wait for while disabled, written under them (System B). */
  disabledReason?: string;
  onEarlier: () => void; onLater: () => void;
}) {
  const theme = useTheme();
  const { fontScale, width } = useWindowDimensions();
  return (
    <View>
      <View style={[styles.stepper, fontScale >= 1.3 || width < 360 ? styles.stepperStacked : null]}>
        <Text style={[styles.stepperLabel, { color: theme.mutedForeground }]}>{label}</Text>
        <View style={styles.stepperControls}>
          <Button label="−" accessibilityLabel={`${earlier}: ${context}`} variant="secondary" disabled={disabled} disabledReason={disabledReason} disabledReasonInline={false} onPress={onEarlier} />
          <Text style={[styles.stepperValue, { color: theme.foreground }]}>{keepHalvesTogether(value).replace(/ (\d+)$/u, '\u00a0$1')}</Text>
          <Button label="+" accessibilityLabel={`${later}: ${context}`} variant="secondary" disabled={disabled} disabledReason={disabledReason} disabledReasonInline={false} onPress={onLater} />
        </View>
      </View>
      {disabled && disabledReason ? <Body muted>{disabledReason}</Body> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  // The status goes under the title when the two do not fit side by side.
  titleRow: { flexWrap: 'wrap' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  label: { flexShrink: 1, fontSize: 15, lineHeight: 21, ...typeface.controlStrong },
  window: { gap: spacing.sm, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  // At large text a long name ("Each voter can choose up to") takes the line
  // and the buttons go under it; beside it they left the card's edge. On a
  // phone narrower than 360 points (a small iPhone with Display Zoom) they do
  // so at every size: beside them "Starts" had some 20 points and broke.
  stepperStacked: { flexWrap: 'wrap' },
  stepperLabel: { flexShrink: 1, fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  // The value gives way, not the buttons: a long date ("Thursday, December 24")
  // wraps on a narrow card, its month and day together (and "10:00 a. m." only
  // before its "a. m."), instead of pushing + past
  // the card's edge.
  // The width holds both buttons and the shortest value, so a long label wraps
  // instead ("Each voter can choose up to" pushed + off the screen).
  stepperControls: { flexShrink: 1, minWidth: 228, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stepperValue: { flexShrink: 1, minWidth: 96, textAlign: 'center', fontSize: 15, lineHeight: 21, ...typeface.controlStrong, fontVariant: ['tabular-nums'] },
});
