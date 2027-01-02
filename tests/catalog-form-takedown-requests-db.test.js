// @vitest-environment node
// REQ-UNIONGROUND-CATALOG-FORM-TAKEDOWN-REQUESTS-REVIEWED-ON-OPERATIONS-20261223 (#15509).
//
// A request to take a catalog form down, on an owned disposable database,
// inside one rolled-back transaction: it never changes the form; it waits for
// a stepped-up platform operator; each decision is recorded once; the person's
// details reach nobody else and are deleted at their keep-until time.
// Every row below is a fictional fixture.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, loadMigrationSql, stripComments } from "./helpers/migration.js";

const MIGRATION = "catalog_form_takedown_requests";
const SWITCH = "features.public_pages.catalog_fillable_forms_public";
const REPAIRS = "form_takedown_request_repairs";
const TABLE = "private.fillable_form_takedown_requests";
const sql = stripComments(loadMigrationSql(MIGRATION));

describe("catalog form takedown request migration", () => {
  it("creates its table closed to every API role and touches no hold, release time or mail", () => {
    expect(sql).toContain(`revoke all on table ${TABLE} from public, anon, authenticated, service_role;`);
    expect(sql).toContain(`alter table ${TABLE} force row level security;`);
    expect(sql).not.toMatch(/create policy|set_platform_setting_release|net\.http|(member|public)_hold\s*=/);
    expect(sql).not.toMatch(/(update|insert into) private\.catalog_fillable_forms/);
  });

  it("raises fixed messages only, so no error carries what a person typed", () => {
    const submit = sql.slice(sql.indexOf("create function public.submit_catalog_form_takedown_request("), sql.indexOf("create function public.get_operator_catalog_form_takedown_requests("));
    for (const [, rest] of submit.matchAll(/raise exception '[^']*'([^;]*);/g)) expect(rest).toMatch(/^ using errcode = '\w{5}'$/);
    expect(submit).not.toMatch(/raise (notice|log|warning|info)/);
  });

  it.each([MIGRATION, REPAIRS])("has a rollback that refuses while requests are stored (%s)", (name) => {
    const rollback = readFileSync(`supabase/rollback/${findMigrationName(name)}`, "utf8");
    expect(rollback).toContain(`if exists (select 1 from ${TABLE}) then`);
  });

  it("repairs the functions without touching a hold, a release time or a privilege, and names no typed value (#15580)", () => {
    const repairs = stripComments(loadMigrationSql(REPAIRS));
    expect(repairs).not.toMatch(/(member|public)_hold\s*=|release_at\s*=|\bgrant\b|create policy|net\.http|raise (notice|log|warning|info)/);
    for (const [, rest] of repairs.matchAll(/raise exception '[^']*'([^;]*);/g)) expect(rest).toMatch(/^(, expected\.signature)? using errcode = '\w{5}'$/);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("catalog form takedown requests on an owned disposable database", () => {
  let db;
  let form;
  const MEMBER = "15509000-0000-4000-8000-000000000001";
  const UNION = "ug-form155090";
  const EMAIL = "rosa.example@union.example.org";
  const submitCall = "select public.submit_catalog_form_takedown_request($1, $2, $3, $4, $5, $6) as data";
  const read = "select public.get_operator_catalog_form_takedown_requests($1) as data";
  const review = "select public.review_catalog_form_takedown_request($1, $2, $3) as data";
  const one = async (text, params = []) => (await db.query(text, params)).rows[0];

  async function as(role, text, params = [], claims = {}) {
    await db.query("savepoint requests_call");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role, ...claims })]);
      await db.query(`set local role ${role}`);
      const { rows } = await db.query(text, params);
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims', '', true)");
      await db.query("release savepoint requests_call");
      return { data: rows[0]?.data };
    } catch (error) {
      await db.query("rollback to savepoint requests_call");
      await db.query("release savepoint requests_call");
      return { code: error.code, message: error.message, detail: error.detail };
    }
  }
  const visitor = (text, params) => as("anon", text, params);
  const member = (text, params) => as("authenticated", text, params, { sub: MEMBER });
  const submit = (values = {}) => {
    const sent = { form: form.id, reason: "This is our form and it is out of date.", name: "Rosa Example", email: EMAIL, locale: "en", network: "ipv4:192.0.2.10", ...values };
    return as("service_role", submitCall, [sent.form, sent.reason, sent.name, sent.email, sent.locale, sent.network]);
  };
  const stored = async () => (await db.query(`select * from ${TABLE} order by created_at, id`)).rows;
  const formRow = () => one("select to_jsonb(f) as row from private.catalog_fillable_forms as f where f.id = $1", [form.id]);
  const access = async (reader) => (await reader("select public.get_catalog_fillable_form($1) as data", [form.id])).data.state;
  const releasePublicPeriod = (at) => db.query("update public.platform_setting_definitions set release_at = $2::timestamptz where key = $1", [SWITCH, at]);

  async function operator({ granted = true, aal = "aal2" } = {}) {
    const user = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users (id, email) values ($1, $2)", [user.id, `${user.id}@example.invalid`]);
    await db.query("insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())", [randomUUID(), user.id]);
    await db.query("insert into auth.sessions (id, user_id, aal, created_at, updated_at) values ($1, $2, $3, now(), now())", [user.session, user.id, aal]);
    if (granted) await db.query("insert into private.compass_platform_operators (user_id, granted_note) values ($1, 'catalog form takedown request proof')", [user.id]);
    return { id: user.id, run: (text, params) => as("authenticated", text, params, { sub: user.id, session_id: user.session, aal }) };
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "catalog-form-takedown-requests-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("update private.catalog_releases set status = 'retired' where status = 'active'");
    form = await one(`with release as (
        insert into private.catalog_releases (label, status, schema_version, filter_version, source_sha256, artifact_sha256, source_built_at, counts, activated_at, verified_at)
        values ('20991231-97', 'active', 'union-catalog-release/1', 'privacy-filter/1', repeat('a', 64), repeat('b', 64), now(), '{}', now(), now()) returning id
      ), organization as (
        insert into private.catalog_organizations (catalog_key, name, tier, confidence, search_text, first_release_id, last_release_id, content_sha256)
        select $1, 'Fictional Harbor Workers Local 15509', 'local', 'official_site', 'fictional harbor workers local 15509', id, id, repeat('c', 64) from release returning catalog_key
      ), record as (
        select jsonb_build_object('provenance_id', 'prov-' || repeat('d', 64), 'source', jsonb_build_object('url', 'https://forms.example.org/', 'publisher', 'Fictional publisher'),
          'retrieved_at', '2026-12-23T05:00:00Z', 'content_sha256', repeat('e', 64), 'capture', jsonb_build_object('method', 'computed'), 'as_of', '2026-12-23',
          'review', jsonb_build_object('status', 'unreviewed')) as provenance
      ), package as (
        insert into private.catalog_fillable_form_packages (label, package_sha256, steward_receipt, form_count, total_bytes, status, activated_at, provenance)
        select 'fixture-15509', repeat('f', 64), 'fixture receipt', 1, 1, 'active', now(), provenance from record returning id
      )
      insert into private.catalog_fillable_forms (package_id, form_ref, catalog_key, title, issuer_kind, source_url, source_sha256, page_sha256,
        page_bytes, page_count, field_count, build_method, review_result, rights_basis, member_hold, public_hold, public_decision, provenance)
      select package.id, 'fixture-15509', organization.catalog_key, 'Fictional grievance form', 'union', 'https://forms.example.org/15509.pdf', repeat('1', 64), repeat('2', 64),
        1000, 1, 5, 'pdf_fields', 'reviewed', 'r1', null, null, 'OWNER-DECISION-00000000-0000-test', record.provenance from package, organization, record returning id::text`, [UNION]);
    await releasePublicPeriod("2000-01-01");
  });
  afterAll(async () => {
    await db?.query("rollback").catch(() => undefined);
    await db?.end();
  });
  beforeEach(() => db.query("savepoint requests_case"));
  afterEach(async () => {
    await db.query("rollback to savepoint requests_case");
    await db.query("release savepoint requests_case");
  });

  it("stores a request and leaves the form exactly as it was, open to members and the public", async () => {
    const before = await formRow();
    expect((await submit({ reason: "  First line\r\nSecond line \n", email: ` ${EMAIL.toUpperCase()} `, name: " Rosa Example " })).data).toEqual({ state: "received" });
    expect(await formRow()).toEqual(before);
    expect([await access(visitor), await access(member)]).toEqual(["open", "open"]);
    const [row] = await stored();
    expect(row).toMatchObject({
      form_id: form.id, requester_name: "Rosa Example", requester_email: EMAIL, reason: "First line\nSecond line", later_reasons: [], later_not_kept: 0,
      locale: "en", sent_count: 1, outcome: null, reviewed_at: null, contact_deleted_at: null,
    });
    expect(row.contact_keep_until - row.created_at).toBeGreaterThan(364 * 86_400_000);
    expect((await one("select count(*)::integer as n from private.fillable_form_takedowns")).n).toBe(0);
  });

  it("joins a repeat from the same address to the waiting request, keeps the first words, and answers alike", async () => {
    const first = await submit();
    const again = await submit({ name: "Someone Else", reason: "Please hurry.", email: EMAIL.toUpperCase(), network: "ipv4:192.0.2.11" });
    expect(again).toEqual(first);
    expect(await stored()).toMatchObject([{ requester_name: "Rosa Example", reason: "This is our form and it is out of date.", later_reasons: [{ text: "Please hurry." }], sent_count: 2 }]);
    expect((await submit({ email: "other@union.example.org" })).data).toEqual({ state: "received" });
    expect(await stored()).toHaveLength(2);
    // Once decided, a new request from the same address is a new one to review.
    const { run } = await operator();
    const { id } = (await stored()).find((row) => row.requester_email === EMAIL);
    await run(review, [id, "no_change", "Kept"]);
    await submit();
    expect(await stored()).toHaveLength(3);
  });

  it("keeps every added message with its time, adds none twice, and says how many past 20 were not kept (#15580)", async () => {
    const say = (reason, n = 0) => submit({ reason, network: `ipv4:192.0.2.${20 + n}` });
    for (const reason of ["First", "Page 2 has the wrong deadline.", "Any news?", "First", "Page 2 has the wrong deadline."]) expect((await say(reason)).data).toEqual({ state: "received" });
    const [row] = await stored();
    expect(row).toMatchObject({ reason: "First", sent_count: 5, later_not_kept: 0 });
    expect(row.later_reasons.map(({ text }) => text)).toEqual(["Page 2 has the wrong deadline.", "Any news?"]);
    expect(row.later_reasons.every(({ sentAt }) => Number.isFinite(Date.parse(sentAt)))).toBe(true);
    for (let n = 3; n <= 23; n += 1) await say(`Message ${n}`, n);
    const { run } = await operator();
    const [shown] = (await run(read, [false])).data.requests;
    expect(shown.laterReasons).toHaveLength(20);
    expect(shown.laterReasons[0].text).toBe("Page 2 has the wrong deadline.");
    expect(shown).toMatchObject({ laterNotKept: 3, sentCount: 26 });
    // One of the kept messages sent again is not a lost one.
    await say("Any news?", 24);
    expect(await stored()).toMatchObject([{ later_not_kept: 3, sent_count: 27 }]);
  });

  it("never joins a waiting request past its keep-until time, so a new one is seen (#15580)", async () => {
    await submit({ reason: "Last year" });
    await db.query(`update ${TABLE} set created_at = now() - interval '364 days', contact_keep_until = now() - interval '1 second'`);
    expect((await submit({ reason: "This year" })).data).toEqual({ state: "received" });
    const rows = await stored();
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.contact_deleted_at !== null)).toMatchObject({ requester_email: null, reason: null, locale: null });
    const { run } = await operator();
    expect((await run(read, [false])).data.requests.map((row) => row.reason)).toEqual([null, "This year"]);
    // Another person's expired request for the form is left to the daily deletion.
    await submit({ email: "other@union.example.org" });
    await db.query(`update ${TABLE} set created_at = now() - interval '364 days', contact_keep_until = now() - interval '1 second' where requester_email ~ '^other'`);
    await submit({ reason: "And again" });
    expect((await stored()).filter((row) => row.requester_email === "other@union.example.org")).toHaveLength(1);
  });

  it("calls a form that is only not live now unavailable, lists it, and can still take it down for good (#15580)", async () => {
    await submit();
    const { run } = await operator();
    const release = (await one("select first_release_id as id from private.catalog_organizations where catalog_key = $1", [UNION])).id;
    const live = (value) => db.query("update private.catalog_organizations set retired_release_id = $2 where catalog_key = $1", [UNION, value ? null : release]);
    const listed = async () => (await run("select public.get_operator_catalog_fillable_forms('15509') as data")).data;
    expect(await listed()).toMatchObject({ offered: 1, publicCleared: 1, matched: 1, forms: [{ id: form.id, offeredNow: true }] });
    await live(false);
    expect(await access(member)).toBe("not_found");
    expect((await run(read, [false])).data.requests).toMatchObject([{ formState: "unavailable" }]);
    expect(await listed()).toMatchObject({ offered: 0, publicCleared: 0, matched: 1, forms: [{ id: form.id, offeredNow: false }] });
    const [{ id }] = await stored();
    expect((await run(review, [id, "taken_down", "Asked by the union"])).data).toMatchObject({ recorded: true, formChanged: true });
    expect((await run(read, [true])).data.requests).toMatchObject([{ formState: "down" }]);
    expect(await listed()).toMatchObject({ matched: 0, forms: [] });
    // The union is live again: the form stays down.
    await live(true);
    expect([await access(visitor), await access(member)]).toEqual(["not_found", "not_found"]);
  });

  it("treats a form of a revoked package the same way: unavailable, listed and still able to come down (#15580)", async () => {
    await submit();
    const { run } = await operator();
    await db.query("update private.catalog_fillable_form_packages set status = 'revoked' where label = 'fixture-15509'");
    const listed = async () => (await run("select public.get_operator_catalog_fillable_forms('15509') as data")).data;
    const [request] = (await run(read, [false])).data.requests;
    expect(request.formState).toBe("unavailable");
    expect(await listed()).toMatchObject({ offered: 0, matched: 1, forms: [{ id: form.id, offeredNow: false }] });
    // A package that was never activated was never offered, so it is not listed.
    await db.query("update private.catalog_fillable_form_packages set status = 'staged' where label = 'fixture-15509'");
    expect(await listed()).toMatchObject({ matched: 0, forms: [] });
    await db.query("update private.catalog_fillable_form_packages set status = 'revoked' where label = 'fixture-15509'");
    expect((await run(review, [request.id, "taken_down", "Asked by the union"])).data).toMatchObject({ recorded: true, formChanged: true });
    expect((await run(read, [true])).data.requests).toMatchObject([{ formState: "down" }]);
  });

  it("limits requests to ten an hour per network address, whose digest alone is kept", async () => {
    for (let n = 0; n < 10; n += 1) expect((await submit({ email: `person${n}@union.example.org` })).data.state).toBe("received");
    expect((await submit({ email: "eleventh@union.example.org" })).data).toEqual({ state: "limited" });
    expect((await submit({ network: "ipv4:192.0.2.12" })).data.state).toBe("received");
    expect(await stored()).toHaveLength(11);
    const { rows } = await db.query("select * from private.auth_attempt_throttle where scope = 'catalog-form-takedown'");
    expect(rows).toHaveLength(2);
    expect(JSON.stringify([rows, await stored()])).not.toContain("192.0.2");
  });

  it("answers not_found for a form nobody can open here", async () => {
    expect((await submit({ form: randomUUID() })).data).toEqual({ state: "not_found" });
    await db.query("update private.catalog_fillable_forms set public_hold = 'held', public_decision = null, member_hold = 'held' where id = $1", [form.id]);
    expect((await submit()).data).toEqual({ state: "not_found" });
    expect(await stored()).toEqual([]);
  });

  it("refuses a request with a missing or malformed part, naming no value, and every caller but the server", async () => {
    const wrong = [
      { reason: "" }, { reason: " \n " }, { reason: null }, { reason: "x".repeat(1001) }, { reason: "a\u0001b" },
      { name: null }, { name: " A " }, { name: "x".repeat(121) }, { name: "A\nB" },
      { email: null }, { email: "nobody" }, { email: "a b@example.org" }, { email: `${"x".repeat(250)}@example.org` },
      { locale: "xx" }, { locale: null }, { network: "192.0.2.10" }, { network: null }, { form: null },
    ];
    for (const values of wrong) expect(await submit(values), JSON.stringify(values)).toMatchObject({ code: "22023", message: "invalid takedown request", detail: undefined });
    expect(await stored()).toEqual([]);
    const params = [form.id, "Reason", "Rosa Example", EMAIL, "en", "unknown"];
    expect((await visitor(submitCall, params)).code).toBe("42501");
    expect((await member(submitCall, params)).code).toBe("42501");
  });

  it("shows waiting requests to a stepped-up operator only, longest wait first, with a count", async () => {
    await submit();
    await submit({ email: "later@union.example.org", name: "Ben Example" });
    await db.query(`update ${TABLE} set created_at = now() - interval '2 days', contact_keep_until = now() + interval '300 days' where requester_name = 'Rosa Example'`);
    const { run } = await operator();
    const answer = (await run(read, [false])).data;
    expect(answer).toMatchObject({ waiting: 2, reviewed: 0 });
    expect(answer.requests.map((row) => row.name)).toEqual(["Rosa Example", "Ben Example"]);
    expect(answer.requests[0]).toMatchObject({
      formId: form.id, title: "Fictional grievance form", organizationName: "Fictional Harbor Workers Local 15509", formState: "public",
      email: EMAIL, reason: "This is our form and it is out of date.", laterReasons: [], laterNotKept: 0, sentCount: 1, locale: "en", outcome: null,
    });
    expect((await run(read, [true])).data).toMatchObject({ waiting: 2, reviewed: 0, requests: [] });
    expect((await run(read, [null])).code).toBe("22023");

    const id = answer.requests[0].id;
    const others = [(await operator({ granted: false })).run, (await operator({ aal: "aal1" })).run, visitor, member, (text, params) => as("service_role", text, params)];
    for (const caller of others) {
      expect((await caller(read, [false])).code).toBe("42501");
      expect((await caller(review, [id, "no_change", "x"])).code).toBe("42501");
      expect((await caller(`select count(*) as data from ${TABLE}`)).code).toBe("42501");
    }
    // No other read of the form carries the request or who sent it.
    for (const caller of [visitor, member, run]) {
      const seen = [
        (await caller("select public.get_catalog_fillable_form($1) as data", [form.id])).data,
        (await caller("select public.list_catalog_fillable_forms($1) as data", [UNION])).data,
        (await caller("select public.search_union_catalog_documents('harbor', null, null, null, 1) as data")).data,
      ];
      expect(JSON.stringify(seen)).not.toMatch(/Rosa|union\.example\.org|out of date/);
    }
  });

  it("closes a request without a change, once, and starts the 90 days", async () => {
    await submit();
    const { id: operatorId, run } = await operator();
    const [{ id }] = await stored();
    const before = await formRow();
    expect((await run(review, [id, "no_change", " It is the current form "])).data).toEqual({ id, outcome: "no_change", recorded: true, formChanged: false });
    expect(await formRow()).toEqual(before);
    const [row] = await stored();
    expect(row).toMatchObject({ outcome: "no_change", outcome_note: "It is the current form", reviewed_by: operatorId, takedown_id: null });
    expect(row.contact_keep_until - row.reviewed_at).toBe(90 * 86_400_000);
    // A second decision, from another window, changes nothing.
    expect((await run(review, [id, "taken_down", "Changed my mind"])).data).toEqual({ id, outcome: "no_change", recorded: false, formChanged: false });
    expect(await formRow()).toEqual(before);
    expect((await run(read, [true])).data).toMatchObject({ waiting: 0, reviewed: 1, requests: [{ id, outcome: "no_change", outcomeNote: "It is the current form", name: "Rosa Example" }] });
  });

  it("stops public access, then takes the form down, through the existing takedown and in one step with the decision", async () => {
    await submit();
    await submit({ email: "second@union.example.org" });
    const { run } = await operator();
    const [first, second] = await stored();
    expect((await run(review, [first.id, "stopped_public", "Asked by the union"])).data).toMatchObject({ recorded: true, formChanged: true });
    expect([await access(visitor), await access(member)]).toEqual(["account_required", "open"]);
    expect((await run(read, [false])).data).toMatchObject({ waiting: 1, requests: [{ id: second.id, formState: "members" }] });
    expect((await run(review, [second.id, "taken_down", "Asked again"])).data).toMatchObject({ recorded: true, formChanged: true });
    expect([await access(visitor), await access(member)]).toEqual(["not_found", "not_found"]);
    const { rows } = await db.query(
      `select r.outcome, t.scope, t.reason from ${TABLE} as r join private.fillable_form_takedowns as t on t.id = r.takedown_id and t.form_id = r.form_id order by t.id`);
    expect(rows).toEqual([{ outcome: "stopped_public", scope: "public", reason: "Asked by the union" }, { outcome: "taken_down", scope: "everyone", reason: "Asked again" }]);
  });

  it("records the decision without a second takedown when the form is already down", async () => {
    await submit();
    const { run } = await operator();
    await run("select public.take_down_catalog_fillable_form($1, 'everyone', 'Wrong form') as data", [form.id]);
    const waiting = (await run(read, [false])).data.requests;
    expect(waiting).toMatchObject([{ formState: "down" }]);
    expect((await run(review, [waiting[0].id, "taken_down", "Already done"])).data).toMatchObject({ recorded: true, formChanged: false });
    expect((await one("select count(*)::integer as n from private.fillable_form_takedowns where form_id = $1", [form.id])).n).toBe(1);
    expect((await stored())[0].takedown_id).toBeNull();
  });

  it("refuses a malformed decision and an unknown request", async () => {
    await submit();
    const { run } = await operator();
    const [{ id }] = await stored();
    for (const [outcome, note] of [["public", "x"], [null, "x"], ["no_change", " "], ["no_change", null], ["no_change", "a\nb"], ["no_change", "x".repeat(201)]]) {
      expect((await run(review, [id, outcome, note])).code).toBe("22023");
    }
    expect((await run(review, [randomUUID(), "no_change", "x"])).code).toBe("P0002");
    expect((await stored())[0].outcome).toBeNull();
  });

  it("deletes the person's details at the keep-until time, waiting or reviewed, and keeps the decision", async () => {
    await submit({ email: "waiting@union.example.org" });
    await submit({ email: "decided@union.example.org" });
    await submit({ email: "kept@union.example.org" });
    await submit({ email: "decided@union.example.org", reason: "More words" });
    const { run } = await operator();
    const decided = (await stored()).find((row) => row.requester_email.startsWith("decided"));
    await run(review, [decided.id, "no_change", "Kept as it is"]);
    const purge = async () => (await one("select private.purge_expired_form_takedown_contacts() as n")).n;
    expect(await purge()).toBe(0);
    await db.query(`update ${TABLE} set created_at = now() - interval '364 days', contact_keep_until = now() - interval '1 second' where requester_email !~ '^kept'`);
    // Past the time nothing is returned, even before the deletion has run.
    for (const reviewed of [true, false]) {
      const answer = (await run(read, [reviewed])).data;
      expect(JSON.stringify(answer)).not.toMatch(/waiting@|decided@|More words/);
      expect(answer.requests[0]).toMatchObject({ name: null, email: null, reason: null, laterReasons: [], laterNotKept: null, locale: null, sentCount: null, contactKeepUntil: null });
    }
    expect(await purge()).toBe(2);
    expect(await purge()).toBe(0);
    const rows = await stored();
    expect(rows.filter((row) => row.contact_deleted_at !== null)).toHaveLength(2);
    expect(rows.find((row) => row.id === decided.id)).toMatchObject({
      form_id: form.id, requester_name: null, requester_email: null, reason: null, later_reasons: [], later_not_kept: 0, locale: null, sent_count: null, outcome: "no_change", outcome_note: "Kept as it is",
    });
    expect(rows.find((row) => row.contact_deleted_at === null)).toMatchObject({ requester_email: "kept@union.example.org" });
    expect((await run(read, [false])).data).toMatchObject({ waiting: 2 });
  });

  it("runs that deletion daily on the organization retention job, beside its other work", async () => {
    if (!(await one("select to_regnamespace('cron') is not null as present")).present) return;
    const job = await one("select command, active from cron.job where jobname = 'union-ground-organization-retention'");
    expect(job.active).toBe(true);
    expect(job.command).toContain("select private.purge_expired_form_takedown_contacts();");
    expect(job.command).toContain("private.run_due_organization_retention_jobs(25)");
    expect(job.command).toContain("select private.expire_admin_approval_requests(null::uuid);");
  });

  it("gives no API role the table or the deletion", async () => {
    const { rows } = await db.query(
      `select r.role, p.privilege from unnest(array['anon', 'authenticated', 'service_role']) as r(role)
        cross join unnest(array['select', 'insert', 'update', 'delete']) as p(privilege)
        where has_table_privilege(r.role, $1, p.privilege)
       union all select r.role, 'execute' from unnest(array['anon', 'authenticated', 'service_role']) as r(role)
        where has_function_privilege(r.role, 'private.purge_expired_form_takedown_contacts()', 'execute')`, [TABLE]);
    expect(rows).toEqual([]);
  });
});
