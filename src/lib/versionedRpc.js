// The website and the phones ship before the forms that take the version of
// what the page showed. PostgREST refuses an unknown form while it plans the request
// (PGRST202), before anything is written, so the first form is sent then. Every other
// answer, a lost one included, stands: the save may have landed.
/**
 * @template {{ data: unknown, error: unknown }} Result
 * @param {(args: Record<string, unknown>) => PromiseLike<Result>} send
 * @param {Record<string, unknown>} args
 * @param {Record<string, unknown> | null} seen the version arguments, or null when the page has none
 */
export async function sendWithVersion(send, args, seen) {
  if (!seen) return send(args);
  const result = await send({ ...args, ...seen });
  const { error, status } = /** @type {{ error: { code?: string } | null, status?: number }} */ (result);
  // A bare 404 without a code is the same answer (memberApi errorWithMissingFunctionCode).
  return error && (error.code === "PGRST202" || (status === 404 && !error.code)) ? send(args) : result;
}

/** A save refused because the case, or what a closing question showed, is newer now. */
export const caseIsNewer = (/** @type {unknown} */ error) => /** @type {{ code?: string } | null} */ (error)?.code === "PT409"
  && /(?:^|: )(?:case changed|macro cases changed)$/.test(String(/** @type {{ message?: string }} */ (error).message ?? ""));

// The saves that compare the one thing they write, not the whole case. The
// database names in `details` what is newer (migration 20261221067273); a client that
// reads again right before its save says the same with changedSave.
const CHANGED = new Set(["case_settlement_changed", "case_restriction_changed", "case_coordinator_changed", "case_deadline_changed"]);

/** Which of them a refusal is about, or null. @param {unknown} error @returns {string | null} */
export function changedSaveDetail(error) {
  const { code, details } = /** @type {{ code?: unknown, details?: unknown }} */ (error ?? {});
  return code === "PT409" && typeof details === "string" && CHANGED.has(details) ? details : null;
}

/** Marks a failure of the read right before a save: the save itself was never sent.
 * @template T @param {T} error @returns {T} */
export const nothingSent = (error) => Object.assign(/** @type {any} */ (error), { nothingSent: true });

/** The refusal a client gives itself. It names nobody and nothing that was stored. @param {string} details */
export const changedSave = (details) => Object.assign(new Error(details), { code: "PT409", details });
