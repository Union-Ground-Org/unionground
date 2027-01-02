import { useId } from 'react';
import { useAccessibilityAnnouncementQueue } from './announce';
import { useSaidInFront } from './outcomeAnnouncement';

// A refusal or failure line marked only accessibilityRole="alert" is spoken by
// neither screen reader: iOS maps the role to no trait and Android only names
// it (#10918). A live region does not fix it on Android under Fabric: a newly
// mounted Text gets its live-region mode while detached, and a View that only
// sets the region is flattened away. So the line is announced explicitly, on
// both platforms, through the shared announcement queue (VoiceOver queued,
// TalkBack's plain announcement), and the line itself carries no live region,
// so it is heard once.
//
// `attempt` names the event that produced the line: the same words from a new
// attempt (a second Save with the same refusal) are spoken again, while an
// ordinary re-render stays quiet.
//
// It waits like every notice: nothing is said behind the app lock, the session
// check, a sign-out, a role switch or another page. A line still drawn when the
// page is back in front is said then. And like a notice it never takes private
// words (outcomeAnnouncement.ts says why): no name, typed text or number.
export function useAlertAnnouncement(message: string | null | undefined, attempt?: unknown): void {
  const announce = useAccessibilityAnnouncementQueue(`alert-line:${useId()}`);
  useSaidInFront(announce, message || null, message || null, attempt, true);
}
