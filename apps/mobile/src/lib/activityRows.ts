import { presentRoleNotice } from '../../../../src/lib/roleNoticeCopy.js';
import { presentChannelReminderNotice } from '../../../../src/lib/channelReminderNoticeCopy.js';
import { matchSetbackNotice } from '../../../../src/lib/setbackNoticeCopy.js';
import { ACCOUNT_DELETED_NOTICE_KEY, accountDeletedNotice } from '../../../../src/lib/accountDeletedNoticeCopy.js';
import { filingDateNotice } from '../../../../src/lib/filingDateNoticeCopy.js';
import type { MemberNotification } from '../models/member';
import { nativeUiText, type NativeLanguage, type NativeUiKey, type NativeUiText } from './nativeUiCopy';
import { isOneCaseNotice } from '../../../../src/lib/notificationDestinations.js';
import { formStewardNotice } from '../../../../src/lib/formsWithoutSteward.js';
import { notificationDestination, STEWARD_ALERT_NOTICE_COPY_KEY, TASK_MESSAGE_NOTICE_DESTINATION } from './notificationKinds';

const systemNotices: readonly (readonly [string, NativeUiKey, NativeUiKey])[] = [
  ['appointments', 'One-on-one coming up', 'You have a one-on-one within the next day. Open One-on-ones for the details.'],
  ['appointments', 'One-on-one soon', 'Your one-on-one starts within the hour. Open One-on-ones for the details.'],
  ['messages', 'New message', 'You have a new message in Union Ground.'],
  ['messages', 'Scheduled message not sent', "Your campaign has no committee member assigned yet, so a message you scheduled was not sent. To reach someone now, contact your campaign's officers, such as the campaign chair or an Admin."],
  ['messages', 'New private message', 'Someone wrote to you in a private conversation. Open Messages to read it.'],
  ['general', 'New message from your committee member', 'Open Messages to read it.'],
  ['cases', 'A committee member is on it', 'A committee member acknowledged your request for backup. Open Learn to see your request.'],
  ['general', 'Message reminder', 'Open Messages to review your reminder.'],
  ['cases', "A worker needs the committee's support", "A worker just asked for the committee's support. Open the Committee desk to respond."],
  // #15838: the urgent-alert request. The words name no member and no situation.
  ['cases', 'A worker sent an urgent alert', 'Open Worker support, then Emergency rights, to see it.'],
  ['votes', 'Voting is open', 'A new vote is open. Open Voting to cast your vote.'],
  ['votes', 'Voting closes soon', 'A vote you can take part in closes within a day. Open Voting to cast your vote.'],
  ['votes', 'Vote results are in', 'Results are available for a recent vote. Open Voting to see them.'],
];

