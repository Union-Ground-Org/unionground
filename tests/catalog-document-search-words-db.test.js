// @vitest-environment node
// BUG-UNIONGROUND-PUBLIC-DOCUMENT-SEARCH-FAILS-ACROSS-ALL-COUNTRIES-20261224 (#15733).
// The public document search finds the documents that hold the words first and
// runs the title rules only on those, and answers exactly what the former body
// answered: a hidden word still finds nothing. The former body is the one the
// rollback file restores, so this also runs the rollback and puts the migration
// back. Every row is fictional and every write rolls back on the runner-owned
// database.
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
import { addAmericasSnapshot } from "./helpers/union-catalog-americas-fixture.mjs";

const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const forward = inTransaction(loadMigrationSql("catalog_document_search_finds_words_first"));
const inverse = inTransaction(readFileSync(new URL("../supabase/rollback/20261221033400_catalog_document_search_finds_words_first.sql", import.meta.url), "utf8"));
// #15780 replaced this function later: its change comes off first. With no
// withheld address on record its answers are the same.
const laterInverse = inTransaction(readFileSync(new URL("../supabase/rollback/20261221067045_catalog_withheld_source_addresses.sql", import.meta.url), "utf8"));

const SIGNATURE = "public.search_union_catalog_documents(text,text,text,text,integer)";
const HELPER = "private.catalog_document_plain_title(text)";
const FORMER_DIGEST = "c0bd71643cf9233d49569a48ce74d90e";
const ROWS = 900;

