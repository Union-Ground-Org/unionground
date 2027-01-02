// @vitest-environment node
// #15783: a member handoff can go to an active Steward of the member's own
// chapter, on rollback-only fictional data.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const REFUSED = { ok: false, code: "P0002", message: "not found" };
const FORBIDDEN = { ok: false, code: "42501", message: "not authorized" };

live("a member handoff reaches a chapter Steward (#15783)", () => {
  let db;
  const f = { org: randomUUID(), foreign: randomUUID(), unit: randomUUID(), people: {} };
  const id = (name) => f.people[name].id;
  const owner = async () => {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims','',true)");
  };
  const as = async (name) => {
    await owner();
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: id(name), session_id: f.people[name].session, role: "authenticated", aal: "aal2" })]);
    await db.query("set local role authenticated");
  };
  // One call by one person, its refusal kept as an answer.
  const call = async (name, sql, args = []) => {
    await as(name);
    await db.query("savepoint one_call");
    try {
      const { rows } = await db.query(sql, args);
      return { ok: true, value: Object.values(rows[0])[0] };
    } catch (error) {
      await db.query("rollback to savepoint one_call");
      return { ok: false, code: error.code, message: error.message };
    } finally {
      await db.query("release savepoint one_call");
      await owner();
    }
  };
  const search = (name, query) => call(name, "select public.search_handoff_stewards($1)", [query]);
  const send = (name, steward, { member = "member", key = randomUUID() } = {}) =>
    call(name, "select public.initiate_member_handoff($1,$2,'A fictional note',$3)", [id(member), id(steward), key]);
  const list = (name, status = null) => call(name, "select public.list_member_handoffs_v2(null,$1,null,null,20)", [status]);
  const act = (name, action, handoff) => call(name, `select public.${action}_member_handoff($1)`, [handoff]);
  const found = async (name, query = "Fictional") => (await search(name, query)).value.map((row) => row.displayName).sort();

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "handoff-chapter-steward-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    Object.assign(f, { home: `handoff-home-${f.org}`, other: `handoff-other-${f.org}`, abroad: `handoff-abroad-${f.org}` });
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Harbor Fictional Union'),($2::uuid,$2::text,'Distant Fictional Union')", [f.org, f.foreign]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$4,9981),($2,$2,$2,$4,9982),($3,$3,$3,$5,9983)",
      [f.home, f.other, f.abroad, f.org, f.foreign]);
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,'Fictional Unit')", [f.unit, f.org, f.home]);
    const steward = ["chapterSteward", "unitSteward", "leftChapterSteward", "leftUnionSteward", "pausedSteward", "deletedSteward"];
    const place = { otherSteward: f.other, foreignSteward: f.abroad };
    for (const name of [...steward, "otherSteward", "foreignSteward", "orgSteward", "coordinator", "advisor", "plain", "member", "secondMember"]) {
      const person = { id: randomUUID(), session: randomUUID() };
      f.people[name] = person;
      const chapter = place[name] ?? f.home;
      const org = chapter === f.abroad ? f.foreign : f.org;
      await db.query("insert into auth.users(id,email) values($1,$2)", [person.id, `${person.id}@example.invalid`]);
      await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [person.id, chapter, `Fictional ${name}`]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [person.session, person.id]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), person.id]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, person.id]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [person.id, chapter]);
      if (steward.includes(name) || place[name]) {
        await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [person.id, chapter]);
        await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [person.id, chapter]);
      }
    }
    await db.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [f.unit, f.home, id("unitSteward")]);
    await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'steward',$3)", [id("unitSteward"), f.home, f.unit]);
    for (const [name, role] of [["orgSteward", "steward"], ["coordinator", "coordinator"], ["advisor", "advisor"]]) {
      await db.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [f.org, id(name), role]);
    }
    await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1", [id("leftChapterSteward")]);
    await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1", [id("leftUnionSteward")]);
    await db.query("update auth.users set banned_until=now()+interval '1 day' where id=$1", [id("pausedSteward")]);
    await db.query("update auth.users set deleted_at=now() where id=$1", [id("deletedSteward")]);
  });
  afterAll(async () => {
    if (db) {
      await db.query("rollback");
      await db.end();
    }
  });
  beforeEach(async () => { await owner(); await db.query("savepoint one_case"); });
  afterEach(async () => { await owner(); await db.query("rollback to savepoint one_case"); await db.query("release savepoint one_case"); });

  it("finds the Stewards of the selected chapter and the organization-wide one, and nobody else", async () => {
    expect(await found("coordinator")).toEqual(["Fictional chapterSteward", "Fictional orgSteward", "Fictional unitSteward"]);
  });
  it("shows a name and an id, as before", async () => {
    const { value } = await search("coordinator", "chapterSteward");
    expect(value).toEqual([{ userId: id("chapterSteward"), displayName: "Fictional chapterSteward" }]);
  });
  it("follows the caller to another chapter of the organization", async () => {
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id("coordinator"), f.other]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [id("coordinator"), f.other]);
    expect(await found("coordinator")).toEqual(["Fictional orgSteward", "Fictional otherSteward"]);
  });

  it("follows the chapter the handoff is sent in, for a member of two chapters", async () => {
    // The member belongs to both chapters and has the other one open. Sender,
    // receiver and the member's open chapter are all different.
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id("member"), f.other]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [id("member"), f.other]);
    expect(await send("coordinator", "otherSteward")).toEqual(REFUSED);
    const home = await send("coordinator", "chapterSteward");
    expect(home.value).toMatchObject({ status: "pending" });
    expect((await list("otherSteward")).value.items).toEqual([]);
    // The same sender, now in the other chapter, reaches only that chapter's Steward.
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id("coordinator"), f.other]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [id("coordinator"), f.other]);
    expect(await send("coordinator", "chapterSteward")).toEqual(REFUSED);
    const away = await send("coordinator", "otherSteward");
    expect((await list("chapterSteward")).value.items.map((item) => item.id)).toEqual([home.value.id]);
    expect((await list("otherSteward")).value.items.map((item) => item.id)).toEqual([away.value.id]);
    // Each accepts their own, and neither touches the other chapter's relationship.
    expect(await act("otherSteward", "acknowledge", home.value.id)).toEqual(REFUSED);
    await act("chapterSteward", "acknowledge", home.value.id);
    await act("otherSteward", "acknowledge", away.value.id);
    const relations = await db.query("select chapter_id, steward_user_id from public.member_steward_relationships where member_user_id=$1 order by chapter_id", [id("member")]);
    expect(relations.rows).toEqual([{ chapter_id: f.home, steward_user_id: id("chapterSteward") }, { chapter_id: f.other, steward_user_id: id("otherSteward") }]);
  });
  it("lets a chapter Steward see, accept and finish what was sent, and tells the member once", async () => {
    const sent = await send("coordinator", "chapterSteward");
    expect(sent.value).toMatchObject({ status: "pending", kind: "initiate" });
    const { items } = (await list("chapterSteward")).value;
    expect(items).toEqual([expect.objectContaining({ id: sent.value.id, memberName: "Fictional member", direction: "incoming", status: "pending", canAcknowledge: true, canDecline: true, canCancel: false })]);
    expect((await act("chapterSteward", "acknowledge", sent.value.id)).value).toMatchObject({ status: "acknowledged" });
    expect((await act("chapterSteward", "acknowledge", sent.value.id)).value).toMatchObject({ kind: "reuse" });
    const relation = await db.query("select steward_user_id from public.member_steward_relationships where organization_id=$1 and chapter_id=$2 and member_user_id=$3", [f.org, f.home, id("member")]);
    expect(relation.rows).toEqual([{ steward_user_id: id("chapterSteward") }]);
    const notices = await db.query("select user_id from public.member_notifications where copy_key='member_support.steward_changed' and organization_id=$1", [f.org]);
    expect(notices.rows).toEqual([{ user_id: id("member") }]);
    expect((await list("chapterSteward", "acknowledged")).value.items).toHaveLength(1);
    expect((await list("coordinator", "acknowledged")).value.items).toHaveLength(1);
    // The next handoff names them as the Steward the member comes from.
    const next = await send("coordinator", "unitSteward");
    expect((await list("chapterSteward", "pending")).value.items).toEqual([expect.objectContaining({ id: next.value.id, direction: "outgoing", canAcknowledge: false, canCancel: false })]);
  });
  it("lets a chapter Steward decline", async () => {
    const { value } = await send("coordinator", "unitSteward");
    expect((await act("unitSteward", "decline", value.id)).value).toMatchObject({ status: "declined" });
    expect((await db.query("select 1 from public.member_steward_relationships where member_user_id=$1", [id("member")])).rows).toEqual([]);
  });
  it("finds nobody, and no handoff, for an accent typed by itself", async () => {
    // It counted as no search and listed every receiver and every handoff (#16383).
    await send("coordinator", "orgSteward");
    const handoffs = async (query) => (await call("coordinator", "select public.list_member_handoffs_v2($1,null,null,null,20)", [query])).value.items.length;
    expect([await handoffs(" "), await handoffs("fictional"), await handoffs("\u0301"), await handoffs("\u0301 \u0301")]).toEqual([1, 1, 0, 0]);
    expect((await found("coordinator", " ")).length).toBeGreaterThan(1);
    for (const typed of ["\u0301", "\u0301 \u0301"]) expect(await found("coordinator", typed), JSON.stringify(typed)).toEqual([]);
  });
  it("still reaches an organization-wide Steward", async () => {
    const { value } = await send("coordinator", "orgSteward");
    expect((await act("orgSteward", "acknowledge", value.id)).value).toMatchObject({ status: "acknowledged" });
  });

  it.each(["otherSteward", "foreignSteward", "plain", "advisor", "leftChapterSteward", "leftUnionSteward", "pausedSteward", "deletedSteward"])(
    "refuses %s as the receiver, all in the same words", async (name) => {
      expect(await send("coordinator", name)).toEqual(REFUSED);
      expect((await db.query("select 1 from public.member_handoffs where organization_id=$1", [f.org])).rows).toEqual([]);
    });
  it("refuses a sender who chooses themself, and does not offer them", async () => {
    expect(await found("orgSteward")).not.toContain("Fictional orgSteward");
    expect(await send("orgSteward", "orgSteward")).toEqual(REFUSED);
  });

  const endings = [
    ["the role is taken away", "delete from public.member_role_chapters where user_id=$1"],
    ["the chapter membership ends", "update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1"],
    ["the union membership ends", "update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1"],
    ["the account is paused", "update auth.users set banned_until=now()+interval '1 day' where id=$1"],
  ];
  it.each(endings)("refuses the send when %s after the search", async (_, sql) => {
    expect(await found("coordinator", "chapterSteward")).toHaveLength(1);
    await db.query(sql, [id("chapterSteward")]);
    expect(await send("coordinator", "chapterSteward")).toEqual(REFUSED);
  });
  it.each(endings)("refuses the accept when %s while the handoff waits", async (_, sql) => {
    const { value } = await send("coordinator", "chapterSteward");
    await db.query(sql, [id("chapterSteward")]);
    const answer = await act("chapterSteward", "acknowledge", value.id);
    expect(answer.ok).toBe(false);
    expect((await db.query("select status from public.member_handoffs where id=$1", [value.id])).rows).toEqual([{ status: "pending" }]);
    expect((await db.query("select 1 from public.member_steward_relationships where member_user_id=$1", [id("member")])).rows).toEqual([]);
    // The coordinator can take it back.
    expect((await act("coordinator", "cancel", value.id)).value).toMatchObject({ status: "cancelled" });
  });
  it("lets a former Steward still decline, but not accept", async () => {
    const { value } = await send("coordinator", "chapterSteward");
    await db.query("delete from public.member_role_chapters where user_id=$1", [id("chapterSteward")]);
    expect(await act("chapterSteward", "acknowledge", value.id)).toEqual(FORBIDDEN);
    expect((await act("chapterSteward", "decline", value.id)).value).toMatchObject({ status: "declined" });
  });

  it("offers no Accept to a Steward who left the handoff's chapter and still serves another", async () => {
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id("chapterSteward"), f.other]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [id("chapterSteward"), f.other]);
    const { value } = await send("coordinator", "chapterSteward");
    expect((await list("chapterSteward")).value.items).toEqual([expect.objectContaining({ id: value.id, canAcknowledge: true, canDecline: true })]);
    await db.query("delete from public.member_role_chapters where user_id=$1 and chapter_id=$2", [id("chapterSteward"), f.home]);
    expect((await list("chapterSteward")).value.items).toEqual([expect.objectContaining({ id: value.id, canAcknowledge: false, canDecline: true })]);
    expect(await act("chapterSteward", "acknowledge", value.id)).toEqual(FORBIDDEN);
    expect((await act("chapterSteward", "decline", value.id)).value).toMatchObject({ status: "declined" });
  });

  it("gives a chapter Steward only their own handoffs, and no way to start or search", async () => {
    const { value } = await send("coordinator", "unitSteward");
    expect((await list("chapterSteward")).value).toEqual({ items: [], nextCursor: null });
    expect(await act("chapterSteward", "acknowledge", value.id)).toEqual(REFUSED);
    expect(await act("chapterSteward", "cancel", value.id)).toEqual(REFUSED);
    expect(await search("chapterSteward", "Fictional")).toEqual(FORBIDDEN);
    expect(await send("chapterSteward", "unitSteward", { member: "secondMember" })).toEqual(FORBIDDEN);
  });
  it("does not list anything to a member, a former Steward or a Steward elsewhere", async () => {
    await send("coordinator", "chapterSteward");
    expect(await list("plain")).toEqual(FORBIDDEN);
    expect(await list("leftChapterSteward")).toMatchObject({ ok: false, code: "42501" });
    expect((await list("otherSteward")).value.items).toEqual([]);
    expect((await list("foreignSteward")).value.items).toEqual([]);
  });
  it("asks a chapter Steward for the second factor", async () => {
    const { value } = await send("coordinator", "chapterSteward");
    await db.query("delete from auth.mfa_factors where user_id=$1", [id("chapterSteward")]);
    await db.query("update auth.sessions set aal='aal1' where id=$1", [f.people.chapterSteward.session]);
    expect((await db.query("select private.staff_mfa_required($1) as needed", [f.org])).rows).toEqual([{ needed: true }]);
    expect(await list("chapterSteward")).toMatchObject({ ok: false, code: "42501" });
    // The plain sign-in rule lets them through; the staff rule stops the accept.
    expect(await call("chapterSteward", "select private.mfa_satisfied()")).toMatchObject({ ok: true, value: true });
    expect(await act("chapterSteward", "acknowledge", value.id)).toEqual(FORBIDDEN);
    expect((await db.query("select status from public.member_handoffs where id=$1", [value.id])).rows).toEqual([{ status: "pending" }]);
  });
  it("answers a repeated send with the same handoff", async () => {
    const key = randomUUID();
    const first = await send("coordinator", "chapterSteward", { key });
    expect((await send("coordinator", "chapterSteward", { key })).value).toMatchObject({ id: first.value.id, kind: "reuse" });
  });
  it("keeps the two helpers out of reach", async () => {
    for (const sql of ["select * from private.member_handoff_stewards(null,null)", "select private.member_handoff_chapter_steward(null)"]) {
      expect(await call("coordinator", sql)).toMatchObject({ ok: false, code: "42501" });
    }
  });
});