// #11607, ledger 1031: member notices from events, the deadline sweep,
// appointments and case outcomes (private.notification_copy). Each is matched
// on its exact stored kind, English title and body, and shown through
// Activity-only keys, so no other screen's catalogue lookup can turn a
// person's words that equal one of these sentences into Spanish.
const activityNotices: readonly (readonly [string, string, string, NativeUiKey, NativeUiKey])[] = [
  ['events', 'New union meeting', 'A new meeting was posted. Open Meetings for the details.', 'activity.event.created.title', 'activity.event.created.body'],
  ['events', 'Meeting coming up', 'A meeting you RSVPed to starts within the next day. Open Meetings for the details.', 'activity.event.reminder.title', 'activity.event.reminder.body'],
  ['events', 'A meeting was rescheduled', 'A meeting you RSVPed to changed its time. Open Meetings for the new details.', 'activity.event.rescheduled.title', 'activity.event.rescheduled.body'],
  ['events', 'A meeting you signed up for was cancelled', 'Open Meetings to see which one and why.', 'activity.event.cancelled.title', 'activity.event.cancelled.body'],
  ['events', 'A cancelled meeting is back on', 'Open Meetings to see the details again.', 'activity.event.restored.title', 'activity.event.restored.body'],
  ['deadlines', 'Issue deadline today', 'An issue deadline is due today. Open Issues for the details.', 'activity.deadline.today.title', 'activity.deadline.today.body'],
  ['deadlines', 'Issue deadline tomorrow', 'An issue deadline is tomorrow. Open Issues for the details.', 'activity.deadline.tomorrow.title', 'activity.deadline.tomorrow.body'],
  ['appointments', 'One-on-one confirmed', 'Your one-on-one is booked. Open One-on-ones for the details.', 'activity.appointment.booked.title', 'activity.appointment.booked.body'],
  ['appointments', 'A one-on-one was cancelled', 'Open One-on-ones to see your updated schedule.', 'activity.appointment.cancelled.title', 'activity.appointment.cancelled.body'],
  ['appointments', 'A one-on-one was rescheduled', 'Open One-on-ones to see the new time.', 'activity.appointment.rescheduled.title', 'activity.appointment.rescheduled.body'],
  ['appointments', 'Your one-on-one assignment changed', 'Open One-on-ones to review the current details.', 'activity.appointment.reassigned.title', 'activity.appointment.reassigned.body'],
  ['cases', 'Your issue was resolved', 'Open Issues to see how it ended.', 'activity.case.resolved.title', 'activity.case.resolved.body'],
  ['cases', 'There is a change of committee member on your issue', 'Open Issues to see who it is now. Its steps, deadlines, notes and documents stay on the issue.', 'activity.case.steward_changed.title', 'activity.case.steward_changed.body'],
  ['cases', 'Your issue has a committee member now', 'Open Issues to see who it is.', 'activity.case.steward_first.title', 'activity.case.steward_first.body'],
  ['cases', 'A committee member asks you to take over an issue', 'Open your issue list to accept or decline.', 'activity.case.handoff.offered.title', 'activity.case.handoff.offered.body'],
  ['cases', 'Your issue handoff was accepted', 'The other committee member has the issue now, with everything on it.', 'activity.case.handoff.accepted.title', 'activity.case.handoff.accepted.body'],
  ['cases', 'Your issue handoff was declined', 'The issue is still yours. Choose another committee member, or ask the campaign lead.', 'activity.case.handoff.declined.title', 'activity.case.handoff.declined.body'],
  ['cases', 'Your issue was reopened', 'A practice resolution was undone. Open Issues to see its current status.', 'activity.case.reopened.title', 'activity.case.reopened.body'],
  // #15811: a case changed hands or was opened for a member (private.notify_case_assignments).
  ['cases', 'An issue was assigned to you', 'Open the Committee desk to see it.', 'activity.case.steward.assigned.title', 'activity.case.steward.assigned.body'],
  // A new case nobody holds yet (private.notify_new_case).
  ['cases', 'A new issue is in your Issue queue', 'Open the Issue queue to see it.', 'activity.case.queue.new.title', 'activity.case.queue.new.body'],
  ['cases', 'A new issue is in another campaign', 'The Issue queue lists it while that campaign is open.', 'activity.case.queue.new.other_chapter.title', 'activity.case.queue.new.other_chapter.body'],
  ['cases', 'A new issue is waiting for a committee member', 'Open the Committee desk to see it.', 'activity.case.waiting.new.title', 'activity.case.waiting.new.body'],
  ['cases', 'A new issue is waiting in another campaign', 'Look on the Committee desk. Some issues show only while that campaign is open.', 'activity.case.waiting.new.other_chapter.title', 'activity.case.waiting.new.other_chapter.body'],
  ['cases', 'An issue is no longer assigned to you', 'Open the Committee desk to see the issues you have now.', 'activity.case.steward.ended.title', 'activity.case.steward.ended.body'],
  ['cases', 'An issue was assigned to you', 'Open the Issue queue to see it.', 'activity.case.coordinator.assigned.title', 'activity.case.coordinator.assigned.body'],
  ['cases', 'An issue is no longer assigned to you', 'Open the Issue queue to see the issues you have now.', 'activity.case.coordinator.ended.title', 'activity.case.coordinator.ended.body'],
  ['cases', 'Several of your issues changed hands', 'Open the Committee desk to see the issues you have now.', 'activity.case.steward.several.title', 'activity.case.steward.several.body'],
  ['cases', 'Several of your issues changed hands', 'Open the Issue queue to see the issues you have now.', 'activity.case.coordinator.several.title', 'activity.case.coordinator.several.body'],
  // #15957: a case the open chapter does not list (private.case_on_own_list).
  ['cases', 'An issue in another campaign was assigned to you', 'The Committee desk lists it while a campaign where you are a committee member is open.', 'activity.case.steward.assigned.other_chapter.title', 'activity.case.steward.assigned.other_chapter.body'],
  ['cases', 'An issue in another campaign was assigned to you', 'The Issue queue lists it while that campaign is open.', 'activity.case.coordinator.assigned.other_chapter.title', 'activity.case.coordinator.assigned.other_chapter.body'],
  ['cases', 'Several of your issues changed hands', 'The Committee desk lists the issues you have now while a campaign where you are a committee member is open.', 'activity.case.steward.several.other_chapter.title', 'activity.case.steward.several.other_chapter.body'],
  ['cases', 'Several of your issues changed hands', 'The Issue queue lists each of them while its campaign is open.', 'activity.case.coordinator.several.other_chapter.title', 'activity.case.coordinator.several.other_chapter.body'],
  // And one that no list of theirs shows.
  ['cases', 'An issue was assigned to you', 'Your Committee desk does not list it. Ask the person who assigned it.', 'activity.case.steward.assigned.unlisted.title', 'activity.case.steward.assigned.unlisted.body'],
  ['cases', 'An issue was assigned to you', 'Your Issue queue does not list it. Ask the person who assigned it.', 'activity.case.coordinator.assigned.unlisted.title', 'activity.case.coordinator.assigned.unlisted.body'],
  ['cases', 'Several of your issues changed hands', 'Your Committee desk does not list all of them. Ask the person who assigned them.', 'activity.case.steward.several.unlisted.title', 'activity.case.steward.several.unlisted.body'],
  ['cases', 'Several of your issues changed hands', 'Your Issue queue does not list all of them. Ask the person who assigned them.', 'activity.case.coordinator.several.unlisted.title', 'activity.case.coordinator.several.unlisted.body'],
  ['cases', 'An issue was opened for you', 'Open My issues to see it and who is on it.', 'activity.case.member.opened.title', 'activity.case.member.opened.body'],
  // #15867: staff added a note, moved the case, or did several things at once (private.notify_case_member).
  ['cases', 'There is a new note on your issue', 'Open My issues to read it.', 'activity.case.member.note.title', 'activity.case.member.note.body'],
  ['cases', 'Your issue moved to another step', 'Open My issues to see where it stands.', 'activity.case.member.step.title', 'activity.case.member.step.body'],
  ['cases', 'There are several changes in My issues', 'Open My issues to see them.', 'activity.case.member.changes.title', 'activity.case.member.changes.body'],
  // #16618: staff closed or reopened a case, or wrote how it ended (private.tell_case_status_change).
  ['cases', 'Your issue was closed', 'Open My issues to see it. Any deadline on it keeps running.', 'activity.case.member.closed.title', 'activity.case.member.closed.body'],
  ['cases', 'Several of your issues were closed', 'Open My issues to see them. Any deadline on them keeps running.', 'activity.case.member.closed.several.title', 'activity.case.member.closed.several.body'],
  ['cases', 'Your issue is open again', 'Open My issues to see where it stands.', 'activity.case.member.reopened.title', 'activity.case.member.reopened.body'],
  ['cases', 'Several of your issues are open again', 'Open My issues to see where they stand.', 'activity.case.member.reopened.several.title', 'activity.case.member.reopened.several.body'],
  ['cases', 'There is news about how your issue ended', 'Open My issues to read it.', 'activity.case.member.outcome.title', 'activity.case.member.outcome.body'],
  ['cases', 'An issue assigned to you was closed', 'Open the Committee desk to see it. Any deadline on it keeps running.', 'activity.case.steward.closed.title', 'activity.case.steward.closed.body'],
  ['cases', 'Several issues assigned to you were closed', 'Open the Committee desk to see them. Any deadline on them keeps running.', 'activity.case.steward.closed.several.title', 'activity.case.steward.closed.several.body'],
  ['cases', 'An issue assigned to you is open again', 'Open the Committee desk to see it.', 'activity.case.steward.reopened.title', 'activity.case.steward.reopened.body'],
  ['cases', 'Several issues assigned to you are open again', 'Open the Committee desk to see them.', 'activity.case.steward.reopened.several.title', 'activity.case.steward.reopened.several.body'],
  // #16739: the same for a Steward whose open chapter does not list the case (private.case_on_own_list).
  ['cases', 'An issue assigned to you was closed', 'The Committee desk lists it while a campaign where you are a committee member is open. Any deadline on it keeps running.', 'activity.case.steward.closed.other_chapter.title', 'activity.case.steward.closed.other_chapter.body'],
  ['cases', 'An issue assigned to you was closed', 'Your Committee desk does not list it. Ask your campaign lead about it. Any deadline on it keeps running.', 'activity.case.steward.closed.unlisted.title', 'activity.case.steward.closed.unlisted.body'],
  ['cases', 'Several issues assigned to you were closed', 'The Committee desk lists them while a campaign where you are a committee member is open. Any deadline on them keeps running.', 'activity.case.steward.closed.several.other_chapter.title', 'activity.case.steward.closed.several.other_chapter.body'],
  ['cases', 'Several issues assigned to you were closed', 'Your Committee desk does not list all of them. Ask your campaign lead about them. Any deadline on them keeps running.', 'activity.case.steward.closed.several.unlisted.title', 'activity.case.steward.closed.several.unlisted.body'],
  ['cases', 'An issue assigned to you is open again', 'The Committee desk lists it while a campaign where you are a committee member is open.', 'activity.case.steward.reopened.other_chapter.title', 'activity.case.steward.reopened.other_chapter.body'],
  ['cases', 'An issue assigned to you is open again', 'Your Committee desk does not list it. Ask your campaign lead about it.', 'activity.case.steward.reopened.unlisted.title', 'activity.case.steward.reopened.unlisted.body'],
  ['cases', 'Several issues assigned to you are open again', 'The Committee desk lists them while a campaign where you are a committee member is open.', 'activity.case.steward.reopened.several.other_chapter.title', 'activity.case.steward.reopened.several.other_chapter.body'],
  ['cases', 'Several issues assigned to you are open again', 'Your Committee desk does not list all of them. Ask your campaign lead about them.', 'activity.case.steward.reopened.several.unlisted.title', 'activity.case.steward.reopened.several.unlisted.body'],
  // #15783: a member handoff was sent or answered (private.notify_member_handoff).
  ['general', 'You are asked to look after a worker', 'Open Worker support to accept or decline.', 'activity.member_handoff.offered.title', 'activity.member_handoff.offered.body'],
  ['general', 'Your worker handoff was accepted', 'The other committee member looks after the worker now.', 'activity.member_handoff.accepted.title', 'activity.member_handoff.accepted.body'],
  ['general', 'Your worker handoff was declined', 'Nothing changed for the worker. Choose another committee member in Worker support.', 'activity.member_handoff.declined.title', 'activity.member_handoff.declined.body'],
  // #15796: a learning-period undo took an assignment back (private.notify_case_assignment_undone).
  ['cases', 'A practice change to your issues was undone', 'Open the Committee desk to see the issues you have now.', 'activity.case.steward.undone.title', 'activity.case.steward.undone.body'],
  ['cases', 'A practice change to your issues was undone', 'Open the Issue queue to see the issues you have now.', 'activity.case.coordinator.undone.title', 'activity.case.coordinator.undone.body'],
  ['appointments', 'Worker one-on-one soon', 'A one-on-one on your committee member schedule starts within the hour.', 'activity.appointment.steward.reminder.title', 'activity.appointment.steward.reminder.body'],
  // #14110 (#13840, P5): support.accommodation.updated, worded as stored.
  ['general', 'Your request in Worker support has an update', 'Open Worker support to see where it stands.', 'activity.support.accommodation.updated.title', 'activity.support.accommodation.updated.body'],
  ['messages', 'A campaign channel post matched one of your keywords', 'Open Messages to read it.', 'activity.channel.keyword.title', 'activity.channel.keyword.body'],
  // #16000: a message between a member and a Steward (private.notification_copy).
  ['messages', 'New message from your committee member', 'Open Messages to read it.', 'activity.steward.message.title', 'activity.steward.message.body'],
  ['messages', 'New message from a worker', 'Open Messages to read it.', 'activity.member.message.title', 'activity.member.message.body'],
  ['general', 'Low turnout on a poll', 'A poll you created closed with low participation. Open the app for details.', 'activity.poll.low_participation.title', 'activity.poll.low_participation.body'],
  ['tasks', 'A specialized task was created', 'Open Tasks to review the new work.', 'activity.task.template.created.title', 'activity.task.template.created.body'],
  ['tasks', 'A task workflow changed', 'Open Tasks to review the current step.', 'activity.task.template.flow_changed.title', 'activity.task.template.flow_changed.body'],
  ['general', 'An automation needs your attention', 'A follow-up task was created for work you are responsible for. Open Tasks to review it.', 'activity.automation.routed.title', 'activity.automation.routed.body'],
  // Account security notices (security.member_pin_*, mfa.enrolled).
  ['general', 'Two-step sign-in was turned on', 'An authenticator was added to your account. If this was not you, contact your local office immediately — an admin can remove it and sign out any open sessions.', 'activity.security.mfa_enrolled.title', 'activity.security.mfa_enrolled.body'],
  // Staff notices from the deadline sweep and the casework reminder job.
  ['deadlines', 'Assigned issue deadline today', 'A deadline on an issue assigned to you is due today. Open Issue work for the details.', 'activity.deadline.staff.today.title', 'activity.deadline.staff.today.body'],
  ['deadlines', 'Assigned issue deadline tomorrow', 'A deadline on an issue assigned to you is tomorrow. Open Issue work for the details.', 'activity.deadline.staff.tomorrow.title', 'activity.deadline.staff.tomorrow.body'],
  ['deadlines', 'An issue deadline reminder is due', 'Open Issue work to review the deadline on your issue list.', 'activity.casework.deadline_reminder.title', 'activity.casework.deadline_reminder.body'],
  // Scheduled casework notices: the retaliation-timing detector, the unfair
  // labor practice deadline sweep, coordinator escalations and due reminders.
  ['cases', 'Your committee member has been notified', 'A possible retaliation concern on your issue was sent to your committee member for review.', 'activity.retaliation.member.title', 'activity.retaliation.member.body'],
  ['cases', 'A possible retaliation pattern was flagged', 'Open Issue work to review the flagged issue and confirm or dismiss it.', 'activity.retaliation.staff.title', 'activity.retaliation.staff.body'],
  ['deadlines', 'An issue deadline is close', 'An issue deadline you coordinate is due soon. Open Issue work to review it.', 'activity.escalation.critical.title', 'activity.escalation.critical.body'],
  ['deadlines', 'An issue deadline is overdue', 'An issue deadline you coordinate has passed. Open Issue work to review it.', 'activity.escalation.overdue.title', 'activity.escalation.overdue.body'],
  ['cases', 'An issue work reminder is due', 'Open Issue work to review your reminders.', 'activity.casework.reminder_due.title', 'activity.casework.reminder_due.body'],
  ['forms', 'Group workplace issue approved', 'A group workplace issue you co-signed was approved by a committee member.', 'activity.cosign.approved.title', 'activity.cosign.approved.body'],
  // Co-sign notices that a person's own action in the demo produces.
  ['forms', 'Co-sign invitation', 'A worker invited you to co-sign a group workplace issue. Open Forms to review and accept or decline.', 'activity.cosign.invited.title', 'activity.cosign.invited.body'],
  ['forms', 'Co-signer accepted', 'A worker accepted your invitation to co-sign your group workplace issue.', 'activity.cosign.accepted.title', 'activity.cosign.accepted.body'],
  ['forms', 'Re-affirm your co-signature', 'A group workplace issue you co-signed was edited. Please review and re-affirm your co-signature.', 'activity.cosign.reaffirm.title', 'activity.cosign.reaffirm.body'],
  ['forms', 'Co-signer withdrew', 'A co-signer withdrew from your group workplace issue.', 'activity.cosign.withdrew.title', 'activity.cosign.withdrew.body'],
];

