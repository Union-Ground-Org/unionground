import { ReasonedPressable } from './ReasonedPressable';
import { useAndroidPickerHandler } from '../lib/useAndroidPickerHandler';
import { useNativeUi } from "../lib/useNativeUi";
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Modal } from './AdaptiveModal';
import { Text, TextInput } from './Text';
import { elevation } from '../theme/elevation';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';
import { haptics } from '../services/haptics';
import type { ReminderResumeDraft } from '../lib/resumeDraftHolder';

import { typeface } from '../theme/typeface';
import { LengthCounter } from './LengthCounter';
import { deviceTimeZoneLabel } from '../lib/evidenceTimestamp';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { zoneLabel } from '../../../../src/lib/zoneTime.js';
import { mobileScreenFormatter } from '../lib/organizationRegionalFormats';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { useReduceMotion } from '../lib/reduceMotion';
import { dateTimeChoiceEnds, pickedInstant } from '../lib/dateTimeChoice';
import { platformTextWrap } from '../lib/lineBreaks';
import { STACKED_HEAD_TEXT_SCALE, useTextScale } from '../lib/textScale';
import { useWordFit } from './useWordFit';
// The picker dialog is loaded through a plain require at first use rather than
// a static import: Metro bundles a static require the same way, while the root
// vitest transform must never parse the package's Flow-typed source (and the
// dialog itself only matters once a reminder sheet actually opens). Same
// pattern as QuickActionsDrawer's expo-audio loader.
type DateTimePickerModule = typeof import('@react-native-community/datetimepicker');
let dateTimePickerModule: DateTimePickerModule | null | undefined;
function loadDateTimePicker(): DateTimePickerModule | null {
  if (dateTimePickerModule === undefined) {
    try {
      dateTimePickerModule = require('@react-native-community/datetimepicker') as DateTimePickerModule;
    } catch {
      dateTimePickerModule = null;
    }
  }
  return dateTimePickerModule;
}

export type ReminderPickerResult = { iso: string; note: string } | null;

type Props = {
  visible: boolean;
  onClose: () => void;
  /** Told once the window is up; a phone can refuse one (#16015). */
  onShown?: () => void;
  /** Told on an iPhone once the window has slid away, so the next one can open. */
  onGone?: () => void;
  minDate?: Date;
  maxDate?: Date;
  initialDate?: Date;
} & ({
  onSnooze: (iso: string) => void | Promise<void>;
  onTimeChosen: (time: number) => void;
  pending: boolean;
  failed: string;
  onConfirm?: never;
  initialNote?: never;
  retained?: never;
} | {
  onSnooze?: never;
  onConfirm: (result: ReminderPickerResult) => void | Promise<void>;
  initialNote?: string;
  retained?: { value: ReminderResumeDraft; onChange: (draft: ReminderResumeDraft) => void; pending: boolean; locked: boolean;
    failed: string; retryLabel: string; discardLabel: string; onDiscard: () => void };
});

const MAX_NOTE_LENGTH = 500;
const DEFAULT_MAX_YEARS = 1;

// Android has no single dialog that takes a date and a time together
// (AndroidMode is 'date' | 'time'), so the sheet walks one step there while
// iOS keeps the combined datetime dialog.
type PickerStep = null | 'date' | 'time' | 'datetime';