// Titles that meet every branch of the title rules, with the word each one hides.
const TITLES = [
  ["Master agreement", null], ["MASTER Agreement 2024-2027", null], ["Side letter example.org/hiddenpath/terms.pdf", "hiddenpath"],
  ["Wage table https%3A%2F%2Fexample.org%2Fhiddenpercent", "hiddenpercent"], ["Overtime memo https&#58;//example.org/hiddenentity", "hiddenentity"],
  ["Benefits &amp;hiddenamp guide", "hiddenamp"], ["Steward Hiddenjamie call 802-555-0147", "hiddenjamie"], ["Write to hiddencasey@example.org", "hiddencasey"],
  ["Write to hiddendana (at) example (dot) org", "hiddendana"], ["Form number 8025550147 hiddendigits", "hiddendigits"], ["Agreement 01/02/2024 to 03/04/2027", null],
  ["https://example.org/forms/\nhiddenline-agreement.pdf", "hiddenline"], ["Joined\twords and con\r\ntract", null], ["See www.hiddensite.example for the agreement", "hiddensite"],
  ["Folder\\hiddenfolder\\agreement", "hiddenfolder"], ["Convenio colectivo de Ñandú y ÁVILA", null], ["ΟΔΟΣ ΣΟΦΟΣ agreement", null], ["İstanbul straße agreement", null],
  ["100% agreement (attached)", null], ["Rates: agreement [final]", null], ["a_b agreement", null], ["Tel: hiddentel 1", null],
];
// [words, kind, country, state, page]
const SEARCHES = [
  ...TITLES.flatMap(([, hidden]) => (hidden ? [[hidden, null, null, null, 1]] : [])),
  ...["agreement", "master agreement", "2024", "2024 2027", "contract", "joinedwords", "words", "de", "ñandú", "ávila colectivo", "σοφος", "ΣΟΦΟΣ", "οδος", "istanbul", "İstanbul",
    "strasse", "straße", "100% agreement", "a_b", "amp", "example", "org", "www", "pdf", "http", "at", "dot", "tel", "fixture", "fixture agreement", "union fixture master",
    "sindicato", "unmatched words here", "agreement unmatched", "one two three four five six seven", "agreement/master", "01 02 2024"].map((words) => [words, null, null, null, 1]),
  ...[2, 3, 7, 20, 40].flatMap((page) => [["agreement", null, null, null, page], ["fixture", null, null, null, page], [null, "contract", null, null, page], [null, "form", "US", null, page]]),
  ["agreement", "contract", null, null, 1], ["agreement", null, "MX", null, 1], ["agreement", null, "US", "MA", 2], ["fixture", "form", "US", "MA", 1],
  [null, "other", null, null, 1], [null, null, "US", "MA", 1], [null, null, "US", "MA", 3], [null, "bylaws", "BR", null, 1],
];

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("the public document search finds the words first (#15733)", () => {
  let client, dir;
  const search = "select public.search_union_catalog_documents($1,$2,$3,$4,$5)::text as value";
  async function within(name, work) {
    await client.query(`savepoint ${name}`);
    try {
      return await work();
    } finally {
      await client.query(`rollback to savepoint ${name}`);
      await client.query(`release savepoint ${name}`);
    }
  }
  const as = (role, values) => within("document_search", async () => {
    const claims = role === "anon" ? { role } : { role, sub: "15644000-0000-4000-8000-000000000002" };
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)]);
    await client.query(`set local role ${role}`);
    return (await client.query(search, values)).rows[0].value;
  });
  const withFormerBody = (work) => within("former_body", async () => {
    await client.query(laterInverse);
    await client.query(inverse);
    return work();
  });
  async function answers() {
    const out = {};
    for (const values of SEARCHES) for (const role of ["anon", "authenticated"]) out[`${role} ${JSON.stringify(values)}`] = await as(role, values);
    return out;
  }

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await client.query("set local track_functions = 'all'");
    dir = mkdtempSync(join(process.env.CI_DB_TEMP_ROOT || tmpdir(), "catalog-document-words-db-"));
    const exclusions = exclusionList();
    const release = readRelease(writeBaseRelease(dir, { label: "20261223-83", mutate: addAmericasSnapshot }).dir);
    await loadRelease({ client, ...release, exclusions });
    expect((await verifyRelease({ client, ...release, exclusions })).problems).toEqual([]);
    await activateRelease({ client, label: release.manifest.label });
    await client.query(`insert into public.union_orgs (id, olms_file_number, name, level, enrichment_status, atlas_manifest_sha, is_fictional)
      values ('fixture-doc-hidden', 990100001, 'Fictional tenant union', 'local', 'enriched', 'fixture', true)`);
    // Unions: most hold "fixture" in their own texts, one is a duplicate, one is retired, one belongs to a fictional organization.
    await client.query(`insert into private.catalog_organizations (catalog_key, union_org_id, name, tier, state, confidence, search_text, country, duplicate_of,
        locale_unknowns, first_release_id, last_release_id, retired_release_id, content_sha256)
      select 'ug-dw' || lpad(n::text, 8, '0'), case when n = 9 then 'fixture-doc-hidden' end,
        case n % 4 when 0 then 'Fixture Union' when 1 then 'fixture union' when 2 then 'Sindicato Fixture ' || n else 'Plain Body ' || n end, 'local',
        case when n % 3 = 0 then 'MA' end, 'official_site', case when n % 5 = 0 then 'master union ΣΟΦΟΣ' else 'words of body ' || n end,
        case when n % 3 = 0 then 'US' else 'MX' end, case when n = 7 then 'ug-dw00000001' end,
        '{"subdivision":"unconfirmed","postal_code":"unconfirmed","language":"unconfirmed","timezone":"unconfirmed"}'::jsonb,
        r.id, r.id, case when n = 8 then r.id end, repeat('0', 64)
        from generate_series(1, 30) as n, private.catalog_releases as r where r.status = 'active'`);
    // Documents: every title many times over, so ties run past a page and are broken by title and key.
    await client.query(`insert into private.catalog_documents (document_key, catalog_key, doc_kind, title, url, url_host, country, locale_unknowns,
        first_release_id, last_release_id, retired_release_id, content_sha256)
      select o.catalog_key || '~' || lpad(to_hex(n), 16, '0'), o.catalog_key, (array['contract', 'form', 'other'])[1 + n % 3], ($1::text[])[1 + (n * 7) % $2::int],
        'https://files.example.org/' || n, 'files.example.org', o.country,
        '{"subdivision":"unconfirmed","postal_code":"unconfirmed","language":"unconfirmed","timezone":"unconfirmed"}'::jsonb,
        r.id, r.id, case when n % 50 = 0 then r.id end, repeat('0', 64)
        from generate_series(1, $3::int) as n
        join private.catalog_organizations as o on o.catalog_key = 'ug-dw' || lpad((1 + (n / 3) % 30)::text, 8, '0')
        cross join private.catalog_releases as r where r.status = 'active'`, [TITLES.map(([title]) => title), TITLES.length, ROWS]);
  }, runnerTimeout(120_000));
  afterAll(async () => {
    if (client) {
      await client.query("rollback");
      await client.end();
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("answers every search exactly as the former body, for a visitor and for a member", async () => {
    const now = await answers();
    expect(now).toEqual(await withFormerBody(answers));
    // The planner may read the word indexes or the tables. Both ways have to find the same words, a Greek final sigma among them.
    await within("by_index", async () => {
      await client.query("set local enable_seqscan = off");
      expect(await answers()).toEqual(now);
    });
    const total = (words) => JSON.parse(now[`anon ${JSON.stringify([words, null, null, null, 1])}`]).total;
    expect(total("agreement")).toBeGreaterThan(200);
    expect(total("fixture")).toBeGreaterThan(200);
    // A link split across lines is still one link, and letters on both sides of a line break are one word.
    expect(total("contract")).toBeGreaterThan(0);
    for (const [title, hidden] of TITLES) if (hidden) expect(total(hidden), title).toBe(0);
    // The state filter has documents to find, and the duplicate, the retired and the fictional union hold live documents that no search shows.
    expect(JSON.parse(now[`anon ${JSON.stringify([null, null, "US", "MA", 1])}`]).total).toBeGreaterThan(20);
    const hiddenUnions = ["ug-dw00000007", "ug-dw00000008", "ug-dw00000009"];
    const { rows } = await client.query(`select catalog_key from private.catalog_documents where retired_release_id is null and catalog_key = any($1)
      group by catalog_key having count(distinct doc_kind) = 3 order by catalog_key`, [hiddenUnions]);
    expect(rows.map((row) => row.catalog_key)).toEqual(hiddenUnions);
    for (const [name, value] of Object.entries(now)) for (const key of hiddenUnions) expect(value.includes(key), `${name} shows ${key}`).toBe(false);
    const shown = [];
    for (let page = 1; page <= 40; page += 1) shown.push(...JSON.parse(await as("authenticated", [null, "contract", null, null, page])).rows.map((row) => row.organization.key));
    expect(shown.length).toBeGreaterThan(200);
    expect(shown.filter((key) => hiddenUnions.includes(key))).toEqual([]);
  }, runnerTimeout(120_000));

  it("puts only titles that hold a searched word, or break a tie on the page, through the title rules", async () => {
    const scrubbed = async () => (await client.query(`select coalesce(sum(calls), 0)::int as n from pg_catalog.pg_stat_xact_user_functions
      where schemaname = 'private' and funcname = 'catalog_scrub_text'`)).rows[0].n;
    const during = async () => {
      const before = await scrubbed();
      await client.query(search, ["unmatched", null, null, null, 1]);
      return (await scrubbed()) - before;
    };
    expect(await during()).toBe(0);
    await withFormerBody(async () => expect(await during()).toBeGreaterThan(200));
  }, runnerTimeout(60_000));

  it("can look a word up in the title index", async () => {
    await within("word_plan", async () => {
      await client.query("set local enable_seqscan = off");
      // The kind index holds the same live rows and could be read whole instead, so it is set aside here.
      await client.query("drop index private.catalog_documents_kind_idx");
      const { rows } = await client.query(`explain select 1 from private.catalog_documents as d where d.retired_release_id is null
        and pg_catalog.translate(d.title, pg_catalog.chr(9) || pg_catalog.chr(13) || pg_catalog.chr(10), '') ilike '%contract%'`);
      expect(rows.map((row) => row["QUERY PLAN"]).join("\n")).toContain("catalog_documents_title_words_idx");
    });
  });

  it("runs its rollback and then the migration again, with the same grants and no role on the helper", async () => {
    const state = async () => (await client.query(`select pg_catalog.md5(p.prosrc) as digest, p.proacl::text as grants, p.prosecdef as definer, p.proconfig as config,
      pg_catalog.to_regprocedure($2)::text as helper, pg_catalog.to_regclass('private.catalog_documents_title_words_idx')::text as words, pg_catalog.to_regclass('private.catalog_documents_kind_idx')::text as kinds
      from pg_catalog.pg_proc as p where p.oid = $1::regprocedure`, [SIGNATURE, HELPER])).rows[0];
    const applied = await within("own_version", async () => {
      await client.query(laterInverse);
      return state();
    });
    expect(applied.config).toEqual(['search_path=""', "plan_cache_mode=force_custom_plan"]);
    const { rows } = await client.query(`select r.name from unnest(array['anon', 'authenticated', 'service_role']) as r(name)
      where pg_catalog.has_function_privilege(r.name, $1, 'execute')`, [HELPER]);
    expect(rows).toEqual([]);
    await withFormerBody(async () => {
      expect(await state()).toEqual({ ...applied, digest: FORMER_DIGEST, config: ['search_path=""'], helper: null, words: null, kinds: null });
      await client.query(forward);
      expect(await state()).toEqual(applied);
    });
  });
});
