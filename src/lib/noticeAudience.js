// Audience choices come from the caller's granted office scopes, never from
// ordinary unit membership; an organization steward grant counts only through
// the unit it is assigned to (#7664).
import { readDecisionGuide } from "./decisionGuide.js";
import { publishNoticeOnce } from "./noticePublishKey.js";
import { publishPreparedAnnouncement } from "./preparedAnnouncement.js";

export const NOTICE_AUDIENCE_UNAVAILABLE = "notice_audience_unavailable";

function unavailable(cause, accessMissing = false, status) {
  return Object.assign(new Error("Notice audience unavailable"), { code: NOTICE_AUDIENCE_UNAVAILABLE, cause, accessMissing, status });
}

const leadership = (role) => role === "admin" || role === "vp";
const current = (context) => !context.isCurrent || context.isCurrent();

// How a group's name reads on screen: compatibility forms folded, invisible
// characters dropped, runs of spaces collapsed. Letter case is ignored when
// names are compared.
function visibleForm(name) {
  return name.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "").replace(/\s+/gu, " ").trim();
}
// Every way a name can be read. context.nameReadings (the website passes
// noticeNameReadings, src/features/notices/noticeNameReadings.js) adds the readings
// of look-alike letters from other scripts.
function nameKeys(name, context) {
  const visible = visibleForm(name);
  const more = typeof context.nameReadings === "function" ? context.nameReadings(visible) : [];
  return new Set([visible, ...(Array.isArray(more) ? more : [])].filter((key) => typeof key === "string").map((key) => key.toLowerCase()));
}
const optionalText = (value) => (typeof value === "string" && value.trim() ? value.trim() : null);
// What the person saw when choosing a group, checked again at Post: the name,
// the group above it, the chapter it sits in and its kind.
function groupIdentity(group) {
  return { parentId: optionalText(group.parentId), groupChapterId: optionalText(group.chapterId), groupKind: optionalText(group.kind) };
}
function sameGroup(left, right) {
  return left.groupId === right.groupId && left.name === right.name && left.parentId === right.parentId
    && left.groupChapterId === right.groupChapterId && left.groupKind === right.groupKind;
}
function positionsMatch(left, right) {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (!left[i].some((character) => right[i].includes(character))) return false;
  }
  return true;
}
export function sameAudienceChoice(fresh, chosen) {
  if (fresh.value !== chosen.value || fresh.kind !== chosen.kind) return false;
  if (typeof chosen.chapterId === "string" && fresh.chapterId !== chosen.chapterId) return false;
  if ((fresh.name ?? "") !== (chosen.name ?? "")) return false;
  if (chosen.kind === "unit") return fresh.unitId === chosen.unitId;
  if (chosen.kind === "committee") return fresh.committeeId === chosen.committeeId;
  if (chosen.kind === "group") {
    return sameGroup(fresh, {
      ...chosen, name: typeof chosen.name === "string" ? chosen.name : "",
      ...groupIdentity({ parentId: chosen.parentId, chapterId: chosen.groupChapterId, kind: chosen.groupKind }),
    });
  }
  return true;
}
function validExplicitChoice(value, context) {
  if (!value || typeof value !== "object") return false;
  if (value.kind === "chapter") return value.value === "chapter" && !value.unitId && !value.committeeId && !value.groupId;
  if (value.kind === "organization") {
    return value.value === "organization" && leadership(context.role) && Boolean(context.canPostOrganization)
      && !value.unitId && !value.committeeId && !value.groupId;
  }
  if (value.kind === "unit") {
    return typeof value.unitId === "string" && Boolean(value.unitId.trim())
      && value.value === `unit:${value.unitId}` && !value.committeeId && !value.groupId;
  }
  if (value.kind === "committee") {
    return typeof value.committeeId === "string" && Boolean(value.committeeId.trim())
      && value.value === `committee:${value.committeeId}` && !value.unitId && !value.groupId;
  }
  if (value.kind === "group") {
    return Boolean(context.includeGroups) && (context.role === "regional_rep" || (leadership(context.role) && Boolean(context.canPostOrganization)))
      && typeof value.groupId === "string" && Boolean(value.groupId.trim())
      && value.value === `group:${value.groupId}` && !value.unitId && !value.committeeId;
  }
  return false;
}

