// A row sent again after its answer was lost must be the same row. The app makes the row's id once per
// send: a second insert under it stores nothing and answers with the first row.
//
// insert(id) runs the insert, with that id or, for null, without one. first(id)
// reads the stored row in the same shape. Both answer as PostgREST does. sent
// holds what the row was sent with, null for what is not known: a stored row with
// anything else is not this send, and the refusal stands.
/**
 * @template T, U
 * @param {string | null | undefined} id
 * @param {(id: string | null) => PromiseLike<T>} insert
 * @param {(id: string) => PromiseLike<U>} first
 * @param {Record<string, unknown>} [sent]
 * @returns {Promise<T | U>}
 */
export async function insertOnce(id, insert, first, sent = {}) {
  if (!id) return insert(null);
  const result = await insert(id);
  const { error = null } = /** @type {{ error?: { code?: string, message?: string } | null }} */ (result) ?? {};
  // Before the database file nobody may name the id. The insert was
  // refused whole, so sending it as before stores it once.
  if (error?.code === "42501" && /^permission denied for table/.test(error.message ?? "")) return withoutItsKey(await insert(null));
  // The posting rule answers before the id is compared: a channel or topic that
  // stopped taking posts since the first try refuses this one, although the
  // first may be stored.
  if (error?.code === "23505" || error?.code === "42501") {
    // No row to read: another unique rule refused, or the person may no longer
    // read the first one. The refusal is the answer, and the caller gives the
    // id up (idRefused), so the next try is not refused for it again.
    const stored = await first(id);
    const { data = null, error: unread = null } = /** @type {{ data?: Record<string, unknown> | null, error?: unknown }} */ (stored) ?? {};
    // A posting refusal stands when the look for the first row fails.
    if (unread) return error.code === "23505" ? stored : result;
    // A post or a title removed since then keeps its place, not its words.
    const same = (/** @type {[string, unknown]} */ [column, value]) => value == null || data?.[column] === value
      || (column === "body" && Boolean(data?.removed_at)) || (column === "title" && Boolean(data?.title_removed_at));
    return data && Object.entries(sent).every(same) ? stored : result;
  }
  return result;
}

/** Whether a send failed because its id could not be used. @param {unknown} error */
export function idRefused(error) {
  const failure = /** @type {{ code?: unknown, error?: { code?: unknown } | null } | null} */ (error);
  return (failure?.error?.code ?? failure?.code) === "23505";
}

/** Marks the answer of a send the database could not take a key for yet, its
 * failure or its row. When an answer is lost then, the same send again may be
 * stored twice, so no page may promise otherwise. @template T @param {T} result @returns {T} */
export function withoutItsKey(result) {
  const { error = null, data = null } = /** @type {{ error?: object | null, data?: unknown }} */ (result) ?? {};
  // Plain on an error, so that a copy of it keeps the mark; hidden on a row.
  const answer = error ?? data;
  if (answer && typeof answer === "object") Object.defineProperty(answer, "keyless", { value: true, configurable: true, writable: true, enumerable: Boolean(error) });
  return result;
}
