// @vitest-environment node
//
// SEC-UG-CROSS-TENANT-VOTE-CAMPAIGNS-20260920
//
// Ballots and pulses carry an owning organization. A member reads, votes on,
// answers and tallies only campaigns owned by their selected organization, and
// staff list, publish and close only their own organization's campaigns. An
// organization-wide campaign with no owner is quarantined, never platform-wide.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { parseFunctions } from "../scripts/account-case-graph-inventory.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const MIGRATION = "20260924160000_vote_campaign_organization_boundary.sql";
const migrationSql = loadMigrationSql("vote_campaign_organization_boundary");
const sql = stripComments(migrationSql);
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const OPTIONS = JSON.stringify([
  { labelEn: "Yes option", labelEs: "Opción sí" },
  { labelEn: "No option", labelEs: "Opción no" },
]);
const LOCK_PREAMBLE = /^\nbegin\n {2}perform private\.lock_case_graph\(array\[auth\.uid\(\)\], array\[\]::uuid\[\]\);\n\ndeclare\n/;

describe("vote campaign organization boundary (static)", () => {
  it("bounds every read policy and member lookup by the owning organization", () => {
    const reader = fnBody(sql, "private.can_read_vote_campaign");
    expect(reader).toMatch(/p_chapter_id is null then\s+p_organization_id is not null\s+and p_organization_id = private\.current_member_organization\(\)/);
    expect(reader).toContain("p_organization_id is not distinct from private.current_member_organization()");
    for (const policy of [
      "member_ballots_read_eligible",
      "member_ballot_options_read_eligible",
      "member_surveys_read_eligible",
      "member_survey_options_read_eligible",
    ]) {
      const body = sql.slice(sql.indexOf(`create policy ${policy}`)).split(";")[0];
      expect(body).toContain("private.can_read_vote_campaign(");
      expect(body).not.toContain("chapter_id is null or");
    }
    expect(fnBody(sql, "public.submit_ballot_vote")).toContain("private.can_read_vote_campaign(b.organization_id, b.chapter_id)");
    expect(fnBody(sql, "public.submit_survey_response")).toContain("private.can_read_vote_campaign(s.organization_id, s.chapter_id)");
    expect(fnBody(sql, "public.get_ballot_tally")).toContain("private.can_read_vote_campaign(organization_id, chapter_id)");
    const manage = fnBody(sql, "private.can_manage_vote_campaign");
    expect(manage).toContain("p_organization_id is not distinct from private.current_member_organization()");
    expect(manage).toContain("private.can_manage_vote_scope(p_chapter_id)");
    for (const name of ["get_staff_vote_campaigns", "save_vote_campaign_draft", "publish_vote_campaign", "close_vote_campaign"]) {
      const body = fnBody(sql, `public.${name}`);
      expect(body).toContain("private.can_manage_vote_campaign(b.organization_id, b.chapter_id)");
      expect(body).toContain("private.can_manage_vote_campaign(s.organization_id, s.chapter_id)");
      expect(body).not.toContain("can_manage_vote_scope(b.chapter_id)");
    }
  });

  it("keeps the case-graph lock preamble first in every re-emitted writer", () => {
    const functions = parseFunctions(migrationSql, MIGRATION);
    for (const name of [
      "public.save_vote_campaign_draft",
      "public.publish_vote_campaign",
      "public.close_vote_campaign",
      "public.submit_ballot_vote",
      "public.submit_survey_response",
    ]) {
      const fn = functions.find((entry) => entry.name === name);
      expect(fn, name).toBeTruthy();
      expect(fn.source, name).toMatch(LOCK_PREAMBLE);
    }
  });

  it("pins the organization boundary in the database contract", () => {
    const policies = contract.policies.filter((entry) => /^member_(ballot|survey)(_option)?s_read_eligible$/.test(entry.name));
    expect(policies).toHaveLength(4);
    for (const policy of policies) expect(policy.qual).toContain("private.can_read_vote_campaign(");
    const fn = (prefix) => contract.functions.find((entry) => entry.sig.startsWith(prefix));
    expect(fn("public.submit_ballot_vote(").bodyContains).toContain("private.can_read_vote_campaign(b.organization_id, b.chapter_id)");
    expect(fn("private.write_campaign_pulse_response(").bodyContains).toContain("private.can_read_vote_campaign(s.organization_id, s.chapter_id)");
    expect(fn("public.get_ballot_tally(").bodyContains).toContain("private.can_read_vote_campaign(organization_id, chapter_id)");
    for (const prefix of ["public.get_staff_vote_campaigns(", "public.publish_vote_campaign(", "public.close_vote_campaign(", "public.save_vote_campaign_draft("]) {
      expect(fn(prefix).bodyContains.join("\n"), prefix).toContain("private.can_manage_vote_campaign(");
    }
    expect(fn("private.can_read_vote_campaign(")).toBeTruthy();
    expect(fn("private.can_manage_vote_campaign(")).toBeTruthy();
    expect(fn("private.assign_vote_campaign_organization(")).toBeTruthy();
  });
});

