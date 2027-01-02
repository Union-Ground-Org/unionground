// A private two-person write's answer is published to the page (the
// Messages peer projection, the page-wide device-parity store and App's
// data.peerContact). The session-bound writer fixes who sends when the request
// leaves; this fixes who receives the answer. Each write runs under the member
// operation captured at the press (App's memberOperation, from
// createSessionGuard): an answer that lands after the account changed resolves
// to nothing, so Messages publishes nothing, as the first message to an
// officer and the cross-chapter send already do. Reads and every other member
// of the api pass through unchanged.
export const GUARDED_PEER_CONTACT_WRITES = Object.freeze(["request", "respond", "send", "setBlock", "markRead", "markUnread"]);

// Each write is named, not looked up by a computed name, so the read-RPC drift
// guard can still resolve every call site.
export function guardPeerContactWrites(api, operation) {
  if (!api || typeof operation?.run !== "function") return api;
  const { request, respond, send, setBlock, markRead, markUnread } = api;
  const guard = (write) => (typeof write === "function" ? (...args) => operation.run(() => write(...args)) : write);
  return { ...api, request: guard(request), respond: guard(respond), send: guard(send), setBlock: guard(setBlock), markRead: guard(markRead), markUnread: guard(markUnread) };
}
