// @vitest-environment node
// BUG-UNIONGROUND-LARGE-UNION-PROFILES-TIME-OUT-20261223 (#15621).
// A visitor's catalog answer is checked once per different value, not once per
// row, and stays exactly what the former body gave: withheld document links
// stay withheld, and a member's answer does not change. The former body is the
// one the rollback file restores, so this also runs the rollback and puts the
// migration back. Every row is fictional and every write rolls back on the
// runner-owned database.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activateRelease, loadRelease, readRelease, verifyRelease } from "../scripts/load-union-catalog.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";
import { loadMigrationSql } from "./helpers/migration.js";
import { exclusionList } from "./helpers/union-catalog-fixture.mjs";
import { writeBaseRelease } from "./helpers/union-catalog-research-fixture.mjs";
import { addAmericasSnapshot, exportKey } from "./helpers/union-catalog-americas-fixture.mjs";

const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const forward = inTransaction(loadMigrationSql("catalog_visitor_answer_checks_each_value_once"));
const inverse = inTransaction(readFileSync(new URL("../supabase/rollback/20261221033000_catalog_visitor_answer_checks_each_value_once.sql", import.meta.url), "utf8"));

const ROWS = 300;
const WITHHELD = "https://files.exampleworkers.example/agreements/2026/master";
const WITHHELD_KEY = "files.exampleworkers.example/agreements/2026/master";
const PAGE = "https://www.exampleworkers.example/who-we-are/leaders";
const HOSTILE = [
  "", " ", "plain words", "24/7 and/or 11/10/2026", WITHHELD, `${WITHHELD}/`, `${WITHHELD}?utm_source=x`, `see ${WITHHELD} today`,
  "http://FILES.exampleworkers.example/agreements/2026/%6Daster", PAGE, `${PAGE}?next=${WITHHELD}`,
  "files.exampleworkers.example/forms/secret.pdf", "https%3A%2F%2Ffiles.exampleworkers.example%2Fforms%2Fsecret.pdf",
  "https://files.exampleworkers.example/a b/secret.pdf", "\\\\files.exampleworkers.example\\forms\\secret.pdf",
  "https://[bad]/secret.pdf", "https://drive.google.com/file/d/1/view", "América/ñandú", "null", "US", "US-MA", "America/Sao_Paulo", "\"quoted\"",
];
const LOCALE_VALUES = ["US", "us", "ZZ", "US-MA", "US-XX", "02139", "en-US", "en-US-en", "America/New_York", "Mars/Olympus", WITHHELD, "", 7, null, true];
const LOCALE_KEYS = ["country", "subdivision", "postalCode", "language", "timezone"];

