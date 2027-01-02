// @vitest-environment node
// #13406: the member Vitals surveys ring's read. It counts the surveys offered
// to the caller in a range since they joined, open or closed, and the ones the
// caller submitted, and nothing about any other member. A closed survey's
// close time is its closing date or its first staff close since it was last
// reopened, never a later staff edit or a second close. Seed/import offerings
// need no publication audit (20261211021500). The join is the first join.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SIG = "public.get_member_survey_participation(timestamptz,timestamptz)";

async function proofReader(db) {
  const path = process.env.MEMBER_SURVEY_PROOF_READER_SQL;
  if (!path && process.env.MEMBER_SURVEY_PROOF_PREDECESSOR !== "1") return;
  const original = readFileSync(path || new URL("../supabase/migrations/20261209111141_member_survey_participation_read.sql", import.meta.url), "utf8");
  const definition = original.match(/create (?:or replace )?function public\.get_member_survey_participation[\s\S]*?\$function\$;/)?.[0];
  if (!definition) throw new Error("member survey proof reader definition missing");
  await db.query(definition.replace("create function", "create or replace function"));
}

async function member(db, org, chapter = null, joinedDaysAgo = 365) {
  const user = randomUUID();
  const session = randomUUID();
  await db.query("insert into auth.users(id,email) values($1,$2)", [user, `${user}@example.invalid`]);
  await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, user]);
  if (org) {
    await db.query("insert into public.organization_memberships(organization_id,user_id,status,created_at) values($1,$2,'active',now() - make_interval(days => $3::int))", [org, user, joinedDaysAgo]);
  }
  if (chapter) {
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
  }
  await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
  return { sub: user, session_id: session, role: "authenticated", aal: "aal2" };
}

// A survey is created when it opens (or now), so its staff history follows it.
async function survey(db, org, { chapter = null, status = "open", opens = null, closes = null, updated = null, created = null }) {
  const id = randomUUID();
  await db.query(
    `insert into public.organization_surveys(id,organization_id,chapter_id,title,status,opens_at,closes_at,updated_at,created_at)
     values($1,$2,$3,'Participation proof',$4,$5::timestamptz,$6::timestamptz,coalesce($7::timestamptz,now()),
       least(coalesce($8::timestamptz,$5::timestamptz,now()),now()))`,
    [id, org, chapter, status, opens, closes, updated, created],
  );
  return id;
}

// A staff action on a survey, as its audit event, the given days ago.
async function staffEvent(db, org, surveyId, eventType, daysAgo, actor) {
  await db.query(
    `insert into public.organization_audit_events(organization_id,event_type,idempotency_key,metadata,created_at,actor_user_id)
     values($1::uuid,$7,$2::uuid,jsonb_build_object('organizationId',$5::text,'surveyId',$3::text),now() - make_interval(days => $4::int),$6::uuid)`,
    [org, randomUUID(), surveyId, daysAgo, org, actor, eventType],
  );
}

async function publishedThenClosed(db, org, surveyId, publishedDaysAgo, closedDaysAgo, actor) {
  await staffEvent(db, org, surveyId, "survey_published", publishedDaysAgo, actor);
  await staffEvent(db, org, surveyId, "survey_closed", closedDaysAgo, actor);
}

async function answer(db, org, surveyId, user, status = "submitted") {
  await db.query(
    `insert into public.organization_survey_sessions(organization_id,survey_id,respondent_user_id,status,submitted_at)
     values($1,$2,$3,$4,case when $4='submitted' then now() end)`,
    [org, surveyId, user, status],
  );
}

