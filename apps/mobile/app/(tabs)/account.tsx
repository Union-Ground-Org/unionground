import { button } from '../../src/theme/buttonSystem';
import { useNativeUi } from "../../src/lib/useNativeUi";
import { useSpokenResult, type PlainSentence } from '../../src/lib/spokenResult';
import { BUSINESS_SAVED_STALE, checkBusinessContinuation } from '../../src/lib/businessWriteContinuation';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PinnedHeaderScreen } from '../../src/components/PinnedHeader';
import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useBusinessOperation } from '../../src/lib/useBusinessWriter';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../../src/components/Text';

import { Body, Card, Heading, Notice, Screen } from '../../src/components/ui';
import { HomeAccountButton as Button } from '../../src/features/HomeAccountButton';
import { PairedCards } from '../../src/components/PairedCards';
import { AccountUnavailable } from '../../src/components/AccountUnavailable';
import { SwitchControl } from '../../src/components/SwitchControl';
import { LanguageSettingsCard } from '../../src/components/LanguageSettingsCard';
import { ThemeSection } from '../../src/components/ThemeSection';
import { CustomNavLinksCard } from '../../src/components/CustomNavLinksCard';
import { DisabledStateBoundary } from '../../src/components/DisabledStateBoundary';
import { SupportLink } from '../../src/components/SupportLink';
import { NativePlatformAnnouncements } from '../../src/features/NativePlatformAnnouncements';
import { NativeLearningPeriodCard } from '../../src/features/NativeLearningPeriod';
import { DataSettingsCard } from '../../src/features/DataSettingsCard';
import { NativeAccountDeletion } from '../../src/features/NativeAccountDeletion';
import { PasswordChangeCard } from '../../src/features/PasswordChangeCard';
import { ProfilePhoneCard } from '../../src/features/ProfilePhoneCard';
import { NativeShortcutsGuideCard } from '../../src/features/NativeShortcutsGuideCard';
import { PendingPasswordResetCard } from '../../src/features/PendingPasswordResetCard';
import { NativeSessionsCard } from '../../src/features/NativeSessionsCard';
import { NativeSignOut } from '../../src/features/NativeSignOut';
import { LearningContentManager } from '../../src/features/learning/LearningContentManager';
import { useLearningAdministration, useLearningCopy } from '../../src/features/learning/useLearningContent';
import { NotificationPreferencesCard } from '../../src/features/NotificationPreferencesCard';
import { HapticPreferencesCard } from '../../src/features/HapticPreferencesCard';
import { HomeWidgetSharingCard } from '../../src/features/HomeWidgetSharingCard';
import { PulseScorePrivacyCard } from '../../src/features/PulseScorePrivacyCard';
import { requestHatSwitcher } from '../../src/lib/hatSwitcher';
import { RefreshButtonPreferenceContext } from '../../src/lib/refreshButtonPreference';
import {
  notificationCopyFor, smsConsentCopyFor, smsConsentFailureKind, smsStatusFailureKind, smsStatusFailureText,
  type SmsConsentFeedback, type SmsStatusFailure,
} from '../../src/lib/notificationCopy';
import { ServiceIdentityCard } from '../../src/components/ServiceIdentityCard';
import { useNativeTabContentInset } from '../../src/lib/chrome';
import {
  openPrivacyPolicyWithFallback,
  privacyPolicyLinkHint,
  privacyPolicyLinkLabel,
  privacyPolicyUrl,
} from '../../src/lib/privacyPolicy';
import {
  disableNativePushNotifications,
  enableNativePushNotifications,
  readLocalNotificationState,
  readNativePushState,
  sendTestNotification,
  setLocalNotificationsEnabled,
  type NativePushState,
} from '../../src/services/notifications';
import { captureSessionWriter, loadMobileSmsPreference, normalizeMobileSmsPhone, setMobileSmsConsent, type MobileSmsPreference } from '../../src/services/supabase';
import { setProductAnalyticsEnabled, useProductAnalyticsEnabled } from '../../src/services/analyticsPreference';
import { supportAccountBody } from '../../src/lib/supportContact';
import { ReportProblem } from '../../src/components/ReportProblem';
import { leaveReportProblem } from '../../src/lib/reportProblemDraft';
import { sessionIDFromAccessToken } from '../../src/lib/sessionLineage';
import { useSupportScreenId } from '../../src/lib/screenIds';
import { haptics } from '../../src/services/haptics';
import { NavUsageResetCard } from '../../src/features/home/NavUsage';
import { useApp } from '../../src/state/AppProvider';
import { useTheme } from '../../src/theme/ThemeProvider';
import { PulseOpeningPreferenceCard } from '../../src/features/PulseOpeningPreference';
import { HomeGuidePreference } from '../../src/features/HomeGuidePreference';
import { defaultThemeKey, minimumTouchTarget, radii, spacing } from '../../src/theme/tokens';
import { NativeFeatureGuide } from '../../src/features/guideLayers/GuideLayers';
import { ProfilePhoto } from '../../src/features/ProfilePhoto';
import { ProfilePhotoEditor } from '../../src/features/ProfilePhotoEditor';

import { typeface } from '../../src/theme/typeface';
import { useConfirmedNoChapter, useFirstChapterSetup } from '../../src/features/NoChapterYet';
import { noChapterYetLine } from '../../src/lib/noChapterYetCopy';
import { LIVE_STAFF_ROLE_LABELS, staffDeskHomeRole } from '../../src/lib/hatFunctions';
export default function AccountScreen() {
  const { session } = useApp();
  const { t, language } = useNativeUi();
  useEffect(() => leaveReportProblem, []);
  return <PinnedHeaderScreen screenName={t("Account")} language={language} onBack={null}><AccountScreenContent key={session?.user.id ?? 'signed-out'} /></PinnedHeaderScreen>;
}

