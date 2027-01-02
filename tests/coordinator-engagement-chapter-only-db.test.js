// @vitest-environment node
//
// An earlier access fix (#14650):
// live proof in an owned disposable database
// (RUN_COORDINATOR_ENGAGEMENT_CHAPTER_ONLY_DB_TESTS=1 plus a loopback
// SUPABASE_DB_URL in the 55000-59999 disposable port block).
//
// A grievance coordinator whose only organization-wide grant is coordinator
// creates and sends surveys and live polls to a chapter, and the server
// refuses every organization-wide audience: a survey with no chapter, a
// distribution or reminder of an organization-wide survey, reopening one, a
// live poll for the organization or a roster, opening an organization-wide
// poll, and roster eligibility outside the poll's chapter. Closing stays open.
// Every other role's reach is unchanged, and so is a coordinator who also
// holds another organization-wide grant. Each case runs in one transaction
// as the authenticated role and rolls back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { expect, it } from "vitest";

const live = process.env.RUN_COORDINATOR_ENGAGEMENT_CHAPTER_ONLY_DB_TESTS === "1" ? it : it.skip;
const REFUSED = { code: "42501", hint: "coordinator-chapter-only" };
const ONE_OFF_READY = JSON.stringify({ cadence: "one_off", operationsState: "ready" });

async function connect() {
  const url = new URL(process.env.SUPABASE_DB_URL);
  expect(["localhost", "127.0.0.1"]).toContain(url.hostname);
  expect(Number(url.port)).toBeGreaterThanOrEqual(55000);
  expect(Number(url.port)).toBeLessThanOrEqual(59999);
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  await client.query("set statement_timeout = '10s'");
  return client;
}

async function world(c) {
  const org = randomUUID();
  const chapterA = `proof-a-${org}`;
  const chapterB = `proof-b-${org}`;
  await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org, chapterA]);
  await c.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values ($1,$1,$1,'proof',$2,9900),($3,$3,$3,'proof',$2,9901)", [chapterA, org, chapterB]);
  return { org, chapterA, chapterB };
}

async function person(c, w, chapter = w.chapterA, roles = []) {
  const id = randomUUID();
  const session = randomUUID();
  // Fixtures are written as the database owner, whatever role a case is acting as.
  await c.query("reset role");
  await c.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
  await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
  await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [w.org, id]);
  await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
  await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
  if (roles.length) {
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    for (const role of roles) {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,$3) on conflict do nothing", [w.org, id, role]);
    }
  }
  return { id, session };
}

async function become(c, who) {
  await c.query("reset role");
  await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: who.id, role: "authenticated", aal: "aal2", session_id: who.session })]);
  await c.query("set local role authenticated");
}

async function one(c, sql, args = []) {
  const { rows: [row] } = await c.query(sql, args);
  return row ? Object.values(row)[0] : undefined;
}

// An expected refusal aborts the transaction; keep it inside a savepoint.
async function refuses(c, sql, args) {
  await c.query("savepoint refuse");
  await expect(c.query(sql, args)).rejects.toMatchObject(REFUSED);
  await c.query("rollback to refuse");
}

const survey = (title, chapterId = null, extra = {}) => JSON.stringify({
  title, chapterId, privacyMinResponses: 3,
  questions: [{ type: "paragraph", label: "How are we doing?", required: true }],
  ...extra,
});
const poll = (eligibility, chapterId = undefined) => JSON.stringify({
  title: "Chapter vote", description: "Scope proof", eligibility, resultsVisibility: "after_close",
  options: [{ label: "Yes" }, { label: "No" }], ...(chapterId === undefined ? {} : { chapterId }),
});

async function inTransaction(fn) {
  const db = await connect();
  await db.query("begin");
  try { await fn(db); } finally { await db.query("rollback"); await db.end(); }
}

live("a coordinator-only caller creates and sends surveys to a chapter and is refused the whole organization", () => inTransaction(async (db) => {
  const w = await world(db);
  const coordinator = await person(db, w, w.chapterA, ["coordinator"]);
  for (let index = 0; index < 3; index++) await person(db, w, w.chapterA);
  await become(db, coordinator);

  expect(await one(db, "select public.get_engagement_audience_scope()")).toEqual({ chapterOnly: true });
  await refuses(db, "select public.save_organization_survey_draft($1)", [survey("Whole local")]);
  await refuses(db, "select public.publish_organization_survey_with_operations($1,$2)", [survey("Whole local now"), ONE_OFF_READY]);

  const draft = await one(db, "select public.save_organization_survey_draft($1)", [survey("Chapter A shifts", w.chapterA)]);
  // Moving a chapter draft to the whole organization is refused too.
  await refuses(db, "select public.save_organization_survey_draft($1)", [survey("Chapter A shifts", null, { id: draft.id })]);
  await db.query("select public.publish_organization_survey_with_operations($1,$2)", [survey("Chapter A shifts", w.chapterA, { id: draft.id }), ONE_OFF_READY]);
  await db.query("select public.prepare_organization_survey_distribution($1, null)", [draft.id]);
  await db.query("select public.queue_organization_survey_reminders($1)", [draft.id]);
  await db.query("reset role");
  const deliveries = await one(db, "select count(*)::int from public.organization_survey_deliveries where survey_id = $1", [draft.id]);
  expect(deliveries).toBeGreaterThan(0);
}));

