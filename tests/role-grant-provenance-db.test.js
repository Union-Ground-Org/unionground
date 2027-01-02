// @vitest-environment node
// LEDGER-1620: on a disposable migrated database, every chapter role grant and
// revoke audit row records whether it changed a role row (detail.changed), an
// invitation that assigns a role audits it, and the Admin desk counts as
// "Staff roles granted" only the grants proven to have changed something, from
// the recorded cutover (private.role_grant_provenance_epoch) on.
//
// Every fixture is fictional and lives in one transaction per test that is
// rolled back. The Admin read is re-created inside it with now() fixed, and the
// cutover row is moved inside it, so the proof reads the same periods whenever
// it runs.
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SWITCH = "features.governance.group_time_zones";
const ZONE = "Europe/Berlin";
const INSTANT = "2026-12-10T15:00:00Z";
const HU = "history_unavailable";

live("staff role grants record what they changed (LEDGER-1620)", () => {
  let db;
  let w;
  const q = (text, values = []) => db.query(text, values);
  const one = async (text, values = []) => (await q(text, values)).rows[0]?.v;

  // Runs sql as the person; a read that answers keeps what it wrote, a
  // refused one is rolled back to its savepoint.
  async function as(person, sql, params = [], { role = "authenticated", claimsRole = role } = {}) {
    await q("savepoint caller");
    try {
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: person, role: claimsRole, session_id: w.sessions[person], aal: "aal2" })]);
      await q(`set local role ${role}`);
      const result = await q(sql, params);
      await q("reset role");
      await q("select set_config('request.jwt.claims', '', true)");
      await q("release savepoint caller");
      return { data: result.rows[0]?.data };
    } catch (error) {
      await q("rollback to savepoint caller");
      await q("release savepoint caller");
      return { code: error.code, message: error.message };
    }
  }

  async function people(count, { org = w.org, chapter = w.chapter } = {}) {
    const ids = Array.from({ length: count }, () => randomUUID());
    for (const id of ids) w.sessions[id] = randomUUID();
    await q("insert into auth.users(id, email) select u, u::text || '@role-grants.invalid' from unnest($1::uuid[]) u", [ids]);
    await q("update public.member_profiles set chapter_id = $2, full_name = 'Fictional grant member', language = 'en' where id = any($1::uuid[])", [ids, chapter]);
    await q("insert into public.organization_memberships(organization_id, user_id, status) select $2, u, 'active' from unnest($1::uuid[]) u", [ids, org]);
    await q("insert into public.member_chapter_memberships(user_id, chapter_id, status) select u, $2, 'active' from unnest($1::uuid[]) u", [ids, chapter]);
    await q("insert into auth.sessions(id, user_id, created_at, updated_at, aal) select (s ->> 'session')::uuid, (s ->> 'user')::uuid, now(), now(), 'aal2' from jsonb_array_elements($1::jsonb) s",
      [JSON.stringify(ids.map((id) => ({ user: id, session: w.sessions[id] })))]);
    await q("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) select gen_random_uuid(), u, 'Grant proof', 'totp', 'verified', now(), now() from unnest($1::uuid[]) u", [ids]);
    return ids;
  }
  // A role held through an assignment that wrote no audit row.
  async function holdUnaudited(ids, role) {
    await q("insert into public.member_roles(user_id, role, chapter_id) select u, $2, $3 from unnest($1::uuid[]) u on conflict do nothing", [ids, role, w.chapter]);
    await q("insert into public.member_role_chapters(user_id, role, chapter_id) select u, $2, $3 from unnest($1::uuid[]) u", [ids, role, w.chapter]);
  }
  const setRole = (target, role, enabled) => as(w.admin, "select public.set_member_chapter_role($1, $2, $3, $4) data", [target, w.chapter, role, enabled]);
  const audits = (target, action) => q("select detail from public.member_admin_audit where target_user = $1 and action = $2 order by created_at, id", [target, action]).then((r) => r.rows.map((row) => row.detail));
  const cutover = (at) => q("update private.role_grant_provenance_epoch set recorded_from = $1::timestamptz", [at]);
  const roleGrants = async (unit = "month", periods = 2) => (await as(w.admin, "select public.get_admin_desk_trends($1, $2) data", [unit, periods])).data.figures.roleGrants;

  async function invitation(role, inviter = w.admin) {
    const id = randomUUID(), user = randomUUID();
    const email = `invitee-${id}@example.invalid`;
    await q("set local session_replication_role = replica");
    await q(`insert into public.member_invitations(id, normalized_email, full_name, first_name, initials, chapter_id, expires_at,
        status, token_hash, accepting_at, initial_role, invited_by, kind, source)
      values ($1, $2, 'Fictional Invitee', 'Fictional', 'FI', $3, now() + interval '1 day', 'accepting', $4, now(), $5, $6, 'provision', 'adhoc')`,
    [id, email, w.chapter, createHash("sha256").update(id).digest("hex"), role, inviter]);
    await q("set local session_replication_role = origin");
    await q(`insert into auth.users(id, email, raw_user_meta_data, raw_app_meta_data, banned_until)
      values ($1, $2, $3::jsonb, '{"union_ground_provisioning":"pending"}'::jsonb, now() + interval '1 hour')`,
    [user, email, JSON.stringify({ union_base_invitation_id: id, chapter_id: w.chapter })]);
    await q("update public.member_profiles set chapter_id = $2, full_name = 'Fictional A Invitee' where id = $1", [user, w.chapter]);
    await q("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active') on conflict do nothing", [user, w.chapter]);
    return { id, user };
  }
  const finalizeInvitation = ({ id, user }) => as(null,
    "select public.finalize_member_invitation($1, $2) data", [id, user], { role: "service_role" });

  async function otherOrganization() {
    const org = randomUUID(), chapter = `rg-${org}`;
    await q("insert into public.organizations(id, slug, name, time_zone, kind) values ($1::uuid, $1::text, 'Fictional Birch Local', $2, 'union')", [org, ZONE]);
    await q("insert into public.chapters(id, name, slug, organization_id, order_index) values ($1, 'Birch chapter', $1, $2, 916202)", [chapter, org]);
    await q("insert into public.org_security_policy(id, organization_id, require_staff_mfa) values (true, $1, true)", [org]);
    const [admin] = await people(1, { org, chapter });
    await q("insert into public.member_roles(user_id, role, chapter_id) values ($1, 'admin', $2)", [admin, chapter]);
    await q("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, 'admin', $2)", [admin, chapter]);
    return { org, chapter, admin };
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "role-grant-provenance-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    w = { org: randomUUID(), sessions: {} };
    w.chapter = `rg-${w.org}`;
    await q("insert into public.organizations(id, slug, name, time_zone, kind) values ($1::uuid, $1::text, 'Fictional Rowan Local', $2, 'union')", [w.org, ZONE]);
    await q("insert into public.chapters(id, name, slug, organization_id, order_index) values ($1, 'Rowan chapter', $1, $2, 916201)", [w.chapter, w.org]);
    await q("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
    await q("insert into public.org_security_policy(id, organization_id, require_staff_mfa) values (true, $1, true) on conflict do nothing", [w.org]);
    [w.admin] = await people(1);
    await q("insert into public.member_roles(user_id, role, chapter_id) values ($1, 'admin', $2)", [w.admin, w.chapter]);
    await q("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, 'admin', $2)", [w.admin, w.chapter]);
    const definition = await one("select pg_get_functiondef('public.get_admin_desk_trends(text,integer)'::regprocedure) v");
    await q(definition.replaceAll("pg_catalog.now()", `'${INSTANT}'::timestamptz`));
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("records changed true on a real grant and changed false on a grant of a role already held", async () => {
    const [fresh, held] = await people(2);
    await holdUnaudited([held], "coordinator");
    expect((await setRole(fresh, "coordinator", true)).code).toBeUndefined();
    expect((await setRole(held, "coordinator", true)).code).toBeUndefined();
    expect(await audits(fresh, "grant_role")).toEqual([{ role: "coordinator", chapterId: w.chapter, changed: true }]);
    // The row is still written (Recent admin activity lists it), saying nothing changed.
    expect(await audits(held, "grant_role")).toEqual([{ role: "coordinator", chapterId: w.chapter, changed: false }]);
  });

  it("records changed false on a revoke of a role not held, and true on a real revoke", async () => {
    const [never, holder] = await people(2);
    await holdUnaudited([holder], "advisor");
    expect((await setRole(never, "advisor", false)).code).toBeUndefined();
    expect((await setRole(holder, "advisor", false)).code).toBeUndefined();
    expect(await audits(never, "revoke_role")).toEqual([{ role: "advisor", chapterId: w.chapter, changed: false }]);
    expect(await audits(holder, "revoke_role")).toEqual([{ role: "advisor", chapterId: w.chapter, changed: true }]);
  });

  it("audits the role an invitation assigns, only when it was actually inserted", async () => {
    const finalize = async (role, alreadyHeld) => {
      const id = randomUUID();
      const user = randomUUID();
      const email = `invitee-${id}@example.invalid`;
      await q("set local session_replication_role = replica");
      await q(`insert into public.member_invitations(id, normalized_email, full_name, first_name, initials, chapter_id, expires_at,
          status, token_hash, accepting_at, initial_role, invited_by, kind, source)
        values ($1, $2, 'Fictional Invitee', 'Fictional', 'FI', $3, now() + interval '1 day', 'accepting', $4, now(), $5, $6, 'provision', 'adhoc')`,
      [id, email, w.chapter, createHash("sha256").update(id).digest("hex"), role, w.admin]);
      await q("set local session_replication_role = origin");
      await q(`insert into auth.users(id, email, raw_user_meta_data, raw_app_meta_data, banned_until)
        values ($1, $2, $3::jsonb, '{"union_ground_provisioning":"pending"}'::jsonb, now() + interval '1 hour')`,
      [user, email, JSON.stringify({ union_base_invitation_id: id, chapter_id: w.chapter })]);
      await q("update public.member_profiles set chapter_id = $2 where id = $1", [user, w.chapter]);
      await q("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active') on conflict do nothing", [user, w.chapter]);
      if (alreadyHeld) {
        await q("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active') on conflict do nothing", [w.org, user]);
        await holdUnaudited([user], role);
      }
      await q("savepoint finalize");
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "service_role" })]);
      await q("select public.finalize_member_invitation($1, $2)", [id, user]);
      await q("select set_config('request.jwt.claims', '', true)");
      await q("release savepoint finalize");
      return user;
    };
    const invited = await finalize("coordinator", false);
    expect((await q("select role from public.member_role_chapters where user_id = $1", [invited])).rows).toEqual([{ role: "coordinator" }]);
    const rows = (await q("select actor, detail from public.member_admin_audit where target_user = $1 and action = 'grant_role'", [invited])).rows;
    expect(rows).toEqual([{ actor: w.admin, detail: { role: "coordinator", chapterId: w.chapter, changed: true } }]);
    // A role the account already held is not inserted again, so no grant is audited.
    const holder = await finalize("advisor", true);
    expect(await audits(holder, "grant_role")).toEqual([]);
  });

  it("keeps an A invitation grant exclusively in A after its inviter departs and switches to B", async () => {
    const b = await otherOrganization();
    const [inviter] = await people(1);
    await holdUnaudited([inviter], "admin");
    const pending = await invitation("coordinator", inviter);
    await q("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [b.org, inviter]);
    await q("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [inviter, b.chapter]);
    expect((await as(w.admin, "select public.revoke_member_chapter_membership($1, $2) data", [inviter, w.chapter])).code).toBeUndefined();
    expect((await as(inviter, "select public.switch_my_chapter($1) data", [b.chapter])).code).toBeUndefined();
    expect(await one("select chapter_id v from public.member_profiles where id = $1", [inviter])).toBe(b.chapter);
    expect((await finalizeInvitation(pending)).data).toEqual({ prepared: true, userId: pending.user });
    expect((await q("select actor, organization_id, detail from public.member_admin_audit where target_user = $1 and action = 'grant_role'", [pending.user])).rows)
      .toEqual([{ actor: inviter, organization_id: w.org, detail: { role: "coordinator", chapterId: w.chapter, changed: true } }]);
    const aFeed = await as(w.admin, "select public.get_admin_audit(200) data");
    const bFeed = await as(b.admin, "select public.get_admin_audit(200) data");
    expect(aFeed.code).toBeUndefined(); expect(bFeed.code).toBeUndefined();
    expect(aFeed.data.filter(row => row.targetId === pending.user)).toMatchObject([
      { action: "grant_role", targetName: "Fictional A Invitee", detail: { chapterId: w.chapter, role: "coordinator", changed: true } },
    ]);
    expect(bFeed.data.some(row => row.targetId === pending.user || row.targetName === "Fictional A Invitee")).toBe(false);
  });

  it("keeps the invitation tenant and attribution when its inviter has no selected workspace", async () => {
    const [inviter] = await people(1);
    await holdUnaudited([inviter], "admin");
    const pending = await invitation("coordinator", inviter);
    expect((await as(w.admin, "select public.revoke_member_chapter_membership($1, $2) data", [inviter, w.chapter])).code).toBeUndefined();
    expect(await one("select chapter_id v from public.member_profiles where id = $1", [inviter])).toBeNull();
    expect((await finalizeInvitation(pending)).data).toEqual({ prepared: true, userId: pending.user });
    expect((await q("select actor, organization_id from public.member_admin_audit where target_user = $1 and action = 'grant_role'", [pending.user])).rows)
      .toEqual([{ actor: inviter, organization_id: w.org }]);
    expect((await as(w.admin, "select public.get_admin_audit(200) data")).data.some(row => row.targetId === pending.user)).toBe(true);
    // An acceptance retry must not invent a second changed grant.
    expect((await finalizeInvitation(pending)).data).toEqual({ prepared: true, userId: pending.user });
    expect(await audits(pending.user, "grant_role")).toHaveLength(1);
  });

  it("refuses a role invitation whose stored chapter no longer has an active organization", async () => {
    const pending = await invitation("coordinator");
    await q("update public.organizations set status = 'suspended' where id = $1", [w.org]);
    expect((await finalizeInvitation(pending)).code).toBe("42501");
    expect(await audits(pending.user, "grant_role")).toEqual([]);
    expect((await q("select role from public.member_role_chapters where user_id = $1", [pending.user])).rows).toEqual([]);
    expect(await one("select auth_user_id v from public.member_invitations where id = $1", [pending.id])).toBeNull();
  });

  it("keeps the stored tenant when account deletion has pseudonymized the inviter", async () => {
    const [inviter] = await people(1);
    const pending = await invitation("coordinator", inviter);
    await q("delete from auth.users where id = $1", [inviter]);
    expect(await one("select invited_by v from public.member_invitations where id = $1", [pending.id])).toBeNull();
    expect((await finalizeInvitation(pending)).data).toEqual({ prepared: true, userId: pending.user });
    expect((await q("select actor, organization_id from public.member_admin_audit where target_user = $1 and action = 'grant_role'", [pending.user])).rows)
      .toEqual([{ actor: null, organization_id: w.org }]);
    expect((await as(w.admin, "select public.get_admin_audit(200) data")).data.some(row => row.targetId === pending.user)).toBe(true);
  });

  it("refuses forged invitation audit scope, actor, detail, identity and client writes", async () => {
    const b = await otherOrganization();
    const pending = await invitation("coordinator");
    expect((await finalizeInvitation(pending)).data).toEqual({ prepared: true, userId: pending.user });
    const detail = { chapterId: w.chapter, role: "coordinator", changed: true };
    // The real finalizer executes as its definer with service-role claims.
    // Direct API table writes are separately refused, including service_role.
    const insert = (actor, org, value, role = "postgres") => as(role === "authenticated" ? w.admin : null,
      "insert into public.member_admin_audit(actor, action, target_user, organization_id, detail) values ($1, 'grant_role', $2, $3, $4::jsonb) returning id data",
      [actor, pending.user, org, JSON.stringify(value)], { role, claimsRole: role === "postgres" ? "service_role" : role });
    expect(await insert(w.admin, w.org, detail, "service_role")).toMatchObject({
      code: "42501", message: "permission denied for table member_admin_audit",
    });
    const control = await insert(w.admin, w.org, detail);
    expect(control.code).toBeUndefined();
    expect(control.data).toBeTruthy();
    await q("delete from public.member_admin_audit where id = $1", [control.data]);
    for (const [actor, org, value] of [
      [w.admin, b.org, detail], [b.admin, w.org, detail],
      [w.admin, w.org, { ...detail, chapterId: b.chapter }],
      [w.admin, w.org, { ...detail, role: "admin" }],
      [w.admin, w.org, { ...detail, changed: false }],
      [w.admin, w.org, { ...detail, organizationId: b.org }],
    ]) expect(await insert(actor, org, value)).toMatchObject({ code: "42501", message: "invitation audit binding mismatch" });
    expect((await insert(w.admin, w.org, detail, "authenticated")).code).toBe("42501");
    // Neither an unlinked pending identity nor caller-supplied metadata can
    // stand in for the authoritative invitation-to-account association.
    await q("update auth.users set raw_user_meta_data = '{}'::jsonb where id = $1", [pending.user]);
    expect(await insert(w.admin, w.org, detail)).toMatchObject({ code: "42501", message: "invitation audit binding mismatch" });
    expect(await audits(pending.user, "grant_role")).toHaveLength(1);
  });

  it("never counts a grant that changed nothing after an invitation assigned the role", async () => {
    await cutover("2026-11-01T00:00:00Z");
    const holders = await people(26);
    await holdUnaudited(holders, "coordinator");
    for (const holder of holders) expect((await setRole(holder, "coordinator", true)).code).toBeUndefined();
    const grants = await roleGrants();
    // November began before the cutover; December's 26 grant rows changed nothing.
    expect(grants.history).toEqual([null, null]);
    expect(grants.reasons).toEqual([HU, "small_group"]);
  });

  it("counts real grants from the cutover on, floored, and leaves a period that began before it unavailable", async () => {
    await cutover("2026-11-01T00:00:00Z");
    const fresh = await people(26);
    for (const person of fresh) expect((await setRole(person, "coordinator", true)).code).toBeUndefined();
    const grants = await roleGrants();
    // November (from October 31, 23:00 UTC in Berlin) starts before the cutover.
    expect(grants.history).toEqual([null, 26]);
    expect(grants.reasons).toEqual([HU, null]);
    // A cutover after December began makes December unavailable too.
    await cutover("2026-12-05T00:00:00Z");
    expect((await roleGrants()).reasons).toEqual([HU, HU]);
  });

  // A new organization's first admin (the founder invitation, and the two
  // organization-creation functions) is a grant too: it writes the same
  // organization-wide granted event set_member_organization_role writes.
  it("counts a new organization's founder admin among the grants", async () => {
    await cutover("2026-11-01T00:00:00Z");
    const fresh = await people(25);
    for (const person of fresh) expect((await setRole(person, "coordinator", true)).code).toBeUndefined();
    const [founder] = await people(1);
    const id = randomUUID();
    await q("set local session_replication_role = replica");
    await q(`insert into public.member_invitations(id, normalized_email, full_name, first_name, initials, chapter_id, expires_at,
        status, token_hash, accepting_at, auth_user_id, kind, source)
      values ($1, $2, 'Fictional Founder', 'Fictional', 'FF', $3, now() + interval '1 day', 'accepting', $4, now(), $5, 'founder', 'adhoc')`,
    [id, `founder-${id}@example.invalid`, w.chapter, createHash("sha256").update(id).digest("hex"), founder]);
    await q("set local session_replication_role = origin");
    await q("update public.member_invitations set status = 'accepted', accepted_at = now(), token_hash = null where id = $1", [id]);
    expect((await q("select role from public.organization_role_grants where organization_id = $1 and user_id = $2", [w.org, founder])).rows).toEqual([{ role: "admin" }]);
    const events = (await q("select actor_user_id, metadata from public.organization_audit_events where organization_id = $1 and event_type = 'organization_role_granted'", [w.org])).rows;
    expect(events).toEqual([{ actor_user_id: founder, metadata: { organizationId: w.org, userId: founder, role: "admin" } }]);
    // 25 chapter grants and the founder's organization grant: 26, released.
    const grants = await roleGrants();
    expect(grants.history).toEqual([null, 26]);
    expect(grants.reasons).toEqual([HU, null]);
  });
});
