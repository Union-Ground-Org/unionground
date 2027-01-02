import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';

import { ResidenceAgeFields } from '../components/ResidenceAgeFields';
import { Body, Card, Heading } from '../components/ui';
import { HomeAccountButton as Button } from './HomeAccountButton';
import { ageRuleFor, isResidenceRegion } from '../../../../src/lib/residenceRegions.js';
import StoreAgeSignalModule from '../../modules/store-age-signal/src/StoreAgeSignalModule';
import {
  legalAcceptanceBody,
  legalAcceptanceCopy,
  legalAcceptanceLinks,
  legalAcceptanceRequirement,
  legalAcceptanceVersionLine,
  legalAcceptanceVersions,
  type LegalAcceptanceLanguage,
  type LegalAcceptanceState,
} from '../lib/legalAcceptance';
import { mobileConfig } from '../lib/config';
import { nativeCatalogLabel } from '../lib/nativeUiCopy';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { readStoreAgeSignal, storeAgeSignalDecision, type StoreAgeSignal } from '../lib/storeAgeSignal';
import { useNativeUi } from '../lib/useNativeUi';
import {
  loadLegalAcceptance,
  recordLegalAcceptance,
} from '../services/legalAcceptance';
import { isLiveSampleBackend } from '../services/sampleSession';
import { getSupabaseClient } from '../services/supabase';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

const SESSION_RETRY = "We couldn't confirm your session. Check your connection and try again.";
const UNCONFIRMED = "We couldn't confirm whether your acceptance was saved. Check again to see whether it was.";