live("a coordinator-only caller cannot send, remind or reopen an organization-wide survey, and can still close it", () => inTransaction(async (db) => {
  const w = await world(db);
  const admin = await person(db, w, w.chapterA, ["admin"]);
  const coordinator = await person(db, w, w.chapterA, ["coordinator"]);
  for (let index = 0; index < 3; index++) await person(db, w, w.chapterB);
  await become(db, admin);
  const wide = await one(db, "select public.save_organization_survey_draft($1)", [survey("Whole local survey")]);
  await db.query("select public.publish_organization_survey_with_operations($1,$2)", [survey("Whole local survey", null, { id: wide.id }), ONE_OFF_READY]);
  const second = await one(db, "select public.save_organization_survey_draft($1)", [survey("Second whole local survey")]);
  await db.query("select public.publish_organization_survey_with_operations($1,$2)", [survey("Second whole local survey", null, { id: second.id }), ONE_OFF_READY]);
  await db.query("select public.prepare_organization_survey_distribution($1, null)", [second.id]);

  await become(db, coordinator);
  await refuses(db, "select public.prepare_organization_survey_distribution($1, null)", [wide.id]);
  await refuses(db, "select public.queue_organization_survey_reminders($1)", [second.id]);
  await db.query("select public.close_organization_survey($1)", [wide.id]);
  await refuses(db, "select public.reopen_organization_survey($1)", [wide.id]);
  await db.query("reset role");
  expect(await one(db, "select count(*)::int from public.organization_survey_deliveries where survey_id = $1", [wide.id])).toBe(0);
  expect(await one(db, "select count(*)::int from public.engagement_delivery_outbox where source_id = $1 and delivery_kind = 'survey_reminder'", [second.id])).toBe(0);
}));

live("a coordinator-only caller runs live polls for one chapter only", () => inTransaction(async (db) => {
  const w = await world(db);
  const admin = await person(db, w, w.chapterA, ["admin"]);
  const coordinator = await person(db, w, w.chapterA, ["coordinator"]);
  const inChapter = await person(db, w, w.chapterA);
  const elsewhere = await person(db, w, w.chapterB);
  await become(db, admin);
  const widePoll = await one(db, "select public.save_organization_live_poll($1)", [poll("organization")]);

  await become(db, coordinator);
  await refuses(db, "select public.save_organization_live_poll($1)", [poll("organization")]);
  await refuses(db, "select public.save_organization_live_poll($1)", [poll("roster")]);
  const chapterPoll = await one(db, "select public.save_organization_live_poll($1)", [poll("chapter", w.chapterA)]);
  expect(chapterPoll).toMatchObject({ eligibility: "chapter", chapterId: w.chapterA });
  await refuses(db, "select public.save_organization_live_poll($1)", [JSON.stringify({ ...JSON.parse(poll("organization")), id: chapterPoll.id })]);
  await refuses(db, "select public.set_organization_live_poll_roster($1,$2)", [chapterPoll.id, [inChapter.id, elsewhere.id]]);
  await db.query("select public.set_organization_live_poll_roster($1,$2)", [chapterPoll.id, [inChapter.id]]);
  await db.query("select public.transition_organization_live_poll($1,'open')", [chapterPoll.id]);

  await refuses(db, "select public.transition_organization_live_poll($1,'open')", [widePoll.id]);
  await refuses(db, "select public.set_organization_live_poll_roster($1,$2)", [widePoll.id, [inChapter.id]]);
  await db.query("select public.transition_organization_live_poll($1,'cancel')", [widePoll.id]);
}));

