import { Ionicons } from '@expo/vector-icons';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../src/components/Text';

import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Body, Button, Heading } from '../src/components/ui';
import { announceForAccessibility } from '../src/lib/announce';
import { useOutcomeAnnouncement } from '../src/lib/outcomeAnnouncement';
import { AUTHENTICATOR_CODE_BLOCKED, cleanAuthenticatorCode, isAuthenticatorCode, withAuthenticatorCodeLength } from '../src/lib/authenticatorCode';
import { mfaChallengeKey } from '../src/lib/mfaChallengeKey';
import { resolveMfaRecoveryApiOrigin } from '../src/lib/portalApiOrigin';
import { MFA_RECOVERY_CODE_BLOCKED, MFA_RECOVERY_CODE_HINT, mfaRecoveryCodeAccepted, mfaRecoveryMessage, redeemMfaRecoveryCode, withRecoveryCodeBounds, type MfaRecoveryOutcome } from '../src/lib/mfaRecovery';
import { sessionUnavailableCopy } from '../src/lib/sessionUnavailableCopy';
import { supportMfaText } from '../src/lib/supportContact';
import { staffTwoStepSettings, TWO_STEP_ACCOUNT_PROTECTION } from '../src/lib/staffTwoStepNotice';
import { nativeQuickActionDestinationPath } from '../src/services/nativeQuickActionRoutes';
import { usePhoneFeatureReleased } from '../src/services/phoneFeatureRelease';
import { MFA_SERVICE_UNAVAILABLE } from '../src/services/authFetch';
import { PASSWORD_SIGN_IN_RATE_LIMITED, PASSWORD_SIGN_IN_UNREACHABLE } from '../src/services/passwordSignIn';
import { localizeSignOutMessage } from '../src/services/signOutFailure';
import { getSupabaseClient } from '../src/services/supabase';
import { useApp, type MfaRecoveryAttempt } from '../src/state/AppProvider';
import { SystemBButtons } from '../src/theme/buttonSystem';
import { useTheme } from '../src/theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../src/theme/tokens';

import { typeface } from '../src/theme/typeface';
import { useBusinessOperation } from '../src/lib/useBusinessWriter';
import { nativeCatalogLabel, nativeUiText } from '../src/lib/nativeUiCopy';
import { deviceLanguage } from '../src/lib/storeDemoCopy';
import { SupportLink } from '../src/components/SupportLink';
const twoStep = staffTwoStepSettings();

// Keyed by the challenge identity so sign-out and every new sign-in start from
// an empty screen (BUG-UG-MOBILE-MFA-CHALLENGE-STALE-STATE-20261001).
export default function MfaChallengeScreen() {
  const { session } = useApp();
  // #15615: the shared Buttons here draw button system B, as on the screens before and after (standards 2.17).
  return <SystemBButtons><MfaChallengeForm key={mfaChallengeKey(session)} /></SystemBButtons>;
}

