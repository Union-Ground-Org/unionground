// REQ-UNIONGROUND-DECISION-GUIDE-PHONE-SCREENS-20261218 (#14696): the
// decision guide attached to Home's unread announcement, drawn right under
// its card. Home's takeover read hands over the announcement's id only once
// the person is signed in and may read it; the guide is read under the same
// notice access (get_member_notice_decision_guides). A notice with no guide
// shows nothing; a guide that cannot be loaded or shown says so, and the
// announcement above stays as it was.
import { DecisionGuideSlot } from '../../components/DecisionGuideView';
import { noticeGuideRead, useNoticeDecisionGuides } from '../../services/decisionGuides';

export function HomeAnnouncementGuide({ broadcastID }: { broadcastID: string | null }) {
  const guides = useNoticeDecisionGuides(broadcastID ? [broadcastID] : []);
  const read = broadcastID ? noticeGuideRead(guides, broadcastID) : null;
  if (!read || read.status === 'none') return null;
  // The slot draws its own card-coloured box, so it needs no second card frame around it.
  return <DecisionGuideSlot read={read} />;
}
