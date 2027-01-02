import { withSoftRpcDeadline } from "./memberApiError.js";

const PRIORITY_TABLES = [["ballot", "member_ballots"], ["survey", "member_surveys"]];

// One optional read per kind for what the leadership overview leaves out of
// its rows: the Spanish title and, since December 10, 2026, the closing date each row shows. Keyed
// `${kind}:${id}`; a failed read leaves the row as the overview gave it.
export async function loadVpPriorityTitles(client, priorities) {
  const details = await Promise.all(PRIORITY_TABLES.map(async ([kind, table]) => {
    const ids = new Set(priorities.filter((item) => item.kind === kind).map((item) => item.id));
    if (ids.size === 0) return [];
    try {
      const { data, error } = await withSoftRpcDeadline(client.from(table).select("id,title_es,closes_at").in("id", [...ids]), 2_000);
      if (error || !Array.isArray(data)) return [];
      return data.filter((row) => ids.has(row.id)).map((row) => [`${kind}:${row.id}`, { titleEs: row.title_es, closesAt: row.closes_at ?? null }]);
    } catch {
      // An optional read never blocks the authorized desk rows.
      return [];
    }
  }));
  return new Map(details.flat());
}
