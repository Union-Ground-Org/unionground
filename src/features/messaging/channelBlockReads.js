import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { loadChannelBlocks } from "./channelBlocks.js";

// The website asks whom the reader blocked on every load of Messages and
// Organize. A read whose function the server does not have must never be sent on
// a page load, so this list stayed empty until the migration that adds
// public.get_my_channel_blocks was live on every site.
// Not frozen: the tests of the switched-on website fill it before anything loads.
export const CHANNEL_BLOCK_READS = ["rpc:get_my_channel_blocks"];

// A channel opens without this list, so it never waits long for it.
export const CHANNEL_BLOCKS_DEADLINE_MS = 2_500;

/**
 * The reader's blocks, as `{ data, error: null }`. Only the session loader asks: it keeps one
 * valid question at a time, so no older answer can undo a newer one, and earlier posts, a linked
 * post and the unread mark go by the page's list. Rejects when the answer is late, fails, or is not
 * two whole lists of ids: none of these says that nobody is blocked. `onLate` gets a good answer that came too late.
 * `onNamed` gets the people a damaged answer still names: they can only be added to those put away already.
 */
export async function askChannelBlocks(client, onLate = () => {}, onNamed = () => {}) {
  const answer = (async () => {
    const { data, error } = await client.rpc("get_my_channel_blocks");
    if (error) throw error;
    const blocks = await loadChannelBlocks({ rpc: async () => ({ data }) });
    if (!["people", "official"].every((list) => Array.isArray(data?.[list]) && data[list].length === blocks[list].length)) {
      if (blocks?.people.length) onNamed(blocks.people);
      throw new Error("Channel block list incomplete");
    }
    return { data: blocks, error: null };
  })();
  try {
    return await withLoadDeadline(answer, CHANNEL_BLOCKS_DEADLINE_MS);
  } catch (error) {
    answer.then(onLate, () => {}); // swallow-ok: the failure is thrown below
    throw error;
  }
}
