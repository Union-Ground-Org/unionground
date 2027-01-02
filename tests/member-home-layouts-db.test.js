// @vitest-environment node
//
// REQ-UG-HOME-CARDS-REARRANGE-FOR-EVERYONE-RETIRE-HOMEPAGE-CUSTOMIZE-20261208 (#13183)
//
// Every person keeps their own Home card order per surface (web, app), and only
// they read or change it; the homepage-customize reward is retired for good.
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROOF_FILES, assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const migrationName = readdirSync(new URL("../supabase/migrations/", import.meta.url))
  .find((name) => name.endsWith("_member_home_layouts_and_retire_homepage_customize.sql"));
const migration = readFileSync(new URL(`../supabase/migrations/${migrationName}`, import.meta.url), "utf8");
const followUp = readFileSync(new URL("../supabase/migrations/20261208114010_member_home_layouts_follow_up.sql", import.meta.url), "utf8");
const atomic = readFileSync(new URL("../supabase/migrations/20261211080000_home_layout_atomic_home_orders.sql", import.meta.url), "utf8");
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const SIGS = [
  "public.open_my_home_layout(p_surface text)",
  "public.set_my_home_layout(p_surface text, p_order text[])",
  "public.reset_my_home_layout(p_surface text)",
  "public.set_my_home_layout_for_home(p_surface text, p_home text, p_order text[])",
];

