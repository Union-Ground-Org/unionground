// Read reports separately from case links. New databases return
// only links the viewer may open. The legacy table remains the source until
// the case-list function is available.
import { retryAfterProbe } from "./eventSchemaCompatibility.js";

export const INTAKE_REPORT_COLUMNS =
  "id,chapter_id,reporter_id,category,title,details,status,assigned_to,thread_id,task_id,created_at,updated_at";
const INTAKE_REPORT_LIMIT = 200;

const newest = (query) => query.order("created_at", { ascending: false }).limit(INTAKE_REPORT_LIMIT);

// A failed refresh may carry last time's rows with error: null. Neither
// those rows nor an incomplete response can establish access to a case.
function listFailure(result, key) {
  if (result?.error && result.data == null) return result;
  const error = result?.refreshFailure ?? result?.error;
  return error || !Array.isArray(result?.data) || result.data.some(row => !row?.[key])
    ? { data: null, error: error ?? { code: "payload", message: "Invalid intake list" } }
    : null;
}

// A page that does not ask for these lists gets what the session still
// holds. Without one of them it knows nothing yet, which is not a failure.
const NOT_ASKED = { data: null, error: null, pending: true };

/**
 * The newest reports this person may read, each with `case_id` where they may
 * see it. Settles like one read: { data, error }, with `pending` where this page
 * did not ask for the lists.
 * @param {{ from: (table: string) => any, rpc: (name: string) => PromiseLike<any> }} client
 */
export async function readIntakeReports(client) {
  const reports = await newest(client.from("member_intake_reports").select(INTAKE_REPORT_COLUMNS));
  if (reports?.freshness === "unasked") return NOT_ASKED;
  const reportsFailure = listFailure(reports, "id");
  if (reportsFailure || reports.data.length === 0) return reportsFailure ?? reports;
  const listed = await client.rpc("list_intake_report_cases");
  if (listed?.freshness === "unasked") return NOT_ASKED;
  // A database without the list still lets the table answer.
  const cases = listed?.error && ["PGRST202", "42883"].includes(listed.error.code)
    ? await retryAfterProbe(listed, () => newest(client.from("member_intake_reports").select("report_id:id,case_id").not("case_id", "is", null)))
    : listed;
  // Without the cases a report could be offered for conversion a second time.
  const casesFailure = listFailure(cases, "report_id");
  if (casesFailure) return casesFailure;
  const byReport = new Map(cases.data.map((row) => [row.report_id, row.case_id]));
  return { ...reports, data: reports.data.map((row) => ({ ...row, case_id: byReport.get(row.id) ?? null })) };
}
