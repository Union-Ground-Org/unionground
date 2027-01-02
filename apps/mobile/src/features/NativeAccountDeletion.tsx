import { useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { TextInput } from '../components/Text';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { SupportLink } from '../components/SupportLink';
import { Body, Card, Heading } from '../components/ui';
import { HomeAccountButton as Button } from './HomeAccountButton';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import { accountDeletionWasRefused } from '../../../../src/lib/accountLifecycleApi';
import { useNativeUi } from '../lib/useNativeUi';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

export function NativeAccountDeletion() {
  const { mode, sampleHat, session, deleteAccount, signOut, signOutBusy } = useApp();
  // The saved member language (#8303). The phrase to type stays DELETE MY ACCOUNT.
  const { t, language } = useNativeUi();
  const theme = useTheme();
  const reveal = useKeyboardRevealBlocks()('delete-account', { dock: true });
  const [confirming, setConfirming] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkingAccount, setCheckingAccount] = useState(false);
  const submitted = useRef(false);
  const [issue, setIssue] = useState<DeletionIssue | null>(null);
  if (mode !== 'authenticated' || sampleHat) return null;
  // BUG-UG-ACCOUNT-DELETION-REQUIRES-TWO-STEP-20261016: without a
  // TOTP factor (the one type the app can challenge) the member confirms with
  // their password instead.
  const passwordReauth = !(session?.user?.factors ?? []).some((factor) => factor.status === 'verified' && factor.factor_type === 'totp');

  async function submit() {
    if (submitted.current || confirmation !== 'DELETE MY ACCOUNT' || signOutBusy) return;
    submitted.current = true;
    setBusy(true);
    setIssue(null);
    try { await deleteAccount(confirmation, passwordReauth && password ? password : undefined); }
    catch (error) {
      const code = error instanceof Error ? error.message : '';
      // Only the server's own refusal says that the account stays.
      const refused = accountDeletionWasRefused(code);
      setIssue(!refused ? 'indeterminate'
        : code === 'account-lifecycle-unavailable' ? 'unavailable' : code === 'deletion-in-progress' ? 'in-progress'
          : code === 'not-permitted' || code === 'reauth-failed' || code === 'try-later' ? code : 'failed');
      if (code === 'reauth-failed') setPassword('');
      // An uncertain outcome must never be submitted a second time.
      submitted.current = !refused;
    } finally { setBusy(false); }
  }
  const restriction = signOutBusy ? t('Signing out…') : undefined;
  const failureNotice = issue ? <Body accessibilityRole="alert">{issue === 'indeterminate'
    ? t('We could not confirm whether deletion finished. Do not submit it again. Sign out, then try signing in to check your account, or use Help and support below.')
    : t(deletionIssueCopy(issue, passwordReauth))}</Body> : null;
  return <Card>
    <Heading level={2}>{t("Delete your account")}</Heading>
    <Body>{t("This permanently deletes your Union Ground account, profile, private issues, the forms you filed, the direct messages you wrote as a worker with the replies in those conversations, and account capabilities.")}</Body>
    <Body>{t("If a preservation order covers a conversation, it stays without your name.")}</Body>
    <Body>{t("Records made for the campaign stay with the campaign. Your name is removed from your posts in campaign threads. It stays on issues you handled for other workers and in their history, on issue forms you were asked to co-sign, with your email, and on votes that name you, such as nominations or a vote on removing an officer. It can also stay in notifications other workers received and in what other people wrote.")}</Body>
    <Body>{t("Direct messages you sent as a committee member, officer or staff member stay in the union's record, except the text of scheduled ones.")}</Body>
    <Body>{t("We may tell the committee and your campaign's leaders, such as its campaign chair, campaign lead and Admin, by name, that you deleted your account. Your name leaves that notice after 30 days.")}</Body>
    <Body>{t("Your campaign's monthly total of workers who left may include your departure, without your name.")}</Body>
    <Body muted>{passwordReauth ? t("For security, enter your password to confirm it's you. This cannot be undone.") : t('Recent two-step verification is required. This cannot be undone.')}</Body>
    {!confirming ? <Button label={t("Delete my account")} variant="destructive" disabled={signOutBusy} disabledReason={restriction} onPress={() => setConfirming(true)} /> : <View {...reveal.block} style={styles.confirmation}>
      {passwordReauth ? <TextInput {...reveal.fieldFor('password')} accessibilityLabel={t("Your password")} placeholder={t("Your password")} value={password} onChangeText={setPassword}
        secureTextEntry autoCapitalize="none" autoCorrect={false} textContentType="password" autoComplete="current-password"
        editable={!busy && issue !== 'indeterminate'} maxLength={256} selectionColor={theme.primary} keyboardAppearance={theme.appearance}
        placeholderTextColor={theme.quietForeground}
        style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} /> : null}
      <Body>{t("Type DELETE MY ACCOUNT to confirm.")}</Body>
      <TextInput {...reveal.fieldFor('confirmation')} accessibilityLabel={t("Type DELETE MY ACCOUNT to confirm")} value={confirmation} onChangeText={setConfirmation}
        autoCapitalize="characters" autoCorrect={false} editable={!busy && issue !== 'indeterminate'}
        maxLength={32} selectionColor={theme.primary} keyboardAppearance={theme.appearance}
        style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
      {reveal.docked ? null : failureNotice}
      {issue === 'indeterminate' ? <SupportLink language={language} /> : null}
      <ActionsWithDock reveal={reveal} notice={failureNotice} style={styles.confirmation}>
        <Button label={busy ? t('Deleting account…') : t('Permanently delete my account')} variant="danger" busy={busy}
          disabled={busy || signOutBusy || issue === 'indeterminate' || confirmation !== 'DELETE MY ACCOUNT'} onPress={() => { void submit(); }}
          disabledReason={issue === 'indeterminate' ? t('Sign out to check your account. Do not submit again.')
            : restriction ?? (confirmation !== 'DELETE MY ACCOUNT' ? t('Type DELETE MY ACCOUNT to confirm.') : undefined)} />
        {issue === 'indeterminate' ? <Button label={t("Sign out to check account")} variant="secondary"
          busy={checkingAccount} disabled={signOutBusy} disabledReason={t('Signing out…')} onPress={() => {
            setCheckingAccount(true);
            void signOut().finally(() => setCheckingAccount(false));
          }} />
          : <Button label={t("Cancel")} variant="quiet" disabled={busy} disabledReason={t('Deleting account…')} onPress={() => { setConfirming(false); setConfirmation(''); setIssue(null); }} />}
      </ActionsWithDock>
    </View>}
  </Card>;
}

type DeletionIssue = 'failed' | 'in-progress' | 'indeterminate' | 'unavailable' | 'not-permitted' | 'reauth-failed' | 'try-later';

export function deletionIssueCopy(issue: Exclude<DeletionIssue, 'indeterminate'>, passwordReauth: boolean): NativeUiKey {
  if (issue === 'reauth-failed') return 'That password didn\'t match. Check it and try again.';
  if (issue === 'unavailable') return 'Your account was not deleted because Union Ground could not be reached. Try again.';
  if (issue === 'in-progress') return 'A request to delete your account is already in progress. Wait about 10 minutes, then try again.';
  if (issue === 'try-later') return 'Too many password attempts. Wait up to an hour and try again.';
  if (issue === 'not-permitted') return passwordReauth
    ? 'We couldn\'t confirm it\'s you. Enter your password and try again.'
    : 'We couldn\'t confirm a recent two-step verification. Sign out, sign in again with your two-step code, then delete your account within 10 minutes.';
  return 'Your account was not deleted. Try again when your connection is available.';
}

const styles = StyleSheet.create({
  confirmation: { gap: spacing.md },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16 },
});
