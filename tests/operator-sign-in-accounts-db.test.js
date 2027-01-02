// @vitest-environment node
//
// REQ-UG-OPERATOR-SIGN-IN-ACCOUNTS-DASHBOARD-20261205 (#12445).
//
// Offline half: the sign-in accounts read is one atomic migration, callable
// only through the authenticated grant, that checks the caller before reading,
// writes nothing and never returns a whole address. Live half (disposable
// loopback only): a stepped-up platform operator reads totals and day and week
// counts that match a direct count of auth.users, and each account's linked
// methods and kind (a soft-deleted or banned person is closed); a member, a steward, a chapter admin, an organization
// admin, an operator without step-up, anon and the database owner route are
// refused 42501.
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { SIGN_IN_ACCOUNTS_RPCS } from "../src/features/operations/signInAccounts.js";
import { stripComments } from "./helpers/migration.js";

// Found by name: the controller assigns the stamps. The first creates the
// read; the LEDGER-1091 follow-up replaces it (closed kind, grouped counts).
const migration = (suffix) => {
  const names = readdirSync("supabase/migrations").filter((name) => name.endsWith(suffix));
  if (names.length !== 1) throw new Error(`expected one ${suffix} migration, found ${names.length}`);
  return { name: names[0], code: stripComments(readFileSync(`supabase/migrations/${names[0]}`, "utf8")).replace(/\s+/g, " ") };
};
const CREATED = migration("_operator_sign_in_accounts_read.sql");
const REPLACED = migration("_operator_sign_in_accounts_closed_kind.sql");
// A ban counts as a person only while its hold is live.
const LIVE_HOLDS = migration("_operator_sign_in_accounts_live_holds_only.sql");
const READ = "public.get_operator_sign_in_accounts()";

describe.each([CREATED, REPLACED, LIVE_HOLDS])("operator sign-in accounts read migration $name (offline)", ({ code }) => {
  it("is one atomic migration whose read is callable only through the authenticated grant", () => {
    expect(SIGN_IN_ACCOUNTS_RPCS.read).toBe("get_operator_sign_in_accounts");
    expect(code.trimStart().startsWith("begin;")).toBe(true);
    expect(code.trimEnd().endsWith("commit;")).toBe(true);
    expect(code).toContain(`revoke all on function ${READ} from public, anon, authenticated, service_role;`);
    expect(code).toContain(`grant execute on function ${READ} to authenticated;`);
    expect(code.match(/create (or replace )?function/gu)).toHaveLength(1);
    expect(code.match(/\bgrant\b/gu)).toHaveLength(1);
  });

  it("checks the caller before it reads, writes nothing and never returns a whole address", () => {
    const open = code.indexOf("as $function$") + "as $function$".length;
    const text = code.slice(open, code.indexOf("$function$", open));
    expect(code).toMatch(/ stable security definer set search_path = '' /u);
    const begin = text.indexOf(" begin ");
    const refuse = text.indexOf("if (select auth.uid()) is null then raise exception 'platform operator required' using errcode = '42501';");
    const caller = text.indexOf("caller := private.platform_setting_release_caller(null);");
    const firstRead = text.indexOf("from auth.users");
    expect(begin).toBeGreaterThan(-1);
    expect(refuse).toBeGreaterThan(begin);
    expect(caller).toBeGreaterThan(refuse);
    expect(firstRead).toBeGreaterThan(caller);
    expect(text).not.toMatch(/\b(insert|update|delete|truncate)\b/iu);
    expect(text).not.toMatch(/'email', /u);
    expect(text).not.toMatch(/'(encryptedPassword|phone|rawUserMetaData|identityData)', /u);
  });
});

