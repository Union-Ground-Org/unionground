// A prepared announcement (AnnouncementDrafts.jsx) goes out once. The
// database holds the draft while it publishes: the second of two people sends
// nothing and hears who used it and when. A composer also looks right before
// it publishes, because a draft can wait in it for hours, over a menu press
// too (keptDrafts.jsx).
import { publishNoticeOnce } from "./noticePublishKey.js";

// The database may get these functions some hours after this code: until then
// a composer looks in the list and marks the draft after publishing, as before.
const missing = (error) => ["PGRST202", "42883"].includes(error?.code);
const unavailable = (error) => error?.code === "22023" && String(error.message ?? "").includes("draft unavailable");
const GONE = Object.freeze({ state: "gone" });

/** One draft by itself; null while the database cannot answer that yet. */
export async function loadPreparedAnnouncement(client, id) {
  const { data, error } = await client.rpc("get_announcement_draft", { p_draft_id: id });
  if (missing(error)) return null;
  if (unavailable(error)) return GONE;
  if (error || !data?.state) throw Object.assign(new Error("Draft announcement was not read"), { code: error?.code, cause: error });
  return data;
}

/** Publishes and marks the draft in one step. `args` are the guided writer's
 * (publish_notice_with_decision_guide); `plain` is today's way to publish. */
export async function publishPreparedAnnouncement(client, draftId, args, operationKey, plain) {
  const result = await publishNoticeOnce({ ...args, p_draft_id: draftId },
    (sent) => client.rpc("publish_announcement_draft", sent), operationKey);
  if (missing(result?.error)) return plain();
  return unavailable(result?.error) ? { data: { draft: GONE } } : result;
}

/** Why a draft can no longer be sent, or null when it can. Throws when nobody
 * knows. A draft this person published is not refused here: a Post pressed
 * again after a lost answer gets that notice back from the server.
 * @param {{listDrafts?:()=>Promise<any>, loadDraft?:(id:string)=>Promise<any>}} api
 * @param {string|null} id @param {any[]|null} listed a list read just now */
export async function preparedAnnouncementUsed(api, id, listed = null) {
  if (!id) return null;
  const answer = api?.loadDraft ? await api.loadDraft(id) : null;
  if (answer) return answer.state === "draft" || (answer.state === "published" && answer.resolvedByYou) ? null : answer;
  if (!api?.listDrafts) return null;
  const drafts = listed ?? await api.listDrafts();
  return Array.isArray(drafts) && drafts.some((draft) => draft.id === id) ? null : GONE;
}

/** The answer of a publish that sent nothing because the draft was used. */
export const refusedAsUsed = (sent) => (sent?.draft && !sent.broadcastId ? sent.draft : null);