live("every other role keeps its organization-wide reach, a coordinator with another grant included", () => inTransaction(async (db) => {
  const w = await world(db);
  const both = await person(db, w, w.chapterA, ["coordinator", "steward"]);
  await become(db, both);
  expect(await one(db, "select public.get_engagement_audience_scope()")).toEqual({ chapterOnly: false });
  await db.query("select public.save_organization_survey_draft($1)", [survey("Whole local, steward too")]);
  await db.query("select public.save_organization_live_poll($1)", [poll("organization")]);
  for (const role of ["steward", "advisor", "admin", "vp"]) {
    const holder = await person(db, w, w.chapterA, [role]);
    await become(db, holder);
    expect(await one(db, "select public.get_engagement_audience_scope()")).toEqual({ chapterOnly: false });
    const saved = await one(db, "select public.save_organization_survey_draft($1)", [survey(`Whole local by ${role}`)]);
    await db.query("select public.publish_organization_survey_with_operations($1,$2)", [survey(`Whole local by ${role}`, null, { id: saved.id }), ONE_OFF_READY]);
    await db.query("select public.save_organization_live_poll($1)", [poll("organization")]);
  }
  // A member without a staff grant still cannot read the scope.
  const member = await person(db, w, w.chapterA);
  await become(db, member);
  await db.query("savepoint member_scope");
  await expect(db.query("select public.get_engagement_audience_scope()")).rejects.toMatchObject({ code: "42501" });
  await db.query("rollback to member_scope");
}));

// Round 1 of the gate on #14807: the answer window reopens a survey as surely
// as its status, a Chapter poll with no chapter reaches the whole
// organization, and a staff check-in of another member grants roster
// eligibility just as the roster write does.
live("a coordinator-only caller cannot move an organization-wide survey's or poll's window, open a chapterless Chapter poll, or check in a roster voter", () => inTransaction(async (db) => {
  const w = await world(db);
  const admin = await person(db, w, w.chapterA, ["admin"]);
  const coordinator = await person(db, w, w.chapterA, ["coordinator"]);
  const inChapter = await person(db, w, w.chapterA);
  const elsewhere = await person(db, w, w.chapterB);
  await become(db, admin);
  const wide = await one(db, "select public.save_organization_survey_draft($1)", [survey("Whole local window")]);
  await db.query("select public.publish_organization_survey_with_operations($1,$2)", [survey("Whole local window", null, { id: wide.id }), ONE_OFF_READY]);
  const widePoll = await one(db, "select public.save_organization_live_poll($1)", [poll("organization")]);
  const rosterPoll = await one(db, "select public.save_organization_live_poll($1)", [poll("roster")]);
  await db.query("select public.transition_organization_live_poll($1,'open')", [rosterPoll.id]);
  const chapterPoll = await one(db, "select public.save_organization_live_poll($1)", [poll("chapter", w.chapterA)]);
  await db.query("select public.transition_organization_live_poll($1,'open')", [chapterPoll.id]);
  await db.query("reset role");
  // A Chapter poll saved before chapters were required, with no chapter.
  const { rows: [{ id: chapterless }] } = await db.query(
    "insert into public.organization_live_polls(organization_id,chapter_id,title,description,eligibility,results_visibility,created_by) values ($1,null,'Old chapter vote','Legacy','chapter','after_close',$2) returning id",
    [w.org, admin.id]);

  await become(db, coordinator);
  const later = new Date(Date.now() + 7 * 86400000).toISOString();
  await refuses(db, "select public.configure_organization_survey_operations($1,$2)", [wide.id, JSON.stringify({ cadence: "one_off", operationsState: "ready", closesAt: later })]);
  await refuses(db, "select public.save_organization_live_poll($1)", [JSON.stringify({ ...JSON.parse(poll("organization")), id: widePoll.id, opensAt: later })]);
  await refuses(db, "select public.transition_organization_live_poll($1,'open')", [chapterless]);
  await refuses(db, "select public.check_in_organization_live_poll($1,$2)", [rosterPoll.id, elsewhere.id]);
  // Inside the coordinator's chapter, a check-in still grants the vote.
  await db.query("select public.check_in_organization_live_poll($1,$2)", [chapterPoll.id, inChapter.id]);
  // Outside the poll's chapter the check-in's own chapter rule already refuses.
  await db.query("savepoint outside");
  await expect(db.query("select public.check_in_organization_live_poll($1,$2)", [chapterPoll.id, elsewhere.id])).rejects.toMatchObject({ code: "P0002" });
  await db.query("rollback to outside");
  // The admin keeps every one of these.
  await become(db, admin);
  await db.query("select public.configure_organization_survey_operations($1,$2)", [wide.id, JSON.stringify({ cadence: "one_off", operationsState: "ready", closesAt: later })]);
  await db.query("select public.check_in_organization_live_poll($1,$2)", [rosterPoll.id, elsewhere.id]);
  await db.query("select public.transition_organization_live_poll($1,'open')", [chapterless]);
}));
