// @vitest-environment node
//
// #12909:
// the card check reads the member's standing and the organization's name at
// the moment of the scan. Proof of
// 20261211044500_membership_card_live_standing_and_no_wallet on an owned
// disposable database; every fixture rolls back with the outer transaction.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const ID = {
  org: "50912909-0000-4000-8000-000000000001",
  otherOrg: "50912909-0000-4000-8000-000000000002",
  member: "50912909-0000-4000-8000-000000000011",
  owner: "50912909-0000-4000-8000-000000000012",
  memberSession: "50912909-0000-4000-8000-000000000021",
};
const CHAPTER = "card-live-standing-12909";
const OTHER_CHAPTER = "card-live-standing-12909-other";
const READ = "select public.read_membership_card_live_standing($1, $2) as value";
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("membership card live standing on a disposable database", () => {
  let db;
  let easternToday;

  // Runs one statement under a PostgREST-style role and JWT claim.
  async function as(role, statement, values = []) {
    await db.query("savepoint card_live_call");
    try {
      const claims = role === "authenticated"
        ? { sub: ID.member, role, session_id: ID.memberSession, aal: "aal2" }
        : { role };
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      await db.query(`set local role ${role}`);
      const result = await db.query(statement, values);
      return { code: "", value: result.rows[0]?.value };
    } catch (error) {
      return { code: error.code || "?", message: error.message };
    } finally {
      await db.query("rollback to savepoint card_live_call");
      await db.query("release savepoint card_live_call");
      await db.query("reset role");
    }
  }
  const read = (user = ID.member, organization = ID.org) => as("service_role", READ, [user, organization]);

  async function obligation(dueOffsetDays) {
    const subject = (await db.query(`
      insert into public.dues_member_subjects(organization_id,user_id) values($1,$2)
      on conflict (organization_id,user_id) do update set user_id = excluded.user_id
      returning id`, [ID.org, ID.member])).rows[0].id;
    const batch = randomUUID();
    const id = randomUUID();
    await db.query(`
      insert into public.dues_assessment_batches(id,organization_id,title,scope_kind,amount_cents,due_on,eligibility_fingerprint,idempotency_key,created_by)
      values ($1,$2,'Card check dues','organization',7500,$3::date + $4::integer,$5,$6,$7)`,
    [batch, ID.org, easternToday, dueOffsetDays, "c".repeat(64), `card-live-${batch}`, ID.owner]);
    await db.query(`
      insert into public.dues_obligations(id,organization_id,batch_id,member_subject_id,issued_cents,due_on)
      values ($1,$2,$3,$4,7500,$5::date + $6::integer)`,
    [id, ID.org, batch, subject, easternToday, dueOffsetDays]);
    return id;
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "membership-card-live-standing-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '30s'");
    await db.query("set local lock_timeout = '15s'");
    easternToday = (await db.query("select (now() at time zone 'America/New_York')::date::text as today")).rows[0].today;
    for (const [user, email] of [[ID.member, "card-live-member@example.invalid"], [ID.owner, "card-live-owner@example.invalid"]]) {
      await db.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, email]);
    }
    await db.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [ID.memberSession, ID.member]);
    await db.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Card check factor','totp','verified',now(),now())", [randomUUID(), ID.member]);
    await db.query("insert into public.organizations(id,slug,name,created_by) values($1,'card-live-12909','Juniper Valley Workers',$2)", [ID.org, ID.owner]);
    await db.query("insert into public.organizations(id,slug,name,created_by) values($1,'card-live-12909-other','Cedar Ridge Workers',$2)", [ID.otherOrg, ID.owner]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9931)", [CHAPTER, ID.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9932)", [OTHER_CHAPTER, ID.otherOrg]);
    for (const user of [ID.member, ID.owner]) {
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ID.org, user]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, CHAPTER]);
      await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, CHAPTER]);
    }
  }, 30_000);

  beforeEach(async () => { await db.query("savepoint card_live_test"); });
  afterEach(async () => { await db.query("rollback to savepoint card_live_test"); await db.query("release savepoint card_live_test"); });
  afterAll(async () => { await db?.query("rollback").catch(() => {}); await db?.end(); });

  it("is callable only by the server verifier's service role", async () => {
    for (const role of ["authenticated", "anon"]) {
      expect((await as(role, READ, [ID.member, ID.org])).code, role).toBe("42501");
    }
    expect((await read()).code).toBe("");
    const { rows: [grant] } = await db.query(`
      select has_function_privilege('anon', p, 'execute') anon,
             has_function_privilege('authenticated', p, 'execute') auth,
             has_function_privilege('service_role', p, 'execute') service,
             has_function_privilege('public', p, 'execute') everyone
      from pg_catalog.to_regprocedure('public.read_membership_card_live_standing(uuid,uuid)') p`);
    expect(grant).toEqual({ anon: false, auth: false, service: true, everyone: false });
  });

  it("refuses a missing binding", async () => {
    expect((await read(null, ID.org)).code).toBe("22023");
    expect((await read(ID.member, null)).code).toBe("22023");
  });

  it("names the organization and reads no dues standing for an organization that runs none", async () => {
    expect((await read()).value).toEqual({ member: true, organizationName: "Juniper Valley Workers", standing: "none" });
  });

  it("answers the standing at the scan: overdue, then paid", async () => {
    const overdue = await obligation(-1);
    expect((await read()).value).toEqual({ member: true, organizationName: "Juniper Valley Workers", standing: "not-current" });
    await db.query(`
      insert into public.dues_ledger_events(organization_id,obligation_id,event_kind,amount_cents,effective_on,payment_method,receipt_number,idempotency_key,created_by)
      values ($1,$2,'payment',7500,$3::date,'manual_cash',$4,$4,$5)`,
    [ID.org, overdue, easternToday, `R-12909-${randomUUID().slice(0, 8)}`, ID.owner]);
    expect((await read()).value).toMatchObject({ member: true, standing: "current" });
  });

  it("calls dues due today current, not overdue", async () => {
    await obligation(0);
    expect((await read()).value).toMatchObject({ member: true, standing: "current" });
  });

  it("refuses a removed member's code at once", async () => {
    await db.query("update public.organization_memberships set status='revoked', revoked_at=now() where organization_id=$1 and user_id=$2", [ID.org, ID.member]);
    expect((await read()).value).toEqual({ member: false });
  });

  it("refuses a member whose chapter membership ended", async () => {
    await db.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [ID.member, CHAPTER]);
    expect((await read()).value).toEqual({ member: false });
  });

  it("refuses a code sealed for another organization or an unknown member", async () => {
    expect((await read(ID.member, ID.otherOrg)).value).toEqual({ member: false });
    expect((await read(randomUUID(), ID.org)).value).toEqual({ member: false });
  });

  it("returns nothing about the member beyond membership and the standing bucket", async () => {
    await obligation(-1);
    const { value } = await read();
    expect(Object.keys(value).sort()).toEqual(["member", "organizationName", "standing"]);
    expect(JSON.stringify(value)).not.toMatch(/7500|card-live-member|50912909-0000-4000-8000-000000000011/);
  });

  it("leaves no Google Wallet pass read or switch behind", async () => {
    expect((await db.query("select pg_catalog.to_regprocedure('public.get_my_membership_wallet_pass()') fn")).rows[0].fn).toBeNull();
    expect((await db.query("select count(*)::int n from public.platform_setting_definitions where key='features.integrations.google_wallet_pass'")).rows[0].n).toBe(0);
  });
});