// #13855, area 1: single-line notices (empty body) stored in the recipient's
// language at delivery; matched on exact kind, title and empty body so no
// authored or mismatched row is ever rewritten.
const singleLineActivityNotices: readonly (readonly [string, string, NativeUiKey])[] = [
  ['general', 'Your committee member changed', 'activity.member_support.steward_changed.title'],
];

// A task or event reminder carries its source's title, as stored, inside the
// body (dispatch_due_workflow_reminders); only the text around it changes.
const workflowReminders = new Map<string, readonly [NativeUiKey, NativeUiKey]>([
  ['Task reminder', ['activity.reminder.task.title', 'activity.reminder.task.{title}.body']],
  ['Meeting reminder', ['activity.reminder.event.title', 'activity.reminder.event.{title}.body']],
]);
const workflowReminderBody = /^Reminder for ([\s\S]*\S[\s\S]*)\. Open Reminders for details\.$/;
// A case-note mention opens with the mentioning person's stored name.
const caseNoteMentionTitleSuffix = ' mentioned you on an issue note';
const caseNoteMentionBody = 'Open Issue work to read the note.';

// Split stored text that names two things someone wrote (a record and an
// event, a person and a chapter) at a fixed separator. The rendered body alone
// cannot tell which occurrence the writer put there, and a writer accepts a
// whitespace-only field, so any second candidate split (overlapping ones
// included, "Notes for for Staff") keeps the stored copy, blank sides or not
// (the read of #12323). The one split must leave both sides non-blank
// (String#trim treats a non-breaking space as blank).
function uniqueSplit(text: string, separator: string): readonly [string, string] | null {
  const at = text.indexOf(separator);
  if (at < 0 || text.indexOf(separator, at + 1) >= 0) return null;
  const left = text.slice(0, at);
  const right = text.slice(at + separator.length);
  return left.trim() && right.trim() ? [left, right] : null;
}