// One prompt at the first sign-in
// after a material change, and the acceptance is recorded with its version,
// the time, the person and the organization. The decision to ask comes from
// the same server read and the same material-change flag the website uses, so
// a person who already holds the current version is never asked here either.
// Nothing renders while the acceptance state is unknown.
export function LegalAcceptanceCard({ onRequiredChange, language }: {
  onRequiredChange?: (required: boolean) => void;
  language?: string | null;
} = {}) {
  const theme = useTheme();
  const nativeUi = useNativeUi();
  const activeLanguage: LegalAcceptanceLanguage = language === 'es' ? 'es' : language === 'en' ? 'en' : nativeUi.language;
  const copy = legalAcceptanceCopy(activeLanguage);
  const translate = (text: string) => nativeCatalogLabel(activeLanguage, text);
  const { session } = useApp();
  // #15979: what the last press was answered with, said once on both phones. It
  // waits behind the store's own age sheet, the app lock or another page, and
  // goes with the line, the edit or the person it was for.
  const [refusal, setRefusal] = useState<{ text: string } | null>(null);
  useAlertAnnouncement(refusal?.text, refusal);
  const currentSession = useRef(session);
  currentSession.current = session;
  const lifetime = useRef<{ accepting: boolean } | null>(null);
  const [state, setState] = useState<LegalAcceptanceState>(null);
  const [agreed, setAgreed] = useState(false);
  // Every acceptance carries the state the
  // person lives in and the age attestation it selects, and the database
  // refuses one without them.
  const [residenceState, setResidenceState] = useState('');
  const [ageAttested, setAgeAttested] = useState(false);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  // #15142: what an unconfirmed acceptance sent, and under which session, so
  // Check again reads the saved status for exactly that and nothing is sent
  // until it answers.
  const unconfirmedAttempt = useRef<{ owner: { accepting: boolean }; session: NonNullable<typeof session>; versions: Record<string, string> } | null>(null);
  // REQ-UNIONGROUND-MOBILE-STORE-AGE-SIGNAL-20261016: in an app-store age-law
  // state the store's age signal is read once, when the person presses
  // Accept, before the self-attested box counts. A store-reported minor is
  // stopped here; every other outcome (adult, indeterminate, declined,
  // verification required, not eligible, unavailable) leaves the existing
  // 18-or-older attestation in charge. The signal is kept per card so the
  // store is not asked again on a retry after a failed record.
  const storeSignal = useRef<StoreAgeSignal | null>(null);
  // The state the person has chosen right now. The fields are disabled while
  // the store answers, and should an edit still land during that await, the
  // answer is dropped rather than applied to a state no longer on the form.
  const chosenResidence = useRef('');
  const [checkingStore, setCheckingStore] = useState(false);
  const [storeBlocked, setStoreBlocked] = useState(false);

  useLayoutEffect(() => {
    const owner = { accepting: false };
    lifetime.current = owner;
    // A mounted Home can change account too: neither consent nor a cached
    // store answer belongs to its replacement.
    storeSignal.current = null;
    chosenResidence.current = '';
    setState(null);
    setAgreed(false);
    setResidenceState('');
    setAgeAttested(false);
    setMissing(false);
    setFailed(null);
    setRefusal(null);
    setUnconfirmed(false);
    unconfirmedAttempt.current = null;
    setCheckingStore(false);
    setStoreBlocked(false);
    setBusy(false);
    // "NO TERMS FOR SAMPLE. SAMPLE HAS NO REAL
    // USERS". A SAMPLE build never reads, so the card never renders there.
    if (!isLiveSampleBackend(mobileConfig)) {
      void loadLegalAcceptance().then((loaded) => {
        if (lifetime.current === owner) setState(loaded);
      });
    }
    return () => { if (lifetime.current === owner) lifetime.current = null; };
  }, [session?.user.id]);

  const accept = useCallback(async () => {
    const initiatingSession = session ? { ...session, user: { ...session.user } } : null;
    const owner = lifetime.current;
    const stillCurrent = () => owner !== null && lifetime.current === owner
      && currentSession.current?.user.id === initiatingSession?.user.id
      && currentSession.current?.access_token === initiatingSession?.access_token;
    if (!initiatingSession || !owner || !stillCurrent() || owner.accepting) return;
    setRefusal(null);
    let checkedUserId: string | null | undefined;
    const ownsSession = async () => {
      const current = await getSupabaseClient()?.auth.getSession().catch(() => null);
      if (current && !current.error) checkedUserId = current.data.session?.user.id ?? null;
      return stillCurrent() && !current?.error
        && current?.data.session?.user.id === initiatingSession.user.id
        && current?.data.session?.access_token === initiatingSession.access_token;
    };
    const canShowResult = () => lifetime.current === owner && currentSession.current?.user.id === initiatingSession.user.id
      && (checkedUserId === undefined || checkedUserId === initiatingSession.user.id);
    const showInterruption = (message: string) => {
      if (!canShowResult()) return;
      setFailed(message);
      setRefusal({ text: nativeCatalogLabel(activeLanguage, message) });
    };
    if (!isResidenceRegion(residenceState)) {
      setMissing(true);
      setRefusal({ text: copy.required });
      return;
    }
    if (ageRuleFor(residenceState) === 'adult') {
      if (!storeSignal.current) {
        setMissing(false);
        setFailed(null);
        setCheckingStore(true);
        const signal = await readStoreAgeSignal(StoreAgeSignalModule);
        const owned = await ownsSession();
        if (lifetime.current !== owner) return;
        setCheckingStore(false);
        if (!owned) {
          showInterruption(SESSION_RETRY);
          return;
        }
        if (chosenResidence.current !== residenceState) return;
        storeSignal.current = signal;
      }
      if (storeAgeSignalDecision(storeSignal.current, residenceState) === 'block-minor') {
        setStoreBlocked(true);
        setRefusal({ text: copy.storeBlocked });
        return;
      }
    }
    if (!agreed || !ageAttested) {
      setMissing(true);
      setRefusal({ text: copy.required });
      return;
    }
    // Lock the attempt synchronously, including while the status read settles.
    if (owner.accepting) return;
    owner.accepting = true;
    setBusy(true);
    const owned = await ownsSession();
    if (!owned || chosenResidence.current !== residenceState) {
      owner.accepting = false;
      if (lifetime.current === owner) setBusy(false);
      if (!owned) showInterruption(SESSION_RETRY);
      return;
    }
    setMissing(false);
    setFailed(null);
    const versions = legalAcceptanceVersions();
    const result = await recordLegalAcceptance(versions, residenceState, ageAttested, initiatingSession,
      () => stillCurrent() && chosenResidence.current === residenceState);
    if (result === 'interrupted' || result === 'failed') {
      owner.accepting = false;
      if (lifetime.current === owner) setBusy(false);
      showInterruption(result === 'interrupted' ? SESSION_RETRY : copy.failed);
      return;
    }

    // A lost continuation or reply can follow a saved consent. Read through
    // the captured session and keep the form from sending another acceptance
    // until the existing status read can confirm what happened.
    const current = await ownsSession();
    if (current && stillCurrent()) {
      const refreshed = await loadLegalAcceptance(initiatingSession);
      if (refreshed && Object.entries(versions).every(([key, version]) => refreshed.versions[key] === version)
          && await ownsSession() && stillCurrent()) {
        setState(refreshed);
        setBusy(false);
        return;
      }
    }
    if (lifetime.current !== owner) return;
    unconfirmedAttempt.current = { owner, session: initiatingSession, versions };
    setUnconfirmed(true);
    setRefusal({ text: nativeCatalogLabel(activeLanguage, UNCONFIRMED) });
    setBusy(false);
  }, [activeLanguage, ageAttested, agreed, copy.failed, copy.required, copy.storeBlocked, residenceState, session]);

  // #15142: Check again reads the saved status for the unconfirmed attempt.
  // Saved: the card completes. An answer without it: the lock is released and
  // the person can accept again. No answer: it stays unconfirmed, sending nothing.
  // A token refresh for the same person keeps the attempt:
  // only the card's lifetime and the person are compared, and the read uses
  // the current session. A different person resets the card.
  const checkAgain = useCallback(async () => {
    const attempt = unconfirmedAttempt.current;
    if (!attempt || lifetime.current !== attempt.owner || busy) return;
    const samePerson = () => lifetime.current === attempt.owner && currentSession.current?.user.id === attempt.session.user.id;
    const readSession = currentSession.current;
    if (!samePerson() || !readSession) return;
    setRefusal(null);
    setBusy(true);
    const refreshed = await loadLegalAcceptance(readSession);
    if (lifetime.current !== attempt.owner) return;
    if (!samePerson()) {
      setBusy(false);
      return;
    }
    if (refreshed && Object.entries(attempt.versions).every(([key, version]) => refreshed.versions[key] === version)) {
      unconfirmedAttempt.current = null;
      setUnconfirmed(false);
      setState(refreshed);
    } else if (refreshed) {
      unconfirmedAttempt.current = null;
      attempt.owner.accepting = false;
      setUnconfirmed(false);
      setFailed(copy.failed);
      setRefusal({ text: copy.failed });
    } else {
      // No answer: the same line stands, and this press is told so.
      setRefusal({ text: nativeCatalogLabel(activeLanguage, UNCONFIRMED) });
    }
    setBusy(false);
  }, [activeLanguage, busy, copy.failed]);

  const requirement = legalAcceptanceRequirement(state);
  const required = requirement.reacceptanceRequired && !isLiveSampleBackend(mobileConfig);
  // Home reserves the Android tab/pill band only while this form is present.
  // Release it on acceptance, an unknown requirement, or unmount as well.
  useEffect(() => {
    onRequiredChange?.(required);
    return () => { onRequiredChange?.(false); };
  }, [onRequiredChange, required]);
  if (!required) return null;

  const message = unconfirmed ? UNCONFIRMED : failed;
  const formDisabled = busy || checkingStore || unconfirmed;
  return (
    <Card>
      <Heading level={2}>{copy.title}</Heading>
      <Body muted>{legalAcceptanceBody(requirement.instruments, activeLanguage)}</Body>
      <Body>{legalAcceptanceVersionLine(activeLanguage)}</Body>
      {legalAcceptanceLinks(activeLanguage).map((link) => (
        <Pressable
          key={link.url}
          accessibilityRole="link"
          accessibilityLabel={link.label}
          style={styles.documentLink}
          onPress={() => {
            setRefusal(null);
            setFailed(null);
            const owner = lifetime.current;
            void Linking.openURL(link.url).catch(() => {
              setFailed(copy.documentFailed);
              if (lifetime.current === owner) setRefusal({ text: copy.documentFailed });
            });
          }}
        >
          <Body style={{ color: theme.primary, textDecorationLine: 'underline' }}>{link.label}</Body>
        </Pressable>
      ))}
      {/* blocked-control: The Accept button shows progress and the alert below explains an unconfirmed result. */}
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={copy.consent}
        accessibilityState={{ checked: agreed, disabled: formDisabled }}
        disabled={formDisabled}
        onPress={() => { setRefusal(null); setAgreed((value) => !value); setMissing(false); }}
        style={[styles.consent, { borderColor: theme.border }]}
      >
        <View
          style={[styles.box, {
            borderColor: theme.border,
            backgroundColor: agreed ? theme.primary : theme.input,
          }]}
        />
        <Body>{copy.consent}</Body>
      </Pressable>
      <ResidenceAgeFields
        residenceState={residenceState}
        onResidenceState={(code) => { setRefusal(null); chosenResidence.current = code; setResidenceState(code); setMissing(false); setStoreBlocked(false); }}
        ageAttested={ageAttested}
        onAgeAttested={(value) => { setRefusal(null); setAgeAttested(value); setMissing(false); }}
        disabled={formDisabled}
        disabledReason={unconfirmed && message ? translate(message) : checkingStore ? copy.storeChecking : undefined}
        language={activeLanguage}
      />
      {missing ? (
        <View>
          <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{copy.required}</Body>
        </View>
      ) : null}
      {storeBlocked ? (
        <View testID="legal-acceptance-store-blocked">
          <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{copy.storeBlocked}</Body>
        </View>
      ) : (
        // blocked-control: The button label shows progress and the alert below explains when acceptance cannot be repeated.
        <Button
          label={checkingStore ? copy.storeChecking : busy ? copy.recording : copy.action}
          disabled={formDisabled}
          busy={busy || checkingStore}
          disabledReason={unconfirmed && message ? translate(message) : undefined}
          onPress={() => { void accept(); }}
        />
      )}
      {message ? (
        <View>
          <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{translate(message)}</Body>
        </View>
      ) : null}
      {unconfirmed ? (
        <Button
          label={translate('Check again')}
          variant="secondary"
          busy={busy}
          disabled={busy}
          disabledReason={translate('Wait for the current action to finish.')}
          onPress={() => { void checkAgain(); }}
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  documentLink: {
    minHeight: minimumTouchTarget,
    justifyContent: 'center',
    paddingVertical: spacing.sm,
  },
  consent: {
    alignItems: 'center',
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: minimumTouchTarget,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  box: {
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    height: 22,
    width: 22,
  },
});