describe("operator sign-in accounts closed-kind follow-up (offline)", () => {
  const { code } = REPLACED;
  it("replaces only the read, after checking the definition 20261205202400 applied", () => {
    expect(CREATED.name < REPLACED.name).toBe(true);
    const guard = code.indexOf("is distinct from 'ccb6ea4dbbc559d1a639d212efa49423' then raise exception 'unreviewed predecessor: public.get_operator_sign_in_accounts' using errcode = '55000';");
    expect(guard).toBeGreaterThan(-1);
    expect(code.indexOf(`create or replace function ${READ}`)).toBeGreaterThan(guard);
    expect(code.match(/\b(create|alter|drop) (table|index|policy|trigger|view)\b/gu)).toBeNull();
  });

  it("counts days and weeks from one grouped count and keeps closed accounts out of people", () => {
    expect(code.match(/pg_catalog\.count\(\*\)/gu)).toHaveLength(8);
    expect(code).toContain("when u.deleted_at is not null then 'deleted' when u.banned_until > pg_catalog.now() and coalesce(u.raw_app_meta_data ->> 'union_ground_provisioning', '') <> 'pending' and coalesce(u.raw_app_meta_data ->> 'member_signin_recovery_operation_id', '') = '' then 'banned'");
    expect(code).toContain("when a.closed is not null then 'closed' else 'person'");
    expect(code).toContain("'closed', (select pg_catalog.count(*) from accounts where kind = 'closed')");
  });
});

