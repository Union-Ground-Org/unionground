// @vitest-environment node
// BUG-UG-EVENT-NOTICES-AND-AUTOMATIONS-STILL-ASK-THE-OPEN-CHAPTER-20261224 (#16077)
//
// A new event is told to every active member of the chapters it is for, and an
// automation offers every person with a role in the chapter, whichever chapter
// they have open. Each case has a person of two chapters.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("a new event and the people of an automation, whichever chapter a person has open", () => {
  let db;
  const tag = randomUUID().slice(0, 8);
  const union = randomUUID();
  const otherUnion = randomUUID();
  // north and south are chapters of one union, away is a chapter of another;
  // near shares a region with north, south does not.
  const north = `any-north-${tag}`;
  const south = `any-south-${tag}`;
  const near = `any-near-${tag}`;
  const away = `any-away-${tag}`;
  const people = Object.fromEntries(["admin", "member", "staff", "stranger"].map((name) => [name, { id: randomUUID(), session: randomUUID() }]));
  const { admin, member, staff, stranger } = people;

  const q = async (sql, values = []) => (await db.query(sql, values)).rows;
  const open = (person, chapter) => q("update public.member_profiles set chapter_id=$2 where id=$1", [person.id, chapter]);
  const leave = (person, chapter) => q(
    "update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [person.id, chapter]);
  const nobody = () => q("select set_config('request.jwt.claims','',true)");
  const as = async (person, sql, values = []) => {
    await q("select set_config('request.jwt.claims',$1,true)",
      [JSON.stringify({ sub: person.id, role: "authenticated", session_id: person.session, aal: "aal2" })]);
    await db.query("set local role authenticated");
    const rows = await q(sql, values);
    await db.query("reset role");
    await nobody();
    return rows[0]?.v;
  };
  const notices = async (person, change) => (await q(
    "select count(*)::int n from public.member_notifications where user_id=$1 and copy_key=$2", [person.id, `event.${change}`]))[0].n;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "event-notices-any-open-chapter-proof" });
    await db.connect();
    await db.query("begin");
    for (const { id } of Object.values(people)) {
      await q("insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())", [id, `${id}@example.invalid`]);
    }
    for (const [id, name] of [[union, "north"], [otherUnion, "away"]]) {
      await q("insert into public.organizations(id,slug,name,status,country,created_by) values ($1,$2,$2,'active','US',$3)", [id, `any-${name}-org-${tag}`, admin.id]);
    }
    for (const [index, [chapter, organization, region]] of [[north, union, "East"], [south, union, "West"], [near, union, "East"], [away, otherUnion, "East"]].entries()) {
      await q("insert into public.chapters(id,slug,name,organization_id,region,order_index) values ($1,$1,$1,$2,$3,$4)", [chapter, organization, region, 98300 + index]);
    }
    for (const [person, organization, chapters] of [
      [member, union, [north, south]], [member, otherUnion, [away]], [staff, union, [north, south]],
      [admin, union, [north, south]], [stranger, otherUnion, [away]],
    ]) {
      await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [organization, person.id]);
      for (const chapter of chapters) {
        await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [person.id, chapter]);
      }
    }
    for (const person of Object.values(people)) {
      await open(person, person === stranger ? away : north);
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), person.id]);
      await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [person.session, person.id]);
    }
    await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [union, admin.id]);
    await q("insert into public.member_roles(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [staff.id, north]);
    await q("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [staff.id, north]);
  }, 120_000);
  beforeEach(() => db.query("savepoint one_case"));
  afterEach(async () => { await db.query("rollback to savepoint one_case"); await db.query("reset role"); });
  afterAll(async () => { await db?.query("rollback").catch(() => {}); await db?.end(); });

  const chapters = [
    ["the event's chapter", north],
    ["another chapter of the union", south],
    ["a chapter of another union", away],
  ];
  const id = () => `any-event-${randomUUID().slice(0, 8)}`;
  // Both generations of the writer: released apps still use the first.
  const writers = [
    ["the first writer", "public.create_member_event"],
    ["the current writer", "public.create_member_event_model"],
  ];
  const create = async (writer, { region = false, wholeUnion = false } = {}) => {
    const event = id();
    await as(admin, `select ${writer}(p_id=>$1,p_title=>'Proof meeting',p_starts_at=>now()+interval '3 days',p_location=>'Hall',p_summary=>'Proof',
      p_check_in_code=>null,p_is_public=>$2,p_is_public_across_agencies=>$3) v`, [event, region, wholeUnion]);
    return event;
  };
  describe.each(writers)("%s of events", (_writer, creates) => {
    it.each(chapters)("tells a member of the chapter once about a new event with %s open", async (_name, chapter) => {
      await open(member, chapter);
      await create(creates);
      expect(await notices(member, "created")).toBe(1);
      expect(await notices(admin, "created")).toBe(0);
    });

    it("tells nobody who is not in a chapter that the event is for", async () => {
      await leave(member, north);
      await create(creates);
      expect(await notices(member, "created")).toBe(0);
      expect(await notices(stranger, "created")).toBe(0);
    });

    it("tells a region and a whole union through any chapter, and never another union", async () => {
      await leave(member, north);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [member.id, near]);
      await open(member, south);
      await create(creates, { region: true });
      expect(await notices(member, "created")).toBe(1);
      await leave(member, near);
      await create(creates, { region: true });
      expect(await notices(member, "created")).toBe(1);
      await create(creates, { wholeUnion: true });
      expect(await notices(member, "created")).toBe(2);
      expect(await notices(stranger, "created")).toBe(0);
    });

  });

  describe("automations", () => {
    const offered = async (chapter = null) => (await as(admin, "select public.mi1_get_automation_scope_options('task',$1,'',1,20) v", [chapter])).recipients;

    it.each([["the chapter", north], ["another chapter", south]])("offers a person who has %s open, once", async (_name, chapter) => {
      await open(staff, chapter);
      const { rows, total } = await offered(north);
      expect(rows.filter((row) => row.id === staff.id)).toHaveLength(1);
      expect(total).toBe(rows.length);
      expect((await offered()).rows.filter((row) => row.id === staff.id)).toHaveLength(1);
    });

    it("offers nobody without a role in the chapter, or who left it", async () => {
      expect((await offered(south)).rows.map((row) => row.id)).not.toContain(staff.id);
      await leave(staff, north);
      expect((await offered()).rows.map((row) => row.id)).not.toContain(staff.id);
    });

    it("offers a person with a role for the whole union only while they belong to a chapter of the list", async () => {
      await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'advisor',$3)", [union, member.id, admin.id]);
      const ids = async (chapter) => (await offered(chapter)).rows.map((row) => row.id);
      expect(await ids(north)).toContain(member.id);
      // The profile still names north; the membership decides.
      await leave(member, north);
      expect(await ids(north)).not.toContain(member.id);
      expect(await ids()).toContain(member.id);
      await leave(member, south);
      expect(await ids()).not.toContain(member.id);
    });
  });
});
