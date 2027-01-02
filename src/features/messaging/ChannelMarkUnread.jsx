import { useEffect, useMemo, useState } from "react";
import { MarkUnreadButton } from "./CatchUpPanel.jsx";
import { blocksInChapter } from "./blockedChannelPosts.js";
import { loadChannelUnreadTarget } from "./channelUnread.js";

export function ChannelMarkUnread({ client, thread, viewerId, onMarkUnread, onMarked, refreshToken, channelBlocks = null }) {
  const [target, setTarget] = useState(null);
  const available = Boolean(onMarkUnread);
  const scope = `${viewerId}:${thread?.space_id}:${thread?.id}`;
  const actionScope = useMemo(() => ({ client, scope }), [client, scope]);
  useEffect(() => {
    let active = true;
    setTarget(null);
    if (client && viewerId && thread?.space_id && available) {
      void loadChannelUnreadTarget(client, thread.space_id, viewerId, blocksInChapter(channelBlocks, thread.chapter_id)).then((row) => {
        if (active) setTarget({ scope, row });
      }).catch(() => {}); // swallow-ok: unread is not offered without a current authorized target
    }
    return () => { active = false; };
  }, [client, available, thread?.space_id, thread?.chapter_id, viewerId, scope, refreshToken, channelBlocks]);
  // Match the owner's channel choice: the chosen thread must be the one that
  // actually becomes unread when its space's cursor moves.
  return <MarkUnreadButton key={scope} conversationId={thread?.space_id} actionScope={actionScope}
    eligible={Boolean(available && target?.scope === scope && target.row?.thread_id === thread?.id)}
    onMarkUnread={(spaceId) => onMarkUnread(spaceId, target.row)} onMarked={onMarked} />;
}
