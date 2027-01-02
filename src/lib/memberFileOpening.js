import { isStepUpRequired, STEP_UP_ERROR } from "./sessionRestriction.js";

// Step one. Before staff get a file of a member's case, form or Pay and
// proof log, or read a form the member handed in, the entry of the member's
// access history is written. The database decides whether this person may read
// it, whose it is and whether an entry is due (none for one's own, none for a
// shared demo persona). Without its answer nothing is fetched and nothing shown.
//
// `reason` tells the page which sentence to say: "refused" is an answer that
// trying again does not change; "unionless" too, where nothing says which union
// the item belongs to, so no entry can be written; "unrecorded" is worth
// another try.
export class MemberFileOpeningError extends Error {
  constructor(reason, cause) {
    super(`member-file-opening-${reason}`, { cause });
    this.name = "MemberFileOpeningError";
    this.reason = reason;
  }
}

// A form named in a message can be the reader's own, and no page says so before
// it is read. Whose it is comes first; one's own needs no entry and never waits
// for one. An owner that cannot be read is treated as somebody else.
export async function recordFormOpening(client, formId, readerId) {
  let owner = null;
  try {
    const { data, error } = await client.from("member_forms").select("user_id").eq("id", formId).maybeSingle();
    if (!error) owner = data?.user_id ?? null;
  } catch { /* swallow-ok: the entry is asked for, as for anybody else's form */ }
  if (owner && owner === readerId) return;
  await recordMemberFileOpening(client, "form", formId);
}

export async function recordMemberFileOpening(client, kind, id) {
  let result;
  try {
    const ask = () => client.rpc("record_member_file_opening", { p_kind: kind, p_id: id });
    result = await ask();
    // A long save of a case kept the entry waiting for three seconds (55P03).
    // Nothing was written, so it is asked for once more.
    if (result?.error?.code === "55P03") result = await ask();
  } catch (cause) {
    throw new MemberFileOpeningError("unrecorded", cause);
  }
  if (!result?.error && result?.data?.ok === true) return;
  const error = result?.error;
  // A server that does not have the function yet has nothing to write with; it
  // opens files as it did before.
  if (error?.code === "PGRST202") return;
  if (error?.code === "42501" && isStepUpRequired(error)) throw new Error(STEP_UP_ERROR);
  throw new MemberFileOpeningError({ 42501: "refused", 55000: "unionless" }[error?.code] ?? "unrecorded", error);
}
