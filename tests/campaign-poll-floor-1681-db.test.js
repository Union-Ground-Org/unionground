// @vitest-environment node
//
// Ledger 1681 (HELD standalone server draft): campaign-poll floor waiver,
// disclosure-aware response writer, open-only creator restore, scoped
// capability/audit checks, #14317 anonymity_floor parity, #14394 optional
// Spanish parity, and multi-session concurrency/race proofs.
import { serviceUpdateSection } from "./helpers/service-update-section.js";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const batch = loadMigrationSql("task_history_and_service_updates_part2");
const rollbackBatch = readFileSync(new URL("../supabase/rollback/20261216120200_task_history_and_service_updates_part2.sql", import.meta.url), "utf8");
const forwardSql = serviceUpdateSection(batch, "campaign_poll_floor_1681");
const rollbackSql = serviceUpdateSection(rollbackBatch, "campaign_poll_floor_1681");
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

const OPTIONS = JSON.stringify([
  { labelEn: "Yes option", labelEs: "Opción sí" },
  { labelEn: "No option", labelEs: "Opción no" },
]);

const definitionOf = (source, name) => {
  const start = source.search(new RegExp(`create or replace function ${name.replace(".", "\\.")}\\(`, "i"));
  if (start < 0) return null;
  const end = source.indexOf("$function$;", start);
  return source.slice(start, end + "$function$".length) + "\n";
};

describe("ledger 1681 campaign poll floor (static)", () => {
  it("wraps both forward and rollback SQL as single atomic transactions with timeouts", () => {
    expect(sourceTransactionProblem(batch)).toBeNull();
    expect(sourceTransactionProblem(rollbackBatch)).toBeNull();
    expect(forwardSql).toContain("set local lock_timeout = '5s';");
    expect(forwardSql).toContain("set local statement_timeout = '60s';");
    expect(rollbackSql).toContain("set local lock_timeout = '5s';");
    expect(rollbackSql).toContain("set local statement_timeout = '60s';");
  });

  it("pins all nine reviewed predecessors including #14394 and #14317 before mutating", () => {
    const code = stripComments(forwardSql);
    const pinsPos = code.indexOf("$pins$");
    const alterPos = code.indexOf("alter table public.member_surveys");
    expect(pinsPos).toBeGreaterThan(-1);
    expect(pinsPos).toBeLessThan(alterPos);
    for (const [sig, digest] of [
      ["public.save_vote_campaign_draft(text,text,text,text,text,timestamptz,integer,text,text,jsonb)", "c55f59219813a1f01c90666ca7610dae"],
      ["private.campaign_pulse_result_options(text)", "dc80dfc51378c4d56aafc52531a30ab3"],
      ["public.get_campaign_pulse_tally(text)", "10317a7b34ce1dc5f377dfe48ee5cfb3"],
      ["private.get_member_campaign_pulse_results(timestamptz,text,text[])", "8e5b93fd05b3d047794098e7dbc64b6d"],
      ["private.organization_survey_floor(public.organization_surveys)", "226566e2644491661536722e48f19c33"],
      ["public.get_staff_vote_campaigns(text,integer,jsonb)", "f3ce13751cb9fc365b322b65fcee7e7c"],
      ["public.get_member_home_bootstrap(timestamptz,text[])", "b43b37e67a363fb8de736f2a4aaaa1fc"],
      ["public.publish_campaign_pulse_results(text)", "4d1c96d370b85b09b4db30f04ed63fa3"],
      ["public.submit_survey_response(text,text)", "e032dceba727a79835e67f8bec83551d"],
    ]) {
      expect(code, sig).toContain(`('${sig}','${digest}')`);
    }
  });

  it("keeps authoring and restore RPCs held without application EXECUTE grants", () => {
    const code = stripComments(forwardSql);
    const bySig = Object.fromEntries(contract.functions.map((f) => [f.sig, f]));
    for (const sig of [
      "private.guard_campaign_pulse_floor()",
      "private.write_campaign_pulse_response(p_survey_id text, p_option_id text, p_disclosed_floor integer)",
      "public.set_campaign_pulse_floor_waiver(p_survey_id text, p_waived boolean, p_floor integer)",
      "public.restore_campaign_pulse_default(p_survey_id text)",
      "public.save_campaign_pulse_draft_with_floor(p_campaign_id text, p_scope text, p_title_en text, p_title_es text, p_closes_at timestamp with time zone, p_body_en text, p_body_es text, p_options jsonb, p_expected_floor integer, p_floor integer, p_waived boolean)",
    ]) {
      expect(bySig[sig], sig).toBeDefined();
      expect(bySig[sig].exec, sig).toBe("");
    }
    expect(code).not.toMatch(/grant execute on function public\.(set_campaign_pulse_floor_waiver|restore_campaign_pulse_default|save_campaign_pulse_draft_with_floor)/i);
    expect(bySig["public.submit_disclosed_campaign_pulse_response(p_survey_id text, p_option_id text, p_disclosed_floor integer)"].exec).toBe("authenticated");
  });

  it("pins #14317 anonymity_floor, scoped capability, audit metadata and rollback objects", () => {
    const bySig = Object.fromEntries(contract.functions.map((f) => [f.sig, f]));
    const opts = bySig["private.campaign_pulse_result_options(p_survey_id text)"];
    expect(opts.volatility).toBe("v");
    expect(opts.bodyContains).toContain("private.organization_limit(s.organization_id, 'limits.analytics.anonymity_floor')");

    const registry = bySig["public.get_staff_vote_campaigns(p_state text, p_limit integer, p_cursor jsonb)"];
    const staffDef = definitionOf(forwardSql, "public.get_staff_vote_campaigns");
    expect(registry.bodyMd5).toBe(createHash("md5").update(staffDef).digest("hex"));
    expect(registry.bodyContains).toEqual(expect.arrayContaining([
      "'canRestorePollFloor', (",
      "'canSetPollFloor', exists (",
    ]));

    const restore = bySig["public.restore_campaign_pulse_default(p_survey_id text)"];
    expect(restore.bodyContains).toContain("'operation','restore_campaign_pulse_default'");

    const colGrant = contract.columnGrants.find((g) => g.table === "public.member_surveys" && g.role === "authenticated" && g.privilege === "SELECT");
    expect(colGrant.columns.split(",")).toContain("privacy_min_responses");
    expect(colGrant.denied).toEqual(expect.arrayContaining(["created_by", "floor_waived_at"]));

    for (const needle of [
      "drop function if exists public.submit_disclosed_campaign_pulse_response",
      "drop function if exists private.write_campaign_pulse_response",
      "drop function if exists public.save_campaign_pulse_draft_with_floor",
      "drop function if exists public.restore_campaign_pulse_default",
      "drop function if exists public.set_campaign_pulse_floor_waiver",
      "drop trigger if exists campaign_pulse_floor_guard on public.member_surveys",
      "drop function if exists private.guard_campaign_pulse_floor()",
      "drop constraint if exists campaign_pulse_floor_valid",
      "drop column if exists floor_waived_at",
      "drop column if exists privacy_min_responses",
    ]) {
      expect(rollbackSql, needle).toContain(needle);
    }
  });
});