/** JSON values that meet every branch of the visitor rule, at several depths. */
function corpus() {
  const locale = LOCALE_KEYS.flatMap((key) => LOCALE_VALUES.map((value) => ({ [key]: value })));
  return [
    ...HOSTILE, null, true, 4.5, [], {}, [[]], [{}], HOSTILE, locale,
    Object.fromEntries(HOSTILE.map((value, i) => [`k${i}`, value])),
    { [WITHHELD]: "a key is never changed", nested: { list: [HOSTILE, { url: WITHHELD, timezone: "America/Sao_Paulo" }] } },
    // A locale key may hold an object or a list, and the same text may stand under a locale key and elsewhere.
    { country: { country: "US", name: "US" }, timezone: ["America/Sao_Paulo", { timezone: "America/Sao_Paulo" }], name: "America/Sao_Paulo" },
    { subdivision: "US-MA", rows: [{ subdivision: "US-MA" }, { subdivision: "US-XX" }, { subdivision: "US-MA", title: "US-MA/US-XX" }] },
  ].map((value) => JSON.stringify(value));
}

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("a visitor's catalog answer checks each value once (#15621)", () => {
  let client, dir, big, keys;
  async function as(role, query, values = []) {
    await client.query("savepoint visitor_answer");
    try {
      const claims = role === "anon" ? { role } : { role, sub: "15621000-0000-4000-8000-000000000001" };
      await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)]);
      await client.query(`set local role ${role}`);
      return (await client.query(query, values)).rows[0]?.value;
    } finally {
      await client.query("rollback to savepoint visitor_answer");
      await client.query("release savepoint visitor_answer");
    }
  }
  async function withFormerBody(work) {
    await client.query("savepoint former_body");
    try {
      await client.query(inverse);
      return await work();
    } finally {
      await client.query("rollback to savepoint former_body");
      await client.query("release savepoint former_body");
    }
  }
  const judged = async () => (await client.query(
    "select v.n, private.catalog_public_json(v.value::jsonb, $2::text[])::text as value from unnest($1::text[]) with ordinality as v(value, n) order by v.n",
    [corpus(), [WITHHELD_KEY]])).rows;
  const profile = "select public.get_union_catalog_profile_by_country($1,null,null)::text as value";
  const profiles = async () => {
    const out = {};
    for (const key of keys) for (const role of ["anon", "authenticated"]) out[`${key} ${role}`] = await as(role, profile, [key]);
    return out;
  };
  const calls = async () => Object.fromEntries((await client.query(
    "select funcname, calls::int as calls from pg_catalog.pg_stat_xact_user_functions where schemaname = 'private'")).rows.map((row) => [row.funcname, row.calls]));
  async function callsDuring(work) {
    const before = await calls();
    await work();
    const after = await calls();
    return (name) => (after[name] ?? 0) - (before[name] ?? 0);
  }

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await client.query("set local track_functions = 'all'");
    dir = mkdtempSync(join(process.env.CI_DB_TEMP_ROOT || tmpdir(), "catalog-visitor-answer-db-"));
    const exclusions = exclusionList();
    const release = readRelease(writeBaseRelease(dir, { label: "20261223-81", mutate: addAmericasSnapshot }).dir);
    await loadRelease({ client, ...release, exclusions });
    expect((await verifyRelease({ client, ...release, exclusions })).problems).toEqual([]);
    await activateRelease({ client, label: release.manifest.label });
    big = exportKey("BR");
    keys = (await client.query(`select catalog_key from private.catalog_organizations
      where retired_release_id is null and duplicate_of is null order by catalog_key`)).rows.map((row) => row.catalog_key);
    // One large union: many rows that repeat a few links, one of them a document this union withholds.
    await client.query(`insert into private.catalog_subunits (subunit_key, catalog_key, kind, kind_label, name, website, confidence, source_url,
        country, subdivision, locale_unknowns, first_release_id, last_release_id, content_sha256)
      select $1 || '~unit-' || lpad(to_hex(n), 12, '0'), $1, 'unit', 'unit', 'Fictional unit ' || n, $2, 'official_site', case when n % 2 = 0 then $2 else $3 end,
        'BR', case when n % 2 = 0 then 'BR-SP' else 'BR-RJ' end,
        '{"postal_code":"unconfirmed","language":"unconfirmed","timezone":"unconfirmed"}'::jsonb, r.id, r.id, repeat('0', 64)
        from generate_series(1, $4::int) as n, private.catalog_releases as r where r.status = 'active'`, [big, PAGE, WITHHELD, ROWS]);
    await client.query(`insert into private.catalog_documents (document_key, catalog_key, doc_kind, title, url, url_host,
        country, locale_unknowns, first_release_id, last_release_id, content_sha256)
      select $1 || '~' || repeat('a', 16), $1, 'contract', 'Fictional agreement', $2, 'files.exampleworkers.example', 'BR',
        '{"subdivision":"unconfirmed","postal_code":"unconfirmed","language":"unconfirmed","timezone":"unconfirmed"}'::jsonb, r.id, r.id, repeat('0', 64)
        from private.catalog_releases as r where r.status = 'active'`, [big, WITHHELD]);
  }, runnerTimeout(120_000));
  afterAll(async () => {
    if (client) {
      await client.query("rollback");
      await client.end();
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("gives every value the former body's result, at any depth", async () => {
    const now = await judged();
    expect(now).toEqual(await withFormerBody(judged));
    expect(now).toHaveLength(corpus().length);
    // The object that repeats a timezone: kept under its key, judged as text elsewhere.
    expect(JSON.parse(now.at(-2).value)).toMatchObject({ timezone: ["", { timezone: "America/Sao_Paulo" }], name: "" });
  }, runnerTimeout(60_000));

  it("answers every profile as before, for a visitor and for a member", async () => {
    const now = await profiles();
    expect(now).toEqual(await withFormerBody(profiles));
    expect(keys.length).toBeGreaterThan(5);
  }, runnerTimeout(120_000));

  it("keeps a withheld document link from a visitor on every row, and gives it to a member", async () => {
    const visitor = JSON.parse(await as("anon", profile, [big]));
    const member = JSON.parse(await as("authenticated", profile, [big]));
    expect(visitor.subunits.length).toBeGreaterThanOrEqual(ROWS);
    expect(JSON.stringify(visitor)).not.toContain("agreements/2026");
    expect(visitor.subunits.filter((row) => row.sourceUrl === "https://files.exampleworkers.example/")).toHaveLength(ROWS / 2);
    expect(visitor.subunits.filter((row) => row.website === PAGE)).toHaveLength(ROWS);
    expect(member.subunits.filter((row) => row.sourceUrl === WITHHELD)).toHaveLength(ROWS / 2);
    expect(member.documents.some((row) => row.url === WITHHELD)).toBe(true);
  }, runnerTimeout(60_000));

  it("refuses a bad value on every row that carries it, also when a good row comes first", async () => {
    const FILES = "https://files.exampleworkers.example/";
    const file = "files.exampleworkers.example/forms/secret.pdf";
    const refused = [
      ["sourceUrl", `https://${file}`, FILES], ["sourceUrl", WITHHELD, FILES], ["sourceUrl", `${WITHHELD}/?utm_source=x`, FILES],
      ["sourceUrl", `${PAGE}?next=${WITHHELD}`, "https://www.exampleworkers.example/"], ["sourceUrl", "https://[bad]/secret.pdf", null],
      ["name", `see ${WITHHELD} today`, `see ${FILES} today`],
      // A valid code is a code only under its own key; anything else under a locale key is judged as text.
      ["name", "America/Sao_Paulo", ""], ["language", "America/Sao_Paulo", ""],
      ...LOCALE_KEYS.map((key) => [key, file, FILES]),
    ];
    const good = { sourceUrl: PAGE, name: "Fictional unit", country: "US", subdivision: "US-MA", postalCode: "02139", language: "en-US", timezone: "America/Sao_Paulo" };
    for (const [key, bad, shown] of refused) {
      const rows = [good, { ...good, [key]: bad }, { ...good, [key]: bad }, good, { nested: [{ ...good, [key]: bad }] }];
      const { rows: [row] } = await client.query("select private.catalog_public_json($1::jsonb, $2::text[]) as value", [JSON.stringify(rows), [WITHHELD_KEY]]);
      const safe = { ...good, [key]: shown };
      expect(row.value, `${key} ${bad}`).toEqual([good, safe, safe, good, { nested: [safe] }]);
    }
  }, runnerTimeout(60_000));

  it("answers the document search as before, for a visitor and for a member", async () => {
    const search = "select public.search_union_catalog_documents('fictional agreement',null,null,null,1)::text as value";
    const answers = async () => ({ visitor: await as("anon", search), member: await as("authenticated", search) });
    const now = await answers();
    expect(now).toEqual(await withFormerBody(answers));
    expect(now.member).toContain(WITHHELD);
    expect(now.visitor).toContain("Fictional agreement");
    expect(now.visitor).not.toContain("agreements/2026");
  }, runnerTimeout(60_000));

  it("checks a repeated code and a repeated text once, however many rows carry it", async () => {
    const answer = JSON.stringify({ rows: Array.from({ length: ROWS }, (_, n) => ({
      country: "BR", subdivision: n % 2 ? "BR-SP" : "BR-RJ", language: "pt-BR", sourceUrl: n % 2 ? PAGE : WITHHELD, name: "Fictional unit" })) });
    const judge = () => client.query("select private.catalog_public_json($1::jsonb, $2::text[])", [answer, [WITHHELD_KEY]]);
    const now = await callsDuring(judge);
    expect(now("catalog_subdivision_valid")).toBe(2);
    expect(now("catalog_country_valid")).toBe(1);
    expect(now("catalog_language_valid")).toBe(1);
    // BR, BR-SP, BR-RJ, pt-BR, the unit name and the two links.
    expect(now("catalog_public_text")).toBe(7);
    await withFormerBody(async () => {
      const former = await callsDuring(judge);
      expect(former("catalog_subdivision_valid")).toBe(ROWS);
      expect(former("catalog_public_text")).toBe(ROWS * 2);
    });
  }, runnerTimeout(60_000));

  it("writes a text without a result as null, never as stored, and gives no role the helper", async () => {
    const { rows: [row] } = await client.query(`select private.catalog_public_json_from($1::jsonb, '{}'::jsonb, '{}'::jsonb) as value,
        (select pg_catalog.count(*)::int from unnest(array['anon', 'authenticated', 'service_role']) as r(name)
          where pg_catalog.has_function_privilege(r.name, 'private.catalog_public_json_from(jsonb,jsonb,jsonb)', 'execute')
             or pg_catalog.has_function_privilege(r.name, 'private.catalog_public_json(jsonb,text[])', 'execute')) as allowed`,
      [JSON.stringify({ url: WITHHELD, country: "US", list: [WITHHELD, 1] })]);
    expect(row).toEqual({ value: { url: null, country: null, list: [null, 1] }, allowed: 0 });
  });

  it("runs its rollback and then the migration again", async () => {
    const body = "select pg_catalog.md5(prosrc) as digest from pg_catalog.pg_proc where oid = 'private.catalog_public_json(jsonb,text[])'::regprocedure";
    const digest = async () => (await client.query(body)).rows[0].digest;
    const applied = await digest();
    await withFormerBody(async () => {
      expect(await digest()).toBe("c5184b131866103ba971a76d1ae92151");
      expect((await client.query("select to_regprocedure('private.catalog_public_json_from(jsonb,jsonb,jsonb)') as helper")).rows[0].helper).toBeNull();
      await client.query(forward);
      expect(await digest()).toBe(applied);
    });
  });
});
