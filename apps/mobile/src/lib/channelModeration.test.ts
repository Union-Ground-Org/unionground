// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../testing/reactNativeStandIn';

vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null }));

import {
  CASE_REMOVAL_REASONS,
  REMOVAL_REASON_LIMIT,
  REPORT_CATEGORIES,
  channelModerationRefusalKey,
  channelPostingErrorKey,
  channelPostingRefusalKey,
  fetchChannelPostRights,
  fetchChannelSpacePostingRules,
  useChannelPostRights,
  hasChannelModerationStaffRole,
  keepReportedChannelPost,
  listReportedChannelPosts,
  removeChannelPost,
  removeChannelThreadTitle,
  reportChannelPost,
  validateOptionalReportNote,
  validateRemovalReason,
} from './channelModeration';
import {
  channelModerationMessages,
  channelModerationText,
  formatReportCalendarDay,
  type ChannelModerationCopyKey,
} from './channelModerationCopy';
import { joinChapterTopic } from './chapterTopic';
import { shownChannelPostText, type ChannelContentLanguage } from './channelContent';
import { buildMessageInbox } from './messageInbox';
import { notificationDestination } from './notificationKinds';
import { attachBusinessRpcProvenance } from '../services/businessWriters';
import { stubSessionWriter } from '../testing/stubSessionWriter';

const EMPTY_RIGHTS = {
  removeOwn: false,
  removeAsStaff: false,
  report: false,
  reportedByMe: false,
  caseThread: false,
  firstPost: false,
  removal: null,
};

describe('channel moderation RPCs and batching (#16430)', () => {
  it('batches get_chapter_post_rights 200 ids at a time and deduplicates', async () => {
    const rpc = vi.fn(async (_name: string, args?: Record<string, unknown>) => {
      const ids = (args?.p_post_ids as string[]) ?? [];
      return { data: Object.fromEntries(ids.map((id) => [id, EMPTY_RIGHTS])), error: null };
    });
    const ids = Array.from({ length: 450 }, (_u, index) => `post-${index}`);
    const result = await fetchChannelPostRights({ rpc }, [...ids, ids[0]!, '']);
    expect(rpc.mock.calls.map(([name, args]) => [name, (args?.p_post_ids as string[]).length])).toEqual([
      ['get_chapter_post_rights', 200],
      ['get_chapter_post_rights', 200],
      ['get_chapter_post_rights', 50],
    ]);
    expect(Object.keys(result)).toHaveLength(450);
  });

  // #16452: a failed re-read offers nothing, even over an earlier
  // answer for the same posts. A reader who lost a right must not keep it.
  it('offers nothing after a failed re-read of the same posts', async () => {
    const answers: (() => Promise<{ data: unknown; error: unknown }>)[] = [
      () => Promise.resolve({ data: { 'post-1': { ...EMPTY_RIGHTS, removeAsStaff: true } }, error: null }),
      () => Promise.reject(new Error('rights read failed')),
    ];
    const rpc = vi.fn(() => (answers.shift() ?? (() => Promise.reject(new Error('no answer'))))());
    vi.spyOn(await import('../services/supabase'), 'getSupabaseClient').mockReturnValue({ rpc } as never);
    let rights: Record<string, unknown> = {};
    let askAgain = () => {};
    function Probe() {
      const [answer, again] = useChannelPostRights(['post-1'], 'chapter-1', true);
      rights = answer;
      askAgain = again;
      return null;
    }
    await render(h(Probe));
    await vi.waitFor(() => expect(rights['post-1']).toMatchObject({ removeAsStaff: true }));
    await act(async () => { askAgain(); });
    await vi.waitFor(() => expect(rights['post-1']).toBeUndefined());
  });

  it('batches get_chapter_space_posting_rules 200 space ids at a time', async () => {
    const rpc = vi.fn(async (_name: string, args?: Record<string, unknown>) => {
      const ids = (args?.p_space_ids as string[]) ?? [];
      return { data: Object.fromEntries(ids.map((id) => [id, { mode: 'members', refusal: null, maySet: false }])), error: null };
    });
    const ids = Array.from({ length: 205 }, (_u, index) => `space-${index}`);
    const result = await fetchChannelSpacePostingRules({ rpc }, ids);
    expect(rpc.mock.calls.map(([name, args]) => [name, (args?.p_space_ids as string[]).length])).toEqual([
      ['get_chapter_space_posting_rules', 200],
      ['get_chapter_space_posting_rules', 5],
    ]);
    expect(Object.keys(result)).toHaveLength(205);
  });

  it('calls the exact remaining five database RPCs with the website parameter names', async () => {
    const rpc = vi.fn(async (name: string) => {
      if (name === 'list_chapter_post_reports') return { data: [], error: null };
      if (name === 'keep_reported_chapter_post') return { data: { kept: true, postId: 'p1', reports: 1 }, error: null };
      if (name === 'report_chapter_post') return { data: { reported: true, already: false, staffReads: true }, error: null };
      if (name === 'remove_chapter_thread_title') return { data: { removed: true, threadId: 't1', title: 'Topic removed / Tema eliminado', titleRemovedAt: '2026-12-25T12:00:00Z' }, error: null };
      return { data: { removed: true, postId: 'p1', threadId: 't1', body: 'This post was removed.', bodyEs: 'Esta publicación fue eliminada.', removedAt: '2026-12-25T12:00:00Z', title: 'T', titleRemovedAt: null }, error: null };
    });
    const writer = stubSessionWriter(() => ({ rpc }));

    await removeChannelPost(writer, { postId: 'p1', code: 'staff_removed', reason: 'Private address', withTitle: true });
    await removeChannelThreadTitle(writer, { threadId: 't1', code: 'staff_removed', reason: 'Private name' });
    await reportChannelPost(writer, { postId: 'p1', category: 'private_information', note: 'Contains phone number' });
    await listReportedChannelPosts({ rpc });
    await keepReportedChannelPost(writer, 'p1');

    expect(rpc.mock.calls).toEqual([
      ['remove_chapter_post', { p_post_id: 'p1', p_reason_code: 'staff_removed', p_reason: 'Private address', p_with_title: true }],
      ['remove_chapter_thread_title', { p_thread_id: 't1', p_reason_code: 'staff_removed', p_reason: 'Private name' }],
      ['report_chapter_post', { p_post_id: 'p1', p_category: 'private_information', p_note: 'Contains phone number' }],
      ['list_chapter_post_reports', {}],
      ['keep_reported_chapter_post', { p_post_id: 'p1' }],
    ]);
  });
});

