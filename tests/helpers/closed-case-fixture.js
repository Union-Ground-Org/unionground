// #16466: one fictional member with an ordinary, a restricted and a
// hidden-identity case, a report and a shared pay proof entry with a file for
// each of them and one of each without a case, and the people who ask: the
// assigned Steward, a coordinator, and two Stewards who cover the member and
// may open only the ordinary case. Pay proof is on, everything stands in one
// transaction that the caller rolls back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { expect } from "vitest";
import { assertDisposableProofUrl } from "../../scripts/run-required-db-proofs.mjs";
import { migrateLegacyStewardFixtures } from "./steward-unit-fixtures.js";

export const KINDS = ["ordinary", "restricted", "hidden"];
export const CLOSED = ["restricted", "hidden"];

export async function closedCaseFixture(applicationName) {
  let client;
  const org = randomUUID();
  const chapter = `case-id-${org.slice(0, 8)}`;
  const people = {};
  const cases = {};
  const reports = {};
  const entries = {};

  async function person(label, { role = null, chapterRole = null } = {}) {
    const [user, session] = [randomUUID(), randomUUID()];
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, `${user}@example.invalid`]);
    await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
    await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic factor','totp','verified',now(),now())", [randomUUID(), user]);
    if (!people.owner) {
      await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [org, chapter, user]);
      await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9946)", [chapter, org]);
    }
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
    if (role) await client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [org, user, role]);
    if (chapterRole) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [user, chapterRole, chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [user, chapterRole, chapter]);
    }
    people[label] = { id: user, session };
  }
  // One call as a signed-in person, under its own savepoint: its rows, or the refusal.
  const claim = (who) => client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "authenticated", sub: who.id, session_id: who.session, aal: "aal2" })]);
  async function ask(label, sql, params = []) {
    await client.query("savepoint ask");
    await claim(people[label]);
    try {
      await client.query("set local role authenticated");
      const { rows } = await client.query(sql, params);
      await client.query("reset role");
      await client.query("rollback to savepoint ask");
      return rows;
    } catch (error) {
      await client.query("rollback to savepoint ask");
      return { refused: error.code, message: error.message };
    }
  }
  const value = async (label, sql, params) => { const rows = await ask(label, sql, params); return rows.refused ? rows : rows[0].v; };
  const named = (byKind, id) => Object.keys(byKind).find((kind) => byKind[kind] === id);
  const opens = async (label) => (await ask(label, "select id from public.member_cases")).map((row) => named(cases, row.id)).filter(Boolean).sort();
  const linked = async (label) => (await ask(label, "select report_id, case_id from public.list_intake_report_cases()"))
    .map((row) => { expect(named(cases, row.case_id)).toBe(named(reports, row.report_id)); return named(cases, row.case_id); }).sort();
  const shared = async (label) => (await value(label, "select public.list_shared_evidence_log_entries_for_steward($1) v", [people.owner.id])).entries;

    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: applicationName });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await person("owner");
    await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [org]);
    await person("steward", { role: "steward" });
    await person("coordinator", { role: "coordinator" });
    // Covers the member and may open their ordinary case, and neither of the others.
    await person("peer", { chapterRole: "steward" });
    // A second Steward like the peer: covers the member, opened none of the cases.
    await person("other", { chapterRole: "steward" });
    await migrateLegacyStewardFixtures(client);
    await client.query("insert into private.chapter_access_policies(chapter_id,steward_grievances) values($1,true) on conflict (chapter_id) do update set steward_grievances=true", [chapter]);
    await client.query("create or replace function private.organization_feature_enabled(p_organization_id uuid, p_key text) returns boolean language sql stable security definer set search_path = '' as $f$ select true $f$");
    await client.query("create or replace function private.pay_and_proof_log_enabled() returns boolean language sql stable security definer set search_path = '' as $f$ select true $f$");
    for (const [n, kind] of KINDS.entries()) {
      cases[kind] = randomUUID();
      await client.query(
        `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,coordinator_user_id,step,status,is_restricted,restriction_reason,restricted_at,restricted_by)
         values($1,$2,$3,'A fictional case','Discipline',$4,$5,$6,$7,'Step 2','active',$8,case when $8 then 'Proof restriction' end,case when $8 then now() end,case when $8 then $7::uuid end)`,
        [cases[kind], people.owner.id, `CASE-ID-${n}`, org, chapter, people.steward.id, people.coordinator.id, kind === "restricted"]);
    }
    await client.query("insert into private.case_identity_privacy(case_id) values($1)", [cases.hidden]);
    // The report's writer and chapter come from the signed-in member.
    await claim(people.owner);
    for (const kind of [...KINDS, "none"]) {
      reports[kind] = (await client.query("insert into public.member_intake_reports(chapter_id,reporter_id,category,title,details,status,case_id) values($1,$2,'safety','A title',$3,'in_progress',$4) returning id",
        [chapter, people.owner.id, `Details ${kind}`, cases[kind] ?? null])).rows[0].id;
      entries[kind] = (await client.query("insert into public.member_evidence_log_entries(organization_id,chapter_id,user_id,entry_kind,occurred_at,time_zone,title,notes,shared_with_steward,shared_at,attached_case_id,attached_at) values($1,$2,$3,'incident',now(),'America/New_York','T',$4,true,now(),$5::uuid,case when $5::uuid is not null then now() end) returning id",
        [org, chapter, people.owner.id, `Notes ${kind}`, cases[kind] ?? null])).rows[0].id;
      const file = randomUUID();
      await client.query("insert into public.member_evidence_log_files(id,entry_id,organization_id,user_id,bucket_id,object_name,filename,mime_type,size_bytes,confirmed_at) values($1,$2,$3,$4,'case-files',$5,'proof.pdf','application/pdf',10,now())",
        [file, entries[kind], org, people.owner.id, `evidence-log/${people.owner.id}/${entries[kind]}/${file}.pdf`]);
    }
  return { client, org, chapter, people, cases, reports, entries, claim, ask, value, named, opens, linked, shared };
}
