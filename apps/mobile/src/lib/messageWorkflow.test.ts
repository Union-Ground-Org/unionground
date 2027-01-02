import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import type { MemberConversation } from '../models/member';
import type { MessageInboxItem } from './messageInbox';
import {
  buildMessageSections,
  findNativeStewardConversation,
  messageLayoutDefault,
  messageLayoutKeys,
  messagesHomeCopy,
  nativeStewardContactRoute,
  normalizeMessageLayout,
} from './messageWorkflow';
import { messageInboxCopy } from './messageInboxCopy';

const items: MessageInboxItem[] = [
  { key: 'direct-read', id: '1', kind: 'direct', title: 'A', meta: '', preview: '', initials: 'A', unread: 0, timestamp: 2, fallbackTime: '' },
  { key: 'direct-unread', id: '2', kind: 'direct', title: 'B', meta: '', preview: '', initials: 'B', unread: 1, timestamp: 3, fallbackTime: '' },
  { key: 'channel', id: '3', kind: 'channel', title: '# C', meta: '', preview: '', initials: null, unread: 0, timestamp: 1, fallbackTime: '' },
];

function conversation(id: string, title: string, counterpartRole?: 'steward', stewardUserId: string | null = null): MemberConversation {
  return { id, counterpartRole, stewardUserId, title, initials: 'CS', createdAt: '', updatedAt: '', unreadCount: 0, latestMessage: null };
}

