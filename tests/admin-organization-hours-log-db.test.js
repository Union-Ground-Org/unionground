// @vitest-environment node
//
// REQ-UNIONGROUND-ADMIN-ORGANIZATION-WORK-HOURS-LOG-20261209 (#13641).
//
// Offline half: the hours log is one atomic migration; its two tables are
// private, forced under row-level security and reachable only through its
// functions; every writer takes the case-graph lock first and checks MFA and
// admin organization membership before it writes; the operator read checks
// the stepped-up platform operator before it reads. Live half (disposable
// loopback only): a member of the admin organization starts, stops, types,
// corrects and removes their own entries, each kept in the history; the
// operator reads the week with the same total; a person outside the admin
// organization is told the log is not theirs and cannot write; another
// person's entry, a stale revision, an overlap and a day in the future are
// refused; members, organization admins and an operator without step-up
// cannot read the operator view.
import { createHash } from "node:crypto";
import { serviceUpdateSection } from "./helpers/service-update-section.js";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { migrationFiles, stripComments } from "./helpers/migration.js";

const names = readdirSync("supabase/migrations").filter((name) => name.endsWith("_admin_organization_hours_log.sql"));
if (names.length !== 1) throw new Error(`expected one hours log migration, found ${names.length}`);
const code = stripComments(readFileSync(`supabase/migrations/${names[0]}`, "utf8")).replace(/\s+/g, " ");
const WRITERS = ["start_my_work_timer", "stop_my_work_timer", "add_my_work_hours", "correct_my_work_timer", "correct_my_typed_hours", "remove_my_work_entry"];

function body(name) {
  const start = code.indexOf(`create function public.${name}(`);
  if (start < 0) throw new Error(`no ${name}`);
  const open = code.indexOf("as $function$", start) + "as $function$".length;
  return code.slice(open, code.indexOf("$function$", open));
}

describe("admin organization hours log migration (offline)", () => {

  it("takes the lock first in every writer, then checks MFA and membership before writing", () => {
    for (const name of WRITERS) {
      const text = body(name);
      expect(text.trimStart().startsWith("begin perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);"), name).toBe(true);
      const mfa = text.indexOf("if not coalesce(private.mfa_satisfied(), false) then");
      const writer = text.indexOf("org := private.platform_work_writer();");
      const write = text.search(/\b(insert into|update) private\.platform_work_sessions\b/u);
      expect(mfa, name).toBeGreaterThan(-1);
      expect(writer, name).toBeGreaterThan(mfa);
      if (write > -1) expect(write, name).toBeGreaterThan(writer);
    }
  });

  // #13984: every day and week boundary is the first instant of its date.
  it("builds every day and week boundary with private.local_day_start", () => {
    const start = code.indexOf("create function private.platform_work_window(");
    const window = code.slice(start, code.indexOf("$function$;", start));
    for (const day of ["local_today", "local_today + 1", "monday", "monday + 7"]) {
      expect(window).toContain(`private.local_day_start(zone, ${day})`);
    }
    expect(window).not.toMatch(/::timestamp at time zone zone/u);
  });

  // #13984: typed hours carry a request key unique per person.
  it("keys each typed-hours submission once per person", () => {
    expect(code).toContain("create unique index platform_work_sessions_request_once on private.platform_work_sessions(user_id, request_id) where request_id is not null;");
    const text = body("add_my_work_hours");
    const replay = text.indexOf("where s.user_id = caller and s.request_id = p_request_id;");
    expect(replay).toBeGreaterThan(text.indexOf("org := private.platform_work_writer();"));
    expect(replay).toBeLessThan(text.indexOf("insert into private.platform_work_sessions"));
  });

  // #13984: the end of an admin organization membership stops the timer.
  it("stops a running timer when the admin organization membership ends", () => {
    expect(code).toContain("create trigger platform_work_close_on_membership_end after update or delete on public.organization_memberships for each row execute function private.platform_work_close_on_membership_end();");
  });

  it("checks the stepped-up operator before the operator read touches any hours, and never names payroll", () => {
    const text = body("get_operator_platform_work_hours");
    const caller = text.indexOf("perform private.platform_setting_release_caller(null);");
    expect(text.indexOf("if (select auth.uid()) is null then")).toBeGreaterThan(-1);
    expect(caller).toBeGreaterThan(-1);
    expect(text.indexOf("private.platform_work_sessions")).toBeGreaterThan(caller);
    expect(text).not.toMatch(/\b(insert|update|delete)\b/iu);
    const raw = readFileSync(`supabase/migrations/${names[0]}`, "utf8").toLowerCase();
    for (const word of ["timesheet", "employee", "local 412"]) expect(raw).not.toContain(word);
  });
});

