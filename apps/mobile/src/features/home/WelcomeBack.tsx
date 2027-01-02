// REQ-UG-REACTIVATION-WELCOME-BACK-20261001, native half: a worker whose
// previous visit was longer ago than the organization's limit (21 days by
// default) opens the live Home on one calm welcome-back view with a single
// picked next step, and can go straight to the full Home.

import { useNativeUi } from '../../lib/useNativeUi';
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import { Body, Card, Heading, Notice } from '../../components/ui';
import { HomeAccountButton as Button } from '../HomeAccountButton';
import { localizeActivityRow, noticeForChapter } from '../../lib/activityRows';
import { nativeUiText } from '../../lib/nativeUiCopy';
import { mobileShortDay } from '../../lib/organizationRegionalFormats';
import { welcomeBackStepCopy, welcomeBackText } from '../../lib/welcomeBackCopy';
import { resolveWelcomeBackStep } from '../../lib/welcomeBackShared';
import { dashboardUnreadNotificationCount } from '../../models/member';
import { dismissHomeReturn, homeReturnDecision, loadWelcomeBackExtras, recordMemberHomeReturn, type WelcomeBackExtras } from '../../services/memberHomeReturn';
import { useApp } from '../../state/AppProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { spacing } from '../../theme/tokens';

// `decided` is false until this run's long-absence decision is known, so a
// caller that must not act before the takeover is settled (the first-view
// greeting) can wait (#5056).
export function useNativeWelcomeBack(): { show: boolean; decided: boolean; dismiss: () => void } {
  const { mode, session, sampleHat, locked, privacyCovered } = useApp();
  const userID = mode === 'authenticated' && !sampleHat ? session?.user.id ?? null : null;
  const focused = useIsFocused();
  const visible = focused && !locked && !privacyCovered;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [answer, setAnswer] = useState(() => ({ userID, decision: userID ? homeReturnDecision(userID) : null }));
  const [resumes, setResumes] = useState(0);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') setResumes((count) => count + 1);
    });
    return () => subscription.remove();
  }, []);
  // A retained tab, a refresh of the same session and a sleeping phone are
  // not visits. Recheck visibility when the person's clock finishes loading.
  useEffect(() => {
    const current = sessionRef.current;
    if (!userID || !current || !visible || AppState.currentState !== 'active') return undefined;
    let active = true;
    const stillHere = () => active && AppState.currentState === 'active';
    setAnswer({ userID, decision: homeReturnDecision(userID) });
    void recordMemberHomeReturn(current, { stillHere })
      .catch((): 'welcome' | 'seen' => homeReturnDecision(userID) ?? 'seen')
      .then((decision) => { if (active) setAnswer({ userID, decision }); });
    return () => { active = false; };
  }, [userID, visible, resumes]);
  const decision = answer.userID === userID ? answer.decision : null;
  return {
    show: decision === 'welcome',
    decided: !userID || decision !== null,
    dismiss: () => { if (userID) dismissHomeReturn(userID); setAnswer({ userID, decision: 'seen' }); },
  };
}

