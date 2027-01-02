// @vitest-environment node
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { currentLegalVersions } from "../src/lib/legalInstruments.js";

const live = process.env.REQUIRE_DB_REPAIR_PROOFS === "1" ? describe : describe.skip;
const published = currentLegalVersions();
const identifier = () => globalThis.crypto.randomUUID();
const scopeRefused = { code: "22023", message: "organization required" };

live("chapterless organization Admin terms acceptance (#11526)", () => {
  let client;

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "chapterless-legal-acceptance-proof",
    });
    await client.connect();
  });

  afterAll(async () => { await client?.end(); });
  beforeEach(async () => { await client.query("begin"); });
  afterEach(async () => { await client.query("rollback"); });

  async function organization() {
    const id = identifier();
    await client.query("insert into public.organizations (id, slug, name) values ($1, $2, $2)",
      [id, `terms-proof-${id}`]);
    return id;
  }

  async function person(organizations = [], primaryRole = "admin") {
    const id = identifier();
    await client.query("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@example.invalid`]);
    await client.query(`insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at)
      values ($1, $2, 'totp', 'verified', now(), now())`, [identifier(), id]);
    for (const org of organizations) {
      await client.query("insert into public.organization_memberships (organization_id, user_id) values ($1, $2)", [org, id]);
    }
    if (organizations.length && primaryRole) {
      await client.query("insert into public.organization_role_grants (organization_id, user_id, role) values ($1, $2, $3)",
        [organizations[0], id, primaryRole]);
    }
    return id;
  }

  async function actAs(id, aal = "aal2") {
    const session = identifier();
    await client.query("insert into auth.sessions (id, user_id, aal, created_at, updated_at) values ($1, $2, $3, now(), now())",
      [session, id, aal]);
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: id, session_id: session, role: "authenticated", aal }),
    ]);
    await client.query("set local role authenticated");
  }

  async function call(sql, params) {
    await client.query("savepoint receipt");
    try {
      return (await client.query(sql, params)).rows[0].result;
    } catch (error) {
      await client.query("rollback to savepoint receipt");
      throw error;
    } finally {
      await client.query("release savepoint receipt");
    }
  }

  const record = (region = "TX", age = true, versions = published) => call(
    "select public.record_legal_acceptance($1::jsonb, $2, $3) as result", [JSON.stringify(versions), region, age],
  );
  const readState = () => call("select public.get_my_legal_acceptance_state() as result");
  const receipts = async (id) => (await client.query(
    `select id, organization_id, chapter_id, accepted_at, instrument_versions, source, residence_state,
            adult_attested, band_attested
       from private.legal_acceptances where user_id = $1 order by id`, [id],
  )).rows;

  it("reads the organization-scoped event through the same gate and preserves retry identity", async () => {
    const org = await organization();
    const id = await person([org]);
    await actAs(id);
    expect(await readState()).toMatchObject({ versions: {}, chapterId: null });
    expect(await record()).toEqual({ recorded: true, chapterId: null });
    expect(await readState()).toMatchObject({ versions: published, chapterId: null });
    await client.query("reset role");
    const [first] = await receipts(id);
    expect(first).toMatchObject({
      organization_id: org, chapter_id: null, instrument_versions: published, source: "signin",
      residence_state: "TX", adult_attested: true, band_attested: false,
    });
    await actAs(id);
    expect(await record()).toEqual({ recorded: true, chapterId: null });
    expect(await record("MA")).toEqual({ recorded: true, chapterId: null });
    await client.query("reset role");
    expect(await receipts(id)).toEqual([{
      ...first, residence_state: "MA", adult_attested: false, band_attested: true,
    }]);
    const otherAdmin = await person([org]);
    await actAs(otherAdmin);
    expect(await readState()).toMatchObject({ versions: {} });
    await client.query("reset role");
    await client.query("delete from auth.users where id = $1", [id]);
    expect(await receipts(id)).toEqual([]);
  });

  it("keeps a historical chapter receipt valid after the chapter is gone", async () => {
    const id = await person([await organization()]);
    await client.query(`insert into private.legal_acceptances
      (user_id, chapter_id, terms_version, instrument_versions, source, residence_state, adult_attested)
      values ($1, 'formerly-selected-chapter', $2, $3::jsonb, 'invitation', 'TX', true)`,
    [id, published["terms-of-use"], JSON.stringify(published)]);
    const [original] = await receipts(id);
    await actAs(id);
    expect(await readState()).toMatchObject({ versions: published, chapterId: null });
    await client.query("reset role");
    expect(await receipts(id)).toEqual([original]);
    expect(original.organization_id).toBeNull();
  });

  it.each([
    ["no membership", async () => person()],
    ["a non-admin membership", async () => person([await organization()], null)],
    ["multiple active organizations", async () => person([await organization(), await organization()])],
    ["a suspended organization", async () => {
      const org = await organization();
      const id = await person([org]);
      await client.query("update public.organizations set status = 'suspended' where id = $1", [org]);
      return id;
    }],
    ["a revoked membership with an old Admin grant", async () => {
      const org = await organization();
      const id = await person([org]);
      await client.query(`update public.organization_memberships set status = 'revoked', revoked_at = now()
        where organization_id = $1 and user_id = $2`, [org, id]);
      return id;
    }],
  ])("refuses to attribute a receipt with %s", async (_reason, fixture) => {
    const id = await fixture();
    await actAs(id);
    await expect(record()).rejects.toMatchObject(scopeRefused);
    expect(await readState()).toMatchObject({ versions: {} });
    await client.query("reset role");
    expect(await receipts(id)).toEqual([]);
  });

  it("still refuses insufficient assurance, stale versions and an invalid residence or age statement", async () => {
    const id = await person([await organization()]);
    await actAs(id, "aal1");
    await expect(record()).rejects.toMatchObject({ code: "42501", message: "authentication required" });
    await expect(readState()).rejects.toMatchObject({ code: "42501", message: "authentication required" });
    await client.query("reset role");
    await actAs(id);
    await expect(record("TX", true, { ...published, "terms-of-use": "0.1.0" }))
      .rejects.toMatchObject({ code: "22023", message: "legal versions not current" });
    await expect(record("ZZ")).rejects.toMatchObject({ code: "22023", message: "residence state required" });
    await expect(record("TX", false)).rejects.toMatchObject({ code: "22023", message: "age attestation required" });
    await client.query("reset role");
    expect(await receipts(id)).toEqual([]);
  });
});
