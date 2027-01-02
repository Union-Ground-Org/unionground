import { COORDINATOR_CASE_PAGE, MemberApiError } from "../../lib/memberApi.js";
import { loadCaseMemberNames } from "../../lib/caseDeskApi.js";
import { caseRowLine } from "../../lib/caseRowLine.js";
import { countKey } from "../../lib/i18n.js";
import { normalizeText } from "../../lib/searchIndex.js";

// The Grievance coordinator's case search in the top bar. It reads the same
// first page of active cases the desk opens with (list_coordinator_cases, then
// the members' names), so every hit is a case this person may see and the desk
// can open. The database's own case search is not used here: it knows no
// member's name, and it also returns closed cases.
const KEEP_MS = 60_000;
const KEEP_UNREAD_MS = 10_000;
export const COORDINATOR_CASE_RESULTS = 5;
let kept = null;

async function readCases(client) {
  const listed = await client.rpc("list_coordinator_cases", { p_focus: "all", p_limit: COORDINATOR_CASE_PAGE });
  if (listed.error) throw new MemberApiError("Search cases", listed.error);
  const rows = Array.isArray(listed.data) ? listed.data : [];
  const ids = [...new Set(rows.map((row) => row.user_id).filter(Boolean))];
  const people = ids.length ? await client.from("member_profiles").select("id,full_name").in("id", ids) : { data: [], error: null };
  if (people.error) throw new MemberApiError("Search cases", people.error);
  const names = new Map((people.data || []).map((person) => [person.id, person.full_name || ""]));
  // A member who moved to another chapter: only the name on the case is given.
  const onCase = await loadCaseMemberNames(client, rows.filter((row) => !names.get(row.user_id)).map((row) => row.id));
  // A name that could not be read is not "nobody by that name": the list says so.
  return Object.assign(rows.map((row) => {
    const memberName = names.get(row.user_id) || onCase.get(row.id) || "";
    return {
      id: row.id, reference: row.reference || "", caseType: row.case_type, step: row.step, memberName, nameUnread: onCase.unread.has(row.id),
      match: normalizeText(`${row.reference || ""} ${memberName}`),
    };
  }), { namesUnread: onCase.unread.size > 0 });
}

// One read serves the typing of one search. It is dropped after a minute, or after
// ten seconds when names are missing from it, and never answers for
// another person, chapter or sign-in (the scope key).
function casesFor(client, scopeKey) {
  if (kept?.client === client && kept.scopeKey === scopeKey) return kept.cases;
  if (kept) clearTimeout(kept.timer);
  const entry = { client, scopeKey, cases: readCases(client) };
  const drop = () => { if (kept === entry) kept = null; };
  entry.timer = setTimeout(drop, KEEP_MS);
  entry.cases.then((cases) => {
    if (!cases.namesUnread || kept !== entry) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(drop, KEEP_UNREAD_MS);
  }, () => { clearTimeout(entry.timer); drop(); });
  kept = entry;
  return entry.cases;
}

/**
 * Active cases of the queue, whichever chapter they are in, whose reference or member's name holds
 * every word of the query. A row reads as the desk's rows do: the member, the
 * reference, the case type and the step, never the topic. `note` is
 * what the list leaves out, said in its last row: more matches than it shows,
 * cases beyond the first page, which were not searched, or members whose names
 * could not be read.
 */
export async function searchCoordinatorCases(client, query, { scopeKey, t }) {
  const words = normalizeText(query).split(/\s+/u).filter(Boolean);
  if (!words.length) return { hits: [], note: null };
  const cases = await casesFor(client, scopeKey);
  const matches = cases.filter((item) => words.every((word) => item.match.includes(word)));
  const hits = matches.slice(0, COORDINATOR_CASE_RESULTS)
    .map((item) => ({
      id: item.id,
      label: [item.memberName || t(item.nameUnread ? "caseList.memberNameUnavailable" : "caseList.member"), item.reference, caseRowLine({ caseType: item.caseType, step: item.step }, t)].filter(Boolean).join(" · "),
    }));
  const counts = { count: matches.length, searched: cases.length };
  let note = null;
  if (cases.length >= COORDINATOR_CASE_PAGE) note = t(matches.length ? countKey("command.casesMatchAmongFirst", matches.length) : "command.casesNotAllSearched", counts);
  else if (matches.length > hits.length) note = t("command.casesMoreMatch", { ...counts, shown: hits.length });
  if (cases.namesUnread) note = [t("command.casesNamesNotRead"), note].filter(Boolean).join(" · ");
  return { hits, note };
}
