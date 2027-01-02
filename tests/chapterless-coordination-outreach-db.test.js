// @vitest-environment node
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const id = () => globalThis.crypto.randomUUID();
const options = "select public.get_chapterless_coordination_outreach_options($1, $2, $3) as result";
const outreach = "select public.record_organization_coordination_outreach($1, $2, 'reached') as result";
const denied = { code: "42501" };

describe.skipIf(process.env.REQUIRE_DB_REPAIR_PROOFS !== "1")("chapterless Coordination outreach (#11848)", () => {
  let client;

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "chapterless-coordination-outreach-proof",
    });
    await client.connect();
  });
  afterAll(async () => { await client?.end(); });
  beforeEach(async () => { await client.query("begin"); });
  afterEach(async () => { await client.query("rollback"); });

  async function organization() {
    const org = id();
    await client.query("insert into public.organizations (id, slug, name) values ($1, $2, $2)", [org, `outreach-proof-${org}`]);
    return org;
  }

  async function person(org, role = null, name = "María Outreach") {
    const personId = id();
    await client.query("insert into auth.users (id, email) values ($1, $2)", [personId, `${personId}@example.invalid`]);
    await client.query("update public.member_profiles set full_name = $2 where id = $1", [personId, name]);
    await client.query("insert into public.organization_memberships (organization_id, user_id) values ($1, $2)", [org, personId]);
    if (role) {
      await client.query("insert into public.organization_role_grants (organization_id, user_id, role) values ($1, $2, $3)", [org, personId, role]);
      await client.query(`insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at)
         values ($1, $2, 'totp', 'verified', now(), now())`, [id(), personId]);
    }
    return personId;
  }

  async function chapter(org) {
    const code = `outreach-${id().slice(0, 8)}`;
    await client.query(`insert into public.chapters (id, slug, name, region, organization_id, order_index)
      values ($1, $1, 'Outreach proof chapter', 'Proof', $2, 9991)`, [code, org]);
    return code;
  }

  async function record(org, admin, kind, status, title, chapterId = null) {
    const recordId = id();
    await client.query(`insert into public.organization_coordination_records
      (id, organization_id, chapter_id, kind, title, status, visibility, created_by, idempotency_key)
      values ($1, $2, $3, $4, $5, $6, 'staff', $7, $8)`,
    [recordId, org, chapterId, kind, title, status, admin, id()]);
    return { id: recordId, title };
  }

  async function as(user, sql, params = [], aal = "aal2") {
    const session = id();
    await client.query("savepoint outreach_rpc");
    try {
      await client.query("insert into auth.sessions (id, user_id, aal, created_at, updated_at) values ($1, $2, $3, now(), now())",
        [session, user, aal]);
      await client.query("select set_config('request.jwt.claims', $1, true)",
        [JSON.stringify({ sub: user, session_id: session, role: "authenticated", aal })]);
      await client.query("set local role authenticated");
      const { rows } = await client.query(sql, params);
      return rows[0].result;
    } finally {
      await client.query("rollback to savepoint outreach_rpc");
      await client.query("release savepoint outreach_rpc");
    }
  }

  it("returns only the own campaigns the same Admin can use, and reuses directory eligibility", async () => {
    const org = await organization();
    const other = await organization();
    const admin = await person(org, "admin", "Outreach operator");
    const member = await person(org);
    const former = await person(org);
    const outsider = await person(other);
    await client.query(`update public.organization_memberships set status = 'revoked', revoked_at = now()
      where organization_id = $1 and user_id = $2`, [org, former]);
    const ownChapter = await chapter(org);
    const active = await record(org, admin, "mobilization_campaign", "active", "Active outreach", ownChapter);
    const paused = await record(org, admin, "mobilization_campaign", "paused", "Paused outreach", ownChapter);
    const complete = await record(org, admin, "mobilization_campaign", "completed", "Past outreach", ownChapter);
    const committee = await record(org, admin, "committee", "active", "Committee", ownChapter);
    const foreign = await record(other, outsider, "mobilization_campaign", "active", "Foreign outreach", await chapter(other));

    expect(await as(admin, "select public.get_organization_coordination_snapshot() as result"))
      .toMatchObject({ state: "empty", organizationId: null });
    await expect(as(admin, "select public.assign_organization_coordination_participant($1, $2, 'committee_member') as result",
      [committee.id, member])).rejects.toMatchObject(denied);
    const read = await as(admin, options, [org, null, null]);
    expect(read).toEqual({ campaigns: [active, paused].sort((a, b) => a.id.localeCompare(b.id)), nextCampaignId: null });
    expect(await as(admin, options, [org, null, "María"])).toEqual({
      items: [{ userId: member, name: "María Outreach", chapterName: null }], hasMore: false,
    });
    for (const campaign of [active, paused]) {
      expect(await as(admin, outreach, [campaign.id, member])).toMatchObject({ recorded: true });
    }
    for (const campaign of [complete, committee, foreign]) {
      await expect(as(admin, outreach, [campaign.id, member])).rejects.toMatchObject({ code: "22023" });
    }
    for (const unavailable of [former, outsider]) {
      await expect(as(admin, outreach, [active.id, unavailable])).rejects.toMatchObject({ code: "22023" });
    }
  });

  it("refuses foreign scope, an unverified session, ordinary members and ambiguous organization membership", async () => {
    const org = await organization();
    const other = await organization();
    const admin = await person(org, "admin");
    const member = await person(org);
    for (const query of [null, "María"]) {
      await expect(as(admin, options, [other, null, query])).rejects.toMatchObject(denied);
      await expect(as(member, options, [org, null, query])).rejects.toMatchObject(denied);
      await expect(as(admin, options, [org, null, query], "aal1")).rejects.toMatchObject(denied);
    }
    expect(await as(admin, options, [org, null, null])).toEqual({ campaigns: [], nextCampaignId: null });
    await client.query("insert into public.organization_memberships (organization_id, user_id) values ($1, $2)", [other, admin]);
    await expect(as(admin, options, [org, null, null])).rejects.toMatchObject(denied);
  });

  it("keeps the fallback unavailable with a selected chapter and grants it only to signed-in callers", async () => {
    const org = await organization();
    const admin = await person(org, "admin");
    const selected = await chapter(org);
    await client.query("insert into public.member_chapter_memberships (user_id, chapter_id, status) values ($1, $2, 'active')", [admin, selected]);
    await client.query("update public.member_profiles set chapter_id = $2 where id = $1", [admin, selected]);
    await expect(as(admin, options, [org, null, null])).rejects.toMatchObject(denied);
    // The isolation sweep clears this same selection temporarily. The
    // organization Admin still has authority when their chapter isn't selected.
    await client.query("update public.member_profiles set chapter_id = null where id = $1", [admin]);
    expect(await as(admin, options, [org, null, null])).toEqual({ campaigns: [], nextCampaignId: null });
    const { rows } = await client.query(`select
        has_function_privilege('authenticated', signature, 'execute') as authenticated,
        has_function_privilege('anon', signature, 'execute') as anon,
        has_function_privilege('service_role', signature, 'execute') as service_role
      from unnest(array[
        'public.get_chapterless_coordination_outreach_options(uuid,uuid,text)',
        'private.get_chapterless_coordination_outreach_options(uuid,uuid,text)'
      ]) signature`);
    expect(rows).toEqual(Array(2).fill({ authenticated: true, anon: false, service_role: false }));
  });
});