let savepointSeq = 0;

async function asUser(client, user, session, statement, values = [], aal = "aal2") {
  await client.query("reset role");
  await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
    sub: user,
    role: "authenticated",
    session_id: session,
    aal,
  })]);
  await client.query("set local role authenticated");
  const savepoint = `poll_floor_${++savepointSeq}`;
  await client.query(`savepoint ${savepoint}`);
  try {
    const result = await client.query(statement, values);
    await client.query(`release savepoint ${savepoint}`);
    return result;
  } catch (error) {
    await client.query(`rollback to savepoint ${savepoint}`);
    await client.query(`release savepoint ${savepoint}`);
    throw error;
  } finally {
    await client.query("reset role");
  }
}

async function asPostgres(client, statement, values = []) {
  const savepoint = `poll_floor_${++savepointSeq}`;
  await client.query(`savepoint ${savepoint}`);
  try {
    const result = await client.query(statement, values);
    await client.query(`release savepoint ${savepoint}`);
    return result;
  } catch (error) {
    await client.query(`rollback to savepoint ${savepoint}`);
    await client.query(`release savepoint ${savepoint}`);
    throw error;
  }
}

async function privileged(client, who, statement, values = [], aal = "aal2") {
  await client.query("reset role");
  await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
    sub: who[0],
    session_id: who[1],
    role: "authenticated",
    aal,
  })]);
  return (await asPostgres(client, statement, values)).rows[0]?.v;
}

async function seedPerson(client, { user, email, org, chapter, session }) {
  await client.query("insert into auth.users(id,email) values($1,$2)", [user, email]);
  await client.query(
    "insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())",
    [session, user],
  );
  await client.query(
    `insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at)
     values(gen_random_uuid(),$1,'poll-floor-totp','totp','verified',now(),now())`,
    [user],
  );
  await client.query(
    "insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')",
    [org, user],
  );
  await client.query(
    "insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')",
    [user, chapter],
  );
  await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
}

async function seedTenant(client, label, order) {
  const tenant = {
    org: randomUUID(),
    admin: randomUUID(),
    member: randomUUID(),
    adminSession: randomUUID(),
    memberSession: randomUUID(),
  };
  tenant.chapter = `poll-floor-${label}-${tenant.org.slice(0, 8)}`;
  await client.query("insert into public.organizations(id,slug,name) values($1,$2,$2)", [tenant.org, tenant.chapter]);
  await client.query(
    "insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,$3)",
    [tenant.chapter, tenant.org, order],
  );
  await seedPerson(client, {
    user: tenant.admin, email: `poll-floor-admin-${label}-${tenant.org.slice(0, 6)}@example.invalid`,
    org: tenant.org, chapter: tenant.chapter, session: tenant.adminSession,
  });
  await seedPerson(client, {
    user: tenant.member, email: `poll-floor-member-${label}-${tenant.org.slice(0, 6)}@example.invalid`,
    org: tenant.org, chapter: tenant.chapter, session: tenant.memberSession,
  });
  await client.query(
    "insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2)",
    [tenant.org, tenant.admin],
  );
  return tenant;
}

async function author(client, tenant, { kind, scope, publish }) {
  const draft = (await asUser(
    client, tenant.admin, tenant.adminSession,
    "select public.save_vote_campaign_draft($1,null,$2,$3,$4,now() + interval '7 days',$5,'Body text','Texto del cuerpo',$6::jsonb) value",
    [kind, scope, `${kind} ${scope} english`, `${kind} ${scope} español`, kind === "ballot" ? 10 : null, OPTIONS],
  )).rows[0].value;
  if (publish) {
    await asUser(client, tenant.admin, tenant.adminSession, "select public.publish_vote_campaign($1,$2)", [kind, draft.id]);
  }
  return draft.id;
}

