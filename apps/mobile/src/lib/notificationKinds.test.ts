import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  LIVE_NOTIFICATION_KINDS,
  PREVIEW_NOTIFICATION_KINDS,
  isOrganizationScopedNotice,
  noticeForHat,
  noticeOpensHere,
  notificationDestination,
  notificationGlyphRole,
  notificationKindFamily,
  peerNoticeConversation,
} from './notificationKinds';

// Activity filters once never matched live kinds, and live notifications
// carried no destination. The mobile lane ships no React
// renderer: the vocabulary is exercised here and the screen and service are
// pinned by source.

const read = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const screen = read('../../app/notifications.tsx');
const service = read('../services/supabase.ts');
// PHASE-2-WEB-PARITY: the database phase brings this migration in; until then
// the constraint parity case is skipped rather than reading a missing file.
const migrationPath = fileURLToPath(new URL('../../../../supabase/migrations/20260831110100_mi1_dues_ledger_mutations.sql', import.meta.url));
const migration = existsSync(migrationPath) ? readFileSync(migrationPath, 'utf8') : null;

describe('notification kind vocabulary', () => {
  it.skipIf(migration === null)('pins the live kinds to the member_notifications check constraint', () => {
    const constraint = (migration ?? '').split('member_notifications_kind_check')[2] ?? '';
    const listed = [...(constraint.split('))')[0] ?? '').matchAll(/'([a-z]+)'/g)].map((match) => match[1] ?? '');
    expect(listed).toEqual([...LIVE_NOTIFICATION_KINDS]);
  });

  it('maps every live kind and every preview kind to a filter family', () => {
    for (const kind of [...LIVE_NOTIFICATION_KINDS, ...PREVIEW_NOTIFICATION_KINDS]) {
      expect(['cases', 'messages', 'votes', 'other']).toContain(notificationKindFamily(kind));
    }
    // F1 on SAMPLE: "Case deadline approaching" (deadlines) is a Cases update
    // and "Ballot results are in" (votes) is a Votes update.
    expect(notificationKindFamily('deadlines')).toBe('cases');
    expect(notificationKindFamily('cases')).toBe('cases');
    expect(notificationKindFamily('votes')).toBe('votes');
    // The preview vocabulary keeps working.
    expect(notificationKindFamily('case')).toBe('cases');
    expect(notificationKindFamily('vote')).toBe('votes');
    expect(notificationKindFamily('message')).toBe('messages');
    for (const kind of ['general', 'forms', 'events', 'tasks', 'appointments', 'workload', 'dues', 'chapter', 'rights', 'report', 'admin', 'unknown']) {
      expect(notificationKindFamily(kind), kind).toBe('other');
    }
  });

  it('maps every live kind to a glyph role the screen draws', () => {
    for (const kind of [...LIVE_NOTIFICATION_KINDS, ...PREVIEW_NOTIFICATION_KINDS, 'unknown']) {
      expect(screen, kind).toContain(`  ${notificationGlyphRole(kind)}: '`);
    }
    expect(notificationGlyphRole('deadlines')).toBe('case');
    expect(notificationGlyphRole('votes')).toBe('vote');
    expect(notificationGlyphRole('appointments')).toBe('appointment');
    expect(notificationGlyphRole('unknown')).toBe('general');
  });

  it('gives every live kind a destination or an explicit null, never a route to protected content', () => {
    const destinations = Object.fromEntries(LIVE_NOTIFICATION_KINDS.map((kind) => [kind, notificationDestination(kind)]));
    expect(destinations).toEqual({
      general: null,
      deadlines: '/work',
      cases: '/work',
      forms: '/feature/forms',
      votes: '/feature/voting',
      events: '/feature/events',
      tasks: '/work',
      appointments: '/feature/appointments',
      workload: '/feature/workload',
      // Union Ground has no dues screen; a row of the inert kind stays
      // text-only instead of opening a route that does not exist.
      dues: null,
    });
    expect(Object.values(destinations).filter((href) => href?.includes('dues'))).toEqual([]);
    // No destination ever embeds a record id: the row carries none, and the
    // destination screen reauthorizes on its own.
    for (const href of Object.values(destinations)) {
      if (href) expect(href).not.toMatch(/[0-9a-f]{8}-/u);
    }
  });
});