// BUG-UG-WEB-STAFF-CAMPAIGNS-REGISTRY-UNBOUNDED-READ-20261002: the
// registry read becomes one bounded keyset page; the boundary above is kept.
describe("staff campaign registry paged read (static)", () => {
  const pagedSql = stripComments(loadMigrationSql("staff_vote_campaigns_paged_registry_read"));
  const body = fnBody(pagedSql, "public.get_staff_vote_campaigns");

  it("drops the unbounded parameterless read and pages with a clamped limit and a cursor", () => {
    expect(pagedSql).toMatch(/drop function public\.get_staff_vote_campaigns\(\);/);
    expect(pagedSql).toContain("create function public.get_staff_vote_campaigns(\n  p_state text default null,\n  p_limit integer default 50,\n  p_cursor jsonb default null\n)");
    expect(body).toContain("least(greatest(coalesce(p_limit, 50), 1), 100)");
    expect(body).toContain("limit page_limit + 1");
    expect(body).toContain("order by ranked.state_rank, ranked.closes_at desc, ranked.kind, ranked.id");
    expect(body).toContain("'nextCursor', case when has_more then next_cursor else null end");
    expect(body).toMatch(/'counts', counts/);
  });

  it("keeps the staff role check and the organization boundary on both tables", () => {
    expect(body).toContain("public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])");
    expect(body).toContain("private.can_manage_vote_campaign(b.organization_id, b.chapter_id)");
    expect(body).toContain("private.can_manage_vote_campaign(s.organization_id, s.chapter_id)");
    expect(body).not.toContain("can_manage_vote_scope(b.chapter_id)");
    expect(pagedSql).toContain("revoke all on function public.get_staff_vote_campaigns(text, integer, jsonb) from public, anon;");
    expect(pagedSql).toContain("grant execute on function public.get_staff_vote_campaigns(text, integer, jsonb) to authenticated, service_role;");
    const entry = contract.functions.find((fn) => fn.sig.startsWith("public.get_staff_vote_campaigns("));
    expect(entry.sig).toBe("public.get_staff_vote_campaigns(p_state text, p_limit integer, p_cursor jsonb)");
    expect(entry.bodyContains).toEqual(expect.arrayContaining(["limit page_limit + 1", "least(greatest(coalesce(p_limit, 50), 1), 100)"]));
  });
});

let savepointSeq = 0;

async function asUser(client, user, session, statement, values = []) {
  await client.query("reset role");
  await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
    sub: user,
    role: "authenticated",
    session_id: session,
    aal: "aal2",
  })]);
  await client.query("set local role authenticated");
  const savepoint = `vote_boundary_${++savepointSeq}`;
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
  const savepoint = `vote_boundary_${++savepointSeq}`;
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

