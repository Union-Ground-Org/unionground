import { callPeerMessageRpc } from "../features/messaging/peerMessageRpc.js";
import { MemberApiError, readChapterDocument, updateChapterDocumentContent } from "./memberApi.js";
import { accessScope } from "./chapterAccessScope.js";
import { sendExpecting, seenIn } from "./expectedSave.js";
import { publishNoticeOnce } from "./noticePublishKey.js";
import { createGroupPlacementApi } from "./groupPlacementsApi.js";
import { publishPreparedAnnouncement } from "./preparedAnnouncement.js";
export { accessScope } from "./chapterAccessScope.js";

function value(result, operation) {
  if (result.error) {
    const error = new MemberApiError(operation, result.error);
    // #9955: MemberApiError keeps the error's code, not the response's HTTP
    // status. A refusal that arrives as a status alone (403 or 404, no code)
    // keeps it here, so a case switch can tell it from a failed read.
    if (Number.isInteger(result.status)) error.status = result.status;
    throw error;
  }
  return result.data;
}

function list(result) {
  if (!Array.isArray(result)) throw new MemberApiError("Load chapter access", { message: "Access list unavailable" });
  return result;
}

const GROUP_PAGE_SIZE = 20;

const rosterPerson = (row) => (row && typeof row.userId === "string" && typeof row.name === "string" ? { userId: row.userId, name: row.name } : null);

// Who holds the
// roster office in a chapter and whom an administrator can give it to, by
// name only, and the administrator-only grant and revoke.
export function createRosterOfficeApi(client) {
  if (!client?.rpc) return null;
  return {
    load: async (chapter, query = "") => {
      const office = value(await client.rpc("get_chapter_roster_office", { p_chapter_id: chapter, p_query: query }), "get_chapter_roster_office");
      if (!office || office.chapterId !== chapter || !Array.isArray(office.holders) || !Array.isArray(office.members)) {
        throw new MemberApiError("Load roster officers", { message: "Roster officers unavailable" });
      }
      // While the switch is off the server lists only people still holding
      // the office, for removal, and no one it could be given to.
      const enabled = office.enabled !== false;
      return { enabled, holders: office.holders.map(rosterPerson).filter(Boolean), members: enabled ? office.members.map(rosterPerson).filter(Boolean) : [] };
    },
    setOfficer: async (chapter, user, enabled) => value(await client.rpc("set_member_chapter_role", {
      p_user_id: user, p_chapter_id: chapter, p_role: "roster", p_enabled: enabled,
    }), "set_member_chapter_role"),
  };
}

