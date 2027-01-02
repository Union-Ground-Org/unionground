// REQ-UG-HOME-NUDGES-20261001, native half: at most one Home nudge
// (onboarding first, then the Union Ground starting list for an organization
// with no checklist of its own), never during the guided first
// run (the server folds 's onboarding guide into its answer), with Not
// now. Opening the starting list retires its card on this phone.

import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Body, Card, Heading, Notice } from '../../components/ui';
import { HomeAccountButton as Button } from '../HomeAccountButton';
import { nativeHomeNudgeCopy } from '../../lib/nativeHomeCopy';
import { chooseHomeNudge, type HomeNudgeHistory } from '../../lib/nudgesShared';
import { isAuthoritativeReadRefusal } from '../../lib/readRefusal';
import { withReadDeadline } from '../../lib/readDeadline';
import { useNativeUi } from '../../lib/useNativeUi';
import { haptics } from '../../services/haptics';
import { dismissHomeNudge, loadHomeNudges, markHomeNudgeShown, readHomeNudgeHistory, type HomeNudgeRead } from '../../services/homeNudges';
import { useApp } from '../../state/AppProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { spacing } from '../../theme/tokens';

export function HomeNudge() {
  const { language, t } = useNativeUi();
  const router = useRouter();
  const theme = useTheme();
  const { mode, session } = useApp();
  const userID = mode === 'authenticated' ? session?.user.id ?? null : null;
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ session: typeof session; attempt: number; value: HomeNudgeRead | null; failed: boolean } | null>(null);
  const currentRead = userID && read?.session === session ? read : null;
  const server = currentRead?.value ?? null;
  const [history, setHistory] = useState<HomeNudgeHistory>({});
  const signedInAt = Date.parse(session?.user.last_sign_in_at ?? '');

  useEffect(() => {
    if (!userID || !session) { setRead(null); return undefined; }
    let active = true;
    const settle = (value: HomeNudgeRead | null, failed: boolean) => {
      if (active) setRead({ session, attempt, value, failed });
    };
    void loadHomeNudges(session)
      .then((value) => settle(value, false))
      .catch((error: unknown) => settle(null, !isAuthoritativeReadRefusal(error)));
    void readHomeNudgeHistory(userID).then((value) => { if (active) setHistory(value); });
    return () => { active = false; };
  }, [userID, session, attempt]);

  const nudge = chooseHomeNudge({
    server,
    welcomeTourActive: false,
    passkeySupported: false,
    hasPasskey: null,
    signedInAt: Number.isFinite(signedInAt) ? signedInAt : null,
    history,
    now: Date.now(),
  });

  useEffect(() => {
    if (!nudge || !userID) return;
    void markHomeNudgeShown(userID, nudge.kind);
  }, [nudge?.kind, userID]);

  const copyForLanguage = nativeHomeNudgeCopy[language];
  const message = currentRead?.failed ? copyForLanguage.loadFailed
    : server?.starterFailed && !server.guidedFirstRun && nudge?.kind !== 'onboarding' && !Number.isFinite(history.starter?.dismissedAt)
      ? copyForLanguage.starterLoadFailed : null;
  const readWarning = (text: string, busy: boolean, onRetry: () => void) => (
    <Card>
      <Notice>{text}</Notice>
      <Button label={t('Try again')} variant="secondary" busy={busy} onPress={onRetry} />
    </Card>
  );
  const warnings = <>
    {message && readWarning(message, currentRead?.attempt !== attempt, () => setAttempt((value) => value + 1))}
  </>;
  if (!nudge || nudge.kind === 'passkey' || !userID) return warnings;
  const starter = nudge.kind === 'starter';
  const retire = () => {
    setHistory((current) => ({ ...current, [nudge.kind]: { ...(current[nudge.kind] ?? {}), dismissedAt: Date.now() } }));
    void dismissHomeNudge(userID, nudge.kind);
  };
  const notNow = () => {
    void haptics.select();
    retire();
  };
  const copy = starter
    ? {
        title: t('New here? Start with these 4 steps'),
        body: t('Your campaign has not added its own onboarding checklist yet, so here is where most new workers start.'),
        action: t('See the 4 steps'),
      }
    : {
        title: t('Complete your onboarding'),
        body: t('Step {step} of {total}. Pick up your checklist where you left off.', { step: nudge.completed + 1, total: nudge.total }),
        action: t('Continue onboarding'),
      };
  return (
    <>{warnings}
    <Card>
      <View style={styles.head}>
        <Ionicons name={'list-outline'} size={18} color={theme.primary} accessibilityElementsHidden />
        <Heading level={3}>{copy.title}</Heading>
      </View>
      <Body muted>{copy.body}</Body>
      <View style={styles.actions}>
        <Button
          label={copy.action}
          onPress={() => {
            if (starter) retire();
            router.push('/feature/member-support?source=onboarding' as never);
          }}
        />
        <Button label={t('Not now')} variant="secondary" onPress={notNow} />
      </View>
    </Card>
    </>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
