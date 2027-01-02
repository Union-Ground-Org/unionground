import { MemberApiError } from "./memberApiError.js";
import { announceChapterSetupAfter } from "./onboardingGuide.js";

// The previews are separate reads, never part of loading the directory.
// Preserve PostgREST detail tags so stale plans can be reviewed, never replayed.
/** @param {{rpc: Function}} client The signed-in Admin's data client. */
export function directoryRoleApi(client) {
  async function response(request) {
    const { data, error, status } = await request;
    if (error) throw new MemberApiError("directory", status === 404 && !error.code ? { ...error, code: "PGRST202" } : error);
    if (!data) throw new Error("Missing directory response");
    return data;
  }
  return {
    actingOfficers: (chapterId, manage = true) => response(client.rpc("list_acting_officers", { p_chapter_id: chapterId, p_manage: manage })),
    nameActingOfficer: (params) => response(client.rpc("name_acting_officer", params)),
    endActingOfficer: (chapterId, id) => response(client.rpc("end_acting_officer", { p_chapter_id: chapterId, p_id: id })),
    previewRosterRemoval: (userId, role) => response(client.rpc("preview_roster_role_removal", { p_user_id: userId, p_role: role })),
    removeRosterRole: announceChapterSetupAfter(async (userId, role, fingerprint, organizationId) => {
      const result = await response(client.rpc("remove_previewed_roster_role", { p_user_id: userId, p_role: role, p_expected: fingerprint }));
      if (result.changed !== true || result.enabled !== false || result.userId !== userId
        || result.role !== role || result.organizationId !== organizationId) throw new Error("Unconfirmed roster removal");
      return result;
    }),
    previewOffboarding: (userId) => response(client.rpc("preview_member_offboarding", { p_user_id: userId })),
    offboard: announceChapterSetupAfter((userId, plan, fingerprint) =>
      response(client.rpc("offboard_member", { p_user_id: userId, p_plan: plan, p_expected: fingerprint }))),
    previewRoles: (changes) => response(client.rpc("preview_bulk_role_changes", { p_changes: changes })),
    applyRoles: announceChapterSetupAfter((changes, fingerprint) =>
      response(client.rpc("apply_bulk_role_changes", { p_changes: changes, p_expected: fingerprint }))),
  };
}
