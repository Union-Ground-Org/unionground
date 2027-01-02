import { setMemberChapterRole } from "./chapterLifecycleApi.js";
import { getChapterLeadership, getRegionChapterOfficers } from "./memberApi.js";

// REQ-UG-SCOPED-ROLES-AND-OFFICER-ACCESS-20261030 (#6560): what the
// Who runs this chapter card needs. selfId is read when the card renders, so
// a refreshed session never rebuilds the card; grantPresident gives a
// title-only President the role through the same call as Members & access
// (set_member_chapter_role, which needs an administrator of that chapter).
export function chapterLeadershipApiFor(client, sessionRef) {
  return {
    load: () => getChapterLeadership(client),
    // For a Regional rep, the chapters of the region and one's officers.
    regionOfficers: (chapterId) => getRegionChapterOfficers(client, chapterId),
    async actingOfficers(chapterId) {
      const { data, error } = await client.rpc("list_acting_officers", { p_chapter_id: chapterId, p_manage: false });
      if (error) throw error;
      return data;
    },
    get selfId() { return sessionRef?.current?.user?.id ?? null; },
    grantPresident: (userId, chapterId) => setMemberChapterRole(client, userId, chapterId, "vp", true),
  };
}