// REQ-UNIONGROUND-MESSAGES-HOME-SECTIONS-WITH-NEWEST-FIRST-SWITCH-20261209 (#13571).
describe('Messages home in sections, with Newest first as the other layout', () => {
  const mentioned: MessageInboxItem = { key: 'channel-m', id: 'm', kind: 'channel', title: '# stewards', meta: '', preview: '', initials: null, unread: 1, timestamp: 4, fallbackTime: '' };
  const steward: MessageInboxItem = { key: 'direct-s', id: 's', kind: 'direct', title: 'Dana R.', meta: '', preview: '', initials: 'DR', unread: 0, timestamp: 0, fallbackTime: '' };

  it('offers two layouts and reads any stored workflow from before, or nothing, as Sections', () => {
    expect(messageLayoutKeys).toEqual(['sections', 'newest']);
    expect(messageLayoutDefault).toBe('sections');
    for (const stored of [null, undefined, '', 'people-spaces-work', 'attention', 'workstreams', 'unknown']) {
      expect(normalizeMessageLayout(stored)).toBe('sections');
    }
    expect(normalizeMessageLayout('newest')).toBe('newest');
  });

  it('puts each conversation in exactly one section, in the order Unread, Mentions, Direct messages, Channels', () => {
    const sections = buildMessageSections([...items, mentioned], { mentionedAt: new Map([['m', ['2026-12-09T20:00:00Z']]]), stewardConversationID: null });
    expect(sections.map((section) => section.key)).toEqual(['unread', 'mentions', 'direct', 'channels']);
    expect(sections.map((section) => section.items.map((item) => item.key))).toEqual([['direct-unread'], ['channel-m'], ['direct-read'], ['channel']]);
    const placed = sections.flatMap((section) => section.items.map((item) => item.key));
    expect(new Set(placed).size).toBe(placed.length);
  });

  it('leaves out a section with nothing in it, and guesses no mentions while they are unknown', () => {
    const sections = buildMessageSections([...items, mentioned], { mentionedAt: null, stewardConversationID: null });
    expect(sections.map((section) => section.key)).toEqual(['unread', 'direct', 'channels']);
    expect(sections[0]!.items.map((item) => item.key)).toEqual(['direct-unread', 'channel-m']);
    expect(buildMessageSections([], { mentionedAt: new Map(), stewardConversationID: null })).toEqual([]);
  });

  // Mentions holds only channels with an unread mention;
  // a mentioned channel that has been read returns to Channels.
  it('keeps only channels with an unread mention under Mentions', () => {
    const readMention: MessageInboxItem = { ...mentioned, key: 'channel-read-m', id: 'read-m', unread: 0 };
    const sections = buildMessageSections([mentioned, readMention], { mentionedAt: new Map([['m', ['2026-12-09T20:00:00Z']], ['read-m', ['2026-12-09T20:00:00Z']]]), stewardConversationID: null });
    expect(sections.map((section) => [section.key, section.items.map((item) => item.key)])).toEqual([
      ['mentions', ['channel-m']],
      ['channels', ['channel-read-m']],
    ]);
  });

  // #13639 (#13604): a mention the person has read
  // does not bring the channel back into Mentions when a newer post that does
  // not mention them arrives; a mention newer than the read marker does.
  it('counts only mentions newer than the channel\'s read marker', () => {
    const readSince: MessageInboxItem = { ...mentioned, key: 'channel-old', id: 'old', readCursor: '2026-12-09T21:00:00Z' };
    const newMention: MessageInboxItem = { ...mentioned, key: 'channel-new', id: 'new', readCursor: '2026-12-09T21:00:00Z' };
    const sections = buildMessageSections([readSince, newMention], {
      mentionedAt: new Map([['old', ['2026-12-09T20:00:00Z']], ['new', ['2026-12-09T20:00:00Z', '2026-12-09T22:00:00Z']]]),
      stewardConversationID: null,
    });
    expect(sections.map((section) => [section.key, section.items.map((item) => item.key)])).toEqual([
      ['unread', ['channel-old']],
      ['mentions', ['channel-new']],
    ]);
  });

  it('puts the person\'s committee member first among the direct messages', () => {
    const sections = buildMessageSections([...items, steward], { mentionedAt: new Map(), stewardConversationID: 's' });
    expect(sections.find((section) => section.key === 'direct')!.items.map((item) => item.key)).toEqual(['direct-s', 'direct-read']);
  });

  it('names the layouts and sections in English and Spanish', () => {
    expect(messagesHomeCopy.en.layouts).toEqual({ sections: 'Sections', newest: 'Newest first' });
    expect(messagesHomeCopy.es.layouts).toEqual({ sections: 'Secciones', newest: 'Lo más reciente primero' });
    expect(messagesHomeCopy.en.sections).toEqual({ unread: 'Unread', mentions: 'Mentions', direct: 'Direct messages', channels: 'Channels' });
    expect(messagesHomeCopy.es.sections).toEqual({ unread: 'Sin leer', mentions: 'Menciones', direct: 'Mensajes directos', channels: 'Canales' });
  });

  it('retires the three workflows, their first-visit sheet and the Account setting (W12)', () => {
    const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
    const messages = read('../../app/messages.tsx');
    const account = read('../../app/(tabs)/account.tsx');
    for (const source of [messages, account]) {
      expect(source).not.toMatch(/MessageWorkflowPicker|To-do inbox|Workstream Threads|workflowOnboarded/);
    }
    // Nothing a person could do is lost: Write to an officer, Reminders, the staff briefing and task discussions stay.
    expect(messages).toContain("router.push('/officer-contact' as never)");
    expect(messages).toContain("router.push('/reminders' as never)");
    expect(messages).toContain('homeCopy.briefing.title');
    expect(messages).toContain('<TaskDiscussionsSection');
  });

  it('targets the committee member thread instead of the first unrelated thread', () => {
    const conversations = [conversation('peer', 'Alex Rivera'), conversation('steward', 'Maria Santos', 'steward')];
    expect(findNativeStewardConversation(conversations)?.id).toBe('steward');
    expect(findNativeStewardConversation([conversation('peer', 'Alex Rivera')])).toBeNull();
    // A selected-steward thread coexists with the general thread and is never the general target.
    const selected = conversation('selected', 'Dana Lee', 'steward', '00000000-0000-4000-8000-000000000001');
    expect(findNativeStewardConversation([selected, conversation('general', 'Campaign committee member', 'steward')])?.id).toBe('general');
    expect(findNativeStewardConversation([selected])).toBeNull();
    const union = readFileSync(fileURLToPath(new URL('../../app/(tabs)/campaign.tsx', import.meta.url)), 'utf8');
    expect(union).toContain('findNativeStewardConversation(dashboard?.conversations ?? [], null, stewardUnions.opens)');
    expect(union).not.toContain('conversations[0]');
  });
});

