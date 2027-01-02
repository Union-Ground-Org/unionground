// The apps' fetch is Expo's (expo/src/winter/runtime.native.ts installs it as
// the global one). A request that gets no answer fails with "fetch failed:"
// and the platform's network error ("java.net.UnknownHostException …" on
// Android, "Could not connect to the server." on iPhone); a redirect it
// refused under redirect: 'error' fails the same way with "Redirect is not
// allowed …", which is the server's side, not the connection (#13618, proven
// on both platforms on Dec 9, 2026). The older "Network request failed" and
// "Failed to fetch" words stay for other fetches and the tests.
//
// This reads the message alone. A caller that also has an HTTP status or a
// server code keeps those first: a reply the server sent is never a lost
// connection, whatever its words (#13635).
const REFUSED_REDIRECT = /redirect is not allowed|FetchRedirectException/i;
// A timeout counts only in a fetch's own words (Expo's carry "fetch failed:",
// React Native's older one "Network request timed out"): the app's own read
// deadline ("Read timed out", src/lib/readDeadline.ts) is no fetch's answer,
// and each place keeps its own message for it (#13635).
const NO_ANSWER = /fetch failed|failed to fetch|network ?request (?:failed|timed out)|networkerror|load failed|connection reset|aborted/i;
// A certificate or TLS refusal reaches the server's side (or something in
// between) and asking the member to check the connection would not help,
// unless the handshake itself timed out or was cut (ledger 1450 b). Android
// names every secure-socket failure javax.net.ssl.*, so a connection that
// dropped mid-handshake says so in the platform's own words: aborted, closed
// by the peer, an I/O error, a stream that ended (ledger 1464 a).
const SECURE_CHANNEL = /\bssl|\btls\b|certificat|trust anchor|secure connection/i;
const CUT_SHORT = /timed? ?out|connection (?:reset|abort|closed)|closed by peer|i\/o error during system call|unexpected end of stream|broken pipe/i;

export function readsAsNoAnswer(message: string): boolean {
  if (REFUSED_REDIRECT.test(message) || !NO_ANSWER.test(message)) return false;
  return !SECURE_CHANNEL.test(message) || CUT_SHORT.test(message);
}

// The channel pin change and the case load also take the app's own "offline"
// words as a lost connection, with or without the "TypeError: " a client puts
// before a thrown error's name (ledger 1495 b).
const OFFLINE = /^(?:typeerror:\s*)?offline\b/i;

export function readsAsLostConnection(message: string): boolean {
  return readsAsNoAnswer(message) || OFFLINE.test(message);
}

// A reply whose request got no answer: the Supabase client puts every fetch
// that threw at status 0 with an empty code, a certificate refusal and a
// refused redirect among them, and a fetch that threw outside it has no
// status. Either way the words decide; a reply the server sent, with a real
// HTTP status or a server code, never does (ledgers 1509 and 1516).
export function replyReadsAsNoAnswer(status: unknown, code: unknown, message: unknown): boolean {
  return (status === 0 || status === undefined) && !code && typeof message === 'string' && readsAsNoAnswer(message);
}