export async function loadNoticeAudiences(client, context) {
  if (!["steward", "admin", "vp", "coordinator"].includes(context.role) || !context.chapterId) return [];
  // A Regional rep posts only to the region groups its anchor covers, never
  // through the chapter office a coordinator posts from.
  if (context.role === "regional_rep") {
    return context.includeGroups ? loadGroupChoices(client, context, []) : [];
  }
  const result = await client.rpc("get_chapter_office_access");
  const office = result?.data;
  if (result?.error || !current(context) || !office || office.chapterId !== context.chapterId
    || typeof office.notices !== "boolean" || typeof office.unscopedNotices !== "boolean" || !Array.isArray(office.scopes)) {
    // officeLookup marks the office read itself, so a caller can tell a refused
    // lookup from a refused publish or group list. It clears nothing by itself.
    throw Object.assign(unavailable(result?.error, !result?.error && office === null, result?.status), { officeLookup: true });
  }
  // The server says this hat cannot post notices in this chapter: a confirmed
  // loss of posting access, unlike a failed or refused read (2A).
  if (!office.notices) return Object.defineProperty([], "postingAccess", { value: false, enumerable: false });
  const audiences = [];
  if (office.unscopedNotices && (context.role !== "coordinator" || office.coordinatorUnscopedNotices === true)) {
    audiences.push({ value: "chapter", kind: "chapter", chapterId: office.chapterId, name: "" });
    if (leadership(context.role) && context.canPostOrganization) audiences.push({ value: "organization", kind: "organization", chapterId: office.chapterId, name: "" });
  }
  const seen = new Set();
  for (const scope of office.scopes) {
    if (scope?.role !== context.role || scope.notices !== true || typeof scope.name !== "string" || !scope.name.trim()) continue;
    const unitId = typeof scope.unitId === "string" ? scope.unitId.trim() : "";
    const committeeId = typeof scope.committeeId === "string" ? scope.committeeId.trim() : "";
    if (Boolean(unitId) === Boolean(committeeId)) continue;
    const kind = unitId ? "unit" : "committee";
    const value = `${kind}:${unitId || committeeId}`;
    if (seen.has(value)) continue;
    seen.add(value);
    audiences.push({ value, kind, chapterId: office.chapterId, name: scope.name.trim(), ...(unitId ? { unitId } : { committeeId }) });
  }
  return context.includeGroups && leadership(context.role) && context.canPostOrganization && office.unscopedNotices
    ? loadGroupChoices(client, context, audiences) : audiences;
}

