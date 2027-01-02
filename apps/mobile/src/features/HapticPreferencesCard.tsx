import { ReasonedPressable } from '../components/ReasonedPressable';
import { button } from '../theme/buttonSystem';
import { useNativeUi } from "../lib/useNativeUi";
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Text } from '../components/Text';

import { Body, Card, Heading } from '../components/ui';
import { getHapticPreferenceState, initializeHapticPreference, saveHapticPreference, subscribeHapticPreference, type HapticPreference } from '../services/hapticPreference';
import { haptics } from '../services/haptics';
import { useSaveRefusal } from '../lib/useSaveRefusal';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

import { typeface } from '../theme/typeface';
const choices: { value: HapticPreference; label: string; body: string }[] = [
  { value: 'system', label: 'System / default', body: 'Standard feedback, subject to your phone’s settings.' },
  { value: 'subtle', label: 'Subtle', body: 'Gentle selection feedback for actions and confirmations.' },
  { value: 'off', label: 'Off', body: 'No app haptic feedback.' },
];

export function HapticPreferencesCard() {
  const { t, catalogLabel } = useNativeUi();
  const theme = useTheme();
  const state = useSyncExternalStore(subscribeHapticPreference, getHapticPreferenceState, getHapticPreferenceState);
  const beginSave = useSaveRefusal();
  const saveFailure = t("This choice is active for this session but could not be saved. Select it again to retry before closing the app.");
  const [tested, setTested] = useState(false);
  const [saved, setSaved] = useState(false);
  const testDisabled = !state.ready || state.saving || state.preference === 'off';
  const testReason = !testDisabled ? undefined
    : state.saving ? t('Saving your feedback setting…')
    : state.loading ? t('Loading your saved choice…')
    : !state.ready
    ? t('Choose a feedback setting to try again.')
    : t('Select System or Subtle to test feedback.');
  const statusLine = state.saving ? t("Saving…") : saved && !state.error ? t("Choice saved on this phone.") : '';
  useEffect(() => { void initializeHapticPreference(); }, []);

  async function choose(value: HapticPreference) {
    if (state.saving || (state.ready && value === state.preference && !state.error)) return;
    const announceRefusal = beginSave();
    setTested(false);
    setSaved(false);
    const changed = !state.ready || value !== state.preference;
    try {
      await saveHapticPreference(value);
      setSaved(true);
      if (changed) void haptics.select();
    } catch {
      if (getHapticPreferenceState().error === 'save') announceRefusal(saveFailure);
    }
  }

  return (
    <Card>
      <Heading level={2}>{t("Haptic feedback")}</Heading>
      <Body muted>{t("Choose how this app feels on this phone. Your choice applies to every account on this phone.")}</Body>
      <View accessibilityRole="radiogroup" accessibilityLabel={t("Haptic feedback")} style={styles.choices}>
        {choices.map(({ value, label, body }) => {
          const selected = state.ready && state.preference === value;
          const disabled = state.loading || state.saving;
          return (
            <ReasonedPressable
              key={value}
              accessibilityRole="radio"
              accessibilityLabel={catalogLabel(label)}
              accessibilityHint={catalogLabel(body)}
              accessibilityState={{ checked: selected, selected, disabled, busy: state.saving && selected }}
              disabled={disabled} disabledReason={state.loading ? t('Loading your saved choice…') : t('Saving…')} reasonShown
              onPress={() => { void choose(value); }}
              style={({ pressed }) => [styles.choice, { backgroundColor: selected || pressed ? theme.secondary : theme.card, borderColor: selected ? theme.ring : theme.border }]}
            >
              <Text style={[styles.label, { color: selected ? theme.secondaryForeground : theme.cardForeground }]}>{selected ? '✓ ' : ''}{catalogLabel(label)}</Text>
              <Text style={{ color: selected ? theme.secondaryForeground : theme.mutedForeground }}>{catalogLabel(body)}</Text>
            </ReasonedPressable>
          );
        })}
      </View>
      {state.loading ? <Body muted>{t("Loading your saved choice…")}</Body> : null}
      {/* Record 12862 (ios-advisor-136): the live line stays mounted for its
          announcement, but takes no space while it has nothing to say, so the
          test button sits one gap under the choices. */}
      <Text accessibilityLiveRegion="polite" style={[{ color: theme.mutedForeground }, statusLine ? null : styles.silentStatus]}>
        {statusLine}
      </Text>
      {state.error ? <Text accessibilityRole="alert" style={{ color: theme.destructive }}>
        {state.error === 'load'
          ? t("Your saved choice could not be read. Feedback is paused. Choose a setting to try saving it again.")
          : saveFailure}
      </Text> : null}
      <ReasonedPressable
        accessibilityRole="button"
        accessibilityLabel={t("Test haptic feedback")}
        accessibilityHint={testReason ?? t("Try the confirmation feedback for your selected setting.")}
        accessibilityState={{ disabled: testDisabled }}
        disabled={testDisabled} disabledReason={testReason ?? ''} reasonShown
        onPress={() => { void haptics.success(); setTested(true); }}
        style={({ pressed }) => [styles.testButton, testReason
          ? { backgroundColor: button.disabled.fill, borderStyle: button.disabled.edgeStyle, borderColor: button.disabled.edge }
          : { backgroundColor: pressed ? button.secondary.fillPressed : button.secondary.fill, borderStyle: 'solid', borderColor: button.secondary.edge }]}
      >
        <Text style={[styles.label, { color: testReason ? button.disabled.label : button.secondary.label }]}>{t("Test haptic feedback")}</Text>
      </ReasonedPressable>
      {testReason ? <Text style={{ fontSize: 14, color: button.reasonColor }}>{testReason}</Text> : null}
      {tested ? <Body muted>{t("Feedback requested. Only you can confirm whether you felt it.")}</Body> : null}
      {/* #12885: each platform names its own power and feedback settings. */}
      <Body muted>{Platform.OS === 'android'
        ? t("Feedback depends on your phone’s hardware and system settings. On Android, Battery Saver or turning off vibration and haptics in Settings may suppress it.")
        : t("Feedback depends on your phone’s hardware and system settings. On iPhone, Low Power Mode, camera use or dictation may suppress it.")}</Body>
    </Card>
  );
}

const styles = StyleSheet.create({
  choices: { gap: spacing.sm },
  // ios-coordinator-223: an action, so its label centres like every other button.
  testButton: { alignItems: 'center', borderRadius: button.radius, borderWidth: button.edgeWidth, minHeight: button.minHeight, paddingHorizontal: spacing.lg, justifyContent: 'center' },
  // The card's gap still applies before an empty line; it is taken back here.
  silentStatus: { height: 0, marginTop: -spacing.sm, overflow: 'hidden' },
  choice: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, padding: spacing.md, justifyContent: 'center', gap: spacing.xs },
  label: { fontSize: 16, ...typeface.control },
});
