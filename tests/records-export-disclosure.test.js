// @vitest-environment node
// BUG-UG-PRIVACY-POLICY-LEAVES-OUT-THE-RECORDS-EXPORT-20261224. The
// policy named only the member list as an export. This edition publishes no
// full policy yet, so its sentences are not checked; what the newest code lets
// each role export is, because a later policy has to say exactly that.
import { readFileSync, readdirSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { CASE_EXPORT_COLUMNS } from "../src/lib/caseExport.js";

describe("what the exports hold, and who may take them", () => {
  let body;
  let newest;
  beforeAll(() => {
    const functions = readdirSync("supabase/migrations").filter((name) => name.endsWith(".sql")).sort()
      .map((name) => readFileSync(`supabase/migrations/${name}`, "utf8"))
      .flatMap((sql) => sql.split(/\bcreate (?:or replace )?function /iu).slice(1));
    newest = (name) => functions.filter((sql) => sql.startsWith(`${name}(`)).at(-1).split(/\$[a-z_]*\$/u)[1].replace(/\s+/gu, " ");
    body = newest("public.request_filtered_organization_export");
  });

  it("lets only the organization's Admin and President export, and logs it", () => {
    expect(body).toContain("if not private.has_organization_role(ctx.organization_id, array['admin','vp']) then raise exception");
    expect(body).toMatch(/perform private\.mi1_w2_write_audit\( ctx\.organization_id, 'organization_export_completed'/u);
    expect(body).toContain("(not c.is_restricted or private.casework_staff_can_access(c.id))");
  });

  it("holds the records and the case details a policy has to name, and no votes", () => {
    // A new kind of record or a new case detail changes what the policy has to say.
    expect(body).toContain("array['members','cases','tasks','minutes','timeline','contacts']::text[]");
    const columns = (kind, table) => [...body.slice(body.indexOf("jsonb_build_object(", body.indexOf(`select '${kind}'`)), body.indexOf(`from public.${table}`)).matchAll(/'([A-Za-z]+)', (?:case when (?:not )?(?:private\.case_leaves_neutral\(c\.id\)|shown\.(?:words|neutral)) then |[a-z]+\.)/gu)].map((match) => match[1]);
    expect(columns("members", "member_profiles p")).toEqual(["memberId", "name", "memberSince", "chapterId"]);
    expect(columns("cases", "member_cases c")).toEqual(["caseId", "reference", "title", "type", "step", "status", "deadline", "memberId", "chapterId"]);
    expect(columns("contacts", "chapter_contact_log l")).toEqual(["contactId", "kind", "channel", "purpose", "summary", "outcome", "occurredAt", "followUpAt", "subjectMemberId", "caseId", "taskId", "chapterId"]);
    expect(body).not.toMatch(/ballot|vote/iu);
  });

  it("lets staff list only cases they can open, and three roles export who took part in a digital action", () => {
    expect(CASE_EXPORT_COLUMNS.map((column) => column.key)).toEqual(["reference", "memberName", "title", "caseType", "deadline", "status"]);
    const caseList = newest("public.casework_record_case_export");
    // #16125: who works the case, which is less than who may read its details.
    expect(caseList).toContain("private.casework_staff_can_change(c.id)");
    expect(caseList).toContain("casework_audit_events");
    const people = newest("public.request_digital_action_participant_export");
    expect(people).toContain("if p_selected_hat not in ('coordinator', 'admin', 'vp') or not private.has_organization_role(org, array[p_selected_hat]) then raise exception");
    expect([...people.slice(people.indexOf("jsonb_agg("), people.indexOf("into result_rows")).matchAll(/'([A-Za-z]+)', /gu)].map((match) => match[1])).toEqual(["participationKind", "memberName", "email", "chapterName", "joinedAt"]);
    expect(people).toContain("'digital_action_export_requested'");
  });

  it("names the audit log, the work report, the nominations and the survey answers as the code builds them", () => {
    const audit = newest("public.export_organization_audit_ledger");
    expect(audit).toContain("if not private.has_organization_role(org, array['admin']) then raise exception");
    expect(audit).toContain("private.member_directory_csv_cell(actor.full_name)");
    expect(audit).toContain("'audit_ledger_export'");
    expect(newest("public.chapter_task_report")).toContain("select coalesce(nullif(assignee_name, ''), '—') as name, pg_catalog.count(*) as total");
    const nominations = newest("public.export_ballot_nominations");
    expect(nominations).toContain("private.can_manage_vote_campaign(b.organization_id, b.chapter_id)");
    expect([...nominations.slice(nominations.indexOf("jsonb_agg("), nominations.indexOf("order by n.created_at")).matchAll(/'([A-Za-z]+)', /gu)].map((match) => match[1])).toEqual(["id", "nomineeName", "statement", "nominatedBy", "nominatedAt", "secondedBy", "secondedAt"]);
    for (const name of ["results", "window"]) {
      const survey = newest(`public.export_organization_survey_${name}`);
      expect(survey).toContain("private.engagement_require_staff(org)");
      expect(survey).not.toMatch(/full_name|member_profiles|\bemail\b/u);
    }
  });

  it("names the scheduled exports, the coordination records, the case calendar and the organization chart", () => {
    expect(newest("private.organization_export_dataset_roles")).toContain("case when p_dataset = 'members_directory' then array['admin', 'vp']::text[] else array['coordinator', 'admin', 'vp']::text[] end");
    const datasets = newest("private.organization_export_dataset");
    // A new dataset or member field changes what the policy has to say.
    expect([...datasets.matchAll(/when '([a-z_]+)' then/gu)].map((match) => match[1])).toEqual(["coordination_records", "members_directory", "events", "resources", "knowledge_articles", "broadcast_log"]);
    expect(datasets).toContain("result_columns := array['name', 'role', 'chapter']");
  });

  it("no longer lets a Secretary-Treasurer export the member list", () => {
    expect(newest("public.export_member_directory_csv")).toContain("officer := private.member_directory_officer(caller_org, caller_chapter) and private.member_has_chapter_role(caller_chapter, array['vp']);");
  });

});
