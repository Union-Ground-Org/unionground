// @vitest-environment node
// REQ-UNIONGROUND-ADMIN-DEMO-MODE-HIDDEN-FICTIONAL-ORGANIZATION-20261206 (#12624):
// live proof on the disposable stack, against the complete migrated schema,
// that the demo organization is walled off and act-as is bounded by the
// database:
//   - designation, people and membership guards refuse every way a real
//     account could end up inside the demo organization, or a demo person
//     outside it;
//   - the demo organization never clears the signup boundary, so the b20
//     boundary trigger refuses rows joining it to a real organization and a
//     demo person cannot discover real organizations;
//   - email, push, engagement and webhook deliveries are born not-sent;
//   - only a demo_mode operator on an aal2 session can list or act as a demo
//     person, and never as a real account;
//   - binding, ending and the pre-request audit hook behave as documented,
//     and the hook costs an ordinary request almost nothing (timing proof).
// Every case runs in one transaction that rolls back. Offline pins:
// tests/demo-mode-migration.test.js.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.REQUIRE_DB_REPAIR_PROOFS === "1" ? describe : describe.skip;
const TAG = "demo-mode-proof";
const UNAVAILABLE = "demo mode unavailable";

async function connect() {
  const client = new pg.Client({
    connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
    ssl: false,
    application_name: TAG,
  });
  await client.connect();
  return client;
}

async function asRole(client, role, claims = {}) {
  await client.query("reset role");
  await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role, ...claims })]);
  await client.query("select set_config('request.method', '', true), set_config('request.path', '', true)");
  if (role !== "postgres") await client.query(`set local role ${role}`);
}

const asUser = (client, who, extra = {}) =>
  asRole(client, "authenticated", { sub: who.user, session_id: who.session, aal: who.aal ?? "aal2", ...extra });

async function call(client, sql, params = []) {
  const { rows } = await client.query(`select ${sql} as result`, params);
  return rows[0].result;
}

async function expectRefusal(client, attempt, code, message) {
  await client.query("savepoint refusal_probe");
  const error = await attempt().then(() => null, (caught) => caught);
  await client.query("rollback to savepoint refusal_probe");
  expect(error, `expected ${code} ${message ?? ""}`).not.toBeNull();
  expect(error.code).toBe(code);
  if (message) expect(error.message).toBe(message);
}

// An Auth account with a verified factor and one live session.
async function account(client, { demo = false, factor = true, aal = "aal2" } = {}) {
  const user = randomUUID();
  const session = randomUUID();
  await asRole(client, "postgres");
  await client.query("insert into auth.users(id, email, raw_app_meta_data) values ($1, $2, $3)", [
    user, `${TAG}.${user.slice(0, 8)}@fixture.example.invalid`, JSON.stringify(demo ? { ug_demo_persona: true } : {}),
  ]);
  if (factor) {
    await client.query("insert into auth.mfa_factors(id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())", [randomUUID(), user]);
  }
  await client.query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1, $2, $3, now(), now())", [session, user, aal]);
  return { user, session, aal };
}

async function organization(client, { fictional }) {
  const id = randomUUID();
  const chapter = `${TAG}-${id.slice(0, 8)}`;
  await asRole(client, "postgres");
  await client.query("insert into public.organizations(id, slug, name, is_fictional) values ($1, $2, $2, $3)", [id, chapter, fictional]);
  await client.query("insert into public.chapters(id, slug, name, organization_id, order_index) values ($1, $1, $1, $2, 1)", [chapter, id]);
  return { id, chapter };
}

async function join(client, who, org) {
  await asRole(client, "postgres");
  await client.query("insert into public.member_profiles(id, chapter_id) values ($1, $2) on conflict (id) do nothing", [who.user, org.chapter]);
  await client.query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [org.id, who.user]);
  await client.query("insert into public.member_chapter_memberships(chapter_id, user_id) values ($1, $2)", [org.chapter, who.user]);
}

