// BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: on the Admin's Home, the
// chapters whose setup leaves nobody who can open a member's case. About the
// setup only; it never says whether a case exists. It cannot be dismissed and
// goes away when the gap is closed.
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { chapterGapWord, gapNeedsAdmin } from '../../../../../src/lib/caseReaders.js';
import { Body, Card, Heading } from '../../components/ui';
import { caseReadersText } from '../../lib/caseReadersCopy';
import { staffDeskHomeRole } from '../../lib/hatFunctions';
import { useNativeUi } from '../../lib/useNativeUi';
import { useDashboardReading } from '../../lib/workspaceReading';
import { loadChapterReaderGaps, type ChapterReaderGap } from '../../services/caseReaders';
import { useApp } from '../../state/AppProvider';
import { spacing } from '../../theme/tokens';

const SHOWN = 3;

export function ChapterCaseReadersCard() {
  const { mode, session, sessionRestricted, chosenStaffRole, authorizedRoles, dashboard } = useApp();
  const { language, t } = useNativeUi();
  const userID = session?.user.id;
  const reading = useDashboardReading(dashboard);
  const wanted = mode === 'authenticated' && Boolean(userID) && staffDeskHomeRole({ mode, sessionRestricted, chosenStaffRole, authorizedRoles }) === 'admin';
  const [gaps, setGaps] = useState<ChapterReaderGap[] | null | undefined>(undefined);
  useEffect(() => { setGaps(undefined); }, [wanted, userID]);
  // Recheck on a Home refresh, not when only the conversation list changes.
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    void loadChapterReaderGaps().then((value) => { if (live) setGaps(value); });
    return () => { live = false; };
  }, [wanted, userID, reading]);

  const say = caseReadersText(language);
  if (!wanted || gaps === undefined) return null;
  const open = gaps?.filter((gap) => gapNeedsAdmin(gap)) ?? [];
  if (gaps && !open.length) return null;
  return <Card>
    <View style={styles.stack}>
      <Heading level={3} fitWords>{t('Needs your attention')}</Heading>
      {gaps === null ? <Body>{say('caseReaders.home.unknown')}</Body> : <>
        {open.slice(0, SHOWN).map((gap) => <Body key={gap.chapterId}>{say(`caseReaders.chapter.${chapterGapWord(gap) as string}`, { chapter: gap.chapterName })}</Body>)}
        {open.length > SHOWN ? <Body>{say(open.length === SHOWN + 1 ? 'caseReaders.home.moreOne' : 'caseReaders.home.more', { count: open.length - SHOWN })}</Body> : null}
        <Body muted>{say('caseReaders.website')}</Body>
      </>}
    </View>
  </Card>;
}

const styles = StyleSheet.create({ stack: { gap: spacing.sm } });