export function ReminderPicker({ visible, onClose, onShown, onGone, minDate, maxDate, initialDate, initialNote, ...rest }: Props) {
  const { t, locale } = useNativeUi();
  // A reminder is the person's own, so its time is typed and read on their home
  // group's clock (#9446), never the phone's. Null until that clock is read.
  // Every message row holds a closed sheet, so the clock is read only for an open one.
  const [clockAttempt, setClockAttempt] = useState(0);
  const clock = useSessionViewerTimeZone(clockAttempt, visible);
  const homeZone = clock.resolvedViewerZone;
  const clockReading = clock.clockReading;
  // A time that the sheet cannot show is not sent.
  const clockReason = clockReading ? t('Loading…') : t('Your home time zone could not be loaded.');
  const theme = useTheme();
  const reduceMotion = useReduceMotion();
  const announce = useAccessibilityAnnouncementQueue(`reminder-picker:${useId()}`);
  const [localDate, setLocalDate] = useState<Date>(initialDate ?? new Date(Date.now() + 3600000));
  // Snooze remounts with a previously confirmed choice; a creation hint isn't a choice.
  const resumeChoice = useRef(Boolean(rest.onSnooze && initialDate)).current;
  const [localChosen, setLocalChosen] = useState(resumeChoice);
  // What the sheet opens with, read only as it opens. A message's screen passes "a day from now" on every draw, and
  // each new moment used to clear the time and the note a person had already entered.
  const opensWith = useRef({ date: initialDate, note: initialNote });
  useLayoutEffect(() => { opensWith.current = { date: initialDate, note: initialNote }; });
  const [localNote, setLocalNote] = useState<string>(initialNote ?? '');
  const [localStep, setLocalStep] = useState<PickerStep>(null);
  const [localBusy, setBusy] = useState(false);
  // A saved reminder's draft is gone at once; the window keeps what it showed
  // while an iPhone slides it away.
  const held = rest.retained;
  const lastHeld = useRef(held);
  if (visible) lastHeld.current = held;
  const retained = visible ? held : lastHeld.current;
  const date = retained ? new Date(retained.value.date) : localDate;
  const chosen = retained?.value.chosen ?? localChosen;
  const note = retained?.value.note ?? localNote;
  const step = retained ? retained.value.step : localStep;
  const busy = localBusy || retained?.pending === true || Boolean(rest.onSnooze && rest.pending);
  const title = rest.onSnooze ? t('Snooze') : t('Set reminder');
  const failure = rest.onSnooze ? rest.failed : retained?.failed;
  const action = failure ? retained?.retryLabel ?? t('Try again') : title;
  const reminderBlock = visible && !chosen && !busy
    ? rest.onSnooze ? t('Choose a new date and time.') : t('Choose a date and time to set this reminder.')
    : '';
  const controlled = retained !== undefined;
  const patch = (value: Partial<ReminderResumeDraft>) => {
    if (!visible) return;
    if (retained) retained.onChange({ ...retained.value, ...value });
    else {
      if (value.date !== undefined) setLocalDate(new Date(value.date));
      if (value.chosen !== undefined) setLocalChosen(value.chosen);
      if (value.note !== undefined) setLocalNote(value.note);
      if ('step' in value) setLocalStep(value.step ?? null);
    }
  };
  // A state flag alone cannot stop a second tap that lands before the re-render,
  // so the confirm gate is a synchronous ref; the generation ref retires work
  // that outlives a close or a source change.
  const working = useRef(false);
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const generation = useRef(0);
  const [leaving, setLeaving] = useState(false);
  const fields = useRef<ScrollView>(null);
  const large = useTextScale() >= STACKED_HEAD_TEXT_SCALE;
  const titleFit = useWordFit(true, title, styles.title, 'heading');
  // At a large text size everything scrolls, so what a press opens (the date,
  // the note above its keyboard) is brought into view.
  const noteField = useRef({ top: 0, writing: false });
  const bring = (y: number) => { requestAnimationFrame(() => fields.current?.scrollTo({ y, animated: !reduceMotion })); };
  // What this opening of the iPhone's combined picker began with, and what was chosen in it.
  const opening = useRef<{ at: Date; chosen: Date | null; min?: Date; max?: Date }>({ at: date, chosen: null });

  const effectiveMin = minDate ?? new Date();
  const effectiveMax = maxDate ?? new Date(Date.now() + DEFAULT_MAX_YEARS * 365 * 86400000);

  useEffect(() => {
    if (visible) {
      generation.current += 1;
      working.current = false;
      setBusy(false);
      if (!controlled) {
        const start = opensWith.current;
        setLocalDate(start.date === undefined ? new Date(Date.now() + 3600000) : new Date(start.date.getTime()));
        setLocalChosen(resumeChoice); setLocalNote(start.note ?? ''); setLocalStep(null);
      }
    } else {
      generation.current += 1;
      working.current = false;
    }
  }, [visible, controlled, resumeChoice]);

  useEffect(() => {
    if (reminderBlock) return announce(reminderBlock);
  }, [announce, reminderBlock]);

  // A reminder that is being saved, or waits for its retry, keeps the time and the note it was sent with. The ref also
  // covers the moment between the press and the next drawing, when the keyboard may still put in a correction.
  const sent = () => working.current || busy || retained?.locked === true;

  function openPicker() {
    if (busy || retained?.locked || !homeZone) return;
    if (!loadDateTimePicker()) {
      Alert.alert(t("Date picker unavailable"), t("This build cannot open the system date picker. Try again after reinstalling the app."), [{ text: t("OK") }]);
      return;
    }
    void haptics.select();
    // The limits are held for the opening: a limit that moves with the clock would reset a turning wheel.
    opening.current = { at: date, chosen: null, min: effectiveMin, max: effectiveMax };
    patch({ step: Platform.OS === 'android' ? 'date' : step === 'datetime' ? null : 'datetime' });
  }

  function handlePickerChange(event: unknown) {
    if (!mounted.current || sent() || !homeZone) return;
    if (!event) {
      patch({ step: null });
      return;
    }
    const native = event as { type?: string; nativeEvent?: { timestamp?: number } };
    if (native.type === 'dismissed') {
      if (step !== 'datetime' || dateTimeChoiceEnds(opening.current.at, opening.current.chosen, homeZone)) patch({ step: null });
      return;
    }
    const timestamp = native.nativeEvent?.timestamp;
    if (!timestamp) {
      patch({ step: null });
      return;
    }
    const picked = pickedInstant(new Date(timestamp), homeZone) ?? new Date(timestamp);
    if (Platform.OS === 'android' && step === 'date') {
      // The chosen day comes back with the clock time the picker opened on, in
      // the picker's zone; rebuilding it in the phone's could shift the day.
      // With a time already chosen, cancelling the clock leaves this day
      // ready to submit. Keep the same choice through a protected return.
      if (rest.onSnooze && chosen) rest.onTimeChosen(picked.getTime());
      patch({ date: picked.getTime(), step: 'time' });
      return;
    }
    if (rest.onSnooze) rest.onTimeChosen(picked.getTime());
    if (step === 'datetime') {
      // iPhone: the day, the hour, the minutes and AM or PM are set one after
      // another, so the picker stays open until its clock closes.
      opening.current.chosen = picked;
      patch({ date: picked.getTime(), chosen: true });
      return;
    }
    patch({ date: picked.getTime(), chosen: true, step: null });
  }

  const onPicked = useAndroidPickerHandler(handlePickerChange);

  async function confirm() {
    if (!mounted.current || !visible || working.current || busy || !chosen || !homeZone) return;
    working.current = true;
    const version = generation.current;
    setBusy(true);
    try {
      const chosen = date;
      if (chosen <= new Date()) {
        Alert.alert(t("Invalid time"), t("Reminder must be in the future."), [{ text: t("OK") }]);
        return;
      }
      if (chosen > effectiveMax) {
        Alert.alert(t("Too far ahead"), t('Reminder cannot be more than {years} year ahead.', { years: DEFAULT_MAX_YEARS }), [{ text: t("OK") }]);
        return;
      }
      if (version !== generation.current) return;
      // No success haptic here: the caller's mutation owns the success moment,
      // and claiming one before the server confirms would be dishonest.
      void haptics.select();
      if (rest.onSnooze) await rest.onSnooze(chosen.toISOString());
      else await rest.onConfirm({ iso: chosen.toISOString(), note: note.trim() });
    } finally {
      if (version === generation.current) {
        working.current = false;
        setBusy(false);
      }
    }
  }

  function cancel() {
    if (!mounted.current || !visible || (rest.onSnooze && (working.current || busy))) return;
    void haptics.select();
    onClose();
  }

  // For a host that opens another window next, the picker stays drawn while an
  // iPhone slides it away: a removed window cannot report that it has gone.
  if (!visible && !leaving) return null;

  // Resolved after the visibility gate so a sheet that never opens never loads
  // the native module; openPicker() has already proved the module is present
  // before `step` could become non-null.
  const DateTimePicker = step && homeZone ? loadDateTimePicker()?.default : null;
  // #12334: the chosen time always names its zone, on screen and in its spoken
  // name (its UTC offset when Intl cannot name the zone), and shows no
  // seconds, as the Reminders list does.
  const zone: string | null = homeZone && Number.isFinite(date.getTime()) ? deviceTimeZoneLabel(date, homeZone) ?? zoneLabel(date, homeZone) : null;
  // Record 15653: on an iPhone es-US put the month first ("ago 3, 2026"), so
  // Spanish writes the day through the shared screen formatter.
  const selectedTime = !homeZone || !Number.isFinite(date.getTime()) ? t('Time unavailable')
    : locale.startsWith('es') ? `${mobileScreenFormatter(locale, { dateStyle: 'medium', timeZone: homeZone }).format(date)}, ${date.toLocaleTimeString(locale, { timeStyle: 'short', timeZone: homeZone })}` // zone-labelled: the zone is shown beside it and spoken with it
      : date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: homeZone }); // zone-labelled: the zone is shown beside it and spoken with it
  const spokenTime = zone && Number.isFinite(date.getTime()) ? `${selectedTime}, ${zone}` : selectedTime;

  const heading = (
    <Text accessibilityRole="header" {...platformTextWrap(Platform.OS)} onLayout={titleFit.onLayout} allowFontScaling={titleFit.allowFontScaling} style={[styles.title, { color: theme.popoverForeground }, titleFit.style]}>{title}</Text>
  );
  const footer = (
    <>
      <View style={styles.footer}>
        {reminderBlock ? <Text accessibilityRole="text" style={{ color: theme.popoverForeground }}>{reminderBlock}</Text> : null}
        <View style={[styles.actions, large ? styles.actionsStacked : null]}>
          <ReasonedPressable
            accessibilityRole="button"
            accessibilityLabel={t("Cancel")}
            onPress={cancel}
            style={[styles.actionButton, large ? null : styles.actionShare, { borderColor: theme.border }]}
            disabled={busy} disabledReason={t('Wait for the current action to finish.')} reasonShown
          >
            <Text style={[styles.actionText, { color: theme.popoverForeground }]}>{t("Cancel")}</Text>
          </ReasonedPressable>
          <ReasonedPressable
            accessibilityRole="button"
            accessibilityLabel={action}
            accessibilityHint={!chosen && !busy ? t("Choose date and time") : undefined}
            accessibilityState={{ disabled: busy || !chosen || !homeZone, busy }}
            onPress={() => { void confirm(); }}
            style={[styles.actionButton, large ? null : styles.actionShare, { backgroundColor: chosen && homeZone ? theme.primary : theme.muted }]}
            disabled={busy || !chosen || !homeZone} disabledReason={reminderBlock || clockReason} reasonShown
          >
            <Text style={[styles.actionText, { color: chosen && homeZone ? theme.primaryForeground : theme.mutedForeground }]}>
              {busy ? rest.onSnooze ? t('Updating…') : t("Setting…") : action}
            </Text>
          </ReasonedPressable>
        </View>
      </View>

      {/* Below both buttons, so at a large text size it is brought into view: it says why nothing was saved. */}
      {failure ? (
        <View onLayout={(event) => { if (large) bring(event.nativeEvent.layout.y); }}>
          <Text accessibilityRole="alert" style={{ color: theme.foreground }}>{failure}</Text>
        </View>
      ) : null}
      {retained && !retained.pending ? <Pressable accessibilityRole="button" onPress={() => { if (visible) retained.onDiscard(); }} style={[styles.actionButton, { borderColor: theme.border }]}>
        <Text style={[styles.actionText, { color: theme.popoverForeground }]}>{retained.discardLabel}</Text>
      </Pressable> : null}
    </>
  );

  return (
    <Modal visible={visible} animationType={reduceMotion ? 'none' : 'slide'} onShow={() => { if (onGone && Platform.OS === 'ios') setLeaving(true); onShown?.(); }}
      onDismiss={() => { setLeaving(false); onGone?.(); }} onRequestClose={cancel}>
    {/* A11Y-UG-NATIVE-IOS-SET-REMINDER-SHEET-HAS-NO-ACCESSIBLE-CONTROLS-20261111:
        the sheet used to be one `accessible` element with a caller-supplied
        label, which folds every child into it, so VoiceOver and TalkBack saw
        only a title (in the caller's language) and no controls. The sheet is
        now a plain container: the title is a header, each control is its own
        element, focus stays inside while it is open, and the VoiceOver escape
        gesture cancels it (Android Back already does, through the Modal). */}
    {/* iPhone walk, December 23, 2026: the keyboard covered the note, Set
        reminder and Cancel, and a note that takes line breaks has no key that
        puts the keyboard away, so the person could not go on or back. The sheet
        now rides above the keyboard, its fields scroll, and its buttons stay. */}
    <KeyboardAvoidingView
      behavior="padding"
      accessibilityViewIsModal
      onAccessibilityEscape={cancel}
      pointerEvents={visible ? 'auto' : 'none'}
      style={[styles.stage, { backgroundColor: theme.background }]}
    >
    <View style={[styles.sheet, elevation.level3, { backgroundColor: theme.popover }]}>
      <View style={[styles.handle, { backgroundColor: theme.border }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      {large ? null : heading}

      <ScrollView
        ref={fields}
        style={styles.fields}
        contentContainerStyle={styles.fieldsContent}
        keyboardShouldPersistTaps="handled"
        onLayout={() => { if (large && noteField.current.writing) bring(noteField.current.top); }}
      >
      {large ? heading : null}
      <ReasonedPressable
        accessibilityRole="button"
        accessibilityLabel={t('Reminder time, currently {time}', { time: chosen ? spokenTime : t('not selected') })}
        accessibilityHint={Platform.OS === 'android' ? t("Opens the date picker, then the time picker") : t("Opens the system date and time picker")}
        onPress={openPicker}
        style={[styles.timeRow, large ? styles.timeRowStacked : null, { borderColor: theme.border }]}
        disabled={busy || retained?.locked || !homeZone} disabledReason={busy ? t('Wait for the current action to finish.') : retained?.locked ? t('Retry or discard the reminder before changing the time.') : clockReason}
        reasonShown={!homeZone && !busy && !retained?.locked}
      >
        <Text style={[styles.timeLabel, { color: theme.popoverForeground }]}>{t("When")}</Text>
        <Text style={[styles.timeValue, large ? styles.timeValueStacked : null, { color: theme.popoverForeground }]}>{chosen ? selectedTime : t("Choose date and time")}</Text>
      </ReasonedPressable>

      {/* Beside the time it sets; at the foot of the sheet it was read as something else. */}
      {step && DateTimePicker && !busy && !retained?.locked ? (
        <View onLayout={(event) => { if (large) bring(event.nativeEvent.layout.y); }}>
          <DateTimePicker
            testID="reminder-date-picker"
            locale={locale}
            timeZoneName={homeZone ?? undefined}
            accentColor={theme.primary}
            value={date}
            mode={step === 'datetime' ? 'datetime' : step}
            minimumDate={step === 'datetime' ? opening.current.min ?? effectiveMin : effectiveMin}
            maximumDate={step === 'datetime' ? opening.current.max ?? effectiveMax : effectiveMax}
            onChange={onPicked}
            display="default"
            is24Hour={false}
          />
        </View>
      ) : null}

      {zone ? <Text style={{ color: theme.mutedForeground }}>{zone}</Text> : null}
      {homeZone ? null : clockReading ? <Text style={{ color: theme.mutedForeground }}>{t('Loading…')}</Text> : <>
        <Text accessibilityRole="alert" style={{ color: theme.popoverForeground }}>{t('Your home time zone could not be loaded.')}</Text>
        <Pressable accessibilityRole="button" onPress={() => setClockAttempt((value) => value + 1)} style={[styles.actionButton, { borderColor: theme.border }]}>
          <Text style={[styles.actionText, { color: theme.popoverForeground }]}>{t('Try again')}</Text>
        </Pressable>
      </>}
      {rest.onSnooze ? null : <View style={styles.noteRow} onLayout={(event) => { noteField.current.top = event.nativeEvent.layout.y; }}>
        <Text style={[styles.noteLabel, { color: theme.popoverForeground }]}>{t("Note (optional)")}</Text>
        <TextInput
          accessibilityLabel={t("Reminder note")}
          accessibilityHint={t('Up to {count} characters', { count: MAX_NOTE_LENGTH })}
          value={note}
          onChangeText={(value) => { if (!sent()) patch({ note: value }); }}
          maxLength={MAX_NOTE_LENGTH}
          multiline
          numberOfLines={3}
          placeholder={t("Add a note…")}
          placeholderTextColor={theme.quietForeground}
          selectionColor={theme.primary}
          keyboardAppearance={theme.appearance}
          editable={!busy && !retained?.locked}
          onFocus={() => {
            noteField.current.writing = true;
            if (large) bring(noteField.current.top);
            else fields.current?.scrollToEnd({ animated: !reduceMotion });
          }}
          onBlur={() => { noteField.current.writing = false; }}
          style={[styles.noteValue, { backgroundColor: theme.input, color: theme.foreground, borderColor: theme.border }]}
        />
        <LengthCounter value={note} max={MAX_NOTE_LENGTH} />
      </View>}
      {large ? footer : null}
      </ScrollView>

      {large ? null : footer}
    </View>
    </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, justifyContent: 'flex-end', paddingTop: spacing.xxl + spacing.xxl },
  fields: { flexGrow: 0, flexShrink: 1 },
  fieldsContent: { gap: spacing.lg },
  sheet: {
    flexShrink: 1,
    borderTopLeftRadius: radii.sheetRadius,
    borderTopRightRadius: radii.sheetRadius,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
  },
  title: {
    fontSize: 18,
    lineHeight: 24,
    ...typeface.heading,
    textAlign: 'center',
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.controlRadius,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: minimumTouchTarget,
  },
  // One below the other, each over the whole width.
  timeRowStacked: { flexDirection: 'column', alignItems: 'stretch', gap: spacing.xs },
  timeLabel: {
    fontSize: 16,
    lineHeight: 22,
    ...typeface.control,
  },
  timeValue: {
    fontSize: 16,
    lineHeight: 22,
    textAlign: 'right',
    maxWidth: '65%',
  },
  timeValueStacked: { textAlign: 'left', maxWidth: '100%' },
  noteRow: {
    gap: spacing.xs,
  },
  noteLabel: {
    fontSize: 14,
    lineHeight: 20,
    ...typeface.control,
  },
  noteValue: {
    fontSize: 15,
    lineHeight: 22,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: minimumTouchTarget,
    textAlignVertical: 'top',
  },
  footer: {
    gap: spacing.xs,
    marginTop: spacing.md,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  actionsStacked: { flexDirection: 'column' },
  // Side by side the two share the row; alone in a column a share of the height
  // would cut the words.
  actionShare: { flex: 1 },
  actionButton: {
    minHeight: minimumTouchTarget,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderRadius: radii.controlRadius,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionText: {
    fontSize: 16,
    lineHeight: 22,
    textAlign: 'center',
    ...typeface.controlStrong,
  },
});
