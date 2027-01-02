import { describe, expect, it } from 'vitest';
import { isHiddenChannelPost, loadChannelBlocks, NO_CHANNEL_BLOCKS, shownChannelPostsFilter } from '../../../../src/features/messaging/channelBlocks.js';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const [ben, olive] = [id(1), id(2)];
const blocks = { people: [ben, olive], official: [olive] };

describe('posts of a blocked person (#15989)', () => {
  it('hides only an unofficial post of somebody the reader blocked', () => {
    expect(isHiddenChannelPost({ author_id: ben }, blocks)).toBe(true);
    expect(isHiddenChannelPost({ author_id: ben, written_in_office: false }, blocks)).toBe(true);
    expect(isHiddenChannelPost({ author_id: ben, written_in_office: true }, blocks)).toBe(false);
    expect(isHiddenChannelPost({ author_id: ben, author_role: 'steward' }, blocks)).toBe(false);
    expect(isHiddenChannelPost({ author_id: ben, author_role: 'steward', written_in_office: false }, blocks)).toBe(true);
    // A post from before the office mark can carry the staff mark: it stays after the office ends.
    expect(isHiddenChannelPost({ author_id: ben, written_in_office: null, written_as_staff: true }, blocks)).toBe(false);
    expect(isHiddenChannelPost({ author_id: ben, written_in_office: null, written_as_staff: false }, blocks)).toBe(true);
    expect(isHiddenChannelPost({ authorId: ben, writtenAsStaff: true }, blocks)).toBe(false);
    expect(isHiddenChannelPost({ author_id: ben, written_in_office: false, written_as_staff: true }, blocks)).toBe(true);
    // No mark on an older post: the office held today decides. A mark decides alone.
    expect(isHiddenChannelPost({ author_id: olive, written_in_office: null }, blocks)).toBe(false);
    expect(isHiddenChannelPost({ author_id: olive, written_in_office: false }, blocks)).toBe(true);
    // Removed words are the same sentence for everybody.
    expect(isHiddenChannelPost({ author_id: ben, removed_at: '2026-12-24T12:00:00Z' }, blocks)).toBe(false);
    for (const author of [id(3), null, undefined]) expect(isHiddenChannelPost({ author_id: author }, blocks)).toBe(false);
    for (const none of [null, undefined, NO_CHANNEL_BLOCKS]) expect(isHiddenChannelPost({ author_id: ben }, none)).toBe(false);
  });

  it('asks the server for the same posts, and for nothing special without a block', () => {
    expect(shownChannelPostsFilter(blocks)).toBe(`author_id.is.null,author_id.not.in.(${ben},${olive}),and(written_in_office.is.null,author_role.not.is.null),and(written_in_office.is.null,written_as_staff.is.true),written_in_office.is.true,and(written_in_office.is.null,author_id.in.(${olive}))`);
    expect(shownChannelPostsFilter({ people: [ben], official: [] })).toBe(`author_id.is.null,author_id.not.in.(${ben}),and(written_in_office.is.null,author_role.not.is.null),and(written_in_office.is.null,written_as_staff.is.true),written_in_office.is.true`);
    for (const none of [null, undefined, NO_CHANNEL_BLOCKS, { people: Array.from({ length: 101 }, () => ben), official: [] }]) expect(shownChannelPostsFilter(none)).toBeNull();
  });

  it('reads the list, takes only ids from it, and tells a missing function from a failure', async () => {
    const client = (answer: object) => ({ rpc: async (name: string) => { expect(name).toBe('get_my_channel_blocks'); return answer; } });
    expect(await loadChannelBlocks(client({ data: { people: [ben, 'x),or(', 7], official: null }, error: null }))).toEqual({ people: [ben], official: [] });
    expect(await loadChannelBlocks(client({ data: { ...blocks, chapterId: 'east' }, error: null }))).toEqual({ ...blocks, chapterId: 'east' });
    for (const code of ['PGRST202', '42883']) expect(await loadChannelBlocks(client({ data: null, error: { code } }))).toBeNull();
    await expect(loadChannelBlocks(client({ data: null, error: { code: '42501' } }))).rejects.toMatchObject({ code: '42501' });
  });
});