// The text between a fixed prefix and suffix, when it is not blank.
function between(text: string, prefix: string, suffix: string): string | null {
  if (!text.startsWith(prefix) || !text.endsWith(suffix) || text.length < prefix.length + suffix.length) return null;
  const middle = text.slice(prefix.length, text.length - suffix.length);
  return middle.trim() ? middle : null;
}

// The meeting-materials notice names a record and an event someone titled;
// both are kept exactly as stored.
const minutesPreEventSuffix = ' is ready to review before the meeting.';
function minutesPreEventTitles(body: string): { record: string; event: string } | null {
  const titles = between(body, '', minutesPreEventSuffix);
  const split = titles === null ? null : uniqueSplit(titles, ' for ');
  return split ? { record: split[0], event: split[1] } : null;
}

// #11607: member requests and published minutes (kind general). Names,
// chapters and titles are kept exactly as stored; only the template around
// them is translated.
type FilledNotice = { title: NativeUiKey; body: NativeUiKey; values: Record<string, string> };
const decideRequests = ' Approve or decline it under Requests.';
function generalNotice(title: string, body: string): FilledNotice | null {
  switch (title) {
    case 'Role requested': {
      const head = between(body, '', `.${decideRequests}`);
      const split = head === null ? null : uniqueSplit(head, ' asked for a staff role in ');
      return split ? { title: 'activity.requests.access_requested.title', body: 'activity.requests.access_requested.{member}.{chapter}.body', values: { member: split[0], chapter: split[1] } } : null;
    }
    case 'Role request approved':
    case 'Role request not approved': {
      const approved = title === 'Role request approved';
      const chapter = between(body, 'Your request for a staff role in ', approved ? ' was approved.' : ' was not approved.');
      if (chapter === null) return null;
      return approved
        ? { title: 'activity.requests.access_approved.title', body: 'activity.requests.access_approved.{chapter}.body', values: { chapter } }
        : { title: 'activity.requests.access_declined.title', body: 'activity.requests.access_declined.{chapter}.body', values: { chapter } };
    }
    case 'Invitation suggested': {
      const head = between(body, '', `.${decideRequests}`);
      const split = head === null ? null : uniqueSplit(head, ' suggested inviting someone to ');
      return split ? { title: 'activity.requests.invitation_suggested.title', body: 'activity.requests.invitation_suggested.{member}.{chapter}.body', values: { member: split[0], chapter: split[1] } } : null;
    }
    case 'Invitation suggestion approved':
    case 'Invitation suggestion not approved': {
      const approved = title === 'Invitation suggestion approved';
      const middle = between(body, 'Your suggestion to invite ', approved ? ' was approved, and the invitation is on its way.' : ' was not approved.');
      const split = middle === null ? null : uniqueSplit(middle, ' to ');
      if (!split) return null;
      const values = { name: split[0], chapter: split[1] };
      return approved
        ? { title: 'activity.requests.suggestion_approved.title', body: 'activity.requests.suggestion_approved.{name}.{chapter}.body', values }
        : { title: 'activity.requests.suggestion_declined.title', body: 'activity.requests.suggestion_declined.{name}.{chapter}.body', values };
    }
    case 'Meeting minutes published': {
      const minutes = between(body, '', ' is ready in My campaign, under The record.');
      return minutes === null ? null : { title: 'activity.minutes.published.title', body: 'activity.minutes.published.{title}.body', values: { title: minutes } };
    }
    // Chapter leadership claims (governance.leadership_claim.*).
    case 'Campaign leadership claim to review': {
      const middle = between(body, 'A worker claimed campaign admin for ', ' hours unless an organization admin rejects it under Admin, Governance.');
      const split = middle === null ? null : uniqueSplit(middle, ' because its leaders have been inactive. It takes effect in ');
      return split ? { title: 'activity.governance.claim_submitted.title', body: 'activity.governance.claim_submitted.{chapter}.{hours}.body', values: { chapter: split[0], hours: split[1] } } : null;
    }
    case 'Campaign leadership claim not approved': {
      const chapter = between(body, 'An organization admin rejected your claim to lead ', '.');
      return chapter === null ? null : { title: 'activity.governance.claim_rejected.title', body: 'activity.governance.claim_rejected.{chapter}.body', values: { chapter } };
    }
    case 'You are now a campaign admin': {
      const chapter = between(body, 'Your claim to lead ', ' took effect. You now hold the campaign admin role.');
      return chapter === null ? null : { title: 'activity.governance.claim_granted.title', body: 'activity.governance.claim_granted.{chapter}.body', values: { chapter } };
    }
    case 'Campaign leadership claim took effect': {
      const chapter = between(body, 'A worker became campaign admin of ', ' after the cooling-off window ended.');
      return chapter === null ? null : { title: 'activity.governance.claim_granted_admins.title', body: 'activity.governance.claim_granted_admins.{chapter}.body', values: { chapter } };
    }
    case 'Campaign leadership claim closed': {
      const chapter = between(body, 'Your claim to lead ', ' did not take effect because the campaign no longer qualifies.');
      return chapter === null ? null : { title: 'activity.governance.claim_lapsed.title', body: 'activity.governance.claim_lapsed.{chapter}.body', values: { chapter } };
    }
    default:
      return mentorPairingNotice(title, body);
  }
}