describe("operator sign-in accounts live-holds follow-up (offline)", () => {
  const { code } = LIVE_HOLDS;
  it("replaces only the read, after checking the definition 20261206094950 applied", () => {
    expect(REPLACED.name < LIVE_HOLDS.name).toBe(true);
    const guard = code.search(/is distinct from '[0-9a-f]{32}' then raise exception 'unreviewed predecessor: public\.get_operator_sign_in_accounts' using errcode = '55000';/u);
    expect(guard).toBeGreaterThan(-1);
    expect(code).not.toContain("PREDECESSOR_MD5");
    expect(code.indexOf(`create or replace function ${READ}`)).toBeGreaterThan(guard);
    expect(code.match(/\b(create|alter|drop) (table|index|policy|trigger|view)\b/gu)).toBeNull();
  });

  it("keeps a banned account a person only while its invitation, recovery or reissue is open", () => {
    expect(code).toContain("when u.banned_until > pg_catalog.now() and not ( (coalesce(u.raw_app_meta_data ->> 'union_ground_provisioning', '') = 'pending' and exists ( select 1 from public.member_invitations i where ((i.status = 'pending' and i.expires_at > pg_catalog.now()) or i.status = 'accepting') and (i.auth_user_id = u.id or i.normalized_email = pg_catalog.lower(u.email))))");
    expect(code).toContain("select 1 from private.member_signin_recoveries r where r.id::text = u.raw_app_meta_data ->> 'member_signin_recovery_operation_id' and r.status = 'changing'");
    expect(code).toContain("select 1 from private.member_password_reissues p where p.id::text = u.raw_app_meta_data ->> 'member_signin_recovery_operation_id' and p.status = 'delivering'");
    expect(code).not.toContain("<> 'pending'");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("operator sign-in accounts read on a disposable database", () => {
  let c;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "operator-sign-in-accounts-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  const q = async (text, values = []) => (await c.query(text, values)).rows;
  async function call(text, values = [], as = null) {
    await c.query("savepoint call");
    try {
      const claims = as?.id ? { role: "authenticated", sub: as.id, session_id: as.session, aal: as.aal ?? "aal2" } : as?.claims ?? null;
      if (claims) await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      if (as?.role || as?.id) await c.query(`set local role ${as.role ?? "authenticated"}`);
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("select set_config('request.jwt.claims', '', true)");
      await c.query("release savepoint call");
      return { ok: true, rows };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }

  async function account({ email = null, mfa = true, aal = "aal2", createdAt = null } = {}) {
    const user = { id: randomUUID(), session: randomUUID(), aal };
    user.email = email ?? `${user.id}@example.invalid`;
    await q("insert into auth.users(id,email,created_at) values ($1,$2,coalesce($3::timestamptz, now()))", [user.id, user.email, createdAt]);
    if (mfa) await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,$3,now(),now())", [user.session, user.id, aal]);
    return user;
  }
  const operator = async (options = {}) => {
    const user = await account(options);
    await q("insert into private.compass_platform_operators(user_id, granted_note) values ($1, 'sign-in accounts proof operator')", [user.id]);
    return user;
  };
  async function organization() {
    const org = { id: randomUUID(), chapter: `sign-in-accounts-${randomUUID().slice(0, 8)}` };
    await q("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org.id, org.chapter]);
    await q("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98317)", [org.chapter, org.id]);
    return org;
  }
  async function member(org) {
    const user = await account();
    await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org.id, user.id]);
    return user;
  }
  async function chapterRole(org, role) {
    const user = await member(org);
    await q("update public.member_profiles set chapter_id=$2 where id=$1", [user.id, org.chapter]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [user.id, org.chapter]);
    await q("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, org.chapter]);
    await q("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, org.chapter]);
    return user;
  }
  async function organizationAdmin(org) {
    const user = await member(org);
    await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [org.id, user.id]);
    return user;
  }

  const read = "select public.get_operator_sign_in_accounts() r";

  it("gives an operator totals, day and week counts that match auth.users, and each account's methods and kind", async () => {
    await c.query("begin");
    try {
      const me = await operator();
      // A person with an email and password identity, Google, a passkey and a PIN.
      const person = await account({ email: `Pat.${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      await q("update auth.users set encrypted_password = 'proof-hash' where id = $1", [person.id]);
      for (const provider of ["email", "google"]) {
        await q("insert into auth.identities(id,provider_id,user_id,identity_data,provider,created_at,updated_at) values ($1,$2,$3::uuid,jsonb_build_object('sub',($3::uuid)::text),$4,now(),now())", [randomUUID(), randomUUID(), person.id, provider]);
      }
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'webauthn','verified',now(),now())", [randomUUID(), person.id]);
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at,friendly_name) values ($1,$2,'totp','unverified',now(),now(),'not yet')", [randomUUID(), person.id]);
      await q("insert into private.member_pin_credentials(user_id,pin_hash) values ($1,$2)", [person.id, `$2a$12$${"a".repeat(53)}`]);
      // A Tamarack bot, an assurance runner account and an account on a test domain.
      const bot = await account({ email: `bot-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      await q("insert into private.bot_production_marks(kind,record_id,kit,run_id) values ('auth_user',$1,'tamarack','sign-in-accounts-proof')", [bot.id]);
      const assurance = await account({ email: `assurance-browserbase-${randomUUID().slice(0, 8)}@example.test`, mfa: false });
      const testAddress = await account({ email: `someone-${randomUUID().slice(0, 8)}@example.com`, mfa: false });
      // A person who joined nine Eastern days ago.
      const earlier = await account({ email: `early-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false, createdAt: new Date(Date.now() - 9 * 86_400_000).toISOString() });
      // A soft-deleted and a banned person are closed; an expired
      // ban is a person again; a soft-deleted bot stays a bot.
      const deleted = await account({ email: `gone-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      await q("update auth.users set deleted_at = now() where id = $1", [deleted.id]);
      const banned = await account({ email: `banned-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false, createdAt: new Date(Date.now() - 9 * 86_400_000).toISOString() });
      await q("update auth.users set banned_until = now() + interval '30 days' where id = $1", [banned.id]);
      const unbanned = await account({ email: `back-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      await q("update auth.users set banned_until = now() - interval '1 day' where id = $1", [unbanned.id]);
      // An invitation awaiting activation and a sign-in recovery hold are bans
      // the application lifts itself (api/_lib/memberInvitations.js,
      // api/_lib/memberSigninRecovery.js): still people.
      const invited = await account({ email: `invited-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      await q("update auth.users set banned_until = now() + interval '876000 hours', raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{\"union_ground_provisioning\":\"pending\"}'::jsonb where id = $1", [invited.id]);
      const recovering = await account({ email: `recovering-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      // Those holds count only while their operation is live.
      // The invitation is still open and the recovery is still changing; the
      // stale twins (a revoked invitation, a failed recovery, a reissue that
      // no longer exists) are closed.
      const holdOrg = await organization();
      const holdActor = await member(holdOrg);
      const recoveryId = randomUUID();
      await q("update auth.users set banned_until = now() + interval '876000 hours', raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('member_signin_recovery_operation_id', $2::text) where id = $1", [recovering.id, recoveryId]);
      await q("insert into private.member_signin_recoveries(id,actor,target_user,chapter_id,new_email_hash,reason) values ($1,$2,$3,$4,$5,'lost_inbox')", [recoveryId, holdActor.id, recovering.id, holdOrg.chapter, "a".repeat(64)]);
      await q("insert into public.member_invitations(normalized_email,full_name,first_name,initials,chapter_id,token_hash,status,expires_at) values ($1,'Invited Proof','Invited','IP',$2,$3,'pending',now() + interval '7 days')", [invited.email, holdOrg.chapter, "b".repeat(64)]);
      const invitedStale = await account({ email: `revoked-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      await q("update auth.users set banned_until = now() + interval '876000 hours', raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{\"union_ground_provisioning\":\"pending\"}'::jsonb where id = $1", [invitedStale.id]);
      await q("insert into public.member_invitations(normalized_email,full_name,first_name,initials,chapter_id,token_hash,status,revoked_at,expires_at) values ($1,'Revoked Proof','Revoked','RP',$2,null,'revoked',now(),now() + interval '7 days')", [invitedStale.email, holdOrg.chapter]);
      const recoveringStale = await account({ email: `recovery-failed-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      const failedRecoveryId = randomUUID();
      await q("update auth.users set banned_until = now() + interval '876000 hours', raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('member_signin_recovery_operation_id', $2::text) where id = $1", [recoveringStale.id, failedRecoveryId]);
      await q("insert into private.member_signin_recoveries(id,actor,target_user,chapter_id,new_email_hash,reason,status,failure_code) values ($1,$2,$3,$4,$5,'lost_inbox','failed','auth_unavailable')", [failedRecoveryId, holdActor.id, recoveringStale.id, holdOrg.chapter, "c".repeat(64)]);
      const reissueGone = await account({ email: `reissue-gone-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      await q("update auth.users set banned_until = now() + interval '876000 hours', raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('member_signin_recovery_operation_id', $2::text) where id = $1", [reissueGone.id, randomUUID()]);
      // A pending invitation past its expiry stays 'pending' until something
      // touches that address: not a live hold. An invitation being accepted
      // (it names the account) and a reissue still delivering are live.
      const invitedExpired = await account({ email: `expired-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      await q("update auth.users set banned_until = now() + interval '876000 hours', raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{\"union_ground_provisioning\":\"pending\"}'::jsonb where id = $1", [invitedExpired.id]);
      await q("insert into public.member_invitations(normalized_email,full_name,first_name,initials,chapter_id,token_hash,status,created_at,expires_at) values ($1,'Expired Proof','Expired','EP',$2,$3,'pending',now() - interval '10 days',now() - interval '1 day')", [invitedExpired.email, holdOrg.chapter, "d".repeat(64)]);
      const accepting = await account({ email: `accepting-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      await q("update auth.users set banned_until = now() + interval '876000 hours', raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{\"union_ground_provisioning\":\"pending\"}'::jsonb where id = $1", [accepting.id]);
      await q("insert into public.member_invitations(normalized_email,full_name,first_name,initials,chapter_id,token_hash,status,accepting_at,auth_user_id,expires_at) values ($1,'Accepting Proof','Accepting','AP',$2,$3,'accepting',now(),$4,now() + interval '7 days')", [`other-${accepting.email}`, holdOrg.chapter, "e".repeat(64), accepting.id]);
      const reissuing = await account({ email: `reissuing-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      const reissueId = randomUUID();
      await q("update auth.users set banned_until = now() + interval '876000 hours', raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('member_signin_recovery_operation_id', $2::text) where id = $1", [reissuing.id, reissueId]);
      await q("insert into private.member_password_reissues(id,actor,target_user,chapter_id) values ($1,$2,$3,$4)", [reissueId, holdActor.id, reissuing.id, holdOrg.chapter]);
      // Activated after an invitation, then banned by hand: closed.
      const activatedBanned = await account({ email: `activated-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      await q("update auth.users set banned_until = now() + interval '30 days', raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{\"union_ground_provisioning\":\"active\",\"member_signin_recovery_operation_id\":null}'::jsonb where id = $1", [activatedBanned.id]);
      // Other proofs on a shared database insert auth.users rows with no
      // created_at (the column has no default); they count in the totals.
      const undated = { id: randomUUID(), email: `undated-${randomUUID().slice(0, 8)}@unionground-proof.org` };
      await q("insert into auth.users(id,email) values ($1,$2)", [undated.id, undated.email]);
      const deletedBot = await account({ email: `bot-${randomUUID().slice(0, 8)}@unionground-proof.org`, mfa: false });
      await q("update auth.users set deleted_at = now() where id = $1", [deletedBot.id]);
      await q("insert into private.bot_production_marks(kind,record_id,kit,run_id) values ('auth_user',$1,'tamarack','sign-in-accounts-proof')", [deletedBot.id]);

      const result = await call(read, [], me);
      expect(result.ok, result.message).toBe(true);
      const answer = result.rows[0].r;

      const [direct] = await q(`
        with k as (
          select u.id, u.created_at,
            case when exists (select 1 from private.bot_production_marks m where m.kind = 'auth_user' and m.record_id = u.id::text and m.removed_at is null) then 'bot'
                 when exists (select 1 from private.assurance_synthetic_accounts s where s.user_id = u.id)
                   or lower(split_part(coalesce(u.email, ''), '@', 2)) ~ '(^|[.])(test|example|invalid|localhost)$'
                   or lower(split_part(coalesce(u.email, ''), '@', 2)) in ('example.com', 'example.net', 'example.org') then 'test'
                 when u.deleted_at is not null or (u.banned_until > now() and not (
                   (coalesce(u.raw_app_meta_data ->> 'union_ground_provisioning', '') = 'pending' and exists (select 1 from public.member_invitations i
                     where ((i.status = 'pending' and i.expires_at > now()) or i.status = 'accepting') and (i.auth_user_id = u.id or i.normalized_email = lower(u.email))))
                   or exists (select 1 from private.member_signin_recoveries r where r.id::text = u.raw_app_meta_data ->> 'member_signin_recovery_operation_id' and r.status = 'changing')
                   or exists (select 1 from private.member_password_reissues p where p.id::text = u.raw_app_meta_data ->> 'member_signin_recovery_operation_id' and p.status = 'delivering'))) then 'closed'
                 else 'person' end kind
          from auth.users u)
        select count(*)::int "all", count(*) filter (where kind = 'person')::int people,
          count(*) filter (where kind = 'bot')::int bots, count(*) filter (where kind = 'test')::int tests,
          count(*) filter (where kind = 'closed')::int closed,
          count(*) filter (where (created_at at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date)::int today,
          (select jsonb_object_agg(d, jsonb_build_object('all', n, 'people', p)) from (
            select (created_at at time zone 'America/New_York')::date d, count(*)::int n, count(*) filter (where kind = 'person')::int p
            from k where created_at is not null group by 1) per_day) per_day
        from k`);
      expect(answer.totals).toEqual({ all: direct.all, people: direct.people, bots: direct.bots, tests: direct.tests, closed: direct.closed });
      expect(direct.people + direct.bots + direct.tests + direct.closed).toBe(direct.all);
      // Every day and week equals a direct count of that Eastern day or week.
      const directDay = (day) => direct.per_day?.[day] ?? { all: 0, people: 0 };
      for (const row of answer.days) expect({ all: row.all, people: row.people }, row.day).toEqual(directDay(row.day));
      for (const row of answer.weeks) {
        const start = new Date(`${row.weekStart}T12:00:00Z`);
        const week = Array.from({ length: 7 }, (_, offset) => directDay(new Date(start.getTime() + offset * 86_400_000).toISOString().slice(0, 10)));
        expect({ all: row.all, people: row.people }, row.weekStart).toEqual({ all: week.reduce((sum, day) => sum + day.all, 0), people: week.reduce((sum, day) => sum + day.people, 0) });
      }
      expect((await q("select count(*)::int n from auth.users"))[0].n).toBe(answer.totals.all);

      expect(answer.days).toHaveLength(14);
      expect(answer.days[0].day).toBe(answer.today);
      expect(answer.days[0].all).toBe(direct.today);
      expect(answer.weeks).toHaveLength(8);
      expect(new Date(`${answer.weeks[0].weekStart}T12:00:00Z`).getUTCDay()).toBe(1);
      expect(answer.weeks.reduce((sum, week) => sum + week.all, 0)).toBeGreaterThanOrEqual(answer.days.reduce((sum, day) => sum + day.all, 0) - answer.days.at(-1).all);
      const earlierDay = answer.days.find((day) => day.day === (new Date(Date.now() - 9 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/New_York" })));
      expect(earlierDay?.people).toBeGreaterThanOrEqual(1);

      const byId = Object.fromEntries(answer.accounts.map((row) => [row.id, row]));
      expect(answer.listed).toBe(answer.accounts.length);
      expect(byId[person.id]).toMatchObject({ kind: "person", marker: null, emailInitial: "P", emailDomain: "unionground-proof.org", methods: ["email", "google", "passkey", "password", "pin"], you: false, lastSignInAt: null });
      expect(byId[bot.id]).toMatchObject({ kind: "bot", marker: "tamarack" });
      expect(byId[assurance.id]).toMatchObject({ kind: "test", marker: "assurance" });
      expect(byId[testAddress.id]).toMatchObject({ kind: "test", marker: "test-address" });
      expect(byId[earlier.id]).toMatchObject({ kind: "person", marker: null });
      expect(byId[deleted.id]).toMatchObject({ kind: "closed", marker: "deleted" });
      expect(byId[banned.id]).toMatchObject({ kind: "closed", marker: "banned" });
      expect(byId[unbanned.id]).toMatchObject({ kind: "person", marker: null });
      expect(byId[invited.id]).toMatchObject({ kind: "person", marker: null });
      expect(byId[recovering.id]).toMatchObject({ kind: "person", marker: null });
      expect(byId[invitedStale.id]).toMatchObject({ kind: "closed", marker: "banned" });
      expect(byId[recoveringStale.id]).toMatchObject({ kind: "closed", marker: "banned" });
      expect(byId[reissueGone.id]).toMatchObject({ kind: "closed", marker: "banned" });
      expect(byId[invitedExpired.id]).toMatchObject({ kind: "closed", marker: "banned" });
      expect(byId[accepting.id]).toMatchObject({ kind: "person", marker: null });
      expect(byId[reissuing.id]).toMatchObject({ kind: "person", marker: null });
      expect(byId[activatedBanned.id]).toMatchObject({ kind: "closed", marker: "banned" });
      expect(byId[deletedBot.id]).toMatchObject({ kind: "bot", marker: "tamarack" });
      expect(byId[me.id]).toMatchObject({ you: true, methods: ["totp"] });
      // Newest first, and no whole address leaves the database.
      const created = answer.accounts.filter((row) => row.createdAt !== null).map((row) => Date.parse(row.createdAt));
      expect([...created].sort((a, b) => b - a)).toEqual(created);
      const text = JSON.stringify(answer);
      for (const user of [person, bot, assurance, testAddress, earlier, deleted, banned, unbanned, invited, recovering, invitedStale, recoveringStale, reissueGone, invitedExpired, accepting, reissuing, activatedBanned, undated, deletedBot, me]) expect(text).not.toContain(user.email);
      expect(text).not.toContain("proof-hash");
    } finally {
      await c.query("rollback");
    }
  });

  it("refuses a member, a steward, a chapter admin, an organization admin, an operator without step-up, anon and the owner route", async () => {
    await c.query("begin");
    try {
      const org = await organization();
      const refused = [
        ["member", await member(org)],
        ["steward", await chapterRole(org, "steward")],
        ["chapter admin", await chapterRole(org, "admin")],
        ["organization admin", await organizationAdmin(org)],
        ["aal1 operator", await operator({ aal: "aal1" })],
      ];
      for (const [label, as] of refused) {
        expect(await call(read, [], as), label).toMatchObject({ ok: false, code: "42501" });
      }
      expect(await call(read, [], { role: "anon", claims: { role: "anon" } })).toMatchObject({ ok: false, code: "42501" });
      // The owner route (no request JWT) has the command line, not this read.
      expect(await call(read)).toMatchObject({ ok: false, code: "42501" });
      // service_role holds no grant at all.
      expect(await call(read, [], { role: "service_role", claims: { role: "service_role" } })).toMatchObject({ ok: false, code: "42501" });
    } finally {
      await c.query("rollback");
    }
  });
});