// Ledger 1749 (Hours 1A): the person's own account download carries
// their own hours entries that are not removed, also after the admin organization
// membership ends; never removed entries, the change history or anyone else's hours.
const exportNames = readdirSync("supabase/migrations").filter((name) => name.endsWith("_task_history_and_service_updates_part4.sql"));
if (exportNames.length !== 1) throw new Error(`expected one former member hours export migration, found ${exportNames.length}`);
const exportRaw = serviceUpdateSection(readFileSync(`supabase/migrations/${exportNames[0]}`, "utf8"), "former_member_hours_in_account_export");
const exportCode = stripComments(exportRaw).replace(/\s+/g, " ");
const exporterOf = (sql) => sql.match(/CREATE OR REPLACE FUNCTION private\.account_lifecycle_export_additional_domains\(p_caller uuid\)[\s\S]*?\$function\$;/)[0];
const prosrcOf = (fn) => fn.slice(fn.indexOf("$function$") + "$function$".length, fn.lastIndexOf("$function$"));
const HOURS_PROJECTION = "\n  || pg_catalog.jsonb_build_object('platform_work_sessions', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',s.id,'entered_as',s.entered_as,'work_day',s.work_day,'started_at',s.started_at,'ended_at',s.ended_at,'typed_minutes',s.typed_minutes,'note',s.note) order by s.work_day,s.started_at,s.id) from private.platform_work_sessions s where s.user_id=p_caller and s.removed_at is null),'[]'::jsonb))";
const HOURS_COLUMNS = ["id", "entered_as", "work_day", "started_at", "ended_at", "typed_minutes", "note"];