// member.mentor_pairing names the new member in the title and the body, and
// the chapter in the body; both are kept exactly as stored.
function mentorPairingNotice(title: string, body: string): FilledNotice | null {
  const name = between(title, 'Pair ', ' with a mentor');
  if (name === null) return null;
  const chapter = between(body, `${name} joined `, '. Open Worker support, then Mentorship, to pair them with a mentor.');
  return chapter === null ? null : { title: 'activity.member.mentor_pairing.{name}.title', body: 'activity.member.mentor_pairing.{name}.{chapter}.body', values: { name, chapter } };
}

// Task notices that open with the acting person's stored name (task.deleted,
// task.restored, task.unassigned). Only the template text around the name is
// translated; the name is kept exactly as stored.
const taskNameNotices: readonly (readonly [string, string, NativeUiKey, NativeUiKey])[] = [
  ['A task was archived', ' archived a task that was on your list.', 'activity.task.deleted.title', 'activity.task.deleted.{name}.body'],
  ['A task is back on your list', ' restored an archived task.', 'activity.task.restored.title', 'activity.task.restored.{name}.body'],
  ['A task moved off your list', ' reassigned it. Nothing is owed by you.', 'activity.task.unassigned.title', 'activity.task.unassigned.{name}.body'],
];

// The deadline sweep's 7- and 3-day notice carries its day count in the body;
// the website accepts the same counts (src/lib/notificationBody.js).
const caseDeadlineDays = /^An issue deadline is ([2-7]) days away\. Open Issues for the details\.$/;
// The staff notice counts 2 to 30 days, as the website accepts them.
const staffDeadlineDays = /^A deadline on an issue assigned to you is ([2-9]|[12][0-9]|30) days away\. Open Issue work for the details\.$/;
// The same two notices as stored in Spanish (private.notification_copy), with
// the same day counts.
const spanishCaseDeadlineDays = /^El plazo de un asunto vence en ([2-7]) días\. Abre Asuntos para ver los detalles\.$/;
const spanishStaffDeadlineDays = /^Un plazo de un asunto asignado a ti vence en ([2-9]|[12][0-9]|30) días\. Abre Seguimiento de asuntos para ver los detalles\.$/;

// Already delivered Spanish rows keep their stored copy. Recognize only the
// legacy ballot templates when correcting the old destination name.
const oldSpanishBallotBodies = new Map([
  ['La votación está abierta', 'Hay una nueva votación abierta. Abre Voz para emitir tu voto.'],
  ['La votación cierra pronto', 'Una votación en la que puedes participar cierra en menos de un día. Abre Voz para emitir tu voto.'],
  ['Resultados de la votación', 'Ya están los resultados de una votación reciente. Abre Voz para verlos.'],
]);

// Recognize the stored system templates, including Spanish notices sent
// before #11316 distinguished informal polls from ballots.
const storedPollResults = new Map([
  ['Poll results are ready', 'A poll you voted in has closed. Open the app to see the results.'],
  ['Los resultados de la votación están listos', 'Una votación en la que participaste cerró. Abre la app para ver los resultados.'],
  ['Ya están disponibles los resultados de la encuesta', 'Una encuesta en la que participaste cerró. Abre la app para ver los resultados.'],
]);

const staffReassignmentDirection = 'Open One-on-ones to review your current schedule.';
const staffReassignmentTitles = new Map<string, NativeUiKey>([
  ['A one-on-one was assigned to you', 'activity.appointment.steward.reassigned_new.title'],
  ['A one-on-one moved off your schedule', 'activity.appointment.steward.reassigned_previous.title'],
]);

// Older appointment rows can lack the copy key. Match the exact staff-only
// bodies so those rows cannot link to the booking member's Appointments.
const staffAppointmentDirections = new Set([
  'Open your Committee desk to see your schedule.',
  'Abre el Escritorio del comité para ver tu agenda.',
  'Open your Committee desk to see your updated schedule.',
  'Abre el Escritorio del comité para ver tu agenda actualizada.',
  'Open your Committee desk to see the new time.',
  'Abre el Escritorio del comité para ver el nuevo horario.',
  staffReassignmentDirection,
  'Abre Reuniones individuales para revisar tu agenda actual.',
]);
const staffAppointmentReminderBodies = new Set([
  'A one-on-one on your committee member schedule starts within the hour.',
  'Una reunión individual de tu agenda de miembro del comité comienza dentro de una hora.',
]);

const taskMessageTitleSuffixes = new Map([
  ['Open Tasks to read the private conversation.', ' wrote about a task you are on'],
  ['Abre Tareas para leer la conversación privada.', ' escribió sobre una tarea tuya'],
]);

// Delivered notices carry the recipient's saved language. Match both parts of
// the stored copy before replacing a template or interpolating its name.
const taskAssignmentTitleSuffixes = new Map([
  ['Open Tasks to see what is on your list.', ' assigned you a task'],
  ['Abre Tareas para ver tu lista.', ' te asignó una tarea'],
]);
const taskCommentBodySuffixes = new Map([
  ['New task comment', ' added an update to a task you follow.'],
  ['Nuevo comentario de tarea', ' agregó una actualización a una tarea que sigues.'],
]);
const watchedTaskBodies = new Map([
  ['A task you watch changed', 'A task you watch was updated. Open Tasks for the details.'],
  ['Cambió una tarea que sigues', 'Se actualizó una tarea que sigues. Abre Tareas para ver los detalles.'],
]);

// The database puts these words where the name of a person without an account
// was (#15601), in the language the notice was written in.
const unnamed: readonly (readonly [string, string])[] = [['Deleted account', 'Cuenta eliminada'], ['Someone', 'Alguien'], ['A campaign worker', 'Un trabajador de la campaña']];
function shownName(name: string, language: NativeLanguage): string {
  const words = unnamed.find(([english, spanish]) => name === english || name === spanish);
  return words ? words[language === 'es' ? 1 : 0] : name;
}

function taskNoticeName(text: string, suffix: string | undefined): string | null {
  if (!suffix || !text.endsWith(suffix)) return null;
  const name = text.slice(0, -suffix.length);
  return name.trim() ? name : null;
}

const formApproved = ' — reviewed and approved by your committee member. Your Union Ground official filing copy is ready to download.';
const formApprovedSpanish = ' — revisado y aprobado por tu miembro del comité. Ya puedes descargar tu copia oficial de Union Ground.';
const formNote = " Open Forms to read your committee member's note.";
const formNoteSpanish = ' Abre Formularios para leer la nota de tu miembro del comité.';
const formReturned = ' — returned by your committee member for changes. Open Forms to read the note.';

// Activity's model keeps the rendered receipt, including its eight lowercase
// hexadecimal characters, rather than the sender's separate receipt metadata.
const workloadReceiptBody = /^Your workload log receipt is #([0-9a-f]{8})\. Keep this code for your records\.$/u;

// Match the exact scheduler template. Receipts share the workload kind but
// carry a different title and body.
const englishWorkloadReminderBody = 'You scheduled this reminder to log your workload. Open Workplace log to add an entry.';
const spanishWorkloadReminderBody = 'Programaste este recordatorio para registrar tu carga de trabajo. Abre Registro de carga para añadir una entrada.';

