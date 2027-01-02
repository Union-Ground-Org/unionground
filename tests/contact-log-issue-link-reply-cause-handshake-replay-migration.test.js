// One combined migration (20261218234000) for three records: #14793 (a contact
// log entry names one of the member's workplace issues), #14920 (the steward
// reply names the steward-reading refusal) and #14888 follow-up line 2 (a
// retried handshake request is replayed before the Admin check). The live
// proofs are in tests/steward-member-contact-log-db.test.js,
// tests/steward-writes-follow-conversation-read-db.test.js and
// tests/chapter-handshake-direct-request-admin-only-db.test.js.
import { describe, expect, it } from "vitest";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const STEM = "contact_log_issue_link_reply_refusal_cause_handshake_replay";
const squash = (text) => text.replace(/\s+/g, " ").trim();

describe("the combined 234000 migration", () => {
  const raw = loadMigrationSql(STEM);
  const sql = squash(stripComments(raw));

  it("is one bounded transaction at its stamp that checks every predecessor", () => {
    expect(findMigrationName(STEM)).toBe(`20261218234000_${STEM}.sql`);
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    for (const signature of [
      "public.save_chapter_contact_log(uuid,text,text,text,text,text,timestamp with time zone,timestamp with time zone,uuid,uuid,uuid,boolean)",
      "public.restore_chapter_contact_log(uuid,text,uuid)",
      "public.list_member_contact_log(uuid)",
      "public.send_steward_reply(uuid,text)",
      "public.request_chapter_handshake(text,text,text,text,uuid)",
    ]) expect(sql).toContain(`('${signature}', '`);
  });

  it("adds the workplace issue link to the entry and its versions, and keeps the old save callers working", () => {
    expect(sql).toContain("alter table public.chapter_contact_log add column workplace_issue_id uuid references public.member_intake_reports(id) on delete set null;");
    expect(sql).toContain("alter table public.chapter_contact_log_versions add column workplace_issue_id uuid;");
    const save = squash(fnBody(raw, "public.save_chapter_contact_log"));
    expect(save).toContain("p_archive boolean DEFAULT false, p_workplace_issue_id uuid DEFAULT NULL::uuid)");
    expect(save).toContain("and r.category = 'workplace_issue' and p_subject_user_id is not null and r.reporter_id = p_subject_user_id");
    expect(save).toContain("raise exception 'workplace issue is outside this contact' using errcode = '42501';");
    expect(save).toContain("when p_subject_user_id is distinct from pre.subject_user_id then null else pre.workplace_issue_id end");
    expect(sql).toContain("grant execute on function public.save_chapter_contact_log(uuid, text, text, text, text, text, timestamp with time zone, timestamp with time zone, uuid, uuid, uuid, boolean, uuid) to authenticated;");
    expect(squash(fnBody(raw, "public.list_member_contact_log"))).toContain("private.intake_report_in_caller_scope(issue.reporter_id, issue.chapter_id)");
    expect(squash(fnBody(raw, "public.restore_chapter_contact_log"))).toContain("ctx.caller_id, pg_catalog.now(), pre.workplace_issue_id");
  });

  it("names the steward-reading refusal only after coverage holds, and replays a handshake before the Admin check", () => {
    const reply = squash(fnBody(raw, "public.send_steward_reply"));
    expect(reply.indexOf("public.staff_can_see_user(user_id, 'steward');")).toBeLessThan(reply.indexOf("detail = 'steward_reading_closed'"));
    expect(reply).toContain("if not private.steward_actor_reads_conversation(caller, convo.id) then raise exception 'conversation not found' using errcode = '22023', detail = 'steward_reading_closed';");
    const handshake = squash(fnBody(raw, "public.request_chapter_handshake"));
    expect(handshake).toContain("if not is_admin and (p_idempotency_key is null or not private.member_has_chapter_staff_grant(chapter, array['steward','coordinator','advisor','admin','vp']) or not exists (");
    expect(handshake.indexOf("if not is_admin then raise exception 'admin role required'")).toBeGreaterThan(handshake.indexOf("return pg_catalog.to_jsonb(created); end if;"));
  });
});
