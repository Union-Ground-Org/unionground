// @vitest-environment node
//
// Tooling ledger 990 (review of #12107): the phone Case queue walks
// public.list_coordinator_cases page by page, and that function resolves the
// caller's selected chapter again on every page. A selection that moves to
// another chapter and back during the walk passes the client's checks before
// and after it, while a middle page comes from the other chapter.
//
// public.list_coordinator_cases_in_chapter (20261208111000) takes the chapter
// the client expects and refuses a page when the selection is any other one.
// The offline half pins the migration and the database contract; the live half
// proves the page equals the four-argument page, and that a moved selection,
// a missing chapter and a signed-out caller are refused.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const SLUG = "case_queue_page_in_chapter";
const sql = stripComments(loadMigrationSql(SLUG));
const squash = (text) => text.replace(/\s+/g, " ").trim();
const SIG = "public.list_coordinator_cases_in_chapter(p_chapter_id text, p_focus text, p_after_deadline date, p_after_id uuid, p_limit integer)";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("the Case queue page in one chapter: migration", () => {
  const body = squash(fnBody(sql, "public.list_coordinator_cases_in_chapter"));

  it("sorts after the four-argument pager it wraps", () => {
    expect(findMigrationName(SLUG) > findMigrationName("coordinator_desk_reads_check_access_on_fewer_rows")).toBe(true);
  });

  it("reads the selection and the page in one snapshot, as the same invoker, without new access", () => {
    expect(squash(sql)).toContain("returns setof public.member_cases language plpgsql stable security invoker set search_path to ''");
    expect(body).not.toMatch(/security definer|volatile/i);
    expect(body).toContain("if p_chapter_id is distinct from (select private.current_member_chapter()) then");
    expect(body).toContain("return query select * from public.list_coordinator_cases(p_focus, p_after_deadline, p_after_id, p_limit);");
  });

  it("names its refusals", () => {
    expect(body).toContain("raise exception 'chapter required' using errcode = '22023';");
    expect(body).toContain("raise exception 'chapter selection changed' using errcode = '55000', hint = 'chapter-selection-changed';");
  });

  it("grants execute to signed-in members only and keeps the four-argument pager", () => {
    const text = squash(sql);
    expect(text).toContain("revoke all on function public.list_coordinator_cases_in_chapter(text, text, date, uuid, integer) from public, anon, authenticated, service_role;");
    expect(text).toContain("grant execute on function public.list_coordinator_cases_in_chapter(text, text, date, uuid, integer) to authenticated;");
    expect(text).not.toMatch(/drop function|create or replace function public\.list_coordinator_cases\(/i);
  });

  it("has its database contract entry", () => {
    const entry = contract.functions.find((candidate) => candidate?.sig === SIG);
    expect(entry).toBeTruthy();
    expect(entry.secdef).toBe(false);
    expect(entry.exec).toBe("authenticated");
    expect(entry.bodyContains).toContain("p_chapter_id is distinct from (select private.current_member_chapter())");
    expect(entry.bodyMd5).toMatch(/^[0-9a-f]{32}$/);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the Case queue page in one chapter: live", () => {
  let client;
  const id = Object.fromEntries(["coordinator", "session", "member", "org", "homeCase", "otherCase"].map((key) => [key, randomUUID()]));
  const home = `cqp-home-${id.org}`;
  const other = `cqp-other-${id.org}`;

  const act = async () => {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ role: "authenticated", sub: id.coordinator, session_id: id.session, aal: "aal2" }),
    ]);
    await client.query("set local role authenticated");
  };
  const select = async (chapter) => {
    await client.query("reset role");
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id.coordinator, chapter]);
    await act();
  };
  const ids = async (text, params = []) => (await client.query(text, params)).rows.map((row) => row.id);
  const refusal = async (text, params = []) => {
    await client.query("savepoint refusal");
    try {
      await client.query(text, params);
      return null;
    } catch (error) {
      return { code: error.code, message: error.message, hint: error.hint ?? null };
    } finally {
      await client.query("rollback to savepoint refusal");
    }
  };

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "case-queue-page-in-chapter-proof",
    });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '60s'");
    await client.query("set local lock_timeout = '15s'");

    for (const user of [id.coordinator, id.member]) {
      await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, `${user}@example.invalid`]);
    }
    await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [id.session, id.coordinator]);
    await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic queue factor','totp','verified',now(),now())", [randomUUID(), id.coordinator]);
    await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [id.org, `cqp-${id.org}`, id.coordinator]);
    await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [id.org]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [id.org, id.coordinator]);
    await client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'coordinator',$2)", [id.org, id.coordinator]);
    for (const [chapter, order] of [[home, 9931], [other, 9932]]) {
      await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,$3)", [chapter, id.org, order]);
      await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id.coordinator, chapter]);
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'coordinator',$2) on conflict do nothing", [id.coordinator, chapter]);
      await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id.member, chapter]);
    }
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [id.org, id.member]);
    // A case is opened in its owner's current chapter.
    for (const [caseId, chapter, reference] of [[id.homeCase, home, "CQP-HOME"], [id.otherCase, other, "CQP-OTHER"]]) {
      await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id.member, chapter]);
      await client.query(
        `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,coordinator_user_id,step,status,deadline)
         values($1,$2,$3,$3,'other',$4,$5,$6,'Step 1','active',current_date + 2)`,
        [caseId, id.member, reference, id.org, chapter, id.coordinator],
      );
    }
    await migrateLegacyStewardFixtures(client);
    await select(home);
  }, 120000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("returns exactly the four-argument page for the selected chapter", async () => {
    await select(home);
    const page = await ids("select id from public.list_coordinator_cases_in_chapter($1,'all',null,null,200)", [home]);
    expect(page).toEqual(await ids("select id from public.list_coordinator_cases('all',null,null,200)"));
    expect(page).toEqual([id.homeCase]);
  });

  it("refuses a page once the selection is another chapter, and serves that chapter's own page", async () => {
    await select(other);
    expect(await refusal("select id from public.list_coordinator_cases_in_chapter($1,'all',null,null,200)", [home]))
      .toEqual({ code: "55000", message: "chapter selection changed", hint: "chapter-selection-changed" });
    expect(await ids("select id from public.list_coordinator_cases_in_chapter($1,'all',null,null,200)", [other])).toEqual([id.otherCase]);
    await select(home);
    expect(await ids("select id from public.list_coordinator_cases_in_chapter($1,'all',null,null,200)", [home])).toEqual([id.homeCase]);
  });

  it("refuses a missing or blank chapter", async () => {
    await select(home);
    for (const chapter of [null, "  "]) {
      expect(await refusal("select id from public.list_coordinator_cases_in_chapter($1,'all',null,null,200)", [chapter]))
        .toEqual({ code: "22023", message: "chapter required", hint: null });
    }
  });

  it("cannot be called signed out", async () => {
    await client.query("reset role");
    await client.query("set local role anon");
    const refused = await refusal("select id from public.list_coordinator_cases_in_chapter($1,'all',null,null,200)", [home]);
    expect(refused?.code).toBe("42501");
    await client.query("reset role");
  });
});