async function persona(client, demoOrg, { key = `p-${randomUUID().slice(0, 8)}`, pickable = true } = {}) {
  const who = await account(client, { demo: true });
  await asRole(client, "postgres");
  await client.query("insert into private.demo_personas(user_id, organization_id, persona_key, label, pickable) values ($1, $2, $3, $4, $5)", [
    who.user, demoOrg.id, key, `Fixture ${key}`, pickable,
  ]);
  await join(client, who, demoOrg);
  return { ...who, key };
}

async function grantDemoMode(client, user, active = true) {
  await asRole(client, "service_role");
  return call(client, "public.set_platform_operator_demo_mode($1, $2, $3, $4)", [user, active, active ? "Fixture demo admin" : null, randomUUID()]);
}

// The whole world most cases need: a real organization with a member, the
// designated demo organization with two pickable people and one background
// person, and a demo_mode operator on an aal2 session.
async function world(client) {
  const real = await organization(client, { fictional: false });
  const demo = await organization(client, { fictional: true });
  await asRole(client, "postgres");
  await client.query("insert into private.demo_organization(organization_id, note) values ($1, 'Fixture demo organization')", [demo.id]);
  const member = await account(client);
  await join(client, member, real);
  const steward = await persona(client, demo, { key: "steward" });
  const memberPersona = await persona(client, demo, { key: "member" });
  const background = await persona(client, demo, { key: "background", pickable: false });
  const admin = await account(client);
  await grantDemoMode(client, admin.user);
  return { real, demo, member, steward, memberPersona, background, admin };
}

async function audit(client, actSession = null) {
  await asRole(client, "postgres");
  const { rows } = await client.query(
    "select event, admin_user_id, persona_user_id, act_session_id, method, path from private.demo_mode_audit where ($1::uuid is null or act_session_id = $1) order by id",
    [actSession],
  );
  return rows;
}

async function withCase(run) {
  const client = await connect();
  try {
    await client.query("begin");
    await asRole(client, "postgres");
    // A fixture of one case never collides with an operator row of another.
    await client.query("delete from private.demo_personas");
    await client.query("delete from private.demo_organization");
    await run(client);
  } finally {
    await client.query("rollback").catch(() => {});
    await client.end();
  }
}

async function authorize(client, who, key) {
  await asUser(client, who);
  return call(client, "public.demo_act_as_authorize($1)", [key]);
}

async function bind(client, grantId, session) {
  await asRole(client, "service_role");
  return call(client, "public.demo_act_as_bind($1, $2)", [grantId, session]);
}

// The claims PostgREST sets for a request from a minted demo person session.
async function asPersonaRequest(client, who, method, path = "/rpc/fixture") {
  await asRole(client, "authenticated", {
    sub: who.user, session_id: who.session, aal: "aal2", app_metadata: { provider: "email", ug_demo_persona: true },
  });
  await client.query("select set_config('request.method', $1, true), set_config('request.path', $2, true)", [method, path]);
}