describe("former member hours in the account download (offline, ledger 1749)", () => {
  const current = exporterOf(exportRaw);
  const md5 = (text) => createHash("md5").update(text).digest("hex");

  it("re-emits the reviewed exporter byte for byte apart from the one hours domain", () => {
    const inverse = serviceUpdateSection(readFileSync(`supabase/rollback/${exportNames[0]}`, "utf8"), "former_member_hours_in_account_export");
    const predecessor = exporterOf(inverse);
    // Each side pins the other's exact stored source. The forward guard
    // checks the installed predecessor, independently of its file name.
    for (const key of ["weekly_response", "member_evidence_log_entries", "member_evidence_log_files", "case_filing_states"]) {
      expect(predecessor).toContain(`'${key}'`);
    }
    expect(inverse).toContain(`expected_hours_prosrc_md5 constant text := '${md5(prosrcOf(current))}'`);
    expect(current).toContain(HOURS_PROJECTION);
    expect(current.replace(HOURS_PROJECTION, "")).toBe(predecessor);
    expect(exportCode).toContain(`expected_14385_prosrc_md5 constant text := '${md5(prosrcOf(predecessor))}'`);
    expect(exportCode).toContain("is distinct from expected_14385_prosrc_md5");
    expect(exportCode.indexOf("unreviewed predecessor")).toBeLessThan(exportCode.indexOf("CREATE OR REPLACE FUNCTION"));
    expect(exportNames[0] > names[0]).toBe(true);
  });

  it("projects only the caller's own entries that are not removed, with no history, organization or bookkeeping", () => {
    expect(HOURS_PROJECTION).toContain("where s.user_id=p_caller and s.removed_at is null");
    expect(HOURS_PROJECTION).not.toMatch(/organization|revision|request_id|removed_at'|platform_work_session_changes|platform_work_organization|membership/u);
    const keys = [...HOURS_PROJECTION.matchAll(/'([a-z_]+)',s\.\1\b/gu)].map(([, key]) => key);
    expect(keys).toEqual(HOURS_COLUMNS);
  });

  it("opens nothing else: no card, writer, operator read, grant or other domain changes", () => {
    const defined = [...exportCode.matchAll(/create (?:or replace )?function ([a-z_]+\.[a-z_]+)\(/giu)].map(([, name]) => name.toLowerCase());
    expect(defined).toEqual(["private.account_lifecycle_export_additional_domains"]);
    expect(exportCode).not.toMatch(/\bgrant\b/iu);
    expect(exportCode).toContain("revoke all on function private.account_lifecycle_export_additional_domains(uuid) from public,anon,authenticated,service_role;");
    const written = [...exportCode.matchAll(/\b(?:insert\s+into|update|delete\s+from)\s+([a-z_]+\.[a-z_]+)/giu)].map(([, table]) => table.toLowerCase());
    expect([...new Set(written)].sort()).toEqual(["private.account_lifecycle_manifest", "private.account_lifecycle_trigger_review"]);
    expect(exportCode).not.toMatch(/\b(create|alter|drop) (table|policy|trigger|index)\b/iu);
  });

  it("moves only the hours row from excluded to included, with the reviewed safe columns", () => {
    expect(exportCode).toContain("set export_disposition = 'included', export_projection = 'additional_domains', export_projection_version = 1, export_domain = 'additionalDomains.platform_work_sessions'");
    expect(exportCode).toContain(`export_columns = array[${HOURS_COLUMNS.map((c) => `'${c}'`).join(",")}]::text[]`);
    expect(exportCode).toContain("where schema_name = 'private' and table_name = 'platform_work_sessions' and user_column = 'user_id' and export_disposition = 'excluded_with_reason';");
    expect(exportCode).toContain("if changed <> 1 then");
    const verifier = readFileSync("scripts/verify-account-lifecycle-manifest-local.mjs", "utf8");
    expect(verifier).toContain(`["private.platform_work_sessions.user_id", ${JSON.stringify(HOURS_COLUMNS).replace(/","/g, "\", \"")}]`);
  });

  it("chains the chapter photo exporter on its exact predecessor and restores it on rollback", () => {
    const named = migrationFiles()
      .flatMap(({ name, sql }) => (sql
        .match(/CREATE OR REPLACE FUNCTION private\.account_lifecycle_export_additional_domains\(p_caller uuid\)[\s\S]*?\$function\$;/g) ?? []).map((def) => [name, def]));
    const at = named.findIndex(([name]) => name.endsWith("_chapter_profile_photos.sql"));
    expect(at).toBeGreaterThan(0);
    const [photoName, latest] = named[at];
    const predecessor = named[at - 1][1];
    const forward = readFileSync(`supabase/migrations/${photoName}`, "utf8");
    const inverse = readFileSync(`supabase/rollback/${photoName}`, "utf8");
    expect(exporterOf(inverse)).toBe(predecessor);
    // This edition's organizing domains follow the photos.
    expect(latest.replace(/\n {2}-- #14450:[\s\S]*?'\[\]'::jsonb\)\)(?=\n)/, "")).toBe(predecessor);
    expect(prosrcOf(latest)).toContain(HOURS_PROJECTION);
    for (const [sql, before] of [[forward, predecessor], [inverse, latest]]) {
      expect(sql.slice(0, sql.indexOf("CREATE OR REPLACE FUNCTION"))).toContain(`is distinct from '${md5(prosrcOf(before))}'`);
    }
  });

  it("keeps the database contract and case-graph review pinned to the latest exporter, which keeps the hours domain", () => {
    // A later migration (#14473, steward plans) may re-emit the exporter; the
    // pins follow the newest definition, and that definition must still carry
    // this hours projection unchanged.
    const definitions = migrationFiles()
      .flatMap(({ sql }) => sql
        .match(/CREATE OR REPLACE FUNCTION private\.account_lifecycle_export_additional_domains\(p_caller uuid\)[\s\S]*?\$function\$;/g) ?? []);
    const latest = definitions.at(-1);
    expect(definitions).toContain(current);
    const body = prosrcOf(latest);
    expect(body).toContain(HOURS_PROJECTION);
    const header = latest.slice(0, latest.indexOf("$function$"));
    const contract = JSON.parse(readFileSync("scripts/db-contract.json", "utf8"));
    const entry = contract.functions.find((row) => row.sig === "private.account_lifecycle_export_additional_domains(p_caller uuid)");
    expect(entry.sourceMd5).toBe(md5(body));
    expect(entry.bodyMd5).toBe(md5(`${header}$function$${body}$function$\n`));
    expect(entry.bodyContains).toContain("from private.platform_work_sessions s where s.user_id=p_caller and s.removed_at is null");
    const review = JSON.parse(readFileSync("scripts/account-case-graph-review.json", "utf8"));
    const reviewed = review.exceptions["private.account_lifecycle_export_additional_domains"];
    expect(reviewed.source_sha256).toBe(createHash("sha256").update(body).digest("hex"));
  });
});