function AccountScreenContent() {
  const { t, language, catalogLabel } = useNativeUi();
  const theme = useTheme();
  const router = useRouter();
  const { dashboard, memberLanguage, mode, session, organizationID, conversationPollConnected, signOutBusy, previewHat, sampleHat, authorizedRoles, chosenStaffRole, biometricAvailable, refreshBiometricAvailability, biometricLockEnabled, setBiometricLock, saveProfile, captureAccountSessionGuard, sessionRestricted, refresh, refreshing, storeDemo, exitStoreDemo, storeDemoExitBusy } = useApp();
  // #12885: each platform names its own biometrics; Android has no Face ID or
  // Touch ID.
  const biometricUnavailableBody = Platform.OS === 'android'
    ? t("Unavailable: this phone has no fingerprint or face unlock set up.")
    : t("Unavailable: this phone has no Face ID, Touch ID or fingerprint set up.");
  // #14413: a lock that is on stays operable even when biometrics read
  // unavailable (an iPhone whose Face ID permission was refused, or a phone
  // whose enrollment was removed), so it can be turned off with the device
  // passcode. Turning it on still needs enrolled biometrics.
  const biometricRowOperable = biometricAvailable || biometricLockEnabled;
  const biometricFallback = biometricLockEnabled && !biometricAvailable
    ? Platform.OS === 'android'
      ? t("Fingerprint and face unlock are unavailable. Use your screen lock.")
      : t("Face ID and Touch ID are unavailable. Use your device passcode.")
    : undefined;
  const biometricUnavailableLabel = Platform.OS === 'android'
    ? t("Biometric re-lock, Unavailable: this phone has no fingerprint or face unlock set up.")
    : t("Biometric re-lock, Unavailable: this phone has no Face ID, Touch ID or fingerprint set up.");
  // The floating pill is the quick path; this row is the stable one, so the
  // demo hat is always reachable from a settings list. It mirrors the pill's own
  // gate: a live account has no preview or sample hat and gets no row.
  const demoHat = mode === 'preview' ? previewHat : sampleHat;
  // #12824 (ios-steward-004, android-admin-098): the profile card names the
  // union role being worn, not only the job title.
  const staffRole = staffDeskHomeRole({ mode, sessionRestricted, chosenStaffRole, authorizedRoles });
  const smsLive = mode === 'authenticated' && !demoHat;
  // #11708: the server's SMS fallback speaks of "this chapter"; a person in
  // no chapter is told why instead.
  const smsNoChapter = useConfirmedNoChapter() && smsLive;
  const smsFirstChapter = useFirstChapterSetup(smsNoChapter);
  const practiceNotice = notificationCopyFor(language).practiceOnly;
  const supportScreenId = useSupportScreenId();
  const bottomInset = useNativeTabContentInset();
  const [nativePush, setNativePush] = useState<NativePushState | null>(null);
  const [pushReadFailed, setPushReadFailed] = useState(false);
  const [pushRetrying, setPushRetrying] = useState(false);
  const [pushReadAttempt, setPushReadAttempt] = useState(0);
  const [pushOperation, setPushOperation] = useState<'change' | 'test' | null>(null);
  const changingPush = pushOperation === 'change';
  const testingPush = pushOperation === 'test';
  // In-app status text instead of Alert.alert: OS alert chrome ignores the
  // forced-light theme and renders dark on OS-dark devices.
  const [settingsNotice, setSettingsNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const productAnalytics = useProductAnalyticsEnabled();
  const refreshButton = useContext(RefreshButtonPreferenceContext);
  const refreshButtonDisabled = refreshButton?.status !== 'ready' && refreshButton?.status !== 'save-error';
  const refreshButtonLabel = t('Show a Refresh button');
  const refreshButtonDescription = t('Add a button to screens you can pull down to refresh.');
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [languageBusy, setLanguageBusy] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const profileOutcome: PlainSentence | null = !profileError ? null : profileError === BUSINESS_SAVED_STALE ? BUSINESS_SAVED_STALE
    : 'Your profile changes were not confirmed. Check the names and try again.';
  const [firstName, setFirstName] = useState('');
  const [fullName, setFullName] = useState('');
  const [smsPreference, setSmsPreference] = useState<MobileSmsPreference | null>(null);
  const [smsPhone, setSmsPhone] = useState('');
  const normalizedSmsPhone = normalizeMobileSmsPhone(smsPhone);
  const [smsOperation, setSmsOperation] = useState<string | null>(null);
  const smsBusy = smsOperation !== null;
  const smsWait = smsOperation === 'refresh' ? t('Refreshing SMS settings…') : undefined;
  const [runOperation] = useBusinessOperation<string | null>(setSmsOperation, null);
  const [smsNeedsRefresh, setSmsNeedsRefresh] = useState(true);
  const [smsRefreshRequested, setSmsRefreshRequested] = useState(true);
  const smsReadGeneration = useRef(0);
  const smsMounted = useRef(true);
  const [smsError, setSmsError] = useState<
    | { action: 'read'; failure: SmsStatusFailure; attempt: number }
    | { action: 'consent'; failure: SmsConsentFeedback }
    | null
  >(null);
  const smsReadError = smsError?.action === 'read' ? smsError : null;
  const smsErrorText = smsReadError ? smsStatusFailureText(language, smsReadError.failure)
    : smsError?.action === 'consent' ? smsConsentCopyFor(language)[smsError.failure] : null;
  const [privacyLinkBusy, setPrivacyLinkBusy] = useState(false);
  const [privacyLinkError, setPrivacyLinkError] = useState<string | null>(null);
  // REQ-UG-QUOTES-MINI-LESSONS-20260928: one policy-only read decides
  // whether this account manages learning content; nothing else is fetched.
  const learningAdministration = useLearningAdministration();
  const learningCopy = useLearningCopy();
  const [managingLearning, setManagingLearning] = useState(false);
  const pressProfile = useSpokenResult(editingProfile && !!dashboard && !demoHat && !managingLearning && mode === 'authenticated' && !sessionRestricted
    ? profileOutcome : null);
  const notificationLanguage = dashboard?.member.language ?? memberLanguage;
  const notificationCopy = !storeDemo && notificationLanguage ? notificationCopyFor(notificationLanguage) : null;
  const notificationAction = !notificationCopy
    ? ''
    : changingPush
    ? notificationCopy.working
    : mode === 'preview'
      ? (nativePush?.enabled ? notificationCopy.disable : notificationCopy.enable)
      : nativePush?.registered
        ? notificationCopy.disable
        : nativePush?.enabled
          ? notificationCopy.reconnect
          : notificationCopy.enable;
  const notificationDisabled = pushOperation !== null;
  const switchReason = testingPush ? t('Wait for the test notification to finish.') : undefined;
  const notificationsOn = mode === 'preview' ? nativePush?.enabled === true : nativePush?.registered === true;
  const testNotificationDisabled = notificationDisabled || mode !== 'authenticated' || !nativePush?.enabled;
  const testReason = testingPush || !testNotificationDisabled ? undefined
    : changingPush ? t('Wait for notification settings to update.')
    : mode !== 'authenticated' ? t('Sign in to send a test notification.')
    : pushReadFailed ? t('Reload notification status to send a test.')
    : !nativePush ? notificationCopyFor(language).checkingStatus
    : t('Turn on notifications to send a test.');

  // The biometric row tracks the device, not the restored session: re-read
  // enrollment every time Account mounts
  // (BUG-UG-MOBILE-IOS-SWITCH-DISABLED-STATE-NOT-EXPOSED-20260918).
  useEffect(() => {
    void refreshBiometricAvailability().catch(() => undefined);
  }, [refreshBiometricAvailability]);

  useEffect(() => {
    if (storeDemo || demoHat || mode !== 'authenticated' && mode !== 'preview') {
      setNativePush(null);
      setPushReadFailed(false);
      setPushRetrying(false);
      return;
    }
    let active = true;
    // Preview has no backend registration; it tracks the OS permission and
    // the local preference so the flow is still fully testable on device.
    const load = mode === 'preview' ? readLocalNotificationState() : readNativePushState();
    void load
      .then((state) => {
        if (active) {
          setNativePush(state);
          setPushReadFailed(false);
        }
      })
      .catch(() => {
        if (active) {
          setNativePush(null);
          setPushReadFailed(true);
        }
      })
      .finally(() => { if (active) setPushRetrying(false); });
    return () => { active = false; };
  }, [demoHat, mode, pushReadAttempt, session?.user.id, storeDemo]);

  const loadSmsStatus = useCallback(async (writer: ReturnType<typeof captureSessionWriter>) => {
    const generation = ++smsReadGeneration.current;
    const current = () => smsMounted.current && generation === smsReadGeneration.current;
    const showFailure = (failure: SmsStatusFailure) => {
      if (!current()) return;
      setSmsNeedsRefresh(true);
      setSmsError({ action: 'read', failure, attempt: generation });
    };
    const signInConfirmed = async () => {
      const proof = await checkBusinessContinuation(writer, current);
      if (proof === 'current') return true;
      showFailure(proof === 'unavailable' ? 'proofUnavailable' : 'signIn');
      return false;
    };
    setSmsError(null);
    try {
      if (!(await signInConfirmed()) || !current()) return;
      const next = await loadMobileSmsPreference();
      if (!(await signInConfirmed()) || !current()) return;
      setSmsPreference(next);
      setSmsNeedsRefresh(false);
    } catch (error) {
      showFailure(smsStatusFailureKind(error));
    }
  }, []);
  async function refreshSms() {
    if (!smsLive) return;
    await runOperation('refresh', async () => loadSmsStatus(captureSessionWriter(session)));
  }
  useEffect(() => {
    setSmsRefreshRequested(smsLive);
    if (!smsLive) {
      smsReadGeneration.current += 1;
      setSmsPreference(null);
      setSmsNeedsRefresh(true);
      // Foreground revalidation briefly boots with the same account key.
      // A sign-in refusal or shared practice visit clears the draft.
      if (mode !== 'booting' || demoHat) setSmsPhone('');
      setSmsError(null);
    }
  }, [demoHat, mode, smsLive, session?.access_token]);
  useEffect(() => {
    if (!smsLive || !smsRefreshRequested || smsBusy) return;
    setSmsRefreshRequested(false);
    void refreshSms();
  }, [smsLive, smsBusy, smsRefreshRequested]);
  useEffect(() => { smsMounted.current = true; return () => { smsMounted.current = false; smsReadGeneration.current += 1; }; }, []);

  // A lost or changed authorization closes the manager rather than keeping it
  // open on an answer that belongs to an earlier scope.
  useEffect(() => {
    if (!learningAdministration.allowed) setManagingLearning(false);
  }, [learningAdministration.allowed]);

  useEffect(() => {
    if (!dashboard || editingProfile) return;
    setFirstName(dashboard.member.firstName);
    setFullName(dashboard.member.fullName);
  }, [dashboard, editingProfile]);

  async function toggleProductAnalytics(enabled: boolean) {
    setSettingsNotice(null);
    if (!(await setProductAnalyticsEnabled(enabled))) {
      setSettingsNotice({ tone: 'error', text: enabled ? t('Product analytics is on until the app closes, but this phone could not save the choice.') : t('Product analytics is off until the app closes, but this phone could not save the choice.') });
    }
  }

  async function toggleBiometrics(enabled: boolean) {
    setSettingsNotice(null);
    const updated = await setBiometricLock(enabled, language);
    if (updated) return;
    void haptics.warning();
    // SEC-UG-MOBILE-BIOMETRIC-LOCK-DISABLE-REAUTH-20260920: a refused
    // weakening used to return false in silence, so the worker saw the switch
    // snap back with no reason. Turning the lock off now needs the same
    // confirmation as turning it on, and says so when it is not given.
    setSettingsNotice(enabled
      ? { tone: 'error', text: Platform.OS === 'android'
        ? t('Biometrics unavailable, or the confirmation was cancelled. Set up fingerprint or face unlock in system settings first.')
        : t('Biometrics unavailable, or the confirmation was cancelled. Set up Face ID, Touch ID, or device biometrics in system settings first.') }
      : { tone: 'error', text: Platform.OS === 'android'
        ? t('Biometric re-lock is still on. Confirm with your fingerprint, face unlock or screen lock to turn it off.')
        : t('Biometric re-lock is still on. Confirm with Face ID, Touch ID, or your device passcode to turn it off.') });
  }

  async function enableNotifications() {
    if (!notificationCopy) return;
    setPushOperation('change');
    setSettingsNotice(null);
    try {
      const state = mode === 'preview' ? await setLocalNotificationsEnabled(true) : await enableNativePushNotifications();
      setNativePush(state);
      setSettingsNotice({ tone: 'info', text: `${notificationCopy.enabledTitle}. ${notificationCopy.enabledBody}` });
    } catch {
      setSettingsNotice({ tone: 'error', text: `${notificationCopy.unavailableTitle}. ${notificationCopy.unavailableBody}` });
    } finally {
      setPushOperation(null);
    }
  }

  async function disableNotifications() {
    if (!notificationCopy) return;
    setPushOperation('change');
    setSettingsNotice(null);
    try {
      setNativePush(mode === 'preview' ? await setLocalNotificationsEnabled(false) : await disableNativePushNotifications());
      setSettingsNotice({ tone: 'info', text: `${notificationCopy.disabledTitle}. ${notificationCopy.disabledBody}` });
    } catch {
      setSettingsNotice({ tone: 'error', text: `${notificationCopy.disableFailedTitle}. ${notificationCopy.disableFailedBody}` });
    } finally {
      setPushOperation(null);
    }
  }

  async function testNotification() {
    setPushOperation('test');
    setSettingsNotice(null);
    try {
      const sent = await sendTestNotification({
        title: t('Union Ground test'),
        body: t('Notifications are working. Protected worker details never appear in previews.'),
      });
      setSettingsNotice(sent
        ? { tone: 'info', text: t('Test notification scheduled. It arrives in about two seconds — background the app to see the banner on the lock screen.') }
        : { tone: 'error', text: t('Notification permission was not granted. Enable notifications for Union Ground in system settings first.') });
    } catch {
      setSettingsNotice({ tone: 'error', text: t('The test notification could not be scheduled on this device.') });
    } finally {
      setPushOperation(null);
    }
  }

  // A11Y-UG-MOBILE-VOICEOVER-ACCOUNT-PRIVACY-POLICY-LINK-20260913 (Q19
  // defect 11). The approved public policy URL opens in one step from here, so
  // the failure has to surface on this screen: openPrivacyPolicyWithFallback
  // never throws, and the message renders as in-app text rather than
  // Alert.alert, whose OS chrome ignores the forced-light theme.
  async function openApprovedPrivacyPolicy() {
    setPrivacyLinkBusy(true);
    setPrivacyLinkError(null);
    try {
      const result = await openPrivacyPolicyWithFallback((url) => Linking.openURL(url));
      setPrivacyLinkError(result.opened ? null : result.message);
    } finally {
      setPrivacyLinkBusy(false);
    }
  }

  async function submitProfile() {
    if (profileBusy || languageBusy) return;
    const answer = pressProfile();
    // Drawn either way; not said for a save whose form was closed meanwhile.
    const show = (outcome: PlainSentence, text: string) => {
      if (!answer(outcome, () => { setProfileError(text); })) setProfileError(text);
    };
    setProfileBusy(true);
    setProfileError(null);
    const current = captureAccountSessionGuard(session?.user.id ?? null);
    try {
      // An accepted language whose refresh was unavailable
      // lives in memberLanguage while the dashboard keeps the older one, so a
      // name save sends the accepted language (as useNativeUi shows it).
      const proof = await saveProfile({ firstName, fullName, language: memberLanguage ?? dashboard?.member.language ?? 'en' });
      if (!current()) return;
      if (proof !== 'current') { show(BUSINESS_SAVED_STALE, BUSINESS_SAVED_STALE); return; }
      setEditingProfile(false);
    } catch {
      const refused = 'Your profile changes were not confirmed. Check the names and try again.';
      if (current()) show(refused, t(refused));
    } finally {
      setProfileBusy(false);
    }
  }

  async function updateSmsConsent(consented: boolean) {
    if (!smsLive) return;
    const writer = captureSessionWriter(session);
    await runOperation('save', async () => {
      setSmsError(null);
      setSettingsNotice(null);
      try {
        const phone = consented ? normalizedSmsPhone : null;
        const saved = await setMobileSmsConsent(phone, consented, writer);
        setSmsPhone('');
        setSmsNeedsRefresh(true);
        const proof = await writer.check();
        if (proof === 'changed') return;
        if (proof === 'unavailable') {
          setSettingsNotice({ tone: 'info', text: `${t('SMS consent was changed.')} ${t('Refresh your account when your connection returns.')}` });
          return;
        }
        setSmsPreference(saved);
        setSmsNeedsRefresh(false);
      } catch (error) {
        const proof = await writer.check();
        if (proof === 'changed') return;
        const failure = smsConsentFailureKind(error);
        if (failure === 'unconfirmed') setSmsNeedsRefresh(true);
        setSmsError({ action: 'consent', failure: failure === 'notSent' && proof === 'unavailable' ? 'proofUnavailable' : failure });
      }
    });
  }

  // Know your rights is a member route, so the editorial entrance for
  // authorized staff, administrators and platform owners also lives here. The
  // manager opens as an Account level under the same hat and identity; the
  // server still decides every scope and write.
  if (managingLearning && learningAdministration.allowed) {
    return <LearningContentManager origin="account" bottomInset={bottomInset} onClose={() => setManagingLearning(false)} />;
  }

  return (
    <Screen bottomInset={bottomInset}>
      <NativeFeatureGuide feature="settings" />
      <Heading>{t("Account")}</Heading>
      {dashboard ? (
        <Card style={styles.identity}>
            <ProfilePhoto size={58} name={dashboard.member.fullName}>
              <View style={[styles.avatar, { backgroundColor: theme.primary }]}><Text maxFontSizeMultiplier={1.4} style={[styles.initials, { color: theme.primaryForeground }]}>{dashboard.member.initials}</Text></View>
            </ProfilePhoto>
          <View style={styles.flex}>
            <Heading level={3}>{dashboard.member.fullName}</Heading>
            <Body muted>{dashboard.member.roleLine}</Body>
            {staffRole ? <Body muted>{t('Working as {role}', { role: catalogLabel(LIVE_STAFF_ROLE_LABELS[staffRole]) })}</Body> : null}
            {dashboard.member.memberSince ? <Body muted>{t('Worker since {year}', { year: dashboard.member.memberSince })}</Body> : null}
            {demoHat ? <Body muted>{practiceNotice}</Body> : null}
          </View>
          {!demoHat && <Pressable
            accessibilityRole="button"
            accessibilityLabel={editingProfile ? t("Cancel profile editing") : t("Edit profile")}
            onPress={() => { pressProfile(); setProfileError(null); setEditingProfile((value) => !value); }}
            style={({ pressed }) => [styles.iconButton, { backgroundColor: pressed ? button.secondary.fillPressed : button.secondary.fill }]}
          >
            <Ionicons name={editingProfile ? 'close' : 'create-outline'} size={21} color={button.secondary.label} />
          </Pressable>}
        </Card>
      ) : (
        <AccountUnavailable refreshing={refreshing} onRetry={() => { void refresh('user-refresh'); }} />
      )}
      <ProfilePhotoEditor />
      <LanguageSettingsCard key={`language:${session?.user.id ?? mode}`} disabled={profileBusy} onBusyChange={setLanguageBusy} />
      {/* #9084: the member's own phone number and who sees it, saved to the profile row the website edits. */}
      <ProfilePhoneCard key={`phone:${session?.user.id ?? mode}`} />
      <ThemeSection />
      <DataSettingsCard />
      {/* Independent cards two to a row where both fit. */}
      <PairedCards>
        <NativeLearningPeriodCard />
      </PairedCards>
      <NativePlatformAnnouncements settings />
      <PairedCards>
        <HapticPreferencesCard />
        {refreshButton ? (
          // Record 12862 (android-advisor-170, android-steward-224): the row sits in a
          // card like its neighbours, so its icon starts at their content edge.
          <Card>
            <SettingRow icon="refresh-outline" title={refreshButtonLabel} body={refreshButtonDescription} divider={false}>
              <DisabledStateBoundary disabled={refreshButtonDisabled} accessibilityRole="switch" accessibilityLabel={refreshButtonLabel} checked={refreshButton.showButton}>
                <SwitchControl
                  accessibilityLabel={refreshButtonLabel}
                  accessibilityHint={refreshButtonDescription}
                  disabled={refreshButtonDisabled}
                  value={refreshButton.showButton}
                  onValueChange={(value) => { void refreshButton.setShowButton(value); }}
                />
              </DisabledStateBoundary>
            </SettingRow>
            {refreshButton.status === 'load-error' ? (
              <>
                <Notice>{t('Your saved refresh setting could not be read.')}</Notice>
                <Button label={t('Retry loading the Refresh setting')} variant="secondary" onPress={() => { void refreshButton.retryLoad(); }} />
              </>
            ) : null}
            {refreshButton.status === 'save-error' ? <Notice>{t('Your refresh setting could not be saved. Try again.')}</Notice> : null}
          </Card>
        ) : null}
        <HomeWidgetSharingCard />
        <PulseScorePrivacyCard />
      </PairedCards>
      {learningAdministration.allowed ? (
        <>
          <Heading level={2}>{learningCopy.accountHeading}</Heading>
          {/* #12870 (ios-admin-075): the Administration row sits in a card like its neighbours. */}
          <Card>
          <SettingRow icon="library-outline" title={learningCopy.accountEntryTitle} body={learningCopy.accountEntryBody} divider={false}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={learningCopy.accountEntryLabel}
              onPress={() => setManagingLearning(true)}
              style={secondaryActionStyle}
            >
              <Text style={styles.smallButtonText}>{learningCopy.accountEntryAction}</Text>
            </Pressable>
          </SettingRow>
          </Card>
        </>
      ) : null}
      {!demoHat && editingProfile && dashboard ? (
        <Card>
          <Heading level={2}>{t("Profile")}</Heading>
          <Body muted>{t('These names are saved to your worker profile. Your role, campaign and campaign membership history can’t be changed here.')}</Body>
          <Field label={t("Preferred first name")} value={firstName} onChangeText={setFirstName} maxLength={80} editable={!profileBusy} />
          <Field label={t("Full name")} value={fullName} onChangeText={setFullName} maxLength={160} editable={!profileBusy} />
          <Button label={profileBusy ? t("Saving…") : t("Save profile")} busy={profileBusy}
            disabled={languageBusy} disabledReason={t('Saving your language choice…')} onPress={() => { void submitProfile(); }} />
          {profileError ? <Body style={profileError === BUSINESS_SAVED_STALE ? undefined : { color: theme.destructive }}>{profileError === BUSINESS_SAVED_STALE ? t(profileError) : profileError}</Body> : null}
        </Card>
      ) : null}
      {/* #13571: the Messages layout is chosen on Messages itself; the
          Account setting for the three retired workflows is gone. */}
      {/* REQ-UG-USAGE-BASED-NAVIGATION-20261001: member-level reset. */}
      <NavUsageResetCard />
      <Heading level={2}>{t("Privacy and security")}</Heading>
      {/* BUG-UG-AUTHENTICATED-NATIVE-RESET-RESUME-20261021 */}
      {mode === 'authenticated' ? <PendingPasswordResetCard /> : null}
      {/* REQ-UG-NATIVE-SESSION-MANAGEMENT-20261009: the server's own
          session list and the confirmed account-wide revoke. The card renders
          nothing for a preview session, which cannot read it. */}
      <NativeSessionsCard />
      {/* Keep the state owner mounted through USER_UPDATED's temporary booting
          mode. The card gates its visible controls; a different account resets it. */}
      <PasswordChangeCard key={session?.user.id ?? 'signed-out'} />
      {/* #12870 (ios-steward-002): the device lock and analytics switches sit in
          one card like every other setting, not bare on the canvas. */}
      <Card>
      <SettingRow icon="finger-print-outline" title={t("Biometric re-lock")} body={biometricFallback ?? (biometricAvailable ? t("Lock after the app has been backgrounded.") : biometricUnavailableBody)} divider={mode === 'authenticated'}>
        {/* BUG-UG-MOBILE-IOS-SWITCH-DISABLED-STATE-NOT-EXPOSED-20260918: a
            disabled RN Switch reports enabled=true on the UISwitch VoiceOver
            focuses. While the switch is disabled the boundary owns the
            switch role, the on/off state and the disabled state, and hides
            the native Switch from the tree; while the lock is on the
            Switch renders bare and stays an operable switch. */}
        <DisabledStateBoundary
          disabled={!biometricRowOperable}
          accessibilityRole="switch"
          accessibilityLabel={biometricUnavailableLabel}
          checked={biometricLockEnabled}
        >
          <SwitchControl
            accessibilityLabel={biometricRowOperable ? t("Biometric re-lock") : biometricUnavailableLabel}
            accessibilityHint={biometricFallback}
            disabled={!biometricRowOperable}
            value={biometricLockEnabled}
            onValueChange={(value) => { void toggleBiometrics(value); }}
          />
        </DisabledStateBoundary>
      </SettingRow>
      {mode === 'authenticated' ? (
        <SettingRow icon="stats-chart-outline" title={t("Product analytics")} body={t("Counts the feature screens you open toward your organization's usage figures. Turning it off stops that on this phone at once, and the choice stays saved here.")} divider={false}>
          <SwitchControl
            accessibilityLabel={t("Product analytics")}
            value={productAnalytics === true}
            onValueChange={(value) => { void toggleProductAnalytics(value); }}
          />
        </SettingRow>
      ) : null}
      </Card>
      {notificationCopy && demoHat ? (
        <SettingRow icon="notifications-outline" title={notificationCopy.title} body={notificationCopy.practiceOnly}>{null}</SettingRow>
      ) : notificationCopy && nativePush && mode === 'authenticated' ? (
        <SettingRow
          icon="notifications-outline"
          title={notificationCopy.title}
          body={nativePush.registered
            ? (nativePush.provider === 'apns' ? notificationCopy.registeredApple : notificationCopy.registeredAndroid)
            : nativePush.enabled
              ? notificationCopy.reconnectBody
              : notificationCopy.privateBody}
        >
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel={notificationCopy.title}
            accessibilityHint={switchReason}
            accessibilityState={{ checked: notificationsOn, busy: changingPush, disabled: notificationDisabled }}
            disabled={notificationDisabled}
            onPress={() => { void (nativePush.registered ? disableNotifications() : enableNotifications()); }}
            style={({ pressed }) => [styles.notificationSwitch, {
              backgroundColor: notificationDisabled ? theme.muted : theme.secondary,
              opacity: pressed ? 0.82 : 1,
            }]}
          >
            <Text style={[styles.notificationSwitchText, {
              color: notificationDisabled ? theme.mutedForeground : theme.secondaryForeground,
            }]}>
              {notificationAction}
            </Text>
          </Pressable>
        </SettingRow>
      ) : notificationCopy && mode === 'authenticated' ? (
        pushReadFailed ? (
          <View style={styles.field}>
            <Heading level={3}>{notificationCopy.title}</Heading>
            <Notice>{notificationCopy.statusLoadFailed}</Notice>
            <Button
              label={t('Try again')}
              variant="secondary"
              busy={pushRetrying}
              onPress={() => {
                setPushRetrying(true);
                setPushReadAttempt((attempt) => attempt + 1);
              }}
            />
          </View>
        ) : <SettingRow icon="notifications-outline" title={notificationCopy.title} body={notificationCopy.checkingStatus}>{null}</SettingRow>
      ) : null}
      {switchReason && notificationCopy && nativePush && !demoHat && mode === 'authenticated'
        ? <Text style={styles.reason}>{switchReason}</Text> : null}
      <NotificationPreferencesCard />
      {demoHat ? (
        <SettingRow icon="chatbubble-ellipses-outline" title={t("SMS updates")} body={practiceNotice}>{null}</SettingRow>
      ) : smsLive ? (
        <SettingRow
          icon="chatbubble-ellipses-outline"
          title={t("SMS updates")}
          body={smsNeedsRefresh ? smsConsentCopyFor(language).statusUnknown : smsPreference?.activationStatus === 'active'
            ? smsPreference.consented
              ? t('Consented number ending {last4}. Reply STOP to opt out or HELP for support.', { last4: smsPreference.phoneLast4 ?? '••••' })
              : t("Optional and off. Add a mobile number only if you want campaign SMS updates.")
            : smsNoChapter ? noChapterYetLine(language, 'sms', smsFirstChapter)
            : smsPreference?.publicMessage || t("Text message updates are not set up for this campaign.")}
        >
          {!smsNeedsRefresh && smsPreference?.activationStatus === 'active' && smsPreference.consented ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("Turn off SMS consent")}
              accessibilityHint={smsWait}
              accessibilityState={{ busy: smsOperation === 'save', disabled: smsBusy }}
              disabled={smsBusy}
              onPress={() => { void updateSmsConsent(false); }}
              style={(state) => [secondaryActionStyle(state), smsWait && {
                backgroundColor: button.disabled.fill, borderStyle: button.disabled.edgeStyle, borderColor: button.disabled.edge,
              }]}
            ><Text style={[styles.smallButtonText, smsWait && { color: button.disabled.label }]}>{smsOperation === 'save' ? t("Saving…") : t("Turn off")}</Text></Pressable>
          ) : null}
        </SettingRow>
      ) : null}
      {smsWait && smsLive && !smsNeedsRefresh && smsPreference?.activationStatus === 'active' && smsPreference.consented
        ? <Text style={styles.reason}>{smsWait}</Text> : null}
      {smsLive && !smsNeedsRefresh && smsPreference?.activationStatus === 'active' && !smsPreference.consented ? (
        <Card>
          <Heading level={3}>{t("Consent to SMS")}</Heading>
          <Body muted>{t("Enter your mobile number with its country code, for example +1 508 555 0123. This phone shows only the last four digits. Message and data rates may apply.")}</Body>
          <Field label={t("Mobile number")} value={smsPhone} onChangeText={setSmsPhone} maxLength={64} editable={!smsBusy} />
          <Button label={smsOperation === 'save' ? t("Saving…") : t("Turn on SMS")} busy={smsOperation === 'save'}
            disabled={smsBusy || normalizedSmsPhone === null} disabledReason={smsWait ?? t('Enter a valid mobile number with its country code.')} onPress={() => { void updateSmsConsent(true); }} />
        </Card>
      ) : null}
      {smsLive && smsErrorText ? <Notice key={smsReadError?.attempt}>{smsErrorText}</Notice> : null}
      {smsLive ? <Button label={smsOperation === 'refresh' ? t('Refreshing account…') : t('Refresh SMS settings')} variant="secondary"
        busy={smsOperation === 'refresh'} disabled={smsBusy} disabledReason={t('Saving your SMS settings…')} onPress={() => { void refreshSms(); }} /> : null}
      {demoHat ? (
        <SettingRow icon="swap-horizontal-outline" title={mode === 'preview' ? t("Preview role") : t("Demo role")} body={t("Choose which demo role this device is looking through. Demo roles share one fictional campaign.")}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("Switch demo role")}
            accessibilityHint={t("Opens the demo role menu")}
            onPress={requestHatSwitcher}
            style={secondaryActionStyle}
          >
            <Text style={styles.smallButtonText}>{t("Switch")}</Text>
          </Pressable>
        </SettingRow>
      ) : null}
      {/* The store build's demo can be
          left from Account as well as from the DEMO pill's menu. */}
      {storeDemo ? (
        <SettingRow icon="exit-outline" title={t("Exit demo")} body={t("You are in the demo: a fictional union on a separate server.")}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("Exit demo")}
            accessibilityHint={t("Returns to the Union Ground sign-in.")}
            accessibilityState={{ disabled: storeDemoExitBusy, busy: storeDemoExitBusy }}
            disabled={storeDemoExitBusy}
            onPress={() => { void exitStoreDemo().catch(() => undefined); }}
            style={secondaryActionStyle}
          >
            <Text style={styles.smallButtonText}>{t(storeDemoExitBusy ? "Closing the demo…" : "Exit demo")}</Text>
          </Pressable>
        </SettingRow>
      ) : null}
      {!storeDemo && !demoHat ? (
        <SettingRow icon="paper-plane-outline" title={t("Test notification")} body={t("Send a test notification to this phone to check that alerts arrive. It includes no worker details.")}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("Send test notification")}
            accessibilityHint={testReason}
            accessibilityState={{ busy: testingPush, disabled: testNotificationDisabled }}
            disabled={testNotificationDisabled}
            onPress={() => { void testNotification(); }}
            style={({ pressed }) => [styles.smallButton, {
              backgroundColor: pressed ? button.secondary.fillPressed : button.secondary.fill,
              borderStyle: testReason ? button.disabled.edgeStyle : 'solid',
              borderColor: testReason ? button.disabled.edge : button.secondary.edge,
            }]}
          >
            <Text style={[styles.smallButtonText, { color: testReason ? button.disabled.label : button.secondary.label }]}>{testingPush ? t('Sending…') : t("Send")}</Text>
          </Pressable>
        </SettingRow>
      ) : null}
      {testReason && !storeDemo && !demoHat ? <Text style={styles.reason}>{testReason}</Text> : null}
      {settingsNotice ? (
        settingsNotice.tone === 'error'
          ? <Notice>{settingsNotice.text}</Notice>
          : <View accessibilityLiveRegion="polite"><Body>{settingsNotice.text}</Body></View>
      ) : null}
      {/* REQ-UG-NATIVE-HELP-AND-SUPPORT-ENTRY-20261018: the signed-in
          app's one Help entry, at the top of the privacy block. Shaped like the
          privacy-policy row below it: the title is the link, so VoiceOver reads
          "Help and support, link" once, and the address stays visible in the
          body for a phone with no mail app. */}
      <HomeGuidePreference />
      <PulseOpeningPreferenceCard />
      <View style={[styles.setting, { borderColor: theme.border }]}>
        <Ionicons name="help-circle-outline" size={24} color={theme.primary} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <View style={styles.flex}>
          <SupportLink language={language} description={catalogLabel(supportAccountBody)} />
          {supportScreenId ? <Body muted>{t('Screen id for support: {id}', { id: supportScreenId })}</Body> : null}
          {mode === 'authenticated' && !demoHat && !storeDemo && !sessionRestricted && !signOutBusy && session && supportScreenId ? (
            <ReportProblem key={JSON.stringify([sessionIDFromAccessToken(session.access_token ?? ''), organizationID, dashboard?.member.chapterID])}
              session={session} organization={organizationID} connected={conversationPollConnected !== false} screenId={supportScreenId} />
          ) : null}
        </View>
      </View>
      {/* Q19 defect 11: this
          row used to be "Read privacy policy, button" into the in-app reader,
          which left the approved public URL a second navigation away. The row
          title is now itself the link, so VoiceOver reads "Privacy policy,
          link" exactly once — putting the same words on a trailing control
          instead would duplicate the label inside one row. The in-app reader
          survives as the clearly secondary "Read" button. */}
      <View style={[styles.setting, { borderColor: theme.border }]}>
        <Ionicons name="document-text-outline" size={24} color={theme.primary} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <View style={styles.flex}>
          {privacyPolicyUrl ? (
            <>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={t(privacyPolicyLinkLabel)}
                accessibilityHint={catalogLabel(privacyPolicyLinkHint)}
                accessibilityState={{ busy: privacyLinkBusy, disabled: privacyLinkBusy }}
                disabled={privacyLinkBusy}
                onPress={() => { void openApprovedPrivacyPolicy(); }}
                style={({ pressed }) => [styles.settingLink, { opacity: pressed ? 0.82 : 1 }]}
              >
                <Text style={[styles.settingTitle, styles.settingLinkText, { color: privacyLinkBusy ? theme.mutedForeground : theme.primary }]}>
                  {t(privacyPolicyLinkLabel)}
                </Text>
                <Ionicons name="open-outline" size={18} color={privacyLinkBusy ? theme.mutedForeground : theme.primary} />
              </Pressable>
              <Body muted>
                {privacyLinkBusy
                  ? t('Opening {url}…', { url: privacyPolicyUrl })
                  : t('Opens the approved policy at {url} in your browser. Read keeps the same text in the app.', { url: privacyPolicyUrl })}
              </Body>
            </>
          ) : (
            <>
              <Text style={[styles.settingTitle, { color: theme.foreground }]}>{privacyPolicyLinkLabel}</Text>
              <Body muted>{t("No public copy is published yet. Read opens the policy inside the app.")}</Body>
            </>
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Read the privacy policy inside the app")}
          onPress={() => router.push('/legal/privacy' as never)}
          style={secondaryActionStyle}
        >
          <Text style={styles.smallButtonText}>{t("Read")}</Text>
        </Pressable>
      </View>
      {privacyLinkError ? <Notice>{catalogLabel(privacyLinkError)}</Notice> : null}
      <NativeAccountDeletion />
      <CustomNavLinksCard />
      <ServiceIdentityCard />
      <SettingRow icon="reader-outline" title={t("Terms of use")} body={t("Worker responsibility, campaign records, and support.")}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Read terms of use")}
          onPress={() => router.push('/legal/terms' as never)}
          style={secondaryActionStyle}
        >
          <Text style={styles.smallButtonText}>{t("Read")}</Text>
        </Pressable>
      </SettingRow>
      <SettingRow icon="accessibility-outline" title={t("Accessibility")} body={t("How to report a barrier without leaving the app.")}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Read accessibility")}
          onPress={() => router.push('/legal/accessibility' as never)}
          style={secondaryActionStyle}
        >
          <Text style={styles.smallButtonText}>{t("Read")}</Text>
        </Pressable>
      </SettingRow>
      <SettingRow icon="sparkles-outline" title={t("Guide AI disclosure")} body={t("What the Guide sends, what it keeps, and how a campaign turns it off.")}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Read Guide AI disclosure")}
          onPress={() => router.push('/legal/ai-disclosure' as never)}
          style={secondaryActionStyle}
        >
          <Text style={styles.smallButtonText}>{t("Read")}</Text>
        </Pressable>
      </SettingRow>
      <SettingRow icon="time-outline" title={t("Data retention")} body={t("What is removed when an account is deleted.")}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Read data retention")}
          onPress={() => router.push('/legal/retention' as never)}
          style={secondaryActionStyle}
        >
          <Text style={styles.smallButtonText}>{t("Read")}</Text>
        </Pressable>
      </SettingRow>
      <SettingRow icon="notifications-outline" title={t("In-app updates")} body={t("Open the notification center. Push previews never include worker details.")}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Open updates")}
          onPress={() => router.push('/notifications' as never)}
          style={secondaryActionStyle}
        >
          <Text style={styles.smallButtonText}>{t("Open")}</Text>
        </Pressable>
      </SettingRow>
      <NativeShortcutsGuideCard />
      {/* #12821: Sign out ends Account, a plain action after every setting. */}
      <NativeSignOut key={`sign-out:${session?.user.id ?? mode}`} />
      <Body muted>{t("Your phone stores sign-in details securely. Private records refresh only while the app is open and after your access is checked again.")}</Body>
    </Screen>
  );
}

