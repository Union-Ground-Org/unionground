// @vitest-environment node
// An earlier access fix
// (#15592): on a disposable migrated database, deleting an account clears the
// name, address and import details other people entered for the person, in the
// same transaction; the migration does the same for earlier deletions; and an
// invitation still waiting for an answer, a new invitation to the same address
// and the send limits work as before. The person's name leaves their posts and
// replies in chapter threads and stays on cases,
// case history and ballot nominations.
//
// Every fixture is fictional and lives inside one transaction per test that is
// rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const directory = new URL("../supabase/migrations/", import.meta.url);
const migration = readFileSync(new URL(readdirSync(directory).find((name) => name.endsWith("_clear_deleted_account_identity.sql")), directory), "utf8");
const earlierDeletions = migration.slice(migration.indexOf("do $earlier$"), migration.indexOf("$earlier$;") + "$earlier$;".length);
const earlierPosts = migration.slice(migration.indexOf("do $earlier_posts$"), migration.indexOf("$earlier_posts$;") + "$earlier_posts$;".length);
const CLEARED = { normalized_email: "", full_name: "Deleted account", first_name: "Deleted", initials: "D" };

live("deleted account identity (#15592)", () => {
  let db;
  let w;
  const q = (text, values = []) => db.query(text, values);
  const refused = async (text, values) => {
    await q("savepoint attempt");
    const code = await q(text, values).then(() => null, (error) => error.code);
    await q("rollback to savepoint attempt");
    return code;
  };

  async function account(email, { chapter = w.chapter, org = w.org, provisioning = null, role = null } = {}) {
    const id = randomUUID();
    await q("insert into auth.users(id, email, raw_app_meta_data) values ($1, $2, $3::jsonb)", [id, email, JSON.stringify(provisioning ? { union_ground_provisioning: provisioning } : {})]);
    await q("update public.member_profiles set full_name = 'Fictional Rowan Member', chapter_id = $2 where id = $1", [id, chapter]);
    await q("insert into public.organization_memberships(organization_id, user_id) values ($1, $2) on conflict do nothing", [org, id]);
    await q("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2) on conflict do nothing", [id, chapter]);
    if (role) {
      await q("insert into public.member_roles(user_id, role, chapter_id) values ($1, $2, $3)", [id, role, chapter]);
      await q("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, $2, $3)", [id, role, chapter]);
      w.sessions[id] = randomUUID();
      await q("insert into auth.sessions(id, user_id, created_at, updated_at, aal) values ($1, $2, now(), now(), 'aal2')", [w.sessions[id], id]);
      await q("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) values (gen_random_uuid(), $1, 'Deletion proof', 'totp', 'verified', now(), now())", [id]);
    }
    return id;
  }
  async function invitation(email, status, { person = null, kind = "provision", at = "2026-11-02T12:00:00Z", chapter = w.chapter } = {}) {
    const waiting = status === "pending" || status === "accepting";
    const { rows } = await q(`insert into public.member_invitations(normalized_email, full_name, first_name, initials, chapter_id, status, kind, auth_user_id, invited_by, token_hash, created_at, expires_at, accepting_at, accepted_at, revoked_at)
      values ($1, 'Fictional Rowan Member', 'Rowan', 'RM', $2, $3, $4, $5, $6, $7, $8::timestamptz, now() + interval '1 day', $9::timestamptz, $10::timestamptz, $11::timestamptz) returning id`,
    [email, chapter, status, kind, person, w.admin, waiting ? randomUUID().replaceAll("-", "").repeat(2) : null, at,
      status === "accepting" ? at : null, status === "accepted" ? at : null, status === "revoked" ? at : null]);
    return rows[0].id;
  }
  const row = async (id) => (await q("select normalized_email, full_name, first_name, initials, status, token_hash is not null as open, accepted_at is not null as accepted, auth_user_id from public.member_invitations where id = $1", [id])).rows[0];
  const remove = (id) => q("delete from auth.users where id = $1", [id]);

  async function as(person, sql, params = []) {
    await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: person, role: "authenticated", session_id: w.sessions[person], aal: "aal2" })]);
    await q("set local role authenticated");
    try { return (await q(sql, params)).rows[0]?.data; } finally {
      await q("reset role");
      await q("select set_config('request.jwt.claims', '', true)");
    }
  }

  // A thread, and posts written the way the app writes them: as the signed-in
  // author, so the database copies the name from their profile.
  const signedIn = (author) => q("select set_config('request.jwt.claims', $1, true)", [author ? JSON.stringify({ sub: author, role: "authenticated", session_id: w.sessions[author], aal: "aal2" }) : ""]);
  async function thread() {
    await signedIn(w.admin);
    const [space, id] = [randomUUID(), randomUUID()];
    await q("insert into public.chapter_spaces(id, chapter_id, name) values ($1, $2, 'Rowan channel')", [space, w.chapter]);
    await q("insert into public.chapter_threads(id, space_id, chapter_id, title) values ($1, $2, $3, 'Rowan thread')", [id, space, w.chapter]);
    await signedIn(null);
    return id;
  }
  async function post(threadId, author, body, parent = null) {
    await signedIn(author);
    const { rows } = await q("insert into public.chapter_thread_posts(thread_id, chapter_id, author_id, body, parent_post_id) values ($1, $2, $3, $4, $5) returning id", [threadId, w.chapter, author, body, parent]);
    await signedIn(null);
    return rows[0].id;
  }
  const written = async (id) => (await q("select author_id, author_name, author_initials, author_role, body from public.chapter_thread_posts where id = $1", [id])).rows[0];
  const GONE = { author_id: null, author_name: "Deleted account", author_initials: "" };

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "deleted-account-identity-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '60s'");
    const key = randomUUID();
    w = { org: randomUUID(), chapter: `da-${key}`, email: `rowan-${key}@deleted-proof.invalid`, sessions: {} };
    await q("insert into public.organizations(id, slug, name, time_zone, kind) values ($1::uuid, $1::text, 'Fictional Rowan Local', 'America/New_York', 'union')", [w.org]);
    await q("insert into public.chapters(id, name, slug, organization_id, order_index) values ($1, 'Rowan chapter', $1, $2, 915621)", [w.chapter, w.org]);
    w.admin = await account(`admin-${key}@deleted-proof.invalid`, { role: "admin" });
    w.second = await account(`second-${key}@deleted-proof.invalid`, { role: "admin" });
  }, 60_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("clears the accepted invitation and earlier finished ones, and keeps when, where and how they ended", async () => {
    const person = await account(w.email);
    const accepted = await invitation(w.email, "accepted", { person });
    const earlier = {};
    for (const status of ["superseded", "revoked", "expired", "delivery_failed"]) earlier[status] = await invitation(w.email, status, { at: "2026-10-02T12:00:00Z" });
    const other = await invitation("someone-else@deleted-proof.invalid", "expired");
    await remove(person);
    expect(await row(accepted)).toEqual({ ...CLEARED, status: "accepted", open: false, accepted: true, auth_user_id: null });
    for (const [status, id] of Object.entries(earlier)) {
      expect(await row(id), status).toMatchObject({ ...CLEARED, status: status === "revoked" ? "revoked" : "superseded", open: false });
    }
    expect(await row(other)).toMatchObject({ normalized_email: "someone-else@deleted-proof.invalid", full_name: "Fictional Rowan Member", status: "expired" });
  });

  it("clears the invitation when the person changed their address after accepting it", async () => {
    const person = await account(`new-${w.email}`);
    const accepted = await invitation(w.email, "accepted", { person });
    const earlier = await invitation(w.email, "expired", { at: "2026-10-02T12:00:00Z" });
    await remove(person);
    expect(await row(accepted)).toMatchObject(CLEARED);
    expect(await row(earlier)).toMatchObject(CLEARED);
  });

  it("closes an invitation to come back to the deleted account, and leaves one still waiting for a new member", async () => {
    const person = await account(w.email);
    const back = await invitation(w.email, "pending", { kind: "reactivation" });
    const waiting = await invitation(`waiting-${w.email}`, "pending");
    await remove(person);
    expect(await row(back)).toMatchObject({ ...CLEARED, status: "superseded", open: false });
    expect(await row(waiting)).toMatchObject({ normalized_email: `waiting-${w.email}`, full_name: "Fictional Rowan Member", status: "pending", open: true });

    const again = await account(`waiting-${w.email}`);
    await remove(again);
    expect(await row(waiting)).toMatchObject({ normalized_email: `waiting-${w.email}`, status: "pending", open: true });
  });

  it("keeps an open invitation when the account being set up for it is removed again", async () => {
    const earlier = await invitation(w.email, "superseded", { at: "2026-10-02T12:00:00Z" });
    const person = await account(w.email, { provisioning: "pending" });
    const accepting = await invitation(w.email, "accepting", { person });
    await remove(person);
    expect(await row(accepting)).toMatchObject({ normalized_email: w.email, full_name: "Fictional Rowan Member", status: "accepting", open: true });
    expect(await row(earlier)).toMatchObject({ normalized_email: w.email });
  });

  it("clears an accepted invitation although the account was labelled as still being set up", async () => {
    // The reply to the last step was lost: accepted here, and the account put
    // back to pending by api/accept-invitation.js.
    const person = await account(w.email, { provisioning: "pending" });
    const accepted = await invitation(w.email, "accepted", { person });
    await remove(person);
    expect(await row(accepted)).toEqual({ ...CLEARED, status: "accepted", open: false, accepted: true, auth_user_id: null });
  });

  it("closes an invitation bound to the account whose last step never finished", async () => {
    const person = await account(w.email, { provisioning: "active" });
    const accepting = await invitation(w.email, "accepting", { person });
    await remove(person);
    expect(await row(accepting)).toMatchObject({ ...CLEARED, status: "superseded", open: false, auth_user_id: null });
  });

  // #15627
  it("clears what was sent to the first address when the last step never finished and the person changed it since", async () => {
    const person = await account(`new-${w.email}`, { provisioning: "active" });
    const accepting = await invitation(w.email, "accepting", { person });
    const earlier = await invitation(w.email, "expired", { at: "2026-10-02T12:00:00Z" });
    const suggested = (await q(`insert into public.member_requests(organization_id, chapter_id, kind, requester_user_id, invitee_name, invitee_email, note, status, decided_at)
      values ($1, $2, 'invitation_suggestion', $3, 'Fictional Rowan Member', $4, 'Fictional note', 'approved', now()) returning id`, [w.org, w.chapter, w.admin, w.email])).rows[0].id;
    await remove(person);
    expect(await row(accepting)).toMatchObject({ ...CLEARED, status: "superseded", open: false, auth_user_id: null });
    expect(await row(earlier)).toMatchObject({ ...CLEARED, status: "superseded" });
    expect((await q("select invitee_name, invitee_email, note from public.member_requests where id = $1", [suggested])).rows[0]).toEqual({ invitee_name: null, invitee_email: null, note: null });
  });

  it("leaves finished invitations to an address another account uses", async () => {
    const person = await account(`new-${w.email}`);
    const accepted = await invitation(w.email, "accepted", { person });
    const holder = await account(w.email);
    const theirs = await invitation(w.email, "accepted", { person: holder, at: "2026-11-20T12:00:00Z" });
    await remove(person);
    expect(await row(accepted)).toMatchObject(CLEARED);
    expect(await row(theirs)).toMatchObject({ normalized_email: w.email, full_name: "Fictional Rowan Member" });
  });

  it("clears a decided suggestion to invite the person and keeps one still waiting for a decision", async () => {
    const person = await account(w.email);
    await invitation(w.email, "accepted", { person });
    const suggest = async (status) => (await q(`insert into public.member_requests(organization_id, chapter_id, kind, requester_user_id, invitee_name, invitee_email, note, status, decided_at)
      values ($1, $2, 'invitation_suggestion', $3, 'Fictional Rowan Member', $4, 'Rowan works nights, 617-555-0143', $5, case when $5 = 'pending' then null else now() end) returning id`,
    [w.org, w.chapter, w.admin, w.email, status])).rows[0].id;
    const [approved, declined, pending] = [await suggest("approved"), await suggest("declined"), await suggest("pending")];
    await remove(person);
    const read = async (id) => (await q("select invitee_name, invitee_email, note, status from public.member_requests where id = $1", [id])).rows[0];
    expect(await read(approved)).toEqual({ invitee_name: null, invitee_email: null, note: null, status: "approved" });
    expect(await read(declined)).toEqual({ invitee_name: null, invitee_email: null, note: null, status: "declined" });
    expect(await read(pending)).toEqual({ invitee_name: "Fictional Rowan Member", invitee_email: w.email, note: "Rowan works nights, 617-555-0143", status: "pending" });
  });

  it("empties the person's roster import rows by account, by id cell and by address, and no other row", async () => {
    const person = await account(w.email);
    const batch = randomUUID();
    await q("insert into public.organization_import_batches(id, organization_id, kind, filename, mapping, row_count, created_by) values ($1, $2, 'member', 'roster.csv', '{\"Email\":\"email\"}', 4, $3)", [batch, w.org, w.admin]);
    const rows = [
      { email: "old@deleted-proof.invalid", phone: "617-555-0143", _resolved_member_id: person },
      { member_id: person.toUpperCase(), administrative_notes: "Fictional note" },
      { email: w.email.toUpperCase(), phone: "617-555-0143" },
      { email: "another@deleted-proof.invalid", phone: "617-555-0188" },
    ];
    for (const [index, data] of rows.entries()) {
      await q("insert into public.organization_import_rows(organization_id, batch_id, row_number, normalized_data) values ($1, $2, $3, $4::jsonb)", [w.org, batch, index + 1, JSON.stringify(data)]);
    }
    await remove(person);
    const kept = (await q("select normalized_data from public.organization_import_rows where batch_id = $1 order by row_number", [batch])).rows.map((item) => item.normalized_data);
    expect(kept).toEqual([{}, {}, {}, rows[3]]);
  });

  it("lists the invitation as a deleted account, then invites the same address again under the same send limits", async () => {
    const person = await account(w.email);
    const accepted = await invitation(w.email, "accepted", { person });
    const listed = async () => (await as(w.admin, "select public.get_member_invitations(50) data")).items;
    const invite = (email) => as(w.admin, "select public.create_member_invitation($1, 'Fictional Rowan Member', $2, null, 'en', $3) data", [email, w.chapter, randomUUID().replaceAll("-", "").repeat(2)]);
    await invite(`first-${w.email}`);
    const spent = async () => (await q("select coalesce(sum(request_count), 0)::integer n from private.member_invitation_admin_limits where scope_key like '%' || $1 || '%'", [w.admin])).rows[0].n;
    const before = await spent();
    expect(before).toBeGreaterThan(0);
    await remove(person);
    expect(await spent()).toBe(before);
    expect((await listed()).find((item) => item.id === accepted)).toMatchObject({ normalizedEmail: "", fullName: "Deleted account", status: "accepted" });
    const sent = await invite(w.email);
    expect(sent).toMatchObject({ send: true });
    expect(await spent()).toBeGreaterThan(before);
    expect((await listed()).find((item) => item.normalizedEmail === w.email)).toMatchObject({ fullName: "Fictional Rowan Member", status: "pending" });
    expect(await row(accepted)).toMatchObject(CLEARED);
  });

  it("never lets an invitation be waiting, or able to be sent again, with an empty address", async () => {
    const waiting = await invitation(w.email, "pending");
    expect(await refused("update public.member_invitations set normalized_email = '' where id = $1", [waiting])).toBe("23514");
    // #15601: one that failed or ran out may lose its address, and then the database sends nothing.
    for (const status of ["delivery_failed", "expired"]) {
      const ended = await invitation(`${status}-${w.email}`, status);
      await q("update public.member_invitations set normalized_email = '' where id = $1", [ended]);
      expect(await as(w.admin, "select public.resend_member_invitation($1, $2) data", [ended, randomUUID().replaceAll("-", "").repeat(2)])).toEqual({ accepted: true, send: false });
      expect((await q("select count(*)::integer n from public.member_invitations where replaces_id = $1", [ended])).rows[0].n).toBe(0);
    }
  });

  it("takes the name off the person's posts and replies, and keeps the words, the role label and everyone else's name", async () => {
    const person = await account(w.email, { role: "steward" });
    const room = await thread();
    const mine = await post(room, person, "Fictional words");
    const theirs = await post(room, w.admin, "Fictional answer", mine);
    const reply = await post(room, person, "Fictional reply", theirs);
    expect(await written(mine)).toMatchObject({ author_id: person, author_name: "Fictional Rowan Member", author_role: "steward" });
    await remove(person);
    expect(await written(mine)).toEqual({ ...GONE, author_role: "steward", body: "Fictional words" });
    expect(await written(reply)).toEqual({ ...GONE, author_role: "steward", body: "Fictional reply" });
    expect(await written(theirs)).toMatchObject({ author_id: w.admin, author_name: "Fictional Rowan Member", body: "Fictional answer" });
  });

  it("still lets nobody change a post's name while the account exists", async () => {
    const person = await account(w.email);
    const mine = await post(await thread(), person, "Fictional words");
    await q("update public.chapter_thread_posts set author_name = 'Someone else', author_initials = 'SE', author_role = 'president', author_id = null where id = $1", [mine]);
    expect(await written(mine)).toMatchObject({ author_id: person, author_name: "Fictional Rowan Member", author_role: null });
  });

  it("keeps the name on cases, case history and ballot nominations", async () => {
    const person = await account(w.email, { role: "steward" });
    const id = randomUUID();
    await q("insert into public.member_cases(id, user_id, reference, title, case_type, organization_id, chapter_id, steward_user_id, steward_name) values ($1, $2, $3, 'Fictional case', 'other', $4, $5, $6, 'Fictional Rowan Member')", [id, w.second, `RW-${id.slice(0, 8)}`, w.org, w.chapter, person]);
    const ballot = `rowan-${id}`;
    await q("insert into public.member_ballots(id, title, closes_at, active, campaign_state, order_index, chapter_id, organization_id, max_selections) values ($1, 'Fictional election', now() + interval '1 day', false, 'draft', 915621, $2, $3, 1)", [ballot, w.chapter, w.org]);
    const nomination = (await q("insert into public.ballot_nominations(organization_id, ballot_id, nominee_name, nominated_by) values ($1, $2, 'Fictional Rowan Member', $3) returning id", [w.org, ballot, w.admin])).rows[0].id;
    const history = () => q("select id, new_row ->> 'steward_name' as name from private.casework_record_versions where record_table = 'member_cases' and record_id = $1 order by id", [id]).then(({ rows }) => rows);
    const before = await history();
    expect(before[0].name).toBe("Fictional Rowan Member");
    await remove(person);
    expect((await q("select steward_user_id, steward_name from public.member_cases where id = $1", [id])).rows[0]).toEqual({ steward_user_id: null, steward_name: "Fictional Rowan Member" });
    expect((await history()).slice(0, before.length)).toEqual(before);
    expect((await q("select nominee_name from public.ballot_nominations where id = $1", [nomination])).rows[0].nominee_name).toBe("Fictional Rowan Member");
  });

  describe("accounts deleted before this change", () => {
    // The trigger as it was: absent. Its body is emptied, since only the owner
    // of auth.users may switch a trigger off; the transaction restores it.
    const deleteAsBefore = async (id) => {
      await q("create or replace function private.clear_deleted_account_identity_before_delete() returns trigger language plpgsql security definer set search_path = '' as $$ begin return old; end; $$");
      await remove(id);
    };

    it("are cleared once, while a later invitation to the same address stays", async () => {
      const person = await account(w.email);
      const accepted = await invitation(w.email, "accepted", { person });
      const earlier = await invitation(w.email, "expired", { at: "2026-10-02T12:00:00Z" });
      const later = await invitation(w.email, "expired", { at: "2026-12-01T12:00:00Z" });
      const waiting = await invitation(w.email, "pending", { at: "2026-12-02T12:00:00Z" });
      const batch = randomUUID();
      await q("insert into public.organization_import_batches(id, organization_id, kind, filename, mapping, row_count, created_by) values ($1, $2, 'member', 'roster.csv', '{}', 1, $3)", [batch, w.org, w.admin]);
      await q("insert into public.organization_import_rows(organization_id, batch_id, row_number, normalized_data) values ($1, $2, 1, $3::jsonb)", [w.org, batch, JSON.stringify({ phone: "617-555-0143", _resolved_member_id: person })]);
      await deleteAsBefore(person);
      expect(await row(accepted)).toMatchObject({ normalized_email: w.email, auth_user_id: null });
      for (let pass = 0; pass < 2; pass += 1) {
        await q(earlierDeletions);
        expect(await row(accepted)).toMatchObject({ ...CLEARED, status: "accepted", accepted: true });
        expect(await row(earlier)).toMatchObject({ ...CLEARED, status: "superseded" });
        expect(await row(later)).toMatchObject({ normalized_email: w.email, status: "expired" });
        expect(await row(waiting)).toMatchObject({ normalized_email: w.email, status: "pending", open: true });
        expect((await q("select normalized_data from public.organization_import_rows where batch_id = $1", [batch])).rows[0].normalized_data).toEqual({});
      }
    });

    it("lose only their accepted invitation when someone uses the address again", async () => {
      const person = await account(w.email);
      const accepted = await invitation(w.email, "accepted", { person });
      const earlier = await invitation(w.email, "expired", { at: "2026-10-02T12:00:00Z" });
      await deleteAsBefore(person);
      const holder = await account(w.email);
      const theirs = await invitation(w.email, "accepted", { person: holder, at: "2026-12-01T12:00:00Z" });
      await q(earlierDeletions);
      expect(await row(accepted)).toMatchObject(CLEARED);
      expect(await row(earlier)).toMatchObject({ normalized_email: w.email });
      expect(await row(theirs)).toMatchObject({ normalized_email: w.email, auth_user_id: holder });
    });

    it("lose their name on old posts, without moving the thread, and posts that prove nothing are left alone", async () => {
      const person = await account(w.email);
      const room = await thread();
      const mine = await post(room, person, "Fictional words");
      const theirs = await post(room, w.admin, "Fictional answer");
      // The two kinds with no account that never held a person's name.
      const unnamed = await post(room, null, "Fictional notice");
      const oldest = await post(room, null, "Fictional early post");
      await q("alter table public.chapter_thread_posts disable trigger user");
      await q("update public.chapter_thread_posts set author_name = '' where id = $1", [oldest]);
      // What an earlier deletion left: no account, the name still there.
      await remove(person);
      await q("update public.chapter_thread_posts set author_name = 'Fictional Rowan Member', author_initials = 'RM' where id = $1", [mine]);
      await q("alter table public.chapter_thread_posts enable trigger user");
      await q("alter table public.chapter_threads disable trigger user");
      await q("update public.chapter_threads set updated_at = '2026-10-02T12:00:00Z' where id = $1", [room]);
      await q("alter table public.chapter_threads enable trigger user");
      expect(await written(mine)).toMatchObject({ author_id: null, author_name: "Fictional Rowan Member" });
      await q("set constraints all immediate");
      for (let pass = 0; pass < 2; pass += 1) {
        await q(earlierPosts);
        expect(await written(mine)).toMatchObject({ ...GONE, body: "Fictional words" });
        expect(await written(theirs)).toMatchObject({ author_id: w.admin, author_name: "Fictional Rowan Member" });
        expect(await written(unnamed)).toMatchObject({ author_id: null, author_name: "Chapter member" });
        expect(await written(oldest)).toMatchObject({ author_id: null, author_name: "" });
        expect((await q("select updated_at from public.chapter_threads where id = $1", [room])).rows[0].updated_at.toISOString()).toBe("2026-10-02T12:00:00.000Z");
      }
      expect((await q("select count(*)::integer n from pg_trigger where tgrelid = 'public.chapter_thread_posts'::regclass and not tgisinternal and tgenabled <> 'O'")).rows[0].n).toBe(0);
    });
  });
});
