// Member reads of the decision guides attached to notices.
// get_member_notice_decision_guides runs as the caller under the same notice
// RLS as the member's ordinary notice read, so it returns guides only for
// notices the person can already open, and none once a notice is retracted.
// Invalid content is dropped rather than shown as a partial path.
import { readDecisionGuide } from "./decisionGuide.js";

const NOTICE_GUIDE_BATCH = 32;

/** Map of notice id to a valid guide; notices without one are absent. */
export async function loadNoticeDecisionGuides(client, noticeIds) {
  const ids = [...new Set((noticeIds ?? []).filter((id) => typeof id === "string" && id))];
  const guides = {};
  for (let at = 0; at < ids.length; at += NOTICE_GUIDE_BATCH) {
    const batch = ids.slice(at, at + NOTICE_GUIDE_BATCH);
    const { data, error } = await client.rpc("get_member_notice_decision_guides", { p_notice_ids: batch });
    if (error) throw Object.assign(new Error("Decision guides unavailable"), { code: error.code, cause: error });
    if (data && typeof data === "object" && !Array.isArray(data)) {
      for (const id of batch) {
        const guide = readDecisionGuide(data[id]);
        if (guide) guides[id] = guide;
      }
    }
  }
  return guides;
}
