import type { MessagesTile } from '../lib/messagesHomeTiles';
import { useCatchUpTile } from './useCatchUpTile';
import { useLaterTile } from './useLaterTile';
import { useThreadsTile } from './useThreadsTile';

/**
 * The tiles on the phone's Messages home, for `MessagesTileRow`. Each record
 * adds its tile as ONE line below: a hook of its own that returns its
 * `MessagesTile`, or null while its function is not built or the person, in
 * the role they wear, cannot use it (W1, W13). The row puts them in the drawn
 * order (`MESSAGES_TILE_ORDER`) whatever order the lines are in, so lines may
 * be added in any order.
 *
 *   useCatchUpTile(),   // #13572 Catch up: count of unread conversations
 *   useThreadsTile(),   // #13574 Threads: count of threads with unread replies
 *   useLaterTile(),     // #13582 Later: count of saved messages in progress
 *   useDraftsTile(),    // #13573 Drafts and sent
 *
 * A tile's count is a number, `loading`, or `failed` (drawn as a dash, never
 * a zero: standards 3.3).
 */
export function useMessagesHomeTiles(): readonly (MessagesTile | null)[] {
  return [
    useCatchUpTile(), // #13572 Catch up: count of unread conversations
    useThreadsTile(), // #13574 Threads: server-owned unread reply-thread count
    useLaterTile(), // #13582 saved messages in progress
  ];
}
