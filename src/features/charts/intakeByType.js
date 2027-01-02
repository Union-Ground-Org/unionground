// The chapter desk's intake reports by type, counted on the server, for the
// website's Voice panel and the phone's Be heard screen. Each type is one
// head-only exact count under the table's own read rule
// (member_intake_reports_read: a steward or coordinator reads the chapter's
// reports inside their unit scope), so no rows travel and no list limit caps
// the figures. The small-group floor and Hidden come from buildPareto.

/** The five report types (the member_intake_reports category check). */
export const INTAKE_CATEGORIES = Object.freeze(["workplace_issue", "safety", "question", "app_feedback", "other"]);

/**
 * Counts the reports the caller can read, by type, as Pareto rows of
 * `{ key, label, value }`. `name` turns a type into the words a person reads.
 * Throws when any count cannot be read, so the chart never shows a partial total.
 * @param {{ from: (table: string) => any }} client
 * @param {(key: string) => string} [name]
 */
export async function loadIntakeCountsByType(client, name = (key) => key) {
  const answers = await Promise.all(INTAKE_CATEGORIES.map((category) => client.from("member_intake_reports")
    .select("id", { count: "exact", head: true })
    .eq("category", category)));
  return INTAKE_CATEGORIES.map((category, index) => {
    const { count, error } = answers[index] || {};
    if (error) throw error;
    if (!Number.isSafeInteger(count) || count < 0) throw new Error("The report count could not be read.");
    return { key: category, label: name(category), value: count };
  });
}
