import { View } from 'react-native';

import { Body, Heading } from '../components/ui';
import { useNativeUi } from '../lib/useNativeUi';
import { useApp } from '../state/AppProvider';
import { spacing } from '../theme/tokens';
import { StaffDeskFiguresCard } from './home/StaffDeskFiguresCard';
import { useStaffDeskTrends } from './home/useStaffDeskTrends';

const sameText = (text: string) => text;

// REQ-UNIONGROUND-PRESIDENT-TRENDS-CHAPTER-HISTORY-PHONE-RESOURCES-20261218
// (#14680, part b): the President desk's cases, votes and members by week,
// month or year, from the website's read (get_vp_desk_trends) in the staff
// desks' own card. The apps can arrive before that read does: while the
// database has none, the screen is what it was before, with no message and no
// Try again.
export function PresidentTrends({ chapterText = sameText }: { chapterText?: (text: string) => string }) {
  const { chapterMemberships, mode, organizationID, session, sessionRestricted } = useApp();
  const chapterID = chapterMemberships.find((entry) => entry.selected && entry.organizationID === organizationID)?.chapterID;
  if (mode !== 'authenticated' || !session || sessionRestricted || !organizationID || !chapterID) return null;
  // Figures belong to one person in one chapter; another starts empty.
  return <Trends key={JSON.stringify([session.user.id, organizationID, chapterID])} chapterText={chapterText} />;
}

function Trends({ chapterText }: { chapterText: (text: string) => string }) {
  const { t } = useNativeUi();
  const state = useStaffDeskTrends('vp');
  if (!state || state.missing) return null;
  return <View style={{ gap: spacing.md }}>
    <Heading level={2}>{t('Issues, votes and workers over time')}</Heading>
    <Body muted>{chapterText(t('This campaign\'s issues you can see, votes cast in ballots that closed for this campaign or the whole organization, and workers who joined and left. A period reads History unavailable when the records cannot show everyone who joined or left.'))}</Body>
    <StaffDeskFiguresCard role="vp" state={state} />
  </View>;
}
