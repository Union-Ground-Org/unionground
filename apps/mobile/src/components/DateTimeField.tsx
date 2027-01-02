import { useEffect, useId, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View, findNodeHandle } from 'react-native';
import { Text } from './Text';
import { Body } from './ui';
import { CompactPickerIsolation, validRect, type PickerInsets, type WindowRect } from './compactPickerIsolation';
import { useAndroidPickerHandler } from '../lib/useAndroidPickerHandler';
import { useNativeUi } from '../lib/useNativeUi';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { zoneDateTime } from '../lib/evidenceTimestamp';
import { mobileScreenFormatter } from '../lib/organizationRegionalFormats';
import { dateTimeChoiceEnds } from '../lib/dateTimeChoice';
import { loadNativeDateTimePicker, type NativePickerEvent } from '../lib/nativeDateTimePicker';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { formatZoneInstant, groupTimeZone } from '../../../../src/lib/zoneTime.js';

// A date and time chosen with the system dialog (#9091 part 3, deadline and
// extension dates). iOS takes both in one picker, which stays open while the
// day, the hour, the minutes and AM or PM are set; Android has no combined
// dialog, so it asks for the date and then the time. mode 'date' (#9091 part
// 4, a case's own deadline, a calendar date) asks for the date only.
const NO_INSETS: PickerInsets = { top: 0, bottom: 0 };

// iPhone's inline picker stays while its clock is set, so a form with two times
// could show two pickers at once. Opening one field closes the other's.
let closeOther: (() => void) | null = null;

