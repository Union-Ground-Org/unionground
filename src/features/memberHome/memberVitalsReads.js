// The website Vitals hero's own reads, the same rules as the phone's
// (apps/mobile/src/features/home/useMemberVitals.ts) through the shared
// counts in src/lib/memberVitals.js. Home's snapshot keeps an unvoted ballot
// only for 14 days after it closes, so the quarter's ballots are read here.
// Surveys come from the member's own participation read for the quarter
// (public.get_member_survey_participation), so a survey that closed
// earlier in the quarter still counts. Meetings and the points balance are
// already in the snapshot (the chapter's whole event history with the
// person's check-ins, and the rewards summary). Each read that fails is
// null, so its ring says so and the others still show.
import { useEffect, useState } from "react";
import { vitalsQuarterStart } from "../../lib/memberVitals.js";

const text = (value) => (typeof value === "string" ? value : "");

/**
 * Ballots closing this quarter or later (still open), and ballots closed
 * early this quarter: a ballot closed ahead of its date counts by when it
 * closed. Each with whether the person's receipt is recorded.
 */
// Tooling ledger 1553: the quarter's ballots are read a page at a time, in a
// stable order, so a chapter with many ballots is counted whole. Past the last
// page the ring says it could not load rather than undercount.
// Each page starts after the last ballot read (by close, then
// id), not at a row number, so a ballot added or removed between two reads
// neither repeats nor drops one; one ballot past the page says whether there
// are more, so a quarter of exactly 5,000 still counts. A ballot re-dated
// between reads is counted once.
const BALLOT_PAGE = 200;
const BALLOT_PAGES = 25;
const quoteFilterValue = (value) => `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

export async function readVitalsBallots(client, userId, now) {
  const since = vitalsQuarterStart(now);
  if (!since || !userId) throw new Error("No quarter or person for the ballot read.");
  const rows = [];
  let after = null;
  for (let page = 0; ; page += 1) {
    if (page === BALLOT_PAGES) throw new Error("Too many ballots this quarter to count.");
    let query = client.from("member_ballots").select("id,closes_at,closed_at,active,campaign_state")
      .gte("closes_at", since);
    if (after) {
      // The server's own close text, fractional seconds kept.
      const at = quoteFilterValue(after.closes_at);
      query = query.or(`closes_at.gt.${at},and(closes_at.eq.${at},id.gt.${quoteFilterValue(after.id)})`);
    }
    const ballots = await query.order("closes_at").order("id").limit(BALLOT_PAGE + 1);
    if (ballots.error) throw ballots.error;
    const data = Array.isArray(ballots.data) ? ballots.data : [];
    const pageRows = data.slice(0, BALLOT_PAGE);
    rows.push(...pageRows);
    if (data.length <= BALLOT_PAGE) break;
    after = pageRows[pageRows.length - 1];
  }
  const seen = new Set();
  const kept = rows.filter((row) => {
    const id = text(row?.id);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  }).map((row) => {
    const closesAt = text(row?.closes_at);
    const closed = row?.active === false || row?.campaign_state === "closed" || Date.parse(closesAt) <= now;
    return { id: text(row?.id), closesAt: closed && text(row?.closed_at) ? text(row.closed_at) : closesAt, closed, participated: false };
  }).filter((row) => row.id && row.closesAt);
  if (!kept.length) return [];
  const cast = new Set();
  for (let from = 0; from < kept.length; from += BALLOT_PAGE) {
    const receipts = await client.from("member_ballot_receipts").select("ballot_id")
      .eq("user_id", userId).in("ballot_id", kept.slice(from, from + BALLOT_PAGE).map((row) => row.id));
    if (receipts.error) throw receipts.error;
    for (const row of Array.isArray(receipts.data) ? receipts.data : []) cast.add(text(row?.ballot_id));
  }
  return kept.map((row) => ({ ...row, participated: cast.has(row.id) }));
}

/**
 * Surveys offered to the person this quarter, up to now, and how many they
 * answered, as a ring count.
 */
export async function readVitalsSurveys(client, now) {
  const since = vitalsQuarterStart(now);
  if (!since) throw new Error("No quarter for the survey read.");
  const to = new Date(Math.max(now, Date.parse(since) + 1000)).toISOString();
  const reply = await client.rpc("get_member_survey_participation", { p_from: since, p_to: to });
  if (reply.error) throw reply.error;
  const offered = reply.data?.offered;
  const answered = reply.data?.answered;
  if (!Number.isSafeInteger(offered) || !Number.isSafeInteger(answered) || answered < 0 || answered > offered) {
    throw new Error("The survey participation read returned no counts.");
  }
  return { done: answered, total: offered };
}

// Null without a client (the fixture previews): the hero then counts from the
// snapshot alone.
export function createMemberVitalsApi(client) {
  if (!client || typeof client.rpc !== "function" || typeof client.from !== "function") return null;
  return {
    readBallots: (userId, now) => readVitalsBallots(client, userId, now),
    readSurveys: (now) => readVitalsSurveys(client, now),
  };
}

/**
 * The quarter's ballots and survey count for one person: null while read,
 * then { ballots, surveys }, each null when its read failed. Read once each
 * time the hero arrives (Home remounts it on a tab switch).
 */
export function useMemberVitalsReads(api, userId) {
  const key = api && userId ? userId : "";
  const [state, setState] = useState({ key: "", value: null });
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    const now = Date.now();
    Promise.all([
      Promise.resolve().then(() => api.readBallots(key, now)).then((value) => value, () => null), // swallow-ok: null shows Could not load
      Promise.resolve().then(() => api.readSurveys(now)).then((value) => value, () => null), // swallow-ok: null shows Could not load
    ]).then(([ballots, surveys]) => { if (live) setState({ key, value: { ballots, surveys } }); });
    return () => { live = false; };
  }, [api, key]);
  return state.key === key ? state.value : null;
}
