import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { SavedWorkWaiting } from '../components/SavedWorkCheckFailed';
import { defineRetainedSurface, type Held } from '../lib/retainedDraft';
import { useRetainedDraftKey } from '../lib/resumeDraftHolder';
import { useSentWords, useWordsWithChoices } from '../lib/keptWords';
import { useBookingItem, useUnansweredBookings, type AppointmentBookingDraft, type UnansweredBooking } from './unansweredBookings';
import { useApp } from '../state/AppProvider';
import { useBusinessOperation } from '../lib/useBusinessWriter';
import { checkBusinessContinuation, settleBusinessWrite } from '../lib/businessWriteContinuation';
import { useBusinessRequests, useBusinessWriter, useBusinessState } from '../lib/useBusinessWriter';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { useNoticeInView } from '../components/useNoticeInView';
import { Text, TextInput } from '../components/Text';

import { LengthCounter } from '../components/LengthCounter';
import { Body, Button, Card, Heading } from '../components/ui';
import { ProfilePhoto } from './ProfilePhoto';
import {
  APPOINTMENT_DURATIONS,
  APPOINTMENT_TYPE_LABELS,
  APPOINTMENT_TYPES,
  appointmentRangeLabel,
  bookingPlaceProblem,
  bookingRefusal,
  zoneDayLabel,
  zoneTimeLabel,
  PLACE_MAX_LENGTH,
  slotSearchSpan,
  slotsByZoneDay,
  type AppointmentDuration,
  type AppointmentSlot,
  type AppointmentType,
  type BookingRefusal,
} from '../lib/appointmentBooking';
import type { NativeUiKey, NativeUiText } from '../lib/nativeUiCopy';
import { haptics } from '../services/haptics';
import {
  bookMobileAppointment,
  findMobileOwnBooking,
  loadMobileAppointmentSlots,
  loadMobileBookableStewards,
  type MobileBookableSteward,
  type OwnBooking,
} from '../services/appointmentBooking';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { useTheme } from '../theme/ThemeProvider';
import type { OrganizationRegionalFormats } from '../lib/organizationRegionalFormats';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { asksForSignIn } from '../lib/sessionRestriction';
import { useStepUpText } from '../lib/stepUpText';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { withReadDeadline } from '../lib/readDeadline';

// `unread`: Check my booking could not read the appointments, and stays offered.
type Outcome = { tone: 'error' | 'status'; text: string; unread?: true } | null;
const appointmentBookingSurface = defineRetainedSurface<Held<AppointmentBookingDraft>>('appointment-booking');
const EMPTY_APPOINTMENT_BOOKING: AppointmentBookingDraft = { type: null, duration: 30, stewardId: null, place: '' };
const APPOINTMENT_BOOKING_WORDS: readonly (keyof AppointmentBookingDraft)[] = ['place'];