function localizeWorkloadReminder(row: ActivityRow, t: NativeUiText): ActivityRow {
  const spanish = nativeUiText('es');
  const storedInSpanish = row.title === spanish('Workload reminder');
  const matches = storedInSpanish ? row.body === spanishWorkloadReminderBody
    : row.title === 'Workload reminder' && row.body === englishWorkloadReminderBody;
  if (!matches) return row;
  const copy = storedInSpanish ? spanish : t;
  return {
    ...row,
    title: copy('Workload reminder'),
    body: copy('You scheduled this reminder to log your workload. Open {destination} to add an entry.', { destination: copy('Workplace log') }),
  };
}

function localizeFormNotice(row: ActivityRow, language: NativeLanguage, t: NativeUiText): ActivityRow {
  if (language === 'es' && row.title === 'Form returned'
    && row.body.endsWith(formReturned) && row.body.length > formReturned.length) {
    return { ...row, title: t('Form returned'), body: row.body.slice(0, -formReturned.length) + t(formReturned) };
  }
  const storedInSpanish = row.title === 'Formulario aprobado';
  if (!storedInSpanish && row.title !== 'Form approved') return row;
  const suffix = storedInSpanish ? formApprovedSpanish : formApproved;
  const note = storedInSpanish ? formNoteSpanish : formNote;
  const hasNote = row.body.endsWith(note);
  const body = hasNote ? row.body.slice(0, -note.length) : row.body;
  if (!body.endsWith(suffix) || body.length <= suffix.length) return row;
  const name = body.slice(0, -suffix.length);
  return storedInSpanish
    ? { ...row, body: name + suffix + (hasNote ? note : '') }
    : { ...row, title: t('Form approved'), body: name + t(formApproved) + (hasNote ? t(formNote) : '') };
}

function localizeStaticActivityNotice(row: ActivityRow, t: NativeUiText): ActivityRow | null {
  const match = activityNotices.find(([kind, title, body]) => row.kind === kind && row.title === title && row.body === body);
  if (match) return { ...row, title: t(match[3]), body: t(match[4]) };
  const singleLine = singleLineActivityNotices.find(([kind, title]) => row.kind === kind && row.title === title && row.body === '');
  return singleLine ? { ...row, title: t(singleLine[2]), body: '' } : null;
}

// UX-UNIONGROUND-AUDIT-APPS-MIXED-ENGLISH-SPANISH-20261207 (#12858): a system
// notice is stored in its recipient's language at the time it is sent, so a
// person who later reads in English (or a shared demo persona whose language
// a visitor changed) keeps old notices stored in Spanish. An English reader
// gets each known notice in English: a row whose stored kind, title and body
// exactly equal a known notice's Spanish copy is shown with that notice's
// English text. Matching is exact, as in the Spanish direction, so nothing a
// person wrote is ever rewritten.
// The Spanish that private.notification_copy stores for notices whose app
// Spanish was later reworded (Voice became Votaciones, the appointment and
// poll wording): rows already delivered keep the stored words.
const storedSpanishNotices: readonly (readonly [string, string, string, string, string])[] = [
  ['cases', 'Un trabajador envió una alerta urgente', 'Abre Apoyo para trabajadores y luego Derechos de emergencia para verla.', 'A worker sent an urgent alert', 'Open Worker support, then Emergency rights, to see it.'], // committee.request.alert (#15838)
  ['appointments', 'Cita próxima', 'Tienes una cita dentro del próximo día. Abre Citas para ver los detalles.', 'One-on-one coming up', 'You have a one-on-one within the next day. Open One-on-ones for the details.'], // appointment.reminder.day
  ['appointments', 'Cita en breve', 'Tu cita comienza dentro de una hora. Abre Citas para ver los detalles.', 'One-on-one soon', 'Your one-on-one starts within the hour. Open One-on-ones for the details.'], // appointment.reminder.hour
  ['votes', 'La votación está abierta', 'Hay una nueva votación abierta. Abre Voz para emitir tu voto.', 'Voting is open', 'A new vote is open. Open Voice to cast your vote.'], // vote.opened
  ['votes', 'La votación cierra pronto', 'Una votación en la que puedes participar cierra en menos de un día. Abre Voz para emitir tu voto.', 'Voting closes soon', 'A vote you can take part in closes within a day. Open Voice to cast your vote.'], // vote.closing
  ['votes', 'Resultados de la votación', 'Ya están los resultados de una votación reciente. Abre Voz para verlos.', 'Vote results are in', 'Results are available for a recent vote. Open Voice to see them.'], // vote.results
  ['appointments', 'Una reunión individual salió de tu agenda', 'Abre Reuniones individuales para revisar tu agenda actual.', 'A one-on-one moved off your schedule', 'Open One-on-ones to review your current schedule.'], // appointment.reassigned.previous_steward
  ['appointments', 'Se te asignó una reunión individual', 'Abre Reuniones individuales para revisar tu agenda actual.', 'A one-on-one was assigned to you', 'Open One-on-ones to review your current schedule.'], // appointment.reassigned.new_steward
  ['votes', 'Los resultados de la votación están listos', 'Una votación en la que participaste cerró. Abre la app para ver los resultados.', 'Poll results are ready', 'A poll you voted in has closed. Open the app to see the results.'], // poll.results
  ['general', 'Poca participación en una votación', 'Una votación que creaste cerró con poca participación. Abre la app para ver los detalles.', 'Low turnout on a poll', 'A poll you created closed with low participation. Open the app for details.'], // poll.low_participation
];
const spanishNoticeKey = (kind: string, title: string, body: string) => `${kind}\u0000${title}\u0000${body}`;
let spanishNotices: Map<string, readonly [string, string]> | null = null;
function englishForSpanishNotice(row: ActivityRow): readonly [string, string] | null {
  if (!spanishNotices) {
    const es = nativeUiText('es');
    spanishNotices = new Map();
    for (const [kind, title, body] of systemNotices) spanishNotices.set(spanishNoticeKey(kind, es(title), es(body)), [title, body]);
    for (const [kind, title, body, titleKey, bodyKey] of activityNotices) {
      spanishNotices.set(spanishNoticeKey(kind, es(titleKey), es(bodyKey)), [title, body]);
    }
    for (const [kind, title, titleKey] of singleLineActivityNotices) {
      spanishNotices.set(spanishNoticeKey(kind, es(titleKey), ''), [title, '']);
    }
    for (const [kind, title, body, english, englishBody] of storedSpanishNotices) spanishNotices.set(spanishNoticeKey(kind, title, body), [english, englishBody]);
  }
  const exact = spanishNotices.get(spanishNoticeKey(row.kind, row.title, row.body));
  if (exact) return exact;
  if (row.kind !== 'deadlines') return null;
  const es = nativeUiText('es');
  if (row.title === es('activity.deadline.days.title')) {
    const days = spanishCaseDeadlineDays.exec(row.body)?.[1];
    if (days) return ['Issue deadline approaching', `An issue deadline is ${days} days away. Open Issues for the details.`];
  }
  if (row.title === es('activity.deadline.staff.days.title')) {
    const days = spanishStaffDeadlineDays.exec(row.body)?.[1];
    if (days) return ['Assigned issue deadline approaching', `A deadline on an issue assigned to you is ${days} days away. Open Issue work for the details.`];
  }
  return null;
}