describe("member home layouts (static)", () => {
  it("takes no user id, locks the account graph first, gates on two-step sign-in, and pins each in the contract", () => {
    expect(migration).not.toMatch(/function public\.[a-z_]+\([^)]*p_user/);
    for (const sig of SIGS) {
      const entry = contract.functions.find((row) => row.sig === sig);
      expect(entry, sig).toMatchObject({ secdef: true, exec: "authenticated" });
      for (const needle of entry.bodyContains) expect(`${migration}\n${followUp}\n${atomic}`.toLowerCase(), `${sig}: ${needle}`).toContain(needle.toLowerCase());
    }
    for (const name of ["open_my_home_layout", "set_my_home_layout", "reset_my_home_layout"]) {
      const body = migration.slice(migration.indexOf(`create function public.${name}(`));
      expect(body, name).toMatch(/\$function\$\s*(declare[\s\S]*?)?begin\s+perform private\.lock_case_graph\(/);
    }
    expect(migration).toContain("revoke all on table private.member_home_layouts from public, anon, authenticated, service_role;");
    expect(migration).toContain("check (key <> 'homepage-customize' or not active)");
  });

  it("serializes a named Home before reading even an absent row and grants only authenticated execution", () => {
    expect(atomic).toContain("pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(");
    expect(atomic.indexOf("'home-layout:'")).toBeLessThan(atomic.indexOf("select l.card_order into saved_order"));
    expect(atomic).toContain("from public, anon, authenticated, service_role;");
    expect(atomic).toContain("grant execute on function public.set_my_home_layout_for_home(text, text, text[]) to authenticated;");
    expect(atomic).not.toMatch(/p_user/);
  });

  it("refuses the retired reward in words before the catalog write (follow-up)", () => {
    const body = followUp.slice(followUp.indexOf("create or replace function public.save_reward_item("));
    const refusal = body.indexOf("if clean_key = 'homepage-customize' and coalesce(p_active, false) then");
    expect(refusal).toBeGreaterThan(body.indexOf("raise exception 'invalid reward item'"));
    expect(refusal).toBeLessThan(body.indexOf("insert into public.member_reward_items"));
    expect(followUp).toContain("check (pg_catalog.array_ndims(card_order) = 1 and pg_catalog.cardinality(card_order) between 1 and 40)");
  });

  it("is registered in the required database proof lane", () => {
    expect(PROOF_FILES).toContain("tests/member-home-layouts-db.test.js");
  });
});

const ID = {
  member: "50913183-0000-4000-8000-000000000101",
  other: "50913183-0000-4000-8000-000000000102",
  gone: "50913183-0000-4000-8000-000000000103",
};
const SESSION = {
  [ID.member]: "50913183-0000-4000-8000-000000000201",
  [ID.other]: "50913183-0000-4000-8000-000000000202",
  [ID.gone]: "50913183-0000-4000-8000-000000000203",
};
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("member home layouts on a disposable database", () => {
  let db;

  async function as(userId, sql, values = [], aal = "aal2") {
    await db.query("savepoint as_user");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
        sub: userId, role: "authenticated", session_id: SESSION[userId], aal,
      })]);
      await db.query("set local role authenticated");
      const rows = (await db.query(sql, values)).rows;
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims', '', true)");
      await db.query("release savepoint as_user");
      return rows;
    } catch (error) {
      await db.query("rollback to savepoint as_user");
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims', '', true)");
      throw error;
    }
  }
  const open = async (userId, surface = "web", aal) =>
    (await as(userId, "select public.open_my_home_layout($1) result", [surface], aal))[0].result;
  const save = async (userId, surface, order, aal) =>
    (await as(userId, "select public.set_my_home_layout($1, $2::text[]) result", [surface, order], aal))[0].result;
  const reset = async (userId, surface = "web", aal) =>
    (await as(userId, "select public.reset_my_home_layout($1) result", [surface], aal))[0].result;

  const saveHome = async (userId, home, order, surface = "web", aal) =>
    (await as(userId, "select public.set_my_home_layout_for_home($1, $2, $3::text[]) result", [surface, home, order], aal))[0].result;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "member-home-layouts-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    for (const id of [ID.member, ID.other, ID.gone]) {
      await db.query("insert into auth.users(id, email) values ($1, $2)", [id, `home-layout-${id.slice(-3)}@example.invalid`]);
      await db.query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1, $2, 'aal2', now(), now())", [SESSION[id], id]);
      await db.query(
        `insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at)
         values (gen_random_uuid(), $1, 'home-layout-proof-totp', 'totp', 'verified', now(), now())`,
        [id],
      );
    }
  }, 60_000);

  afterAll(async () => {
    if (db) {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });

  it("starts everyone on the default order", async () => {
    expect(await open(ID.member)).toEqual({ order: null, customized: false, offerSimpleForm: false });
    expect(await open(ID.member, "app")).toEqual({ order: null, customized: false, offerSimpleForm: false });
  });

  it("saves each person's own order per surface, and nobody else's changes it", async () => {
    expect(await save(ID.member, "web", "{cases,today,events}")).toEqual({ order: ["cases", "today", "events"], customized: true });
    expect(await save(ID.other, "web", "{events,today}")).toEqual({ order: ["events", "today"], customized: true });
    expect(await open(ID.member)).toEqual({ order: ["cases", "today", "events"], customized: true, offerSimpleForm: false });
    expect(await open(ID.member, "app")).toMatchObject({ order: null, customized: false });
    expect(await open(ID.other)).toMatchObject({ order: ["events", "today"] });
    expect(await save(ID.member, "web", "{today,cases}")).toMatchObject({ order: ["today", "cases"] });
    expect(await open(ID.member)).toMatchObject({ order: ["today", "cases"] });
  });

  it("refuses an unknown surface and a bad order", async () => {
    await expect(open(ID.member, "watch")).rejects.toMatchObject({ code: "22023" });
    await expect(save(ID.member, "web", "{today,today}")).rejects.toMatchObject({ code: "22023" });
    await expect(save(ID.member, "web", "{}")).rejects.toMatchObject({ code: "22023" });
    await expect(save(ID.member, "web", "{Today}")).rejects.toMatchObject({ code: "22023" });
    await expect(save(ID.member, "web", "{\"a b\"}")).rejects.toMatchObject({ code: "22023" });
    await expect(save(ID.member, "web", `{${Array.from({ length: 41 }, (_, i) => `card-${i}`).join(",")}}`)).rejects.toMatchObject({ code: "22023" });
    await expect(as(ID.member, "select public.set_my_home_layout('web', null)")).rejects.toMatchObject({ code: "22023" });
  });

  it("offers the simple form only on the person's own order, after 30 days away, until they answer", async () => {
    await db.query(
      "update private.member_home_layouts set last_opened_at = now() - interval '31 days' where user_id = $1 and surface = 'web'",
      [ID.member],
    );
    expect(await open(ID.member)).toMatchObject({ customized: true, offerSimpleForm: true });
    // A second read on the same Home load keeps the offer (follow-up, 20261208114010).
    expect(await open(ID.member)).toMatchObject({ customized: true, offerSimpleForm: true });
    expect(await open(ID.other)).toMatchObject({ offerSimpleForm: false });
    // "Keep my layout" saves the order shown, which answers the offer.
    const shown = (await open(ID.member)).order;
    await save(ID.member, "web", `{${shown.join(",")}}`);
    expect(await open(ID.member)).toMatchObject({ order: shown, offerSimpleForm: false });
  });

  it("writes the opening at most once a day", async () => {
    // The suite runs in one transaction, so now() is fixed: each case sets
    // last_opened_at itself and compares it with the database's now().
    const openedAgo = async (ago) => (await db.query(
      "select last_opened_at = now() - $2::interval as same from private.member_home_layouts where user_id = $1 and surface = 'web'",
      [ID.member, ago])).rows[0].same;
    const setOpened = (ago) => db.query(
      "update private.member_home_layouts set last_opened_at = now() - $2::interval where user_id = $1 and surface = 'web'",
      [ID.member, ago]);
    await setOpened("2 days");
    await open(ID.member);
    expect(await openedAgo("0 seconds")).toBe(true);
    await setOpened("1 hour");
    await open(ID.member);
    expect(await openedAgo("1 hour")).toBe(true);
  });

  it("refuses an order that is not a flat list", async () => {
    await expect(save(ID.member, "web", "{{today,cases},{events,dues}}")).rejects.toMatchObject({ code: "22023" });
  });

  it("resets only the caller's own surface", async () => {
    await save(ID.member, "app", "{today}");
    expect(await reset(ID.member, "web")).toEqual({ order: null, customized: false });
    expect(await open(ID.member)).toMatchObject({ order: null, customized: false });
    expect(await open(ID.member, "app")).toMatchObject({ order: ["today"] });
    expect(await open(ID.other)).toMatchObject({ order: ["events", "today"] });
  });

  it("refuses without two-step sign-in, and gives no direct table access", async () => {
    await expect(open(ID.member, "web", "aal1")).rejects.toMatchObject({ code: "42501" });
    await expect(save(ID.member, "web", "{today}", "aal1")).rejects.toMatchObject({ code: "42501" });
    await expect(reset(ID.member, "web", "aal1")).rejects.toMatchObject({ code: "42501" });
    await expect(as(ID.member, "select * from private.member_home_layouts")).rejects.toMatchObject({ code: "42501" });
    await db.query("savepoint anon_call");
    try {
      await db.query("set local role anon");
      await expect(db.query("select public.open_my_home_layout('web')")).rejects.toMatchObject({ code: "42501" });
    } finally {
      await db.query("rollback to savepoint anon_call");
      await db.query("reset role");
    }
  });

  it("merges each Home against the current row rather than two tabs' stale reads, and resets only that Home", async () => {
    await save(ID.member, "web", "{tasks,overview,vp-home-summary,vp-home-pages}");
    const tabA = await open(ID.member), tabB = await open(ID.member);
    expect(tabA.order).toEqual(tabB.order);
    await saveHome(ID.member, "vp", ["vp-home-pages", "vp-home-summary"]);
    await saveHome(ID.member, "member", ["overview", "tasks"]);
    expect(await open(ID.member)).toMatchObject({ order: ["vp-home-pages", "vp-home-summary", "overview", "tasks"] });
    expect(await saveHome(ID.member, "member", null)).toMatchObject({ order: ["vp-home-pages", "vp-home-summary"] });
    expect(await saveHome(ID.member, "vp", null)).toEqual({ order: null, customized: false });
    expect(await open(ID.other)).toMatchObject({ order: ["events", "today"] });
    expect(await open(ID.member, "app")).toMatchObject({ order: ["today"] });
  });

  it("retains hidden Home cards when a move arrives before its initial saved order", async () => {
    await save(ID.member, "web", "{tasks,vp-home-invitations,vp-home-summary,vp-home-pages}");
    expect(await saveHome(ID.member, "vp", ["vp-home-pages", "vp-home-summary"]))
      .toMatchObject({ order: ["tasks", "vp-home-invitations", "vp-home-pages", "vp-home-summary"] });
    await save(ID.member, "web", "{overview,tasks,week,feed,vp-home-summary}");
    expect(await saveHome(ID.member, "member", ["feed", "overview"]))
      .toMatchObject({ order: ["vp-home-summary", "feed", "overview", "tasks", "week"] });
  });

  it("validates the named Home, keeps the forty-key boundary and refuses another Home's keys", async () => {
    for (const [home, order] of [[null, ["today"]], ["unknown", ["today"]], ["member", ["vp-home-summary"]],
      ["vp", ["today"]], ["vp", []], ["vp", ["vp-home-summary", "vp-home-summary"]], ["vp", [null]]]) {
      await expect(saveHome(ID.member, home, order)).rejects.toMatchObject({ code: "22023" });
    }
    await expect(saveHome(ID.member, "member", ["today"], "watch")).rejects.toMatchObject({ code: "22023" });
    await expect(saveHome(ID.member, "member", "{{today,tasks},{feed,week}}" )).rejects.toMatchObject({ code: "22023" });
    const others = Array.from({ length: 39 }, (_, index) => `card-${index}`);
    await save(ID.member, "web", others);
    const result = await saveHome(ID.member, "vp", ["vp-home-summary", "vp-home-pages"]);
    expect(result.order).toEqual([...others.slice(1), "vp-home-summary", "vp-home-pages"]);
    await save(ID.member, "web", Array.from({ length: 40 }, (_, index) => `card-${index}`));
    await expect(saveHome(ID.member, "member", ["new-card"])).rejects.toMatchObject({ code: "22023" });
  });

  it("keeps MFA and authenticated caller-only execution on the new merge/reset endpoint", async () => {
    await expect(saveHome(ID.member, "member", ["today"], "web", "aal1")).rejects.toMatchObject({ code: "42501" });
    await expect(saveHome(ID.member, "member", null, "web", "aal1")).rejects.toMatchObject({ code: "42501" });
    await expect(saveHome(null, "member", ["today"])).rejects.toMatchObject({ code: "28000" });
    const grants = (await db.query("select has_function_privilege('anon', 'public.set_my_home_layout_for_home(text,text,text[])', 'execute') anon, has_function_privilege('service_role', 'public.set_my_home_layout_for_home(text,text,text[])', 'execute') service")).rows[0];
    expect(grants).toEqual({ anon: false, service: false });
  });

  it("removes the saved order with the account", async () => {
    await save(ID.gone, "web", "{today}");
    await db.query("delete from auth.users where id = $1", [ID.gone]);
    const left = await db.query("select count(*)::int n from private.member_home_layouts where user_id = $1", [ID.gone]);
    expect(left.rows[0].n).toBe(0);
  });

  it("keeps the homepage-customize reward retired in every catalog", async () => {
    const active = await db.query("select count(*)::int n from public.member_reward_items where key = 'homepage-customize' and active");
    expect(active.rows[0].n).toBe(0);
    await db.query("savepoint reactivate");
    await expect(db.query("update public.member_reward_items set active = true where key = 'homepage-customize'"))
      .rejects.toMatchObject({ code: "23514" });
    await db.query("rollback to savepoint reactivate");
  });
});