async function seedPerson(client, { user, email, org, chapter, session }) {
  await client.query("insert into auth.users(id,email) values($1,$2)", [user, email]);
  await client.query(
    "insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())",
    [session, user],
  );
  await client.query(
    `insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at)
     values(gen_random_uuid(),$1,'vote-boundary-totp','totp','verified',now(),now())`,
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
  tenant.chapter = `vote-boundary-${label}-${tenant.org.slice(0, 8)}`;
  await client.query(
    "insert into public.organizations(id,slug,name) values($1,$2,$2)",
    [tenant.org, tenant.chapter],
  );
  await client.query(
    "insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,$3)",
    [tenant.chapter, tenant.org, order],
  );
  await seedPerson(client, {
    user: tenant.admin, email: `vote-boundary-admin-${label}@example.invalid`,
    org: tenant.org, chapter: tenant.chapter, session: tenant.adminSession,
  });
  await seedPerson(client, {
    user: tenant.member, email: `vote-boundary-member-${label}@example.invalid`,
    org: tenant.org, chapter: tenant.chapter, session: tenant.memberSession,
  });
  await client.query(
    "insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2)",
    [tenant.org, tenant.admin],
  );
  return tenant;
}

async function withFixture(run) {
  const client = new pg.Client({
    connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
    ssl: false,
    application_name: "vote-campaign-organization-boundary-proof",
  });
  await client.connect();
  await client.query("begin");
  try {
    const a = await seedTenant(client, "a", 9921);
    const b = await seedTenant(client, "b", 9922);
    await run(client, { a, b });
  } finally {
    await client.query("rollback").catch(() => {});
    await client.end();
  }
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

async function visibleRows(client, tenant, ballotId, surveyId) {
  const { rows } = await asUser(
    client, tenant.member, tenant.memberSession,
    `select
       (select count(*)::int from public.member_ballots where id = $1) ballots,
       (select count(*)::int from public.member_ballot_options where ballot_id = $1) ballot_options,
       (select count(*)::int from public.member_surveys where id = $2) surveys,
       (select count(*)::int from public.member_survey_options where survey_id = $2) survey_options`,
    [ballotId, surveyId],
  );
  return rows[0];
}

live("vote campaign organization boundary on a disposable database", () => {
  it("releases closed-survey aggregates to scoped staff using only the whole-survey floor", async () => {
    await withFixture(async (client, { a, b }) => {
      const open = await author(client, a, { kind: "pulse", scope: "union", publish: true });
      const draft = await author(client, a, { kind: "pulse", scope: "union", publish: false });
      const tally = async (user, session, id) => (await asUser(client, user, session,
        "select public.get_campaign_pulse_tally($1) value", [id])).rows[0].value;
      const staffTally = (id) => tally(a.admin, a.adminSession, id);
      const options = (await client.query(
        "select id from public.member_survey_options where survey_id=$1 order by order_index", [open],
      )).rows.map((row) => row.id);
      const people = (await client.query(
        `insert into auth.users(id,email)
         select id, id || '@example.invalid' from (select gen_random_uuid() id from generate_series(1,30)) people
         returning id`,
      )).rows.map((row) => row.id);
      await client.query(
        `insert into public.member_survey_responses(survey_id,user_id,option_id)
         select $1, person, case when position <= 15 then $2 else $3 end
         from unnest($4::uuid[]) with ordinality as people(person,position)`,
        [open, ...options, people],
      );

      expect(await staffTally(open)).toBeNull();
      expect(await staffTally(draft)).toBeNull();
      await asUser(client, a.admin, a.adminSession, "select public.close_vote_campaign('pulse',$1)", [open]);
      await expect(tally(a.member, a.memberSession, open))
        .rejects.toMatchObject({ code: "42501", message: "staff role required" });
      for (const id of [open, "no-such-pulse"]) {
        await expect(tally(b.admin, b.adminSession, id))
          .rejects.toMatchObject({ code: "22023", message: "pulse not found" });
      }
      await client.query(
        "insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'vp',$3)",
        [a.org, a.member, a.admin],
      );
      expect(await tally(a.member, a.memberSession, open)).toEqual({ resultsPublished: true, options: [
        { optionId: options[0], label: "Yes option", labelEs: "Opción sí", votes: 15 },
        { optionId: options[1], label: "No option", labelEs: "Opción no", votes: 15 },
      ] });

      await client.query(
        "update public.member_survey_responses set option_id=$1 where survey_id=$2 and user_id=any($3)",
        [options[0], open, people.slice(15, 29)],
      );
      expect((await staffTally(open)).options.map((row) => row.votes)).toEqual([29, 1]);
      await client.query(
        "update public.member_survey_responses set option_id=$1 where survey_id=$2 and user_id=any($3)",
        [options[1], open, people.slice(15, 29)],
      );
      await client.query(
        "delete from public.member_survey_responses where survey_id=$1 and user_id=any($2)", [open, people.slice(24)],
      );
      expect(await staffTally(open)).toEqual({ resultsPublished: true, options: null });
    });
  }, 60_000);

  it("shows results automatically at close, never floors an answer, and rechecks current totals and access", async () => {
    await withFixture(async (client, { a, b }) => {
      const poll = await author(client, a, { kind: "pulse", scope: "chapter", publish: true });
      const draft = await author(client, a, { kind: "pulse", scope: "chapter", publish: false });
      const results = async (person = a.member, session = a.memberSession, ids = null, cursor = null) =>
        (await asUser(client, person, session,
          "select public.get_member_campaign_pulse_results($1,$2,$3::text[]) result",
          [cursor?.publishedAt ?? null, cursor?.surveyId ?? null, ids])).rows[0].result;
      await client.query("update public.organization_memberships set created_at = now() - interval '1 day' where user_id=$1", [a.member]);
      await client.query("update public.member_chapter_memberships set joined_at = now() - interval '1 day' where user_id=$1", [a.member]);
      const later = { user: randomUUID(), session: randomUUID() };
      await seedPerson(client, { ...later, email: "vote-boundary-later@example.invalid", org: a.org, chapter: a.chapter });
      const options = (await client.query("select id from public.member_survey_options where survey_id=$1 order by order_index", [poll])).rows.map((row) => row.id);
      const people = (await client.query(`insert into auth.users(id,email)
        select id,id||'@example.invalid' from (select gen_random_uuid() id from generate_series(1,25)) people returning id`)).rows.map((row) => row.id);
      await client.query(`insert into public.member_survey_responses(survey_id,user_id,option_id)
        select $1, person, case when n<=24 then $2 else $3 end
        from unnest($4::uuid[]) with ordinality as people(person,n)`, [poll,...options,people]);
      expect(await results()).toEqual([]); // Still open, even with enough respondents.
      await asUser(client,a.admin,a.adminSession,"select public.close_vote_campaign('pulse',$1)",[poll]);
      const rows = await results();
      expect(rows).toEqual([{surveyId:poll,title:"pulse chapter english",titleEs:"pulse chapter español",publishedAt:expect.any(String),options:[
        {optionId:options[0],label:"Yes option",labelEs:"Opción sí",votes:24},
        {optionId:options[1],label:"No option",labelEs:"Opción no",votes:1},
      ]}]);
      expect((await client.query("select count(*)::int n from private.campaign_pulse_result_publications where survey_id=$1",[poll])).rows[0].n).toBe(0);
      expect(await results(b.member,b.memberSession,[poll])).toEqual([]);
      expect(await results(later.user,later.session,[poll])).toEqual([]);
      expect(await results(a.member,a.memberSession,[draft,"unknown-survey"])).toEqual([]);
      expect(await results(a.member,a.memberSession,[])).toEqual([]);
      expect(await results(a.member,a.memberSession,[poll])).toEqual(rows);
      expect(await results(a.member,a.memberSession,[poll],rows[0])).toEqual([]);
      await expect(asUser(client,a.member,a.memberSession,"select private.campaign_pulse_result_options($1)",[poll])).rejects.toMatchObject({code:"42501"});
      await client.query("update public.member_survey_responses set option_id=$1 where survey_id=$2",[options[0],poll]);
      expect((await results())[0].options.map((row)=>row.votes)).toEqual([25,0]);
      await client.query("delete from public.member_survey_responses where survey_id=$1 and user_id=$2",[poll,people[0]]);
      expect(await results()).toEqual([]); // 24 total, not a per-answer floor.
      await client.query("insert into public.member_survey_responses(survey_id,user_id,option_id) values($1,$2,$3)",[poll,people[0],options[0]]);
      // #14317: an organization's stricter anonymity floor still
      // withholds a closed survey from members and staff; 25 is the minimum.
      expect((await results())[0].options.map((row)=>row.votes)).toEqual([25,0]);
      await client.query("insert into public.organization_setting_values(organization_id,setting_key,value,updated_by) values($1,'limits.analytics.anonymity_floor','30'::jsonb,$2) on conflict(organization_id,setting_key) do update set value=excluded.value",[a.org,a.admin]);
      expect(await results()).toEqual([]);
      expect((await asUser(client,a.admin,a.adminSession,"select public.get_campaign_pulse_tally($1) value",[poll])).rows[0].value).toMatchObject({resultsPublished:true,options:null});
      await client.query("delete from public.organization_setting_values where organization_id=$1 and setting_key='limits.analytics.anonymity_floor'",[a.org]);
      expect((await results())[0].options.map((row)=>row.votes)).toEqual([25,0]);
      await client.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2",[a.member,a.chapter]);
      expect(await results()).toEqual([]);
    });
  },60_000);

  it("treats a scheduled survey deadline as closure without a staff close or publication", async () => {
    await withFixture(async (client,{a}) => {
      const poll=await author(client,a,{kind:"pulse",scope:"union",publish:true});
      await client.query("update public.organization_memberships set created_at=now()-interval '2 days' where user_id=$1",[a.member]);
      const option=(await client.query("select id from public.member_survey_options where survey_id=$1 order by order_index limit 1",[poll])).rows[0].id;
      await client.query(`with people as (insert into auth.users(id,email)
        select id,id||'@example.invalid' from (select gen_random_uuid() id from generate_series(1,25)) generated returning id)
        insert into public.member_survey_responses(survey_id,user_id,option_id) select $1,id,$2 from people`,[poll,option]);
      await client.query("update public.member_surveys set closes_at=now()-interval '1 hour' where id=$1",[poll]);
      const rows=(await asUser(client,a.member,a.memberSession,"select public.get_member_campaign_pulse_results(p_survey_ids=>$1::text[]) result",[[poll]])).rows[0].result;
      expect(rows).toHaveLength(1);
      expect(rows[0].options.map((row)=>row.votes)).toEqual([25,0]);
      await client.query("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1",[a.member]);
      expect((await asUser(client,a.member,a.memberSession,"select public.get_member_campaign_pulse_results() result")).rows[0].result).toEqual([]);
    });
  },60_000);

  it("bounds the optional survey filter and requires a complete cursor", async () => {
    await withFixture(async (client,{a}) => {
      for(const ids of [Array.from({length:101},(_,n)=>`survey-${n}`),[null],[""],["x".repeat(129)]]) {
        await expect(asUser(client,a.member,a.memberSession,"select public.get_member_campaign_pulse_results(p_survey_ids=>$1::text[])",[ids])).rejects.toMatchObject({code:"22023"});
      }
      await expect(asUser(client,a.member,a.memberSession,"select public.get_member_campaign_pulse_results(now(),null,null)")).rejects.toMatchObject({code:"22023"});
      expect((await asUser(client,a.member,a.memberSession,"select public.get_member_campaign_pulse_results() result")).rows[0].result).toEqual([]);
    });
  },60_000);

  it("stamps the owning organization and keeps another organization's members from reading it", async () => {
    await withFixture(async (client, { a, b }) => {
      const ballot = await author(client, a, { kind: "ballot", scope: "union", publish: true });
      const pulse = await author(client, a, { kind: "pulse", scope: "union", publish: true });
      const chapterBallot = await author(client, a, { kind: "ballot", scope: "chapter", publish: true });
      const owners = (await client.query(
        "select id, organization_id, chapter_id from public.member_ballots where id = any($1) union all select id, organization_id, chapter_id from public.member_surveys where id = $2",
        [[ballot, chapterBallot], pulse],
      )).rows;
      expect(owners).toHaveLength(3);
      for (const row of owners) expect(row.organization_id).toBe(a.org);

      expect(await visibleRows(client, a, ballot, pulse)).toEqual({ ballots: 1, ballot_options: 2, surveys: 1, survey_options: 2 });
      expect(await visibleRows(client, b, ballot, pulse)).toEqual({ ballots: 0, ballot_options: 0, surveys: 0, survey_options: 0 });
      expect((await visibleRows(client, b, chapterBallot, pulse)).ballots).toBe(0);
    });
  }, 60_000);

  it("refuses another organization's vote, pulse response and tally exactly like an unknown campaign", async () => {
    await withFixture(async (client, { a, b }) => {
      const ballot = await author(client, a, { kind: "ballot", scope: "union", publish: true });
      const pulse = await author(client, a, { kind: "pulse", scope: "union", publish: true });
      const ballotOption = (await client.query(
        "select id from public.member_ballot_options where ballot_id=$1 order by order_index limit 1", [ballot],
      )).rows[0].id;
      const pulseOption = (await client.query(
        "select id from public.member_survey_options where survey_id=$1 order by order_index limit 1", [pulse],
      )).rows[0].id;

      const unknown = await asUser(client, b.member, b.memberSession,
        "select public.submit_ballot_vote('no-such-ballot',$1)", [ballotOption]).catch((error) => error);
      const foreign = await asUser(client, b.member, b.memberSession,
        "select public.submit_ballot_vote($1,$2)", [ballot, ballotOption]).catch((error) => error);
      expect(unknown).toMatchObject({ code: "22023", message: "ballot not found" });
      expect(foreign).toMatchObject({ code: unknown.code, message: unknown.message });

      await expect(asUser(client, b.member, b.memberSession,
        "select public.submit_survey_response($1,$2)", [pulse, pulseOption]))
        .rejects.toMatchObject({ code: "22023", message: "pulse not found" });
      await expect(asUser(client, b.member, b.memberSession,
        "select public.get_ballot_tally($1)", [ballot]))
        .rejects.toMatchObject({ code: "22023", message: "ballot not found" });
      expect((await client.query(
        "select count(*)::int n from public.member_ballot_receipts where ballot_id=$1", [ballot],
      )).rows[0].n).toBe(0);

      const vote = (await asUser(client, a.member, a.memberSession,
        "select public.submit_ballot_vote($1,$2) value", [ballot, ballotOption])).rows[0].value;
      expect(vote.receiptCode).toBeTruthy();
      await asUser(client, a.member, a.memberSession, "select public.submit_survey_response($1,$2)", [pulse, pulseOption]);
      const tally = (await asUser(client, a.member, a.memberSession,
        "select public.get_ballot_tally($1) value", [ballot])).rows[0].value;
      expect(tally.totalVotes).toBe(1);
    });
  }, 60_000);

  it("keeps another organization's staff from listing, editing, publishing or closing the campaign", async () => {
    await withFixture(async (client, { a, b }) => {
      const draft = await author(client, a, { kind: "ballot", scope: "union", publish: false });
      const open = await author(client, a, { kind: "pulse", scope: "union", publish: true });

      const foreignRegistry = (await asUser(client, b.admin, b.adminSession,
        "select public.get_staff_vote_campaigns() value")).rows[0].value;
      expect(foreignRegistry.canManageUnion).toBe(true);
      expect(foreignRegistry.campaigns.map((row) => row.id)).not.toEqual(expect.arrayContaining([draft]));
      expect(foreignRegistry.campaigns.map((row) => row.id)).not.toEqual(expect.arrayContaining([open]));

      await expect(asUser(client, b.admin, b.adminSession,
        "select public.publish_vote_campaign('ballot',$1)", [draft]))
        .rejects.toMatchObject({ code: "22023", message: "campaign not found" });
      await expect(asUser(client, b.admin, b.adminSession,
        "select public.close_vote_campaign('pulse',$1)", [open]))
        .rejects.toMatchObject({ code: "22023", message: "campaign not found" });
      await expect(asUser(client, b.admin, b.adminSession,
        "select public.save_vote_campaign_draft('ballot',$1,'union','Hijack title','Titulo robado',now() + interval '7 days',10,'','',$2::jsonb)",
        [draft, OPTIONS]))
        .rejects.toMatchObject({ code: "22023", message: "campaign not found" });

      const state = (await client.query(
        "select (select campaign_state from public.member_ballots where id=$1) ballot, (select campaign_state from public.member_surveys where id=$2) pulse, (select title from public.member_ballots where id=$1) title",
        [draft, open],
      )).rows[0];
      expect(state).toEqual({ ballot: "draft", pulse: "open", title: "ballot union english" });

      const ownRegistry = (await asUser(client, a.admin, a.adminSession,
        "select public.get_staff_vote_campaigns() value")).rows[0].value;
      expect(ownRegistry.campaigns.map((row) => row.id)).toEqual(expect.arrayContaining([draft, open]));
    });
  }, 60_000);

  it("refuses ownerless or mismatched owners and quarantines a legacy ownerless campaign", async () => {
    await withFixture(async (client, { a, b }) => {
      await expect(asPostgres(client,
        `insert into public.member_ballots (id,title,closes_at,active,campaign_state,order_index,quorum_target)
         values ('vote-boundary-ownerless','Ownerless',now() + interval '1 day',true,'open',9921001,10)`))
        .rejects.toMatchObject({ code: "42501" });
      await expect(asPostgres(client,
        `insert into public.member_surveys (id,title,closes_at,active,campaign_state,order_index,chapter_id,organization_id)
         values ('vote-boundary-mismatch','Mismatch',now() + interval '1 day',true,'open',9921002,$1,$2)`,
        [a.chapter, b.org]))
        .rejects.toMatchObject({ code: "42501" });

      const owned = await author(client, a, { kind: "pulse", scope: "union", publish: true });
      await expect(asPostgres(client,
        "update public.member_surveys set organization_id=$2 where id=$1", [owned, b.org]))
        .rejects.toMatchObject({ code: "42501" });

      await client.query("alter table public.member_ballots disable trigger b10_vote_campaign_organization");
      await client.query(
        `insert into public.member_ballots (id,title,closes_at,active,campaign_state,order_index,quorum_target)
         values ('vote-boundary-legacy','Legacy',now() + interval '1 day',true,'open',9921003,10)`,
      );
      await client.query("alter table public.member_ballots enable trigger b10_vote_campaign_organization");
      await client.query(
        "insert into public.member_ballot_options (id,ballot_id,label,order_index) values ('vote-boundary-legacy-yes','vote-boundary-legacy','Yes',1)",
      );
      for (const tenant of [a, b]) {
        expect((await visibleRows(client, tenant, "vote-boundary-legacy", "none")).ballots).toBe(0);
        await expect(asUser(client, tenant.member, tenant.memberSession,
          "select public.submit_ballot_vote('vote-boundary-legacy','vote-boundary-legacy-yes')"))
          .rejects.toMatchObject({ code: "22023", message: "ballot not found" });
        const registry = (await asUser(client, tenant.admin, tenant.adminSession,
          "select public.get_staff_vote_campaigns() value")).rows[0].value;
        expect(registry.campaigns.map((row) => row.id)).not.toContain("vote-boundary-legacy");
      }
    });
  }, 60_000);

  it("pages the registry with a page size and cursor, keeping counts and the boundary", async () => {
    await withFixture(async (client, { a, b }) => {
      const authored = [];
      for (const [kind, publish, close] of [
        ["ballot", false, false], ["pulse", false, false], ["ballot", false, false],
        ["ballot", true, false], ["pulse", true, false],
        ["ballot", true, true], ["pulse", true, true],
      ]) {
        const id = await author(client, a, { kind, scope: "union", publish });
        if (close) await asUser(client, a.admin, a.adminSession, "select public.close_vote_campaign($1,$2)", [kind, id]);
        authored.push(id);
      }
      const read = async (tenant, state, limit, cursor) => (await asUser(client, tenant.admin, tenant.adminSession,
        "select public.get_staff_vote_campaigns($1,$2,$3::jsonb) value", [state, limit, cursor ? JSON.stringify(cursor) : null])).rows[0].value;

      const whole = await read(a, null, 100, null);
      expect(whole.counts).toEqual({ all: 7, draft: 3, open: 2, closed: 2 });
      expect(whole.nextCursor).toBeNull();
      expect(whole.campaigns.map((row) => row.state)).toEqual(["draft", "draft", "draft", "open", "open", "closed", "closed"]);
      expect(new Set(whole.campaigns.map((row) => row.id))).toEqual(new Set(authored));

      const walked = [];
      let cursor = null;
      let pages = 0;
      do {
        const page = await read(a, null, 2, cursor);
        expect(page.campaigns.length).toBeLessThanOrEqual(2);
        expect(page.limit).toBe(2);
        expect(page.counts).toEqual(whole.counts);
        expect(page.canManageUnion).toBe(true);
        walked.push(...page.campaigns.map((row) => row.id));
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor && pages < 10);
      expect(pages).toBe(4);
      expect(walked).toEqual(whole.campaigns.map((row) => row.id));

      const open = await read(a, "open", 50, null);
      expect(open.campaigns.map((row) => row.state)).toEqual(["open", "open"]);
      expect(open.counts).toEqual(whole.counts);
      expect((await read(a, null, 0, null)).campaigns).toHaveLength(1);
      expect((await read(a, null, 1000, null)).limit).toBe(100);
      const defaulted = (await asUser(client, a.admin, a.adminSession, "select public.get_staff_vote_campaigns() value")).rows[0].value;
      expect(defaulted.limit).toBe(50);
      expect(defaulted.campaigns.map((row) => row.id)).toEqual(whole.campaigns.map((row) => row.id));

      await expect(asUser(client, a.admin, a.adminSession,
        "select public.get_staff_vote_campaigns(null, 2, $1::jsonb)", [JSON.stringify({ rank: "x", closesAt: "soon", kind: "ballot", id: "b" })]))
        .rejects.toMatchObject({ code: "22023" });
      await expect(asUser(client, a.admin, a.adminSession,
        "select public.get_staff_vote_campaigns(null, 2, $1::jsonb)", [JSON.stringify({ ...whole.nextCursor, rank: 0, closesAt: new Date().toISOString(), kind: "survey", id: "b" })]))
        .rejects.toMatchObject({ code: "22023" });
      await expect(asUser(client, a.admin, a.adminSession, "select public.get_staff_vote_campaigns('archived')"))
        .rejects.toMatchObject({ code: "22023" });

      const foreign = await read(b, null, 100, null);
      expect(foreign.counts).toEqual({ all: 0, draft: 0, open: 0, closed: 0 });
      expect(foreign.campaigns).toEqual([]);
      await expect(asUser(client, a.member, a.memberSession, "select public.get_staff_vote_campaigns(null, 2, null)"))
        .rejects.toMatchObject({ code: "42501" });
    });
  }, 60_000);
});

live("multi-pick secret ballots on a disposable database", () => {
  it.each([false, true])("mixes old and new choices together on the recent run (receipt removed: %s)", async (removeReceipt) => {
    await withFixture(async (client, { a }) => {
      const options = [["First", "Primera"], ["Second", "Segunda"], ["Third", "Tercera"]]
        .map(([labelEn, labelEs]) => ({ labelEn, labelEs }));
      const ballot = (await asUser(client, a.admin, a.adminSession,
        "select public.save_vote_campaign_draft('ballot',null,'chapter','Mixing proof','Prueba de mezcla',now() + interval '7 days',2,'','',$1::jsonb) value",
        [JSON.stringify({ maxSelections: 2, options })])).rows[0].value.id;
      await asUser(client, a.admin, a.adminSession, "select public.publish_vote_campaign('ballot',$1)", [ballot]);
      const ids = (await client.query("select id from public.member_ballot_options where ballot_id=$1 order by order_index", [ballot])).rows.map(({ id }) => id);
      const cast = (user, session, choices) => asUser(client, user, session,
        "select public.submit_ballot_choices($1,$2::text[]) value", [ballot, choices]);
      // Give each cast and mix its own subtransaction, so old and new rows
      // have different insertion transaction IDs without committing fixtures.
      const recentMix = () => asPostgres(client, "select private.mix_recent_ballot_choices()");
      await cast(a.member, a.memberSession, ids.slice(0, 2));
      await recentMix();
      const second = (await cast(a.admin, a.adminSession, ids.slice(1))).rows[0].value.receiptCode;
      if (removeReceipt) {
        await client.query("delete from public.member_ballot_receipts where ballot_id=$1 and receipt_code=$2", [ballot, second]);
      }
      const counts = async () => (await client.query(
        `select count(distinct xmin::text)::int as batches, count(*)::int as picks,
                count(*) filter (where counts_for_turnout)::int as voters
           from public.member_ballot_choices where ballot_id=$1`, [ballot])).rows[0];
      expect(await counts()).toEqual({ batches: 2, picks: 4, voters: 2 });
      await recentMix();
      expect(await counts()).toEqual({ batches: 1, picks: 4, voters: 2 });
      const readMixedRows = async () => (await client.query(
        "select id, xmin::text as batch from public.member_ballot_choices where ballot_id=$1 order by id", [ballot])).rows;
      const mixed = await readMixedRows();
      await recentMix();
      expect(await readMixedRows()).toEqual(mixed);
    });
  }, 60_000);

  it("counts three picks as one secret ballot and refuses an extra, repeated, or foreign pick", async () => {
    await withFixture(async (client, { a, b }) => {
      const options = Array.from({ length: 7 }, (_, i) => ({ labelEn: `Candidate ${i + 1}`, labelEs: `Candidatura ${i + 1}` }));
      const create = (maxSelections, entries = options, kind = "ballot") => asUser(client, a.admin, a.adminSession,
        "select public.save_vote_campaign_draft($1,null,'chapter','At-large election','Elección general',now() + interval '7 days',$2,'','',$3::jsonb) value",
        [kind, kind === "ballot" ? 2 : null, JSON.stringify(kind === "ballot" ? { maxSelections, options: entries } : entries)]);
      await expect(create(8)).rejects.toMatchObject({ code: "22023", message: "invalid ballot selection limit" });
      await expect(create(0)).rejects.toMatchObject({ code: "22023", message: "invalid ballot selection limit" });
      await expect(create(2, Array(101).fill(options[0]))).rejects.toMatchObject({ code: "22023" });
      await expect(create(2, Array(21).fill(options[0]), "pulse")).rejects.toMatchObject({ code: "22023" });
      const large = (await create(100, Array(100).fill(options[0]))).rows[0].value.id;
      const ballot = (await create(3)).rows[0].value.id;
      const registry = (await asUser(client, a.admin, a.adminSession, "select public.get_staff_vote_campaigns() value")).rows[0].value;
      expect(registry.campaigns.find((row) => row.id === ballot).maxSelections).toBe(3);
      expect(registry.campaigns.find((row) => row.id === large).options).toHaveLength(100);
      await asUser(client, a.admin, a.adminSession, "select public.publish_vote_campaign('ballot',$1)", [ballot]);
      const selectionLimit = (tenant) => asUser(client, tenant.member, tenant.memberSession,
        "select max_selections from public.member_ballots where id=$1", [ballot]);
      expect((await selectionLimit(a)).rows).toEqual([{ max_selections: 3 }]);
      expect((await selectionLimit(b)).rows).toEqual([]);
      const homeBallots = async (tenant) => (await asUser(client, tenant.member, tenant.memberSession,
        "select public.get_member_home_bootstrap(now() - interval '7 days', array['member_ballots']) -> 'member_ballots' as ballots")).rows[0].ballots;
      expect(await homeBallots(a)).toContainEqual(expect.objectContaining({ id: ballot, max_selections: 3 }));
      expect(await homeBallots(b)).not.toContainEqual(expect.objectContaining({ id: ballot }));
      // Special officer-removal votes have fixed yes/no choices and never
      // permit a member to select both. The table rejects it even for staff's
      // definer path.
      await expect(asPostgres(client, `
        insert into public.member_ballots
          (id, title, body, closes_at, active, order_index, quorum_target, chapter_id, campaign_state,
           ballot_type, target_officer_name, target_officer_role, removal_reason, max_selections)
        values ('invalid-removal-' || $1, 'Officer removal', '', now() + interval '7 days', false, 99219, 2, $1, 'draft',
          'officer_removal', 'Sample Officer', 'steward', 'Documented fixture reason', 2)
      `, [a.chapter])).rejects.toMatchObject({ code: "23514", constraint: "member_ballots_max_selections_check" });
      const ids = (await client.query("select id from public.member_ballot_options where ballot_id=$1 order by order_index", [ballot])).rows.map((row) => row.id);
      const vote = (choices, tenant = a) => asUser(client, tenant.member, tenant.memberSession,
        "select public.submit_ballot_choices($1,$2::text[]) value", [ballot, choices]);
      await expect(vote(ids.slice(0, 4))).rejects.toMatchObject({ code: "22023", message: "invalid ballot selection count" });
      await expect(vote([ids[0], ids[0]])).rejects.toMatchObject({ code: "22023", message: "invalid option for this ballot" });
      const other = (await client.query("select id from public.member_ballot_options where ballot_id=$1 limit 1", [large])).rows[0].id;
      await expect(vote([ids[0], other])).rejects.toMatchObject({ code: "22023", message: "invalid option for this ballot" });
      await expect(vote(ids.slice(0, 3), b)).rejects.toMatchObject({ code: "22023", message: "ballot not found" });
      // #11547: a one-choice cast on this ballot is refused and writes nothing,
      // so the voter can still cast every choice they are owed.
      const written = async () => (await client.query(
        `select (select count(*)::int from public.member_ballot_receipts where ballot_id = $1) as receipts,
                (select count(*)::int from public.member_ballot_choices where ballot_id = $1) as choices`, [ballot])).rows[0];
      await expect(asUser(client, a.member, a.memberSession, "select public.submit_ballot_vote($1,$2)", [ballot, ids[0]]))
        .rejects.toMatchObject({ code: "22023", message: "this ballot allows several choices; update the app or vote on the web" });
      expect(await written()).toEqual({ receipts: 0, choices: 0 });
      const receipt = (await vote(ids.slice(0, 3))).rows[0].value.receiptCode;
      expect(receipt).toMatch(/^SG-/);
      await expect(vote([ids[3]])).rejects.toMatchObject({ code: "22023", message: "your vote is already recorded" });
      // #11547: the single-choice cast refuses a multi-pick ballot before the
      // receipt check, so an older one-radio app can never finalize one pick.
      await expect(asUser(client, a.member, a.memberSession, "select public.submit_ballot_vote($1,$2)", [ballot, ids[3]]))
        .rejects.toMatchObject({ code: "22023", message: "this ballot allows several choices; update the app or vote on the web" });
      const tally = async () => (await asUser(client, a.member, a.memberSession,
        "select public.get_ballot_tally($1) value", [ballot])).rows[0].value;
      expect(await tally()).toMatchObject({ totalVotes: 1, options: null });

      await expect(asUser(client, a.member, a.memberSession,
        "select option_id from public.member_ballot_choices where ballot_id=$1", [ballot])).rejects.toMatchObject({ code: "42501" });
      const { rows: [shape] } = await client.query(`
        select
          (select array_agg(column_name::text order by column_name) from information_schema.columns
           where table_schema = 'public' and table_name = 'member_ballot_choices') as choices,
          (select count(*)::int from public.member_ballot_receipts where ballot_id = $1 and receipt_code = $2) as receipts
      `, [ballot, receipt]);
      expect(shape).toEqual({ choices: ["ballot_id", "counts_for_turnout", "id", "option_id", "stress_run_id"], receipts: 1 });
      const verified = (await asUser(client, b.member, b.memberSession,
        "select public.verify_ballot_receipt($1) value", [receipt])).rows[0].value;
      expect(verified).toEqual({ found: true, counted: true, ballotTitle: "At-large election", issuedAt: expect.any(String) });
      await asUser(client, a.admin, a.adminSession, "select public.close_vote_campaign('ballot',$1)", [ballot]);
      await client.query("delete from public.member_ballot_receipts where ballot_id = $1 and receipt_code = $2", [ballot, receipt]);
      expect(await tally()).toMatchObject({
        totalVotes: 1,
        options: ids.map((optionId, index) => ({ optionId, votes: index < 3 ? 1 : 0 })),
      });
    });
  }, 60_000);
});
