// "Ask the Guide about this issue" on the issue screen. Renders nothing until
// the organization's switches say case help is on. Three fixed questions; the
// answer stays on this card and is never saved.
import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './Text';

import { CASE_HELP_QUESTIONS, caseHelpEnabled, caseHelpIncludesNarrative, caseHelpRefusalMessage, type CaseHelpQuestionKey } from '../lib/compassCaseHelp';
import type { OrganizationSwitchConfiguration } from '../lib/featureSwitches';
import { loadCompassSwitchConfiguration } from '../services/compassSuggestions';
import { captureSessionWriter, askCompassAboutCase, CompassCaseHelpError } from '../services/supabase';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { Body, Button, Card, Heading } from './ui';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import { useNativeUi } from '../lib/useNativeUi';
import type { NativeUiKey } from '../lib/nativeUiCopy';

type CaseHelpState =
  | { status: 'idle' }
  | { status: 'busy'; key: CaseHelpQuestionKey }
  | { status: 'answered'; key: CaseHelpQuestionKey; answer: string; sources: string[] }
  | { status: 'failed'; key: CaseHelpQuestionKey; message: string };

export function CompassCaseHelp({ caseID, session }: { caseID: string; session: Session }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const [configuration, setConfiguration] = useState<OrganizationSwitchConfiguration>(null);
  const [state, setState] = useState<CaseHelpState>({ status: 'idle' });
  const userID = session.user.id;
  const requests = useRequestGeneration(JSON.stringify([caseID, userID]));

  useEffect(() => {
    let current = true;
    setConfiguration(null);
    void loadCompassSwitchConfiguration(session).then((next) => { if (current) setConfiguration(next); }).catch(() => { /* stays hidden */ });
    return () => { current = false; };
    // The member id is the identity; a refreshed token must not reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userID]);

  useEffect(() => {
    setState({ status: 'idle' });
  }, [requests]);

  if (!caseHelpEnabled(configuration)) return null;
  const busy = state.status === 'busy';

  async function ask(key: CaseHelpQuestionKey) {
    if (busy) return;
    const ticket = requests.begin();
    const writer = captureSessionWriter(session);
    setState({ status: 'busy', key });
    try {
      const reply = await askCompassAboutCase(writer, caseID, key);
      const proof = await writer.check();
      if (!ticket.isCurrent() || proof === 'changed') return;
      if (proof === 'unavailable') {
        setState({ status: 'failed', key, message: caseHelpRefusalMessage('case_unavailable') });
        return;
      }
      const sources = (reply.sources ?? []).map((source) => source.ref || source.title).filter((label): label is string => Boolean(label));
      setState({ status: 'answered', key, answer: reply.answer, sources });
    } catch (error) {
      const proof = await writer.check();
      if (!ticket.isCurrent() || proof === 'changed') return;
      setState({ status: 'failed', key, message: caseHelpRefusalMessage(error instanceof CompassCaseHelpError ? error.code : null) });
    }
  }

  return (
    <Card>
      <View style={styles.stack}>
        <Heading level={2}>{t('Ask the Guide about this issue')}</Heading>
        <Body muted>
          {caseHelpIncludesNarrative(configuration)
            ? t('The Guide reads this issue’s status and deadlines and, after privacy screening, its title and recent notes. Answers are not saved.')
            : t('The Guide reads only this issue’s status and deadlines. Answers are not saved.')}
        </Body>
        <View style={styles.questions}>
          {CASE_HELP_QUESTIONS.map((question) => (
            <Button fitWords keepPill
              key={question.key}
              label={t(question.label as NativeUiKey)}
              variant="secondary"
              disabled={busy} disabledReason={t('Wait for the current action to finish.')}
              busy={state.status === 'busy' && state.key === question.key}
              selected={state.status !== 'idle' && state.key === question.key}
              onPress={() => { void ask(question.key); }}
            />
          ))}
        </View>
        {state.status === 'answered' ? (
          <View accessibilityLiveRegion="polite" style={styles.answer}>
            <Text style={[styles.answerText, { color: theme.foreground }]}>{state.answer}</Text>
            {state.sources.length ? <Body muted>{t('Sources · {sources}', { sources: state.sources.join(', ') })}</Body> : null}
            <Body muted>{t('This answer is not saved to your Guide history.')}</Body>
          </View>
        ) : null}
        {state.status === 'failed' ? <Body accessibilityRole="alert">{t(state.message as NativeUiKey)}</Body> : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.sm },
  questions: { gap: spacing.sm },
  answer: { gap: spacing.xs },
  answerText: { fontSize: 16, lineHeight: 22 },
});
