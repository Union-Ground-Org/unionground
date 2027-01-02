// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

describe.skipIf(!process.env.SUPABASE_DB_URL)("admin rewards queue pagination", () => {
  const organization = randomUUID();
  const otherOrganization = randomUUID();
  const prefix = `reward-page-${randomUUID().slice(0, 8)}`;
  const chapter = `${prefix}-home`;
  const otherChapter = `${prefix}-other`;
  const foreignChapter = `${prefix}-foreign`;
  const actors = new Map();
  let db;
  let firstIds;
  let olderId;
  let otherChapterId;
  let foreignId;
  const query = async (statement, args = []) => (await db.query(statement, args)).rows;

  async function member(name, organizationId, chapterId, role) {
    const id = randomUUID();
    const session = randomUUID();
    await query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,$3)",
      [id, `${prefix}-${name}@example.invalid`, { full_name: `Reward proof ${name}` }]);
    await query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [organizationId, id]);
    await query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [id, chapterId]);
    await query("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapterId]);
    await query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values ($1,$2,now(),now(),'aal2')", [session, id]);
    await query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values ($1,$2,'Reward proof','totp','verified',now(),now())", [randomUUID(), id]);
    if (role === "organization") {
      await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin')", [organizationId, id]);
    }
    if (role === "chapter") {
      await query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'admin',$2) on conflict do nothing", [id, chapterId]);
      await query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'admin',$2) on conflict do nothing", [id, chapterId]);
    }
    actors.set(name, { id, session });
    return id;
  }

  async function asMember(name, assurance = "aal2") {
    const { id, session } = actors.get(name);
    await query("reset role");
    await query("select set_config('request.jwt.claims',$1,true)",
      [JSON.stringify({ sub: id, session_id: session, role: "authenticated", aal: assurance })]);
    await query("set local role authenticated");
  }

  const read = async (offset) => offset === undefined
    ? (await query("select public.get_admin_reward_queue() as items"))[0].items
    : (await query("select public.get_admin_reward_queue($1::integer) as items", [offset]))[0].items;

  async function refusal(offset) {
    await query("savepoint reward_refused");
    try {
      await read(offset);
    } catch (error) {
      return error.code;
    } finally {
      await query("rollback to savepoint reward_refused");
    }
    return null;
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "admin-reward-queue-pagination" });
    await db.connect();
    await query("begin");
    await query("set local statement_timeout = '30s'");
    await query("set local timezone = 'UTC'");
    for (const [id, slug] of [[organization, prefix], [otherOrganization, `${prefix}-outside`]]) {
      await query("insert into public.organizations(id,slug,name,kind) values ($1,$2,$2,'union')", [id, slug]);
    }
    for (const [id, org] of [[chapter, organization], [otherChapter, organization], [foreignChapter, otherOrganization]]) {
      await query("insert into public.chapters(id,name,slug,region,is_default,order_index,organization_id) values ($1,$1,$1,'proof',false,9981,$2)", [id, org]);
    }
    await member("chapter-admin", organization, chapter, "chapter");
    await member("organization-admin", organization, chapter, "organization");
    const home = await member("home", organization, chapter);
    const neighbor = await member("neighbor", organization, otherChapter);
    const foreign = await member("foreign", otherOrganization, foreignChapter);
    const item = (await query("select key from public.member_reward_items where fulfillment = 'ship' order by key limit 1"))[0].key;
    // Revoked grants can share an item with the older delivered grant. The
    // leading 200 share a timestamp so the id tie-break matters.
    await query(`insert into public.member_reward_grants(organization_id,user_id,item_key,status,source,created_at)
      select $1,$2,$3,'revoked','member_claim','2026-11-20T12:00:00Z' from generate_series(1,200)`, [organization, home, item]);
    firstIds = (await query("select id from public.member_reward_grants where user_id=$1 order by id", [home])).map(({ id }) => id);
    const delivered = async (org, user, created) => (await query(`insert into public.member_reward_grants
      (organization_id,user_id,item_key,status,source,created_at,shipped_at,delivered_at,shipping_carrier,tracking_number)
      values ($1,$2,$3,'delivered','member_claim',$4,'2026-11-18T12:00:00Z','2026-11-19T12:00:00Z','Proof carrier','PROOF-123')
      returning id`, [org, user, item, created]))[0].id;
    olderId = await delivered(organization, home, "2026-11-17T12:00:00Z");
    otherChapterId = await delivered(organization, neighbor, "2026-11-16T12:00:00Z");
    foreignId = await delivered(otherOrganization, foreign, "2026-11-21T12:00:00Z");
  }, 60_000);

  afterAll(async () => {
    if (db) {
      await db.query("rollback");
      await db.end();
    }
  });

  it("keeps the no-argument read and pages to the older delivery", async () => {
    await asMember("chapter-admin");
    const first = await read();
    expect(first.map(({ id }) => id)).toEqual(firstIds);
    expect(await read(0)).toEqual(first);
    expect(await read(200)).toEqual([expect.objectContaining({
      id: olderId, status: "delivered", shippingCarrier: "Proof carrier", trackingNumber: "PROOF-123",
      shippedAt: "2026-11-18T12:00:00+00:00", deliveredAt: "2026-11-19T12:00:00+00:00",
    })]);
    expect(await read(201)).toEqual([]);
  });

  it("keeps the chapter and organization boundaries at every offset", async () => {
    await asMember("organization-admin");
    const newer = await read(0);
    const older = await read(200);
    expect(newer.map(({ id }) => id)).toEqual(firstIds);
    expect(older.map(({ id }) => id)).toEqual([olderId, otherChapterId]);
    expect([...newer, ...older].map(({ id }) => id)).not.toContain(foreignId);
  });

  it("refuses non-admins, insufficient assurance and invalid offsets", async () => {
    await asMember("home");
    expect(await refusal(0)).toBe("42501");
    await asMember("chapter-admin", "aal1");
    expect(await refusal(0)).toBe("42501");
    await asMember("chapter-admin");
    expect(await refusal(-1)).toBe("22023");
    expect(await refusal(null)).toBe("22023");
  });
});
