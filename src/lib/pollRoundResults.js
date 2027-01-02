import { SHELL_LOAD_DEADLINE_MS, withLoadDeadline } from "./loadDeadline.js";

// Earlier rounds of a poll show their published
// results. Members read published results only through
// get_member_campaign_pulse_results, which returns up to 20 rows a page (one
// extra row to signal a next page) and accepts an optional p_survey_ids filter
// of at most 100 nonempty ids up to 128 characters each (migration
// 20261211150000).
// Each call reads afresh and keeps nothing: the server applies the
// organization's current privacy minimum on every read, so a result it would
// now withhold must never be shown from an earlier read.

const PAGE_SIZE = 20;
const FILTER_BATCH_SIZE = 100;
const MAX_SURVEY_ID_LENGTH = 128;

async function readResultPages(client, targetIds, pSurveyIds) {
  const targetSet = new Set(targetIds);
  const found = new Map();
  let cursor = null;
  for (;;) {
    const args = {
      p_before_published_at: cursor?.publishedAt ?? null,
      p_before_survey_id: cursor?.surveyId ?? null,
      ...(pSurveyIds ? { p_survey_ids: pSurveyIds } : {}),
    };
    const { data, error } = await withLoadDeadline(
      client.rpc("get_member_campaign_pulse_results", args),
      SHELL_LOAD_DEADLINE_MS,
    );
    if (error?.code === "PGRST202") {
      return { found, missingSignature: true };
    }
    if (error || !Array.isArray(data)) throw error ?? new Error("Poll results response unavailable");
    for (const row of data.slice(0, PAGE_SIZE)) {
      if (row?.surveyId != null && targetSet.has(String(row.surveyId))) found.set(String(row.surveyId), row);
    }
    if (targetIds.every((id) => found.has(id)) || data.length <= PAGE_SIZE) {
      return { found, missingSignature: false };
    }
    cursor = data[PAGE_SIZE - 1];
  }
}

/**
 * The published results of the given rounds: a Map from survey id to its
 * published row, or null when it is not published (every page was read).
 * Rejects when a page cannot be read.
 * @param {{ rpc: Function }} client
 * @param {string[]} surveyIds
 */
export async function publishedRoundResults(client, surveyIds) {
  const ids = surveyIds.map(String);
  const wanted = [];
  const seen = new Set();
  for (const id of ids) {
    if (!id || id.length > MAX_SURVEY_ID_LENGTH || seen.has(id)) continue;
    seen.add(id);
    wanted.push(id);
  }
  const found = new Map();
  if (!wanted.length) return new Map(ids.map((id) => [id, null]));

  for (let offset = 0; offset < wanted.length; offset += FILTER_BATCH_SIZE) {
    const batch = wanted.slice(offset, offset + FILTER_BATCH_SIZE);
    const { found: batchFound, missingSignature } = await readResultPages(client, batch, batch);
    for (const [id, row] of batchFound) found.set(id, row);
    if (missingSignature) {
      // An older database may still expose only the two-argument RPC without
      // p_survey_ids, or not have the RPC installed yet. Fall back once to the
      // unfiltered paged scan for every still-unfound round; if the two-argument
      // signature also returns PGRST202, nothing is published yet.
      const remaining = wanted.filter((id) => !found.has(id));
      const { found: fallbackFound } = await readResultPages(client, remaining, null);
      for (const [id, row] of fallbackFound) found.set(id, row);
      break;
    }
  }
  return new Map(ids.map((id) => [id, found.get(id) ?? null]));
}
