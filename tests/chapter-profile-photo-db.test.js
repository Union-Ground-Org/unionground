// @vitest-environment node
import { randomUUID } from "node:crypto";
import { callSql, FUNCTIONS_SQL, readList } from "../scripts/lib/non-interference.mjs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const pixels = Buffer.alloc(256 * 256 * 3, 37).toString("base64");
const otherPixels = Buffer.alloc(256 * 256 * 3, 81).toString("base64");

describe.skipIf(!process.env.SUPABASE_DB_URL)("private chapter photos", () => {
  let db, north, south, org, member, steward, neighbor;
  async function person(chapter, organization) {
    const id = randomUUID(), session = randomUUID();
    await db.query("insert into auth.users(id,email) values($1,$2)", [id, id + "@photos.invalid"]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name='Fictional member' where id=$1", [id, chapter]);
    await db.query("insert into public.organization_memberships(user_id,organization_id,status) values($1,$2,'active')", [id, organization]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [id, chapter]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    return { id, session };
  }

  async function photo(who, action = "read", { chapter = north, target = null, conversation = null,
    data = null, viewer = who.id, aal = "aal2" } = {}) {
    await db.query("savepoint photo_call");
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [
        JSON.stringify({ sub: who.id, session_id: who.session, aal, role: "authenticated" }),
      ]);
      await db.query("set local role authenticated");
      const { rows } = action === "read"
        ? await db.query("select public.chapter_profile_photo($1,$2,$3,$4) as value", [chapter, viewer, target, conversation])
        : await db.query("select public.set_chapter_profile_photo($1,$2,$3,$4) as value",
          [action, chapter, viewer, data === null ? null : Buffer.from(data, "base64")]);
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims','',true)");
      await db.query("release savepoint photo_call");
      return rows[0].value;
    } catch (error) {
      await db.query("rollback to savepoint photo_call");
      throw error;
    }
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    await db.query("begin");
    org = randomUUID();
    north = "north-" + org;
    south = "south-" + org;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional North and South')", [org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'North',$1,$3,9961),($2,'South',$2,$3,9962)", [north, south, org]);
    member = await person(north, org);
    steward = await person(north, org);
    neighbor = await person(north, org);
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [steward.id, north]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [steward.id, north]);
  }, 30000);

  afterEach(async () => {
    await db.query("rollback");
    await db.end();
  });

  it("runs the registered profile probes without reading or changing another chapter's rows", async () => {
    const probes = readList(new URL("../config/non-interference/probes.d/chapter-profile-photos.json", import.meta.url)).functions;
    const lookup = async (role) => (await db.query(FUNCTIONS_SQL, [role])).rows
      .filter((fn) => fn.name === "chapter_profile_photo" || fn.name === "set_chapter_profile_photo");
    expect(await lookup("anon")).toHaveLength(0);
    const functions = await lookup("authenticated");
    expect(functions).toHaveLength(2);
    const outsider = await person(south, org);
    await photo(outsider, "save", { chapter: south, data: otherPixels });
    const invoke = async (fn, chapterId, userId) => {
      const probe = probes[`${fn.name}(${fn.sig})`];
      expect(probe).toBeDefined();
      const scope = { chapterId, userId, organizationId: org, callerId: member.id };
      const variant = chapterId === north ? "own" : "neighbour";
      await db.query("savepoint probe");
      try {
        await db.query("select set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: member.id, session_id: member.session, aal: "aal2", role: "authenticated" }),
        ]);
        await db.query("set local role authenticated");
        return (await db.query(callSql(fn, variant, scope, {}, { probe }))).rows[0].v[0][fn.name];
      } finally {
        await db.query("rollback to savepoint probe");
      }
    };
    for (const fn of functions) {
      const skip = fn.name === "set_chapter_profile_photo";
      expect(await invoke(fn, north, member.id)).toEqual({ pixels: null, skipped: skip });
      await expect(invoke(fn, south, outsider.id)).rejects.toMatchObject({ code: "42501" });
    }
    expect((await photo(outsider, "read", { chapter: south })).pixels === otherPixels).toBe(true);
  });

  it("refuses malformed writes before waiting on the case graph but serializes a valid write", async () => {
    // Fixture setup holds (509,700) in db. The second session can reach
    // table-free checks even though this transaction has not committed.
    await db.query("select pg_advisory_xact_lock(509,700)");
    const writer = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await writer.connect();
    try {
      await writer.query("set lock_timeout = '300ms'");
      await writer.query("select set_config('request.jwt.claims',$1,false)", [
        JSON.stringify({ sub: member.id, session_id: member.session, aal: "aal2", role: "authenticated" }),
      ]);
      await writer.query("set role authenticated");
      const change = (action, chapter, data = null) => writer.query(
        "select public.set_chapter_profile_photo($1,$2,$3,$4)", [action, chapter, member.id, data]);
      await expect(change("skip", null)).rejects.toMatchObject({ code: "22023" });
      await expect(change("unknown", north)).rejects.toMatchObject({ code: "22023" });
      await expect(change("save", north)).rejects.toMatchObject({ code: "22023" });
      await expect(change("save", north, Buffer.alloc(196607))).rejects.toMatchObject({ code: "22023" });
      await expect(change("remove", north, Buffer.alloc(1))).rejects.toMatchObject({ code: "22023" });
      await expect(change("save", north, Buffer.alloc(196608))).rejects.toMatchObject({ code: "55P03" });
    } finally {
      await writer.end();
    }
  });

  it("isolates chapter changes and dismissals, preserves a concurrent save, and erases on removal", async () => {
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [steward.id, south]);
    const select = (chapter) => db.query("update public.member_profiles set chapter_id=$2 where id=$1", [steward.id, chapter]);
    expect(await photo(steward)).toEqual({ pixels: null, skipped: false });
    expect((await photo(steward, "skip")).skipped).toBe(true);
    await photo(steward, "save", { data: pixels });
    expect((await photo(steward, "skip")).pixels === pixels).toBe(true);
    await select(south);
    await expect(photo(steward, "remove")).rejects.toMatchObject({ code: "42501" });
    expect(await photo(steward, "read", { chapter: south })).toEqual({ pixels: null, skipped: false });
    await photo(steward, "save", { chapter: south, data: otherPixels });
    expect((await photo(member, "read", { target: steward.id })).pixels === pixels).toBe(true);
    await select(north);
    expect(await photo(steward, "remove")).toEqual({ pixels: null, skipped: true });
    expect(await photo(member, "read", { target: steward.id })).toEqual({ pixels: null, skipped: false });
    await select(south);
    expect((await photo(steward, "read", { chapter: south })).pixels === otherPixels).toBe(true);
  });

  it("erases only the revoked membership's photo from storage and export, including after rejoining", async () => {
    const id = steward.id;
    const select = (chapter) => db.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
    const exported = async () => (await db.query(
      "select private.account_lifecycle_export_additional_domains($1)->'chapter_profile_photos' as photos", [id],
    )).rows[0].photos;
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [id, south]);
    await photo(member, "save", { data: pixels });
    await photo(steward, "save", { data: pixels });
    await select(south);
    await photo(steward, "save", { chapter: south, data: otherPixels });
    expect(await exported()).toHaveLength(2);

    await db.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [id, north]);
    expect((await db.query("select chapter_id from private.chapter_profile_photos where user_id=$1", [id])).rows)
      .toEqual([{ chapter_id: south }]);
    const remaining = await exported();
    expect(remaining.map((row) => row.chapter_id)).toEqual([south]);
    expect(remaining[0].pixels === otherPixels).toBe(true);
    expect((await photo(member)).pixels === pixels).toBe(true);
    expect((await photo(steward, "read", { chapter: south })).pixels === otherPixels).toBe(true);

    await db.query("update public.member_chapter_memberships set status='active', revoked_at=null where user_id=$1 and chapter_id=$2", [id, north]);
    await select(north);
    expect(await photo(steward)).toEqual({ pixels: null, skipped: false });
    expect((await photo(member, "read", { target: id })).pixels).toBeNull();
    expect((await exported()).map((row) => row.chapter_id)).toEqual([south]);
    await photo(steward, "save", { data: otherPixels });
    expect((await photo(member, "read", { target: id })).pixels === otherPixels).toBe(true);
  });

  it("never accepts another identity or a malformed file, and rechecks roster access", async () => {
    const target = steward.id;
    await photo(steward, "save", { data: pixels });
    await expect(photo(member, "save", { viewer: target, data: otherPixels })).rejects.toMatchObject({ code: "42501" });
    await expect(photo(member, "remove", { viewer: target })).rejects.toMatchObject({ code: "42501" });
    await expect(photo(steward, "save", { data: "ZmFrZQ==" })).rejects.toMatchObject({ code: "22023" });
    await expect(photo(member, "read", { target, aal: "aal1" })).rejects.toMatchObject({ code: "42501" });
    expect((await photo(member, "read", { target })).pixels === pixels).toBe(true);
    await db.query("delete from public.member_roles where user_id=$1 and role='steward'", [target]);
    expect((await photo(steward)).pixels === pixels).toBe(true);
    await expect(photo(member, "read", { target })).rejects.toMatchObject({ code: "42501" });
    await db.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [target]);
    await expect(photo(steward)).rejects.toMatchObject({ code: "42501" });
  });

  it("resolves both sides of a named steward conversation without exposing a shared inbox or another organization", async () => {
    await migrateLegacyStewardFixtures(db);
    const thread = async (id) => (await db.query(
      "insert into public.member_conversations(user_id,title,steward_user_id,organization_id) values($1,'Fictional thread',$2,$3) returning id",
      [member.id, id, org],
    )).rows[0].id;
    const conversation = await thread(steward.id);
    const shared = await thread(null);
    await photo(member, "save", { data: pixels });
    await photo(steward, "save", { data: otherPixels });
    const exported = (await db.query("select private.account_lifecycle_export_additional_domains($1)->'chapter_profile_photos' as photos", [member.id])).rows[0].photos;
    expect(exported).toHaveLength(1);
    expect(exported[0].chapter_id).toBe(north);
    expect(exported[0].pixels === pixels).toBe(true);
    expect((await photo(steward, "read", { conversation })).pixels === pixels).toBe(true);
    expect((await photo(member, "read", { conversation })).pixels === otherPixels).toBe(true);
    await expect(photo(member, "read", { conversation: shared })).rejects.toMatchObject({ code: "42501" });
    await expect(photo(neighbor, "read", { conversation })).rejects.toMatchObject({ code: "42501" });
    const elsewhere = randomUUID();
    const chapter = "other-" + elsewhere;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Coast')", [elsewhere]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Other',$1,$2,9963)", [chapter, elsewhere]);
    const outsider = await person(chapter, elsewhere);
    await expect(photo(outsider, "read", { chapter, target: steward.id })).rejects.toMatchObject({ code: "42501" });
    await expect(photo(outsider, "read", { chapter, conversation })).rejects.toMatchObject({ code: "42501" });
  });

  it("limits a member photo to an open chapter conversation and drops it with the account", async () => {
    const target = neighbor.id;
    await photo(neighbor, "save", { data: pixels });
    await expect(photo(member, "read", { target })).rejects.toMatchObject({ code: "42501" });
    const [low, high] = [target, member.id].sort();
    const request = (await db.query("insert into public.member_peer_contact_requests(requester_id,recipient_id,chapter_id,status,responded_at) values($1,$2,$3,'accepted',now()) returning id", [low, high, north])).rows[0].id;
    const conversation = (await db.query("insert into public.member_peer_conversations(chapter_id,user_low,user_high,created_from_request) values($1,$2,$3,$4) returning id", [north, low, high, request])).rows[0].id;
    expect((await photo(member, "read", { conversation })).pixels === pixels).toBe(true);
    await expect(photo(steward, "read", { conversation })).rejects.toMatchObject({ code: "42501" });
    await db.query("insert into private.member_peer_blocks(blocker_id,blocked_id) values($1,$2)", [target, member.id]);
    await expect(photo(member, "read", { conversation })).rejects.toMatchObject({ code: "42501" });
    await db.query("delete from auth.users where id=$1", [target]);
    expect((await db.query("select 1 from private.chapter_profile_photos where user_id=$1", [target])).rowCount).toBe(0);
  });
});