it.each([
  ['cases', 'case.resolved'],
  ['cases', 'case.reopened'],
  ['cases', 'case.member.opened'],
  ['cases', 'case.member.note'],
  ['cases', 'case.member.step'],
  ['cases', 'case.member.changes'],
  ['cases', 'case.member.closed'],
  ['cases', 'case.member.closed.several'],
  ['cases', 'case.member.reopened'],
  ['cases', 'case.member.outcome'],
  ['cases', 'case.steward_changed'],
  ['cases', 'case.steward_first'],
  ['deadlines', 'deadline.case.days'],
  ['deadlines', 'deadline.case.tomorrow'],
  ['deadlines', 'deadline.case.today'],
])('opens the worker Issues list for %s/%s', (kind, key) => {
  expect(notificationDestination(kind, key)).toBe('/feature/cases');
});

// #15838: an urgent alert's request opens Emergency rights for a Steward only.
it('opens Emergency rights from an urgent alert notice as a committee member in its own union, and nowhere else', () => {
  const href = notificationDestination('cases', 'steward.request.alert') ?? undefined;
  expect(href).toBe('/feature/member-support?source=rights');
  expect(notificationDestination('cases', 'steward.request.new')).toBe('/work');
  expect(isOrganizationScopedNotice('steward.request.alert')).toBe(true);
  const notice = { id: 'n', copyKey: 'steward.request.alert', href, organizationScoped: true, organizationID: 'union-a' };
  expect(noticeForHat(noticeOpensHere(notice, 'union-a'), 'steward', 'steward').href).toBe(href);
  expect(noticeForHat(noticeOpensHere(notice, 'union-a'), 'admin', 'member').href).toBeUndefined();
  expect(noticeForHat(noticeOpensHere(notice, 'union-b'), 'steward', 'steward').href).toBeUndefined();
});

// #16151: a form waits in a chapter where no Steward can read it.
it.each(['form.steward.missing', 'form.steward.members'])('opens the screen where the worn hat assigns a committee member from %s', (key) => {
  expect(isOrganizationScopedNotice(key)).toBe(true);
  const notice = { id: 'n', href: notificationDestination('forms', key) ?? undefined };
  expect(noticeForHat(notice, 'admin').href).toBe('/feature/chapter-memberships');
  expect(noticeForHat(notice, 'advisor').href).toBe('/feature/advisor?source=roles');
  for (const hat of [null, 'steward', 'vp']) expect(noticeForHat(notice, hat)).toEqual({ id: 'n' });
  expect(noticeForHat({ href: '/feature/forms' }, null).href).toBe('/feature/forms');
});

// #15912: a chapter's case setup needs a look. The chapters stand on the Admin's Home.
it('opens Home from the notice about a campaign\'s issue setup under the Admin role, and stays text under any other', () => {
  const href = notificationDestination('general', 'chapter.case_setup') ?? undefined;
  expect(href).toBe('/(tabs)/home');
  const notice = { id: 'n', copyKey: 'chapter.case_setup', href };
  expect(noticeForHat(notice, 'admin')).toBe(notice);
  for (const hat of [null, 'steward', 'coordinator', 'advisor', 'vp']) expect(noticeForHat(notice, hat)).toEqual({ id: 'n', copyKey: 'chapter.case_setup' });
  // Home lists the chapters of the selected organization: another one's notice stays text.
  expect(isOrganizationScopedNotice('chapter.case_setup')).toBe(true);
  const scoped = { ...notice, organizationScoped: true, organizationID: 'union-a' };
  expect(noticeForHat(noticeOpensHere(scoped, 'union-a'), 'admin').href).toBe(href);
  for (const selected of ['union-b', null]) expect(noticeForHat(noticeOpensHere(scoped, selected), 'admin').href).toBeUndefined();
});

it.each(['offered', 'accepted', 'declined'])('opens the committee member caseload for a handoff that was %s', (answer) => {
  expect(notificationDestination('cases', `case.handoff.${answer}`)).toBe('/feature/steward-caseload');
});

