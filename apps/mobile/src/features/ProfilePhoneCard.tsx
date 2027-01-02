import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { useBusinessOperation } from '../lib/useBusinessWriter';
import { useBusinessWriter, useBusinessState, useBusinessRequests } from '../lib/useBusinessWriter';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { Text, TextInput } from '../components/Text';
import { Body, Card, Heading } from '../components/ui';
import { HomeAccountButton as Button } from './HomeAccountButton';
import { useSpokenResult, type PlainSentence } from '../lib/spokenResult';
import { useNativeUi } from '../lib/useNativeUi';
import {
  PROFILE_PHONE_MAX_LENGTH,
  PROFILE_PHONE_MIN_LENGTH,
  ProfileDetailsError,
  loadMyProfileDetails,
  saveMyProfilePhone,
  type MyProfileDetails,
  type ProfileDetailVisibility,
} from '../services/profileDetails';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

type Status = 'loading' | 'loadError' | 'ready' | 'saved' | 'saveError' | 'phoneError' | 'conflict';

// BUG-UG-NATIVE-IOS-ACCOUNT-HAS-NO-PHONE-NUMBER-FIELD-20261117 (#9084):
// Account's phone number and who sees it, the same profile row the website's
// Settings edits (Phone number, Who sees your phone number). A PIN session
// cannot read or save profile details, so it is told to sign in with the
// password, which the step-up card under Privacy and security offers.
export function ProfilePhoneCard() {
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer);
  const reads = useRef(0);
  const [refreshing, setRefreshing] = useBusinessState(false);
  const { t } = useNativeUi();
  const theme = useTheme();
  const phoneReveal = useKeyboardRevealBlocks()('profile-phone', { dock: true });
  const { mode, session, sessionRestricted, sharedDemoVisit } = useApp();
  const userId = session?.user.id ?? null;
  const live = mode === 'authenticated' && userId !== null;
  const practice = Boolean(sharedDemoVisit);
  const [details, setDetails] = useBusinessDraftState<MyProfileDetails | null>(null);
  const [phone, setPhone] = useBusinessDraftState('');
  const [phoneVisibility, setPhoneVisibility] = useBusinessDraftState<ProfileDetailVisibility>('only_me');
  const [status, setStatus] = useBusinessDraftState<Status>('loading');
  const [busy, setBusy] = useBusinessState(false);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, false);
  const [attempt, setAttempt] = useBusinessDraftState(0);

  const refresh = useCallback(async () => {
    const at = ++reads.current; const ticket = requests.capture();
    setDetails(null); if (!live || sessionRestricted) return;
    if (practice) {
      setDetails({ pronouns: null, jobTitle: null, worksite: null, phone: null, detailsVisibility: 'only_me', phoneVisibility: 'only_me' });
      setPhone(''); setPhoneVisibility('only_me'); setStatus('ready');
      return;
    }
    setStatus('loading');
    try {
      const loaded = await loadMyProfileDetails();
      if (at !== reads.current || !ticket.isCurrent()) return;
      setDetails(loaded); setPhone(loaded.phone ?? ''); setPhoneVisibility(loaded.phoneVisibility); setStatus('ready');
    } catch { if (at === reads.current && ticket.isCurrent()) setStatus('loadError'); }
  }, [live, practice, sessionRestricted, requests, setDetails, setStatus, setPhone, setPhoneVisibility]);
  useEffect(() => { void refresh(); return () => { reads.current += 1; }; }, [refresh, attempt]);
  // The read of whoever has the card now, for a save that answers late.
  const cardNow = useRef<{ userId: string | null; refresh: () => Promise<void> } | null>(null);
  useLayoutEffect(() => { cardNow.current = { userId, refresh }; return () => { cardNow.current = null; }; }, [userId, refresh]);

  const plainOf = (result: Status): PlainSentence | null => result === 'saved'
    ? practice ? 'Practice only: kept for this demo visit, and nothing was saved.' : 'Phone number saved.'
    : result === 'conflict' ? 'Your phone number or sharing changed elsewhere. Nothing was saved. Copy your edits, then tap Refresh to review the latest number.'
      : result === 'saveError' ? 'Your phone number was not saved. Try again in a moment.'
        : result === 'phoneError' ? 'The change could not be saved.' : null;
  // The result as the form draws it, and only while the form is drawn: not
  // beside a sign-in with the password, a load or a load that failed.
  const outcome = !live || sessionRestricted || details === null ? null : plainOf(status);
  // A refused number is drawn with its rule, which is also read with the field.
  const message = outcome === null ? null : status === 'phoneError'
    ? t('Your phone number was not saved. Check it: {min} to {max} characters, using digits, spaces and + ( ) . - only.', { min: PROFILE_PHONE_MIN_LENGTH, max: PROFILE_PHONE_MAX_LENGTH })
    : t(outcome);
  const press = useSpokenResult(outcome);

  if (!live) return null;

  async function save() {
    await operate(true, async () => {
    if (!details || busy) return;
    const answer = press();
    const settle = (next: Status) => {
      const plain = plainOf(next);
      if (plain) answer(plain, () => { setStatus(next); });
    };
    const practicePhone = practice ? phone.trim() : '';
    // A blank number clears the field. Otherwise practice mirrors the server's
    // format rule without writing to a demo member's profile.
    if (practicePhone && (practicePhone.length < PROFILE_PHONE_MIN_LENGTH || practicePhone.length > PROFILE_PHONE_MAX_LENGTH || !/^[0-9+(). -]+$/.test(practicePhone))) {
      settle('phoneError');
      return;
    }
    const read = reads.current;

    try {
      const saved = practice
        ? { ...details, phone: practicePhone || null, phoneVisibility }
        : await saveMyProfilePhone(writer, details, phone, phoneVisibility);
      const drawn = read === reads.current && answer(plainOf('saved')!, () => {
        reads.current += 1;
        setDetails(saved);
        setPhone(saved.phone ?? '');
        setPhoneVisibility(saved.phoneVisibility);
        setStatus('saved');
      });
      // Another role had the card, or it was read again: these values may be old
      // by now, so they change nothing, and what is stored is read once more. The
      // fields stay closed until then, so nothing typed is lost.
      if (!drawn && cardNow.current?.userId === userId) await cardNow.current.refresh();
    } catch (error) {
      const reason = error instanceof ProfileDetailsError ? error.reason : 'failed';
      settle(reason === 'conflict' ? 'conflict' : reason === 'phone' ? 'phoneError' : 'saveError');
    }

    });
  }

  function edit(next: () => void) {
    next();
    if (status === 'conflict' || status === 'saved' || status === 'saveError' || status === 'phoneError') setStatus('ready');
  }

  const feedback = message ? (
    <Body style={status === 'saved' ? undefined : { color: theme.destructive }}>{message}</Body>
  ) : null;
  // #9467 M2-5: the save's phone rule, said under the field and read with it.
  const phoneRule = t('Digits, spaces and + ( ) . - only, {min} to {max} characters.', { min: PROFILE_PHONE_MIN_LENGTH, max: PROFILE_PHONE_MAX_LENGTH });
  const option = (value: ProfileDetailVisibility, label: string) => (
    <Button
      key={value}
      label={label}
      // #14315: words wrap whole at the largest text sizes; the pill stays round.
      fitWords
      keepPill
      variant={phoneVisibility === value ? 'primary' : 'secondary'}
      selected={phoneVisibility === value}
      disabled={busy} disabledReason={refreshing ? t('Loading your phone number…') : t('Saving your phone number…')}
      icon={phoneVisibility === value ? <Body accessibilityElementsHidden style={{ color: busy ? theme.mutedForeground : theme.primaryForeground }}>✓</Body> : undefined}
      onPress={() => edit(() => setPhoneVisibility(value))}
    />
  );

  return (
    <Card>
      <Button label={t('Refresh')} busy={refreshing} disabled={busy} disabledReason={t('Saving your phone number…')} variant="quiet" onPress={() => void operate(true, async () => {
        const ticket = requests.capture();
        setRefreshing(true); try { if (await checkBusinessContinuation(writer, ticket.isCurrent) === 'current') await refresh(); } finally { setRefreshing(false); }
      })} />
      <Heading level={2}>{t('Phone number')}</Heading>
      {sessionRestricted ? (
        <Body muted>{t('Sign in with your password to change your phone number.')}</Body>
      ) : status === 'loading' ? (
        <Body muted>{t('Loading your phone number…')}</Body>
      ) : status === 'loadError' || !details ? (
        <>
          <View accessibilityLiveRegion="polite"><Body style={{ color: theme.destructive }}>{t('Your phone number could not be loaded.')}</Body></View>
          <Button label={t('Retry')} variant="secondary" onPress={() => setAttempt((value) => value + 1)} />
        </>
      ) : (
        <View {...phoneReveal.block} style={styles.field}>
          <Body muted fitWords>{t(practice
            ? 'Demo practice: phone number changes are not saved to your profile.'
            : 'Saved to your worker profile, the same number the website shows. Choose who can see it.')}</Body>
          <View style={styles.field}>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Phone number')}</Text>
            <TextInput
              {...phoneReveal.field}
              accessibilityLabel={t('Phone number')}
              autoComplete="tel"
              textContentType="telephoneNumber"
              keyboardType="phone-pad"
              autoCorrect={false}
              accessibilityHint={phoneRule}
              maxLength={PROFILE_PHONE_MAX_LENGTH}
              editable={!busy}
              keyboardAppearance={theme.appearance}
              selectionColor={theme.primary}
              value={phone}
              onChangeText={(value) => edit(() => setPhone(value))}
              style={[styles.textInput, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
            />
            {/* #9467 M2-5: the format is said before a save, not only after a refusal. */}
            <Body muted>{phoneRule}</Body>
          </View>
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Who sees your phone number')}</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel={t('Who sees your phone number')} style={styles.options}>
            {option('only_me', t('Only me'))}
            {option('admins', t('Me, Admins and campaign officers'))}
          </View>
          {/* #15856: named beside the choice, so nobody shares a number believing only Admins see it. */}
          <Body muted fitWords>{t("Admins, and your campaign chair and Secretary-Treasurer, see a shared number in the worker directory. Committee members and other workers do not.")}</Body>
          <ActionsWithDock reveal={phoneReveal} notice={feedback}>
            <Button label={busy && !refreshing ? t('Saving…') : t('Save phone number')} busy={busy && !refreshing} disabledReason={t('Loading your phone number…')} onPress={() => { void save(); }} disabled={busy} />
          </ActionsWithDock>
          {!phoneReveal.docked ? feedback : null}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.sm },
  fieldLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  textInput: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16, lineHeight: 22 },
  options: { gap: spacing.sm },
});
