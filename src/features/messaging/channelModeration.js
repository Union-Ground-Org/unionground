import { joinChapterTopic } from "../../lib/chapterTopic.js";
import { MemberApiError } from "../../lib/memberApiError.js";
import { isUnconfirmedWrite } from "../../lib/outbox.js";

// Removing and reporting a post in a chapter channel, and who may post there. The
// server decides every right: get_chapter_post_rights answers for the exact
// posts on screen, and this page only shows what it answers.

export const REPORT_CATEGORIES = Object.freeze(["insult_or_threat", "private_information", "something_else"]);
// In a conversation that belongs to a case only private information goes, and
// the reason is one of these: nothing is typed that could repeat it.
export const CASE_REMOVAL_REASONS = Object.freeze(["address_or_phone", "health_information", "another_persons_name"]);
export const STAFF_REMOVAL = "staff_removed";
// One question to the server covers this many posts.
export const RIGHTS_PAGE = 200;

const answerOf = async (label, request) => {
  const { data, error } = await request;
  if (error) throw new MemberApiError(label, error);
  return data;
};

function pagesOf(values) {
  const ids = [...new Set((values || []).filter(Boolean))];
  const pages = [];
  for (let index = 0; index < ids.length; index += RIGHTS_PAGE) pages.push(ids.slice(index, index + RIGHTS_PAGE));
  return pages;
}

/** The calls of this feature for one signed-in client. */
export function channelModerationApi(client) {
  return {
    channelPostRights: async (postIds) => {
      const answers = await Promise.all(pagesOf(postIds).map((page) => answerOf("Channel post rights", client.rpc("get_chapter_post_rights", { p_post_ids: page }))));
      return Object.assign({}, ...answers);
    },
    removeChannelPost: ({ postId, code = null, reason = null, withTitle = false }) => answerOf("Remove channel post", client.rpc("remove_chapter_post", {
      p_post_id: postId, p_reason_code: code, p_reason: reason, p_with_title: withTitle,
    })),
    removeChannelTitle: ({ threadId, code, reason = null }) => answerOf("Remove channel title", client.rpc("remove_chapter_thread_title", {
      p_thread_id: threadId, p_reason_code: code, p_reason: reason,
    })),
    reportChannelPost: ({ postId, category, note = null }) => answerOf("Report channel post", client.rpc("report_chapter_post", {
      p_post_id: postId, p_category: category, p_note: note,
    })),
    listChannelPostReports: async () => {
      const rows = await answerOf("Reported channel posts", client.rpc("list_chapter_post_reports", {}));
      return Array.isArray(rows) ? rows : [];
    },
    keepReportedChannelPost: (postId) => answerOf("Keep reported channel post", client.rpc("keep_reported_chapter_post", { p_post_id: postId })),
    channelPostingRules: async (spaceIds) => {
      const answers = await Promise.all(pagesOf(spaceIds).map((page) => answerOf("Channel posting rules", client.rpc("get_chapter_space_posting_rules", { p_space_ids: page }))));
      return Object.assign({}, ...answers);
    },
    // The live feed of posts carries new rows only. A removal says so on the
    // chapter's private topic, with the id of the thread and nothing else.
    onChannelPostRemoved: (chapterId, onThread) => joinChapterTopic(client, chapterId, {
      channel_post_removed: (payload) => { if (payload?.threadId) onThread(payload.threadId); },
    }),
  };
}

const HINT_KEYS = Object.freeze({
  "channel-post-removed": "channelModeration.refused.alreadyRemoved",
  "channel-title-removed": "channelModeration.refused.titleAlreadyRemoved",
  "channel-staff-post-stays": "channelModeration.refused.staffPostStays",
  "channel-case-staff-only": "channelModeration.refused.caseStaffOnly",
  "channel-case-reason": "channelModeration.refused.caseReason",
  "channel-reason-required": "channelModeration.refused.reasonRequired",
  "channel-report-category": "channelModeration.refused.category",
  "channel-report-limit": "channelModeration.refused.reportLimit",
  "channel-archived": "channelModeration.posting.archived",
  "channel-read-only": "channelModeration.posting.readOnly",
  "channel-staff-only": "channelModeration.posting.staffOnly",
  "channel-topic-closed": "channelModeration.posting.closed",
  "shared-demo-practice-only": "rpcError.sharedDemoPracticeOnly",
});

/** The sentence that says why a removal, a report or a post was refused. */
export function channelModerationRefusalKey(error) {
  if (isUnconfirmedWrite(error)) return "channelModeration.refused.unconfirmed";
  const hint = error?.hint ?? error?.cause?.hint;
  if (Object.hasOwn(HINT_KEYS, hint ?? "")) return HINT_KEYS[hint];
  if (error?.code === "42501") return "channelModeration.refused.notPermitted";
  return "channelModeration.refused.failed";
}

/** Why the choice of who may post was not saved. */
export function channelPostingSaveRefusalKey(error) {
  if (isUnconfirmedWrite(error)) return "channelModeration.rule.unconfirmed";
  const hint = error?.hint ?? error?.cause?.hint;
  if (hint === "shared-demo-practice-only") return HINT_KEYS[hint];
  if (hint === "channel-other-chapter") return "channelModeration.rule.otherChapter";
  if (error?.code === "P0002") return "channelModeration.rule.gone";
  if (error?.code === "42501") return "channelModeration.rule.notPermitted";
  return "channelModeration.rule.failed";
}

/** Why the reader may not post in this channel now, as a sentence; "" when they may. */
export function channelPostingRefusalKey(rule) {
  return HINT_KEYS[rule?.refusal] ?? "";
}

/** The same sentence for a post the server refused by the channel's rule; "" for any other error. */
export function channelPostingErrorKey(error) {
  const hint = String(error?.hint ?? "");
  return ["channel-archived", "channel-read-only", "channel-staff-only", "channel-topic-closed"].includes(hint) ? HINT_KEYS[hint] : "";
}

/** The channels the reader may start a thread in now. */
export const spacesOpenForPosting = (spaces, rules) => (spaces || []).filter((space) => !channelPostingRefusalKey(rules?.[space.id]));

/** A post whose words were destroyed: its place stays, its words and actions do not. */
export const isRemovedChannelPost = (post) => Boolean(post?.removed_at);