function MfaChallengeForm() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const scrollContentStyle = [
    styles.scrollContent,
    {
      paddingTop: insets.top + spacing.xl,
      paddingBottom: insets.bottom + spacing.xl,
      paddingLeft: insets.left + spacing.xl,
      paddingRight: insets.right + spacing.xl,
    },
  ];
  // On a wide iPhone or an open Android foldable the form is a centred 460pt column; the safe-area padding
  // stays on the scroll content around it, not inside the column.
  const contentStyle = [styles.content, styles.wideFormColumn];
  const router = useRouter();
  const { forceReverify, quickAction, resume } = useLocalSearchParams<{
    forceReverify?: string | string[];
    quickAction?: string | string[];
    resume?: string | string[];
  }>();
  const {
    mode, memberLanguage, dashboard, privacyCoverLanguage, assuranceUnavailable, assuranceUnavailableReason, signOutBusy, signOutError, verifyMfa, beginMfaRecovery, finishMfaRecovery, confirmMfaRecoveryGlobalSignOut,
    retrySessionAuthentication, signOut,
  } = useApp();
  // Android can leave a working network unvalidated. The account check
  // determines whether its own connection is unavailable.
  const offline = assuranceUnavailableReason === 'offline';
  const language = memberLanguage ?? dashboard?.member?.language ?? privacyCoverLanguage ?? deviceLanguage();
  const t = nativeUiText(language);
  const catalogLabel = (label: string) => nativeCatalogLabel(language, label);
  const [code, setCodeValue] = useState('');
  const [operationKind, setOperationKind] = useState<string | null>(null);
  const busy = operationKind !== null;
  const [runOperation] = useBusinessOperation<string | null>(setOperationKind, null);
  // `source` names a message that is about what was typed, so editing that
  // field retires it (tooling ledger 938): a refused authenticator code, a
  // refused recovery code, and the recovery-code bounds. Messages about the
  // service (offline, too many attempts, unavailable) and recovery results
  // stay until the next attempt.
  type MessageSource = 'recovery-bounds' | 'code-rejected' | 'recovery-rejected';
  const [message, setMessage] = useState<{ text: string; failed: boolean; press: number; source?: MessageSource } | null>(null);
  const presses = useRef(0);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryCode, setRecoveryCodeValue] = useState('');
  const [recovering, setRecovering] = useState(false);
  const recoveryCleanup = useRef<MfaRecoveryAttempt | null>(null);
  // #15979: TalkBack never said a refusal; now it is said once on both phones,
  // where it is drawn: the offline page has no line for it.
  const drawn = !(assuranceUnavailable && offline && recoveryCleanup.current === null);
  useOutcomeAnnouncement(drawn && message?.failed ? message.text : null, `press:${message?.press}`);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const working = busy || recovering;
  // Only the button doing the work shows it; one held meanwhile says what it waits for (standards 2.17).
  const waitReason = t('Wait for the current action to finish.');
  const recoveryCodeBlockedReason = withRecoveryCodeBounds(catalogLabel(MFA_RECOVERY_CODE_BLOCKED));
  // #12991: the offline guides are held until released; no link meanwhile.
  const offlineReleased = usePhoneFeatureReleased('phone_offline_and_low_data');
  const quickActionDestination = nativeQuickActionDestinationPath(
    Array.isArray(quickAction) ? null : quickAction,
  );
  const forceReverificationRequested = (Array.isArray(forceReverify) ? null : forceReverify) === '1';
  const resumeToShareIntake = (Array.isArray(resume) ? null : resume) === 'share-intake';
  const returnDestination = (Array.isArray(resume) ? null : resume) === 'share-intake'
    ? '/share-intake'
    : quickActionDestination ?? '/(tabs)/home';

  function editCode(value: string) {
    if (value !== code) setMessage((shown) => shown?.source === 'code-rejected' ? null : shown);
    setCodeValue(cleanAuthenticatorCode(value));
  }

  function setRecoveryCode(value: string) {
    if (value !== recoveryCode) setMessage((shown) => shown?.source === 'recovery-rejected' ? null : shown);
    setRecoveryCodeValue(value);
    if (mfaRecoveryCodeAccepted(value)) {
      setMessage((current) => current?.source === 'recovery-bounds' ? null : current);
    }
  }

  function report(text: string, failed = true, source?: MessageSource) {
    const translated = catalogLabel(text);
    setMessage({ text: translated, failed, press: ++presses.current, ...(source ? { source } : {}) });
    if (!failed && Platform.OS === 'ios') announceForAccessibility(translated);
  }

  async function submit() {
    if (!isAuthenticatorCode(code)) return;
    await runOperation('verify', async () => {
    setMessage(null);
    try {
      await verifyMfa(code);
      if (!mounted.current) return;
      if (forceReverificationRequested) {
        if (resumeToShareIntake) router.dismissTo('/share-intake');
        else router.replace(returnDestination as never);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : null;
      if (!mounted.current) return;
      if (message === PASSWORD_SIGN_IN_UNREACHABLE || message === PASSWORD_SIGN_IN_RATE_LIMITED || message === MFA_SERVICE_UNAVAILABLE) report(message);
      else report('That code could not be verified. Try the current code from your authenticator app.', true, 'code-rejected');
    }
    });
  }

  // A worker who lost the authenticator redeems a saved one-time code here. The
  // server removes the factor and revokes every session; the local session is
  // then cleared, which returns this screen to sign-in through the usual
  // signed-out path. The recovery is bound to the account at this challenge:
  // its token must be that account's, and only a server-confirmed global
  // logout for it lifts an earlier incomplete Sign out everywhere warning
  // before the local sign-out
  // (SEC-UG-MFA-RECOVERY-GLOBAL-LOGOUT-CLEARS-INCOMPLETE-WARNING-20261020).
  async function recover() {
    if (!mounted.current) return;
    if (!recoveryCleanup.current && !mfaRecoveryCodeAccepted(recoveryCode)) {
      report(recoveryCodeBlockedReason, true, 'recovery-bounds');
      return;
    }
    await runOperation('recover', async () => {
    const client = getSupabaseClient();
    if (!client) {
      report(mfaRecoveryMessage('unavailable'));
      return;
    }
    const attempt = recoveryCleanup.current ?? beginMfaRecovery();
    if (!attempt) { report(mfaRecoveryMessage('unavailable')); return; }
    setRecovering(true);
    setMessage(null);
    try {
      const finishLocalRecovery = async () => {
        recoveryCleanup.current = attempt;
        if (mounted.current) setRecoveryCode('');
        return finishMfaRecovery(attempt);
      };
      const outcome = recoveryCleanup.current
        ? await finishLocalRecovery().then<MfaRecoveryOutcome, MfaRecoveryOutcome>((cleared) => cleared ? 'recovered' : 'cleanup-required', () => 'cleanup-required')
        : await redeemMfaRecoveryCode(recoveryCode, {
        apiOrigin: () => resolveMfaRecoveryApiOrigin(),
        accessToken: async () => {
          const current = (await client.auth.getSession()).data.session;
          if (!current || (attempt && current.user.id !== attempt.userID)) return null;
          return current.access_token;
        },
        confirmGlobalSignOut: () => { if (attempt) confirmMfaRecoveryGlobalSignOut(attempt); },
        // The server already revoked the account. Local teardown quarantines
        // unresolved shares without an authenticated recovery request.
        signOutLocally: finishLocalRecovery,
      });
      if (outcome === 'recovered') { recoveryCleanup.current = null; setRecoveryCode(''); }
      if (!mounted.current) return;
      if (outcome === 'rejected') report(mfaRecoveryMessage(outcome), true, 'recovery-rejected');
      else report(mfaRecoveryMessage(outcome), outcome !== 'recovered');
    } finally {
      if (mounted.current) setRecovering(false);
    }
    });
  }

  if (mode === 'authenticated' && !forceReverificationRequested) {
    return <Redirect href={(quickActionDestination ?? '/(tabs)/home') as never} />;
  }
  if (mode === 'signedOut') {
    return quickActionDestination
      ? <Redirect href={{ pathname: '/sign-in', params: { quickAction } }} />
      : <Redirect href="/sign-in" />;
  }

  const setup = (
    <>
      <Body muted>{t(TWO_STEP_ACCOUNT_PROTECTION)}</Body>
      <Button label={t(twoStep.action)} variant="secondary" onPress={() => {
        void Linking.openURL(twoStep.url).catch(() => report(twoStep.openFailed));
      }} />
    </>
  );
  const signOutResult = signOutError ? (
    <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{localizeSignOutMessage(signOutError, catalogLabel)}</Body>
  ) : null;

  if (assuranceUnavailable) {
    const copy = sessionUnavailableCopy(assuranceUnavailableReason);
    const finishRecoveryLocally = offline && recoveryCleanup.current !== null;
    // #15658: the spinner is for this button's own retry. The provider refuses a retry during a sign-out too.
    const retrying = operationKind === 'refresh';
    const retryHeld = signOutBusy || (working && !retrying);
    return (
      <ScrollView style={[styles.page, { backgroundColor: theme.background }]} contentContainerStyle={scrollContentStyle}>
        <View style={contentStyle}>
          <Heading whole>{catalogLabel(copy.title)}</Heading>
          <Body muted>{catalogLabel(copy.body)}</Body>
          {offline && !finishRecoveryLocally ? (
            <Body muted>{t('You’re still signed in on this phone. Reconnect to sign out; it won’t happen automatically.')}</Body>
          ) : null}
          {!offline ? (
            <Button label={t(retrying ? 'Checking…' : 'Try again')} busy={retrying} disabled={retrying || retryHeld} disabledReason={retryHeld ? waitReason : undefined} onPress={() => {
              void runOperation('refresh', async () => { await retrySessionAuthentication(); });
            }} />
          ) : null}
          {offlineReleased ? <Button label={t('Saved guides and notes')} variant="secondary" onPress={() => router.push('/offline' as never)} /> : null}
          {!offline ? setup : null}
          {(!offline || finishRecoveryLocally) && message ? <Body accessibilityRole="alert">{message.text}</Body> : null}
          {finishRecoveryLocally ? (
            <Button label={t('Finish signing out')} variant="secondary" busy={operationKind === 'recover'} disabled={working} disabledReason={working ? waitReason : undefined} onPress={() => { void recover(); }} />
          ) : null}
          {!offline ? (
            <Button label={t('Sign out on this phone')} variant="secondary" busy={signOutBusy} disabled={signOutBusy || busy} disabledReason={busy ? waitReason : undefined} onPress={() => { void signOut({ showDeviceNotice: true }); }} testID="native-security-sign-out" />
          ) : null}
          {signOutResult}
        </View>
      </ScrollView>
    );
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.page, { backgroundColor: theme.background }]}>
      <ScrollView contentContainerStyle={scrollContentStyle} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
      <View style={contentStyle}>
        <Heading whole>{catalogLabel("Enter your authenticator code")}</Heading>
        <Body muted>{t('Open your authenticator app and enter the six-digit code for Union Ground. Private campaign details open after the code is accepted.')}</Body>
        <Text style={[styles.label, { color: theme.foreground }]}>{t('Authenticator code')}</Text>
        <TextInput
          accessibilityLabel={t('Authenticator code')}
          autoComplete="one-time-code"
          autoFocus
          editable={!working && !recoveryCleanup.current}
          inputMode="numeric"
          keyboardType="number-pad"
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={code}
          onChangeText={editCode}
          onSubmitEditing={() => { void submit(); }}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        />
        <Button label={t(operationKind === 'verify' ? 'Verifying…' : 'Verify code')} busy={operationKind === 'verify'} disabled={working || Boolean(recoveryCleanup.current) || !isAuthenticatorCode(code)} onPress={() => { void submit(); }}
          // #10120: a press before every digit is typed names the rule.
          disabledReason={working ? waitReason : recoveryCleanup.current ? t('Finish signing out')
            : !isAuthenticatorCode(code) ? withAuthenticatorCodeLength(catalogLabel(AUTHENTICATOR_CODE_BLOCKED)) : undefined} />
        {message ? (
          <View accessibilityLiveRegion={message.failed ? undefined : 'polite'}>
            <Body accessibilityRole="alert" style={{ color: message.failed ? theme.destructive : theme.foreground }}>{message.text}</Body>
          </View>
        ) : null}
        {/* The code field follows the heading directly; setting up two-step
            is the less common path and sits below the Verify button
            (PRES-P5, Nov 6, 2026). */}
        {setup}
        <View style={[styles.recovery, { borderTopColor: theme.border }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Use a recovery code')}
            accessibilityState={{ expanded: recoveryOpen }}
            disabled={working || Boolean(recoveryCleanup.current)}
            onPress={() => setRecoveryOpen((open) => !open)}
            style={styles.recoveryToggle}
          >
            <Text style={[styles.label, { color: theme.foreground }]}>{t('Use a recovery code')}</Text>
            <Ionicons name={recoveryOpen ? 'remove' : 'add'} size={24} color={theme.foreground} />
          </Pressable>
          {recoveryOpen ? (
            <View style={styles.recoveryBody}>
              <Body muted>{t('A saved one-time code removes the lost authenticator and signs out every session. You sign in again and set up a new one.')}</Body>
              {/* Keep the whole cleaned input so validation can reject an overlong
                  code instead of accepting a prefix cut by native maxLength. */}
              <TextInput
                accessibilityLabel={t('One-time recovery code')}
                autoCapitalize="characters"
                autoComplete="one-time-code"
                autoCorrect={false}
                editable={!working && !recoveryCleanup.current}
                keyboardAppearance={theme.appearance}
                selectionColor={theme.primary}
                value={recoveryCode}
                onChangeText={(value) => setRecoveryCode(value.replace(/[^A-Za-z0-9-]/g, ''))}
                onSubmitEditing={() => { void recover(); }}
                style={[styles.recoveryInput, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
              />
              {/* #9458: the box says what a code looks like, and a press on an
                  unavailable Recover account says why, beside it (the shared
                  Button keeps it pressable while it carries a reason). */}
              <Body muted>{withRecoveryCodeBounds(catalogLabel(MFA_RECOVERY_CODE_HINT))}</Body>
              <Button
                label={t(recovering ? 'Recovering…' : recoveryCleanup.current ? 'Finish signing out' : 'Recover account')}
                busy={operationKind === 'recover'}
                disabled={working || (!recoveryCleanup.current && !mfaRecoveryCodeAccepted(recoveryCode))}
                disabledReason={working ? waitReason
                  : !recoveryCleanup.current && !mfaRecoveryCodeAccepted(recoveryCode) ? recoveryCodeBlockedReason : undefined}
                onPress={() => { void recover(); }}
              />
            </View>
          ) : null}
        </View>
        <Body muted>{t('Lost your phone and your backup codes? Your campaign Admin can reset your two-step sign-in. Ask them directly.')}</Body>
        <SupportLink language={language} description={supportMfaText(language)} />
        {offlineReleased ? <Button label={t('Saved guides and notes')} variant="secondary" onPress={() => router.push('/offline' as never)} /> : null}
        <Button label={t('Sign out on this phone')} variant="secondary" busy={signOutBusy} disabled={signOutBusy || working || Boolean(recoveryCleanup.current)}
          disabledReason={working ? waitReason : recoveryCleanup.current ? t('Finish signing out') : undefined}
          onPress={() => { void signOut({ showDeviceNotice: true }); }} testID="native-security-sign-out" />
        {signOutResult}
      </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  scrollContent: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: spacing.xl },
  wideFormColumn: { width: '100%', maxWidth: 460, alignSelf: 'center' },
  content: { gap: spacing.lg },
  label: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.lg, fontSize: 22, letterSpacing: 4, textAlign: 'center' },
  recovery: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.sm },
  recoveryToggle: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  recoveryBody: { gap: spacing.lg, paddingBottom: spacing.sm },
  recoveryInput: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.lg, fontSize: 17, letterSpacing: 1 },
});