live("member survey participation", () => {
  it("counts the caller's offered and submitted surveys in the range, open or closed, and nobody else's", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    const scope = async (claims) => {
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)]);
      await db.query("set local role authenticated");
    };
    const read = async (from, to) => (await db.query(
      "select public.get_member_survey_participation($1::timestamptz,$2::timestamptz) as result", [from, to],
    )).rows[0].result;
    try {
      await db.query("begin");
      // A proof-only switch restores Main's reader inside this rollback-only
      // transaction. The same behavioral assertions must fail on that reader.
      await proofReader(db);
      await db.query("set local statement_timeout = '15s'");
      const org = randomUUID(), other = randomUUID();
      await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Survey One'),($2::uuid,$2::text,'Survey Two')", [org, other]);
      const chapter = `survey-${org}`, sibling = `survey-sib-${org}`, otherChapter = `survey-${other}`;
      await db.query("insert into public.chapters(id,slug,name,organization_id,order_index) values($1,$1,$1,$2,9910),($3,$3,$3,$2,9911),($4,$4,$4,$5,9912)", [chapter, org, sibling, otherChapter, other]);
      const alice = await member(db, org, chapter);
      const carol = await member(db, org, chapter);
      const dave = await member(db, org, chapter, 15);
      const erin = await member(db, org);
      // The staff account that closes surveys in this world (its own counts are not read).
      const steward = await member(db, org, sibling);
      const bob = await member(db, other, otherChapter);
      const outsider = await member(db);
      // Frank first joined a year ago, was removed and re-admitted 5 days ago:
      // re-admission keeps his first join, so he is counted from it (intended).
      const frank = await member(db, org, chapter);
      await db.query("update public.organization_memberships set status='revoked', revoked_at=now() - interval '30 days' where organization_id=$1 and user_id=$2", [org, frank.sub]);
      await db.query("update public.organization_memberships set status='active', revoked_at=null where organization_id=$1 and user_id=$2", [org, frank.sub]);

      const acl = (await db.query(`select has_function_privilege('anon','${SIG}','execute') as anonymous, has_function_privilege('service_role','${SIG}','execute') as service, has_function_privilege('authenticated','${SIG}','execute') as member`)).rows[0];
      expect(acl).toEqual({ anonymous: false, service: false, member: true });

      // The range: the last 60 days up to tomorrow.
      const from = (await db.query("select (now() - interval '60 days') as t")).rows[0].t.toISOString();
      const to = (await db.query("select (now() + interval '1 day') as t")).rows[0].t.toISOString();
      const ago = (days) => `now() - interval '${days} days'`;
      const at = async (expr) => (await db.query(`select (${expr}) as t`)).rows[0].t.toISOString();

      // Offered to Alice in the range:
      const openNow = await survey(db, org, { opens: await at(ago(10)) });                                   // open, answered
      const closedInRange = await survey(db, org, { status: "closed", opens: await at(ago(50)), closes: await at(ago(20)) }); // closed this range, answered
      const windowPassed = await survey(db, org, { opens: await at(ago(40)), closes: await at(ago(5)) });      // still 'open' but its window ended, not answered
      const ownChapter = await survey(db, org, { chapter });                                                  // her chapter, in progress only
      const startedBefore = await survey(db, org, { opens: await at(ago(200)) });                              // open since before the range, answered
      const staffClosed = await survey(db, org, { status: "closed", opens: await at(ago(30)) });               // staff closed it 10 days ago
      await publishedThenClosed(db, org, staffClosed, 30, 10, steward.sub);
      // An unpublished draft closed before the range, then reopened 20 days
      // ago and closed 10 days ago: reopening opens it to members too.
      const reopened = await survey(db, org, { status: "closed", opens: await at(ago(120)) });
      await staffEvent(db, org, reopened, "survey_closed", 90, steward.sub);
      await staffEvent(db, org, reopened, "survey_reopened", 20, steward.sub);
      await staffEvent(db, org, reopened, "survey_closed", 10, steward.sub);
      // Not offered to Alice in the range:
      await survey(db, org, { status: "draft" });
      await survey(db, org, { chapter: sibling });
      await survey(db, org, { opens: await at("now() + interval '3 days'") });
      await survey(db, org, { opens: await at(ago(200)), closes: await at(ago(90)) });
      await survey(db, org, { status: "closed", opens: await at(ago(200)), updated: await at(ago(80)) });     // no known close time
      // Staff closed it 90 days ago; a staff save today moved updated_at, not its close time.
      const drifted = await survey(db, org, { status: "closed", opens: await at(ago(120)) });
      await publishedThenClosed(db, org, drifted, 120, 90, steward.sub);
      // Closed 90 days ago and closed AGAIN 5 days ago (no status check on close): still closed 90 days ago.
      const closedTwice = await survey(db, org, { status: "closed", opens: await at(ago(120)) });
      await publishedThenClosed(db, org, closedTwice, 120, 90, steward.sub);
      await staffEvent(db, org, closedTwice, "survey_closed", 5, steward.sub);
      // A legacy closed row with no recorded prior status: publication audits
      // cannot distinguish an imported offering from a directly closed draft.
      // Preserve Main's treatment of that history rather than guessing.
      const closedDraft = await survey(db, org, { status: "closed", created: await at(ago(40)), closes: await at(ago(5)) });
      await staffEvent(db, org, closedDraft, "survey_closed", 10, steward.sub);
      // Irrelevant publication events must not change this legacy treatment.
      await staffEvent(db, other, closedDraft, "survey_published", 20, bob.sub);
      await staffEvent(db, org, closedDraft, "survey_published", 50, steward.sub);
      // A pre-creation close must not hide a legitimately offered survey.
      await staffEvent(db, org, staffClosed, "survey_closed", 90, steward.sub);
      // Due later, but staff closed it early, before the range.
      const closedEarly = await survey(db, org, { status: "closed", opens: await at(ago(120)), closes: await at("now() + interval '30 days'") });
      await publishedThenClosed(db, org, closedEarly, 120, 90, steward.sub);
      const otherOrg = await survey(db, other, {});

      await answer(db, org, openNow, alice.sub);
      await answer(db, org, closedInRange, alice.sub);
      await answer(db, org, startedBefore, alice.sub);
      await answer(db, org, ownChapter, alice.sub, "in_progress");
      await answer(db, org, windowPassed, carol.sub);
      await answer(db, org, openNow, dave.sub);
      await answer(db, org, drifted, alice.sub);
      await answer(db, org, closedTwice, alice.sub);
      await answer(db, org, closedDraft, alice.sub);
      await answer(db, other, otherOrg, bob.sub);

      await scope(alice);
      expect(await read(from, to)).toEqual({ from: expect.any(String), to: expect.any(String), offered: 8, answered: 4 });
      await scope(carol);
      expect(await read(from, to)).toMatchObject({ offered: 8, answered: 1 });
      await scope(frank);
      expect(await read(from, to)).toMatchObject({ offered: 8, answered: 0 });
      // Dave joined 15 days ago: the survey that closed 20 days ago was never his to answer.
      await scope(dave);
      expect(await read(from, to)).toMatchObject({ offered: 7, answered: 1 });
      // Erin has no chapter: the member survey list gives her no surveys, and the ring agrees.
      await scope(erin);
      expect(await read(from, to)).toMatchObject({ offered: 0, answered: 0 });
      const erinList = (await db.query("select public.get_member_engagement_snapshot() -> 'surveys' as surveys")).rows[0].surveys;
      expect(erinList).toEqual([]);
      await scope(bob);
      expect(await read(from, to)).toMatchObject({ offered: 1, answered: 1 });
      await scope(outsider);
      expect(await read(from, to)).toMatchObject({ offered: 0, answered: 0 });

      await scope(alice);
      for (const [a, b] of [[to, from], [from, null], ["2025-01-01T00:00:00Z", "2026-12-01T00:00:00Z"]]) {
        await db.query("savepoint bad_range");
        await expect(read(a, b)).rejects.toMatchObject({ code: "22023" });
        await db.query("rollback to savepoint bad_range");
      }
      await scope({ ...alice, session_id: randomUUID(), aal: "aal1" });
      await db.query("savepoint denied");
      await expect(read(from, to)).rejects.toMatchObject({ code: "42501" });
      await db.query("rollback to savepoint denied");
    } finally {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });

  it("keeps seeded and imported offerings with and without responses when staff close them", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    const as = async (claims) => {
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)]);
      await db.query("set local role authenticated");
    };
    const read = async () => (await db.query("select public.get_member_survey_participation(now() - interval '60 days', now() + interval '1 day') as value")).rows[0].value;
    try {
      await db.query("begin");
      await proofReader(db);
      const org = randomUUID(), chapter = `seeded-survey-${org}`;
      await db.query("insert into public.organizations(id,slug,name) values($1,$2,'Seeded survey proof')", [org, chapter]);
      await db.query("insert into public.chapters(id,slug,name,organization_id,order_index) values($1,$1,$1,$2,9913)", [chapter, org]);
      const respondent = await member(db, org, chapter);
      const nonrespondent = await member(db, org, chapter);
      const staff = await member(db, org, chapter);
      await db.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2)", [org, staff.sub]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), staff.sub]);
      const opened = (await db.query("select now() - interval '30 days' as value")).rows[0].value.toISOString();
      const closing = (await db.query("select now() + interval '30 days' as value")).rows[0].value.toISOString();
      // Matches the seed/import mechanism: directly open rows and sessions,
      // including one offering with no response and no scheduled closing date.
      const seeded = await survey(db, org, { chapter, opens: opened, closes: closing });
      const imported = await survey(db, org, { chapter, opens: opened });
      await answer(db, org, seeded, respondent.sub);
      await as(respondent);
      expect(await read()).toMatchObject({ offered: 2, answered: 1 });
      await as(nonrespondent);
      expect(await read()).toMatchObject({ offered: 2, answered: 0 });
      await as(staff);
      await db.query("select public.close_organization_survey($1)", [seeded]);
      await db.query("select public.close_organization_survey($1)", [imported]);
      await as(respondent);
      expect(await read()).toMatchObject({ offered: 2, answered: 1 });
      await as(nonrespondent);
      expect(await read()).toMatchObject({ offered: 2, answered: 0 });
      await db.query("reset role");
      expect((await db.query("select count(*)::int value from public.organization_audit_events where organization_id=$1 and event_type in ('survey_published','survey_reopened')", [org])).rows[0].value).toBe(0);
    } finally {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });
});
