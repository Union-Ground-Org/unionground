// #13762 Area 7. The parent supplies fresh, scoped author state on each open.
// These callbacks describe UI outcomes only; a completed request is not proof
// of a change. No transport, eligibility lookup or local clock lives here. The
// steps are the website's too (useWeeklyCheckInFlow).
import { StyleSheet, View } from 'react-native';
import {
  WEEKLY_SAFETY, WEEKLY_WORKLOADS, weeklyOwnValid, type WeeklyAnswers, type WeeklyChange, type WeeklyCheckInWords, type WeeklyOutcome,
  type WeeklyOwn, type WeeklyScope,
} from '../../../../src/features/pulse/weeklyCheckIn.js';
import { useWeeklyCheckInFlow } from '../../../../src/features/pulse/useWeeklyCheckInFlow.js';
import { BottomSheet, type BottomSheetProps } from '../components/BottomSheet';
import { Body, Button, Notice, useOutcomeAnnouncement } from '../components/ui';
import { withReadDeadline } from '../lib/readDeadline';
import { useNativeUi } from '../lib/useNativeUi';
import { SystemBButtons } from '../theme/buttonSystem';
import { spacing } from '../theme/tokens';
import { weeklyCheckInCopy } from './weeklyCheckInCopy';

export type WeeklyCheckInAccess = WeeklyScope & {
  eligible: boolean; fullSession: boolean; enabled: boolean; active: boolean;
  sharedDemo: boolean; hat: string; currentChapter: string; memberChapter: string;
  /** The fewest answers a chapter's summary needs, stated before sending. */
  minimum: number;
};
export type OwnCheckIn = WeeklyOwn;

export type WeeklyCheckInProps = {
  open: boolean;
  access: WeeklyCheckInAccess | null;
  own: OwnCheckIn | null;
  commit: (change: WeeklyChange) => Promise<WeeklyOutcome>;
  reconcile: (scope: WeeklyScope) => Promise<OwnCheckIn | 'unavailable' | 'uncertain'>;
  openHelp: (path: '/feature/voice') => void;
  onClose: () => void;
  returnFocusRef?: BottomSheetProps['returnFocusRef'];
};

export function WeeklyCheckInSheet({ access, own, open, onClose, returnFocusRef, ...props }: WeeklyCheckInProps) {
  const { language } = useNativeUi();
  if (access?.eligible !== true || access.enabled !== true || access.active !== true || access.fullSession !== true
    || access.sharedDemo !== false || access.hat !== 'member' || !access.currentChapter?.trim()
    || access.currentChapter !== access.memberChapter || !access.scopeID?.trim() || !access.periodID?.trim()
    || !weeklyOwnValid(access, own)) return null;

  const key = JSON.stringify([access.scopeID, access.currentChapter, access.periodID, own.revision]);
  return (
    <SystemBButtons>
      <BottomSheet open={open} title={weeklyCheckInCopy[language].title} onClose={onClose} returnFocusRef={returnFocusRef} testID="weekly-check-in-sheet">
        {open && <AuthorBody key={key} own={own} minimum={access.minimum} t={weeklyCheckInCopy[language]} {...props} />}
      </BottomSheet>
    </SystemBButtons>
  );
}

type AuthorProps = Pick<WeeklyCheckInProps, 'commit' | 'reconcile' | 'openHelp'> & {
  own: OwnCheckIn;
  minimum: number;
  t: WeeklyCheckInWords;
};

function AuthorBody({ own, minimum, commit, reconcile, openHelp, t }: AuthorProps) {
  const flow = useWeeklyCheckInFlow({ own, commit, reconcile, withDeadline: withReadDeadline });
  const { step } = flow;

  function summary(answers: WeeklyAnswers) {
    return <>
      <Body fitWords>{t.workload}: {t[answers.workload]}</Body>
      <Body fitWords>{t.safety} {t[answers.safety]}</Body>
    </>;
  }

  function content() {
    switch (step.page) {
      case 'questions': {
        const { workload, safety } = step.draft;
        return <>
          <Body fitWords accessibilityRole="header">{t.workload}</Body>
          <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel={t.workload}>
            {WEEKLY_WORKLOADS.map(value => <Button fitWords keepPill key={value} label={t[value]} selected={workload === value}
              variant="secondary" onPress={() => flow.choose({ workload: value })} />)}
          </View>
          <Body fitWords accessibilityRole="header">{t.safety}</Body>
          <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel={t.safety}>
            {WEEKLY_SAFETY.map(value => <Button fitWords keepPill key={value} label={t[value]} selected={safety === value}
              variant="secondary" onPress={() => flow.choose({ safety: value })} />)}
          </View>
          <Button fitWords label={t.review} disabled={!workload || !safety} disabledReason={t.incomplete} onPress={flow.review} />
          {step.own.kind !== 'empty' && <Button fitWords label={t.cancel} variant="secondary" onPress={flow.back} />}
        </>;
      }
      case 'review':
        return <>
          {step.notSent && <Notice fitWords>{t.notSent}</Notice>}
          {summary(step.answers)}
          <Button fitWords label={t.change} variant="secondary" onPress={flow.change} />
          <Body fitWords>{t.warning}</Body>
          <Button fitWords label={step.notSent ? t.sendAgain : t.send} onPress={() => void flow.send()} />
        </>;
      case 'current':
        return step.own.kind === 'answered' ? <>
          <Body fitWords accessibilityRole="header">{t.answered}</Body>
          {summary(step.own)}
          <Button fitWords label={t.edit} onPress={flow.ask} />
          <Button fitWords label={t.withdraw} variant="destructive" onPress={flow.remove} />
        </> : <>
          <Body fitWords>{t.withdrawn}</Body>
          <Button fitWords label={t.again} onPress={flow.ask} />
        </>;
      case 'removing':
        return <>
          <Body fitWords>{t.removing}</Body>
          <Button fitWords label={t.confirm} variant="danger" onPress={() => void flow.withdraw()} />
          <Button fitWords label={t.cancel} variant="secondary" onPress={flow.back} />
        </>;
      case 'reconcile':
        return <>
          <Notice fitWords>{step.failed ? t.failed : step.stale ? t.stale : t.uncertain}</Notice>
          <Button fitWords label={step.failed ? t.retry : t.check} onPress={() => void flow.check()} />
        </>;
      case 'unavailable':
        return <Notice fitWords>{t.unavailable}</Notice>;
      default:
        return <Button fitWords busy label={t[step.page]} onPress={() => undefined} />;
    }
  }

  // The kept-answers Review page announces only its Notice (#14965).
  useOutcomeAnnouncement(step.page === 'current' ? (step.own.kind === 'answered' ? t.answered : t.withdrawn)
    : step.page === 'review' && step.notSent ? null
    : step.page === 'reconcile' || step.page === 'unavailable' || step.page === 'questions' ? null : t[step.page]);
  return <>
    <Body fitWords>{t.privacy}</Body>
    <Body fitWords>{t.shared.replace('{count}', String(minimum))}</Body>
    <Body fitWords>{t.limit}</Body>
    {content()}
    {step.page === 'questions' && <Body fitWords>{t.warning}</Body>}
    <Button fitWords label={t.help} variant="quiet" onPress={() => openHelp('/feature/voice')} />
  </>;
}

const styles = StyleSheet.create({
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
