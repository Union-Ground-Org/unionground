import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { Button } from '../components/ui';
import { useNativeUi } from '../lib/useNativeUi';
import { spacing } from '../theme/tokens';

export type EventRsvpAccessibility = { accessibilityRole?: 'button'; accessibilityValue?: { text: string } };

// An upcoming event's Going and Can't go choices, inside the card's RSVP radio
// group (Events, LiveLivedInScreens).
//
// #12805 (ios-coordinator-277): at the default text size each choice keeps an
// equal half of the row, so choosing one never widens it and shoves the other
// aside. BUG-UNIONGROUND-NATIVE-WORDS-BREAK-MID-WORD-AT-LARGEST-TEXT-20261213
// (#14316): a half of a 390 pt phone leaves a label 111 pt, which Spanish
// "Seleccionado" (about 101 pt at 16 pt) fills with no room for the check, so
// at any larger text size it broke between letters. Above the default size the
// two choices stack, each the card's full width and still equal, and fit their
// words beside the check as the other choices do. At the default size and below
// they are drawn exactly as before. While another action on the list is saving,
// a press says why the choice waits, as the closed event's Can't go does.
export function EventRsvpChoices({ rsvp, busy, accessibility, onChoose }: {
  rsvp: 'going' | 'not_going' | null | undefined;
  busy: boolean;
  accessibility: EventRsvpAccessibility;
  onChoose: (status: 'going' | 'not_going') => void;
}) {
  const { t } = useNativeUi();
  const stacked = useWindowDimensions().fontScale > 1;
  const cell = stacked ? null : styles.half;
  return (
    <View style={stacked ? styles.stacked : styles.row}>
      <View style={cell}><Button fitWords={stacked} keepPill={stacked} {...accessibility} label={t(rsvp === 'going' ? 'Going · Selected' : 'Going')} accessibilityLabel={t('Going')} selected={rsvp === 'going'} variant={rsvp === 'going' ? 'primary' : 'secondary'} disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => onChoose('going')} /></View>
      <View style={cell}><Button fitWords={stacked} keepPill={stacked} {...accessibility} label={t(rsvp === 'not_going' ? "Can't go · Selected" : "Can't go")} accessibilityLabel={t("Can't go")} selected={rsvp === 'not_going'} variant="secondary" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => onChoose('not_going')} /></View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  half: { flex: 1, minWidth: 0 },
  stacked: { gap: spacing.sm },
});
