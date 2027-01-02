import { SharedEditStop } from "./sharedFormEdit.js";

// The staff saves that replace a whole row take the values the person
// saw (p_expected, by column name). The database refuses the save, writing
// nothing, when one of them has changed since the read just before it. That is
// told like any other newer change: the next save reads again and shows it.
//
// A database that does not have the parameter yet (migration
// staff_saves_refuse_what_changed_meanwhile) does not know the call, so nothing
// has run and the save goes as before. A new item has no `expected`.
// A bare 404 without a code is the same answer (see memberApi.js).
// The arguments to try in turn: with the values, then as before.
export const expectedTries = (args, expected) => (expected ? [{ ...args, p_expected: expected }, args] : [args]);
export const isUnknownCall = (result) => Boolean(result?.error) && (result.error.code === "PGRST202" || (result.status === 404 && !result.error.code));

// The database's refusal of a save, as the stop its form shows.
// "changed_since_own_save": the person's earlier save, which got no answer, is
// stored after all and the item has changed since. The server names nobody.
export function refusalAsStop(result) {
  const reason = result?.error?.code === "PT409" && { changed_since_opened: "changed", changed_since_own_save: "unclear" }[result.error.details];
  if (reason) throw Object.assign(new SharedEditStop(reason), { refused: true });
  return result;
}

// `send` makes the call, so its name stands where the call is made (the RPC
// drift guard reads the names there).
export async function sendExpecting(send, args, expected) {
  let result;
  for (const fields of expectedTries(args, expected)) {
    result = await send(fields);
    if (!isUnknownCall(result)) break;
  }
  return refusalAsStop(result);
}

// The name of this save and of the earlier ones that got no answer, when `seen` has them.
export const attemptIn = (seen) => (seen?.save ? { save: seen.save, unanswered: seen.unanswered ?? [] } : {});

// The named columns of a stored row, for `expected`.
export const seenIn = (row, columns) => (row ? { ...Object.fromEntries(columns.map((column) => [column, row[column] ?? null])), ...attemptIn(row) } : null);
