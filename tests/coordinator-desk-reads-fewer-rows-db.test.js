// @vitest-environment node
//
// PERF-UNIONGROUND-COORDINATOR-DESK-SERVER-READS-TAKE-FOUR-SECONDS-20261125 (#10112)
//
// 20261125130600 makes two Coordinator desk reads do less access work without
// changing who can read which case:
// 1. public.list_coordinator_cases states its tenant bound as two disjoint
//    UNION ALL branches (own chapter; grant branch minus own chapter) instead
//    of one OR, so the own-chapter equalities bound the scan below the
//    member_cases policies. The live half compares the old OR form and the
//    new function row for row, as the same caller, over every focus and a
//    keyset walk, on a world with the caller's chapter, a sibling chapter, a
//    foreign organization, a restricted case, a granted case outside the
//    chapter and a granted case inside it.
// 2. public.get_case_queue_next_actions drops a second, implied
//    private.casework_staff_can_read(c.id) call; the live half checks the
//    items against the cases the caller can read.
// Fictional organizations and people only; one transaction, rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const SLUG = "coordinator_desk_reads_check_access_on_fewer_rows";
const squash = (text) => text.replace(/\s+/g, " ").trim();
const sql = stripComments(loadMigrationSql(SLUG));
const queue = squash(fnBody(sql, "public.list_coordinator_cases"));
const nextActions = squash(fnBody(sql, "public.get_case_queue_next_actions"));
const predecessorQueue = squash(fnBody(stripComments(loadMigrationSql("case_deadline_time_zones")), "public.list_coordinator_cases"));
const predecessorNext = squash(fnBody(stripComments(loadMigrationSql("next_actions_deadline_item_says_no_evidence")), "public.get_case_queue_next_actions"));
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const entry = (sig) => contract.functions.find((row) => row.sig === sig);

const OWN = "c.organization_id = (select private.current_member_organization()) and c.chapter_id = (select private.current_member_chapter())";
const GRANT_IDS = "c.id = any(array( select g.case_id from public.casework_access_grants g where g.grantee_user_id = (select auth.uid()) and g.revoked_at is null ))";
const GRANT_CHECKS = "public.staff_can_see_user(c.user_id, 'coordinator') and private.casework_staff_can_access(c.id)";