function Field({ label, value, onChangeText, maxLength, editable }: { label: string; value: string; onChangeText: (value: string) => void; maxLength: number; editable: boolean }) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        editable={editable}
        autoCapitalize="words"
        autoCorrect={false}
        maxLength={maxLength}
        keyboardAppearance={theme.appearance}
        selectionColor={theme.primary}
        value={value}
        onChangeText={onChangeText}
        style={[styles.textInput, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
      />
    </View>
  );
}

function secondaryActionStyle({ pressed }: { pressed: boolean }): [typeof styles.smallButton, { backgroundColor: string; borderStyle: 'solid' }] {
  // Android keeps a view's previous borderStyle when a later render omits it,
  // so Turn off keeps its dashed edge after a refresh finishes (ledger 1839).
  return [styles.smallButton, {
    backgroundColor: pressed ? button.secondary.fillPressed : button.secondary.fill,
    borderStyle: 'solid',
  }];
}

function SettingRow({ icon, title, body, children, divider = true }: { icon: keyof typeof Ionicons.glyphMap; title: string; body: string; children: ReactNode; divider?: boolean }) {
  const theme = useTheme();
  return (
    <View style={[styles.setting, { borderColor: theme.border }, divider ? null : styles.settingAlone]}>
      <Ionicons name={icon} size={24} color={theme.primary} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      {/* The words take the width left beside the control and wrap there. The
          control sits in a slot as wide as the iOS switch from the first
          layout, so a switch that renders late (the Refresh row's leaves its
          loading boundary) never narrows the words after their line breaks
          were set (record 12780, finding ios-member-036). */}
      <View style={styles.settingCopy}><Text style={[styles.settingTitle, { color: theme.foreground }]}>{title}</Text><Body muted>{body}</Body></View>
      {children ? <View style={styles.settingControl}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  // Record 12862 (android-admin-177, android-coordinator-139, android-member-317):
  // the avatar sits beside the name, not midway down a five-line block.
  identity: { flexDirection: 'row', alignItems: 'flex-start' },
  avatar: { width: 58, height: 58, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  initials: { fontSize: 18, ...typeface.controlStrong },
  iconButton: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: button.radius, borderWidth: button.edgeWidth, borderColor: button.secondary.edge, alignItems: 'center', justifyContent: 'center' },
  field: { gap: spacing.sm },
  fieldLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  textInput: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16, lineHeight: 22 },
  setting: { minHeight: 86, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.md },
  settingLink: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  settingLinkText: { textDecorationLine: 'underline' },
  settingTitle: { fontSize: 16, lineHeight: 22, ...typeface.controlStrong },
  // A row alone in its card draws no divider under itself.
  settingAlone: { borderBottomWidth: 0 },
  settingCopy: { flex: 1, flexShrink: 1, minWidth: 0 },
  settingControl: { flexShrink: 0, minWidth: 64, alignItems: 'flex-end' },
  reason: { fontSize: 14, color: button.reasonColor, textAlign: 'right' },
  notificationSwitch: { minHeight: minimumTouchTarget, minWidth: 78, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md },
  notificationSwitchText: { fontSize: 14, ...typeface.controlStrong },
  smallButton: { minHeight: button.minHeight, minWidth: 78, borderRadius: button.radius, borderWidth: button.edgeWidth, borderColor: button.secondary.edge, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.lg },
  smallButtonText: { color: button.secondary.label, fontSize: 16, textAlign: 'center', ...typeface.control },
});