export function WelcomeBackView({ onDismiss }: { onDismiss: () => void }) {
  const { language } = useNativeUi();
  const t = nativeUiText(language);
  const tr = (key: Parameters<typeof welcomeBackText>[1], values?: Record<string, string | number>) => welcomeBackText(language, key, values);
  const router = useRouter();
  const theme = useTheme();
  const { dashboard, session, organizationID, chapterMemberships = [] } = useApp();
  const userID = session?.user.id ?? null;
  const chapterID = dashboard?.member.chapterID ?? null;
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ userID: string | null; chapterID: string | null; attempt: number; extras: WelcomeBackExtras } | null>(null);
  useEffect(() => {
    let active = true;
    const settle = (extras: WelcomeBackExtras) => { if (active) setRead({ userID, chapterID, attempt, extras }); };
    void loadWelcomeBackExtras(chapterID).then(settle).catch(() => settle({ openPolls: null, events: null }));
    return () => { active = false; };
  }, [userID, chapterID, attempt]);
  if (!dashboard) return null;
  const current = read?.userID === userID && read.chapterID === chapterID ? read : null;
  const extras = current?.extras;
  const extrasReady = Boolean(extras && extras.events !== null && extras.openPolls !== null);
  const loadError = extras?.events === null
    ? extras.openPolls === null ? t('We couldn’t load upcoming meetings or open votes.') : t('We couldn’t load upcoming meetings.')
    : extras?.openPolls === null ? t('We couldn’t load open votes.') : null;
  const unread = dashboardUnreadNotificationCount(dashboard);
  const newest = dashboard.notifications.find((item) => !item.readAt);
  // The same words as in Activity (#16124).
  const newestUnread = newest ? noticeForChapter(newest, { chapterID, organizationID, memberships: chapterMemberships }) : undefined;
  const newestUpdateTitle = newestUnread
    ? localizeActivityRow({ ...newestUnread, notificationIDs: [newestUnread.id], oldestCreatedAt: newestUnread.createdAt }, language).title
    : null;
  const step = resolveWelcomeBackStep({
    unreadUpdates: unread,
    newestUpdateTitle,
    openPolls: extras?.openPolls ?? [],
    events: extras?.events ?? [],
    activeCases: dashboard.cases.filter((item) => item.status.toLowerCase() === 'active'),
    now: new Date(),
  });
  const copy = welcomeBackStepCopy(step, language);
  const nextEvent = extras?.events?.[0];
  const nextPoll = extras?.openPolls?.[0];
  // Known unread updates or an open vote still take priority. An unavailable read
  // cannot establish that an event, case or resources should come first.
  const showNextStep = extrasReady || step.kind === 'updates' || step.kind === 'poll';
  const name = dashboard.member.firstName.trim() || tr('welcomeBack.friend');
  return (
    <View style={styles.wrap}>
      <Body muted>{tr('welcomeBack.eyebrow')}</Body>
      <Heading>{tr('welcomeBack.title', { name })}</Heading>
      <Body muted>{tr('welcomeBack.lede')}</Body>
      <Card>
        <Heading level={3}>{tr(unread === 1 ? 'welcomeBack.factUpdatesOne' : 'welcomeBack.factUpdates', { count: unread })}</Heading>
        <Body muted>{newestUpdateTitle ? tr('welcomeBack.factUpdatesNewest', { title: newestUpdateTitle }) : tr('welcomeBack.factUpdatesBody')}</Body>
      </Card>
      {loadError ? (
        <View style={styles.readWarning}>
          <Notice>{loadError}</Notice>
          <Button label={t('Try again')} variant="secondary" busy={current?.attempt !== attempt} onPress={() => setAttempt((value) => value + 1)} />
        </View>
      ) : null}
      {nextEvent || nextPoll || extrasReady ? <Card>
        <Heading level={3}>{tr(nextEvent ? 'welcomeBack.factActiveTitle' : 'welcomeBack.factMovingTitle')}</Heading>
        <Body muted>{nextEvent
          ? tr('welcomeBack.factActiveEvent', { title: nextEvent.title, date: mobileShortDay(new Date(nextEvent.startsAt), language === 'es' ? 'es-US' : 'en-US') })
          : nextPoll ? tr('welcomeBack.factActivePoll', { title: nextPoll.title }) : tr('welcomeBack.factMovingBody')}</Body>
      </Card> : null}
      <Card>
        <Heading level={3}>{tr('welcomeBack.factBenefitsTitle')}</Heading>
        <Body muted>{tr('welcomeBack.factBenefitsBody')}</Body>
      </Card>
      {showNextStep ? <Card hero>
        <View style={styles.stepHead}>
          <Ionicons name="sparkles-outline" size={18} color={theme.primary} accessibilityElementsHidden />
          <Heading level={3}>{tr('welcomeBack.stepTitle')}</Heading>
        </View>
        <Body>{copy.detail}</Body>
        <Button label={copy.label} onPress={() => { onDismiss(); router.push(copy.href as never); }} />
      </Card> : null}
      <Button label={tr('welcomeBack.showHome')} variant="secondary" onPress={onDismiss} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
  readWarning: { gap: spacing.sm },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
});