/** Translate known stored templates after grouping, preserving identifiers and authored copy. */
export function localizeActivityRow(stored: ActivityRow, language: NativeLanguage): ActivityRow {
  const formSteward = formStewardNotice(stored, stored.copyKey, language);
  if (formSteward) return { ...stored, ...formSteward };
  const setback = matchSetbackNotice(stored, stored.copyKey, language);
  if (setback === false) return stored;
  if (setback) {
    let index = 0;
    const body = setback.body.replaceAll('{value}', () => shownName(setback.values[index++]!, language));
    return { ...stored, title: setback.title, body };
  }
  if (stored.kind === 'general' && stored.copyKey === ACCOUNT_DELETED_NOTICE_KEY) {
    return { ...stored, ...accountDeletedNotice(stored.title, stored.body, language) };
  }
  // #16888: both filing date notices say to check the date now, in whichever words they were stored.
  const filingDate = filingDateNotice(stored.kind, stored.title, stored.body, language);
  if (filingDate) return { ...stored, ...filingDate };
  // #15796: a role or a region was given, changed or ended; the website reads the same texts.
  const roleChange = presentRoleNotice(stored, stored.copyKey, language);
  if (roleChange) return { ...stored, ...roleChange };
  const stoppedReminder = presentChannelReminderNotice(stored, stored.copyKey, language);
  if (stoppedReminder) return { ...stored, ...stoppedReminder };
  if (stored.kind === 'general' && stored.body === '') {
    const action = 'An action you can join was published';
    const actionEs = nativeUiText('es')('activity.action.published.title');
    if (stored.title === action || stored.title === actionEs) return { ...stored, title: language === 'es' ? actionEs : action };
    const en = 'Your question has an official reply';
    const es = nativeUiText('es')('activity.qa.official_reply.title');
    if (stored.title === en || stored.title === es) return { ...stored, title: language === 'es' ? es : en };
  }
  // #15838: the alert's stored Spanish names the website's places; the phone has names of its own.
  const english = language === 'en' || stored.copyKey === STEWARD_ALERT_NOTICE_COPY_KEY ? englishForSpanishNotice(stored) : null;
  const row = english ? { ...stored, title: english[0], body: english[1] } : stored;
  if (row.kind === 'tasks') {
    const t = nativeUiText(language);
    const name = taskNoticeName(row.title, taskMessageTitleSuffixes.get(row.body));
    if (name) {
      const canOpen = row.href === TASK_MESSAGE_NOTICE_DESTINATION;
      return {
        ...row,
        title: t('{name} wrote about a task you are on', { name: shownName(name, language) }),
        href: canOpen ? row.href : undefined,
        body: canOpen ? t('Open Messages to view your task conversations.') : t('A private task conversation has an update.'),
      };
    }
    const assigner = taskNoticeName(row.title, taskAssignmentTitleSuffixes.get(row.body));
    if (assigner) return {
      ...row, title: t('{name} assigned you a task', { name: shownName(assigner, language) }), body: t('Open Tasks to see what is on your list.'),
    };
    const commenter = taskNoticeName(row.body, taskCommentBodySuffixes.get(row.title));
    if (commenter) return {
      ...row, title: t('New task comment'), body: t('{name} added an update to a task you follow.', { name: shownName(commenter, language) }),
    };
    if (watchedTaskBodies.get(row.title) === row.body) return {
      ...row, title: t('A task you watch changed'), body: t('A task you watch was updated. Open Tasks for the details.'),
    };
    if (language === 'es') {
      for (const [title, suffix, titleKey, bodyKey] of taskNameNotices) {
        const actor = row.title === title ? taskNoticeName(row.body, suffix) : null;
        if (actor) return { ...row, title: t(titleKey), body: t(bodyKey, { name: shownName(actor, language) }) };
      }
      return localizeStaticActivityNotice(row, t) ?? row;
    }
    return row;
  }
  if (row.kind === 'appointments') {
    const t = nativeUiText(language);
    if (staffAppointmentDirections.has(row.body)) {
      const titleKey = language === 'es' && row.body === staffReassignmentDirection
        ? staffReassignmentTitles.get(row.title) : undefined;
      return {
        ...row, title: titleKey ? t(titleKey) : row.title, href: undefined,
        body: t('This update is for the committee schedule.'),
      };
    }
    if (staffAppointmentReminderBodies.has(row.body)) {
      const localized = language === 'es' ? localizeStaticActivityNotice(row, t) : null;
      return { ...(localized ?? row), href: undefined };
    }
  }
  if (language === 'en' && row.kind !== 'votes' && row.kind !== 'forms' && row.kind !== 'workload') return row;
  const t = nativeUiText(language);
  if (row.kind === 'forms') {
    // Form notices reach here in either language; Activity-only keys are Spanish only.
    const cosign = language === 'es' ? activityNotices.find(([kind, title, body]) => kind === 'forms' && row.title === title && row.body === body) : undefined;
    return cosign ? { ...row, title: t(cosign[3]), body: t(cosign[4]) } : localizeFormNotice(row, language, t);
  }
  if (row.kind === 'workload') {
    const code = language === 'es' && row.title === 'Workplace log received' ? workloadReceiptBody.exec(row.body)?.[1] : undefined;
    return code
      ? { ...row, title: t('activity.workload.receipt.title'), body: t('activity.workload.receipt.{code}.body', { code }) }
      : localizeWorkloadReminder(row, t);
  }
  if (row.kind === 'votes' && storedPollResults.get(row.title) === row.body) {
    return {
      ...row,
      href: undefined,
      title: t('A poll has closed'),
      body: t('View available poll results in Be heard on the Union Ground website.'),
    };
  }
  const known = systemNotices.find(([kind, title, body]) => row.kind === kind && row.title === title
    && (row.body === body || (kind === 'votes' && row.body === body.replace('Open Voting to ', 'Open Voice to '))));
  if (known) return { ...row, title: t(known[1]), body: t(known[2]) };
  const activity = localizeStaticActivityNotice(row, t);
  if (activity) return activity;
  const days = row.kind === 'deadlines' && row.title === 'Issue deadline approaching' ? caseDeadlineDays.exec(row.body) : null;
  if (days) return {
    ...row, title: t('activity.deadline.days.title'), body: t('activity.deadline.days.{days}.body', { days: Number(days[1]) }),
  };
  const filled = row.kind === 'general' ? generalNotice(row.title, row.body) : null;
  if (filled) {
    const values = Object.fromEntries(Object.entries(filled.values).map(([key, value]) => [key, key === 'name' || key === 'member' ? shownName(value, language) : value]));
    return { ...row, title: t(filled.title, values), body: t(filled.body, values) };
  }
  const reminder = row.kind === 'general' ? workflowReminders.get(row.title) : undefined;
  const reminderTitle = reminder ? workflowReminderBody.exec(row.body)?.[1] : undefined;
  if (reminder && reminderTitle) return { ...row, title: t(reminder[0]), body: t(reminder[1], { title: reminderTitle }) };
  const mentioner = row.kind === 'cases' && row.body === caseNoteMentionBody ? taskNoticeName(row.title, caseNoteMentionTitleSuffix) : null;
  if (mentioner) return { ...row, title: t('activity.case_note.mention.{name}.title', { name: shownName(mentioner, language) }), body: t('activity.case_note.mention.body') };
  const minutes = row.kind === 'events' && row.title === 'Meeting materials are ready' ? minutesPreEventTitles(row.body) : null;
  if (minutes) return { ...row, title: t('activity.minutes.pre_event.title'), body: t('activity.minutes.pre_event.{record}.{event}.body', minutes) };
  const staffDays = row.kind === 'deadlines' && row.title === 'Assigned issue deadline approaching' ? staffDeadlineDays.exec(row.body) : null;
  if (staffDays) return {
    ...row, title: t('activity.deadline.staff.days.title'), body: t('activity.deadline.staff.days.{days}.body', { days: Number(staffDays[1]) }),
  };
  const oldSpanishBody = row.kind === 'votes' ? oldSpanishBallotBodies.get(row.title) : undefined;
  if (oldSpanishBody && row.body === oldSpanishBody) {
    return { ...row, body: oldSpanishBody.replace('Abre Voz para ', 'Abre Votaciones para ') };
  }
  return row;
}