describe('channel moderation error classification and bilingual copy', () => {
  it('maps every database hint and lost-connection shape to localized EN and ES copy', () => {
    const hints = [
      'channel-post-removed',
      'channel-title-removed',
      'channel-staff-post-stays',
      'channel-case-staff-only',
      'channel-case-reason',
      'channel-reason-required',
      'channel-report-category',
      'channel-report-limit',
      'channel-archived',
      'channel-read-only',
      'channel-staff-only',
      'channel-topic-closed',
      'shared-demo-practice-only',
    ];
    for (const hint of hints) {
      const key = channelModerationRefusalKey({ code: '42501', hint });
      const en = channelModerationText('en', key);
      const es = channelModerationText('es', key);
      expect(en, hint).toBeTruthy();
      expect(es, hint).toBeTruthy();
      expect(es, hint).not.toBe(en);
    }

    expect(channelModerationRefusalKey({ code: '42501' })).toBe('refused.notPermitted');
    expect(channelModerationRefusalKey(attachBusinessRpcProvenance({ code: '42501', message: 'not permitted' }, undefined))).toBe('refused.notPermitted');
    expect(channelModerationRefusalKey(attachBusinessRpcProvenance({ code: '', message: 'fetch failed' }, 0))).toBe('refused.unconfirmed');
    expect(channelModerationRefusalKey(new TypeError('Network request failed'))).toBe('refused.unconfirmed');
    expect(channelModerationRefusalKey(attachBusinessRpcProvenance({ message: 'gateway' }, 503))).toBe('refused.unconfirmed');
    expect(channelModerationRefusalKey({ message: 'fetch failed: offline' })).toBe('refused.unconfirmed');
    expect(channelModerationRefusalKey({ code: '22023', message: 'other' })).toBe('refused.failed');
  });

  it('has distinct Spanish translations for every English moderation key', () => {
    for (const key of Object.keys(channelModerationMessages.en) as ChannelModerationCopyKey[]) {
      expect(channelModerationMessages.es[key], key).toBeTruthy();
      if (key !== 'list.place') {
        expect(channelModerationMessages.es[key], key).not.toBe(channelModerationMessages.en[key]);
      }
    }
    expect(REPORT_CATEGORIES).toEqual(['insult_or_threat', 'private_information', 'something_else']);
    expect(CASE_REMOVAL_REASONS).toEqual(['address_or_phone', 'health_information', 'another_persons_name']);
  });

  it('classifies posting-rule refusals and ignores non-posting errors', () => {
    expect(channelPostingRefusalKey({ mode: 'read_only', refusal: 'channel-read-only', maySet: false })).toBe('posting.readOnly');
    expect(channelPostingRefusalKey({ mode: 'staff_only', refusal: 'channel-staff-only', maySet: false })).toBe('posting.staffOnly');
    expect(channelPostingRefusalKey({ mode: 'members', refusal: 'channel-archived', maySet: false })).toBe('posting.archived');
    expect(channelPostingRefusalKey({ mode: 'members', refusal: null, maySet: true })).toBeNull();
    expect(channelPostingErrorKey({ code: '42501', hint: 'channel-read-only' })).toBe('posting.readOnly');
    expect(channelPostingErrorKey({ code: '42501', hint: 'channel-staff-only' })).toBe('posting.staffOnly');
    expect(channelPostingErrorKey({ code: '42501', hint: 'channel-archived' })).toBe('posting.archived');
    expect(channelPostingErrorKey({ code: '42501', hint: 'channel-topic-closed' })).toBe('posting.closed');
    // #16428: a reply to a post removed in the same moment says so.
    expect(channelPostingErrorKey({ code: '42501', hint: 'channel-post-removed' })).toBe('refused.alreadyRemoved');
    expect(channelPostingErrorKey({ code: '42501', hint: 'other' })).toBeNull();
  });

  it('validates removal reasons and optional report notes against the 1,000-character limit', () => {
    expect(REMOVAL_REASON_LIMIT).toBe(1000);
    expect(validateRemovalReason('   ').ok).toBe(false);
    expect(validateRemovalReason('Private   address').ok).toBe(true);
    expect(validateRemovalReason('a'.repeat(1001)).ok).toBe(false);
    expect(validateOptionalReportNote('')).toEqual({ ok: true, value: null });
    expect(validateOptionalReportNote('a'.repeat(1001)).ok).toBe(false);
  });

  it('keeps report calendar days date-only without timezone drift', () => {
    expect(formatReportCalendarDay('2026-12-24', 'en')).toMatch(/Dec 24, 2026/);
    expect(formatReportCalendarDay('2026-12-24', 'es')).toMatch(/24.*dic.*2026/i);
  });

  it('checks campaign staff roles and routes channel moderation notifications cleanly', () => {
    expect(hasChannelModerationStaffRole(['member'])).toBe(false);
    expect(hasChannelModerationStaffRole(['regional_rep'])).toBe(false);
    expect(hasChannelModerationStaffRole(['steward'])).toBe(true);
    expect(hasChannelModerationStaffRole(['member', 'admin'])).toBe(true);
    expect(notificationDestination('messages', 'channel.post_reported')).toBe('/reported-posts');
    expect(notificationDestination('messages', 'channel.post_removed')).toBe('/messages');
    expect(notificationDestination('messages', 'channel.report_kept')).toBe('/messages');
    expect(notificationDestination('messages', 'channel.report_removed')).toBe('/messages');
  });

  it('shows the removed-post notice in channel inbox previews in English and Spanish', () => {
    const channel = {
      id: 'thread-1',
      name: 'General',
      unread: 0,
      topic: 'Campaign talk',
      messages: [
        {
          id: 'post-removed',
          author: 'Pat',
          initials: 'PT',
          time: '9:00 AM',
          createdAt: '2026-12-25T14:00:00Z',
          removedAt: '2026-12-25T14:05:00Z',
          body: '',
        },
      ],
    };
    const [enRow] = buildMessageInbox([], [channel], undefined, 'en-US');
    const [esRow] = buildMessageInbox([], [channel], undefined, 'es-US');
    expect(enRow?.preview).toBe('This post was removed');
    expect(esRow?.preview).toBe('Esta publicación fue eliminada');
  });

  // #16452: the preview asks removedAt before the body, so a
  // removed post whose body still carries words shows the removed sentence.
  it('shows the removed sentence for a removed post whose body is not empty', () => {
    const channel = {
      id: 'thread-1', name: 'General', unread: 0, topic: 'Campaign talk',
      messages: [{
        id: 'post-removed', author: 'Pat', initials: 'PT', time: '9:00 AM',
        createdAt: '2026-12-25T14:00:00Z', removedAt: '2026-12-25T14:05:00Z',
        body: 'Jordan lives at 14 Elm Street',
      }],
    };
    const [row] = buildMessageInbox([], [channel], undefined, 'en-US');
    expect(row?.preview).toBe('This post was removed');
    expect(row?.preview).not.toContain('Elm Street');
  });

  // #16452: the spoken name of a channel row is the removed
  // sentence, in the reader's language, even when the stored body still has words.
  it.each<[ChannelContentLanguage, string]>([['en', 'This post was removed'], ['es', 'Esta publicación fue eliminada']])(
    'speaks the removed sentence instead of the stored words (%s)',
    (language, sentence) => {
      const removed: { removedAt: string; body: string } = { removedAt: '2026-12-25T14:05:00Z', body: 'Jordan lives at 14 Elm Street' };
      const spoken = shownChannelPostText(removed, language);
      expect(spoken).toBe(sentence);
      expect(spoken).not.toContain('Elm Street');
      expect(shownChannelPostText({ body: 'Meeting at noon' }, language)).toBe('Meeting at noon');
    },
  );
});

