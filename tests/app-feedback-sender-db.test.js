// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stripComments } from "./helpers/migration.js";

const file = readdirSync("supabase/migrations").find(name => name.endsWith("_app_feedback_sender.sql"));
const sql = file ? stripComments(readFileSync(`supabase/migrations/${file}`, "utf8")).replace(/\s+/gu, " ") : "";

describe("developer feedback sender database boundary", () => {
  it("scopes replay keys to the sender without opening the private store", () => {
    expect(sql).toContain("private.app_feedback_submission_id(caller, p_client_key)");
    expect(sql).toContain("on conflict (id) do nothing");
    expect(sql).toContain("f.sender_user_id = caller and f.id = submission_id");
    expect(sql).toContain("p_user::text || ':' || p_key::text");
    expect(sql).toContain("'sha256'");
    expect(sql).not.toMatch(/grant .+ on (?:table )?private\.app_feedback/iu);
  });
  it("authenticates full sessions and rejects both kinds of demo account", () => {
    expect(sql).toContain("private.member_pin_require_full_session()");
    expect(sql).toContain("private.mfa_satisfied()");
    expect(sql).toContain("private.is_shared_demo_persona_user(caller)");
    expect(sql).toContain("private.user_is_demo_persona(caller)");
  });
  it("makes the non-executable caller guard verifiable by the MFA contract without exempting sender RPCs", () => {
    const contract = JSON.parse(readFileSync("scripts/db-contract.json", "utf8"));
    expect(contract.mfaCoverage.guardedDelegates["private.app_feedback_sender_caller()"]).toMatch(/MFA/u);
    for (const name of ["send_app_feedback", "get_my_app_feedback", "get_my_app_feedback_context"]) {
      expect(contract.mfaCoverage.exempt).not.toHaveProperty(name);
      expect(contract.mfaCoverage.pending).not.toHaveProperty(name);
    }
  });
  it("checks actual membership and the selected role, and resolves the reply identity on the server", () => {
    expect(sql).toContain("private.is_organization_member(organization)");
    expect(sql).toContain("private.has_organization_role(organization, array[p_role])");
    expect(sql).toContain("private.member_has_chapter_role(p_chapter_id, array[p_role])");
    expect(sql).toContain("from public.member_profiles p where p.id = caller");
    expect(sql).toContain("from auth.users u where u.id = caller");
    expect(sql).not.toContain("p_reply_name");
    expect(sql).not.toContain("p_reply_email");
  });
  it("uses the installed no-argument lifecycle read admission", () => {
    expect(sql).not.toContain("private.lock_case_graph_read(array");
    expect(sql).toContain("perform private.lock_case_graph_read();");
  });
  it("does not release the feature or change the chapter intake topics", () => {
    expect(sql).toContain("if not coalesce((select r.enabled from private.app_feedback_release r where r.singleton), false)");
    expect(sql).not.toContain("set enabled = true");
    expect(sql).not.toContain("member_intake_reports");
    expect(sql).not.toContain("legal_acceptance_versions");
  });
});

// #13905 area 5: demo delivery. The live cases are in
// tests/app-feedback-sender-live-db.test.js.
const demoFile = readdirSync("supabase/migrations").find(name => name.endsWith("_app_feedback_demo_delivery.sql"));
const demoSql = demoFile ? stripComments(readFileSync(`supabase/migrations/${demoFile}`, "utf8")).replace(/\s+/gu, " ") : "";

describe("developer feedback from the demo", () => {
  it("admits only a full demo session that exists, and keeps only a hash of its id", () => {
    expect(demoSql).toContain("private.is_shared_demo_persona_user(p_user) or private.user_is_demo_persona(p_user)");
    expect(demoSql).toContain("private.member_pin_require_full_session()");
    expect(demoSql).toContain("not private.mfa_satisfied()");
    expect(demoSql).toContain("from auth.sessions s where s.id = session_text::uuid and s.user_id = caller");
    expect(demoSql).toContain("extensions.digest( pg_catalog.convert_to('app-feedback-demo-visitor:' || session_text, 'UTF8'), 'sha256')");
    expect(demoSql).not.toMatch(/insert into private\.app_feedback_demo_sends\([^)]*session/iu);
  });
  it("never keeps a name, an email or a reply for demo feedback, whatever the switch says", () => {
    expect(demoSql).toContain("'replyName', null, 'replyEmail', null, 'demo', true");
    expect(demoSql).toContain("values (submission_id,null,p_body,p_screen,p_platform,p_app_version,p_device,p_system,p_browser,p_language, context->>'role',context->>'union',true,false,null,null)");
  });
  it("limits a visitor and the whole demo, serially, and never limits a replay", () => {
    expect(demoSql).toContain("pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('app-feedback-demo-sends', 0))");
    // Five per demo
    // session and 200 across the demo, both in a rolling 24 hours.
    expect(demoSql).toContain("per_session constant integer := 5;");
    expect(demoSql).toContain("all_sessions constant integer := 200;");
    expect(demoSql).toContain("window_start timestamptz := pg_catalog.now() - interval '24 hours';");
    expect(demoSql).toContain("where d.visitor = p_visitor and d.sent_at > window_start order by d.sent_at desc offset per_session - 1 limit 1;");
    expect(demoSql).toContain("where d.sent_at > window_start order by d.sent_at desc offset all_sessions - 1 limit 1;");
    expect(demoSql).toContain("raise exception 'demo feedback limit reached' using errcode = '54000', detail = pg_catalog.to_jsonb(retry_at) #>> '{}';");
    expect(demoSql).toContain("'limit', private.app_feedback_demo_limits(visitor_key)");
    // The replay lookup comes before the limit check.
    expect(demoSql.indexOf("where f.id = submission_id and f.demo and d.visitor = visitor_key")).toBeLessThan(demoSql.indexOf("'demo feedback limit reached'"));
  });
  it("takes the case-graph lock before deciding who is calling, and leaves the release and the private tables closed", () => {
    expect(demoSql).toContain("perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]); is_demo := private.app_feedback_is_demo_account((select auth.uid()));");
    expect(demoSql).not.toMatch(/is_demo boolean :=/u);
    expect(demoSql).toContain("if not coalesce((select r.enabled from private.app_feedback_release r where r.singleton), false)");
    expect(demoSql).not.toContain("set enabled = true");
    expect(demoSql).not.toMatch(/grant .+ on (?:table )?private\./iu);
    expect(demoSql).toContain("revoke all on private.app_feedback_demo_sends from public, anon, authenticated, service_role");
    expect(demoSql).not.toContain("member_intake_reports");
  });
  it("reviews the new table's case-graph triggers in the account lifecycle trigger inventory", () => {
    expect(demoSql).toContain("insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)");
    expect(demoSql).toContain("where s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'app_feedback_demo_sends' and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys')");
  });
});
