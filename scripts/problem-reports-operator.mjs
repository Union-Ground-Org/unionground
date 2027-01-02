#!/usr/bin/env node
// Report a problem (#12625) for the database operator: open it, close it, see
// its state, or read one report by the number a person quotes. It prints one
// SQL text and never connects anywhere; the operator runs that text on SAMPLE
// first, then on Production. Runbook: the operator runbook
//
//   node scripts/problem-reports-operator.mjs state
//   node scripts/problem-reports-operator.mjs open          # from a clean checkout of the commit the site serves
//   node scripts/problem-reports-operator.mjs close
//   node scripts/problem-reports-operator.mjs read K7Q-2MX
//
// `open` binds the switch to the published legal text of this checkout. It
// refuses while the text about problem reports is still waiting for a release,
// and the database refuses a pack it does not carry. Error uploads from
// people's devices have their own switch and are not touched here.
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validLegalReleaseStamp } from "../src/lib/legalReleaseGate.js";
import { PROBLEM_REPORT_PATHS } from "../src/lib/problemReports.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const REPORT_NUMBER = /^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/u;
const USAGE = "usage: problem-reports-operator.mjs state | open | close | read NUMBER";

export function stateSql() {
  return `select s.problem_reports_enabled as open, s.enabled as error_uploads, s.problem_report_release as release, s.problem_report_versions as versions,
  case when s.problem_report_versions is null then false else public.legal_acceptance_pack_ready(s.problem_report_versions) end as text_is_current,
  exists (select 1 from cron.job j where j.jobname = 'union-ground-organization-retention' and j.active
    and pg_catalog.strpos(j.command, 'private.purge_expired_client_problem_reports()') > 0) as nightly_deletion,
  (select pg_catalog.count(*) from private.client_problem_reports) as reports,
  (select pg_catalog.count(*) from private.client_problem_reports r where r.created_at < pg_catalog.now() - interval '92 days'
    or (r.trail <> '[]'::jsonb and r.created_at < pg_catalog.now() - interval '32 days')) as overdue
from private.troubleshooting_capture_switch s where s.id;
`;
}

/** Opens the form for exactly the release this checkout publishes. */
export function openSql({ stamp, pending }) {
  if (!validLegalReleaseStamp(stamp) || !stamp.release) throw new Error("this checkout carries no published legal release");
  const waiting = pending.filter((file) => (file.paths ?? []).some((path) => PROBLEM_REPORT_PATHS.some(([id]) => id === path.id)));
  const missing = PROBLEM_REPORT_PATHS.filter(([id, kind]) => !stamp.release.gatedPaths.some((path) => path.id === id && path.kind === kind));
  if (waiting.length || missing.length) throw new Error("the text about problem reports is not in this checkout's legal release; nothing to open");
  // The stamp check does not look at extra names among the versions. Doubled
  // quotes keep both values inside their literals, and an escaped dollar sign
  // (the same JSON) keeps them inside the do block.
  const literal = (value) => value.replaceAll("'", "''").replaceAll("$", "\\u0024");
  const versions = literal(JSON.stringify(stamp.release.versions));
  const release = literal(stamp.release.contentSha256);
  return `begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
do $open$
begin
  if not public.legal_acceptance_pack_ready('${versions}'::jsonb) then
    raise exception 'this database does not carry the published legal pack yet' using errcode = '55000';
  end if;
  if not exists (select 1 from cron.job j where j.jobname = 'union-ground-organization-retention' and j.active
      and pg_catalog.strpos(j.command, 'private.purge_expired_client_problem_reports()') > 0) then
    raise exception 'the nightly deletion of problem reports is not running' using errcode = '55000';
  end if;
  update private.troubleshooting_capture_switch
    set problem_reports_enabled = true, problem_report_versions = '${versions}'::jsonb, problem_report_release = '${release}'
    where id;
  if not found then raise exception 'the switch row is missing' using errcode = '55000'; end if;
end;
$open$;
commit;
${stateSql()}`;
}

export function closeSql() {
  return `begin;
set local lock_timeout = '5s';
update private.troubleshooting_capture_switch set problem_reports_enabled = false, problem_report_versions = null, problem_report_release = null where id;
commit;
${stateSql()}`;
}

/** One report. No account or address: the reader needs the problem, not the person. */
export function readSql(number) {
  const quoted = String(number ?? "").trim().toUpperCase();
  if (!REPORT_NUMBER.test(quoted)) throw new Error("a report number is three characters, a dash and three characters, without 0, O, 1 or I");
  return `select r.report_number, pg_catalog.to_char(r.created_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI') || ' ET' as sent,
  r.platform, r.app_version, r.page_id, r.category, r.description, r.organization_id, r.reference_request_id, r.trail
from private.client_problem_reports r where r.report_number = '${quoted}';
`;
}

function checkoutRelease(root = ROOT) {
  const read = (path) => JSON.parse(readFileSync(resolve(root, path), "utf8"));
  const directory = "content/legal/pending";
  return { stamp: read("content/legal/release-stamp.json"), pending: readdirSync(resolve(root, directory)).filter((name) => name.endsWith(".json")).map((name) => read(`${directory}/${name}`)) };
}

export function main(argv, { release = checkoutRelease, out = console.log } = {}) {
  const [command, number, ...rest] = argv;
  if (rest.length || (command === "read") !== (number !== undefined) || !["state", "open", "close", "read"].includes(command)) throw new Error(USAGE);
  out({ state: stateSql, open: () => openSql(release()), close: closeSql, read: () => readSql(number) }[command]());
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`problem reports: ${error.message}`);
    process.exitCode = 1;
  }
}