live("demo organization boundary (#12624, disposable full schema)", () => {
  it("designates only an empty fictional union organization that is not bot data, and never moves it", async () => {
    await withCase(async (client) => {
      const real = await organization(client, { fictional: false });
      await asRole(client, "postgres");
      await expectRefusal(client, () => client.query("insert into private.demo_organization(organization_id, note) values ($1, 'x')", [real.id]), "42501", "demo organization must be fictional");
      const marked = await organization(client, { fictional: true });
      await asRole(client, "postgres");
      await client.query("insert into private.bot_production_marks(kind, record_id, kit, run_id) values ('organization', $1, 'tamarack', 'demo-mode-proof')", [marked.id]);
      await expectRefusal(client, () => client.query("insert into private.demo_organization(organization_id, note) values ($1, 'x')", [marked.id]), "42501", "demo organization cannot be bot data");
      const peopled = await organization(client, { fictional: true });
      const somebody = await account(client);
      await join(client, somebody, peopled);
      await asRole(client, "postgres");
      await expectRefusal(client, () => client.query("insert into private.demo_organization(organization_id, note) values ($1, 'x')", [peopled.id]), "42501", "demo organization must be empty when designated");
      // A chapter member alone also counts as people.
      const chapterOnly = await organization(client, { fictional: true });
      const chapterPerson = await account(client);
      await asRole(client, "postgres");
      await client.query("insert into public.member_chapter_memberships(chapter_id, user_id) values ($1, $2)", [chapterOnly.chapter, chapterPerson.user]);
      await expectRefusal(client, () => client.query("insert into private.demo_organization(organization_id, note) values ($1, 'x')", [chapterOnly.id]), "42501", "demo organization must be empty when designated");
      // A link made before designation would survive the wall, so none may exist.
      const linked = await organization(client, { fictional: true });
      const partner = await organization(client, { fictional: false });
      await asRole(client, "postgres");
      await client.query(
        "insert into public.organization_coordination_records(organization_id, partner_organization_id, kind, title, idempotency_key) values ($1, $2, 'network_link', 'Fixture link', $3)",
        [partner.id, linked.id, randomUUID()]);
      await expectRefusal(client, () => client.query("insert into private.demo_organization(organization_id, note) values ($1, 'x')", [linked.id]), "42501", "demo organization must have no links to other organizations");
      const demo = await organization(client, { fictional: true });
      await asRole(client, "postgres");
      await client.query("insert into private.demo_organization(organization_id, note) values ($1, 'Fixture')", [demo.id]);
      const other = await organization(client, { fictional: true });
      await asRole(client, "postgres");
      await expectRefusal(client, () => client.query("update private.demo_organization set organization_id = $1", [other.id]), "42501", "demo organization cannot move");
      await expectRefusal(client, () => client.query("insert into private.demo_organization(singleton, organization_id, note) values (true, $1, 'x')", [other.id]), "23505");
    });
  });

  it("keeps real accounts out of the demo organization and demo people out of every other", async () => {
    await withCase(async (client) => {
      const w = await world(client);
      // A real account cannot become a demo person.
      await asRole(client, "postgres");
      await expectRefusal(client, () => client.query("insert into private.demo_personas(user_id, organization_id, persona_key, label) values ($1, $2, 'real', 'Real')", [w.member.user, w.demo.id]), "42501", "demo person must carry the demo marker");
      // A marked account that already belongs to a real organization cannot either.
      const marked = await account(client, { demo: true });
      await join(client, marked, w.real);
      await asRole(client, "postgres");
      await expectRefusal(client, () => client.query("insert into private.demo_personas(user_id, organization_id, persona_key, label) values ($1, $2, 'mixed', 'Mixed')", [marked.user, w.demo.id]), "42501", "demo person belongs to another organization");
      // Nor can a platform operator.
      const operator = await account(client, { demo: true });
      await grantDemoMode(client, operator.user);
      await asRole(client, "postgres");
      await expectRefusal(client, () => client.query("insert into private.demo_personas(user_id, organization_id, persona_key, label) values ($1, $2, 'op', 'Op')", [operator.user, w.demo.id]), "42501", "demo person cannot be a platform operator");
      // Memberships, both directions, organization and chapter.
      await expectRefusal(client, () => client.query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [w.demo.id, w.member.user]), "42501", "demo organization membership refused");
      await expectRefusal(client, () => client.query("insert into public.member_chapter_memberships(chapter_id, user_id) values ($1, $2)", [w.demo.chapter, w.member.user]), "42501", "demo organization membership refused");
      await expectRefusal(client, () => client.query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [w.real.id, w.steward.user]), "42501", "demo organization membership refused");
      await expectRefusal(client, () => client.query("insert into public.member_chapter_memberships(chapter_id, user_id) values ($1, $2)", [w.real.chapter, w.steward.user]), "42501", "demo organization membership refused");
      await expectRefusal(client, () => client.query("update public.organization_memberships set organization_id = $1 where user_id = $2", [w.real.id, w.steward.user]), "42501", "demo organization membership refused");
      // Revoking a demo person's own membership is still allowed.
      await client.query("update public.organization_memberships set status = 'revoked', revoked_at = now() where user_id = $1", [w.background.user]);
      // A demo person is never a platform operator.
      await expectRefusal(client, () => grantDemoMode(client, w.steward.user), "42501", "demo person cannot be a platform operator");
      await asRole(client, "postgres");
      await expectRefusal(client, () => client.query("update private.demo_personas set organization_id = organization_id, user_id = $1 where user_id = $2", [w.member.user, w.steward.user]), "42501", "demo person cannot move");
    });
  });

  it("never clears the signup boundary, so the b20 trigger and discovery wall it off", async () => {
    await withCase(async (client) => {
      const w = await world(client);
      await asRole(client, "postgres");
      expect(await call(client, "private.organization_clears_signup_boundary($1)", [w.demo.id])).toBe(false);
      expect(await call(client, "private.organization_clears_signup_boundary($1)", [w.real.id])).toBe(true);
      // A coordination record naming the other organization as its partner,
      // in either direction, is refused by the existing b20 boundary trigger.
      for (const [own, partner] of [[w.real.id, w.demo.id], [w.demo.id, w.real.id]]) {
        await expectRefusal(client, () => client.query(
          "insert into public.organization_coordination_records(organization_id, partner_organization_id, kind, title, idempotency_key) values ($1, $2, 'network_link', 'Fixture link', $3)",
          [own, partner, randomUUID()]), "42501", "organization verification required");
      }
      // Inside its own walls the demo organization still works.
      await client.query(
        "insert into public.organization_coordination_records(organization_id, kind, title, idempotency_key) values ($1, 'mission', 'Fixture mission', $2)",
        [w.demo.id, randomUUID()]);
      // The private predicate is not executable by API roles; it is read here
      // with each person's claims, as the definer readers that call it do.
      await asUser(client, w.steward);
      await client.query("reset role");
      expect(await call(client, "private.organization_network_can_discover($1)", [w.real.id])).toBe(false);
      expect(await call(client, "private.organization_network_can_discover($1)", [w.demo.id])).toBe(true);
      await asUser(client, w.member);
      await client.query("reset role");
      expect(await call(client, "private.organization_network_can_discover($1)", [w.demo.id])).toBe(false);
    });
  });

  it("creates every outbound delivery to the demo organization already not-sent", async () => {
    await withCase(async (client) => {
      const w = await world(client);
      await asRole(client, "postgres");
      const notify = async (user) => {
        const { rows } = await client.query(
          "insert into public.member_notifications(user_id, kind, title, body) values ($1, 'messages', 'Fixture', 'Fixture') returning id", [user]);
        await client.query("delete from public.member_notification_deliveries where notification_id = $1", [rows[0].id]);
        const { rows: deliveries } = await client.query(
          "insert into public.member_notification_deliveries(notification_id, user_id, channel) values ($1, $2, 'email'), ($1, $2, 'push') returning status, last_error", [rows[0].id, user]);
        return deliveries;
      };
      expect(await notify(w.steward.user)).toEqual([
        { status: "skipped", last_error: "demo organization: not sent" },
        { status: "skipped", last_error: "demo organization: not sent" },
      ]);
      expect((await notify(w.member.user)).map((row) => row.status)).toEqual(["pending", "pending"]);
      // A retry cannot make a demo delivery sendable again.
      const { rows: [retried] } = await client.query(
        "update public.member_notification_deliveries set status = 'pending' where user_id = $1 and channel = 'email' returning status", [w.steward.user]);
      expect(retried.status).toBe("skipped");

      const engage = async (org, user) => (await client.query(
        "insert into public.engagement_delivery_outbox(organization_id, recipient_user_id, delivery_kind, source_kind, source_id) values ($1, $2, 'broadcast', 'broadcast', $3) returning state, last_error_code",
        [org, user, `${TAG}-${randomUUID()}`])).rows[0];
      expect(await engage(w.demo.id, w.steward.user)).toEqual({ state: "suppressed", last_error_code: "demo.suppressed" });
      expect((await engage(w.real.id, w.member.user)).state).toBe("queued");
    });
  });
});

