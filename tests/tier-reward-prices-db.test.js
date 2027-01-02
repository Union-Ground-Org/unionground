// @vitest-environment node
// #13644 REQ-UG-TIER-REWARDS-POINTS-PRICE-OWNER-PICK-20261209: tier rewards get a price in points.
// An organization administrator sets the price of a tier reward for the own
// organization; the tier reward rows stay the platform operator's; the price
// list is read with the caller's points to spend. Two populated fictional
// organizations (Harbor Workers Local 7, Ridge Transit Local 9); everything runs
// in one transaction that is rolled back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const MIGRATION = "_tier_reward_prices_in_points";

describe("tier reward prices (static)", () => {
  const sql = stripComments(loadMigrationSql(MIGRATION));

  it("is one atomic migration that keeps the price list out of the account case graph", () => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    const table = sql.match(/create table private\.reward_item_prices \(([^;]+)\);/u)?.[1] ?? "";
    expect(table).toContain("item_key text not null references private.reward_item_keys(key)");
    expect(table).toContain("price_points integer not null check (price_points between 0 and 1000000)");
    expect(table).not.toMatch(/references public\.organizations/u);
    expect(sql).toContain("revoke all on private.reward_item_prices from public, anon, authenticated, service_role;");
  });

  it("lets only an organization administrator set a price of the own tier catalog, and audits each change", () => {
    const setter = stripComments(fnBody(sql, "public.set_reward_item_price"));
    expect(setter).toContain("private.reward_item_price_context()");
    expect(setter).toContain("not private.mfa_satisfied() or not private.has_organization_role(org, array['admin'])");
    expect(setter).toContain("private.reward_items_for(org) i where i.key = p_item_key");
    expect(setter).toContain("'rewards.tier_price.' || p_item_key");
    expect(setter).not.toMatch(/member_reward_items/u);
  });

  it("keeps the context helper off the API roles", () => {
    expect(sql).toContain("revoke all on function private.reward_item_price_context() from public, anon, authenticated, service_role;");
    expect(sql).not.toMatch(/grant execute on function private\./u);
  });

  it("resolves prices for chapterless staff while member claims still require a chapter", () => {
    expect(fnBody(sql, "private.reward_item_price_context")).toContain("private.current_mobile_staff_organization()");
    expect(fnBody(sql, "public.claim_reward")).toContain("caller_org uuid := private.current_member_organization()");
  });
});

const ids = Object.fromEntries(["a", "b", "n", "orgA", "orgB", "sessionA", "sessionB", "sessionN"].map((key) => [key, randomUUID()]));
const prefix = `tp${randomUUID().replaceAll("-", "").slice(0, 12)}`;
const session = { a: "sessionA", b: "sessionB", n: "sessionN" };