describe("coordinator desk reads migration (#10112)", () => {
  it("sorts after the newest earlier stamp and runs in one bounded transaction behind exact predecessor guards", () => {
    const name = findMigrationName(SLUG);
    expect(name > "20261125114501").toBe(true);
    const statements = sql.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
    expect(statements.trimStart().startsWith("begin;")).toBe(true);
    expect(statements.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    expect(sql).toContain("is distinct from '5ff723e9a32af0de16c26e3bc5c8bf79'");
    expect(sql).toContain("is distinct from 'de658fb2a9c9d3bd92b3a70889ccd2ec'");
    expect([...sql.matchAll(/create or replace function ([a-z_.]+)\(/giu)].map((match) => match[1].toLowerCase()))
      .toEqual(["public.list_coordinator_cases", "public.get_case_queue_next_actions"]);
    // No policy, grant or revoke moves; each function keeps its own security
    // (the pager stays invoker, next actions stays definer, as on Main).
    expect(sql).not.toMatch(/\b(create|drop|alter) policy\b|^\s*grant\b|^\s*revoke\b/imu);
    expect(nextActions.toLowerCase()).toContain("stable security definer");
    expect(queue.toLowerCase()).not.toContain("security definer");
  });

  it("states the queue's tenant bound as the own-chapter branch and the grant branch minus the own chapter, with one order and limit", () => {
    const own = `where c.status = 'active' and c.organization_id is not null and c.chapter_id is not null and ${OWN} and (p_focus <> 'due'`;
    const grant = `where c.status = 'active' and c.organization_id is not null and c.chapter_id is not null and ${GRANT_IDS} and ${GRANT_CHECKS} and (${OWN}) is not true and (p_focus <> 'due'`;
    expect(queue).toContain(own);
    expect(queue).toContain(grant);
    expect(queue.indexOf(own)).toBeLessThan(queue.indexOf("union all"));
    expect(queue.indexOf("union all")).toBeLessThan(queue.indexOf(grant));
    expect(queue.split("union all")).toHaveLength(2);
    expect(queue).toMatch(/\) c order by c\.deadline asc nulls last, c\.id asc limit page_limit; end;/u);
    // Everything before the query, and the focus and keyset predicates in each
    // branch, are the predecessor's text.
    const head = (text) => text.slice(0, text.indexOf("return query"));
    expect(head(queue)).toBe(head(predecessorQueue));
    const filters = predecessorQueue.slice(predecessorQueue.indexOf("and (p_focus <> 'due'"), predecessorQueue.indexOf(" order by c.deadline"));
    expect(queue.split(filters)).toHaveLength(3);
    expect(queue).not.toContain("security definer");
  });

  it("removes only the implied second read check from next actions", () => {
    const removed = " and private.casework_staff_can_read(c.id) ),";
    expect(predecessorNext).toContain(`and (hat <> 'steward' or c.steward_user_id = caller)${removed}`);
    expect(nextActions).toBe(predecessorNext.replace(removed, " ),"));
    expect(nextActions).toContain("where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) c");
    expect(nextActions).toContain("where c.organization_id = org and c.status = 'active' and c.user_id <> caller");
  });

  it("updates both database contract entries", () => {
    const pager = entry("public.list_coordinator_cases(p_focus text, p_after_deadline date, p_after_id uuid, p_limit integer)");
    expect(pager.note).toContain("#10112");
    expect(pager.bodyContains).toContain(") is not true");
    expect(pager.bodyContains).toContain("union all");
    const next = entry("public.get_case_queue_next_actions(p_selected_hat text, p_limit integer)");
    expect(next.note).toContain("#10112");
    expect(next.bodyForbids).toContain("and private.casework_staff_can_read(c.id)");
  });
});

// The old OR form, verbatim from 20261123104000, as an ordinary invoker query.
const OR_FORM = `
  select c.id
  from public.member_cases c
  where c.status = 'active'
    and c.organization_id is not null
    and c.chapter_id is not null
    and (
      (c.organization_id = (select private.current_member_organization())
        and c.chapter_id = (select private.current_member_chapter()))
      or (
        c.id in (
          select g.case_id
          from public.casework_access_grants g
          where g.grantee_user_id = (select auth.uid())
            and g.revoked_at is null
        )
        and public.staff_can_see_user(c.user_id, 'coordinator')
        and private.casework_staff_can_access(c.id)
      )
    )
    and ($1 <> 'due' or (c.deadline is not null
      and c.deadline between (pg_catalog.now() at time zone c.time_zone)::date and (pg_catalog.now() at time zone c.time_zone)::date + 6))
    and ($1 <> 'arbitration' or (c.step ~* 'arb' or c.step = 'Step 4'))
    and (
      $3::uuid is null
      or ($2::date is not null and (
        c.deadline > $2::date
        or (c.deadline = $2::date and c.id > $3::uuid)
        or c.deadline is null))
      or ($2::date is null and c.deadline is null and c.id > $3::uuid)
    )
  order by c.deadline asc nulls last, c.id asc
  limit least(greatest(coalesce($4::integer, 200), 1), 200)`;

// The shipped union form, taken from this migration's own body so the test
// cannot drift from it: its query with the parameters as $1-$4.
const rawQueue = fnBody(sql, "public.list_coordinator_cases");
const UNION_FORM = rawQueue
  .slice(rawQueue.indexOf("return query") + "return query".length, rawQueue.indexOf("limit page_limit;"))
  .replaceAll("p_focus", "$1::text")
  .replaceAll("p_after_deadline", "$2::date")
  .replaceAll("p_after_id", "$3::uuid")
  .replace(/^\s*select c\.\*/u, "select c.id")
  + "limit least(greatest(coalesce($4::integer, 200), 1), 200)";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the coordinator desk reads return the same cases with fewer access checks", () => {
  let client;
  const id = Object.fromEntries([
    "member", "memberSession", "coordinator", "coordinatorSession", "plain", "plainSession",
    "drifter", "drifterSession", "orgA", "orgB",
  ].map((key) => [key, randomUUID()]));
  const own = `fewer-own-${id.orgA}`;
  const sibling = `fewer-sibling-${id.orgA}`;
  const foreign = `fewer-foreign-${id.orgB}`;
  const cases = {};

  const act = async (actor, session) => {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ role: "authenticated", sub: actor, session_id: session, aal: "aal2" }),
    ]);
    await client.query("set local role authenticated");
  };
  const ids = (rows) => rows.map((row) => row.id);
  const pager = async (focus, after, afterId, limit) => ids((await client.query(
    "select id from public.list_coordinator_cases($1, $2, $3, $4)", [focus, after, afterId, limit])).rows);
  const orForm = async (focus, after, afterId, limit) => ids((await client.query(OR_FORM, [focus, after, afterId, limit])).rows);
  const unionForm = async (focus, after, afterId, limit) => ids((await client.query(UNION_FORM, [focus, after, afterId, limit])).rows);
  const helperCalls = async (name) => Number((await client.query(
    "select coalesce(sum(calls), 0) as calls from pg_catalog.pg_stat_xact_user_functions where schemaname || '.' || funcname = $1", [name])).rows[0].calls);

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "coordinator-desk-reads-fewer-rows-proof",
    });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '60s'");
    await client.query("set local lock_timeout = '15s'");
    await client.query("set local track_functions = 'all'");

    for (const [user, session] of [[id.member, id.memberSession], [id.coordinator, id.coordinatorSession], [id.plain, id.plainSession], [id.drifter, id.drifterSession]]) {
      await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, `${user}@example.invalid`]);
      await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
      await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic desk factor','totp','verified',now(),now())", [randomUUID(), user]);
    }
    for (const [org, chapters, order] of [[id.orgA, [own, sibling], 9931], [id.orgB, [foreign], 9933]]) {
      await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [org, `fewer-${org}`, id.coordinator]);
      await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [org]);
      for (const [index, chapter] of chapters.entries()) {
        await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,$3)", [chapter, org, order + index]);
      }
    }
    // The member belongs to both organizations and all three chapters.
    for (const org of [id.orgA, id.orgB]) {
      await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id.member]);
    }
    for (const chapter of [own, sibling, foreign]) {
      await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id.member, chapter]);
    }
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id.member, own]);
    // Two coordinators of organization A working in the own chapter: one holds
    // the grants below, the other none. An organization-wide coordinator grant
    // lets the policies admit sibling-chapter cases, so only the tenant bound
    // keeps them off the queue.
    for (const user of [id.coordinator, id.plain, id.drifter]) {
      await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [id.orgA, user]);
      for (const chapter of [own, sibling]) {
        await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
      }
      await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, own]);
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'coordinator',$2)", [id.orgA, user]);
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'coordinator',$2) on conflict do nothing", [user, own]);
    }

    const add = async (key, { chapter, org, step = "Step 2", restricted = false, status = "active", deadline = "current_date + 30", coordinator = null }) => {
      cases[key] = randomUUID();
      // A case takes its chapter from the member's profile when it is opened.
      await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id.member, chapter]);
      await client.query(
        `insert into public.member_cases(
           id,user_id,reference,title,case_type,organization_id,chapter_id,coordinator_user_id,
           step,articles,status,deadline,is_restricted,restriction_reason,restricted_at,restricted_by)
         values($1,$2,$3,$3,'other',$4,$5,$6,$7,'Article 7',$8,${deadline},$9,$10,$11,$12)`,
        [cases[key], id.member, `CASE-FEWER-${key.toUpperCase()}`, org, chapter, coordinator, step, status, restricted,
          restricted ? "sensitive witness statements" : null, restricted ? new Date() : null, restricted ? id.coordinator : null],
      );
    };
    await add("ownOpen", { chapter: own, org: id.orgA, deadline: "current_date + 2" });
    await add("ownArbitration", { chapter: own, org: id.orgA, step: "Arbitration", deadline: "current_date + 40" });
    await add("ownNoDeadline", { chapter: own, org: id.orgA, deadline: "null" });
    await add("ownSameDeadline", { chapter: own, org: id.orgA, deadline: "current_date + 2" });
    await add("ownRestricted", { chapter: own, org: id.orgA, restricted: true, deadline: "current_date + 3" });
    await add("ownRestrictedAssigned", { chapter: own, org: id.orgA, restricted: true, coordinator: id.coordinator, deadline: "current_date + 4" });
    await add("ownResolved", { chapter: own, org: id.orgA, status: "resolved" });
    await add("ownGranted", { chapter: own, org: id.orgA, deadline: "current_date + 5" });
    await add("siblingOpen", { chapter: sibling, org: id.orgA, deadline: "current_date + 1" });
    await add("siblingGranted", { chapter: sibling, org: id.orgA, deadline: "current_date + 6" });
    await add("siblingGrantedRestricted", { chapter: sibling, org: id.orgA, restricted: true, deadline: "current_date + 7" });
    await add("foreignOpen", { chapter: foreign, org: id.orgB, deadline: "current_date + 1" });
    await add("foreignGranted", { chapter: foreign, org: id.orgB, deadline: "current_date + 2" });
    await add("siblingRevoked", { chapter: sibling, org: id.orgA, deadline: "current_date + 8" });
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id.member, own]);

    // Grants are written directly (the RPC's own checks are not under test):
    // one inside the own chapter, two in the sibling chapter, one abroad.
    for (const key of ["ownGranted", "siblingGranted", "siblingGrantedRestricted", "foreignGranted"]) {
      await client.query(
        `insert into public.casework_access_grants(case_id, organization_id, chapter_id, grantee_user_id, granted_by, reason)
         select c.id, c.organization_id, c.chapter_id, $2, $2, 'Covering this case for the proof' from public.member_cases c where c.id = $1`,
        [cases[key], id.coordinator]);
    }
    // A grant that was revoked, and grants to a coordinator whose profile has
    // no chapter (so the own-chapter arm is null for them, never true).
    await client.query(
      `insert into public.casework_access_grants(case_id, organization_id, chapter_id, grantee_user_id, granted_by, reason)
       select c.id, c.organization_id, c.chapter_id, $2, $2, 'Covering this case for the proof' from public.member_cases c where c.id = $1`,
      [cases.siblingRevoked, id.coordinator]);
    await client.query("update public.casework_access_grants set revoked_at = now(), revoked_by = $2 where case_id = $1 and grantee_user_id = $2",
      [cases.siblingRevoked, id.coordinator]);
    for (const key of ["ownOpen", "siblingGranted"]) {
      await client.query(
        `insert into public.casework_access_grants(case_id, organization_id, chapter_id, grantee_user_id, granted_by, reason)
         select c.id, c.organization_id, c.chapter_id, $2, $3, 'Covering this case for the proof' from public.member_cases c where c.id = $1`,
        [cases[key], id.drifter, id.coordinator]);
    }
    await client.query("update public.member_profiles set chapter_id = null where id = $1", [id.drifter]);
    await migrateLegacyStewardFixtures(client);
  }, 120000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("returns exactly the OR form's rows, in its order, for every focus, both coordinators and a keyset walk", async () => {
    for (const [actor, session] of [[id.coordinator, id.coordinatorSession], [id.plain, id.plainSession]]) {
      await act(actor, session);
      for (const focus of ["all", "due", "arbitration"]) {
        const expected = await orForm(focus, null, null, 200);
        expect(await pager(focus, null, null, 200), `${focus} as ${actor === id.coordinator ? "grantee" : "plain"}`).toEqual(expected);
        expect(await unionForm(focus, null, null, 200), `union form, ${focus}`).toEqual(expected);
      }
      // Walk the whole queue two rows at a time, through equal deadlines and
      // the null-deadline tail, and compare each page.
      let after = null;
      let afterId = null;
      for (let page = 0; page < 20; page += 1) {
        const next = await pager("all", after, afterId, 2);
        expect(next).toEqual(await orForm("all", after, afterId, 2));
        expect(await unionForm("all", after, afterId, 2)).toEqual(next);
        if (next.length < 2) break;
        const last = (await client.query("select deadline::text from public.member_cases where id = $1", [next.at(-1)])).rows[0];
        after = last.deadline;
        afterId = next.at(-1);
      }
    }
  });

  it("gives a coordinator with no profile chapter the same rows in both forms, and the same refusal", async () => {
    await act(id.drifter, id.drifterSession);
    for (const focus of ["all", "due", "arbitration"]) {
      expect(await unionForm(focus, null, null, 200), focus).toEqual(await orForm(focus, null, null, 200));
    }
    // The role check before the query (unchanged text) refuses them, as on Main.
    await client.query("savepoint drifter_call");
    await expect(client.query("select id from public.list_coordinator_cases('all', null, null, 200)")).rejects.toMatchObject({ code: "42501" });
    await client.query("rollback to savepoint drifter_call");
  });

  it("leaves a revoked grant out of both forms", async () => {
    await act(id.coordinator, id.coordinatorSession);
    expect(await pager("all", null, null, 200)).not.toContain(cases.siblingRevoked);
    expect(await orForm("all", null, null, 200)).not.toContain(cases.siblingRevoked);
  });

  it("lists the own chapter's readable cases and the granted cases the grant branch admits, each once, and nothing else", async () => {
    await act(id.coordinator, id.coordinatorSession);
    const listed = await pager("all", null, null, 200);
    const mine = Object.fromEntries(Object.entries(cases).map(([key, value]) => [key, listed.filter((row) => row === value).length]));
    expect(mine.ownOpen).toBe(1);
    expect(mine.ownGranted).toBe(1);
    expect(mine.ownRestrictedAssigned).toBe(1);
    expect(mine.ownRestricted).toBe(0);
    expect(mine.ownResolved).toBe(0);
    expect(mine.siblingOpen).toBe(0);
    expect(mine.foreignOpen).toBe(0);
    expect(mine.siblingGranted).toBe(1);
    await act(id.plain, id.plainSession);
    const plain = await pager("all", null, null, 200);
    for (const key of ["siblingGranted", "siblingGrantedRestricted", "foreignGranted", "ownRestricted", "ownRestrictedAssigned"]) {
      expect(plain, key).not.toContain(cases[key]);
    }
    expect(plain).toContain(cases.ownOpen);
  });

  it("runs the case-read policy on fewer rows than the OR form", async () => {
    await act(id.coordinator, id.coordinatorSession);
    await client.query("reset role");
    const before = await helperCalls("private.chapter_case_readable");
    await act(id.coordinator, id.coordinatorSession);
    await pager("all", null, null, 200);
    await client.query("reset role");
    const middle = await helperCalls("private.chapter_case_readable");
    await act(id.coordinator, id.coordinatorSession);
    await orForm("all", null, null, 200);
    await client.query("reset role");
    const after = await helperCalls("private.chapter_case_readable");
    const ownActive = Number((await client.query(
      "select count(*) as n from public.member_cases where chapter_id = $1 and status = 'active'", [own])).rows[0].n);
    const allActive = Number((await client.query(
      "select count(*) as n from public.member_cases where status = 'active' and organization_id is not null and chapter_id is not null")).rows[0].n);
    // The new form checks the own chapter's active cases and the four granted
    // ones at most (the revoked grant is not in the array); the OR form checks
    // every active case.
    expect(middle - before).toBeLessThanOrEqual(ownActive + 4);
    expect(after - middle).toBeGreaterThanOrEqual(allActive);
    expect(middle - before).toBeLessThan(after - middle);
  });

  it("raises next actions only for cases the coordinator can read, with one read check per case", async () => {
    await client.query("reset role");
    await client.query(
      "insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, 'features.casework.next_action_queue', 'true'::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value",
      [id.orgA]);
    const before = await helperCalls("private.casework_staff_can_read");
    await act(id.coordinator, id.coordinatorSession);
    const result = (await client.query("select public.get_case_queue_next_actions('coordinator', 100) as value")).rows[0].value;
    await client.query("reset role");
    const calls = (await helperCalls("private.casework_staff_can_read")) - before;
    const orgActive = Number((await client.query(
      "select count(*) as n from public.member_cases where organization_id = $1 and status = 'active' and user_id <> $2", [id.orgA, id.coordinator])).rows[0].n);
    // The queue really ran: enabled, and the own chapter's unassigned open case
    // raises its missing-owner item for the Coordinator hat.
    expect(result.enabled).toBe(true);
    expect(result.items.some((item) => item.kind === "missing_owner" && item.caseId === cases.ownOpen)).toBe(true);
    // One check per candidate case (it was two before #10112).
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(orgActive);
    await act(id.coordinator, id.coordinatorSession);
    const readable = new Set(ids((await client.query("select id from public.member_cases")).rows));
    await client.query("reset role");
    for (const item of result.items) {
      expect(readable.has(item.caseId), `${item.kind} for ${item.caseId}`).toBe(true);
    }
  });
});
