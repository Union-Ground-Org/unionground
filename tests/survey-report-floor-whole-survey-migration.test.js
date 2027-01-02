// @vitest-environment node
// #13672: the floor of 25 counts the respondents of the whole survey and is
// not a per-answer rule, and the creator's waiver lowers the floor to the
// survey's own number, only before the survey opens; bargaining surveys keep
// 25. Live proofs:
// tests/survey-report-floor-25-db.test.js and
// tests/survey-report-checkbox-reasons-db.test.js.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";

const MIGRATION = "supabase/migrations/20261211232500_survey_report_floor_whole_survey_only.sql";
const sql = readFileSync(new URL(`../${MIGRATION}`, import.meta.url), "utf8");
const code = sql.replace(/--.*$/gm, "");
const replaced = code.split(/\nCREATE OR REPLACE FUNCTION /).slice(1);
const body = (name) => replaced.find((part) => part.startsWith(`${name}(`)).split("$function$;")[0];
const READERS = ["public.get_organization_survey_report", "public.get_organization_survey_report_window", "public.get_organization_survey_worksites"];

describe("survey floor on the whole survey, with the creator's waiver (#13672)", () => {
  it("is one hosted-parser transaction that writes no survey row", () => {
    expect(sourceTransactionProblem(sql)).toBeNull();
    expect(code).toMatch(/\nbegin;\n/);
    expect(code.trimEnd()).toMatch(/\ncommit;$/);
    // Outside function bodies: no row is written.
    const outside = code.replace(/\$function\$[\s\S]*?\$function\$/g, "");
    expect(outside).not.toMatch(/^\s*(update|delete from)\b/im);
    // The one insert reviews the new trigger for account deletion.
    expect(outside.match(/^\s*insert into ([a-z_.]+)/gim).map((line) => line.trim())).toEqual(["insert into private.account_lifecycle_trigger_review"]);
    expect(replaced.map((part) => part.slice(0, part.indexOf("(")))).toEqual([
      ...READERS.slice(0, 3), "private.organization_survey_review_lane", "private.survey_operations_state",
      "private.mi1_w2_project_survey", "private.staff_engagement_survey_page", "private.engagement_member_snapshot_scoped",
    ]);
  });

  it("guards on every predecessor body it replaces", () => {
    for (const [signature, hash] of [
      ["public.get_organization_survey_report(uuid)", "2cd8ed27db89d4a01a72ddb80def0ef2"],
      ["public.get_organization_survey_report_window(uuid,timestamptz,timestamptz)", "a612537cb95ea197cd3a971340ef5f9c"],
      ["public.get_organization_survey_worksites(uuid)", "957302919f93603700417b8bcd0a07ad"],
      ["private.organization_survey_review_lane(uuid,uuid)", "d395717963efbaf4139af045e89b2906"],
      ["private.survey_operations_state(uuid)", "67b7e9b852cba3c65ebd49d39cea3f2c"],
      ["private.mi1_w2_project_survey(uuid)", "62ae2d8c6f9500538d7c89df82aeead7"],
      ["private.staff_engagement_survey_page(uuid,text,jsonb,integer)", "96171961aeaaf76072e43ff551a660b7"],
      ["private.engagement_member_snapshot_scoped()", "20e8f3fb421978b088bf3bb289826083"],
    ]) expect(code).toContain(`('${signature}', '${hash}')`);
  });

  it("reads one floor everywhere: greatest(25, organization, survey), or the survey's own number when waived, never for bargaining", () => {
    const helper = code.slice(code.indexOf("create function private.organization_survey_floor("), code.indexOf("create function private.guard_organization_survey_floor_waiver("));
    expect(helper).toContain("when p_survey.floor_waived_at is not null");
    expect(helper).toContain("pg_catalog.starts_with(question.section_key, 'bargaining-v1:'))");
    expect(helper).toContain("then p_survey.privacy_min_responses");
    expect(helper).toContain("else greatest(25,");
    expect(code.match(/greatest\(25/g)).toHaveLength(1);
    for (const name of READERS) expect(body(name)).toContain("floor_size := private.organization_survey_floor(survey);");
    expect(body("private.organization_survey_review_lane")).toContain("select private.organization_survey_floor(survey) as floor_size");
    expect(body("private.survey_operations_state")).toContain("review_ready := responses >= private.organization_survey_floor(survey);");
  });

  it("withholds no question or option on its own count once the whole survey reaches the floor", () => {
    for (const name of READERS.slice(0, 2)) {
      const fn = body(name);
      expect(fn).toContain("if responses < floor_size then");
      expect(fn).not.toMatch(/answered < floor_size|bucket\.count (>=|<) floor_size|'withheld', true/);
      expect(fn).toContain("'withheld', false,");
      expect(fn).toContain("'count', bucket.count)");
      expect(fn).toContain("raise exception 'a bargaining survey reports totals only' using errcode = '42501';");
    }
    expect(body(READERS[1])).toContain("raise exception 'survey report requires whole survey' using errcode = '22023';");
    // Worksite splits still fold a site under the floor.
    expect(body(READERS[2])).toContain("select * from groups where site is null or n < floor_size");
  });

  it("lets only the creator waive, only before the survey opens, and lower a waived floor only before then", () => {
    const guard = code.slice(code.indexOf("create function private.guard_organization_survey_floor_waiver("), code.indexOf("create trigger organization_surveys_floor_waiver_guard"));
    expect(guard).toContain("new.created_by is distinct from (select auth.uid())");
    expect(guard).toContain("old.floor_waived_at is null and old.status <> 'draft'");
    expect(guard).toContain("new.floor_waived_at is not null and old.status <> 'draft'\n      and new.privacy_min_responses < old.privacy_min_responses");
    expect(guard).toContain("raise exception 'a bargaining survey keeps a privacy floor of at least 25' using errcode = '22023';");
    expect(code).toContain("before insert or update of floor_waived_at, privacy_min_responses on public.organization_surveys");
    const rpc = code.slice(code.indexOf("create function public.set_organization_survey_floor_waiver("));
    expect(rpc.indexOf("perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);")).toBeLessThan(rpc.indexOf("declare"));
    expect(rpc).toContain("if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;");
    expect(rpc).toContain("if survey.created_by is distinct from (select auth.uid()) then");
    expect(rpc).toContain("perform private.mi1_w2_write_audit(org, 'survey_privacy_floor_changed',");
  });

  it("tells the projection and the people answering when the floor is waived", () => {
    expect(body("private.mi1_w2_project_survey")).toContain("'floorWaived', s.floor_waived_at is not null,");
    expect(body("private.mi1_w2_project_survey")).toContain("'floorWaivable', s.created_by = (select auth.uid()) and (s.status = 'draft' or s.floor_waived_at is not null)");
    expect(body("private.staff_engagement_survey_page")).toContain("'floorWaived', survey.floor_waived_at is not null,");
    expect(body("private.staff_engagement_survey_page")).toContain("'floorWaivable', survey.created_by = (select auth.uid())\n      and (survey.status = 'draft' or survey.floor_waived_at is not null)");
    expect(body("private.engagement_member_snapshot_scoped")).toContain("'floorWaived', survey.floor_waived_at is not null,");
  });

  it("grants the waiver to authenticated only and revokes EXECUTE from service_role on everything it replaces", () => {
    expect(code).toContain("revoke all on function public.set_organization_survey_floor_waiver(uuid, boolean) from public, anon, authenticated, service_role;");
    expect(code).toContain("grant execute on function public.set_organization_survey_floor_waiver(uuid, boolean) to authenticated;");
    for (const fn of ["private.organization_survey_floor(public.organization_surveys)", "private.guard_organization_survey_floor_waiver()"])
      expect(code).toContain(`revoke all on function ${fn} from public, anon, authenticated, service_role;`);
    for (const signature of ["public.get_organization_survey_report(uuid)", "public.get_organization_survey_report_window(uuid,timestamptz,timestamptz)",
      "public.get_organization_survey_worksites(uuid)", "private.organization_survey_review_lane(uuid,uuid)", "private.survey_operations_state(uuid)",
      "private.mi1_w2_project_survey(uuid)", "private.staff_engagement_survey_page(uuid,text,jsonb,integer)", "private.engagement_member_snapshot_scoped()"])
      expect(code).toContain(`revoke execute on function ${signature} from service_role;`);
  });
});