// #14806: once the website (#14795) and both phones (#14759) claim through the
// organization-checked function, the session-organization claim and its helper go.
describe("old tier reward claim removal (static)", () => {
  const drop = stripComments(loadMigrationSql("_drop_old_claim_reward"));

  it("drops both old claim functions in one guarded transaction and leaves the organization-checked claim", () => {
    expect(drop).toMatch(/^\s*begin;[\s\S]*commit;\s*$/u);
    expect(drop).toContain("drop function public.claim_reward(text, text, text, integer);");
    expect(drop).toContain("drop function public.claim_reward_without_shipping_legacy(text, text);");
    expect(drop).not.toMatch(/\bcascade\b/iu);
    expect(drop).not.toContain("claim_reward_for_organization");
    expect(drop.indexOf("old reward claim still called by")).toBeGreaterThan(-1);
    expect(drop.indexOf("old reward claim still called by")).toBeLessThan(drop.indexOf("drop function public.claim_reward("));
  });
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("tier reward prices on the complete schema", () => {
  let db;
  let itemKey;
  const query = async (text, args = []) => (await db.query(text, args)).rows;
  async function actor(name) {
    await query("reset role");
    await query("select set_config('request.jwt.claims',$1,true)",
      [JSON.stringify({ sub: ids[name], role: "authenticated", aal: "aal2", session_id: ids[session[name]] })]);
    await query("set local role authenticated");
  }
  async function refused(text, args = []) {
    await query("savepoint refusal");
    try {
      await db.query(text, args);
      return null;
    } catch (error) {
      return { code: error.code, message: error.message, detail: error.detail };
    } finally {
      await query("rollback to savepoint refusal");
    }
  }
  const prices = async (org) => (await query("select public.get_reward_item_prices($1) as value", [org]))[0].value;
  const setPrice = (org, key, price) => query("select public.set_reward_item_price($1,$2,$3)", [org, key, price]);
  const claim = async (price = null, key = itemKey, address = null) =>
    (await query("select public.claim_reward_for_organization($1,$2,$3,$4) as value", [ids.orgA, key, price, address]))[0].value;
  const earn = async (points, organization = null) => {
    await query("reset role");
    await query(`insert into public.member_point_events(user_id, organization_id, action_key, action_kind, points)
      values($1,$2,$3,'rsvp',$4)`, [ids.n, organization, `${prefix}-${randomUUID()}`, points]);
  };
  const audit = async () => {
    await query("reset role");
    return query(`select action, item_key, previous_value, new_value from public.organization_configuration_audit
      where organization_id = $1 and item_key like 'rewards.tier_price.%' order by created_at, id`, [ids.orgA]);
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "tier-reward-prices-proof" });
    await db.connect();
    await query("begin");
    await query("set local statement_timeout='30s'");
    await query(`insert into public.organizations(id,slug,name,kind) values
      ($1,$3,'Harbor Workers Local 7','union'),($2,$4,'Ridge Transit Local 9','union')`,
    [ids.orgA, ids.orgB, `${prefix}-a`, `${prefix}-b`]);
    for (const [name, org, admin] of [["a", ids.orgA, true], ["b", ids.orgB, true], ["n", ids.orgA, false]]) {
      const chapter = name === "n" ? `${prefix}-a` : `${prefix}-${name}`;
      await query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)", [ids[name], `${prefix}-${name}@example.invalid`, { full_name: `Tier price proof ${name}` }]);
      await query("insert into public.chapters(id,name,slug,region,is_default,order_index,organization_id) values($1,$1,$1,'proof',false,9982,$2) on conflict (id) do nothing", [chapter, org]);
      await query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, ids[name]]);
      await query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids[name], chapter]);
      await query("update public.member_profiles set chapter_id=$2 where id=$1", [ids[name], chapter]);
      await query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [ids[session[name]], ids[name]]);
      await query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Tier price proof','totp','verified',now(),now())", [randomUUID(), ids[name]]);
      if (admin) {
        await query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, ids[name]]);
        await query("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [ids[name], chapter]);
        await query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [ids[name], chapter]);
      }
    }
    itemKey = `${prefix}-instant`;
    for (const [suffix, fulfillment] of [["instant", "instant"], ["ship", "ship"], ["event", "event"], ["locked", "instant"]]) {
      const key = `${prefix}-${suffix}`;
      await query("insert into private.reward_item_keys(key) values($1)", [key]);
      await query(`insert into public.member_reward_items(key,label_en,label_es,bucket,min_tier,fulfillment)
        values($1,'Proof reward','Recompensa de prueba','util',
          case when $2='locked' then (select max(tier) from private.reward_tier_keys) else 1 end,$3)`,
      [key, suffix, fulfillment]);
    }
  }, 60000);
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });
  beforeEach(async () => { await query("savepoint test_case"); });
  afterEach(async () => { await query("rollback to savepoint test_case"); await query("reset role"); });

  it("has only the organization-checked claim left", async () => {
    expect((await query(`select pg_catalog.to_regprocedure('public.claim_reward(text,text,text,integer)') as old,
      pg_catalog.to_regprocedure('public.claim_reward_without_shipping_legacy(text,text)') as legacy,
      pg_catalog.to_regprocedure('public.claim_reward_for_organization(uuid,text,integer,text,text)') is not null as current`))[0])
      .toEqual({ old: null, legacy: null, current: true });
    expect(await query("select p.oid::regprocedure::text as sig from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('claim_reward', 'claim_reward_without_shipping_legacy')"))
      .toEqual([]);
  });

  it("starts with no prices, so every tier reward is claimed as before", async () => {
    await actor("n");
    expect(await prices(ids.orgA)).toMatchObject({ organizationId: ids.orgA, canPrice: false, prices: {} });
    expect((await prices(ids.orgA)).points).toMatchObject({ earned: expect.any(Number), spent: 0, available: expect.any(Number) });
  });

  it("lets the organization's administrator set, change and clear a price, and audits each change once", async () => {
    await actor("a");
    expect((await prices(ids.orgA)).canPrice).toBe(true);
    await setPrice(ids.orgA, itemKey, 250);
    await setPrice(ids.orgA, itemKey, 250);
    expect((await prices(ids.orgA)).prices).toEqual({ [itemKey]: 250 });
    await setPrice(ids.orgA, itemKey, 0);
    await actor("n");
    expect((await prices(ids.orgA)).prices).toEqual({ [itemKey]: 0 });
    await actor("a");
    await setPrice(ids.orgA, itemKey, null);
    expect((await prices(ids.orgA)).prices).toEqual({});
    const changes = await audit();
    // now() is the transaction timestamp; UUIDs do not order these writes.
    expect(changes).toHaveLength(3);
    expect(changes).toEqual(expect.arrayContaining([
      { action: "setting_updated", item_key: `rewards.tier_price.${itemKey}`, previous_value: null, new_value: 250 },
      { action: "setting_updated", item_key: `rewards.tier_price.${itemKey}`, previous_value: 250, new_value: 0 },
      { action: "setting_reset", item_key: `rewards.tier_price.${itemKey}`, previous_value: 0, new_value: null },
    ]));
  });

  async function chapterlessAdmin() {
    await query("reset role");
    await query("update public.member_profiles set chapter_id=null where id=$1", [ids.a]);
    await query("delete from public.member_chapter_memberships where user_id=$1", [ids.a]);
    await actor("a");
  }

  it("lets a chapterless organization Admin read and set prices without enabling member claims", async () => {
    await chapterlessAdmin();
    expect(await prices(ids.orgA)).toMatchObject({ organizationId: ids.orgA, canPrice: true });
    await setPrice(ids.orgA, itemKey, 50);
    expect((await prices(ids.orgA)).prices).toEqual({ [itemKey]: 50 });
    expect(await refused("select public.get_reward_item_prices($1)", [ids.orgB])).toMatchObject({ code: "42501", message: "organization changed" });
    expect(await refused("select public.set_reward_item_price($1,$2,1)", [ids.orgB, itemKey])).toMatchObject({ code: "42501", message: "organization changed" });
    expect(await refused("select public.claim_reward_for_organization($1,$2,50)", [ids.orgA, itemKey])).toMatchObject({ code: "42501", message: "organization changed" });
    await query("reset role");
    await query("update public.organization_memberships set status='revoked', revoked_at=now() where organization_id=$1 and user_id=$2", [ids.orgA, ids.a]);
    await actor("a");
    expect(await refused("select public.get_reward_item_prices($1)", [ids.orgA])).toMatchObject({ code: "42501" });
    expect(await refused("select public.set_reward_item_price($1,$2,1)", [ids.orgA, itemKey])).toMatchObject({ code: "42501" });
  });

  it("refuses ambiguous organizations and incomplete MFA for a chapterless Admin", async () => {
    await chapterlessAdmin();
    await query("reset role");
    await query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ids.orgB, ids.a]);
    await actor("a");
    expect(await refused("select public.get_reward_item_prices($1)", [ids.orgA])).toMatchObject({ code: "42501" });
    expect(await refused("select public.set_reward_item_price($1,$2,1)", [ids.orgA, itemKey])).toMatchObject({ code: "42501" });
    await query("reset role");
    await query("update public.organization_memberships set status='revoked', revoked_at=now() where organization_id=$1 and user_id=$2", [ids.orgB, ids.a]);
    await actor("a");
    expect((await prices(ids.orgA)).canPrice).toBe(true);
    await query("reset role");
    await query("update auth.sessions set aal='aal1' where id=$1", [ids.sessionA]);
    await query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids.a, role: "authenticated", aal: "aal1", session_id: ids.sessionA })]);
    await query("set local role authenticated");
    expect(await refused("select public.get_reward_item_prices($1)", [ids.orgA])).toMatchObject({ code: "42501" });
    expect(await refused("select public.set_reward_item_price($1,$2,1)", [ids.orgA, itemKey])).toMatchObject({ code: "42501" });
  });

  it("keeps each organization's prices its own", async () => {
    await actor("a");
    await setPrice(ids.orgA, itemKey, 40);
    await actor("b");
    expect((await prices(ids.orgB)).prices).toEqual({});
    expect(await refused("select public.set_reward_item_price($1,$2,$3)", [ids.orgA, itemKey, 1]))
      .toMatchObject({ code: "42501", message: "organization changed" });
    expect(await refused("select public.get_reward_item_prices($1)", [ids.orgA]))
      .toMatchObject({ code: "42501", message: "organization changed" });
    await setPrice(ids.orgB, itemKey, 90);
    await actor("n");
    expect((await prices(ids.orgA)).prices).toEqual({ [itemKey]: 40 });
  });

  it("refuses a member, an unknown reward and a price out of range, and changes nothing", async () => {
    await actor("n");
    expect(await refused("select public.set_reward_item_price($1,$2,$3)", [ids.orgA, itemKey, 5]))
      .toMatchObject({ code: "42501", message: "not authorized" });
    await actor("a");
    expect(await refused("select public.set_reward_item_price($1,$2,$3)", [ids.orgA, `${prefix}-no-such-reward`, 5]))
      .toMatchObject({ code: "22023", message: "invalid reward item" });
    for (const price of [-1, 1000001]) {
      expect(await refused("select public.set_reward_item_price($1,$2,$3)", [ids.orgA, itemKey, price]))
        .toMatchObject({ code: "22023", message: "invalid reward price" });
    }
    expect((await prices(ids.orgA)).prices).toEqual({});
    expect(await audit()).toEqual([]);
  });

  it("keeps the price list and its context helper off every API role", async () => {
    await actor("a");
    expect(await refused("select * from private.reward_item_prices")).toMatchObject({ code: "42501" });
    expect(await refused("select private.reward_item_price_context()")).toMatchObject({ code: "42501" });
    await query("reset role");
    await query("set local role anon");
    expect(await refused("select public.get_reward_item_prices($1)", [ids.orgA])).toMatchObject({ code: "42501" });
  });

  it("binds the selected chapter, price and grant to the same organization", async () => {
    await earn(40);
    for (const [admin, org] of [["a", ids.orgA], ["b", ids.orgB]]) {
      await actor(admin);
      await setPrice(org, itemKey, 40);
    }
    const sql = "select public.claim_reward_for_organization($1,$2,$3) as result";
    await actor("n");
    for (const wrong of [null, ids.orgB]) {
      expect(await refused(sql, [wrong, itemKey, 40])).toMatchObject({ code: "42501" });
    }
    expect(await refused(sql, [ids.orgA, itemKey, null])).toMatchObject({ message: "reward price changed" });
    const [{ result }] = await query(sql, [ids.orgA, itemKey, 40]);
    expect(result).toEqual({ organizationId: ids.orgA, grantId: expect.any(String), status: "claimed",
      pointsSpent: 40, points: { earned: 40, spent: 40, available: 0 } });
    expect((await prices(ids.orgA)).points).toEqual(result.points);
    expect(await query("select id, organization_id, points_spent from public.member_reward_grants where user_id=$1", [ids.n]))
      .toEqual([{ id: result.grantId, organization_id: ids.orgA, points_spent: 40 }]);
    await actor("a");
    await setPrice(ids.orgA, itemKey, 1);
    await query("select public.revoke_reward($1,'Return')", [result.grantId]);
    await actor("n");
    expect((await prices(ids.orgA)).points.available).toBe(40);
  });

  it("rolls back a debit when earned and spent drift together without changing available points", async () => {
    await earn(50);
    await actor("a");
    await setPrice(ids.orgA, itemKey, 20);
    await query("reset role");
    // A one-point credit plus a one-point overcharge leaves the expected 30 available.
    await query(`create function private.test_offset_reward_debit() returns trigger
      language plpgsql set search_path = '' as $$
      begin
        insert into public.member_point_events(user_id, action_key, action_kind, points)
          values (new.actor, new.detail ->> 'grantId', 'rsvp', 1);
        update public.member_reward_grants set points_spent = points_spent + 1
          where id = (new.detail ->> 'grantId')::uuid;
        return new;
      end; $$`);
    await query(`create trigger test_offset_reward_debit after insert on public.member_admin_audit
      for each row when (new.action = 'claim_reward') execute function private.test_offset_reward_debit()`);
    await actor("n");
    expect(await refused("select public.claim_reward_for_organization($1,$2,20)", [ids.orgA, itemKey]))
      .toMatchObject({ code: "55000", message: "reward debit mismatch" });
    expect((await prices(ids.orgA)).points).toEqual({ earned: 50, spent: 0, available: 50 });
    await query("reset role");
    expect(await query("select id from public.member_reward_grants where user_id=$1", [ids.n])).toEqual([]);
    expect(await query("select actor from public.member_admin_audit where actor=$1 and action='claim_reward'", [ids.n])).toEqual([]);
  });

  it("checks each pinned membership again after the price wait even when the context still returns the original org", async () => {
    // Other transactions cannot update the pinned rows. Change one in this transaction
    // on the first post-lock context read, then return the previously resolved value.
    // The test savepoint restores the real resolver along with all fixture changes.
    await query(`create or replace function private.reward_item_price_context() returns uuid
      language plpgsql volatile security definer set search_path = '' as $$
      declare
        org uuid := private.current_member_organization();
      begin
        if pg_catalog.current_setting('test.price_context_seen', true) = 'yes' then
          if pg_catalog.current_setting('test.revoke_scope') = 'organization' then
            update public.organization_memberships set status='revoked', revoked_at=now()
              where organization_id=org and user_id=auth.uid();
          else
            update public.member_chapter_memberships set status='revoked', revoked_at=now()
              where chapter_id=private.current_member_chapter() and user_id=auth.uid();
          end if;
        end if;
        perform pg_catalog.set_config('test.price_context_seen','yes',true);
        return org;
      end; $$`);
    await actor("n");
    for (const scope of ["organization", "chapter"]) {
      await query("select set_config('test.revoke_scope',$1,true)", [scope]);
      expect(await refused("select public.claim_reward_for_organization($1,$2,null)", [ids.orgA, itemKey]))
        .toMatchObject({ code: "42501", message: "organization changed" });
    }
  });

  it("allows only authenticated use of the adapter and never direct client execution of the writer", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      await query("reset role");
      await query("select set_config('role',$1,true)", [role]);
      const args = [ids.orgA, itemKey, null];
      expect(await refused("select private.claim_reward_for_organization_locked($1,$2,$3,null,null)", args))
        .toMatchObject({ code: "42501" });
      if (role !== "authenticated") {
        expect(await refused("select public.claim_reward_for_organization($1,$2,$3)", args))
          .toMatchObject({ code: "42501" });
      }
    }
  });

  it("distinguishes a missing price from zero and checks earned tier even at zero", async () => {
    const key = `${prefix}-locked`;
    const sql = "select public.claim_reward_for_organization($1,$2,$3) as result";
    await query("update public.member_reward_items set min_tier=2 where key=$1", [key]);
    await actor("n");
    expect(await refused(sql, [ids.orgA, key, 0])).toMatchObject({ message: "reward price changed" });
    await actor("a");
    await setPrice(ids.orgA, key, 0);
    await actor("n");
    expect(await refused(sql, [ids.orgA, key, null])).toMatchObject({ message: "reward price changed" });
    expect(await refused(sql, [ids.orgA, key, 0])).toMatchObject({ message: "tier not yet unlocked" });
    await earn(100);
    await actor("n");
    expect((await query(sql, [ids.orgA, key, 0]))[0].result.pointsSpent).toBe(0);
    await query("reset role");
    await query("update public.member_reward_tiers set min_points=101 where tier=2 and organization_id is null");
    await query("update public.member_reward_items set min_tier=2 where key=$1", [itemKey]);
    await actor("n");
    expect((await query(sql, [ids.orgA, itemKey, null]))[0].result.points.earned).toBe(100);
  });

  it("writes one complete shipping grant, charges once, and leaves the original address on retry", async () => {
    const key = `${prefix}-ship`;
    const sql = "select public.claim_reward_for_organization($1,$2,30,$3,$4) as result";
    await earn(100);
    await actor("a");
    await setPrice(ids.orgA, key, 30);
    await actor("n");
    const args = [ids.orgA, key, "  123 Fictional Street  ", "  Ring bell  "];
    const [{ result }] = await query(sql, args);
    expect(result.points).toEqual({ earned: 100, spent: 30, available: 70 });
    expect(await refused(sql, [ids.orgA, key, "Different address", null])).toMatchObject({ message: "already claimed" });
    expect((await query("select public.get_free_cosmetics($1) value", [ids.orgA]))[0].value.points).toEqual(result.points);
    expect(await query("select id, shipping_address, note, points_spent from public.member_reward_grants where item_key=$1", [key]))
      .toEqual([{ id: result.grantId, shipping_address: "123 Fictional Street", note: "Ring bell", points_spent: 30 }]);
    await actor("a");
    const queue = (await query("select public.get_admin_reward_queue(0) value"))[0].value;
    expect(queue.find(row => row.id === result.grantId)).toMatchObject({ pointsSpent: 30, shippingAddress: "123 Fictional Street" });
  });

  it("claims unpriced and zero-price rewards without spending, while a tier still unlocks them", async () => {
    await actor("n");
    expect(await claim()).toMatchObject({ status: "claimed", pointsSpent: 0, points: { spent: 0 } });
    await actor("a");
    await setPrice(ids.orgA, `${prefix}-event`, 0);
    await setPrice(ids.orgA, `${prefix}-locked`, 0);
    await actor("n");
    expect(await claim(0, `${prefix}-event`)).toMatchObject({ pointsSpent: 0 });
    expect(await refused("select public.claim_reward_for_organization($1,$2,0)", [ids.orgA, `${prefix}-locked`]))
      .toMatchObject({ code: "22023", message: "tier not yet unlocked" });
  });

  it("refuses stale prices and shortfalls with the exact missing points and no partial grant", async () => {
    await earn(20);
    await actor("a");
    await setPrice(ids.orgA, itemKey, 30);
    await actor("n");
    for (const price of [null, 0, 29]) {
      expect(await refused("select public.claim_reward_for_organization($1,$2,$3)", [ids.orgA, itemKey, price]))
        .toMatchObject({ code: "22023", message: "reward price changed" });
    }
    expect(await refused("select public.claim_reward_for_organization($1,$2,30)", [ids.orgA, itemKey]))
      .toMatchObject({ code: "22023", message: "not enough points", detail: "needed 10 more" });
    expect(await query("select id from public.member_reward_grants where user_id=$1", [ids.n])).toEqual([]);
    expect((await prices(ids.orgA)).points).toEqual({ earned: 20, spent: 0, available: 20 });
    await actor("a");
    await setPrice(ids.orgA, itemKey, null);
    await actor("n");
    expect(await refused("select public.claim_reward_for_organization($1,$2,30)", [ids.orgA, itemKey]))
      .toMatchObject({ message: "reward price changed" });
  });

  it("spends once, preserves the cost in history and queue, and leaves lifetime tiers alone", async () => {
    await earn(100);
    await actor("a");
    await setPrice(ids.orgA, itemKey, 30);
    await actor("n");
    const before = (await query("select public.get_member_rewards_summary() value"))[0].value;
    const result = await claim(30);
    expect(result).toMatchObject({ pointsSpent: 30, points: { earned: 100, spent: 30, available: 70 } });
    expect(await query("select points_spent from public.member_reward_grants where id=$1", [result.grantId]))
      .toEqual([{ points_spent: 30 }]);
    expect(await refused("select public.claim_reward_for_organization($1,$2,30)", [ids.orgA, itemKey])).toMatchObject({ message: "already claimed" });
    expect((await prices(ids.orgA)).points.spent).toBe(30);
    const after = (await query("select public.get_member_rewards_summary() value"))[0].value;
    expect(after.totalPoints).toBe(before.totalPoints);
    expect(after.tierNumber).toBe(before.tierNumber);
    await actor("a");
    const queue = (await query("select public.get_admin_reward_queue(0) value"))[0].value;
    expect(queue.find(row => row.id === result.grantId)).toMatchObject({ pointsSpent: 30 });
  });

  it("returns the original price on Admin revoke, once, and charges the current price on reclaim", async () => {
    await earn(100);
    await actor("a");
    await setPrice(ids.orgA, itemKey, 30);
    await actor("n");
    const result = await claim(30);
    expect(await refused("select public.revoke_reward($1,'Return')", [result.grantId])).toMatchObject({ code: "22023" });
    await actor("b");
    expect(await refused("select public.revoke_reward($1,'Return')", [result.grantId])).toMatchObject({ code: "22023" });
    await actor("a");
    await setPrice(ids.orgA, itemKey, 40);
    await query("select public.revoke_reward($1,'Returned reward')", [result.grantId]);
    expect(await refused("select public.revoke_reward($1,'Again')", [result.grantId])).toMatchObject({ code: "22023" });
    await actor("n");
    expect((await prices(ids.orgA)).points).toEqual({ earned: 100, spent: 0, available: 100 });
    expect(await query("select points_spent,status from public.member_reward_grants where id=$1", [result.grantId]))
      .toEqual([{ points_spent: 30, status: "revoked" }]);
    expect(await claim(40)).toMatchObject({ pointsSpent: 40, points: { available: 60 } });
  });

  it("keeps held rewards uncharged when a price is added and never charges administrator grants", async () => {
    await actor("n");
    const held = await claim();
    await actor("a");
    await setPrice(ids.orgA, itemKey, 50);
    await setPrice(ids.orgA, `${prefix}-event`, 50);
    const granted = (await query("select public.grant_reward($1,$2,'Membership milestone') value", [ids.n, `${prefix}-event`]))[0].value;
    await actor("n");
    expect(await query("select points_spent from public.member_reward_grants where id=any($1::uuid[])", [[held.grantId, granted.grantId]]))
      .toEqual([{ points_spent: 0 }, { points_spent: 0 }]);
    expect((await prices(ids.orgA)).points.spent).toBe(0);
  });

  it("shares one balance with catalog purchases in both directions", async () => {
    await earn(100);
    await actor("a");
    await setPrice(ids.orgA, itemKey, 60);
    await query("select public.set_free_cosmetic_price($1,'golden-mark',50)", [ids.orgA]);
    await actor("n");
    await query("select public.take_free_cosmetic($1,'golden-mark',50)", [ids.orgA]);
    expect(await refused("select public.claim_reward_for_organization($1,$2,60)", [ids.orgA, itemKey]))
      .toMatchObject({ message: "not enough points", detail: "needed 10 more" });
    await actor("a");
    await setPrice(ids.orgA, itemKey, 40);
    await query("select public.set_free_cosmetic_price($1,'learning-spark',11)", [ids.orgA]);
    await actor("n");
    expect(await claim(40)).toMatchObject({ points: { available: 10, spent: 90 } });
    expect(await refused("select public.take_free_cosmetic($1,'learning-spark',11)", [ids.orgA]))
      .toMatchObject({ message: "not enough points", detail: "needed 1 more" });
    expect((await query("select public.get_free_cosmetics($1) value", [ids.orgA]))[0].value.points)
      .toEqual({ earned: 100, spent: 90, available: 10 });
  });

  it("rolls back shipping and nonshipping failures without spending or leaving a grant", async () => {
    await earn(50);
    await actor("a");
    await setPrice(ids.orgA, `${prefix}-ship`, 30);
    await setPrice(ids.orgA, itemKey, 30);
    await actor("n");
    expect(await refused("select public.claim_reward_for_organization($1,$2,30)", [ids.orgA, `${prefix}-ship`]))
      .toMatchObject({ message: "reward shipping address is required" });
    expect(await refused("select public.claim_reward_for_organization($1,$2,30,'An unused address')", [ids.orgA, itemKey]))
      .toMatchObject({ message: "shipping address is not used for this reward" });
    expect((await prices(ids.orgA)).points.spent).toBe(0);
    expect(await query("select id from public.member_reward_grants where user_id=$1", [ids.n])).toEqual([]);
    const result = await claim(30, `${prefix}-ship`, "20 Example Avenue, Fictional City");
    expect(result).toMatchObject({ organizationId: ids.orgA, pointsSpent: 30 });
    expect(await query("select shipping_address from public.member_reward_grants where id=$1", [result.grantId]))
      .toEqual([{ shipping_address: "20 Example Avenue, Fictional City" }]);
  });

  it("counts tier spending across released catalogs and refuses a deleted organization's leftover prices", async () => {
    await earn(100);
    await actor("a");
    await setPrice(ids.orgA, itemKey, 30);
    await actor("n");
    await claim(30);
    await query("reset role");
    await query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ids.orgB, ids.n]);
    await query("insert into public.member_chapter_memberships(chapter_id,user_id,status) values($1,$2,'active')", [`${prefix}-b`, ids.n]);
    await query("update public.member_profiles set chapter_id=$2 where id=$1", [ids.n, `${prefix}-b`]);
    await query("update public.platform_setting_definitions set release_at='2000-01-01' where key='features.engagement_voice.organization_rewards'");
    await query("select private.prepare_reward_economy_write($1)", [ids.orgB]);
    await actor("n");
    expect((await prices(ids.orgB)).points).toEqual({ earned: 100, spent: 30, available: 70 });
    await query("reset role");
    // Existing tier grants protect their organization from deletion. Price
    // rows have no organization FK, so prove that an orphan cannot be read.
    expect(await refused("delete from public.organizations where id=$1", [ids.orgA])).toMatchObject({ code: "23503" });
    const removedOrg = randomUUID();
    await query("insert into public.organizations(id,slug,name,kind) values($1,$2,'Former Harbor Chapter','union')", [removedOrg, `${prefix}-removed`]);
    await query("insert into private.reward_item_prices(organization_id,item_key,price_points) values($1,$2,60)", [removedOrg, itemKey]);
    await query("delete from public.organizations where id=$1", [removedOrg]);
    await actor("n");
    expect((await prices(ids.orgB)).points).toEqual({ earned: 100, spent: 30, available: 70 });
    expect(await refused("select public.get_reward_item_prices($1)", [removedOrg])).toMatchObject({ code: "42501" });
  });

  it("denies incomplete MFA, a revoked membership, anonymous claims and direct debit writes", async () => {
    await actor("n");
    expect(await refused("update public.member_reward_grants set points_spent=0")).toMatchObject({ code: "42501" });
    await query("reset role");
    await query("update auth.sessions set aal='aal1' where id=$1", [ids.sessionN]);
    await query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids.n, role: "authenticated", aal: "aal1", session_id: ids.sessionN })]);
    await query("set local role authenticated");
    expect(await refused("select public.claim_reward_for_organization($1,$2,null)", [ids.orgA, itemKey])).toMatchObject({ code: "42501" });
    await query("reset role");
    await query("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1", [ids.n]);
    await actor("n");
    expect(await refused("select public.get_reward_item_prices($1)", [ids.orgA])).toMatchObject({ code: "42501" });
    await query("reset role; set local role anon");
    expect(await refused("select public.claim_reward_for_organization($1,$2,null)", [ids.orgA, itemKey])).toMatchObject({ code: "42501" });
  });

  it("holds a price-change lock even when clearing the row, until the transaction ends", async () => {
    const contender = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await contender.connect();
    try {
      await actor("a");
      await setPrice(ids.orgA, itemKey, 30);
      await setPrice(ids.orgA, itemKey, null);
      const result = await contender.query(`select pg_catalog.pg_try_advisory_xact_lock(
        pg_catalog.hashtextextended('tier-reward-price:' || $1::text || ':' || $2, 509)) acquired`,
      [ids.orgA, itemKey]);
      expect(result.rows[0].acquired).toBe(false);
      await actor("n");
      expect(await claim()).toMatchObject({ pointsSpent: 0 });
    } finally {
      await contender.end();
    }
  });
});
