import { MemberApiError } from "./memberApi.js";
import { MULTI_PICK_BALLOT_AUTHORING_OPEN, ballotSelectionLimit } from "./campaignOptions.js";

function resultOrThrow(result, label) {
  if (result?.error) throw new MemberApiError(label, result.error);
  return result?.data;
}

// BUG-UG-WEB-STAFF-CAMPAIGNS-REGISTRY-UNBOUNDED-READ-20261002: the
// registry read is a bounded keyset page (get_staff_vote_campaigns(p_state,
// p_limit, p_cursor), migration 20261003048000), so no single request carries
// every ballot and pulse of a large organization. loadCampaigns walks the pages
// and returns the registry shape the view renders, with the latest server counts.
// A campaign can change state and move past the cursor after being returned;
// keep its latest projection once, using both kind and id as its identity.
// A database that has not applied that migration has only the parameterless
// read: PostgREST answers PGRST202 for the paged call and the registry falls
// back to it once. A walk that does not end is an error, never a short list.
export const CAMPAIGN_PAGE_SIZE = 50;
const CAMPAIGN_PAGE_LIMIT = 200;

export async function loadCampaigns(client) {
  const campaigns = new Map();
  let registry = null;
  let cursor = null;
  for (let page = 0; page < CAMPAIGN_PAGE_LIMIT; page += 1) {
    const result = await client.rpc("get_staff_vote_campaigns", { p_state: null, p_limit: CAMPAIGN_PAGE_SIZE, p_cursor: cursor });
    if (page === 0 && result?.error?.code === "PGRST202") {
      return resultOrThrow(await client.rpc("get_staff_vote_campaigns"), "Campaigns");
    }
    const data = resultOrThrow(result, "Campaigns");
    registry = registry || data;
    if (data?.counts) registry = { ...registry, counts: data.counts };
    for (const campaign of Array.isArray(data?.campaigns) ? data.campaigns : []) {
      campaigns.set(`${campaign.kind}-${campaign.id}`, campaign);
    }
    const next = data?.nextCursor || null;
    if (next && cursor && JSON.stringify(next) === JSON.stringify(cursor)) break;
    cursor = next;
    if (!cursor) return { ...registry, campaigns: [...campaigns.values()], nextCursor: null };
  }
  throw new MemberApiError("Campaigns", { message: "the campaign registry did not finish paging" });
}

// Spanish is
// optional. A blank Spanish title or option is saved blank, never as a
// copy of the English, so a later English correction is what Spanish readers
// see; every ballot and pulse reader falls back to the current English.
export function typedSpanish(spanish) {
  return String(spanish ?? "").trim();
}

// A ballot sends how many options each voter may choose with its
// options ({"maxSelections": N, "options": [...]}); a pulse sends the bare list,
// and so does a ballot while multi-pick authoring is held (the stored limit stays).
export function campaignOptionsPayload(fields, authoringOpen = MULTI_PICK_BALLOT_AUTHORING_OPEN) {
  const options = fields.options.map((option) => ({
    labelEn: option.labelEn.trim(),
    labelEs: typedSpanish(option.labelEs),
  }));
  if (fields.kind !== "ballot" || !authoringOpen) return options;
  return { maxSelections: ballotSelectionLimit(fields.maxSelections, options.length), options };
}

export async function saveCampaignDraft(client, fields) {
  const args = {
    p_kind: fields.kind,
    p_campaign_id: fields.id?.trim() || null,
    p_scope: fields.scope,
    p_title_en: fields.titleEn.trim(),
    p_title_es: typedSpanish(fields.titleEs),
    p_closes_at: fields.closesAt,
    p_quorum_target: fields.kind === "ballot" ? Number(fields.quorumTarget) : null,
    p_body_en: fields.bodyEn.trim(),
    p_body_es: String(fields.bodyEs ?? "").trim(),
    p_options: campaignOptionsPayload(fields),
  };
  return resultOrThrow(await client.rpc("save_vote_campaign_draft", args), "Save campaign draft");
}

export async function publishCampaign(client, kind, campaignId) {
  return resultOrThrow(await client.rpc("publish_vote_campaign", {
    p_kind: kind,
    p_campaign_id: campaignId,
  }), "Publish campaign");
}

export async function closeCampaign(client, kind, campaignId) {
  return resultOrThrow(await client.rpc("close_vote_campaign", {
    p_kind: kind,
    p_campaign_id: campaignId,
  }), "Close campaign");
}

export async function publishCampaignPulseResults(client, surveyId) {
  const data = resultOrThrow(await client.rpc("publish_campaign_pulse_results", {
    p_survey_id: surveyId,
  }), "Publish poll results");
  if (data?.resultsPublished !== true) throw new Error("Poll publication could not be confirmed");
}

// A never-published standard ballot or pulse draft (delete_vote_campaign_draft
// refuses anything else, including officer-removal drafts). Since the
// draft is archived with its options, not deleted.
export async function deleteCampaignDraft(client, kind, campaignId) {
  return resultOrThrow(await client.rpc("delete_vote_campaign_draft", {
    p_kind: kind,
    p_campaign_id: campaignId,
  }), "Delete campaign draft");
}

// Archived ballot and pulse drafts the caller may manage now, and
// restoring one as a draft (authority is checked again on the server).
// The newest 50 are shown; one extra row says whether older
// archived drafts exist past them (the server caps the list at 100).
export const ARCHIVED_CAMPAIGN_DRAFTS_SHOWN = 50;

export async function listArchivedCampaignDrafts(client) {
  const result = resultOrThrow(await client.rpc("list_archived_vote_campaign_drafts", { p_limit: ARCHIVED_CAMPAIGN_DRAFTS_SHOWN + 1 }), "List archived campaign drafts");
  const items = Array.isArray(result?.items) ? result.items : [];
  return { ...result, items: items.slice(0, ARCHIVED_CAMPAIGN_DRAFTS_SHOWN), more: items.length > ARCHIVED_CAMPAIGN_DRAFTS_SHOWN };
}

export async function restoreCampaignDraft(client, kind, campaignId) {
  return resultOrThrow(await client.rpc("restore_vote_campaign_draft", {
    p_kind: kind,
    p_campaign_id: campaignId,
  }), "Restore campaign draft");
}
