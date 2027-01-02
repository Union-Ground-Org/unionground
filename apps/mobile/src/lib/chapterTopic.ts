// The chapter's private live topic, chapter-tasks:<chapter>. An open channel
// topic hears that a post or title was removed (#15919 / #16430). The realtime
// client hands out one channel per topic, so listeners share the channel and
// the last one to leave closes it.

export type ChapterTopicPayload = Record<string, unknown> | undefined;
export type ChapterTopicHandlers = Record<string, (payload: ChapterTopicPayload) => void>;

type RealtimeLikeChannel = {
  on: (type: 'broadcast', filter: { event: string }, callback: (message: { payload?: ChapterTopicPayload }) => void) => unknown;
  subscribe: (callback?: (status: string) => void) => unknown;
};

export type ChapterTopicClient<Channel extends RealtimeLikeChannel = RealtimeLikeChannel> = {
  channel: (name: string, options?: { config: { private: boolean } }) => Channel;
  removeChannel?: (channel: Channel) => unknown;
  realtime?: { setAuth?: () => unknown };
};

type Listener = {
  handlers: ChapterTopicHandlers;
  onSubscribed?: () => void;
};

type SharedChannel = {
  members: Set<Listener>;
  events: Set<string>;
  subscribed: boolean;
};

const open = new WeakMap<RealtimeLikeChannel, SharedChannel>();

/**
 * Listens to a chapter's private broadcast topic; returns the function that
 * stops listening.
 */
export function joinChapterTopic<Channel extends RealtimeLikeChannel>(
  client: ChapterTopicClient<Channel>,
  chapterId: string,
  handlers: ChapterTopicHandlers,
  onSubscribed?: () => void,
): () => unknown {
  const channel = client.channel(`chapter-tasks:${chapterId}`, { config: { private: true } });
  const first = !open.has(channel);
  if (first) open.set(channel, { members: new Set(), events: new Set(), subscribed: false });
  const shared = open.get(channel)!;
  const member: Listener = { handlers, onSubscribed };
  shared.members.add(member);

  for (const event of Object.keys(handlers)) {
    if (shared.events.has(event)) continue;
    shared.events.add(event);
    channel.on('broadcast', { event }, (message) => {
      for (const listener of [...shared.members]) {
        listener.handlers[event]?.(message?.payload);
      }
    });
  }

  if (first) {
    // A private topic is authorized by the realtime.messages SELECT policy,
    // which needs the reader's access token on the socket. Fire-and-forget on
    // purpose so cleanup never races the subscription it tears down.
    try {
      const authed = client.realtime?.setAuth?.();
      if (authed && typeof (authed as PromiseLike<unknown>).then === 'function') {
        void Promise.resolve(authed).catch(() => { /* the next auth event re-authorizes the socket */ });
      }
    } catch { /* stubbed or offline realtime client */ }
    channel.subscribe((status) => {
      shared.subscribed = status === 'SUBSCRIBED';
      if (shared.subscribed) {
        for (const listener of [...shared.members]) listener.onSubscribed?.();
      }
    });
  } else if (shared.subscribed) {
    onSubscribed?.();
  }

  return () => {
    if (!shared.members.delete(member) || shared.members.size > 0) return undefined;
    open.delete(channel);
    return client.removeChannel?.(channel);
  };
}
