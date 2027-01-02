import { Redirect, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { PinnedHeaderScreen } from '../../src/components/PinnedHeader';
import { Card, Notice, Screen } from '../../src/components/ui';
import { issueIntakeWaits } from '../../src/features/StaffCaseIntake';
import { issueWordsWait, WorkplaceIssueDetail } from '../../src/features/workplaceIssues/WorkplaceIssueDetail';
import { chapterBudgetCopy } from '../../src/lib/chapterBudgetCopy';
import { issueSurface } from '../../src/lib/plusSheetDrafts';
import { retainedWordsWait } from '../../src/lib/resumeDraftHolder';
import { useStaffPageKey, useWordsDropped } from '../../src/lib/rolesHeld';
import { useNativeUi } from '../../src/lib/useNativeUi';
import { workplaceIssueWords } from '../../src/lib/workplaceIssuesCopy';
import { SystemBButtons } from '../../src/theme/buttonSystem';
import type { IssueRefusal } from '../../src/services/workplaceIssues';
import { useApp } from '../../src/state/AppProvider';

// #14666 S3: one workplace issue, opened from the Steward
// desk's Workplace issues list. The issue draws the page around itself, so its
// title in the top bar and the page always come from the same read (#16739):
// a refusal by the server takes both. A sign-out, another account, a staff role
// that ended, a confirmed move to another chapter or a refusal by the server
// starts the whole page over,
// and a restricted session sees the step-up prompt and nothing of the issue.
// The server decides who may open it and says why it refused.

// The holder's three places for words that belong to one issue.
const wordsWait = (issueID: string) => Number(issueWordsWait(issueID)) + Number(issueIntakeWaits(issueID)) + Number(retainedWordsWait(issueSurface, (item) => item === issueID));

export default function WorkplaceIssueRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const issueID = typeof id === 'string' ? id : '';
  const { mode, session, sessionRestricted } = useApp();
  const { language } = useNativeUi();
  const { key, ended } = useStaffPageKey(`workplace-issue:${issueID}`);
  // The last refusal and how many there were, for the page it happened to.
  const [refusal, setRefusal] = useState<{ of: string; count: number; reason: IssueRefusal } | null>(null);
  const refused = refusal?.of === key ? refusal : null;
  // Unsaved words go with the role; a save that was already pressed is the server's to answer.
  const dropped = useWordsDropped(JSON.stringify([session?.user.id, issueID]), () => wordsWait(issueID));
  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  const frame = (title: string | null, page: ReactNode) => {
    const name = title ?? workplaceIssueWords(language, 'title');
    return (
      <PinnedHeaderScreen title={name} screenName={name} language={language}>
        <Screen>
          {dropped ? <Card><Notice fitWords accessibilityRole="alert">{chapterBudgetCopy(language).discardBody}</Notice></Card> : null}
          {page}
        </Screen>
      </PinnedHeaderScreen>
    );
  };
  return (
    <SystemBButtons enabled>
      <WorkplaceIssueDetail key={`${key} ${refused?.count ?? 0}`} issueID={issueID} accessEnded={ended} refused={refused?.reason}
        onRefused={(reason) => setRefusal((last) => ({ of: key, count: (last?.count ?? 0) + 1, reason }))} frame={frame} />
    </SystemBButtons>
  );
}
