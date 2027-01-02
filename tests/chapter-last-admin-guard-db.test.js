// @vitest-environment node
// #14660 (the chapter last-Admin guard): on a disposable
// migrated database, no removal by anyone leaves a chapter with no live
// Admin. The guard is a pair of deferred constraint triggers
// (z97_chapter_keeps_an_admin), so each step below asks for the check at once
// with SET CONSTRAINTS ... IMMEDIATE inside its savepoint, as a commit would.
//
// Every fixture is fictional and lives in one transaction per test that is
// rolled back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const LAST = "cannot remove the last chapter admin";

live("a chapter always keeps a live Admin (#14660)", () => {
  let db;
  let w;
  const q = (text, values = []) => db.query(text, values);

  // Runs sql (as the person, or as the table owner when person is null), then
  // runs the deferred guard at once. A refused step is rolled back to its
  // savepoint and answers its error.
  async function step(person, sql, params = []) {
    await q("savepoint step");
    try {
      if (person) {
        await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: person, role: "authenticated", session_id: w.sessions[person], aal: "aal2" })]);
        await q("set local role authenticated");
      }
      await q(sql, params);
      if (person) {
        await q("reset role");
        await q("select set_config('request.jwt.claims', '', true)");
      }
      await q("set constraints z97_chapter_keeps_an_admin immediate");
      await q("set constraints z97_chapter_keeps_an_admin deferred");
      await q("release savepoint step");
      return { ok: true };
    } catch (error) {
      await q("rollback to savepoint step");
      await q("release savepoint step");
      return { code: error.code, message: error.message };
    }
  }

  async function people(count) {
    const ids = Array.from({ length: count }, () => randomUUID());
    for (const id of ids) w.sessions[id] = randomUUID();
    await q("insert into auth.users(id, email) select u, u::text || '@last-admin.invalid' from unnest($1::uuid[]) u", [ids]);
    await q("update public.member_profiles set chapter_id = $2, full_name = 'Fictional guard member', language = 'en' where id = any($1::uuid[])", [ids, w.chapter]);
    await q("insert into public.organization_memberships(organization_id, user_id, status) select $2, u, 'active' from unnest($1::uuid[]) u", [ids, w.org]);
    await q("insert into public.member_chapter_memberships(user_id, chapter_id, status) select u, $2, 'active' from unnest($1::uuid[]) u", [ids, w.chapter]);
    await q("insert into auth.sessions(id, user_id, created_at, updated_at, aal) select (s ->> 'session')::uuid, (s ->> 'user')::uuid, now(), now(), 'aal2' from jsonb_array_elements($1::jsonb) s",
      [JSON.stringify(ids.map((id) => ({ user: id, session: w.sessions[id] })))]);
    await q("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) select gen_random_uuid(), u, 'Guard proof', 'totp', 'verified', now(), now() from unnest($1::uuid[]) u", [ids]);
    return ids;
  }
  async function makeChapterAdmin(id) {
    await q("insert into public.member_roles(user_id, role, chapter_id) values ($1, 'admin', $2) on conflict do nothing", [id, w.chapter]);
    await q("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, 'admin', $2)", [id, w.chapter]);
  }
  const setRole = (actor, target, enabled) => step(actor, "select public.set_member_chapter_role($1, $2, 'admin', $3)", [target, w.chapter, enabled]);
  const liveAdmins = async () => (await q(`select r.user_id from public.member_role_chapters r
    join public.member_chapter_memberships m on m.user_id = r.user_id and m.chapter_id = r.chapter_id and m.status = 'active'
    where r.chapter_id = $1 and r.role = 'admin' order by 1`, [w.chapter])).rows.map((row) => row.user_id);

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "chapter-last-admin-guard-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    w = { org: randomUUID(), sessions: {} };
    w.chapter = `la-${w.org}`;
    await q("insert into public.organizations(id, slug, name, time_zone, kind) values ($1::uuid, $1::text, 'Fictional Larch Local', 'America/New_York', 'union')", [w.org]);
    await q("insert into public.chapters(id, name, slug, organization_id, order_index) values ($1, 'Larch chapter', $1, $2, 916660)", [w.chapter, w.org]);
    await q("insert into public.org_security_policy(id, organization_id, require_staff_mfa) values (true, $1, true) on conflict do nothing", [w.org]);
    // An organization Admin who is not a chapter Admin, and the chapter's one Admin.
    [w.orgAdmin, w.admin] = await people(2);
    await q("insert into public.organization_role_grants(organization_id, user_id, role) values ($1, $2, 'admin')", [w.org, w.orgAdmin]);
    await makeChapterAdmin(w.admin);
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("refuses another Admin removing the chapter's last Admin, and keeps the role", async () => {
    expect(await setRole(w.orgAdmin, w.admin, false)).toMatchObject({ code: "23514", message: LAST });
    expect(await liveAdmins()).toEqual([w.admin]);
  });

  it("lets one of two Admins be removed, then refuses removing the other", async () => {
    const [second] = await people(1);
    await makeChapterAdmin(second);
    expect(await setRole(w.admin, second, false)).toEqual({ ok: true });
    expect(await liveAdmins()).toEqual([w.admin]);
    expect(await setRole(w.orgAdmin, w.admin, false)).toMatchObject({ code: "23514", message: LAST });
  });

  it("allows a hand-over in one transaction: the old Admin removed, the new one granted after", async () => {
    const [next] = await people(1);
    const handOver = await step(w.orgAdmin, `select public.set_member_chapter_role($1, $3, 'admin', false),
      public.set_member_chapter_role($2, $3, 'admin', true)`, [w.admin, next, w.chapter]);
    expect(handOver).toEqual({ ok: true });
    expect(await liveAdmins()).toEqual([next]);
  });

  it("refuses removing the last Admin's chapter membership", async () => {
    expect(await step(w.orgAdmin, "select public.revoke_member_chapter_membership($1, $2)", [w.admin, w.chapter]))
      .toMatchObject({ code: "23514", message: LAST });
    expect(await liveAdmins()).toEqual([w.admin]);
  });

  it("refuses a direct removal by the table owner too: deleting the row or ending the membership", async () => {
    expect(await step(null, "delete from public.member_role_chapters where user_id = $1 and chapter_id = $2 and role = 'admin'", [w.admin, w.chapter]))
      .toMatchObject({ code: "23514", message: LAST });
    expect(await step(null, "update public.member_chapter_memberships set status = 'revoked', revoked_at = clock_timestamp() where user_id = $1 and chapter_id = $2", [w.admin, w.chapter]))
      .toMatchObject({ code: "23514", message: LAST });
    expect(await liveAdmins()).toEqual([w.admin]);
  });

  it("does not count an Admin row whose membership ended as a live Admin", async () => {
    const [former] = await people(1);
    await makeChapterAdmin(former);
    await q("update public.member_chapter_memberships set status = 'revoked', revoked_at = now() - interval '1 day' where user_id = $1 and chapter_id = $2", [former, w.chapter]);
    expect(await setRole(w.orgAdmin, w.admin, false)).toMatchObject({ code: "23514", message: LAST });
    // Removing that stale row is not a removal of a live Admin.
    expect(await step(null, "delete from public.member_role_chapters where user_id = $1 and chapter_id = $2", [former, w.chapter])).toEqual({ ok: true });
    expect(await liveAdmins()).toEqual([w.admin]);
  });

  // A second chapter of the organization whose only Admin row belongs to
  // someone whose membership there ended a year ago: a chapter with no live
  // Admin. The rows are inserted as they are, so no removal is pending.
  async function chapterWithNoLiveAdmin() {
    const chapter = `${w.chapter}-b`;
    await q("insert into public.chapters(id, name, slug, organization_id, order_index) values ($1, 'Larch annex', $1, $2, 916661)", [chapter, w.org]);
    const [former, helper] = await people(2);
    await q("insert into public.member_chapter_memberships(user_id, chapter_id, status, revoked_at) values ($1, $2, 'revoked', now() - interval '1 year')", [former, chapter]);
    await q("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [helper, chapter]);
    await q("insert into public.member_roles(user_id, role, chapter_id) values ($1, 'admin', $2) on conflict do nothing", [former, chapter]);
    await q("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, 'admin', $2)", [former, chapter]);
    const liveIn = async () => (await q(`select r.user_id from public.member_role_chapters r
      join public.member_chapter_memberships m on m.user_id = r.user_id and m.chapter_id = r.chapter_id and m.status = 'active'
      where r.chapter_id = $1 and r.role = 'admin'`, [chapter])).rows.map((row) => row.user_id);
    expect(await liveIn()).toEqual([]);
    return { chapter, former, helper, liveIn };
  }

  it("leaves removals of other roles, and of a chapter with no live Admin, alone", async () => {
    const [helper] = await people(1);
    expect(await step(w.orgAdmin, "select public.set_member_chapter_role($1, $2, 'coordinator', true)", [helper, w.chapter])).toEqual({ ok: true });
    expect(await step(w.orgAdmin, "select public.set_member_chapter_role($1, $2, 'coordinator', false)", [helper, w.chapter])).toEqual({ ok: true });
    expect(await step(null, "update public.member_chapter_memberships set status = 'revoked', revoked_at = clock_timestamp() where user_id = $1 and chapter_id = $2", [helper, w.chapter])).toEqual({ ok: true });

    // In a chapter that already has no live Admin, nothing is held back:
    // another member's role and membership, and the stale Admin row and its
    // ended membership, are all removed.
    const empty = await chapterWithNoLiveAdmin();
    expect(await step(w.orgAdmin, "select public.set_member_chapter_role($1, $2, 'coordinator', true)", [empty.helper, empty.chapter])).toEqual({ ok: true });
    expect(await step(w.orgAdmin, "select public.set_member_chapter_role($1, $2, 'coordinator', false)", [empty.helper, empty.chapter])).toEqual({ ok: true });
    expect(await step(null, "update public.member_chapter_memberships set status = 'revoked', revoked_at = clock_timestamp() where user_id = $1 and chapter_id = $2", [empty.helper, empty.chapter])).toEqual({ ok: true });
    expect(await step(null, "delete from public.member_role_chapters where user_id = $1 and chapter_id = $2 and role = 'admin'", [empty.former, empty.chapter])).toEqual({ ok: true });
    expect(await step(null, "delete from public.member_chapter_memberships where user_id = $1 and chapter_id = $2", [empty.former, empty.chapter])).toEqual({ ok: true });
    expect(await empty.liveIn()).toEqual([]);
    expect(await liveAdmins()).toEqual([w.admin]);
  });

  // Two edge cases reachable only by direct SQL as the table owner, accepted
  // as owner-only (#14964, #14933 line 4) and
  // pinned here so a change to either is a deliberate one.
  it("pins two owner-only edge cases: a backdated revoke with its Admin row passes, a stale membership delete is refused", async () => {
    // Every RPC stamps revoked_at with clock_timestamp(). Only the table
    // owner can, in one transaction, end the last Admin's membership with an
    // earlier revoked_at and delete the Admin row; the guard then reads the
    // membership as ended before the transaction began and lets it through.
    expect(await step(null, `with ended as (
        update public.member_chapter_memberships set status = 'revoked', revoked_at = now() - interval '1 day'
        where user_id = $1 and chapter_id = $2 returning 1)
      delete from public.member_role_chapters where user_id = $1 and chapter_id = $2 and role = 'admin'`, [w.admin, w.chapter])).toEqual({ ok: true });
    expect(await liveAdmins()).toEqual([]);

    // Deleting a long-ended membership row takes its stale Admin row
    // with it (foreign key cascade), and the guard can no longer see that the
    // membership had ended, so in a chapter with no live Admin it refuses.
    // Refusing is the safe side; deleting the Admin row first is allowed (the
    // test above).
    const empty = await chapterWithNoLiveAdmin();
    expect(await step(null, "delete from public.member_chapter_memberships where user_id = $1 and chapter_id = $2", [empty.former, empty.chapter]))
      .toMatchObject({ code: "23514", message: LAST });
    expect((await q("select count(*)::int as n from public.member_role_chapters where user_id = $1 and chapter_id = $2", [empty.former, empty.chapter])).rows[0].n).toBe(1);
  });

  it("does not hold back the last Admin's own account deletion", async () => {
    expect(await step(null, "delete from auth.users where id = $1", [w.admin])).toEqual({ ok: true });
    expect(await liveAdmins()).toEqual([]);
  });
});
