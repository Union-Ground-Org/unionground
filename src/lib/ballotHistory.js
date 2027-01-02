import { MemberApiError } from "./memberApiError.js";
import { zoneDay, zoneMidnight } from "./zoneTime.js";

const PAGE_SIZE = 25;
const quoteFilterValue = (value) => `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

// The past-year floor phone demo Voting uses for its ballot archive
// (apps/mobile demoBallotArchiveFloor): the same calendar date one year
// earlier, clamped when that date does not exist (Feb 29 -> Feb 28).
export function ballotHistoryFloor(nowMs, zone) {
  const today = zoneDay(nowMs, zone);
  if (!today) return null;
  // utc-day: the UTC fields encode the group's civil calendar date.
  const floor = new Date(`${today}T00:00:00Z`);
  const month = floor.getUTCMonth();
  floor.setUTCFullYear(floor.getUTCFullYear() - 1);
  if (floor.getUTCMonth() !== month) floor.setUTCDate(0);
  // utc-day: floor is a synthetic civil date, encoded in UTC until resolved in the group zone.
  return zoneMidnight(floor.toISOString().slice(0, 10), zone);
}

function historyRow(row, nowMs, floorMs) {
  if (!row || row.campaign_state === "draft" || typeof row.id !== "string" || typeof row.title !== "string" || typeof row.closes_at !== "string") return null;
  const closesMs = new Date(row.closes_at).getTime();
  const closedAt = typeof row.closed_at === "string" ? row.closed_at : null;
  const reference = closedAt ?? row.closes_at;
  const referenceMs = new Date(reference).getTime();
  const closed = row.active === false || row.campaign_state === "closed" || closedAt !== null
    || (Number.isFinite(closesMs) && closesMs <= nowMs);
  if (!closed || !Number.isFinite(referenceMs) || referenceMs < floorMs || referenceMs > nowMs) return null;
  return { ...row, closedAt: reference };
}

// Past votes keeps its receipt-or-14-day window (memberApi retention). This
// read pages the closed ballots behind it, back one year, under the same
// member_ballots row policies the boot read uses: RLS bounds rows to the
// member's chapter plus organization-wide ballots, so no chapter filter is
// sent. Paging and ordering run on the scheduled close; the displayed close
// is closed_at when staff closed the ballot early.
export async function loadBallotHistoryPage(client, after, nowMs, zone, signal) {
  const nowIso = new Date(nowMs).toISOString();
  const floor = ballotHistoryFloor(nowMs, zone);
  if (!floor) throw new Error("Ballot history date unavailable");
  const floorIso = floor.toISOString();
  let query = client.from("member_ballots")
    .select("id,title,title_es,closes_at,closed_at,active,campaign_state,chapter_id,max_selections")
    .neq("campaign_state", "draft")
    .or(`and(closed_at.gte.${floorIso},closed_at.lte.${nowIso}),and(closed_at.is.null,closes_at.gte.${floorIso},closes_at.lte.${nowIso})`);
  if (after) {
    // Preserve the server's fractional seconds; Date would truncate the cursor.
    const at = quoteFilterValue(after.closes_at);
    query = query.or(`closes_at.lt.${at},and(closes_at.eq.${at},id.lt.${quoteFilterValue(after.id)})`);
  }
  const { data, error } = await query.order("closes_at", { ascending: false })
    .order("id", { ascending: false }).limit(PAGE_SIZE + 1).abortSignal(signal);
  if (error) throw new MemberApiError("Ballot history", error);
  if (!Array.isArray(data)) throw new Error("Ballot history unavailable");
  const rawPage = data.slice(0, PAGE_SIZE);
  const floorMs = floor.getTime();
  const rows = rawPage.map((row) => historyRow(row, nowMs, floorMs)).filter(Boolean);
  const last = rawPage.at(-1);
  return { rows, nextCursor: data.length > PAGE_SIZE && last ? { closes_at: last.closes_at, id: last.id } : null };
}

// The published result of one closed ballot, read only when its history row
// is opened so the tally fan-out stays at one ballot. get_ballot_tally emits
// the per-option array only after close; while a ballot is open it never
// does, so a null options array here means no published result.
export async function loadBallotHistoryTally(client, ballotId, signal) {
  const { data, error } = await client.rpc("get_ballot_tally", { p_ballot_id: ballotId }).abortSignal(signal);
  if (error) throw new MemberApiError("Ballot history result", error);
  if (!data || data.ballotId !== ballotId) throw new Error("Ballot history result unavailable");
  return data;
}