live("demo act-as (#12624, disposable full schema)", () => {
  it("lists and grants only for a demo_mode operator on an aal2 session", async () => {
    await withCase(async (client) => {
      const w = await world(client);
      await asUser(client, w.admin);
      expect(await call(client, "public.list_demo_personas()")).toEqual([
        { key: "member", label: "Fixture member" },
        { key: "steward", label: "Fixture steward" },
      ]);
      const refusedCallers = [
        w.member,
        w.steward,
        { ...w.admin, aal: "aal1" },
        { ...w.admin, session: randomUUID() },
      ];
      const intakeOnly = await account(client);
      await asRole(client, "service_role");
      await call(client, "public.set_platform_operator_intake_review($1, true, 'Fixture intake', $2)", [intakeOnly.user, randomUUID()]);
      refusedCallers.push(intakeOnly);
      const revoked = await account(client);
      await grantDemoMode(client, revoked.user);
      await grantDemoMode(client, revoked.user, false);
      refusedCallers.push(revoked);
      const locked = await account(client);
      await grantDemoMode(client, locked.user);
      await asRole(client, "postgres");
      await client.query("insert into private.member_mfa_recovery_locks(user_id, claim_token_hash) values ($1, repeat('a', 64))", [locked.user]);
      refusedCallers.push(locked);
      for (const caller of refusedCallers) {
        await asUser(client, caller);
        await expectRefusal(client, () => client.query("select public.list_demo_personas()"), "42501", UNAVAILABLE);
        await expectRefusal(client, () => client.query("select public.demo_act_as_authorize('steward')"), "42501", UNAVAILABLE);
      }
      await asRole(client, "anon");
      await expectRefusal(client, () => client.query("select public.demo_act_as_authorize('steward')"), "42501");

      const grant = await authorize(client, w.admin, "steward");
      expect(grant.personaUserId).toBe(w.steward.user);
      expect(grant.grantId).toMatch(/^[0-9a-f-]{36}$/);
      expect((await audit(client, grant.grantId)).map((row) => row.event)).toEqual(["act_as_granted"]);
    });
  });

  it("never grants a real account, a background person or a person who also belongs elsewhere", async () => {
    await withCase(async (client) => {
      const w = await world(client);
      for (const key of ["background", "nobody", "", "STEWARD"]) {
        await asUser(client, w.admin);
        await expectRefusal(client, () => client.query("select public.demo_act_as_authorize($1)", [key]), "42501", UNAVAILABLE);
      }
      // States the guards refuse to create are forced here with the triggers
      // off, to prove authorize refuses them on its own.
      await asRole(client, "postgres");
      await client.query("set local session_replication_role = replica");
      await client.query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [w.real.id, w.memberPersona.user]);
      await client.query("insert into private.platform_operators(user_id, capabilities, granted_note) values ($1, array['demo_mode'], 'forced')", [w.steward.user]);
      await client.query("set local session_replication_role = origin");
      await expectRefusal(client, () => authorize(client, w.admin, "member"), "42501", UNAVAILABLE);
      await expectRefusal(client, () => authorize(client, w.admin, "steward"), "42501", UNAVAILABLE);
      // A person whose Auth marker was removed is not actable either.
      const third = await persona(client, w.demo, { key: "third" });
      await asRole(client, "postgres");
      await client.query("update auth.users set raw_app_meta_data = '{}'::jsonb where id = $1", [third.user]);
      await expectRefusal(client, () => authorize(client, w.admin, "third"), "42501", UNAVAILABLE);
    });
  });

  it("binds a minted session once, within its minute, only for that person, then ends it", async () => {
    await withCase(async (client) => {
      const w = await world(client);
      const grant = await authorize(client, w.admin, "steward");
      await asUser(client, w.admin);
      // Not granted to authenticated at all; the body's own check backs it up.
      await expectRefusal(client, () => client.query("select public.demo_act_as_bind($1, $2)", [grant.grantId, w.steward.session]), "42501");
      await expectRefusal(client, () => bind(client, grant.grantId, w.memberPersona.session), "42501", "demo mode grant unavailable");
      await expectRefusal(client, () => bind(client, grant.grantId, w.member.session), "42501", "demo mode grant unavailable");
      const bound = await bind(client, grant.grantId, w.steward.session);
      expect(bound.actSessionId).toBe(grant.grantId);
      await expectRefusal(client, () => bind(client, grant.grantId, w.steward.session), "42501", "demo mode grant unavailable");

      const late = await authorize(client, w.admin, "member");
      await asRole(client, "postgres");
      await client.query("update private.demo_act_as_sessions set expires_at = now() - interval '1 second' where id = $1", [late.grantId]);
      await expectRefusal(client, () => bind(client, late.grantId, w.memberPersona.session), "42501", "demo mode grant unavailable");

      await asRole(client, "service_role");
      expect(await call(client, "public.demo_act_as_end($1, 'exit')", [grant.grantId])).toEqual({ actSessionId: grant.grantId, ended: true, idempotent: false });
      expect(await call(client, "public.demo_act_as_end($1, 'exit')", [grant.grantId])).toEqual({ actSessionId: grant.grantId, ended: true, idempotent: true });
      await asRole(client, "postgres");
      expect((await client.query("select 1 from auth.sessions where id = $1", [w.steward.session])).rowCount).toBe(0);
      expect((await audit(client, grant.grantId)).map((row) => row.event)).toEqual(["act_as_granted", "act_as_started", "act_as_ended"]);
    });
  });

  it.each([
    ["no prior deadline", null, 60],
    ["a longer session", 90, 60],
    ["a shorter session", 15, 15],
  ])("sets one deadline on both rows for %s", async (_, minutes, expected) => {
    await withCase(async (client) => {
      const { admin, steward } = await world(client);
      const grant = await authorize(client, admin, steward.key);
      await asRole(client, "postgres");
      await client.query("update auth.sessions set not_after = now() + $2 * interval '1 minute' where id = $1", [steward.session, minutes]);
      const bound = await bind(client, grant.grantId, steward.session);
      await asRole(client, "postgres");
      expect(await call(client, `exists (
        select 1 from private.demo_act_as_sessions s join auth.sessions a on a.id = s.persona_session_id
        where s.id = $1 and a.not_after = s.expires_at and s.expires_at = $2::timestamptz
          and s.expires_at = now() + $3 * interval '1 minute'
      )`, [grant.grantId, bound.expiresAt, expected])).toBe(true);
      expect(await call(client, "(select not_after is null from auth.sessions where id = $1)", [admin.session])).toBe(true);
      await asRole(client, "service_role");
      await call(client, "public.demo_act_as_end($1, 'revoked')", [grant.grantId]);
      await asRole(client, "postgres");
      expect(await call(client, "not exists (select 1 from auth.sessions where id = $1)", [steward.session])).toBe(true);
    });
  });

  it.each([
    ["admin signed out", "delete from auth.sessions where id = $1", "admin", "session"],
    ["admin session expired", "update auth.sessions set not_after = now() where id = $1", "admin", "session"],
    ["admin step-up lost", "update auth.sessions set aal = 'aal1' where id = $1", "admin", "session"],
    ["admin deleted", "update auth.users set deleted_at = now() where id = $1", "admin", "user"],
    ["admin banned", "update auth.users set banned_until = now() + interval '1 hour' where id = $1", "admin", "user"],
    ["admin MFA reset", "insert into private.member_mfa_reset_boundaries(user_id, invalid_before) values ($1, now())", "admin", "user"],
    ["admin recovery", "insert into private.member_mfa_recovery_locks(user_id, claim_token_hash) values ($1, repeat('a', 64))", "admin", "user"],
    ["admin factor removed", "delete from auth.mfa_factors where user_id = $1", "admin", "user"],
    ["persona signed out", "delete from auth.sessions where id = $1", "steward", "session"],
    ["persona session expired", "update auth.sessions set not_after = now() where id = $1", "steward", "session"],
    ["persona withdrawn", "update private.demo_personas set pickable = false where user_id = $1", "steward", "user"],
  ])("refuses bind and subsequent reads and writes after %s", async (_, sql, subject, field) => {
    await withCase(async (client) => {
      const w = await world(client);
      const grant = await authorize(client, w.admin, w.steward.key);
      // Another good sign-in cannot stand in for the session that authorized the grant.
      await asRole(client, "postgres");
      await client.query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1, $2, 'aal2', now(), now())", [randomUUID(), w.admin.user]);
      const invalidate = async () => {
        await asRole(client, "postgres");
        await client.query(sql, [w[subject][field]]);
      };
      await client.query("savepoint before_bind");
      await bind(client, grant.grantId, w.steward.session);
      await invalidate();
      for (const method of ["GET", "POST"]) {
        await asPersonaRequest(client, w.steward, method);
        await expectRefusal(client, () => client.query("select public.demo_request_audit()"), "42501", "demo mode session ended");
      }
      await client.query("rollback to savepoint before_bind");
      await invalidate();
      await expectRefusal(client, () => bind(client, grant.grantId, w.steward.session), "42501", "demo mode grant unavailable");
    });
  });

  it("ends active and pending grants on capability revocation, even after a re-grant", async () => {
    await withCase(async (client) => {
      const { admin, steward, memberPersona } = await world(client);
      const active = await authorize(client, admin, steward.key);
      await bind(client, active.grantId, steward.session);
      const pending = await authorize(client, admin, memberPersona.key);
      await grantDemoMode(client, admin.user, false);
      await grantDemoMode(client, admin.user);
      await asRole(client, "postgres");
      expect(await call(client, "not exists (select 1 from auth.sessions where id = $1)", [steward.session])).toBe(true);
      for (const grant of [active, pending]) {
        expect((await audit(client, grant.grantId)).at(-1)).toMatchObject({ event: "act_as_ended", path: "revoked" });
      }
      await expectRefusal(client, () => bind(client, pending.grantId, memberPersona.session), "42501", "demo mode grant unavailable");
      await asPersonaRequest(client, steward, "GET");
      await expectRefusal(client, () => client.query("select public.demo_request_audit()"), "42501", "demo mode session ended");
      expect((await authorize(client, admin, steward.key)).personaUserId).toBe(steward.user);
    });
  });

  it("rejects a pre-grant session and caps a fresh one by the authorizing session", async () => {
    await withCase(async (client) => {
      const { admin, steward } = await world(client);
      const grant = await authorize(client, admin, steward.key);
      await asRole(client, "postgres");
      await client.query("update auth.sessions set not_after = now() + interval '8 minutes' where id = $1", [admin.session]);
      const prior = randomUUID();
      await client.query("insert into auth.sessions(id, user_id, created_at) values ($1, $2, now() - interval '1 minute')", [prior, steward.user]);
      await expectRefusal(client, () => bind(client, grant.grantId, prior), "42501", "demo mode grant unavailable");
      await bind(client, grant.grantId, steward.session);
      await asRole(client, "postgres");
      expect(await call(client, "(select not_after is null from auth.sessions where id = $1)", [prior])).toBe(true);
      expect(await call(client, "(select not_after = now() + interval '8 minutes' from auth.sessions where id = $1)", [steward.session])).toBe(true);
    });
  });

  it("audits each non-read request of a bound session as the admin, and refuses an unbound or ended one", async () => {
    await withCase(async (client) => {
      const w = await world(client);
      // Ordinary tokens, including one whose user metadata names the marker.
      await asUser(client, w.member);
      await client.query("select public.demo_request_audit()");
      await asUser(client, w.member, { user_metadata: { note: "ug_demo_persona" } });
      await client.query("select set_config('request.method', 'POST', true)");
      await client.query("select public.demo_request_audit()");
      await asRole(client, "anon");
      await client.query("select public.demo_request_audit()");
      await asRole(client, "service_role");
      await client.query("select public.demo_request_audit()");

      // A demo person outside act-as can do nothing.
      await asPersonaRequest(client, w.steward, "GET");
      await expectRefusal(client, () => client.query("select public.demo_request_audit()"), "42501", "demo mode session ended");

      const grant = await authorize(client, w.admin, "steward");
      await bind(client, grant.grantId, w.steward.session);
      await asPersonaRequest(client, w.steward, "GET", "/member_cases");
      await client.query("select public.demo_request_audit()");
      await asPersonaRequest(client, w.steward, "POST", "/rpc/send_member_message");
      await client.query("select public.demo_request_audit()");
      const rows = await audit(client, grant.grantId);
      expect(rows.at(-1)).toEqual({
        event: "request", admin_user_id: w.admin.user, persona_user_id: w.steward.user,
        act_session_id: grant.grantId, method: "POST", path: "/rpc/send_member_message",
      });
      expect(rows.filter((row) => row.event === "request")).toHaveLength(1);
      expect(await (async () => { await asUser(client, w.admin); return call(client, "public.list_demo_audit(null, 10)"); })())
        .toEqual(expect.arrayContaining([expect.objectContaining({ event: "request", personaKey: "steward", method: "POST" })]));

      // PostgREST runs a POST to a STABLE function in a read-only transaction:
      // the hook lets it through and records nothing, since it cannot write.
      await client.query("savepoint read_only_request");
      await asPersonaRequest(client, w.steward, "POST", "/rpc/get_my_case_ulp_summary");
      await client.query("set local transaction_read_only = on");
      await client.query("select public.demo_request_audit()");
      await client.query("rollback to savepoint read_only_request");
      expect((await audit(client, grant.grantId)).filter((row) => row.event === "request")).toHaveLength(1);

      // Revoking the admin's demo_mode stops the open session at once.
      await client.query("savepoint revoked_admin");
      await grantDemoMode(client, w.admin.user, false);
      await asPersonaRequest(client, w.steward, "GET");
      await expectRefusal(client, () => client.query("select public.demo_request_audit()"), "42501", "demo mode session ended");
      await client.query("rollback to savepoint revoked_admin");

      await asRole(client, "service_role");
      await call(client, "public.demo_act_as_end($1, 'exit')", [grant.grantId]);
      await asPersonaRequest(client, w.steward, "POST");
      await expectRefusal(client, () => client.query("select public.demo_request_audit()"), "42501", "demo mode session ended");
    });
  });

  it("keeps the hook's cost on an ordinary request to one string search (timing proof)", async () => {
    await withCase(async (client) => {
      const w = await world(client);
      await asUser(client, w.member, { app_metadata: { provider: "email", providers: ["email"] }, user_metadata: { full_name: "Fixture Member" } });
      await client.query("select set_config('request.method', 'POST', true)");
      const rounds = 5000;
      // One statement per measurement; the expression is evaluated for every
      // row because it reads the row's own number.
      const measure = async (expression) => {
        const started = (await client.query("select clock_timestamp() as t")).rows[0].t;
        const { rows } = await client.query(
          `select count(*) as n, max(clock_timestamp()) as t from generate_series(1, ${rounds}) g where pg_catalog.length((${expression})::text || g::text) > 0`);
        expect(Number(rows[0].n)).toBe(rounds);
        return ((rows[0].t - started) * 1000) / rounds;
      };
      await measure("public.demo_request_audit()");
      const baseline = await measure("pg_catalog.current_setting('request.jwt.claims', true)");
      const hook = await measure("public.demo_request_audit()");
      const overhead = hook - baseline;
      process.stdout.write(`demo_request_audit ordinary request: ${hook.toFixed(2)} us per call, baseline ${baseline.toFixed(2)} us, overhead ${overhead.toFixed(2)} us\n`);
      expect(overhead).toBeLessThan(100);
      expect((await audit(client)).filter((row) => row.event === "request")).toEqual([]);
    });
  });
});