live("ledger 1681 campaign poll floor (live disposable DB)", () => {
  it("enforces floor waiver, disclosure, open-only restore, #14317/#14394 parity, scoped capability and audit", async () => {
    const url = assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    const db = new pg.Client({ connectionString: url, application_name: "campaign1681-behavioral" });
    await db.connect();
    const q = (...args) => db.query(...args);
    const one = async (...args) => (await q(...args)).rows[0]?.v;
    const current = async (who, sql, args = [], aal = "aal2") => (await asUser(db, ...who, sql, args, aal)).rows[0]?.v;
    const deny = (promise, code = "42501") => expect(promise).rejects.toMatchObject({ code });

    try {
      await q("begin");
      const a = await seedTenant(db, "a", 9831);
      const b = await seedTenant(db, "b", 9832);
      const owner = [a.admin, a.adminSession];
      const member = [a.member, a.memberSession];
      const foreign = [b.admin, b.adminSession];
      const peer = [randomUUID(), randomUUID()];
      await seedPerson(db, { user: peer[0], session: peer[1], email: `peer-1681-${peer[0].slice(0, 6)}@example.invalid`, org: a.org, chapter: a.chapter });
      await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$3)", [a.org, peer[0], a.admin]);
      await q("update public.organization_memberships set created_at=now()-interval '3 days' where organization_id=$1", [a.org]);
      await q("update public.member_chapter_memberships set joined_at=now()-interval '3 days' where chapter_id=$1", [a.chapter]);
      const people = (await q("insert into auth.users(id,email) select id,id||'@example.invalid' from (select gen_random_uuid() id from generate_series(1,30)) s returning id")).rows.map((r) => r.id);

      const draft = (scope = "chapter") => author(db, a, { kind: "pulse", scope, publish: false });
      const open = (id) => current(owner, "select public.publish_vote_campaign('pulse',$1) v", [id]);
      const close = (id) => current(owner, "select public.close_vote_campaign('pulse',$1) v", [id]);
      const set = (id, f, u = owner, waive = f < 25) => privileged(db, u, "select public.set_campaign_pulse_floor_waiver($1,$2,$3) v", [id, waive, f]);
      const floor = (id) => one("select privacy_min_responses v from public.member_surveys where id=$1", [id]);
      const staff = (id, u = owner) => current(u, "select public.get_campaign_pulse_tally($1) v", [id]);
      const results = (id, u = member) => current(u, "select public.get_member_campaign_pulse_results(p_survey_ids=>$1::text[]) v", [[id]]);
      const legacy = (id) => current(owner, "select public.publish_campaign_pulse_results($1) v", [id]);
      const options = async (id) => (await q("select id from public.member_survey_options where survey_id=$1 order by order_index", [id])).rows.map((r) => r.id);
      const submit = (id, opt, f) => (f === undefined
        ? current(member, "select public.submit_survey_response($1,$2) v", [id, opt])
        : current(member, "select public.submit_disclosed_campaign_pulse_response($1,$2,$3) v", [id, opt, f]));
      const restoreSql = "select public.restore_campaign_pulse_default($1) v";
      const restore = (id, u = owner) => privileged(db, u, restoreSql, [id]);
      const saveSql = "select public.save_campaign_pulse_draft_with_floor($1,'chapter',$2,'Título',now()+interval '7 days','','',$3,$4,$5,$6) v";
      const saveArgs = (id, expected, f, title = "New poll") => [id, title, OPTIONS, expected, f, f < 25];
      const save = (id, expected, f, who = owner, title) => privileged(db, who, saveSql, saveArgs(id, expected, f, title));
      const audits = (id, state) => one("select count(*)::int v from public.member_admin_audit where detail->>'campaignId'=$1 and detail->>'state'=$2", [id, state]);

      async function seed(id, n, minor = 0) {
        const [yes, no] = await options(id);
        await q("insert into public.member_survey_responses (survey_id,user_id,option_id) select $1,p,case when pos <= $2 then $3 else $4 end from unnest($5::uuid[]) with ordinality as r(p,pos)", [id, minor, no, yes, people.slice(0, n)]);
      }
      async function expectResult(id, expected) {
        const s = await staff(id);
        const m = await results(id);
        if (!expected) { expect(s.options).toBeNull(); expect(m).toEqual([]); return; }
        expect(m).toHaveLength(1);
        expect(m[0].options).toEqual(s.options);
        expect(s.options.map((o) => o.votes)).toEqual(expected);
        expect(s.options.map((o) => o.labelEs)).toEqual(["Opción sí", "Opción no"]);
        expect(Object.keys(m[0]).sort()).toEqual(["options", "publishedAt", "surveyId", "title", "titleEs"]);
      }
      async function receipt(id) {
        return {
          poll: await one("select to_jsonb(s) v from public.member_surveys s where id=$1", [id]),
          options: await options(id),
          staff: await staff(id),
          member: await results(id),
          audit: await one("select jsonb_agg(to_jsonb(a) order by to_jsonb(a)::text) v from public.member_admin_audit a where detail->>'campaignId'=$1", [id]),
          archive: await one("select to_jsonb(p) v from private.campaign_pulse_result_publications p where survey_id=$1", [id]),
        };
      }
      const rawRestore = "update public.member_surveys set privacy_min_responses=25,floor_waived_at=null where id=$1 returning id v";
      async function expectImmutable(id, n, archived = false) {
        const r = await receipt(id);
        expect(r.poll.privacy_min_responses).toBe(3);
        expect(r.staff.options.map((o) => [o.optionId, o.votes])).toEqual([[r.options[0], n - 1], [r.options[1], 1]]);
        expect(r.member[0].options).toEqual(r.staff.options);
        if (archived) { expect(r.archive.response_count).toBe(n); expect(r.archive.options).toEqual(r.staff.options); }
        else expect(r.archive).toBeUndefined();
        for (const reject of [
          () => restore(id),
          () => set(id, 25),
          () => save(id, 3, 25),
          () => privileged(db, owner, rawRestore, [id]),
          () => privileged(db, owner, rawRestore.replace("set privacy", "set closes_at=clock_timestamp()+interval '1 day',privacy"), [id]),
        ]) {
          await deny(reject(), "22023");
          expect(await receipt(id)).toEqual(r);
        }
      }

      async function subtest(fn) {
        await q("savepoint sp_case");
        try { await fn(); } finally { await q("rollback to sp_case"); await q("release sp_case"); }
      }

      const existing = await draft();
      await open(existing);
      await seed(existing, 11, 3);
      await close(existing);

      // 1. Inactive by default; private helpers and direct writes unavailable
      await subtest(async () => {
        expect(await floor(existing)).toBe(25);
        await expectResult(existing, null);
        for (const fn of [
          "public.set_campaign_pulse_floor_waiver(text,boolean,integer)",
          "public.restore_campaign_pulse_default(text)",
          "public.save_campaign_pulse_draft_with_floor(text,text,text,text,timestamptz,text,text,jsonb,integer,integer,boolean)",
          "private.guard_campaign_pulse_floor()",
          "private.write_campaign_pulse_response(text,text,integer)",
          "private.campaign_pulse_result_options(text)",
        ]) {
          for (const role of ["authenticated", "service_role", "anon"]) {
            expect(await one("select has_function_privilege($1,$2,'execute') v", [role, fn]), `${role}:${fn}`).toBe(false);
          }
        }
        await deny(current(owner, "select public.set_campaign_pulse_floor_waiver($1,true,3)", [existing]));
        await deny(current(owner, saveSql, saveArgs(null, 25, 3)));
        await deny(current(owner, restoreSql, [existing]));
        await deny(current(owner, "update public.member_surveys set privacy_min_responses=3,floor_waived_at=now() where id=$1", [existing]));
        await deny(current(member, "select created_by from public.member_surveys where id=$1", [existing]));
        await deny(current(member, "select floor_waived_at from public.member_surveys where id=$1", [existing]));
        expect(await one("select has_table_privilege('authenticated','public.member_survey_responses','INSERT') v")).toBe(false);
        const reg = await current(owner, "select public.get_staff_vote_campaigns() v");
        expect(reg.canSetPollFloor).toBe(false);
        expect(reg.campaigns.every((c) => c.kind !== "pulse" || c.canRestorePollFloor === false)).toBe(true);
      });

      // 2. Creator save, edit, opt-out, stale refusal, invalid edit rollback, #14394 optional blank Spanish
      await subtest(async () => {
        const { id } = await save(null, 25, 8);
        expect(await floor(id)).toBe(8);
        for (const who of [member, peer, foreign]) await deny(save(id, 8, 4, who));
        for (const params of [[null, 25, 2], [id, 25, 3], [id, 8, 26], [null, 8, 8], [id, 8, 25, owner, "x"]]) {
          await deny(save(...params), "22023");
        }
        await deny(privileged(db, owner, saveSql, [id, "Valid title", OPTIONS, 8, 3, false]), "22023");
        expect(await floor(id)).toBe(8);
        expect((await save(id, 8, 3)).privacyMinResponses).toBe(3);
        expect((await save(id, 3, 25)).privacyMinResponses).toBe(25);
        const oldId = await draft();
        expect((await save(oldId, 25, 9)).privacyMinResponses).toBe(9);
        await open(oldId);
        await deny(save(oldId, 9, 4), "22023");
        // #14394 optional blank Spanish through atomic floor save
        const blankEsOpts = JSON.stringify([{ labelEn: "Morning", labelEs: "" }, { labelEn: "Evening", labelEs: "" }]);
        const blankRes = await privileged(
          db, owner,
          "select public.save_campaign_pulse_draft_with_floor(null,'chapter','English only','',now()+interval '7 days','','',$1::jsonb,25,8,true) v",
          [blankEsOpts],
        );
        expect(blankRes.privacyMinResponses).toBe(8);
        expect(await one("select title_es v from public.member_surveys where id=$1", [blankRes.id])).toBe("");
        expect((await q("select label_es from public.member_survey_options where survey_id=$1 order by order_index", [blankRes.id])).rows.map((r) => r.label_es)).toEqual(["", ""]);
      });

      // 3. Creator + active management, archived draft, impersonation, role loss
      await subtest(async () => {
        const id = await draft();
        for (const who of [peer, member, foreign]) await deny(set(id, 3, who));
        await deny(set("missing", 3));
        await current(owner, "select public.delete_vote_campaign_draft('pulse',$1)", [id]);
        await deny(set(id, 3));
        await current(owner, "select public.restore_vote_campaign_draft('pulse',$1)", [id]);
        await set(id, 3);
        await deny(asPostgres(db, "update public.member_surveys set created_by=$1 where id=$2", [peer[0], id]));
        await q("delete from public.organization_role_grants where user_id=$1 and organization_id=$2", [a.admin, a.org]);
        await deny(set(id, 4));
      });

      // 4. Range, explicit opt-in, no duplicate audit, restore before opening
      await subtest(async () => {
        const id = await draft();
        for (const [f, w] of [[2, true], [0, true], [null, true], [3, null], [3, false], [25, true], [51, false]]) {
          await deny(set(id, f, owner, w), "22023");
        }
        await set(id, 3);
        await set(id, 3);
        expect(await floor(id)).toBe(3);
        expect(await one("select count(*)::int v from public.member_admin_audit where actor=$1 and detail->>'campaignId'=$2 and detail->>'floorWaived'='true'", [a.admin, id])).toBe(1);
        await set(id, 24);
        await set(id, 25);
        expect(await floor(id)).toBe(25);
      });

      // 5. Disclosure fields across staff list, member bootstrap and direct query
      await subtest(async () => {
        const id = await draft();
        await set(id, 8);
        const row = (await current(owner, "select public.get_staff_vote_campaigns() v")).campaigns.find((c) => c.id === id);
        expect(row.floorWaived).toBe(true);
        expect(row.privacyMinResponses).toBe(8);
        expect(row.canRestorePollFloor).toBe(false);
        const direct = () => current(member, "select privacy_min_responses v from public.member_surveys where id=$1", [id]);
        expect(await direct()).toBeUndefined();
        await open(id);
        expect(await direct()).toBe(8);
        const home = await current(member, "select public.get_member_home_bootstrap(now()-interval '1 week',array['member_surveys']) v");
        const poll = home.member_surveys.find((p) => p.id === id);
        expect(poll.privacy_min_responses).toBe(8);
        expect("created_by" in poll || "floor_waived_at" in poll).toBe(false);
        expect(await current(foreign, "select privacy_min_responses v from public.member_surveys where id=$1", [id])).toBeUndefined();
      });

      // 6. Legacy save preserves threshold; old submit works at 25, rejects waived; disclosed submit
      await subtest(async () => {
        const id = await draft();
        await set(id, 3);
        await current(owner, "select public.save_vote_campaign_draft('pulse',$1,'chapter','New poll','Pregunta',now()+interval '1 day',null,'','',$2::jsonb)", [id, OPTIONS]);
        expect(await floor(id)).toBe(3);
        await open(id);
        const [yes, no] = await options(id);
        for (const f of [undefined, 25, 4, null]) await deny(submit(id, yes, f), "22023");
        expect(await one("select count(*)::int v from public.member_survey_responses where survey_id=$1", [id])).toBe(0);
        await submit(id, yes, 3);
        await submit(id, no, 3);
        expect(await one("select count(*)::int v from public.member_survey_responses where survey_id=$1", [id])).toBe(1);
        await seed(id, 2);
        await close(id);
        await expectResult(id, [2, 1]);
        await deny(submit(id, no, 3), "22023");
        const ordinary = await draft();
        await open(ordinary);
        await submit(ordinary, (await options(ordinary))[0]);
      });

      // 7. Floor matrix (9 cases) + #14317 limits.analytics.anonymity_floor parity
      for (const [f, total, minor] of [[25, 24, 1], [25, 25, 1], [25, 25, 0], [8, 11, 3], [8, 7, 1], [3, 2, 0], [3, 3, 0], [26, 25, 1], [26, 26, 1]]) {
        await subtest(async () => {
          const id = await draft();
          if (f !== 25) await set(id, f);
          await open(id);
          await seed(id, total, minor);
          expect(await staff(id)).toBeNull();
          expect(await results(id)).toEqual([]);
          await deny(legacy(id), "22023");
          await deny(set(id, 3), "22023");
          await close(id);
          const shown = total >= f;
          await expectResult(id, shown ? [total - minor, minor] : null);
          if (shown && total >= 25) expect((await legacy(id)).resultsPublished).toBe(true);
          else await deny(legacy(id), "22023");
          expect(await one("select count(*)::int v from private.campaign_pulse_result_publications where survey_id=$1", [id])).toBe(shown && total >= 25 ? 1 : 0);
          expect(await results(id, foreign)).toEqual([]);
          await deny(staff(id, member));
          await deny(set(id, 3), "22023");
        });
      }

      // 7b. #14317: stricter organization limits.analytics.anonymity_floor = 30
      await subtest(async () => {
        await q("insert into public.organization_setting_values(organization_id,setting_key,value,updated_by) values($1,'limits.analytics.anonymity_floor','30'::jsonb,$2) on conflict(organization_id,setting_key) do update set value=excluded.value", [a.org, a.admin]);
        const unwaived = await draft();
        await open(unwaived);
        await seed(unwaived, 25, 1);
        await close(unwaived);
        await expectResult(unwaived, null); // 25 < org floor 30
        await deny(legacy(unwaived), "22023");

        const waived = await draft();
        await set(waived, 8);
        await open(waived);
        await seed(waived, 11, 3);
        await close(waived);
        await expectResult(waived, [8, 3]); // creator waiver overrides 25/org floor, matching organization_survey_floor

        const restored = await draft();
        await set(restored, 8);
        await open(restored);
        await seed(restored, 25, 1);
        await restore(restored);
        await close(restored);
        await expectResult(restored, null); // restored to default -> org floor 30 applies again
      });

      // 8. Scheduled close, bargaining guard, lifecycle trigger receipts
      await subtest(async () => {
        const id = await draft("union");
        await set(id, 3);
        await open(id);
        await seed(id, 3, 1);
        await q("update public.member_surveys set closes_at=now()-interval '1 hour' where id=$1", [id]);
        await expectResult(id, [2, 1]);
        await deny(submit(id, (await options(id))[0], 3), "22023");
        await deny(set(id, 25), "22023");
        await expectResult(id, [2, 1]);

        const barg = randomUUID();
        await q("insert into public.organization_surveys(id,organization_id,chapter_id,title,status,privacy_min_responses,created_by) values ($1,$2,$3,'Bargaining proof','draft',25,$4)", [barg, a.org, a.chapter, a.admin]);
        await q("insert into public.organization_survey_questions(id,organization_id,survey_id,sort_index,question_type,label,section_key) values(gen_random_uuid(),$1,$2,0,'yes_no','Test?','bargaining-v1:priorities')", [a.org, barg]);
        await deny(current(owner, "select public.set_organization_survey_floor_waiver($1,true)", [barg]), "22023");
        expect(await one("select private.organization_survey_floor(s) v from public.organization_surveys s where id=$1", [barg])).toBe(25);
        await deny(set(barg, 3));

        expect(await one("select count(*)::int v from private.account_lifecycle_referential_action_trigger_issues() where trigger_name like '%campaign_pulse_floor%'")).toBe(0);
      });

      // 9. Restore held, creator-only, role revocation, rollback, retry, scope change, totals 3..25
      await subtest(async () => {
        const id = await draft();
        await set(id, 3);
        await open(id);
        for (const u of [peer, member, foreign]) await deny(restore(id, u));
        await q("savepoint revoked");
        await q("delete from public.organization_role_grants where organization_id=$1 and user_id=$2", [a.org, a.admin]);
        await deny(restore(id));
        await q("rollback to revoked");
        const restoredCount = () => one("select count(*)::int v from public.member_admin_audit where detail->>'campaignId'=$1 and actor=$2 and detail->>'floorWaived'='false' and detail->>'privacyMinResponses'='25' and detail->>'previousFloor'='3'", [id, a.admin]);
        await q("savepoint interrupted");
        expect((await restore(id)).privacyMinResponses).toBe(25);
        expect(await restoredCount()).toBe(1);
        await q("rollback to interrupted");
        expect(await floor(id)).toBe(3);
        expect(await restoredCount()).toBe(0);
        await restore(id);
        await restore(id);
        expect(await floor(id)).toBe(25);
        expect(await restoredCount()).toBe(1);
        await deny(set(id, 3), "22023");
        const [opt] = await options(id);
        await deny(submit(id, opt, 3), "22023");
        await submit(id, opt, 25);
        await seed(id, 2);
        await close(id);
        await expectResult(id, null);

        // Scope change with waiver refused until restored in same atomic save
        const scoped = await draft();
        await set(scoped, 8);
        const rescope = (f) => privileged(db, owner, saveSql.replace("'chapter'", "'union'"), saveArgs(scoped, 8, f));
        await expect(rescope(8)).rejects.toThrow(/restore the default before changing/);
        expect(await floor(scoped)).toBe(8);
        await rescope(25);
        expect(await floor(scoped)).toBe(25);
        expect(await one("select chapter_id v from public.member_surveys where id=$1", [scoped])).toBeNull();
      });

      // 10. Every eligible total 3..25
      await subtest(async () => {
        for (let n = 3; n <= 25; n += 1) {
          const id = await draft();
          await set(id, Math.min(n, 24));
          await open(id);
          await seed(id, n, 1);
          await close(id);
          await expectResult(id, [n - 1, 1]);
          for (let k = 0; k < 2; k += 1) {
            if (n < 25) await expect(legacy(id)).rejects.toThrow(/automatic results only/);
            else expect((await legacy(id)).resultsPublished).toBe(true);
          }
          expect(await audits(id, "results_published")).toBe(n === 25 ? 1 : 0);
          const archived = await one("select jsonb_build_array(response_count,options) v from private.campaign_pulse_result_publications where survey_id=$1", [id]);
          if (n === 25) expect(archived).toEqual([25, (await staff(id)).options]);
          else expect(archived).toBeUndefined();
          await expectResult(id, [n - 1, 1]);
          if (n === 3) { await deny(restore(id), "22023"); await expectResult(id, [2, 1]); }
        }
      });

      // 11. Manual/scheduled closed immutability (4 and 25) + lifecycle creator nulling + MFA/audit + tied close cursor
      for (const [mode, n] of [["manual", 4], ["scheduled", 4], ["manual", 25]]) {
        await subtest(async () => {
          const id = await draft();
          await set(id, 3);
          await open(id);
          await seed(id, n, 1);
          if (mode === "manual") await close(id);
          else await q("update public.member_surveys set closes_at=now()-interval '1 minute' where id=$1", [id]);
          if (n === 25) await legacy(id);
          await expectImmutable(id, n, n === 25);
        });
      }

      await subtest(async () => {
        const id = await draft();
        await set(id, 8);
        await deny(restore(id), "22023");
        expect((await save(id, 8, 3)).privacyMinResponses).toBe(3);
        await open(id);
        await deny(set(id, 25), "22023");
        await close(id);
        const before = await audits(id, "open");
        await q("update public.member_surveys set created_by=null where id=$1", [id]);
        expect(await floor(id)).toBe(25);
        expect(await audits(id, "open")).toBe(before);
        await deny(restore(id));

        const high = await draft();
        await set(high, 26);
        await open(high);
        await deny(restore(high), "22023");
        expect(await floor(high)).toBe(26);
      });

      // 12. Scoped audit exactness + AAL1 refusal + after-close no-op refusal + tied close cursor
      await subtest(async () => {
        const id = await draft();
        await set(id, 3);
        await open(id);
        await deny(privileged(db, owner, restoreSql, [id], "aal1"));
        await restore(id);
        await restore(id);
        const logs = (await q("select actor,organization_id,action,detail from public.member_admin_audit where detail->>'campaignId'=$1 and detail->>'operation'='restore_campaign_pulse_default'", [id])).rows;
        expect(logs).toEqual([{
          actor: a.admin,
          organization_id: a.org,
          action: "update_campaign_draft",
          detail: {
            kind: "pulse", campaignId: id, state: "open",
            operation: "restore_campaign_pulse_default",
            floorWaived: false, previousFloor: 3, privacyMinResponses: 25,
          },
        }]);
        await close(id);
        const r = await receipt(id);
        await deny(restore(id), "22023");
        expect(await receipt(id)).toEqual(r);

        // Tied close instant cursor ordering
        const ids = [];
        for (const n of [4, 4, 2, 4]) {
          const cid = await draft();
          await set(cid, 3);
          await open(cid);
          await seed(cid, n, 1);
          await q("update public.member_surveys set closes_at=date_trunc('second',now())-interval '2 minutes' where id=$1", [cid]);
          ids.push(cid);
        }
        const page = (cursor = null) => current(member, "select public.get_member_campaign_pulse_results($1,$2,$3::text[]) v", [cursor?.publishedAt ?? null, cursor?.surveyId ?? null, ids]);
        const rows = await page();
        expect(rows.map((x) => x.surveyId)).toEqual(ids.filter((_, i) => i !== 2).sort().reverse());
        for (const cid of ids) await deny(restore(cid), "22023");
        expect(await page()).toEqual(rows);
        expect(await page(rows[0])).toEqual(rows.slice(1));
      });

      // 13. Scoped capability check (canSetPollFloor vs per-row canRestorePollFloor)
      await subtest(async () => {
        const openWaived = await draft();
        await set(openWaived, 8);
        await open(openWaived);
        const draftWaived = await draft();
        await set(draftWaived, 8);
        const openDefault = await draft();
        await open(openDefault);
        const closedWaived = await draft();
        await set(closedWaived, 8);
        await open(closedWaived);
        await close(closedWaived);
        const pastWaived = await draft();
        await set(pastWaived, 8);
        await open(pastWaived);
        await q("update public.member_surveys set closes_at=now()-interval '1 minute' where id=$1", [pastWaived]);

        const byId = (reg) => Object.fromEntries(reg.campaigns.map((c) => [c.id, c]));

        // Save-only grant: canSetPollFloor=true MUST NOT enable canRestorePollFloor
        await q("savepoint cap_save_only");
        await q("grant execute on function public.save_campaign_pulse_draft_with_floor(text,text,text,text,timestamptz,text,text,jsonb,integer,integer,boolean) to authenticated");
        const saveOnlyReg = await current(owner, "select public.get_staff_vote_campaigns() v");
        expect(saveOnlyReg.canSetPollFloor).toBe(true);
        expect(byId(saveOnlyReg)[openWaived].canRestorePollFloor).toBe(false);
        await q("rollback to cap_save_only");

        // Restore-only grant: exact per-row scope, actor, state, deadline, MFA
        await q("savepoint cap_restore_only");
        await q("grant execute on function public.restore_campaign_pulse_default(text) to authenticated");
        const ownerReg = await current(owner, "select public.get_staff_vote_campaigns() v");
        expect(ownerReg.canSetPollFloor).toBe(false);
        const ownerMap = byId(ownerReg);
        expect(ownerMap[openWaived].canRestorePollFloor).toBe(true);
        expect(ownerMap[draftWaived].canRestorePollFloor).toBe(false);
        expect(ownerMap[openDefault].canRestorePollFloor).toBe(false);
        expect(ownerMap[closedWaived].canRestorePollFloor).toBe(false);
        expect(ownerMap[pastWaived].canRestorePollFloor).toBe(false);

        // Peer admin in same org sees the poll but cannot restore
        const peerReg = await current(peer, "select public.get_staff_vote_campaigns() v");
        expect(byId(peerReg)[openWaived].canRestorePollFloor).toBe(false);

        // AAL1 session cannot even read the staff registry (member_has_role enforces MFA)
        await deny(current(owner, "select public.get_staff_vote_campaigns() v", [], "aal1"));
        await q("rollback to cap_restore_only");
      });
    } finally {
      await q("rollback");
      await db.end();
    }
  }, 120_000);

  it("serializes concurrent publish, restore, close and scheduled-cutoff readers cleanly", async () => {
    const url = assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    const db = new pg.Client({ connectionString: url, application_name: "campaign1681-race-main" });
    const other = new pg.Client({ connectionString: url, application_name: "campaign1681-race-other" });
    const sessions = await Promise.all(["author", "staff", "member", "publication"].map(async (label) => {
      const c = new pg.Client({ connectionString: url, application_name: `1681-${label}` });
      await c.connect();
      await c.query("set statement_timeout='15s'");
      return c;
    }));
    await db.connect();
    await other.connect();

    const q = (...args) => db.query(...args);
    const one = async (...args) => (await q(...args)).rows[0]?.v;
    const current = async (who, sql, args = []) => (await asUser(db, ...who, sql, args)).rows[0]?.v;
    const deny = (promise, code = "22023") => expect(promise).rejects.toMatchObject({ code });

    const createdSurveys = [];
    let tenantA;
    let people = [];
    try {
      await q("begin");
      tenantA = await seedTenant(db, "race", 9835);
      const owner = [tenantA.admin, tenantA.adminSession];
      const member = [tenantA.member, tenantA.memberSession];
      await q("update public.organization_memberships set created_at=now()-interval '3 days' where organization_id=$1", [tenantA.org]);
      await q("update public.member_chapter_memberships set joined_at=now()-interval '3 days' where chapter_id=$1", [tenantA.chapter]);
      people = (await q("insert into auth.users(id,email) select id,id||'@example.invalid' from (select gen_random_uuid() id from generate_series(1,28)) s returning id")).rows.map((r) => r.id);

      const draft = async () => {
        const id = await author(db, tenantA, { kind: "pulse", scope: "chapter", publish: false });
        createdSurveys.push(id);
        return id;
      };
      const open = (id) => current(owner, "select public.publish_vote_campaign('pulse',$1) v", [id]);
      const close = (id) => current(owner, "select public.close_vote_campaign('pulse',$1) v", [id]);
      const set = (id, f) => privileged(db, owner, "select public.set_campaign_pulse_floor_waiver($1,$2,$3) v", [id, f < 25, f]);
      const floor = (id) => one("select privacy_min_responses v from public.member_surveys where id=$1", [id]);
      const staff = (id) => current(owner, "select public.get_campaign_pulse_tally($1) v", [id]);
      const results = (id) => current(member, "select public.get_member_campaign_pulse_results(p_survey_ids=>$1::text[]) v", [[id]]);
      const options = async (id) => (await q("select id from public.member_survey_options where survey_id=$1 order by order_index", [id])).rows.map((r) => r.id);
      const submit = (id, opt, f) => current(member, "select public.submit_disclosed_campaign_pulse_response($1,$2,$3) v", [id, opt, f]);
      const restoreSql = "select public.restore_campaign_pulse_default($1) v";
      const rawRestore = "update public.member_surveys set privacy_min_responses=25,floor_waived_at=null where id=$1 returning id v";
      const restore = (id) => privileged(db, owner, restoreSql, [id]);
      const saveSql = "select public.save_campaign_pulse_draft_with_floor($1,'chapter',$2,'Título',now()+interval '7 days','','',$3,$4,$5,$6) v";
      const save = (id, expected, f, title = "New poll", client = db) => privileged(client, owner, saveSql, [id, title, OPTIONS, expected, f, f < 25]);
      const audits = (id, state) => one("select count(*)::int v from public.member_admin_audit where detail->>'campaignId'=$1 and detail->>'state'=$2", [id, state]);

      async function seed(id, n, minor = 0) {
        const [yes, no] = await options(id);
        await q("insert into public.member_survey_responses (survey_id,user_id,option_id) select $1,p,case when pos <= $2 then $3 else $4 end from unnest($5::uuid[]) with ordinality as r(p,pos)", [id, minor, no, yes, people.slice(0, n)]);
      }
      async function expectResult(id, expected) {
        const s = await staff(id);
        const m = await results(id);
        if (!expected) { expect(s.options).toBeNull(); expect(m).toEqual([]); return; }
        expect(m).toHaveLength(1);
        expect(m[0].options).toEqual(s.options);
        expect(s.options.map((o) => o.votes)).toEqual(expected);
      }
      async function receipt(id) {
        return {
          poll: await one("select to_jsonb(s) v from public.member_surveys s where id=$1", [id]),
          options: await options(id),
          staff: await staff(id),
          member: await results(id),
          audit: await one("select jsonb_agg(to_jsonb(a) order by to_jsonb(a)::text) v from public.member_admin_audit a where detail->>'campaignId'=$1", [id]),
          archive: await one("select to_jsonb(p) v from private.campaign_pulse_result_publications p where survey_id=$1", [id]),
        };
      }
      // Whether each session waits on a lock, read as soon as all of them do and
      // after five seconds at the latest. A fixed pause read too early on a slow
      // machine, where one session had not reached the lock yet.
      const waiting = async (...clients) => {
        const pids = clients.map((c) => c.processID);
        for (const deadline = Date.now() + 5_000; ;) {
          const now = (await q("select cardinality(pg_blocking_pids(pid)) > 0 b from unnest($1::int[]) with ordinality as u(pid, n) order by n", [pids])).rows.map((row) => row.b);
          if (now.every(Boolean) || Date.now() > deadline) return now;
          await q("select pg_sleep(0.02)");
        }
      };
      const waited = async (c) => expect(await waiting(c)).toEqual([true]);

      const first = await draft();
      const second = await draft();
      await q("commit");

      // A. Atomic save vs publish (both orders)
      for (const [id, saveFirst] of [[first, true], [second, false]]) {
        await q("begin");
        await other.query("begin");
        await other.query("set local statement_timeout='10s'");
        if (saveFirst) await save(id, 25, 8);
        else await open(id);
        const initial = await options(id);
        const concurrent = saveFirst
          ? asUser(other, ...owner, "select public.publish_vote_campaign('pulse',$1)", [id])
          : save(id, 25, 3, "Race loser", other);
        const outcome = concurrent.then(() => true, (e) => e.message);
        await waiting(other);
        const blocked = await one("select pg_backend_pid()=any(pg_blocking_pids($1)) v", [other.processID]);
        await q("commit");
        expect(await outcome).toBe(saveFirst ? true : "poll draft changed");
        await other.query("commit");
        expect(blocked).toBe(true);
        expect(await one("select campaign_state v from public.member_surveys where id=$1", [id])).toBe("open");
        expect(await floor(id)).toBe(saveFirst ? 8 : 25);
        expect(await options(id)).toEqual(initial);
      }

      // B. Manual restore vs close (both orders)
      for (const restoreFirst of [true, false]) {
        await q("begin");
        const id = await draft();
        await set(id, 3);
        await open(id);
        await seed(id, 4, 1);
        await q("commit");

        await q("begin");
        await other.query("begin");
        if (restoreFirst) await restore(id);
        else await close(id);
        const frozen = restoreFirst ? null : await receipt(id);
        const later = restoreFirst
          ? asUser(other, ...owner, "select public.close_vote_campaign('pulse',$1)", [id])
          : privileged(other, owner, restoreSql, [id]);
        const outcome = later.then(() => true, (e) => e.code);
        await waited(other);
        await q("commit");
        expect(await outcome).toBe(restoreFirst ? true : "22023");
        await other.query("commit");

        await q("begin");
        if (restoreFirst) {
          expect(await floor(id)).toBe(25);
          await expectResult(id, null);
          expect(await one("select count(*)::int v from public.member_admin_audit where detail->>'campaignId'=$1 and detail->>'operation'='restore_campaign_pulse_default'", [id])).toBe(1);
        } else {
          expect(await receipt(id)).toEqual(frozen);
          await expectResult(id, [3, 1]);
        }
        await q("commit");
      }

      const arm = async () => {
        await q("begin");
        const id = await draft();
        await set(id, 3);
        await open(id);
        await seed(id, 4, 1);
        await q("update public.member_surveys set closes_at=clock_timestamp()+interval '1200 milliseconds' where id=$1", [id]);
        await q("commit");
        return id;
      };
      const cross = (id) => q("select pg_sleep(greatest(0,extract(epoch from closes_at-clock_timestamp())+0.04)) from public.member_surveys where id=$1", [id]);

      // C. Writer and trigger queued while open, released after scheduled cutoff
      for (const stmt of [restoreSql, rawRestore]) {
        const id = await arm();
        await q("begin");
        await q("select id from public.member_surveys where id=$1 for update", [id]);
        await other.query("begin");
        const queued = privileged(other, owner, stmt, [id]).then(() => true, (e) => e.code);
        await waited(other);
        expect(await one("select closes_at>clock_timestamp() v from public.member_surveys where id=$1", [id])).toBe(true);
        await cross(id);
        await q("commit");
        expect(await queued).toBe("22023");
        await other.query("commit");
        await q("begin");
        await expectResult(id, [3, 1]);
        expect(await one("select count(*)::int v from public.member_admin_audit where detail->>'campaignId'=$1 and detail->>'operation'='restore_campaign_pulse_default'", [id])).toBe(0);
        await q("commit");
      }

      // D. Pre-cutoff restore held across release; first reader waits for commit or rollback
      for (const doCommit of [true, false]) {
        const id = await arm();
        await q("begin");
        await restore(id);
        await cross(id);
        await other.query("begin");
        const read = asUser(other, ...member, "select public.get_member_campaign_pulse_results(p_survey_ids=>$1::text[]) v", [[id]]);
        await waited(other);
        await q(doCommit ? "commit" : "rollback");
        const firstRead = (await read).rows[0].v;
        await other.query("commit");
        await q("begin");
        await expectResult(id, doCommit ? null : [3, 1]);
        expect(await results(id)).toEqual(firstRead);
        expect(await one("select count(*)::int v from public.member_admin_audit where detail->>'campaignId'=$1 and detail->>'operation'='restore_campaign_pulse_default'", [id])).toBe(doCommit ? 1 : 0);
        await q("commit");
      }

      // E. Five scheduled-close 3-session races (commit/rollback, repeatable read conflict, read-only tx)
      const [sender, tallyReader, memberReader, publisher] = sessions;
      for (const [threshold, before, doCommit] of [[3, 3, true], [3, 3, false], [3, 2, true], [3, 2, false], [25, 25, true]]) {
        await q("begin");
        const id = await draft();
        if (threshold < 25) await set(id, threshold);
        await open(id);
        await seed(id, before);
        const [, minor] = await options(id);
        await q("update public.member_surveys set closes_at=clock_timestamp()+interval '900 milliseconds' where id=$1", [id]);
        await q("commit");

        await sender.query("begin");
        await asUser(sender, ...member, "select public.submit_disclosed_campaign_pulse_response($1,$2,$3)", [id, minor, threshold]);
        await q("select pg_sleep(greatest(0,extract(epoch from closes_at-clock_timestamp())+0.03)) from public.member_surveys where id=$1", [id]);
        await Promise.all([tallyReader, memberReader, publisher].map((c) => c.query("begin")));
        const readStaff = () => asUser(tallyReader, ...owner, "select public.get_campaign_pulse_tally($1) v", [id]);
        const readMember = () => asUser(memberReader, ...member, "select public.get_member_campaign_pulse_results(p_survey_ids=>$1::text[]) v", [[id]]);
        const complete = Promise.allSettled([
          readStaff(),
          readMember(),
          asUser(publisher, ...owner, "select public.publish_campaign_pulse_results($1)", [id]),
        ]);
        const blocked = await waiting(...sessions.slice(1));
        await sender.query(doCommit ? "commit" : "rollback");
        const [s, m, p] = await complete;
        expect(blocked).toEqual([true, true, true]);
        expect(s.status).toBe("fulfilled");
        expect(m.status).toBe("fulfilled");
        expect(p.status).toBe("rejected");
        expect(p.reason.message).toMatch(/close the poll before/);

        const expected = before + Number(doCommit) >= threshold ? [before, doCommit ? 1 : 0] : null;
        if (expected) {
          expect(s.value.rows[0].v.options.map((o) => o.votes)).toEqual(expected);
          expect(m.value.rows[0].v[0].options).toEqual(s.value.rows[0].v.options);
        } else {
          expect(s.value.rows[0].v.options).toBeNull();
          expect(m.value.rows[0].v).toEqual([]);
        }
        expect((await readStaff()).rows[0].v).toEqual(s.value.rows[0].v);
        expect((await readMember()).rows[0].v).toEqual(m.value.rows[0].v);
        await Promise.all(sessions.slice(1).map((c) => c.query("commit")));

        await q("begin isolation level repeatable read");
        await deny(staff(id), "PT409");
        await deny(results(id), "PT409");
        await q("rollback");

        await q("begin read only");
        await expectResult(id, expected);
        await q("commit");

        await q("begin");
        await deny(submit(id, minor, threshold), "22023");
        expect(await audits(id, "results_published")).toBe(0);
        expect(await one("select count(*)::int v from private.campaign_pulse_result_publications where survey_id=$1", [id])).toBe(0);
        await q("commit");
      }
    } finally {
      // Clean up committed synthetic rows so later proofs on the same disposable DB stay spotless.
      try {
        await q("rollback");
        await q("begin");
        if (createdSurveys.length) {
          await q("delete from public.member_survey_responses where survey_id=any($1::text[])", [createdSurveys]);
          await q("delete from private.campaign_pulse_result_publications where survey_id=any($1::text[])", [createdSurveys]);
          await q("delete from public.member_survey_options where survey_id=any($1::text[])", [createdSurveys]);
          await q("delete from public.member_surveys where id=any($1::text[])", [createdSurveys]);
        }
        if (tenantA) {
          const ids = [tenantA.admin, tenantA.member, ...people];
          await q("delete from public.member_action_log where user_id=any($1::uuid[])", [ids]);
          await q("delete from public.member_admin_audit where organization_id=$1", [tenantA.org]);
          await q("delete from public.engagement_delivery_outbox where organization_id=$1", [tenantA.org]);
          await q("delete from public.organization_role_grants where organization_id=$1", [tenantA.org]);
          await q("update public.member_profiles set chapter_id=null where id=any($1::uuid[])", [ids]);
          await q("delete from public.member_chapter_memberships where chapter_id=$1", [tenantA.chapter]);
          await q("delete from public.organization_memberships where organization_id=$1", [tenantA.org]);
          await q("delete from public.chapters where id=$1", [tenantA.chapter]);
          await q("delete from public.organizations where id=$1", [tenantA.org]);
          await q("delete from auth.users where id=any($1::uuid[])", [ids]);
        }
        await q("commit");
      } catch {
        try { await q("rollback"); } catch { /* ignore */ }
      }
      await Promise.all([db.end(), other.end(), ...sessions.map((c) => c.end())]);
    }
  }, 180_000);
});