// BUG-UG-NATIVE-IOS-APPOINTMENTS-NO-HOURS-OR-BOOKING-20261117 (#9082):
// the website's booking flow (src/views/AppointmentsView.jsx BookingWizard) on
// the phone: pick what it is about, how long, and who; pick an open time from
// the server's next two weeks; say where; confirm. The phone never computes
// availability, and a refused booking sends the member back to the times.
export function AppointmentBookingCard({ t, locale, regionalFormats, onBooked }: { t: NativeUiText; locale: string; regionalFormats?: OrganizationRegionalFormats | null; onBooked: () => void | boolean | Promise<void | boolean> }) {
  const app = useApp();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, null);
  const theme = useTheme();
  const placeReveal = useKeyboardRevealBlocks()('appointment-place', { dock: true });
  const bookingItem = useBookingItem();
  const bookingDraft = useWordsWithChoices<AppointmentBookingDraft>({ surface: appointmentBookingSurface, item: bookingItem, empty: EMPTY_APPOINTMENT_BOOKING, words: APPOINTMENT_BOOKING_WORDS, scope: 'organization' });
  const sendWords = useSentWords(useRetainedDraftKey(app, appointmentBookingSurface, bookingItem, 'organization'));
  const { type, duration, stewardId, place } = bookingDraft.value;
  const [opened, setOpen] = useBusinessDraftState(false);
  // A place that was kept opens its form again.
  const open = opened || place !== '';
  const [stewards, setStewards] = useBusinessDraftState<MobileBookableSteward[] | null>(null);
  const [stewardsFailed, setStewardsFailed] = useBusinessDraftState(false);
  const [stewardsReload, setStewardsReload] = useBusinessDraftState(0);
  const [slots, setSlots] = useBusinessDraftState<AppointmentSlot[] | null>(null);
  const [slotsFailed, setSlotsFailed] = useBusinessDraftState(false);
  const [slotsReload, setSlotsReload] = useBusinessDraftState(0);
  // Open days and times read on the member's own group clock, each time with its label (#9446).
  const { viewerZone } = useSessionViewerTimeZone();
  const [dayKey, setDayKey] = useBusinessDraftState<string | null>(null);
  const [slot, setSlot] = useBusinessDraftState<string | null>(null);
  const setType = (next: AppointmentType | null) => bookingDraft.set({ type: next });
  const setDuration = (next: AppointmentDuration) => bookingDraft.set({ duration: next });
  const setStewardId = (next: string | null) => bookingDraft.set({ stewardId: next });
  const setPlace = (next: string) => bookingDraft.set({ place: next });
  // An open time is not kept: it is read again and may be gone.
  const typedSend = useStepUpText<{ type: AppointmentType | null; duration: AppointmentDuration; stewardId: string | null; place: string }>('appointment-booking',
    () => (open && place.trim() ? { type, duration, stewardId, place } : null),
    (kept) => { setOpen(true); bookingDraft.set(kept); });
  const placeHint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: PLACE_MAX_LENGTH });
  const [busy, setBusy] = useBusinessState(false);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, false);
  const [needsRefresh, setNeedsRefresh] = useBusinessDraftState(false);
  const [outcome, setOutcome] = useBusinessDraftState<Outcome>(null);
  const bookings = useUnansweredBookings();
  const { unanswered, warned } = bookings;
  const whenText = (startsAt: string, endsAt: string) => appointmentRangeLabel(startsAt, endsAt, viewerZone, locale, regionalFormats) ?? t('Time unavailable');
  const waiting = busy || (outcome && !outcome.unread) ? undefined : warned[0];
  const unconfirmedLine = waiting
    ? t('Your booking for {when} is not confirmed, so do not count on it yet. Check my booking reads your one-on-ones again.', { when: whenText(waiting.sent.slot, new Date(Date.parse(waiting.sent.slot) + waiting.sent.duration * 60_000).toISOString()) }) : null;
  const onItsWayLine = !busy && bookings.sending.length > 0 ? t('Your booking is still being sent.') : null;
  useAlertAnnouncement(busy ? null : outcome?.text ?? (waiting ? t('Your last booking is not confirmed, so do not count on it yet.') : null), outcome);
  const outcomeLine = useOutcomeInView(outcome, busy);
  const earlierLine = useNoticeInView(outcome ? null : waiting ?? null);

  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    setStewards(null);
    setStewardsFailed(false);
    void loadMobileBookableStewards()
      .then((rows) => { if (current) setStewards(rows); })
      .catch(() => { if (current) setStewardsFailed(true); });
    return () => { current = false; };
  }, [open, stewardsReload, setStewards, setStewardsFailed]);

  const canSearch = open && type !== null && stewards !== null && stewards.length > 0;
  useEffect(() => {
    if (!canSearch || type === null) return undefined;
    let current = true;
    setSlots(null);
    setSlotsFailed(false);
    setSlot(null);
    const span = slotSearchSpan(new Date(), viewerZone);
    void loadMobileAppointmentSlots({ type, duration, from: span.from, to: span.to, stewardId })
      .then((rows) => { if (current) setSlots(rows); })
      .catch(() => { if (current) setSlotsFailed(true); });
    return () => { current = false; };
  }, [canSearch, type, duration, stewardId, slotsReload, viewerZone, setSlots, setSlotsFailed, setSlot]);

  const days = useMemo(() => slotsByZoneDay(slots ?? [], viewerZone), [slots, viewerZone]);
  const activeDay = days.find((day) => day.key === dayKey) ?? days[0] ?? null;
  const confirmReason = type === null
    ? t('Choose what the one-on-one is about before confirming.')
    : t('Choose an open time before confirming.');

  function reset() {
    setOpen(false);
    setSlots(null);
    setDayKey(null);
    setSlot(null);
    bookingDraft.set(EMPTY_APPOINTMENT_BOOKING);
  }

  // Cancel lets go of a booking that was looked for and is not there; one that
  // nobody looked for keeps its warning.
  function cancel() {
    reset();
    for (const row of unanswered) if (row.sent.lookedFor) bookings.forget(row.id);
    if (warned.length === 0) setOutcome(null);
  }

  async function confirmList(current: () => boolean, listed = t('Booked. Your one-on-one is in the list below.'), unlisted = t('Booked. Refresh to see it in the list.')) {
    try {
      const refreshed = await onBooked();
      if (!current() || refreshed === false) return false;
      setNeedsRefresh(false);
      setOutcome({ tone: 'status', text: listed });
      return true;
    } catch {
      if (current()) setOutcome({ tone: 'status', text: unlisted });
      return false;
    }
  }

  // Reads the person's own appointments again: the one at this time, null when
  // there is none, 'unread' when they could not be read.
  async function lookFor(startsAt: string, current: () => boolean): Promise<OwnBooking | null | 'unread'> {
    if (await checkBusinessContinuation(writer, current) !== 'current') return 'unread';
    try { return await withReadDeadline(findMobileOwnBooking(writer.userId, startsAt)); }
    catch { return 'unread'; } // swallow-ok: the caller says that the appointments could not be read.
  }

  // The booking whose answer was lost was made: name it, close the form and
  // read the list, as after an answered booking.
  async function bookedAfterAll(found: OwnBooking, current: () => boolean, askedFor: UnansweredBooking, otherTime: boolean) {
    const steward = stewards?.find((row) => row.id === found.stewardId)?.name;
    const about = t(APPOINTMENT_TYPE_LABELS[found.type as AppointmentType] ?? 'One-on-one');
    const when = whenText(found.startsAt, found.endsAt);
    const named = [
      steward ? t('Your booking went through: {type} with {steward}, {when}.', { type: about, steward, when }) : t('Your booking went through: {type}, {when}.', { type: about, when }),
      ...(otherTime ? [t('Nothing else was booked.')] : []),
    ].join(' ');
    const unlisted = `${named} ${t('Refresh to see it in the list.')}`;
    reset();
    bookings.forget(askedFor.id);
    setNeedsRefresh(true);
    setOutcome({ tone: 'status', text: unlisted });
    void haptics.success();
    if (current()) await confirmList(current, `${named} ${t('It is in the list below.')}`, unlisted);
  }

  // The choices of a booking that Check my booking did not find, once the form
  // can hold them: while the page is being refreshed it cannot (record 17146).
  const giveBack = unanswered.find((row) => row.sent.giveBack);
  useEffect(() => {
    if (!giveBack || busy || !bookingDraft.shown) return;
    const { sent } = giveBack;
    const free = place === '';
    if (free) bookingDraft.set({ type: sent.type, duration: sent.duration, stewardId: sent.stewardId, place: sent.place });
    bookings.note(giveBack.id, { giveBack: false });
    setOutcome({ tone: 'error', text: t(free ? BACK_MESSAGE : NOT_THERE_MESSAGE) });
  });

  // The booking of an earlier visit to this page: named when it was made;
  // otherwise its choices come back, unless a place was typed meanwhile, and a
  // time is picked again. Confirm booking goes on looking for it.
  async function checkEarlier() {
    await operate(true, async () => {
      const current = requests.capture().isCurrent;
      for (const row of unanswered) {
        const found = await lookFor(row.sent.slot, current);
        if (!current()) return;
        // Record 17221: Cancel lets go only of what the newest look did not find.
        if (found === 'unread') { bookings.note(row.id, { lookedFor: false }); setOutcome({ tone: 'error', text: t(UNREAD_MESSAGE), unread: true }); return; }
        if (found) { await bookedAfterAll(found, current, row, false); return; }
      }
      const newest = place === '' ? unanswered.at(-1) : undefined;
      for (const row of unanswered) bookings.note(row.id, { lookedFor: true, giveBack: row === newest });
      setOpen(true);
      setOutcome(newest ? null : { tone: 'error', text: t(NOT_THERE_MESSAGE) });
    });
  }

  async function refresh() {
    await operate(true, async () => {
      const current = requests.capture().isCurrent;
      if (await checkBusinessContinuation(writer, current) === 'current') await confirmList(current);
    });
  }

  async function confirm() {
    await operate(true, async () => {
    const current = requests.capture().isCurrent;
    if (type === null || slot === null || bookings.sending.length > 0) return;
    const placeProblem = bookingPlaceProblem(place);
    if (placeProblem) {
      setOutcome({ tone: 'error', text: placeProblem === 'missing' ? t('Add where the one-on-one will happen.') : t('Keep the place under 300 characters.') });
      return;
    }

    setOutcome(null);
    for (const row of unanswered) {
      const earlier = await lookFor(row.sent.slot, current);
      // Nothing is sent while the first booking may stand unseen.
      if (earlier === 'unread') { bookings.note(row.id, { lookedFor: false }); setOutcome({ tone: 'error', text: t(UNREAD_MESSAGE) }); return; }
      if (earlier) { await bookedAfterAll(earlier, current, row, row.sent.slot !== slot); return; }
      if (!current()) return;
    }
    const again = unanswered.find((row) => row.sent.slot === slot) ?? null;
    const entry = bookings.entryFor({ type, duration, stewardId, place, slot }, again);
    try {
      await typedSend((typed) => typed.place === place, () => bookings.during(entry, () => sendWords(() => bookMobileAppointment(writer, { type, duration, startsAt: slot, place, stewardId })), {}, again));
      reset();
      for (const row of unanswered) bookings.forget(row.id);
      setNeedsRefresh(true);
      setOutcome({ tone: 'status', text: t('Booked. Refresh to see it in the list.') });
      await settleBusinessWrite(writer, { current,
        accepted: () => {},
        stale: () => setOutcome({ tone: 'status', text: t('Booked. Refresh to see it in the list.') }),
        refresh: async () => { const confirmed = await confirmList(current); if (confirmed) void haptics.success(); return confirmed; },
      });
    } catch (error) {
      const reply = error as { code?: string; message?: string } | null;
      // The adapter drops HTTP status. The booking may have landed without a reply.
      const refusal = reply?.code === '42501'
        ? asksForSignIn(reply.message) ? 'signin' : 'other'
        : reply?.code === '22023' ? bookingRefusal(error) : 'unconfirmed';
      // The person's own booking can be what took the time: read their
      // appointments again before saying so.
      if (refusal === 'unconfirmed' || refusal === 'taken') {
        const found = await lookFor(slot, current);
        if (found && found !== 'unread') { await bookedAfterAll(found, current, entry, false); return; }
        if (found === 'unread' || refusal === 'unconfirmed') {
          if (current()) bookings.keep(entry);
          setOutcome({ tone: 'error', text: t(found === 'unread' ? UNREAD_MESSAGE : REFUSAL_MESSAGES.unconfirmed) });
          return;
        }
      }
      setOutcome({ tone: 'error', text: t(REFUSAL_MESSAGES[refusal]) });
      // Only a time that went away while the member chose it is fixed by
      // another time: read the times again for that one alone.
      if (refusal === 'taken') setSlotsReload((value) => value + 1);
    }

    });
  }

  const outcomeView = outcome
    ? <View ref={outcomeLine} collapsable={false}><Body accessibilityRole={outcome.tone === 'error' ? 'alert' : undefined} style={outcome.tone === 'error' ? { color: theme.destructive } : undefined}>{outcome.text}</Body></View>
    : null;

  const earlierView = unconfirmedLine ? <>
    <View ref={earlierLine} collapsable={false}><Body accessibilityRole="alert" style={{ color: theme.destructive }}>{unconfirmedLine}</Body></View>
    <Button label={t('Check my booking')} variant="secondary" onPress={() => { void checkEarlier(); }} />
  </> : onItsWayLine ? <Body muted>{onItsWayLine}</Body> : null;

  if (!open) {
    return (
      <Card>
        <Heading level={3}>{t('Book time with a committee member')}</Heading>
        <Body muted>{t('Pick an open time in the next two weeks. It appears here and on the website.')}</Body>
        {outcomeView}
        {earlierView}
        {needsRefresh ? <Button label={t('Refresh')} busy={busy} variant="secondary" onPress={() => void refresh()} /> : null}
        <Button busy={busy} label={t('Book a time')} onPress={() => { setOutcome(null); setOpen(true); }} />
      </Card>
    );
  }

  return (
    <Card>
      <Heading level={3}>{t('Book time with a committee member')}</Heading>
      {earlierView}
      <Choices label={t('What is this about?')}>
        {APPOINTMENT_TYPES.map((key) => <Button fitWords keepPill key={key} label={t(APPOINTMENT_TYPE_LABELS[key])} variant="secondary" selected={type === key} disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => setType(key)} />)}
      </Choices>
      <Choices label={t('How long do you need?')}>
        {APPOINTMENT_DURATIONS.map((minutes) => <Button key={minutes} label={t('{minutes} min', { minutes })} variant="secondary" selected={duration === minutes} disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => setDuration(minutes)} />)}
      </Choices>
      {stewardsFailed ? <>
        {/* #9459 M1-23: the steward list retries in place, as the open times do. */}
        <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t('Committee members could not be read. Try again.')}</Body>
        <Button label={t('Try again')} variant="secondary" onPress={() => setStewardsReload((value) => value + 1)} />
      </>
        : stewards === null ? <Body muted>{t('Finding committee members…')}</Body>
          : stewards.length === 0 ? <Body muted>{t('No committee members are taking one-on-ones right now.')}</Body>
            : <Choices label={t('Who would you like to meet?')}>
              <Button fitWords keepPill label={t('Any committee member')} variant="secondary" selected={stewardId === null} disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => setStewardId(null)} />
              {stewards.map((row) => <View key={row.id} style={styles.steward}>
                <ProfilePhoto name={row.name} userId={row.id} size={minimumTouchTarget} />
                <View style={{ flex: 1 }}><Button fitWords keepPill label={row.name} variant="secondary" selected={stewardId === row.id} disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => setStewardId(row.id)} /></View>
              </View>)}
            </Choices>}
      {!canSearch ? (type === null && stewards && stewards.length > 0 ? <Body muted>{t('Choose what this is about to see open times.')}</Body> : null)
        : slotsFailed ? <>
          <Body style={{ color: theme.destructive }}>{t('Open times could not be loaded.')}</Body>
          <Button label={t('Try again')} variant="secondary" onPress={() => setSlotsReload((value) => value + 1)} />
        </> : slots === null ? <Body muted>{t('Finding open times…')}</Body>
          : days.length === 0 ? <Body muted>{t('No open times in the next two weeks. Try a different committee member or length.')}</Body>
            : <>
              <Choices label={t('Pick a day')}>
                {days.map((day) => (
                  /* blocked-control: Confirm booking shows the shared busy state. */
                  <Button key={day.key} label={zoneDayLabel(day.firstStartsAt, viewerZone, locale, regionalFormats)} variant="secondary" selected={day.key === activeDay?.key} disabled={busy} onPress={() => { setDayKey(day.key); setSlot(null); }} />
                ))}
              </Choices>
              <Choices label={t('Pick a time')}>
                {(activeDay?.slots ?? []).map((option) => (
                  /* blocked-control: Confirm booking shows the shared busy state. */
                  <Button key={option.startsAt} label={zoneTimeLabel(option.startsAt, viewerZone, locale, regionalFormats)} variant="secondary" selected={slot === option.startsAt} disabled={busy} onPress={() => setSlot(option.startsAt)} />
                ))}
              </Choices>
            </>}
      {!bookingDraft.shown ? <SavedWorkWaiting failure={bookingDraft.readFailure} line={t('Checking your current access…')} /> : <View {...placeReveal.block} style={styles.choices}>
        <Text style={[styles.label, { color: theme.foreground }]}>{t('Location, room, or meeting link')}</Text>
        <TextInput
          {...placeReveal.field}
          accessibilityLabel={t('Location, room, or meeting link')}
          accessibilityHint={placeHint}
          value={place}
          onChangeText={setPlace}
          placeholder={t('Union hall or meeting link')}
          placeholderTextColor={theme.quietForeground}
          keyboardAppearance={theme.appearance}
          maxLength={PLACE_MAX_LENGTH}
          editable={!busy}
          style={[styles.input, { color: theme.foreground, borderColor: theme.border, backgroundColor: theme.card }]}
        />
        <Body muted>{placeHint}</Body>
        <LengthCounter value={place} max={PLACE_MAX_LENGTH} />
        {!placeReveal.docked ? outcomeView : null}
        {needsRefresh ? <Button label={t('Refresh')} disabled={busy} disabledReason={t('Wait for the current action to finish.')} variant="secondary" onPress={() => void refresh()} /> : null}
        <ActionsWithDock reveal={placeReveal} style={styles.actions} notice={outcomeView}>
          <Button label={t('Confirm booking')} busy={busy} disabled={slot === null || onItsWayLine !== null} disabledReason={onItsWayLine ?? confirmReason} onPress={() => { void confirm(); }} />
          <Button label={t('Cancel')} variant="quiet" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={cancel} />
        </ActionsWithDock>
      </View>}
    </Card>
  );
}