export function createChapterAccessApi(client) {
  if (!client) return null;
  const rpc = async (name, fields) => value(await client.rpc(name, fields), name);
  // `seen` is the stored row, as `load` gave it just before the save.
  const saveSeen = async (send, name, fields, seen, columns) => value(await sendExpecting(send, fields, seenIn(seen, columns)), name);
  return {
    load: async (chapter, pages, query) => {
      const workspace = await rpc("get_chapter_access_workspace", {
        p_chapter: chapter, p_member_page: pages.members, p_unit_page: pages.units,
        p_committee_page: pages.committees, p_query: query,
      });
      if (!workspace || !workspace.policy || !["members", "units", "committees", "grants", "roles", "settings", "grantableRoles"].every((key) => Array.isArray(workspace[key]))) {
        throw new MemberApiError("Load chapter access", { message: "Access workspace unavailable" });
      }
      return workspace;
    },
    saveCommittee: (chapter, fields, seen) => saveSeen((sent) => client.rpc("save_chapter_committee", sent), "save_chapter_committee", {
      p_id: fields.id || null, p_chapter: chapter, p_name: fields.name,
      p_purpose: fields.purpose, p_starts_on: fields.startsOn,
      p_ends_on: fields.endsOn || null, p_grievance_access: fields.grievanceAccess,
    }, seen, ["name", "purpose", "starts_on", "ends_on", "grievance_access"]),
    setMember: (chapter, user, scope, enabled) => rpc("set_chapter_access_member", {
      p_chapter: chapter, p_user: user, p_unit: scope.unitId || null,
      p_committee: scope.committeeId || null, p_enabled: enabled,
    }),
    setRole: (chapter, user, role, scope, enabled) => rpc("set_member_access_role", {
      p_chapter: chapter, p_user: user, p_role: role, p_enabled: enabled,
      p_unit: scope.unitId || null, p_committee: scope.committeeId || null,
    }),
    setPolicy: (chapter, grievances, breadth, seen) => saveSeen((sent) => client.rpc("set_chapter_access_policy", sent), "set_chapter_access_policy", {
      p_chapter: chapter, p_steward_grievances: grievances, p_steward_breadth: breadth,
    }, seen, ["steward_grievances", "steward_breadth"]),
    setCapability: (chapter, role, capability, enabled) => rpc("set_chapter_role_capability", {
      p_chapter: chapter, p_role: role, p_capability: capability, p_enabled: enabled,
    }),
    office: async () => {
      const office = await rpc("get_chapter_office_access");
      if (!office || !office.chapterId || !Array.isArray(office.scopes)) throw new MemberApiError("Load chapter office", { message: "Office unavailable" });
      return office;
    },
    documents: async (chapter, page) => list(await rpc("list_chapter_office_documents", { p_chapter: chapter, p_page: page })),
    // operationKey is the composer's draft key: a Post pressed again after a
    // lost reply carries it, so the server returns that notice instead of
    // publishing a second.
    // draftId is the prepared announcement the notice came from.
    publishNotice: async (chapter, title, body, locale, scope = "", operationKey, draftId = null) => {
      const args = {
        p_chapter: chapter, p_title: title, p_body: body, p_locale: locale,
        p_unit: accessScope(scope).unitId || null, p_committee: accessScope(scope).committeeId || null,
      };
      const plain = () => publishNoticeOnce(args, (sent) => client.rpc("publish_chapter_office_notice", sent), operationKey);
      return value(await (draftId
        ? publishPreparedAnnouncement(client, draftId, { ...args, p_audience_scope: "chapter", p_group: null, p_decision_guide: null }, operationKey, plain)
        : plain()), "publish_chapter_office_notice");
    },
    readDocument: (id) => readChapterDocument(client, id),
    // operationKey: a new document's key, so that saving it again after
    // a lost answer finds the first one.
    saveDocument: async (id, fields, action, operationKey) => id
      ? updateChapterDocumentContent(client, id, fields, action)
      : value(await callPeerMessageRpc((args) => client.rpc("create_chapter_office_document", args), "create_chapter_office_document", {
        p_chapter: fields.chapterId, p_title: fields.title, p_body: fields.body, p_summary: fields.summary,
        p_unit: accessScope(fields.accessScope).unitId || null,
        p_committee: accessScope(fields.accessScope).committeeId || null,
        p_published: action === "republish",
      }, operationKey), "create_chapter_office_document"),
    sharing: async (form) => list(await rpc("list_member_draft_sharing", { p_form: form })),
    share: (form, steward, shared) => rpc("set_member_draft_steward_share", { p_form: form, p_steward: steward, p_shared: shared }),
    sharedDrafts: async () => list(await rpc("list_shared_member_drafts")),
    privateGrievances: async () => list(await rpc("list_private_grievance_summaries")),
    nestedGroups: async (parentId, afterId) => {
      const page = await rpc("list_nested_organization_group_children", {
        p_parent_id: parentId, p_after_id: afterId, p_limit: GROUP_PAGE_SIZE,
      });
      if (!Array.isArray(page?.items) || typeof page.hasMore !== "boolean"
          || page.items.length > GROUP_PAGE_SIZE || (page.hasMore && page.items.length === 0)
          || page.items.some((row) => typeof row?.id !== "string" || !row.id || row.parentId !== parentId
            || typeof row.name !== "string" || typeof row.kind !== "string")) {
        throw new MemberApiError("Load groups", { message: "Group directory unavailable" });
      }
      return page;
    },
    // The people of a department or group, for the role in use. Null for a role that cannot place anybody.
    groupPeople: (organizationId, hat) => createGroupPlacementApi(client, organizationId, hat),
    identityVisibility: (caseId) => rpc("get_grievance_identity_visibility", { p_case: caseId }),
    setIdentityPrivate: (caseId, enabled) => rpc("set_grievance_identity_private", { p_case: caseId, p_private: enabled }),
    // REQ-UG-LIST-ROW-DETAIL-TOGGLE-CHAPTER-AND-STEWARD-20261104 (#7043).
    caseRowTopicPolicy: (chapter) => rpc("get_chapter_case_row_topic", { p_chapter: chapter }),
    setCaseRowTopicPolicy: (chapter, enabled) => rpc("set_chapter_case_row_topic", { p_chapter: chapter, p_enabled: enabled }),
    caseRowTopic: (caseId) => rpc("get_case_row_topic", { p_case: caseId }),
    setCaseRowTopic: (caseId, shown) => rpc("set_case_row_topic", { p_case: caseId, p_shown: shown }),
  };
}

export function createGrievancePrivacyApi(client) {
  const api = createChapterAccessApi(client);
  return api ? {
    loadIdentityVisibility: api.identityVisibility, setIdentityPrivate: api.setIdentityPrivate,
    loadCaseRowTopic: api.caseRowTopic, setCaseRowTopic: api.setCaseRowTopic,
  } : {};
}