it('opens the list that holds a new issue nobody has yet', () => {
  expect(notificationDestination('cases', 'case.queue.new')).toBe('/feature/coordinator');
  expect(notificationDestination('cases', 'case.waiting.new')).toBe('/feature/steward-caseload');
});

it('starts another campaign on Work and rechecks a cached queue link even under a campaign lead hat', () => {
  expect(notificationDestination('cases', 'case.queue.new.other_chapter')).toBe('/work');
  for (const copyKey of ['case.queue.new', 'case.queue.new.other_chapter']) {
    const cached = { copyKey, href: '/feature/coordinator' };
    expect(noticeForHat(cached, 'coordinator').href).toBe('/work');
    expect(noticeForHat(cached, 'coordinator', undefined, true).href).toBe('/feature/coordinator');
    expect(noticeForHat({ copyKey }, 'coordinator', undefined, true)).toEqual({ copyKey });
  }
});

it('keeps staff and unidentified issue notices on Work', () => {
  expect(notificationDestination('cases', 'case.note.mention')).toBe('/work');
  // #15811: the Steward's and the Grievance coordinator's own work.
  for (const key of ['case.steward.assigned', 'case.steward.ended', 'case.coordinator.assigned', 'case.coordinator.ended',
    'case.steward.assigned.other_chapter', 'case.coordinator.assigned.other_chapter', 'case.steward.several.other_chapter', 'case.coordinator.several.other_chapter']) {
    expect(notificationDestination('cases', key)).toBe('/work');
  }
  for (const stage of ['days', 'tomorrow', 'today']) {
    expect(notificationDestination('deadlines', `deadline.staff.${stage}`)).toBe('/work');
  }
  expect(notificationDestination('deadlines', 'case.resolved')).toBe('/work');
  expect(notificationDestination('general', 'deadline.case.today')).toBeNull();
});

it.each(['cosign.invited', 'cosign.reaffirm', null])('opens Forms for a form notice with key %s', key => {
  expect(notificationDestination('forms', key)).toBe('/feature/forms');
});

it.each([
  'appointment.booked.steward', 'appointment.cancelled.steward', 'appointment.rescheduled.steward',
  'appointment.reminder.hour.steward', 'appointment.reassigned.new_steward', 'appointment.reassigned.previous_steward',
])('keeps the staff one-on-one notice %s out of worker One-on-ones', key => {
  expect(notificationDestination('appointments', key)).toBeNull();
});

it.each([
  'appointment.booked', 'appointment.cancelled', 'appointment.rescheduled',
  'appointment.reminder.day', 'appointment.reminder.hour', 'appointment.reassigned.member',
])('opens worker One-on-ones from %s', key => {
  expect(notificationDestination('appointments', key)).toBe('/feature/appointments');
});

describe('Activity screen and dashboard service use the shared vocabulary', () => {
  it('filters on the kind family and draws icons by glyph role', () => {
    expect(screen).toContain("import { noticeForHat, noticeOpensHere, notificationGlyphRole, notificationKindFamily, oneCaseHref, type NotificationGlyphRole, type NotificationKindFamily } from '../src/lib/notificationKinds';");
    expect(screen).toContain('const matchesFilter = (item: MemberNotification) => !activeFilter.family || notificationKindFamily(item.kind) === activeFilter.family;');
    expect(screen).toContain("{ key: 'cases', family: 'cases' },");
    expect(screen).toContain("{ key: 'votes', family: 'votes' },");
    expect(screen).not.toContain("kinds: ['issue']");
    expect(screen).toContain('const kindIcons: Record<NotificationGlyphRole, keyof typeof Ionicons.glyphMap> = {');
    expect(screen).toContain('switch (notificationGlyphRole(kind)) {');
    expect(screen).toContain('name={kindIcons[notificationGlyphRole(item.kind)]} size={22}');
    expect(screen).toContain('name={kindIcons[notificationGlyphRole(item.kind)]} size={18}');
    // Opening still goes through the row's href, and a row without one stays text-only.
    expect(screen).toContain('if (!item.href || updating) return;');
  });

  it('gives live rows a kind-based href in memberNotification', () => {
    expect(service).toContain("import { isOrganizationScopedNotice, notificationDestination } from '../lib/notificationKinds';");
    const mapper = service.split('function memberNotification(row: NotificationRow): MemberNotification {')[1]?.split('\n}\n')[0] ?? '';
    expect(mapper).toContain("const kind = row.kind ?? 'general';");
    expect(mapper).toContain('const href = notificationDestination(kind, row.copy_key, row.peer_conversation_id, row.id, row.member_conversation_id);');
    expect(mapper).toContain('...(href ? { href } : {}),');
  });
});

