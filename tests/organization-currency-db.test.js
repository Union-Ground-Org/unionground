// @vitest-environment node
//
// REQ-UG-MONEY-IS-US-DOLLARS-ONLY-20261122 (#9495): an organization
// bills in its own currency (limits.money.currency). Its dues batches, checkout
// reservations and chapter financial requests take that currency; a row in
// another is refused; the currency cannot change while money in another
// exists, nor while money recorded without a currency exists; the dues
// preview fingerprint carries the currency; and a Stripe settlement passes in
// the reservation's currency.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { releaseLeftOutSwitches } from "./helpers/release-calendar-holds.js";
import { COUNTRY_CURRENCIES, SUPPORTED_CURRENCIES } from "../src/lib/money.js";

const ID = {
  cad: "50909495-0000-4000-8000-000000000c01",
  usd: "50909495-0000-4000-8000-000000000c02",
  jpy: "50909495-0000-4000-8000-000000000c03",
  member: "50909495-0000-4000-8000-000000000c11",
  admin: "50909495-0000-4000-8000-000000000c12",
};
const CHAPTER = { cad: "currency-proof-cad", usd: "currency-proof-usd", jpy: "currency-proof-jpy" };
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("an organization's money is in its own currency on a disposable database", () => {
  let db;
  const subjects = {};

  // Runs work and rolls it back; returns its value or the refusal it met. Each
  // call has its own savepoint name, so a nested call can never act on its
  // caller's savepoint (#11278).
  let savepoints = 0;
  async function rolledBack(work) {
    const name = `organization_currency_${(savepoints += 1)}`;
    await db.query(`savepoint ${name}`);
    try {
      return { value: await work(), code: "", message: "" };
    } catch (error) {
      return { value: null, code: error.code || "?", message: error.message || "" };
    } finally {
      await db.query(`rollback to savepoint ${name}`);
      await db.query(`release savepoint ${name}`);
    }
  }

  async function batch(org, { currency } = {}) {
    const id = randomUUID();
    const { rows: [row] } = await db.query(`
      insert into public.dues_assessment_batches(id,organization_id,title,scope_kind,amount_cents,due_on,eligibility_fingerprint,idempotency_key,created_by${currency ? ",currency" : ""})
      values ($1,$2,'Currency proof dues','organization',1234,current_date + 30,$3,$4,$5${currency ? ",$6" : ""})
      returning id, currency
    `, [id, org, "c".repeat(64), `currency-proof-${id}`, ID.admin, ...(currency ? [currency] : [])]);
    return row;
  }

  async function obligation(org, batchId) {
    const id = randomUUID();
    await db.query(`
      insert into public.dues_obligations(id,organization_id,batch_id,member_subject_id,issued_cents,due_on)
      values ($1,$2,$3,$4,1234,current_date + 30)
    `, [id, org, batchId, subjects[org]]);
    return id;
  }

  async function reservation(org, obligationId, { currency } = {}) {
    const id = randomUUID();
    const session = `cs_currency_${id.slice(0, 8)}`;
    const { rows: [row] } = await db.query(`
      insert into public.dues_checkout_reservations (
        id, organization_id, obligation_id, requested_by, idempotency_key, state, reserved_cents,
        connected_account_id, receipt_description, success_url, cancel_url, request_hash,
        provider_idempotency_key, stripe_idempotency_replay_until, expires_at, stripe_session_id, hosted_checkout_url
        ${currency ? ", checkout_currency" : ""}
      ) values ($1, $2, $3, $4, $5, 'open', 1234, 'acct_currency_proof', 'Dues payment',
        'https://unionground.org/m/dues?payment=success', 'https://unionground.org/m/dues?payment=cancel',
        $6, $7, now() + interval '24 hours', now() + interval '23 hours', $8, 'https://checkout.stripe.com/c/pay/currency-proof'
        ${currency ? ", $9" : ""})
      returning id, checkout_currency
    `, [id, org, obligationId, ID.member, `dues-currency-${id}`, "b".repeat(64), `dues:${randomUUID()}`, session, ...(currency ? [currency] : [])]);
    return { ...row, session };
  }

  async function financialRequest(org, amount, { currency } = {}) {
    const { rows: [row] } = await db.query(`
      insert into private.chapter_financial_requests(organization_id,chapter_id,subject_id,kind,title,description,amount${currency ? ",currency" : ""})
      values ($1,$2,$3,'expense','Currency proof','Supplies',$4${currency ? ",$5" : ""})
      returning amount::text, currency
    `, [org, CHAPTER[Object.keys(ID).find((key) => ID[key] === org)], ID.member, amount, ...(currency ? [currency] : [])]);
    return row;
  }

  async function setCurrency(org, code) {
    await db.query(`
      insert into public.organization_setting_values(organization_id,setting_key,value,updated_by)
      values ($1,'limits.money.currency',to_jsonb($2::text),$3)
      on conflict (organization_id,setting_key) do update set value = excluded.value
    `, [org, code, ID.admin]);
  }

  beforeAll(async () => {
    db = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "organization-currency-proof",
    });
    await db.connect();
    await db.query("begin");
    await releaseLeftOutSwitches(db);
    await db.query("set local statement_timeout = '30s'");
    await db.query("set local lock_timeout = '15s'");
    for (const [user, email] of [[ID.member, "currency-member@example.invalid"], [ID.admin, "currency-admin@example.invalid"]]) {
      await db.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, email]);
    }
    for (const key of ["cad", "usd", "jpy"]) {
      await db.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$3,$4)",
        [ID[key], `currency-proof-${key}`, `Currency proof ${key.toUpperCase()}`, ID.admin]);
      await db.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9495)",
        [CHAPTER[key], ID[key]]);
      subjects[ID[key]] = (await db.query(`
        insert into public.dues_member_subjects(organization_id,user_id) values($1,$2)
        on conflict (organization_id,user_id) do update set user_id = excluded.user_id
        returning id
      `, [ID[key], ID.member])).rows[0].id;
    }
    await setCurrency(ID.cad, "CAD");
    await setCurrency(ID.jpy, "JPY");
  }, 30_000);

  afterAll(async () => {
    await db?.query("rollback").catch(() => {});
    await db?.end();
  });

  it("defines the setting as US dollars by default, member-visible, and open to every supported currency", async () => {
    const { rows: [definition] } = await db.query(
      "select value_kind, default_value, member_visible, allowed_values from public.platform_setting_definitions where key = 'limits.money.currency'",
    );
    expect(definition).toMatchObject({ value_kind: "text", default_value: "USD", member_visible: true });
    // #11327 part 2: every money write names its currency, so the admin write
    // path takes any supported currency (src/lib/money.js SUPPORTED_CURRENCIES).
    expect(definition.allowed_values).toEqual(Object.keys(SUPPORTED_CURRENCIES));
    const valid = async (code) => (await db.query(
      "select private.setting_value_valid('text', to_jsonb($1::text), null, null, $2::text[]) as v", [code, definition.allowed_values],
    )).rows[0].v;
    expect(await valid("USD")).toBe(true);
    expect(await valid("CAD")).toBe(true);
    expect(await valid("JPY")).toBe(true);
    expect(await valid("HUF")).toBe(false);
    const updated = await rolledBack(() => db.query("update public.platform_setting_definitions set default_value = '\"CAD\"' where key = 'limits.money.currency'"));
    expect(updated.code).toBe("23514");
  });

  it("issues a batch in the organization's currency and refuses one in another", async () => {
    expect((await rolledBack(() => batch(ID.cad))).value.currency).toBe("CAD");
    expect((await rolledBack(() => batch(ID.usd))).value.currency).toBe("USD");
    expect((await rolledBack(() => batch(ID.cad, { currency: "CAD" }))).value.currency).toBe("CAD");
    const refused = await rolledBack(() => batch(ID.cad, { currency: "USD" }));
    expect(refused).toMatchObject({ code: "22023", message: "dues currency must be the organization currency" });
    const changed = await rolledBack(async () => {
      const row = await batch(ID.cad);
      await db.query("update public.dues_assessment_batches set currency = 'USD' where id = $1", [row.id]);
    });
    expect(changed).toMatchObject({ code: "22023", message: "dues currency cannot change" });
  });

  it("opens a checkout in the obligation's currency and settles it only in that currency", async () => {
    const result = await rolledBack(async () => {
      const { id: batchId } = await batch(ID.cad);
      const obligationId = await obligation(ID.cad, batchId);
      const open = await reservation(ID.cad, obligationId);
      const wrong = await rolledBack(() => reservation(ID.cad, obligationId, { currency: "usd" }));
      const settleAs = (currency) => rolledBack(async () => (await db.query(
        "select private.dues_settle_stripe_checkout($1, $2, null, 'paid', 1234, $3, 'acct_currency_proof', $1, $1) as value",
        [open.id, open.session, currency],
      )).rows[0].value);
      return { open, wrong, usd: await settleAs("usd"), upper: await settleAs("CAD"), cad: await settleAs("cad") };
    });
    expect(result.code).toBe("");
    const { open, wrong, usd, upper, cad } = result.value;
    expect(open.checkout_currency).toBe("cad");
    expect(wrong).toMatchObject({ code: "22023", message: "dues checkout currency must be the obligation currency" });
    expect(usd).toMatchObject({ code: "42501", message: "dues checkout settlement unavailable" });
    expect(upper).toMatchObject({ code: "22023", message: "invalid Stripe settlement" });
    expect(cad.code).toBe("");
    expect(cad.value).toMatchObject({ idempotent: false });
  });

  it("keeps the currency while money in it exists, and lets an organization without money change it", async () => {
    const guarded = await rolledBack(async () => {
      await batch(ID.cad);
      return {
        toUsd: await rolledBack(() => setCurrency(ID.cad, "USD")),
        reset: await rolledBack(() => db.query("delete from public.organization_setting_values where organization_id = $1 and setting_key = 'limits.money.currency'", [ID.cad])),
        same: await rolledBack(() => setCurrency(ID.cad, "CAD")),
      };
    });
    expect(guarded.value.toUsd).toMatchObject({ code: "55000", message: "organization currency in use" });
    expect(guarded.value.reset).toMatchObject({ code: "55000", message: "organization currency in use" });
    expect(guarded.value.same.code).toBe("");
    const free = await rolledBack(async () => {
      await setCurrency(ID.usd, "EUR");
      return (await batch(ID.usd)).currency;
    });
    expect(free).toMatchObject({ code: "", value: "EUR" });
    const financed = await rolledBack(async () => {
      await financialRequest(ID.usd, "12.50");
      return rolledBack(() => setCurrency(ID.usd, "EUR"));
    });
    expect(financed.value).toMatchObject({ code: "55000", message: "organization currency in use" });
    // A currency row cannot be renamed to another setting, which would reset the currency.
    const renamed = await rolledBack(async () => {
      await batch(ID.cad);
      return rolledBack(() => db.query(
        "update public.organization_setting_values set setting_key = 'limits.casework.ulp_jurisdiction', value = '\"none\"' where organization_id = $1 and setting_key = 'limits.money.currency'",
        [ID.cad],
      ));
    });
    expect(renamed.value).toMatchObject({ code: "55000", message: "organization currency in use" });
  });

  // #11278: money stored without a currency reads in the current one.
  it("keeps the currency while a chapter budget or a payroll snapshot exists", async () => {
    const budgeted = await rolledBack(async () => {
      await db.query(`
        insert into private.chapter_budgets(organization_id,chapter_id,title,period_start,period_end,items)
        values ($1,$2,'Currency proof budget',current_date,current_date + 365,'[{"label":"Supplies","amountCents":1234}]')
      `, [ID.usd, CHAPTER.usd]);
      return { change: await rolledBack(() => setCurrency(ID.usd, "JPY")), same: await rolledBack(() => setCurrency(ID.usd, "USD")) };
    });
    expect(budgeted.value.change).toMatchObject({ code: "55000", message: "organization currency in use" });
    expect(budgeted.value.same.code).toBe("");
    const snapshot = await rolledBack(async () => {
      await db.query(`
        insert into public.organization_timeline_events(organization_id,event_kind,title,effective_on,amount_cents,amount_basis,source_label,source_as_of,created_by,updated_by)
        values ($1,'payroll_snapshot','Currency proof payroll',current_date,10000,'Annual','Payroll export',current_date,$2,$2)
      `, [ID.usd, ID.admin]);
      return rolledBack(() => setCurrency(ID.usd, "JPY"));
    });
    expect(snapshot.value).toMatchObject({ code: "55000", message: "organization currency in use" });
    const leadership = await rolledBack(async () => {
      await db.query(`
        insert into public.organization_timeline_events(organization_id,event_kind,title,effective_on,created_by,updated_by)
        values ($1,'leadership_term','Currency proof term',current_date,$2,$2)
      `, [ID.usd, ID.admin]);
      return rolledBack(() => setCurrency(ID.usd, "JPY"));
    });
    expect(leadership.value.code).toBe("");
  });

  // #11278: a preview made before a currency change no longer matches.
  it("puts the organization's currency in the dues preview fingerprint", async () => {
    const fingerprint = async (org) => (await db.query(
      "select private.dues_fingerprint($1, 'Currency proof dues', null, 'organization', null, 1234, date '2026-12-31') as value",
      [org],
    )).rows[0].value;
    const result = await rolledBack(async () => {
      const before = await fingerprint(ID.usd);
      await setCurrency(ID.usd, "JPY");
      const after = await fingerprint(ID.usd);
      await setCurrency(ID.usd, "USD");
      return { before, after, back: await fingerprint(ID.usd) };
    });
    expect(result.code).toBe("");
    expect(result.value.after).not.toBe(result.value.before);
    expect(result.value.back).toBe(result.value.before);
  });

  // An organization with chapters cannot be deleted (its restrict foreign keys refuse it), so the
  // guard's "organization already gone" branch is a safety only; what matters is that the refusal
  // is never the currency guard's.
  it("leaves an organization delete to its own foreign keys, never the currency guard", async () => {
    const deleted = await rolledBack(async () => {
      const org = randomUUID();
      const chapter = `currency-proof-delete-${org.slice(0, 8)}`;
      await db.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,'Currency proof delete',$3)", [org, chapter, ID.admin]);
      await db.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9496)", [chapter, org]);
      await setCurrency(org, "GBP");
      await db.query(
        "insert into private.chapter_financial_requests(organization_id,chapter_id,subject_id,kind,title,description,amount) values ($1,$2,$3,'expense','Currency proof','Supplies',5)",
        [org, chapter, ID.member],
      );
      await db.query("delete from public.organizations where id = $1", [org]);
    });
    expect(deleted.message).not.toBe("organization currency in use");
    expect(deleted.code).toBe("23503");
  });

  it("records a chapter financial request in the organization's currency, whole yen only", async () => {
    expect((await rolledBack(() => financialRequest(ID.cad, "12.50"))).value).toMatchObject({ currency: "CAD", amount: "12.50" });
    expect((await rolledBack(() => financialRequest(ID.jpy, "1234"))).value).toMatchObject({ currency: "JPY", amount: "1234.00" });
    expect(await rolledBack(() => financialRequest(ID.jpy, "1234.50"))).toMatchObject({ code: "22023", message: "invalid financial request" });
    expect(await rolledBack(() => financialRequest(ID.cad, "12.50", { currency: "USD" }))).toMatchObject({ code: "22023", message: "invalid financial request" });
  });

  // #11327: every money write names the currency its amount was parsed in. A
  // missing currency counts as US dollars (every client before #11327 assumed
  // them), so an old client is refused once the organization bills in another.
  it("refuses a money write in another currency than the organization's", async () => {
    const require = (org, currency) => rolledBack(async () => (await db.query(
      "select private.money_currency_require($1, $2) as v", [org, currency])).rows[0].v);
    expect(await require(ID.usd, null)).toMatchObject({ code: "", value: 2 });
    expect(await require(ID.usd, "usd")).toMatchObject({ code: "", value: 2 });
    expect(await require(ID.usd, "JPY")).toMatchObject({ code: "22023", message: "money currency mismatch" });
    expect(await require(ID.jpy, null)).toMatchObject({ code: "22023", message: "money currency mismatch" });
    expect(await require(ID.jpy, "USD")).toMatchObject({ code: "22023", message: "money currency mismatch" });
    expect(await require(ID.jpy, "JPY")).toMatchObject({ code: "", value: 0 });
    expect(await require(ID.cad, " cad ")).toMatchObject({ code: "", value: 2 });
    // Every money write takes a trailing currency and makes the check.
    for (const signature of [
      "public.preview_dues_assessment_batch(text,text,text,text,integer,date,text,text)",
      "public.issue_dues_assessment_batch(text,text,text,text,integer,date,text,text,text,text)",
      "public.record_dues_manual_payment(uuid,integer,date,text,text,text,text,text,text)",
      "public.apply_dues_credit_event(uuid,text,integer,text,text,text,text)",
      "public.save_organization_timeline_event(text,uuid,text,text,text,text,date,date,bigint,text,text,date,text)",
      "public.import_organization_structure(text,jsonb,boolean,text)",
      "public.save_chapter_budget(uuid,text,uuid,integer,text,date,date,text,jsonb,text)",
      "public.submit_chapter_financial_request(uuid,text,uuid,text,text,text,numeric,text)",
      "public.upsert_pay_scale_step(uuid,text,date,integer,integer,text)",
      "public.import_member_economics_items(jsonb,uuid,text)",
    ]) {
      const { rows: [row] } = await db.query(
        "select pg_get_functiondef(p.oid) as def, pg_get_function_arguments(p.oid) as args from pg_proc p where p.oid = $1::regprocedure", [signature]);
      expect(row.def, signature).toContain("private.money_currency_require(");
      expect(row.args, signature).toMatch(/p_currency text DEFAULT NULL::text$/u);
      const { rows: [grant] } = await db.query("select has_function_privilege('authenticated', $1, 'EXECUTE') as allowed", [signature]);
      expect(grant.allowed, signature).toBe(true);
      // A replayed idempotency key returns its stored row before the currency
      // check, so a retry after a currency change still gets its answer (#11464).
      if (/issue_dues_assessment_batch|record_dues_manual_payment|apply_dues_credit_event/u.test(signature)) {
        const replay = row.def.indexOf("'idempotent', true");
        expect(replay, signature).toBeGreaterThan(0);
        expect(row.def.indexOf("private.money_currency_require("), signature).toBeGreaterThan(replay);
      }
    }
  });

  it("checks a structure import only when its timeline carries an amount, and a whole-yen pay rate passes", async () => {
    // The import's predicate (#11464): a numeric amount matches; a null or missing one does not.
    const carriesAmount = async (payload) => (await db.query(
      "select jsonb_path_exists($1::jsonb, '$.timelineEvents[*] ? (@.amountCents != null || @.secondaryAmountCents != null)') as v",
      [JSON.stringify(payload)])).rows[0].v;
    expect(await carriesAmount({ timelineEvents: [{ amountCents: 100000 }] })).toBe(true);
    expect(await carriesAmount({ timelineEvents: [{ kind: "term" }, { secondaryAmountCents: 5 }] })).toBe(true);
    expect(await carriesAmount({ timelineEvents: [{ amountCents: null }, { kind: "term" }] })).toBe(false);
    expect(await carriesAmount({ chapters: [] })).toBe(false);
    // The pay-step divisor (#11464): ^ is float exponentiation, and the
    // integer cast rounds, so a zero-digit currency's divisor is exactly 100.
    const { rows: [pay] } = await db.query(
      "select (10 ^ (2 - 0))::integer as yen, (10 ^ (2 - 2))::integer as usd, 10000 % (10 ^ (2 - 0))::integer as whole, 10050 % (10 ^ (2 - 0))::integer as part");
    expect(pay).toEqual({ yen: 100, usd: 1, whole: 0, part: 50 });
  });

  // #11327 part 2: an organization's currency
  // starts as its country's and follows a country change until an admin
  // picks another or money is recorded.
  it("starts an organization in its country's currency and moves it with the country until money exists", async () => {
    const mapped = (await db.query(
      "select code, private.country_default_currency(code) as currency from unnest($1::text[]) code",
      [[...Object.keys(COUNTRY_CURRENCIES), "AR", "ZZ", ""]],
    )).rows;
    expect(Object.fromEntries(mapped.map((row) => [row.code, row.currency])))
      .toEqual({ ...COUNTRY_CURRENCIES, AR: "USD", ZZ: "USD", "": "USD" });
    const currencyOf = async (org) => (await db.query("select private.organization_currency($1) as v", [org])).rows[0].v;
    const result = await rolledBack(async () => {
      const org = randomUUID();
      await db.query("insert into public.organizations(id,slug,name,created_by,country) values($1,$2,'Currency proof JP',$3,'JP')",
        [org, `currency-proof-jp-${org.slice(0, 8)}`, ID.admin]);
      const created = await currencyOf(org);
      await db.query("update public.organizations set country = 'CA' where id = $1", [org]);
      const moved = await currencyOf(org);
      await db.query("update public.organizations set country = 'US' where id = $1", [org]);
      const home = await currencyOf(org);
      const stored = (await db.query("select count(*)::int as n from public.organization_setting_values where organization_id = $1 and setting_key = 'limits.money.currency'", [org])).rows[0].n;
      // An admin's own pick stays through a country change.
      await setCurrency(org, "CHF");
      await db.query("update public.organizations set country = 'JP' where id = $1", [org]);
      const picked = await currencyOf(org);
      return { created, moved, home, stored, picked };
    });
    expect(result).toMatchObject({ code: "", value: { created: "JPY", moved: "CAD", home: "USD", stored: 0, picked: "CHF" } });
    // Money recorded in US dollars keeps them; the country still changes.
    const kept = await rolledBack(async () => {
      await batch(ID.usd);
      await db.query("update public.organizations set country = 'JP' where id = $1", [ID.usd]);
      return {
        country: (await db.query("select country from public.organizations where id = $1", [ID.usd])).rows[0].country,
        currency: await currencyOf(ID.usd),
      };
    });
    expect(kept).toMatchObject({ code: "", value: { country: "JP", currency: "USD" } });
  });

  it("lets an admin switch dues off: no new checkout, no staff dues call, no reminder", async () => {
    const { rows: [definition] } = await db.query(
      "select value_kind, default_value, member_visible, organization_editable from public.platform_setting_definitions where key = 'features.dues.enabled'",
    );
    expect(definition).toMatchObject({ value_kind: "boolean", default_value: true, member_visible: true, organization_editable: true });
    const result = await rolledBack(async () => {
      const { id: batchId } = await batch(ID.cad);
      const obligationId = await obligation(ID.cad, batchId);
      await db.query(`
        insert into public.organization_setting_values(organization_id,setting_key,value,updated_by)
        values ($1,'features.dues.enabled','false',$2)
      `, [ID.cad, ID.admin]);
      return { checkout: await rolledBack(() => reservation(ID.cad, obligationId)) };
    });
    expect(result.value.checkout).toMatchObject({ code: "55000", message: "dues are switched off" });
    for (const signature of ["private.dues_require_financial_hat(text)"]) {
      const { rows: [row] } = await db.query("select pg_get_functiondef($1::regprocedure) as def", [signature]);
      expect(row.def).toContain("'features.dues.enabled'");
      expect(row.def).toContain("dues are switched off");
    }
    const { rows: [planner] } = await db.query("select pg_get_functiondef('public.plan_dues_reminder_attempts(integer,date)'::regprocedure) as def");
    expect(planner.def).toContain("private.organization_feature_enabled(obligation.organization_id, 'features.dues.enabled')");
    // A reminder planned before the switch went off is not sent either (#11496).
    const { rows: [dispatch] } = await db.query("select pg_get_functiondef('public.dispatch_dues_reminder_attempt(uuid,integer,integer,text,text)'::regprocedure) as def");
    expect(dispatch.def).toContain("private.organization_feature_enabled(attempt.organization_id, 'features.dues.enabled')");
    expect(dispatch.def).toContain("if delivery_state = 'sent' and recipient is not null then");
  });

  it("refuses every new helper to members and the service role", async () => {
    for (const signature of [
      "private.organization_currency(uuid)", "private.currency_minor_digits(text)", "private.dues_batch_currency()",
      "private.dues_checkout_currency()", "private.chapter_financial_request_currency()", "private.organization_currency_change_guard()",
      "private.money_currency_require(uuid,text)",
    ]) {
      for (const role of ["anon", "authenticated", "service_role"]) {
        const { rows: [row] } = await db.query("select has_function_privilege($1, $2, 'EXECUTE') as allowed", [role, signature]);
        expect(row.allowed, `${role} ${signature}`).toBe(false);
      }
    }
  });
});
