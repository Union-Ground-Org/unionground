// Whether a person may still open the case on screen is said by the server
// alone, and only when it is asked. This is the one place that notices when it
// should be: the client that carries a person's saves (services/supabase.ts)
// sends through `doubtingRefusals`, so no card says it for itself, and a new
// save is noticed without a line of its own. It names no reason. Any refused
// reply may mean that access has ended, or only that this one action or value
// was not right; the case page then asks for the case row, which decides.
const listeners = new Set<() => void>();

/** The case page, while it is open. With nobody listening a doubt is nothing. */
export function onAccessDoubted(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** For the few requests that do not go through that client. */
export function accessDoubted(): void {
  for (const listener of [...listeners]) listener();
}

// A read of a case that finds no row is an answer too, though the server calls
// it a success: a save that looks for its own case first is not sent then.
function foundNoCase(input: RequestInfo | URL, reply: Response): boolean {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return /\/rest\/v1\/member_cases\?/u.test(url) && (reply.headers.get('content-range') ?? '').startsWith('*/');
}

/** A request without an answer raises no doubt: the save itself says that it could not be confirmed. */
export function doubtingRefusals(send: typeof fetch): typeof fetch {
  return async (input, init) => {
    const reply = await send(input, init);
    if (reply.status >= 400 || foundNoCase(input, reply)) accessDoubted();
    return reply;
  };
}

// The case is read in parts: its row, then updates, deadlines, steps and the
// outcome. Only the row says whether the person may open it. A part that was
// refused or could not be read is marked, so nobody takes it for that answer.
const parts = new WeakSet<object>();
export function ofCasePart(error: unknown): unknown {
  if (error && typeof error === 'object') parts.add(error);
  return error;
}
export function isCasePart(error: unknown): boolean {
  return Boolean(error) && typeof error === 'object' && parts.has(error as object);
}