it('opens the Reminders list for a channel staff reminder without rerouting other channel notices', () => {
  expect(notificationDestination('messages', 'reminder.here')).toBe('/reminders');
  expect(notificationDestination('messages', 'channel.here')).toBe('/messages');
  expect(notificationDestination('general', 'reminder.here')).toBeNull();
});

it.each(['task', 'event'])('opens the %s reminder in the native Reminders list', (source) => {
  expect(notificationDestination('general', `workflow.reminder.${source}`)).toBe('/reminders');
});

it('keeps a fired personal reminder readable in Notifications without a destination', () => {
  expect(notificationDestination('general', 'workflow.reminder.personal')).toBeNull();
  expect(notificationDestination('general', 'workflow.reminder.unknown')).toBeNull();
});

it('does not send a meeting poll result to formal Votes', () => {
  expect(notificationDestination('votes', 'poll.results')).toBeNull();
  expect(notificationDestination('votes', 'vote.results')).toBe('/feature/voting');
});

// BUG-UNIONGROUND-PRIVATE-TWO-PERSON-MESSAGES-SEND-NO-NOTIFICATION-20261118 (#9173).
describe('private two-person message notices', () => {
  const conversation = '5b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10';

  it('open their own conversation', () => {
    expect(notificationDestination('messages', 'peer.message', conversation)).toBe(`/peer-conversation/${conversation}`);
    expect(notificationDestination('messages', 'peer.message', conversation.toUpperCase())).toBe(`/peer-conversation/${conversation}`);
    expect(peerNoticeConversation('peer.message', conversation)).toBe(conversation);
  });

  it('open Messages without a well-formed conversation id, and no other notice opens a conversation', () => {
    for (const id of [null, undefined, '', 'not-a-uuid', `${conversation}/x`, `../${conversation}`]) {
      expect(notificationDestination('messages', 'peer.message', id)).toBe('/messages');
      expect(peerNoticeConversation('peer.message', id)).toBeNull();
    }
    // A channel mention keeps opening Messages even if a row carried an id.
    expect(notificationDestination('messages', 'channel.mention', conversation)).toBe('/messages');
    expect(notificationDestination('messages')).toBe('/messages');
    expect(notificationDestination('tasks', 'task.message', conversation)).toBe('/messages?show=tasks');
    expect(peerNoticeConversation('channel.mention', conversation)).toBeNull();
  });

  it('projects the conversation ID for dashboard reads, older pages and read-state updates', () => {
    expect(service).toContain("const NOTIFICATION_COLUMNS = 'id,title,body,kind,copy_key,peer_conversation_id,member_conversation_id,organization_id,source_chapter_id,read_at,created_at';");
    expect(service.match(/\.select\(NOTIFICATION_COLUMNS\)/g)).toHaveLength(2);
    expect(service).toContain(".select('id,title,body,kind,copy_key,peer_conversation_id,member_conversation_id,organization_id,source_chapter_id,read_at,created_at')");
    expect(service).toContain('peer_conversation_id?: string | null;');
  });
});