const REFUSAL_MESSAGES = {
  taken: 'That time could not be booked. It may have just been taken. Pick another time.',
  cap: 'You already have three upcoming one-on-ones. One of them has to take place or be cancelled before you can book another.',
  place: 'Check the place: use 1 to 300 characters, with no special characters.',
  chapter: 'Your account is not linked to a campaign yet, so it cannot book a committee member. Ask a campaign officer to add you.',
  signin: 'Your sign-in needs to be confirmed before you can book. Sign in again and try again.',
  other: 'The booking could not be saved. Try again.',
  unconfirmed: "We couldn't confirm your booking. We read your one-on-ones again and it is not there. Confirm booking looks once more before it books.",
} satisfies Record<BookingRefusal | 'unconfirmed', NativeUiKey>;
const UNREAD_MESSAGE = "We couldn't confirm your booking, and your one-on-ones could not be read. When you are connected, Confirm booking looks there first, so you do not book twice." satisfies NativeUiKey;
const BACK_MESSAGE = 'We read your one-on-ones again and that booking is not there. Your choices are back. Pick a time and confirm again.' satisfies NativeUiKey;
const NOT_THERE_MESSAGE = 'We read your one-on-ones again and that booking is not there. Confirm booking looks once more before it books.' satisfies NativeUiKey;

function Choices({ label, children }: { label: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.choices}>
      <Text style={[styles.label, { color: theme.foreground }]}>{label}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.choiceRow}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  steward: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  choices: { gap: spacing.sm },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  label: { fontSize: 15, lineHeight: 21, ...typeface.controlStrong },
  input: { minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16 },
});
