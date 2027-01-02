// Who can open a member's
// case. The database decides it (private.case_readers); nothing here widens or
// guesses it, and an answer that did not come is "unknown", never "somebody can".

import { withLoadDeadline } from "./loadDeadline.js";

const GAP_REASONS = new Set(["none", "two_step", "part", "single"]);

/** Whom the member can write to when nobody can open the case: a Steward who
 * can read them, else an Admin the server lets them write to, else nobody. */
export function caseReaderContact(stewardMessages, people) {
  if (stewardMessages === true) return { kind: "steward" };
  const writable = (Array.isArray(people) ? people : []).filter((person) => person?.canMessage === true && typeof person.id === "string");
  const own = writable.find((person) => person.administrator);
  if (own) return { kind: "administrator", person: { id: own.id, name: own.name } };
  const local = writable.find((person) => person.organizationAdministrator);
  return local ? { kind: "organizationAdministrator", person: { id: local.id, name: local.name } } : null;
}

/** The member's own question, about the chapter they have open or one case of
 * theirs. `loadLeadership` is getChapterLeadership, asked only when no Steward
 * can read a message. Never rejects: { state: "open" | "nobody" | "unknown", contact }. */
export async function readMyCaseReaders(client, caseId, loadLeadership) {
  let answer;
  try {
    const { data, error } = await withLoadDeadline(client.rpc("get_my_case_reader_status", { p_case_id: caseId }));
    answer = error ? null : data;
  } catch { answer = null; } // swallow-ok: the member reads that it could not be checked
  if (typeof answer?.canOpen !== "boolean") return { state: "unknown", contact: null };
  if (answer.canOpen) return { state: "open", contact: null };
  let people = [];
  if (answer.stewardMessages !== true) {
    try { people = (await withLoadDeadline(loadLeadership(client))).people; } catch { /* swallow-ok: then the sentence names no one to write to */ }
  }
  return { state: "nobody", contact: caseReaderContact(answer.stewardMessages, people) };
}

/** The Admin's list from its RPC result, or null when it could not be read. */
export function chapterReaderGaps(result) {
  if (!result || result.error || !Array.isArray(result.data)) return null;
  const rows = result.data;
  if (!rows.every((row) => typeof row?.chapterId === "string" && GAP_REASONS.has(row.reason))) return null;
  return rows.map((row) => ({
    chapterId: row.chapterId,
    chapterName: typeof row.chapterName === "string" && row.chapterName.trim() ? row.chapterName.trim() : row.chapterId,
    reason: row.reason,
    stewardReading: row.stewardReading === true,
  }));
}

export async function readChapterReaderGaps(client) {
  try {
    return chapterReaderGaps(await withLoadDeadline(client.rpc("list_chapters_without_case_reader")));
  } catch {
    return null; // swallow-ok: null is shown as "could not check"
  }
}

/** Only these need an Admin; "single" is a tip in Chapter access. */
export const gapNeedsAdmin = (gap) => gap.reason !== "single";

/** The last part of the sentence's key: "let Stewards read cases" is no way out where they already may. */
export function chapterGapWord(gap) {
  return gap.reason === "none" && gap.stewardReading ? "noneReadingOn" : gap.reason;
}
