import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, TextInput } from '../components/Text';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { NEW_PASSWORD_MIN, NEW_PASSWORD_MAX, NEW_PASSWORD_RULE, NEW_PASSWORD_TOO_LONG, NEW_PASSWORD_TOO_SHORT,
  newPasswordLengthIssue } from '../../../../src/lib/passwordPolicy.js';
import { Body, Card, Heading } from '../components/ui';
import { HomeAccountButton as Button } from './HomeAccountButton';
import { useNativeUi } from '../lib/useNativeUi';
import { sayableRefusal } from '../lib/nativeUiCopy';
import { useOutcomeAnnouncement } from '../lib/outcomeAnnouncement';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

import { typeface } from '../theme/typeface';
export function PasswordChangeCard() {
  const { updatePassword, mode, sessionRestricted } = useApp();
  const { t, language, catalogLabel } = useNativeUi();
  const passwordRule = NEW_PASSWORD_RULE[language];
  const theme = useTheme();
  const reveal = useKeyboardRevealBlocks()('change-password', { dock: true });
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [outcome, setOutcome] = useState<{ failed: boolean; text: string; said: string; press: number } | null>(null);
  const presses = useRef(0);
  // #15979: said once for each press on both phones, and only while the card is
  // drawn: a change of password makes the app check the same account again.
  useOutcomeAnnouncement(mode === 'authenticated' && !sessionRestricted && outcome ? outcome.said : null, `press:${outcome?.press}`);
  const requestState = useRef<'idle' | 'busy' | 'success'>('idle');
  const locked = busy || outcome?.failed === false;
  // #9458 (M2-1), the phone twin of #9448: the new-password field says as it is
  // typed when the length rule is missed, in the web's words, and a press on the
  // unavailable Change password names the first unmet rule, in field order.
  const lengthIssue = newPasswordLengthIssue(newPassword);
  const lengthReason = lengthIssue ? (lengthIssue === 'short' ? NEW_PASSWORD_TOO_SHORT : NEW_PASSWORD_TOO_LONG)[language]
    .replace('{count}', String(newPassword.length)) : '';
  const changeReason = !currentPassword ? t('Enter your current password to change it.')
    : !newPassword ? passwordRule : lengthReason || (confirmPassword !== newPassword ? t('The passwords do not match.') : '');

  async function submit() {
    if (requestState.current !== 'idle') return;
    const press = ++presses.current;
    const settle = (failed: boolean, text: string, said = text) => { setOutcome({ failed, text, said, press }); };
    if (newPassword !== confirmPassword) {
      settle(true, t('The passwords do not match.'));
      return;
    }
    requestState.current = 'busy';
    setBusy(true);
    setOutcome(null);
    try {
      await updatePassword(newPassword, currentPassword);
      setNewPassword(''); setConfirmPassword('');
      requestState.current = 'success';
      setShown({});
      settle(false, t('Your password was changed.'));
    } catch (error) {
      requestState.current = 'idle';
      // The helper throws app-owned English sentences; show them in the
      // member's language. The length rule is thrown in English too.
      // A server's own words are drawn, never said.
      const reason = error instanceof Error ? error.message : 'Your password change could not be confirmed. Try again.';
      if (reason === NEW_PASSWORD_RULE.en) settle(true, passwordRule);
      else settle(true, catalogLabel(reason), sayableRefusal(language, reason, 'Your password change could not be confirmed. Try again.'));
    } finally {
      setCurrentPassword('');
      setBusy(false);
    }
  }

  // USER_UPDATED revalidates the same account through mode=booting. Hide the
  // protected controls without unmounting their request guard or outcome.
  if (mode !== 'authenticated' || sessionRestricted) return null;

  const failureNotice = outcome?.failed ? <View>
    <Body style={{ color: theme.destructive }}>{outcome.text}</Body>
  </View> : null;
  return <Card><View {...reveal.block} style={styles.field}>
    <Heading level={3}>{t("Change password")}</Heading>
    {/* #12809 (ios-steward-245, android-steward-088, android-member-304): the
        length rule is stated once, under New password; each field can show
        what was typed; Confirm says when it matches. */}
    <Body muted>{t("Union Ground never sends this value to analytics or application logs.")}</Body>
    {[
      { label: t('Current password'), value: currentPassword, change: setCurrentPassword, current: true },
      { label: t('New password'), value: newPassword, change: setNewPassword, current: false, reason: lengthReason, rule: true },
      { label: t('Confirm new password'), value: confirmPassword, change: setConfirmPassword, current: false, match: true },
    ].map(field => <View key={field.label} style={styles.field}>
      <Text style={[styles.label, { color: theme.foreground }]}>{field.label}</Text>
      <View style={[styles.box, { backgroundColor: theme.input, borderColor: theme.border }]}>
      <TextInput accessibilityLabel={field.label} accessibilityHint={field.current ? undefined : field.reason ? `${field.reason} ${passwordRule}` : passwordRule}
        {...reveal.fieldFor(field.label)}
        autoCapitalize="none" autoComplete={field.current ? 'current-password' : 'new-password'} autoCorrect={false}
        secureTextEntry={!shown[field.label]} editable={!locked} maxLength={field.current ? undefined : NEW_PASSWORD_MAX}
        keyboardAppearance={theme.appearance} selectionColor={theme.primary} value={field.value}
        // A failure (a mismatch or a refusal) describes what was typed; it
        // clears as soon as the member edits a field.
        onChangeText={(value) => { field.change(value); if (outcome?.failed) setOutcome(null); }}
        style={[styles.input, { color: theme.foreground }]} />
      <Pressable accessibilityRole="button" accessibilityLabel={`${t(shown[field.label] ? 'Hide password' : 'Show password')}, ${field.label}`}
        onPress={() => setShown((current) => ({ ...current, [field.label]: !current[field.label] }))} style={styles.eye}>
        <Ionicons name={shown[field.label] ? 'eye-off-outline' : 'eye-outline'} size={22} color={theme.mutedForeground} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      </Pressable>
      </View>
      {field.reason ? <Body style={{ color: theme.destructive }}>{field.reason}</Body> : null}
      {field.rule && !field.reason ? <Body muted>{passwordRule}</Body> : null}
      {field.match ? <View nativeID="password-match" accessibilityLiveRegion="polite">{confirmPassword && newPassword ? (confirmPassword === newPassword
        ? <Body muted>{t('The passwords match.')}</Body>
        : confirmPassword.length >= newPassword.length ? <Body style={{ color: theme.destructive }}>{t('The passwords do not match.')}</Body> : null) : null}</View> : null}
    </View>)}
    <ActionsWithDock reveal={reveal} notice={failureNotice}>
      <Button label={busy ? t('Changing…') : t('Change password')}
        disabled={locked || !currentPassword || newPassword.length < NEW_PASSWORD_MIN || confirmPassword.length < NEW_PASSWORD_MIN}
        busy={busy} disabledReason={locked ? t('Dismiss the confirmation to change your password again.') : changeReason}
        onPress={() => { void submit(); }} />
    </ActionsWithDock>
    {reveal.docked ? null : failureNotice}
    {outcome?.failed === false && <View>
      <Body>{outcome.text}</Body>
      <Button label={t("Dismiss")} variant="secondary" onPress={() => { requestState.current = 'idle'; setShown({}); setOutcome(null); }} />
    </View>}
  </View></Card>;
}

const styles = StyleSheet.create({
  field: { gap: spacing.sm },
  label: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  box: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radii.md },
  input: { flex: 1, minHeight: minimumTouchTarget, paddingHorizontal: spacing.md, fontSize: 16, lineHeight: 22 },
  eye: { minWidth: minimumTouchTarget, minHeight: minimumTouchTarget, alignItems: 'center', justifyContent: 'center' },
});