async function loadGroupChoices(client, context, audiences) {
  const groups = context.role === "regional_rep"
    ? await client.rpc("list_regional_notice_groups")
    : await client.rpc("list_notice_audience_groups");
  if (!current(context)) throw unavailable();
  // A missing migration offers no group audience. Access refusals and
  // transient failures still go through the composer's reload state.
  if (groups?.error && ["PGRST202", "42883"].includes(groups.error.code)) return audiences;
  if (groups?.error || !Array.isArray(groups?.data)) throw unavailable(groups?.error, false, groups?.status);
  const rows = [];
  const conflicting = new Set();
  for (const group of groups.data) {
    if (typeof group?.id !== "string" || !group.id.trim() || typeof group.name !== "string" || !group.name.trim()) continue;
    const groupId = group.id.trim();
    const row = { value: `group:${groupId}`, kind: "group", chapterId: context.chapterId, groupId, name: group.name.trim(), ...groupIdentity(group) };
    const earlier = rows.find((entry) => entry.groupId === groupId);
    // One id answered twice with different details is not a choice anyone can trust.
    if (earlier) { if (!sameGroup(earlier, row)) conflicting.add(groupId); continue; }
    rows.push(row);
  }
  // Two groups whose names read the same or look alike would be two
  // identical choices that reach different people. The server gives no other
  // wording to tell them apart, so neither is offered, and the picker names
  // them; no other audience takes their place.
  let offered;
  if (typeof context.nameReadings?.positions === "function") {
    const ambiguous = new Set();
    const buckets = new Map();
    for (const row of rows) {
      const positions = context.nameReadings.positions(visibleForm(row.name));
      const list = buckets.get(positions.length) ?? [];
      list.push({ row, positions });
      buckets.set(positions.length, list);
    }
    for (const bucket of buckets.values()) {
      for (let i = 0; i < bucket.length; i += 1) {
        for (let j = i + 1; j < bucket.length; j += 1) {
          if (positionsMatch(bucket[i].positions, bucket[j].positions)) {
            ambiguous.add(bucket[i].row.groupId);
            ambiguous.add(bucket[j].row.groupId);
          }
        }
      }
    }
    offered = (row) => !conflicting.has(row.groupId) && !ambiguous.has(row.groupId);
  } else {
    const keys = new Map(rows.map((row) => [row.groupId, nameKeys(row.name, context)]));
    const holders = new Map();
    for (const row of rows) for (const key of keys.get(row.groupId)) holders.set(key, (holders.get(key) ?? 0) + 1);
    offered = (row) => !conflicting.has(row.groupId) && [...keys.get(row.groupId)].every((key) => holders.get(key) === 1);
  }
  const withheld = rows.filter((row) => !offered(row));
  for (const row of rows) if (offered(row)) audiences.push(row);
  if (withheld.length) {
    Object.defineProperty(audiences, "ambiguousGroups", { value: withheld.length, enumerable: false });
    Object.defineProperty(audiences, "ambiguousGroupNames", { value: withheld.map((row) => row.name), enumerable: false });
  }
  return audiences;
}

// operationKey: the composer's draft key (src/lib/noticePublishKey.js); every
// attempt of one draft carries it, so a retry after a lost reply gets the
// published notice back instead of a second one.
//
// decisionGuide: a reviewed guide (src/lib/decisionGuide.js) sent with the
// notice. The guide writer checks the same audience through the same parent
// writer and commits the notice, guide and retry receipt together.
// An invalid guide is refused here; nothing is sent without it.
//
// draftId: the prepared announcement this notice came from. The database then
// publishes and marks it in one step, or answers who used it.
export async function publishNoticeAudience(client, title, body, locale, audience, operationKey, decisionGuide, draftId = null) {
  if (!audience?.chapterId || typeof audience.chapterId !== "string") throw unavailable();
  const guide = decisionGuide == null ? null : readDecisionGuide(decisionGuide);
  if (decisionGuide != null && !guide) throw Object.assign(new Error("Decision guide is not valid"), { code: "decision_guide_invalid" });
  const fields = { p_title: title.trim(), p_body: body.trim(), p_locale: locale };
  const guided = (scope, chapter, unit, committee, group) => ({
    ...fields, p_audience_scope: scope, p_chapter: chapter, p_unit: unit, p_committee: committee, p_group: group, p_decision_guide: guide,
  });
  const send = (args, plain) => (draftId ? publishPreparedAnnouncement(client, draftId, args, operationKey, plain) : plain());
  let result;
  if (audience.kind === "group" && typeof audience.groupId === "string" && audience.groupId.trim()
    && audience.value === `group:${audience.groupId}` && !audience.unitId && !audience.committeeId) {
    const args = guided("group", null, null, null, audience.groupId);
    result = await send(args, () => (guide
      ? publishNoticeOnce(args, (sent) => client.rpc("publish_notice_with_decision_guide", sent), operationKey)
      : publishNoticeOnce({ ...fields, p_group: audience.groupId },
        (sent) => client.rpc("publish_group_notice", sent), operationKey)));
  } else if (audience.groupId) {
    throw unavailable();
  } else if (audience.kind === "organization" && audience.value === "organization" && !audience.unitId && !audience.committeeId) {
    const args = guided("organization", null, null, null, null);
    result = await send(args, () => (guide
      ? publishNoticeOnce(args, (sent) => client.rpc("publish_notice_with_decision_guide", sent), operationKey)
      : publishNoticeOnce({ ...fields, p_audience_scope: "organization" },
        (sent) => client.rpc("publish_member_broadcast", sent), operationKey)));
  } else {
    const chapter = audience.kind === "chapter" && audience.value === "chapter" && !audience.unitId && !audience.committeeId;
    const unit = audience.kind === "unit" && typeof audience.unitId === "string" && audience.unitId.trim()
      && audience.value === `unit:${audience.unitId}` && !audience.committeeId;
    const committee = audience.kind === "committee" && typeof audience.committeeId === "string" && audience.committeeId.trim()
      && audience.value === `committee:${audience.committeeId}` && !audience.unitId;
    if (!chapter && !unit && !committee) throw unavailable();
    const unitId = unit ? audience.unitId : null;
    const committeeId = committee ? audience.committeeId : null;
    const args = guided("chapter", audience.chapterId, unitId, committeeId, null);
    result = await send(args, () => (guide
      ? publishNoticeOnce(args, (sent) => client.rpc("publish_notice_with_decision_guide", sent), operationKey)
      : publishNoticeOnce({ ...fields, p_chapter: audience.chapterId, p_unit: unitId, p_committee: committeeId },
        (sent) => client.rpc("publish_chapter_office_notice", sent), operationKey)));
  }
  // Revocation or a moved scope requires a new audience choice, not a retry
  // through the broad publisher. Other write errors keep their existing path.
  if (result?.error) {
    if (result.error.code === "42501") throw unavailable(result.error, false, result.status);
    throw Object.assign(new Error("Notice was not published"), { code: result.error.code, status: result.status, cause: result.error, keyReused: result.keyReused === true });
  }
  return result?.data;
}