describe('joinChapterTopic shared private channel', () => {
  it('shares one private campaign topic across listeners and closes only after the last leaves', () => {
    const broadcastHandlers = new Map<string, (msg: { payload?: Record<string, unknown> }) => void>();
    const subscribe = vi.fn((cb?: (status: string) => void) => cb?.('SUBSCRIBED'));
    const channelObj = {
      on: vi.fn((_type: 'broadcast', filter: { event: string }, cb: (msg: { payload?: Record<string, unknown> }) => void) => {
        broadcastHandlers.set(filter.event, cb);
        return channelObj;
      }),
      subscribe,
    };
    const removeChannel = vi.fn();
    const setAuth = vi.fn(async () => undefined);
    const client = { channel: vi.fn(() => channelObj), removeChannel, realtime: { setAuth } };

    const first = vi.fn();
    const second = vi.fn();
    const leaveFirst = joinChapterTopic(client, 'chapter-1', { channel_post_removed: first });
    const leaveSecond = joinChapterTopic(client, 'chapter-1', { channel_post_removed: second });

    expect(client.channel).toHaveBeenCalledWith('chapter-tasks:chapter-1', { config: { private: true } });
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(setAuth).toHaveBeenCalledTimes(1);

    broadcastHandlers.get('channel_post_removed')?.({ payload: { threadId: 'thread-7' } });
    expect(first).toHaveBeenCalledWith({ threadId: 'thread-7' });
    expect(second).toHaveBeenCalledWith({ threadId: 'thread-7' });

    leaveFirst();
    expect(removeChannel).not.toHaveBeenCalled();

    broadcastHandlers.get('channel_post_removed')?.({ payload: { threadId: 'thread-8' } });
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledWith({ threadId: 'thread-8' });

    leaveSecond();
    expect(removeChannel).toHaveBeenCalledTimes(1);
  });
});