/** What is open now, for the notice of a new case (#16124). */
export type OpenPlace = {
  chapterID: string | null;
  organizationID: string | null;
  memberships: readonly { chapterID: string; organizationID: string | null }[];
};
const newCaseKey = (copyKey?: string | null) => {
  const base = copyKey?.replace(/\.other_chapter$/u, '');
  return base === 'case.queue.new' || base === 'case.waiting.new' ? base : null;
};
/**
 * Whose case it is. The notice names only the case's chapter, so the reader's own
 * chapters say which organization that is. A coordinator of a whole organization
 * need not be a member of the chapter: then the phone cannot tell.
 */
function caseOrganization(sourceChapterID: string, place: OpenPlace): 'open' | 'other' | 'unknown' {
  if (sourceChapterID === place.chapterID) return 'open';
  const organizationID = place.memberships.find((entry) => entry.chapterID === sourceChapterID)?.organizationID;
  if (!organizationID || !place.organizationID) return 'unknown';
  return organizationID === place.organizationID ? 'open' : 'other';
}

/**
 * #16124, the website's rule (`notificationPresentation`): the notice of a new
 * case was worded for the chapter that was open when it was sent. It follows the
 * one that is open now. Words that are not ours as stored stay untouched.
 * The Case queue is sure to list a case only while the case's own chapter is open,
 * so in any other chapter its notice says where the case is and is no link (#16739).
 * A case that waits for a Steward can show on the Casework desk from another
 * chapter of the same organization. Of another organization it is in no list of
 * the open one: the notice keeps its words and opens nothing (noticeOpensHere).
 * Where the phone cannot tell, it stays as sent, link and all.
 */
export function noticeForChapter<T extends MemberNotification>(notice: T, place: OpenPlace): T {
  const base = newCaseKey(notice.copyKey);
  if (!base || !place.chapterID || !notice.sourceChapterID) return notice;
  const here = notice.sourceChapterID === place.chapterID;
  const queueElsewhere = !here && base === 'case.queue.new';
  if (!here && !queueElsewhere) {
    const organization = caseOrganization(notice.sourceChapterID, place);
    if (organization === 'unknown') return notice;
    if (organization === 'other') return { ...notice, href: undefined };
  }
  const placed = queueElsewhere ? { ...notice, href: undefined } : notice;
  const copyKey = here ? base : `${base}.other_chapter`;
  if (copyKey === notice.copyKey) return placed;
  const es = nativeUiText('es');
  const stored = activityNotices.find(([, title, body, titleKey, bodyKey]) => titleKey === `activity.${notice.copyKey}.title`
    && ((notice.title === title && notice.body === body) || (notice.title === es(titleKey) && notice.body === es(bodyKey))));
  const now = activityNotices.find(([, , , titleKey]) => titleKey === `activity.${copyKey}.title`);
  if (!stored || !now) return placed;
  return { ...placed, copyKey, title: now[1], body: now[2], href: queueElsewhere ? undefined : notificationDestination(notice.kind, copyKey) ?? undefined };
}

export type ActivityRow = MemberNotification & {
  notificationIDs: string[];
  oldestCreatedAt: string;
};

// Ballot notices deliberately contain generic copy. Different events can
// therefore look identical even with correct, distinct database IDs. Present
// identical notices once, retaining their count, dates and every read target.
// Read and unread remain separate so grouping never changes unread state.
export function activityRows(notifications: readonly MemberNotification[]): ActivityRow[] {
  const rows = new Map<string, ActivityRow>();
  const seen = new Set<string>();
  for (const item of notifications) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    // Ledger 1690: organization-scoped notices share their copy
    // across organizations; each organization's stay in their own row, so the
    // row's organization decides its link (noticeOpensHere).
    const organization = item.organizationScoped ? item.organizationID ?? null : null;
    // #16618: a notice about one case opens that case, so each keeps its own row.
    const oneCase = isOneCaseNotice(item.copyKey) ? item.id : null;
    const key = JSON.stringify([item.kind, item.title, item.body, item.href ?? null, Boolean(item.readAt), organization, oneCase]);
    const row = rows.get(key);
    if (!row) {
      rows.set(key, { ...item, notificationIDs: [item.id], oldestCreatedAt: item.createdAt });
      continue;
    }
    row.notificationIDs.push(item.id);
    if (Date.parse(item.createdAt) < Date.parse(row.oldestCreatedAt)) row.oldestCreatedAt = item.createdAt;
    if (Date.parse(item.createdAt) > Date.parse(row.createdAt)) row.createdAt = item.createdAt;
  }
  return [...rows.values()].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
}

export function activityRowSummary(row: ActivityRow, t: NativeUiText, formatDate: (value: string, includeYear?: boolean) => string): string {
  if (row.notificationIDs.length === 1) return formatDate(row.createdAt);
  const includeYear = new Date(row.oldestCreatedAt).getFullYear() !== new Date(row.createdAt).getFullYear();
  const newest = formatDate(row.createdAt, includeYear);
  const oldest = formatDate(row.oldestCreatedAt, includeYear);
  const dates = oldest === newest ? newest : `${oldest} – ${newest}`;
  return t('{count} updates · {dates}', { count: row.notificationIDs.length, dates });
}