// Existing desk/Compass callers have no audience picker. Only a single
// granted audience can be chosen for them; ambiguity stays unavailable.
export async function publishNoticeForAudience(client, title, body, locale, value = "chapter", context, operationKey, decisionGuide, draftId = null) {
  if (!["steward", "admin", "vp", "coordinator"].includes(context.role) || !context.chapterId || !current(context)) throw unavailable();
  if (context.role === "regional_rep" && value?.kind !== "group") throw unavailable();
  // A coordinator always posts through a freshly confirmed office audience.
  if (context.role === "coordinator" && typeof value === "string" && value !== "chapter") throw unavailable();
  let audience;
  if (value && typeof value === "object") {
    // Explicit picker selection (Post or Retry original): recheck fresh
    // audiences and require an exact match (including names, so a renamed unit,
    // committee or group or narrowed chapter grant is never redirected).
    if (!validExplicitChoice(value, context)) throw unavailable();
    const lookupContext = value.kind === "group" ? context : { ...context, includeGroups: false };
    const choices = await loadNoticeAudiences(client, lookupContext);
    if (choices.postingAccess === false) throw unavailable(undefined, true);
    audience = choices.find((choice) => sameAudienceChoice(choice, value));
    if (!audience) throw unavailable();
  } else if (value === "chapter") {
    // Pickerless callers (StewardView, CompassAnswerActions) pass "chapter"
    // or undefined; keep sole-scope fallback for those callers only.
    const choices = await loadNoticeAudiences(client, context);
    if (choices.postingAccess === false) throw unavailable(undefined, true);
    audience = choices.find((choice) => choice.kind === "chapter");
    if (!audience && choices.length === 1) audience = choices[0];
    if (!audience) throw unavailable();
  } else if (value === "organization") {
    if (!leadership(context.role) || !context.canPostOrganization) throw unavailable();
    audience = { value, kind: value, chapterId: context.chapterId, name: "" };
  } else if (typeof value === "string" && value.startsWith("unit:")) {
    audience = { value, kind: "unit", chapterId: context.chapterId, unitId: value.slice(5), name: "" };
  } else if (typeof value === "string" && value.startsWith("committee:")) {
    audience = { value, kind: "committee", chapterId: context.chapterId, committeeId: value.slice(10), name: "" };
  } else throw unavailable();
  if (!current(context)) throw unavailable();
  return publishNoticeAudience(client, title, body, locale, audience, operationKey, decisionGuide, draftId);
}