// Separate committed fixtures let two actual connections see the same caller.
// Both RPC transactions start together; the per-caller/surface lock must also
// protect the first insert, when no layout row exists to lock yet.
live("concurrent Home changes on independent database connections", () => {
  const user = "50913183-0000-4000-8000-000000000104";
  const session = "50913183-0000-4000-8000-000000000204";
  let admin, left, right;
  const claims = JSON.stringify({ sub: user, role: "authenticated", session_id: session, aal: "aal2" });
  beforeAll(async () => {
    const config = { connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "home-layout-concurrent-proof" };
    admin = new pg.Client(config); left = new pg.Client(config); right = new pg.Client(config);
    await Promise.all([admin.connect(), left.connect(), right.connect()]);
    await admin.query("insert into auth.users(id,email) values ($1,'home-layout-concurrent@example.invalid')", [user]);
    await admin.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, user]);
    await admin.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values(gen_random_uuid(),$1,'home-layout-concurrent','totp','verified',now(),now())", [user]);
  }, 60_000);
  afterAll(async () => {
    await Promise.all([left, right].filter(Boolean).map(async client => { await client.query("rollback").catch(() => {}); await client.end(); }));
    if (admin) { await admin.query("delete from auth.users where id=$1", [user]); await admin.end(); }
  });
  async function change(client, home, order) {
    await client.query("begin");
    try {
      await client.query("set local statement_timeout='15s'");
      await client.query("select set_config('request.jwt.claims',$1,true)", [claims]);
      await client.query("set local role authenticated");
      const result = (await client.query("select public.set_my_home_layout_for_home('web',$1,$2::text[]) result", [home, order])).rows[0].result;
      await client.query("commit");
      return result;
    } catch (error) { await client.query("rollback"); throw error; }
  }
  const order = async () => (await admin.query("select card_order from private.member_home_layouts where user_id=$1 and surface='web'", [user])).rows[0]?.card_order;
  it("keeps both Homes when independent tabs concurrently create their first saved order", async () => {
    await Promise.all([change(left, "member", ["tasks", "overview"]), change(right, "vp", ["vp-home-summary", "vp-home-pages"])]);
    const saved = await order();
    expect(saved.filter(key => !key.startsWith("vp-home-"))).toEqual(["tasks", "overview"]);
    expect(saved.filter(key => key.startsWith("vp-home-"))).toEqual(["vp-home-summary", "vp-home-pages"]);
  });
  it("a concurrent member Reset cannot erase another Home's newest move", async () => {
    await Promise.all([change(left, "member", null), change(right, "vp", ["vp-home-pages", "vp-home-summary"])]);
    expect(await order()).toEqual(["vp-home-pages", "vp-home-summary"]);
  });
});
