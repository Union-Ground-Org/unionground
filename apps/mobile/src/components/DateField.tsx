import { useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Text } from './Text';
import { fitScale } from '../lib/numberFlow';
import { useAndroidPickerHandler } from '../lib/useAndroidPickerHandler';
import { useNativeUi } from '../lib/useNativeUi';
import { deviceCalendarDay } from '../lib/evidenceTimestamp';
import { mobileScreenFormatter } from '../lib/organizationRegionalFormats';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';
import { typeface } from '../theme/typeface';

// UX-UNIONGROUND-AUDIT-APPS-CONTROL-UNCLEAR-OR-DEAD-20261207 (#12816,
// ios-member-117, ios-steward-193): dates were typed as "YYYY-MM-DD" text.
// DateField shows the chosen day in the reader's own format and opens the
// system date picker the app already ships (as ReminderPicker does). The value
// a screen reads and writes is still an ISO calendar day ("2026-06-01"), so
// validation and saving are unchanged.
//
// The picker module loads through a plain require at first use, as in
// ReminderPicker: Metro bundles it the same way, while vitest cannot parse the
// package's Flow source. A build or test without it gets the screen's own
// typed field (`fallback`) and its existing validation copy.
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

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/u;

/** The phone's local calendar day of `date`, as YYYY-MM-DD. */
export function isoCalendarDay(date: Date): string {
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local noon of an ISO calendar day (noon, so no zone shift moves the day), or null. */
export function calendarDayDate(value: string | undefined): Date | null {
  const match = typeof value === 'string' ? ISO_DAY.exec(value.trim()) : null;
  if (!match) return null;
  const day = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  return isoCalendarDay(day) === value?.trim() ? day : null;
}

/**
 * iPhone's month calendar takes its own width, which grows with the text size and ignores the room it
 * is given: at the largest text it crossed its card's edge, in Spanish with the next month's arrow
 * (#14672). It is drawn whole at the scale that fits, never larger, and the page keeps the height it
 * then has. Until both widths are known it stands at its own size.
 */
function FittedCalendar({ children }: { children: (onLayout: (event: LayoutChangeEvent) => void) => ReactNode }) {
  const [room, setRoom] = useState(0);
  const [own, setOwn] = useState({ width: 0, height: 0 });
  const scale = fitScale(room, own.width);
  const fitted = scale < 1;
  return (
    <View testID="date-field-calendar" onLayout={(event) => setRoom(event.nativeEvent.layout.width)} style={fitted ? { height: own.height * scale } : null}>
      <View style={fitted ? { width: own.width, transform: [{ scale }], transformOrigin: 'top left' } : null}>
        {children((event) => {
          const { width, height } = event.nativeEvent.layout;
          setOwn((last) => (last.width === width && last.height === height ? last : { width, height }));
        })}
      </View>
    </View>
  );
}

export function DateField({ label, title, value, onChange, editable = true, clearable = true, minimumDate, maximumDate, error, fallback }: {
  /** The field's name, read with the chosen day. */
  label: string;
  /** A visible name shown above the field, for screens whose fallback carries its own. */
  title?: string;
  /** An ISO calendar day, or '' when none is chosen. */
  value: string;
  onChange: (value: string) => void;
  /** false when the host offers its own way to clear the date (the task Due sheet's Clear due date). */
  clearable?: boolean;
  editable?: boolean;
  minimumDate?: string;
  maximumDate?: string;
  /** A problem with the value, shown under the field. */
  error?: string | null;
  /** The typed field used when this build cannot open the system date picker. */
  fallback: ReactNode;
}) {
  const theme = useTheme();
  const { t, locale } = useNativeUi();
  const [open, setOpen] = useState(false);
  // The day an empty field opens on, read once for each opening: a value that moves resets Android's open calendar.
  const [openedOn, setOpenedOn] = useState(() => new Date());
  // Android: every press opens a dialog of its own, so a quick second press does not close the calendar again.
  const [opening, setOpening] = useState(0);
  const pick = useAndroidPickerHandler((event: unknown) => {
    const native = event as { type?: string; nativeEvent?: { timestamp?: number } } | undefined;
    const timestamp = native?.type === 'dismissed' ? undefined : native?.nativeEvent?.timestamp;
    if (Platform.OS === 'android' || timestamp) setOpen(false);
    if (!timestamp) return;
    onChange(isoCalendarDay(new Date(timestamp)));
  }, opening);
  const module = loadDateTimePicker();
  if (!module) return <>{fallback}</>;
  const DateTimePicker = module.default;
  const chosen = calendarDayDate(value);
  // A typed value the picker cannot read is shown as written, so nothing is hidden.
  const shown = chosen ? deviceCalendarDay(value, locale, { dateOnly: true }) ?? value : value.trim() || null;
  const lower = calendarDayDate(minimumDate) ?? undefined;
  const upper = calendarDayDate(maximumDate) ?? undefined;
  // An empty field opens on today, or on the end of its range nearest to today. It used to open
  // on the earliest day allowed: January 2000 for a settlement, January 2026 for the hours log.
  const inRange = (day: Date) => (lower && day < lower ? lower : upper && day > upper ? upper : day);
  const start = inRange(openedOn);
  // The calendar marks the nearest day it allows, also when the day chosen before lies outside.
  const marked = inRange(chosen ?? openedOn);
  // iPhone's calendar reports only a change, so a tap on the day it marks says nothing. When the
  // field does not hold that day (it is empty, or its day is outside the range), a button under the
  // calendar takes it. Android's calendar has its own OK. Seen on an iPhone 15 Plus, December 31, 2026.
  const offersMarked = Platform.OS === 'ios' && (!chosen || isoCalendarDay(marked) !== isoCalendarDay(chosen));
  const calendar = (onLayout?: (event: LayoutChangeEvent) => void) => (
    <DateTimePicker
      key={Platform.OS === 'android' ? opening : 0}
      testID="date-field-picker"
      locale={locale}
      value={chosen ?? start}
      mode="date"
      display={Platform.OS === 'ios' ? 'inline' : 'default'}
      // The calendar's chosen day and arrows take the app's colour, not the system blue.
      accentColor={theme.primary}
      themeVariant={theme.appearance}
      minimumDate={lower}
      maximumDate={upper}
      onChange={pick}
      {...(onLayout ? { onLayout } : {})}
    />
  );
  const valueText = <Text style={[styles.value, { color: shown ? theme.foreground : theme.quietForeground }]}>{shown ?? t('Choose a date')}</Text>;
  return (
    <View style={styles.stack}>
      {title ? <Text style={[styles.title, { color: theme.foreground }]}>{title}</Text> : null}
      {editable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${shown ?? t('not selected')}`}
          accessibilityHint={t('Opens the date picker')}
          accessibilityState={{ expanded: Platform.OS === 'ios' ? open : undefined }}
          onPress={() => { setOpenedOn(new Date()); setOpening((count) => count + 1); setOpen((current) => Platform.OS === 'android' || !current); }}
          style={[styles.field, { backgroundColor: theme.input, borderColor: theme.border }]}
        >
          {valueText}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={`${label}: ${shown ?? t('not selected')}`} style={[styles.field, { borderColor: theme.border }]}>
          {valueText}
        </View>
      )}
      {/* Android's calendar is a window of its own and takes no room here. */}
      {open && editable ? Platform.OS === 'ios' ? <FittedCalendar>{calendar}</FittedCalendar> : calendar() : null}
      {open && editable && offersMarked ? (
        <Pressable accessibilityRole="button" onPress={() => { setOpen(false); onChange(isoCalendarDay(marked)); }}
          style={({ pressed }) => [styles.take, { backgroundColor: theme.primary, opacity: pressed ? 0.82 : 1 }]}>
          <Text style={[styles.takeText, { color: theme.primaryForeground }]}>
            {t('Use {day}', { day: mobileScreenFormatter(locale, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(marked) })}
          </Text>
        </Pressable>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={[styles.value, { color: theme.destructive }]}>{error}</Text> : null}
      {editable && clearable && value.trim() ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${t('Clear date')}, ${label}`} onPress={() => { setOpen(false); onChange(''); }} style={styles.clear}>
          <Text style={[styles.clearText, { color: theme.primary }]}>{t('Clear date')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.xs },
  title: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  field: {
    minHeight: minimumTouchTarget,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    justifyContent: 'center',
  },
  value: { fontSize: 16, lineHeight: 22 },
  take: { minHeight: minimumTouchTarget, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, justifyContent: 'center', alignItems: 'center' },
  takeText: { fontSize: 16, lineHeight: 22, textAlign: 'center', ...typeface.controlStrong },
  clear: { minHeight: minimumTouchTarget, justifyContent: 'center', alignSelf: 'flex-start' },
  clearText: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
});
