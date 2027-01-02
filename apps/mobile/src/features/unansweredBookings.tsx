import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Button, Notice } from '../components/ui';
import { useNoticeInView } from '../components/useNoticeInView';
import type { AppointmentDuration, AppointmentType } from '../lib/appointmentBooking';
import { defineRetainedSurface } from '../lib/resumeDraftHolder';
import { useUnansweredSends, type UnansweredSend } from '../lib/unansweredSends';
import { useNativeUi } from '../lib/useNativeUi';
import { useApp } from '../state/AppProvider';
import { spacing } from '../theme/tokens';

// Records 16114 and 17130: a booking that was never answered, with the time it
// asked for. It may have been made, so every later Confirm looks for it first,
// also after Cancel and after the page was left.
// Record 17146: Check my booking that does not find it ends the warning, not
// the look: it can still land. `lookedFor` marks that, and `giveBack` that its
// choices are not in the form yet. Cancel then lets it go.
export type AppointmentBookingDraft = { type: AppointmentType | null; duration: AppointmentDuration; stewardId: string | null; place: string };
type SentBooking = AppointmentBookingDraft & { slot: string; lookedFor?: boolean; giveBack?: boolean };
export type UnansweredBooking = UnansweredSend<SentBooking>;
const surface = defineRetainedSurface<readonly UnansweredBooking[]>('appointment-booking-unanswered');

/** The chapter and hat a booking belongs to. */
export function useBookingItem(): string {
  const app = useApp();
  const chapterID = app.chapterMemberships?.find((entry) => entry.selected)?.chapterID ?? app.dashboard?.member.chapterID ?? null;
  return JSON.stringify([chapterID, app.sampleHat ?? app.chosenStaffRole ?? null]);
}

export function useUnansweredBookings() {
  const bookings = useUnansweredSends(surface, useBookingItem(), 'organization');
  return { ...bookings, warned: bookings.unanswered.filter((row) => !row.sent.lookedFor) };
}

/** On My work: nobody should wait for a meeting that does not exist. */
export function UnansweredBookingNotice() {
  const inView = useNoticeInView(useUnansweredBookings().unanswered.at(-1) ?? null);
  const { t } = useNativeUi();
  const router = useRouter();
  if (useUnansweredBookings().warned.length === 0) return null;
  return (
    <View ref={inView} collapsable={false} style={styles.notice}>
      <Notice accessibilityRole="alert">{t('Your last booking is not confirmed, so do not count on it yet. Check it under One-on-ones.')}</Notice>
      <Button label={t('Open one-on-ones')} variant="secondary" onPress={() => router.push('/feature/appointments' as never)} />
    </View>
  );
}

const styles = StyleSheet.create({ notice: { gap: spacing.sm, alignItems: 'flex-start' } });
