// @vitest-environment node
//
// UX-UNIONGROUND-LEADERSHIP-CASE-ROWS-NEED-THE-STEP-NAME-20261230 (list #15869):
// the rows of the President, the Admin and an offered case say what the union
// calls the step. Here is the file; the answers are proven in
// overdue-lists-references-only-db.test.js and steward-case-handoff-db.test.js.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { findMigrationName, loadMigrationSql } from "./helpers/migration.js";

const NAME = "leadership_and_handoff_rows_name_the_step";
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const sql = loadMigrationSql(NAME);
const undo = read(`../supabase/rollback/${findMigrationName(NAME)}`);
const md5 = (text) => createHash("md5").update(text).digest("hex");
const sources = (text) => Object.fromEntries([...text.matchAll(/^create (?:or replace )?function ([\w.]+)\((?:.*?)\)\s[\s\S]*?\$function\$([\s\S]*?)\$function\$;/gimu)].map(([, name, body]) => [name, body]));
const pinned = (text) => Object.fromEntries([...text.matchAll(/^ {4}\('([\w.]+)\([^']*', '([0-9a-f]{32})'\)/gmu)].map(([, name, digest]) => [name, digest]));
const REPLACED = ["public.get_vp_overview", "public.list_vp_case_reviews", "public.list_case_handoff_offers"];

describe("the step's name in the rows of leaders and of an offered issue", () => {
  it("is one transaction that adds two closed functions, replaces three and changes nothing else", () => {
    for (const text of [sql, undo]) expect(sourceTransactionProblem(text)).toBeNull();
    expect(Object.keys(sources(sql))).toEqual(["private.chapter_has_separate_procedures", "private.case_step_name", ...REPLACED]);
    expect(Object.keys(sources(undo))).toEqual(REPLACED);
    for (const added of ["private.case_step_name(uuid,boolean)", "private.chapter_has_separate_procedures(uuid,text)"]) expect(sql).toContain(`revoke all on function ${added} from public, anon, authenticated, service_role;`);
    expect(sql).not.toMatch(/^\s*(?:grant|alter|drop|insert|update|delete|lock|create (?:table|index|policy|trigger))\b/imu);
    expect(undo.match(/^drop .*$/gmu)).toEqual(["drop function private.case_step_name(uuid,boolean);", "drop function private.chapter_has_separate_procedures(uuid,text);"]);
  });

  it("starts from the reviewed texts, and the undo gives exactly those back", () => {
    const [before, after] = [pinned(sql), pinned(undo)];
    const [added, restored] = [sources(sql), sources(undo)];
    for (const name of REPLACED) {
      expect(md5(restored[name]), name).toBe(before[name]);
      expect(md5(added[name]), name).toBe(after[name]);
      // Without the new key and the withheld step each text is the one before it, word for word.
      const plain = added[name].replace(/\s*case when private\.chapter_has_separate_procedures\(c\.organization_id, c\.chapter_id\) then null else c\.step end( as step)?/u, " c.step").replace(/(c\.step,)\s+private\.case_step_name/u, "$1 private.case_step_name").replace(/^ *'stepName', .*\n/gmu, "").replace(" 'stepName', offer.step_name,", "").replace(/ private\.case_step_name\(c\.id, (?:true|false)\) as step_name,/u, "");
      expect(plain, name).toBe(restored[name]);
    }
    for (const name of ["private.case_step_name", "private.chapter_has_separate_procedures"]) expect(md5(added[name]), name).toBe(after[name]);
  });

  // No kind of case leaves the server in the two lists of leaders. The offer says the kind itself.
  it("asks for the two lists of leaders in the strict way, and only for the offer in the other", () => {
    const asked = Object.fromEntries(REPLACED.map((name) => [name, [...sources(sql)[name].matchAll(/case_step_name\(([^)]*)\)/gu)].map(([, given]) => given)]));
    expect(asked).toEqual({ "public.get_vp_overview": ["c.id, true"], "public.list_vp_case_reviews": ["v.case_id, true"], "public.list_case_handoff_offers": ["c.id, false"] });
    expect(sources(sql)["private.case_step_name"]).toContain("and (not p_only_when_same_for_every_kind or not private.chapter_has_separate_procedures(c.organization_id, c.chapter_id))");
    // #16739: the stored key of a step is made from its name, so the two lists hold the step back in the same place.
    const withheld = Object.fromEntries(REPLACED.map((name) => [name, sources(sql)[name].split("case when private.chapter_has_separate_procedures(c.organization_id, c.chapter_id) then null else c.step end").length - 1]));
    expect(withheld).toEqual({ "public.get_vp_overview": 1, "public.list_vp_case_reviews": 1, "public.list_case_handoff_offers": 0 });
    expect(sources(sql)["private.chapter_has_separate_procedures"].replace(/\s+/gu, " ")).toContain("where separate.organization_id = p_organization_id and separate.active and separate.case_type is not null and (separate.chapter_id = p_chapter_id or separate.chapter_id is null))");
  });

  it("names the step of an open case only, by the procedure a case window reads", () => {
    const body = sources(sql)["private.case_step_name"];
    expect(body).toContain("private.casework_resolve_procedure(c.organization_id, c.chapter_id, c.case_type)");
    expect(body).toContain("where c.id = p_case_id and c.status = 'active'");
    expect(read("../supabase/migrations/20261003040000_member_pin_signin.sql")).toContain("private.casework_resolve_procedure(v_case.organization_id, v_case.chapter_id, v_case.case_type)");
  });
});