export function DateTimeField({ label, value, onChange, minimumDate, disabled = false, mode = 'datetime', timeZone, isolatedPickerInsets, valueLabel }: {
  label: string;
  value: Date | null;
  onChange: (value: Date) => void;
  minimumDate?: Date;
  disabled?: boolean;
  mode?: 'datetime' | 'date';
  timeZone?: string;
  /**
   * #14235 (iOS): the caller's live safe-area insets. Passing them opts the field into the isolated
   * picker (the Steward timer's end-time correction); every other caller keeps the inline picker.
   */
  isolatedPickerInsets?: PickerInsets;
  /** Words shown in place of the value, for a time not yet resolved to one instant (#13641). */
  valueLabel?: string;
}) {
  const { t, locale, language, regionalFormats } = useNativeUi();
  const theme = useTheme();
  const [step, setStep] = useState<null | 'date' | 'time' | 'datetime'>(null);
  const [draft, setDraft] = useState<Date | null>(null);
  // What this opening began with, and what was chosen in it (iPhone's combined picker).
  const opening = useRef<{ at: Date; floor: Date | undefined; chosen: Date | null }>({ at: new Date(), floor: undefined, chosen: null });
  const [unavailable, setUnavailable] = useState(false);
  // Android: a dialog the system closed without an answer comes back on the next press, as a new one.
  const [opened, setOpened] = useState(0);
  const Picker = step ? loadNativeDateTimePicker() : null;
  // #14235 (iOS, opted in): the live picker opens in an isolating Modal at the window rect of an inert
  // slot that keeps today's layout, so a tap that dismisses the popover cannot reach the screen beneath.
  // The slot takes the height of an invisible probe picker mounted with the field (out of the layout
  // flow), because iOS sizes the native picker only after its first layout. A late measurement never
  // acts after an unmount, a newer open, a close or a disable. A press before the probe has a size, or
  // an invalid measurement, shows the field's failure line; the next press retries. No timer.
  const isolate = Platform.OS === 'ios' && isolatedPickerInsets !== undefined;
  const [notReady, setNotReady] = useState(false);
  const announce = useAccessibilityAnnouncementQueue(useId());
  const notReadyText = t('The picker isn’t ready. Tap the field to try again.');
  const showNotReady = () => { setNotReady(true); announce(notReadyText); };
  const boxRef = useRef<View>(null);
  const spacerRef = useRef<View>(null);
  const [rect, setRect] = useState<WindowRect | null>(null);
  const openToken = useRef(0);
  const [probe, setProbe] = useState({ key: 0, height: 0 });
  const probeValue = useRef(new Date());
  const ProbePicker = isolate ? loadNativeDateTimePicker() : null;
  // A layout from a probe a press has since replaced (an older key) never sets the current size.
  const onProbeLayout = (key: number, event: { nativeEvent?: { layout?: { width: number; height: number } } }) => {
    const size = event?.nativeEvent?.layout;
    const sizedNow = !!size && Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0;
    const height = sizedNow ? size.height : 0;
    setProbe((p) => (p.key !== key || p.height === height ? p : { ...p, height }));
  };
  const live = useRef({ mounted: true, disabled, open: false });
  live.current.disabled = disabled;
  live.current.open = step !== null;
  useEffect(() => { const state = live.current; state.mounted = true; return () => { state.mounted = false; }; }, []);
  const close = () => { openToken.current += 1; setRect(null); setStep(null); };
  // A save locks the form: the inline picker goes, so nothing changes under it.
  useEffect(() => { if (disabled && !isolate) setStep(null); }, [disabled, isolate]);
  // The form took the choice back (Remove the reminder, a saved and emptied form): its picker goes with it.
  const empty = value === null;
  useEffect(() => { if (empty && opening.current.chosen) { opening.current.chosen = null; setRect(null); setStep(null); } }, [empty]);
  const closeInline = useRef(() => setStep(null)).current;
  useEffect(() => () => { if (closeOther === closeInline) closeOther = null; }, [closeInline]);
  const restoreFocus = () => {
    const node = findNodeHandle(boxRef.current);
    if (node) AccessibilityInfo.setAccessibilityFocus(node);
  };
  const measureSpacer = () => {
    const token = openToken.current;
    const spacer: { measureInWindow?: (done: (x: number, y: number, width: number, height: number) => void) => void } | null = spacerRef.current;
    if (!spacer?.measureInWindow) { close(); showNotReady(); return; }
    spacer.measureInWindow((x, y, width, height) => {
      const state = live.current;
      if (!state.mounted || token !== openToken.current || !state.open) return;
      if (state.disabled) { close(); return; }
      const next = { x, y, width, height };
      if (validRect(next)) setRect(next); else { close(); showNotReady(); }
    });
  };

  function open() {
    if (disabled) return;
    // The inline picker stays while a time is set, so the field that opened it closes it.
    if (!isolate && step === 'datetime') { close(); return; }
    if (!loadNativeDateTimePicker()) {
      setUnavailable(true);
      return;
    }
    if (isolate && probe.height <= 0) {
      // Not sized yet: retry the native sizing from this press. Nothing opens later from it.
      openToken.current += 1;
      setRect(null);
      setStep(null);
      setProbe((p) => ({ key: p.key + 1, height: 0 }));
      showNotReady();
      return;
    }
    if (!isolate) {
      if (closeOther !== closeInline) closeOther?.();
      closeOther = closeInline;
    }
    setNotReady(false);
    setOpened((count) => count + 1);
    const at = value ?? minimumDate ?? new Date();
    opening.current = { at, floor: minimumDate, chosen: null };
    setDraft(at);
    const reopening = isolate && step !== null;
    openToken.current += 1;
    setRect(null);
    if (reopening) measureSpacer();
    setStep(mode === 'date' || Platform.OS === 'android' ? 'date' : 'datetime');
  }

  function picked(event: NativePickerEvent, generation: number) {
    // An isolated picker's event acts only for the open that rendered it, while the field is mounted
    // and enabled (ledger 1770). A late event from a closed or earlier open, or after an unmount,
    // changes nothing; close() retires the open at once, so a repeat from the same open does too. One
    // that arrives after a disable closes the layer and changes nothing.
    if (isolate) {
      const state = live.current;
      if (!state.mounted || !state.open || generation !== openToken.current) return;
      if (state.disabled) { close(); return; }
    }
    const timestamp = event.nativeEvent?.timestamp;
    if (event.type === 'dismissed' || timestamp == null) {
      if (step !== 'datetime' || dateTimeChoiceEnds(opening.current.at, opening.current.chosen, timeZone)) close();
      return;
    }
    const chosen = new Date(timestamp);
    if (step === 'date' && mode === 'datetime') {
      // Android returns the chosen day with the original clock in the
      // picker's zone. Rebuilding it in the device zone can shift the day.
      setDraft(chosen);
      setStep('time');
      return;
    }
    if (step === 'datetime') {
      // One turn of the hour wheel is not the whole choice. Closing here left
      // the minutes and AM or PM as they were, with nothing said.
      if (opening.current.chosen?.getTime() === timestamp) return;
      opening.current.chosen = chosen;
      setDraft(chosen);
      onChange(chosen);
      return;
    }
    close();
    onChange(chosen);
  }

  // The open this render shows; a picker rendered now reports its events for that open only.
  const generation = openToken.current;
  const onPicked = useAndroidPickerHandler((event: NativePickerEvent) => picked(event, generation), opened);
  // Keep legacy deadline formatting unless the caller supplies a group clock.
  const shown = valueLabel ? valueLabel : !value ? (mode === 'date' ? t('Choose a date') : t('Choose date and time'))
    // A calendar date reads as the day the person picked, with no time.
    : mode === 'date' ? mobileScreenFormatter(locale, { month: 'short', day: 'numeric', year: 'numeric' }, regionalFormats).format(value)
      : timeZone ? formatZoneInstant(value.toISOString(), language, timeZone, regionalFormats) ?? t('Time unavailable')
        : zoneDateTime(value.toISOString(), String(groupTimeZone(null)), locale, regionalFormats) ?? t('Time unavailable');
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: theme.foreground }]}>{label}</Text>
      {/* #12809 (ios-coordinator-147): an outlined field like the text fields
          beside it, the chosen value inside and a quiet prompt when empty. */}
      {/* blocked-control: locked only while its form saves or holds an unconfirmed write, which the form's notice explains */}
      <Pressable
        ref={boxRef}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${shown}`}
        accessibilityHint={disabled ? undefined : t('Opens the date picker')}
        accessibilityState={{ disabled, expanded: Platform.OS === 'ios' && !isolate ? step !== null : undefined }}
        disabled={disabled}
        onPress={open}
        style={({ pressed }) => [styles.box, { backgroundColor: theme.input, borderColor: theme.border, opacity: pressed ? 0.82 : 1 }]}
      >
        <Text style={[styles.value, { color: disabled ? theme.mutedForeground : value ? theme.foreground : theme.quietForeground }]}>{shown}</Text>
      </Pressable>
      {unavailable ? <Body style={{ color: theme.destructive }}>{t('This build cannot open the system date picker. Try again after reinstalling the app.')}</Body> : null}
      {isolate && notReady ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{notReadyText}</Body> : null}
      {step && Picker && !isolate ? (
        <Picker key={Platform.OS === 'android' ? opened : 0} value={draft ?? new Date()} mode={step} timeZoneName={timeZone} minimumDate={step === 'datetime' ? opening.current.floor : minimumDate} display="default" locale={locale} accentColor={theme.primary} onChange={onPicked} />
      ) : null}
      {step && Picker && isolate ? (
        // In-flow placeholder of the probed picker height: keeps today's layout and gives the window rect.
        <View ref={spacerRef} testID="compact-picker-spacer" onLayout={measureSpacer} pointerEvents="none" accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants" style={{ height: probe.height }} />
      ) : null}
      {isolate ? (
        <CompactPickerIsolation rect={step && Picker ? rect : null} insets={isolatedPickerInsets ?? NO_INSETS} onBackdrop={close} onClosed={restoreFocus}>
          {step && Picker ? <Picker value={draft ?? new Date()} mode={step} timeZoneName={timeZone} minimumDate={step === 'datetime' ? opening.current.floor : minimumDate} display="default" locale={locale} accentColor={theme.primary} onChange={onPicked} /> : null}
        </CompactPickerIsolation>
      ) : null}
      {ProbePicker ? (
        // Inert probe: invisible, untouchable, hidden from assistive tech, out of the layout flow.
        <View key={probe.key} testID="compact-picker-probe" onLayout={(event: Parameters<typeof onProbeLayout>[1]) => onProbeLayout(probe.key, event)} pointerEvents="none" accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', top: 0, left: 0, opacity: 0 }}>
          <ProbePicker value={draft ?? value ?? minimumDate ?? probeValue.current} mode={mode === 'date' ? 'date' : 'datetime'} timeZoneName={timeZone} minimumDate={minimumDate} display="default" locale={locale} onChange={() => {}} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.sm },
  label: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  box: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, justifyContent: 'center' },
  value: { fontSize: 16, lineHeight: 22 },
});