// REQ-UG-MEMBER-FIND-MY-STEWARD-HOME-ENTRY-20260922: with a roster the
// member can pick from, "the steward conversation" has to mean the selected
// steward's own conversation.
describe('selected-steward contact routing', () => {
  const first = conversation('thread-1', 'First committee member', 'steward', 'steward-1');
  const second = conversation('thread-2', 'Second committee member', 'steward', 'steward-2');
  const unbound = conversation('thread-0', 'Campaign intake', 'steward');
  const twoStewards = [unbound, first, second];

  it('reaches each committee member of a two-steward campaign through their own conversation', () => {
    expect(findNativeStewardConversation(twoStewards, 'steward-1')?.id).toBe('thread-1');
    expect(findNativeStewardConversation(twoStewards, 'steward-2')?.id).toBe('thread-2');
    expect(nativeStewardContactRoute(twoStewards, 'steward-1')).toEqual({ kind: 'conversation', conversationID: 'thread-1' });
    expect(nativeStewardContactRoute(twoStewards, 'steward-2')).toEqual({ kind: 'conversation', conversationID: 'thread-2' });
  });

  it('never falls back to another committee member or the shared thread when a committee member is selected', () => {
    // 'steward-3' has no conversation yet. The canonical thread is first in the
    // list and would be the tempting answer; it is the wrong person.
    expect(findNativeStewardConversation(twoStewards, 'steward-3')).toBeNull();
    expect(nativeStewardContactRoute(twoStewards, 'steward-3')).toEqual({ kind: 'start' });
  });

  it('keeps the canonical committee member thread for the unscoped issue', () => {
    expect(findNativeStewardConversation(twoStewards)?.id).toBe('thread-0');
    expect(findNativeStewardConversation(twoStewards, null)?.id).toBe('thread-0');
    expect(findNativeStewardConversation(twoStewards, '')?.id).toBe('thread-0');
    expect(nativeStewardContactRoute(twoStewards)).toEqual({ kind: 'conversation', conversationID: 'thread-0' });
    expect(nativeStewardContactRoute([])).toEqual({ kind: 'start' });
  });
});

// PRES-P5 (Nov 6, 2026): the iOS demo signs in as fictional SAMPLE accounts,
// so a first-time viewer reads Messages and My union; their English product
// copy may not speak in access-control or data-pipeline terms.
describe('Messages and My campaign read like a product to a first-time viewer', () => {
  const jargon = /authoriz|metadata|presentation only|reserved ingest/i;
  it('keeps that jargon out of the English Messages and inbox copy a viewer reads', () => {
    const { briefing } = messagesHomeCopy.en;
    for (const text of [briefing.body, briefing.changedValue(1), briefing.changedValue(3),
      messageInboxCopy.en.composerBody, messageInboxCopy.en.authorizedMessages]) {
      expect(text).not.toMatch(jargon);
    }
    expect(briefing.changedValue(1)).toBe('1 inbox item is in this view.');
  });

  it('keeps it out of the Campaign tab', () => {
    // This edition's Campaign tab is public main's screen: no destination
    // cards and no web-handoff subtitle, so the whole screen is checked.
    const campaign = readFileSync(fileURLToPath(new URL('../../app/(tabs)/campaign.tsx', import.meta.url)), 'utf8');
    // Shown words only: quoted strings and JSX text, not identifiers.
    const shown = [...campaign.matchAll(/'([^'\n]*)'|"([^"\n]*)"|>([^<>{}\n]+)</g)].map((match) => match[1] ?? match[2] ?? match[3] ?? '');
    for (const words of shown) expect(words).not.toMatch(jargon);
  });
});
