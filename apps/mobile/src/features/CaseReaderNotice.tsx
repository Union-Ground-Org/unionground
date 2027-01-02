import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Body, Button, Notice } from '../components/ui';
import { caseReadersText } from '../lib/caseReadersCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { loadMyCaseReaders, type CaseReaderContact, type CaseReaders } from '../services/caseReaders';
import { useApp } from '../state/AppProvider';
import { useAppActive } from '../state/useAppActive';
import { spacing } from '../theme/tokens';

// BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: who can open the member's
// case. `caseId` null asks for the chapter they have open. Null while it is on its way.
export function useMyCaseReaders(wanted: boolean, caseId: string | null, detail?: object): CaseReaders | null {
  const { mode, sampleHat, storeDemo, dashboard, organizationID, session, sessionRestricted, privacyCovered, refreshing } = useApp();
  const sample = Boolean(sampleHat || storeDemo);
  const ready = wanted && mode === 'authenticated' && !sessionRestricted && !privacyCovered && !refreshing;
  const userID = session?.user.id;
  const member = dashboard?.member;
  const cases = dashboard?.cases;
  // A refreshed dashboard or detail can have the same case ID and assignees
  // but different coverage. Never show the previous answer during that read.
  // A new conversation replaces the dashboard but not the member or cases.
  const request = useMemo(() => ({ ready, sample, caseId, userID, organizationID, member, cases, detail }),
    [ready, sample, caseId, userID, organizationID, member, cases, detail]);
  const [result, setResult] = useState<{ request: typeof request; answer: CaseReaders } | null>(null);
  useEffect(() => {
    if (!request.ready || request.sample) return undefined;
    let live = true;
    const publish = (answer: CaseReaders) => { if (live) setResult({ request, answer }); };
    void loadMyCaseReaders(request.caseId).then(publish, () => publish({ state: 'unknown', contact: null }));
    return () => { live = false; };
  }, [request]);
  if (!ready) return null;
  if (sample) return { state: 'open', contact: null };
  return result?.request === request ? result.answer : null;
}

/** The sentence for a case that nobody can open, or that could not be checked; null when somebody can. */
export function useCaseReaderSentence(answer: CaseReaders | null): string | null {
  const { language } = useNativeUi();
  const say = caseReadersText(language);
  if (answer?.state === 'unknown') return say('caseReaders.unknown');
  if (answer?.state !== 'nobody') return null;
  return answer.contact
    ? say('caseReaders.nobody', { contact: say(`caseReaders.contact.${answer.contact.kind}`) })
    : say('caseReaders.nobodyInPerson');
}

export function CaseReaderContactButton({ contact }: { contact: CaseReaderContact }) {
  const router = useRouter();
  const { language } = useNativeUi();
  return <Button label={caseReadersText(language)(`caseReaders.write.${contact.kind}`)} variant="secondary" fitWords onPress={() => {
    if (contact.kind === 'steward') router.push({ pathname: '/messages', params: { show: 'case' } });
    else router.push({ pathname: '/officer-contact', params: { to: contact.person.id } } as never);
  }} />;
}

/** In the filing sheet, before it is sent (no `caseId`) and on its receipt. Never
 * blocks, and has no button: a page opened from here would stand behind the sheet. */
export function CaseReaderFilingNotice({ practice = false, caseId = null }: { practice?: boolean; caseId?: string | null }) {
  const focused = useIsFocused();
  const active = useAppActive();
  const sentence = useCaseReaderSentence(useMyCaseReaders(!practice && focused && active, caseId));
  return sentence ? <Notice announce={false}>{sentence}</Notice> : null;
}

/** Beside "On this case", while nobody holds the member's case. */
export function CaseReaderUnassigned({ answer }: { answer: CaseReaders | null }) {
  const sentence = useCaseReaderSentence(answer);
  if (!sentence) return null;
  return <View style={styles.stack}>
    <Body>{sentence}</Body>
    {answer?.state === 'nobody' && answer.contact ? <CaseReaderContactButton contact={answer.contact} /> : null}
  </View>;
}

const styles = StyleSheet.create({ stack: { gap: spacing.sm } });
