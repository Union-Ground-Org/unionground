// What a member who blocked somebody sees in chapter channels, for the
// website and both phone apps. The rule is the server's
// (private.channel_post_hidden_for): the viewer blocked the
// author, and the post is not official. Only posts without the office mark fall
// back to the staff mark, the role label (which can come from another chapter) or
// the office held today.
export const NO_CHANNEL_BLOCKS = Object.freeze({ people: Object.freeze([]), official: Object.freeze([]) });

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ids = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === "string" && UUID.test(id)) : []);

/**
 * The people the signed-in person blocked. Null while the server does not have
 * the function yet: then everything shows as it did before. A failed read throws.
 */
export async function loadChannelBlocks(client) {
  const { data, error } = await client.rpc("get_my_channel_blocks");
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return null;
    throw error;
  }
  const blocks = { people: ids(data?.people), official: ids(data?.official) };
  return typeof data?.chapterId === "string" ? { ...blocks, chapterId: data.chapterId } : blocks;
}

/**
 * The list after the server confirmed one block or its end. Null when the answer
 * names nobody (an older server, or one that cannot be read): then only the next
 * read of the list decides. An officer is named in a field of its own
 * (blockedOfficialId), so an installed app that knows only blockedId never puts
 * an official notice away. The office counts only in the chapter it was asked
 * for; without that chapter the person is not taken for an officer.
 */
export function confirmedChannelBlocks(previous, answer, blocked, chapterId = previous?.chapterId) {
  const [person] = ids([blocked ? answer?.blockedOfficialId ?? answer?.blockedId : answer?.unblockedId]);
  if (!person) return null;
  const inOffice = Boolean(blocked && answer.blockedOfficialId && chapterId && answer.chapterId === chapterId);
  const others = (list) => (list ?? []).filter((id) => id !== person);
  return {
    people: [...others(previous?.people), ...(blocked ? [person] : [])],
    official: [...(previous?.chapterId === chapterId ? others(previous?.official) : []), ...(inOffice ? [person] : [])],
    ...(chapterId ? { chapterId } : {}),
  };
}

/** A post row, as read from the table or as the website carries it. */
export function isHiddenChannelPost(post, blocks) {
  const author = post?.author_id ?? post?.authorId;
  if (!author || !blocks?.people.includes(author)) return false;
  // Removed words are gone for everybody: nothing is left to hide.
  if (post.removed_at ?? post.removedAt) return false;
  const inOffice = post.written_in_office ?? post.writtenInOffice;
  return !(inOffice ?? ((post.written_as_staff ?? post.writtenAsStaff) === true
    || Boolean(post.author_role ?? post.authorRole) || blocks.official.includes(author)));
}

// A longer list would not fit in a request line; the rows are then sorted out here.
const MAX_FILTER_PEOPLE = 100;

/** The same rule as a PostgREST `or` filter on chapter_thread_posts, or null when nobody is blocked. */
export function shownChannelPostsFilter(blocks) {
  const people = blocks?.people ?? [];
  if (!people.length || people.length > MAX_FILTER_PEOPLE) return null;
  const official = blocks.official.length ? `,and(written_in_office.is.null,author_id.in.(${blocks.official.join(",")}))` : "";
  return `author_id.is.null,author_id.not.in.(${people.join(",")}),and(written_in_office.is.null,author_role.not.is.null),and(written_in_office.is.null,written_as_staff.is.true),written_in_office.is.true${official}`;
}