// #16000: a message between a member and a Steward opens that conversation
// when the notice carries its id. A missing id (notices written before
// migration 20261221067094) still opens Messages.
describe('worker and committee message notices', () => {
  const conversation = '5b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10';

  it.each(['steward.message', 'member.message'])('open their own conversation for %s', (key) => {
    expect(notificationDestination('messages', key, null, null, conversation)).toBe(`/conversation/${conversation}`);
    expect(notificationDestination('messages', key, null, null, conversation.toUpperCase())).toBe(`/conversation/${conversation}`);
  });

  it('open Messages without a well-formed conversation id', () => {
    for (const id of [null, undefined, '', 'not-a-uuid', `${conversation}/x`]) {
      expect(notificationDestination('messages', 'steward.message', null, null, id)).toBe('/messages');
      expect(notificationDestination('messages', 'member.message', null, null, id)).toBe('/messages');
    }
    expect(notificationDestination('messages', 'channel.mention', null, null, conversation)).toBe('/messages');
    expect(notificationDestination('general', 'steward.message', null, null, conversation)).toBeNull();
  });

  it('selects member_conversation_id for dashboard reads, older pages and read-state updates', () => {
    expect(service).toContain("const NOTIFICATION_COLUMNS = 'id,title,body,kind,copy_key,peer_conversation_id,member_conversation_id,organization_id,source_chapter_id,read_at,created_at';");
    expect(service.match(/\.select\(NOTIFICATION_COLUMNS\)/g)).toHaveLength(2);
    expect(service).toContain(".select('id,title,body,kind,copy_key,peer_conversation_id,member_conversation_id,organization_id,source_chapter_id,read_at,created_at')");
    expect(service).toContain('member_conversation_id?: string | null;');
  });

  it('keeps worker.message links only for the active committee member audience and leaves committee member.message open for any hat', async () => {
    const { nativeDirectAudience } = await import('../services/stewardDirectInbox');
    const memberNotice = { id: 'n1', copyKey: 'member.message', href: `/conversation/${conversation}` };
    const stewardNotice = { id: 'n2', copyKey: 'steward.message', href: `/conversation/${conversation}` };
    // Sole Steward opens directly.
    const soleSteward = nativeDirectAudience({ authorizedRoles: ['steward'] });
    expect(noticeForHat(memberNotice, 'steward', soleSteward).href).toBe(`/conversation/${conversation}`);
    // Multi-role Steward+Admin with no chosen role or wearing Admin stays plain text.
    const multiUnpicked = nativeDirectAudience({ authorizedRoles: ['steward', 'admin'] });
    const multiAdmin = nativeDirectAudience({ authorizedRoles: ['steward', 'admin'], chosenStaffRole: 'admin' });
    expect(noticeForHat(memberNotice, null, multiUnpicked)).toEqual({ id: 'n1', copyKey: 'member.message' });
    expect(noticeForHat(memberNotice, 'admin', multiAdmin)).toEqual({ id: 'n1', copyKey: 'member.message' });
    // Multi-role Steward+Admin who chose Steward, or SAMPLE Steward hat, opens directly.
    const multiSteward = nativeDirectAudience({ authorizedRoles: ['steward', 'admin'], chosenStaffRole: 'steward' });
    const sampleSteward = nativeDirectAudience({ sampleHat: 'steward', authorizedRoles: ['steward', 'admin'] });
    expect(noticeForHat(memberNotice, null, multiSteward).href).toBe(`/conversation/${conversation}`);
    expect(noticeForHat(memberNotice, null, sampleSteward).href).toBe(`/conversation/${conversation}`);
    // SAMPLE non-Steward hat stays plain text even if authorizedRoles is ['steward'].
    const sampleMember = nativeDirectAudience({ sampleHat: 'member', authorizedRoles: ['steward'] });
    expect(noticeForHat(memberNotice, 'steward', sampleMember)).toEqual({ id: 'n1', copyKey: 'member.message' });
    // A member's own steward.message notice opens under any hat.
    const audiences: readonly ('member' | 'steward')[] = ['member', 'steward'];
    for (const audience of audiences) {
      expect(noticeForHat(stewardNotice, null, audience).href).toBe(`/conversation/${conversation}`);
    }
    // Notifications screen wires nativeDirectAudience into noticeForHat.
    expect(screen).toContain("import { nativeDirectAudience } from '../src/services/stewardDirectInbox';");
    expect(screen).toContain('directAudience,');
  });
});

// #14987 (T1C, #15112): a Regional rep's name-only mention notice opens no
// channel (the rep cannot read it); it stays text in Activity, while a
// channel mention a reader gets still opens Messages.
it('keeps a Regional rep name-only mention notice in Activity', () => {
  expect(notificationDestination('messages', 'channel.regional_mention')).toBeNull();
  expect(notificationDestination('messages', 'channel.mention')).toBe('/messages');
});
