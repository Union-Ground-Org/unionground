// The chapter's private live topic, chapter-tasks:<chapter>. The task board
// hears its changes there, and an open channel topic hears that a post was
// removed. The realtime client hands out one channel per topic, so a
// second listener gets the first one's: subscribing again does nothing, and
// closing it would silence the first. So the listeners share the channel, and
// the last one to go closes it.
const open = new WeakMap(); // channel -> { members, events, subscribed }

/**
 * Listens to a chapter's topic; returns the function that stops listening.
 * @param {object} client a Supabase client for the signed-in reader
 * @param {string} chapterId
 * @param {Record<string, (payload: object | undefined) => void>} handlers by broadcast event
 * @param {() => void} [onSubscribed] each time the topic is live for this listener
 */
export function joinChapterTopic(client, chapterId, handlers, onSubscribed) {
  const channel = client.channel(`chapter-tasks:${chapterId}`, { config: { private: true } });
  const first = !open.has(channel);
  if (first) open.set(channel, { members: new Set(), events: new Set(), subscribed: false });
  const shared = open.get(channel);
  const member = { handlers, onSubscribed };
  shared.members.add(member);
  for (const event of Object.keys(handlers)) {
    if (shared.events.has(event)) continue;
    shared.events.add(event);
    channel.on("broadcast", { event }, (message) => {
      for (const listener of [...shared.members]) listener.handlers[event]?.(message?.payload);
    });
  }
  if (first) {
    // A private topic is authorized by the realtime.messages SELECT policy,
    // which needs the reader's access token on the socket. Fire-and-forget on
    // purpose: awaiting it would let the caller's cleanup race the subscription
    // it exists to tear down. A rejection is swallowed: the socket re-auths on
    // the next auth event, and a page that misses live changes still refetches.
    try {
      const authed = client.realtime?.setAuth?.();
      if (authed && typeof authed.catch === "function") authed.catch(() => { /* the next auth event re-authorizes the socket */ });
    } catch { /* no realtime client (stubbed or offline): subscribe still no-ops safely */ }
    channel.subscribe((status) => {
      shared.subscribed = status === "SUBSCRIBED";
      if (shared.subscribed) for (const listener of [...shared.members]) listener.onSubscribed?.();
    });
  } else if (shared.subscribed) onSubscribed?.();
  return () => {
    if (!shared.members.delete(member) || shared.members.size) return undefined;
    open.delete(channel);
    return client.removeChannel(channel);
  };
}
