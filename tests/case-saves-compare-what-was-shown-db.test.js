// @vitest-environment node
//
// #16618 (BUG-UNIONGROUND-GRIEVANCE-CLOSES-WITH-NOBODY-TOLD-20261228): a settlement, a
// restriction, the Grievance coordinator and a deadline's status are saved over what the
// page showed, never over something newer. #16752: a bid round keeps the words its key was
// first sent with (*_case_saves_compare_what_the_page_showed.sql).
//
// Offline half: the shape of the file. Live half (disposable loopback only): each save with
// an older and the shown value, the same content again, "none" shown and one there, a person
// who may not save, the first form as it was, two people at one moment, and the undo.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadModule, parsePlPgSQL } from "libpg-query";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { helperFirst, parseFunctions } from "../scripts/account-case-graph-inventory.mjs";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const FRAGMENT = "case_saves_compare_what_the_page_showed";
const NAME = findMigrationName(FRAGMENT);
const sql = loadMigrationSql(FRAGMENT);
const undoSql = readFileSync(new URL(`../supabase/rollback/${NAME}`, import.meta.url), "utf8");
const inTransaction = (text) => text.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const FORMS = [
  "public.save_case_settlement(uuid,timestamptz,date,text[],bigint,bigint,text,uuid)",
  "public.casework_set_restriction(uuid,boolean,text,timestamptz)",
  "public.assign_member_case(uuid,uuid,uuid,uuid,uuid)",
  "public.casework_set_deadline_status(uuid,text,text,timestamptz)",
];
const BID = "public.save_chapter_bid_window(uuid,text,text,timestamptz,timestamptz,text,uuid)";
const UNCHANGED = "00000000-0000-0000-0000-000000000000";

describe("case saves over what the page showed (offline)", () => {
  it("passes the hosted transaction parser, both ways", () => {
    expect(sourceTransactionProblem(sql)).toBeNull();
    expect(sourceTransactionProblem(undoSql)).toBeNull();
  });

  it("takes the case lock before anything else in every function", () => {
    const functions = [...parseFunctions(sql), ...parseFunctions(undoSql)];
    expect(functions).toHaveLength(6);
    expect(functions.filter(({ source }) => !helperFirst(source)).map(({ name }) => name)).toEqual([]);
  });

  // An `if` ends its condition at the first `then` outside parentheses, so a bare `case` in
  // one breaks the file only when a database compiles it. The parser knows no table, so a
  // field set on a row variable is left out here.
  it("is PL/pgSQL that compiles, in every function", async () => {
    await loadModule();
    const functions = [...sql.matchAll(/^create (?:or replace )?function [^]*?\n\$function\$;$/gmu), ...undoSql.matchAll(/^create (?:or replace )?function [^]*?\n\$function\$;$/gmu)].map(([text]) => text);
    expect(functions).toHaveLength(6);
    for (const text of functions) await expect(parsePlPgSQL(text.replace(/^ *stored\.\w+ := null;$/gmu, "")), text.slice(0, 70)).resolves.toBeTruthy();
    await expect(parsePlPgSQL("create function x() returns void language plpgsql as $f$ begin if case when true then true else false end then return; end if; end; $f$;")).rejects.toThrow(/end of input/);
  });

  it("opens each new form to signed-in people only, and drops exactly these in the undo", () => {
    for (const form of FORMS) {
      expect(sql).toContain(`revoke all on function ${form} from public, anon, authenticated, service_role;\ngrant execute on function ${form} to authenticated;`);
      expect(undoSql).toContain(`drop function ${form};`);
    }
    expect(undoSql.match(/^drop function/gmu)).toHaveLength(FORMS.length);
  });

  it("names what changed in each refusal, and nothing about it", () => {
    const refusals = [...sql.matchAll(/raise exception '([^']+)' using errcode = 'PT409', detail = '([^']+)'/gu)].map(([, message, detail]) => [detail, message]);
    expect(refusals).toEqual([
      ["case_settlement_changed", "settlement changed"], ["case_restriction_changed", "restriction changed"],
      ["case_coordinator_changed", "coordinator assignment changed"], ["case_deadline_changed", "deadline changed"],
    ]);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const connect = async (name) => {
  const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
  await db.connect();
  return db;
};
const claims = (user) => JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" });
const changed = (detail, message) => ({ ok: false, code: "PT409", detail, message });

async function person(c, w, name, roles = [], { chapter = w.home, wholeUnion = true } = {}) {
  const user = { id: randomUUID(), session: randomUUID(), name: `Fictional ${name}` };
  await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
  await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, user.id]);
  await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
  await c.query("update public.member_profiles set chapter_id=$2, full_name=$3, language='en' where id=$1", [user.id, chapter, user.name]);
  for (const role of roles) {
    await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
    await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
    if (role === "steward") await c.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'steward',$3)", [user.id, w.home, w.unit]);
    if (role === "coordinator" && wholeUnion) await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'coordinator',$2)", [w.org, user.id]);
  }
  await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
  await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
  return user;
}

// One settled case with its Steward and coordinator, and one open deadline.
async function world(c) {
  const suffix = randomUUID().slice(0, 8);
  const w = { org: randomUUID(), home: `shown-${suffix}`, away: `shown-away-${suffix}`, caseId: randomUUID() };
  await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional union ' || $2)", [w.org, w.home]);
  for (const [chapter, order] of [[w.home, 98731], [w.away, 98732]]) {
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,$3)", [chapter, w.org, order]);
  }
  w.unit = (await c.query("select id from private.chapter_units where chapter_id=$1 and is_default", [w.home])).rows[0].id;
  w.coordinator = await person(c, w, "Coordinator", ["coordinator"]);
  w.coordinator2 = await person(c, w, "Second Coordinator", ["coordinator"]);
  w.steward = await person(c, w, "Steward", ["steward"]);
  w.steward2 = await person(c, w, "Second Steward", ["steward"]);
  w.stranger = await person(c, w, "Coordinator elsewhere", ["coordinator"], { chapter: w.away, wholeUnion: false });
  w.member = await person(c, w, "Member");
  await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,status,
      steward_user_id,coordinator_user_id,steward_name,coordinator_name,created_at,updated_at)
    values ($1,$2,$3,'Shift swap refused','other',$4,$5,'Step 1','active',$6,$7,$8,$9,now()-interval '2 days',now()-interval '1 day')`,
  [w.caseId, w.member.id, `SHOWN-${suffix}`, w.org, w.home, w.steward.id, w.coordinator.id, w.steward.name, w.coordinator.name]);
  await c.query("insert into public.member_case_outcomes(case_id,user_id,outcome,summary,recorded_by) values ($1,$2,'settled','Settled at step 2.',$3)", [w.caseId, w.member.id, w.coordinator.id]);
  w.deadline = await deadline(c, w);
  return w;
}
async function deadline(c, w, { status = "active", due = "10 days", kind = "appeal" } = {}) {
  return (await c.query(`insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,status,created_by,created_at,updated_at)
    values ($1,$2,$3,$4,'Fictional appeal',now()+$5::interval,$6,$7,now()-interval '2 days',now()-interval '1 day') returning id`,
  [w.caseId, w.org, w.home, kind, due, status, w.steward.id])).rows[0].id;
}

const SETTLED = { day: "2026-01-05", types: ["back_pay", "reinstatement"], backPay: 420000, other: null, terms: "Reinstated with back pay, warning removed.", file: null };
const settle = (caseId, shown, fields = {}) => {
  const f = { ...SETTLED, ...fields };
  return ["select public.save_case_settlement($1::uuid,$2::timestamptz,$3::date,$4::text[],$5::bigint,$6::bigint,$7::text,$8::uuid) as r", [caseId, shown, f.day, f.types, f.backPay, f.other, f.terms, f.file]];
};
const restrict = (caseId, restricted, reason, shown) => ["select to_jsonb(r) as r from public.casework_set_restriction($1::uuid,$2::boolean,$3::text,$4::timestamptz) r", [caseId, restricted, reason, shown]];
const assign = (caseId, stewardId, coordinatorId, shownSteward, shownCoordinator) => ["select public.assign_member_case($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid) as r", [caseId, stewardId, coordinatorId, shownSteward, shownCoordinator]];
const mark = (id, status, shown) => ["select to_jsonb(r) as r from public.casework_set_deadline_status($1::uuid,$2::text,$3::text,$4::timestamptz) r", [id, status, shown.status, shown.due]];

live("case saves over what the page showed, on a disposable database", () => {
  let c;
  let w;
  beforeAll(async () => { c = await connect("case-saves-shown-proof"); });
  afterAll(async () => { await c?.end(); });
  beforeEach(async () => { await c.query("begin"); w = await world(c); });
  afterEach(async () => { await c.query("rollback"); });

  const q = async (text, values = []) => (await c.query(text, values)).rows;
  async function call(user, [text, values]) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [claims(user)]);
      await c.query("set local role authenticated");
      const [row] = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, value: row?.r };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, detail: error.detail, message: error.message };
    }
  }
  const ok = async (user, save) => { const said = await call(user, save); expect(said, JSON.stringify(said)).toMatchObject({ ok: true }); return said.value; };
  // Everything a save of this case may write.
  const written = async () => (await q(`select jsonb_build_object(
    'case', (select to_jsonb(x) from public.member_cases x where x.id=$1),
    'settlement', (select to_jsonb(x) from private.case_settlements x where x.case_id=$1),
    'deadlines', (select jsonb_agg(to_jsonb(x) order by x.id) from public.casework_deadlines x where x.case_id=$1),
    'audit', (select count(*) from public.coordinator_case_audit x where x.case_id=$1),
    'events', (select count(*) from public.casework_audit_events x where x.case_id=$1),
    'assignments', (select count(*) from public.member_case_assignment_audit x where x.case_id=$1),
    'notices', (select count(*) from public.member_notifications x where x.user_id=any($2))) as r`,
  [w.caseId, [w.member, w.steward, w.steward2, w.coordinator, w.coordinator2].map(({ id }) => id)]))[0].r;
  // The answer of a save that must leave everything as it was.
  const writesNothing = async (user, save) => {
    const before = await written();
    const said = await call(user, save);
    expect(await written()).toEqual(before);
    return said;
  };
  const refused = async (user, save, answer) => expect(await writesNothing(user, save)).toEqual(answer);

  describe("a settlement", () => {
    const SAID = changed("case_settlement_changed", "settlement changed");
    // One test is one transaction with one time: what was saved before is made older.
    const version = async (age = "1 minute") => {
      await c.query("update private.case_settlements set updated_at = updated_at - $2::interval where case_id=$1", [w.caseId, age]);
      return (await q("select updated_at::text as v from private.case_settlements where case_id=$1", [w.caseId]))[0].v;
    };

    it("is recorded when none was shown and none is there, and refused when a colleague recorded one", async () => {
      expect(await ok(w.steward, settle(w.caseId, null))).toMatchObject({ terms: SETTLED.terms, backPayCents: 420000 });
      await version();
      await refused(w.coordinator, settle(w.caseId, null, { terms: "Reinstated.", backPay: 400000 }), SAID);
    });

    it("replaces the one that was shown, and never a newer one", async () => {
      await ok(w.steward, settle(w.caseId, null));
      const first = await version("2 minutes");
      await ok(w.steward, settle(w.caseId, first, { terms: "Reinstated, and the schedule rule is rewritten." }));
      const second = await version();
      expect(second).not.toBe(first);
      await refused(w.coordinator, settle(w.caseId, first, { terms: "Reinstated." }), SAID);
      expect(await ok(w.coordinator, settle(w.caseId, second, { terms: "Reinstated." }))).toMatchObject({ terms: "Reinstated." });
    });

    it("answers the same six values as saved, whatever was shown, and writes nothing again", async () => {
      const saved = await ok(w.steward, settle(w.caseId, null));
      const shown = await version();
      for (const old of [null, shown, "2026-01-01T00:00:00Z"]) {
        const said = await writesNothing(w.coordinator, settle(w.caseId, old, { terms: `  ${SETTLED.terms} `, types: ["reinstatement", "back_pay", "back_pay"] }));
        expect(said).toMatchObject({ ok: true, value: { ...saved, updatedAt: expect.any(String) } });
      }
      // One of the six is another.
      for (const other of [{ day: "2026-01-06" }, { types: ["back_pay"] }, { backPay: 1 }, { other: 5 }, { terms: "Other words." }, { file: randomUUID() }]) {
        await refused(w.coordinator, settle(w.caseId, null, other), SAID);
      }
    });

    it("gives whoever may not record it the refusal of the save itself", async () => {
      await ok(w.steward, settle(w.caseId, null));
      await version();
      const no = { ok: false, code: "42501", message: "case unavailable" };
      for (const user of [w.steward2, w.member, w.stranger]) expect(await writesNothing(user, settle(w.caseId, null, { terms: "Mine." }))).toMatchObject(no);
      await c.query("update public.member_case_outcomes set outcome='denied' where case_id=$1", [w.caseId]);
      expect(await writesNothing(w.coordinator, settle(w.caseId, null, { terms: "Mine." }))).toMatchObject({ ok: false, code: "22023", message: "Record the case outcome as settled before its settlement." });
    });

    it("leaves the first form as it was for the pages and phones in use", async () => {
      await ok(w.steward, settle(w.caseId, null));
      await version();
      expect(await ok(w.coordinator, ["select public.save_case_settlement($1::uuid,'2026-01-05'::date,array['other'],null,null,'From an older page.',null) as r", [w.caseId]])).toMatchObject({ terms: "From an older page." });
    });
  });

  describe("a restriction", () => {
    const SAID = changed("case_restriction_changed", "restriction changed");
    const REASON = "The supervisor is related to a Steward";
    const version = async () => {
      await c.query("update public.member_cases set restricted_at = restricted_at - interval '1 minute' where id=$1", [w.caseId]);
      return (await q("select restricted_at::text as v from public.member_cases where id=$1", [w.caseId]))[0].v;
    };

    it("is set when none was shown, and does not replace one a colleague set", async () => {
      expect(await ok(w.coordinator, restrict(w.caseId, true, REASON, null))).toMatchObject({ is_restricted: true, restriction_reason: REASON });
      await version();
      await refused(w.coordinator, restrict(w.caseId, true, "Witness statements are sensitive", null), SAID);
    });

    it("is not lifted by a page that showed an earlier one", async () => {
      await ok(w.coordinator, restrict(w.caseId, true, "Witness statements are sensitive", null));
      const first = await version();
      await ok(w.coordinator, restrict(w.caseId, false, null, first));
      await ok(w.coordinator, restrict(w.caseId, true, REASON, null));
      await refused(w.coordinator, restrict(w.caseId, false, null, first), SAID);
      const second = (await q("select restricted_at::text as v from public.member_cases where id=$1", [w.caseId]))[0].v;
      expect(await ok(w.coordinator, restrict(w.caseId, false, null, second))).toMatchObject({ is_restricted: false, restriction_reason: null });
    });

    it("answers the same reason, or a lifting of none, as saved and writes nothing again", async () => {
      expect(await writesNothing(w.coordinator, restrict(w.caseId, false, null, "2026-01-01T00:00:00Z"))).toMatchObject({ ok: true, value: { is_restricted: false } });
      await ok(w.coordinator, restrict(w.caseId, true, REASON, null));
      await version();
      expect(await writesNothing(w.coordinator, restrict(w.caseId, true, `  ${REASON} `, null))).toMatchObject({ ok: true, value: { is_restricted: true, restriction_reason: REASON } });
    });

    // The first form hands out the row and writes a line; this answer writes none.
    it("keeps the case's own words out of an answer that leaves no trace", async () => {
      await c.query("update public.member_cases set description='Fictional words of the member', remedy_sought='Fictional remedy' where id=$1", [w.caseId]);
      const said = await writesNothing(w.coordinator, restrict(w.caseId, false, null, null));
      expect(said).toMatchObject({ ok: true, value: { id: w.caseId, description: null, remedy_sought: null } });
      expect(JSON.stringify(said)).not.toMatch(/Fictional (?:words|remedy)/);
      expect(await ok(w.coordinator, restrict(w.caseId, true, REASON, null))).toMatchObject({ description: "Fictional words of the member" });
    });

    it("gives whoever may not set it the refusal of the save itself", async () => {
      await ok(w.coordinator, restrict(w.caseId, true, REASON, null));
      await version();
      for (const user of [w.stranger, w.member, w.steward2]) expect(await writesNothing(user, restrict(w.caseId, false, null, null))).toMatchObject({ ok: false, code: "P0002", message: "case not found" });
      expect(await writesNothing(w.steward, restrict(w.caseId, false, null, null))).toMatchObject({ ok: false, code: "42501", detail: "casework_access_coordinator_only" });
    });

    it("leaves the first form as it was", async () => {
      await ok(w.coordinator, restrict(w.caseId, true, REASON, null));
      await version();
      expect(await ok(w.coordinator, ["select to_jsonb(r) as r from public.casework_set_restriction($1::uuid,false,null) r", [w.caseId]])).toMatchObject({ is_restricted: false });
    });
  });

  describe("the Grievance coordinator", () => {
    const SAID = changed("case_coordinator_changed", "coordinator assignment changed");
    const holder = async () => (await q("select coordinator_user_id as v from public.member_cases where id=$1", [w.caseId]))[0].v;

    it("is replaced only when the page showed the one who is there", async () => {
      await refused(w.coordinator, assign(w.caseId, UNCHANGED, w.coordinator2.id, w.steward.id, null), SAID);
      await refused(w.coordinator, assign(w.caseId, UNCHANGED, null, w.steward.id, w.coordinator2.id), SAID);
      await ok(w.coordinator, assign(w.caseId, UNCHANGED, w.coordinator2.id, w.steward.id, w.coordinator.id));
      expect(await holder()).toBe(w.coordinator2.id);
      // Nobody was shown and nobody is there.
      await ok(w.coordinator, assign(w.caseId, UNCHANGED, null, w.steward.id, w.coordinator2.id));
      await ok(w.coordinator, assign(w.caseId, UNCHANGED, w.coordinator.id, w.steward.id, null));
      expect(await holder()).toBe(w.coordinator.id);
    });

    it("is not compared when it is there already, or when only the Steward changes", async () => {
      expect(await writesNothing(w.coordinator, assign(w.caseId, UNCHANGED, w.coordinator.id, w.steward.id, null))).toMatchObject({ ok: true });
      await ok(w.coordinator, assign(w.caseId, w.steward2.id, UNCHANGED, w.steward.id, null));
      expect(await holder()).toBe(w.coordinator.id);
      expect((await q("select steward_user_id as v from public.member_cases where id=$1", [w.caseId]))[0].v).toBe(w.steward2.id);
    });

    it("answers a change of the Steward, or of both, that is sent again as saved, and writes nothing again", async () => {
      const both = assign(w.caseId, w.steward2.id, w.coordinator2.id, w.steward.id, w.coordinator.id);
      await ok(w.coordinator, both);
      expect(await writesNothing(w.coordinator, both)).toEqual({ ok: true, value: {} });
      expect(await writesNothing(w.coordinator, assign(w.caseId, w.steward2.id, UNCHANGED, w.steward.id, null))).toEqual({ ok: true, value: {} });
      // One of the two is another by now: refused as ever.
      await refused(w.coordinator, assign(w.caseId, w.steward2.id, w.coordinator.id, w.steward.id, w.coordinator2.id), changed("case_steward_changed", "steward assignment changed"));
      await refused(w.coordinator, assign(w.caseId, w.steward2.id, w.coordinator.id, w.steward.id, null), SAID);
    });

    it("still compares the Steward as before", async () => {
      await refused(w.coordinator, assign(w.caseId, w.steward2.id, w.coordinator2.id, w.steward2.id, w.coordinator.id), changed("case_steward_changed", "steward assignment changed"));
    });

    it("gives whoever may not assign the refusal of the save itself", async () => {
      for (const user of [w.steward, w.member]) expect(await writesNothing(user, assign(w.caseId, UNCHANGED, w.coordinator2.id, w.steward.id, null))).toMatchObject({ ok: false, code: "42501", message: "coordinator role and MFA required" });
      expect(await writesNothing(w.stranger, assign(w.caseId, UNCHANGED, w.coordinator2.id, w.steward.id, null))).toMatchObject({ ok: false, code: "P0002", message: "case not found" });
    });

    it("leaves the first form as it was", async () => {
      await ok(w.coordinator, ["select public.assign_member_case($1::uuid,$2::uuid,$3::uuid,$4::uuid) as r", [w.caseId, UNCHANGED, w.coordinator2.id, w.steward.id]]);
      expect(await holder()).toBe(w.coordinator2.id);
    });
  });

  describe("a deadline", () => {
    const SAID = changed("case_deadline_changed", "deadline changed");
    const shown = async (id = w.deadline) => (await q("select status, due_at::text as due from public.casework_deadlines where id=$1", [id]))[0];
    const statusOf = async (id = w.deadline) => (await shown(id)).status;
    const set = (id, fields) => c.query("update public.casework_deadlines set status=coalesce($2,status), due_at=due_at+coalesce($3,'0 days')::interval, updated_at=now() where id=$1", [id, fields.status ?? null, fields.later ?? null]);

    it("is marked when it is the one that was shown, and not after a colleague extended or settled it", async () => {
      const seen = await shown();
      await set(w.deadline, { status: "extended", later: "14 days" });
      await refused(w.steward, mark(w.deadline, "met", seen), SAID);
      await refused(w.steward, mark(w.deadline, "waived", { ...seen, status: "extended" }), SAID);
      expect(await ok(w.steward, mark(w.deadline, "met", await shown()))).toMatchObject({ status: "met" });
      await refused(w.steward, mark(w.deadline, "waived", seen), SAID);
    });

    // The sweep moves updated_at and the status; nobody changed anything.
    it("is marked when only Union Ground marked it missed since", async () => {
      await c.query("insert into public.organization_setting_values(organization_id,setting_key,value) values ($1,'features.casework.mark_missed_deadlines','true'::jsonb) on conflict (organization_id,setting_key) do update set value=excluded.value", [w.org]);
      for (const status of ["active", "extended"]) for (const outcome of ["met", "waived"]) {
        const id = await deadline(c, w, { status, due: "-400 days" });
        const seen = await shown(id);
        await c.query("select private.casework_sweep_deadline_reminders(200)");
        expect(await shown(id)).toEqual({ status: "missed", due: seen.due });
        expect(await ok(w.steward, mark(id, outcome, seen))).toMatchObject({ status: outcome });
      }
    });

    it("is refused when it is missed with another date, or open again after it was shown missed", async () => {
      const seen = await shown();
      await set(w.deadline, { status: "missed", later: "-2 days" });
      await refused(w.steward, mark(w.deadline, "met", seen), SAID);
      const missed = await shown();
      await set(w.deadline, { status: "active" });
      await refused(w.steward, mark(w.deadline, "waived", missed), SAID);
      for (const status of ["met", "waived"]) {
        await set(w.deadline, { status: "missed" });
        await refused(w.steward, mark(w.deadline, status === "met" ? "waived" : "met", { ...missed, status }), SAID);
      }
    });

    it("compares nothing but the status and the date", async () => {
      const seen = await shown();
      await c.query("update public.casework_deadlines set reminder_disposition='expired', updated_at=now() where id=$1", [w.deadline]);
      expect(await ok(w.steward, mark(w.deadline, "met", seen))).toMatchObject({ status: "met" });
    });

    it("answers a reopening of one that is open as saved, and reopens the one that was shown", async () => {
      expect(await writesNothing(w.steward, mark(w.deadline, "active", { status: "met", due: "2026-01-01T00:00:00Z" }))).toMatchObject({ ok: true, value: { status: "active" } });
      await set(w.deadline, { status: "extended" });
      expect(await writesNothing(w.steward, mark(w.deadline, "active", { status: "met", due: "2026-01-01T00:00:00Z" }))).toMatchObject({ ok: true, value: { status: "extended" } });
      await set(w.deadline, { status: "met" });
      await refused(w.steward, mark(w.deadline, "active", { ...(await shown()), status: "waived" }), SAID);
      expect(await ok(w.steward, mark(w.deadline, "active", await shown()))).toMatchObject({ status: "active" });
    });

    it("leaves the same outcome again to the save itself, and keeps a waiver of Union Ground as a decision", async () => {
      const seen = await shown();
      await set(w.deadline, { status: "met" });
      expect(await writesNothing(w.steward, mark(w.deadline, "met", seen))).toMatchObject({ ok: true, value: { status: "met" } });
      const id = await deadline(c, w, { status: "waived", kind: "filing", due: "20 days" });
      await c.query(`insert into public.casework_audit_events(organization_id,chapter_id,case_id,actor_user_id,event_type,entity_type,entity_id,metadata)
        values ($1,$2,$3,null,'deadline_decided','deadline',$4,'{"decision":"waived","automatic":true,"reason":"claim_kind_changed"}'::jsonb)`, [w.org, w.home, w.caseId, id]);
      const decision = async () => (await q("select private.casework_filing_row_decision($1,$2) as v", [w.caseId, id]))[0].v;
      expect(await decision()).toBe("automatic");
      // A page that showed it open, or with another date, does not make Union Ground's waiver a person's decision.
      const waiver = await shown(id);
      for (const page of [{ status: "active" }, { status: "extended" }, { status: "missed" }, { due: seen.due }]) {
        await refused(w.steward, mark(id, "waived", { ...waiver, ...page }), SAID);
      }
      expect(await decision()).toBe("automatic");
      expect(await ok(w.steward, mark(id, "waived", waiver))).toMatchObject({ status: "waived" });
      expect(await decision()).toBe("kept");
      // Decided now: the same press again, from whatever page, writes nothing.
      expect(await writesNothing(w.steward, mark(id, "waived", { ...waiver, status: "active" }))).toMatchObject({ ok: true, value: { status: "waived" } });
    });

    it("asks for both values, and gives whoever may not change it the refusal of the save itself", async () => {
      const seen = await shown();
      for (const part of [{ status: null }, { due: null }]) await refused(w.steward, mark(w.deadline, "met", { ...seen, ...part }), { ok: false, code: "22023", detail: undefined, message: "expected deadline required" });
      await set(w.deadline, { status: "waived" });
      const no = { ok: false, code: "P0002", detail: undefined, message: "deadline not found" };
      for (const user of [w.steward2, w.member, w.stranger]) await refused(user, mark(w.deadline, "met", seen), no);
      await refused(w.steward, mark(randomUUID(), "met", seen), no);
      expect(await statusOf()).toBe("waived");
    });

    it("leaves the first form as it was", async () => {
      await set(w.deadline, { status: "waived" });
      expect(await ok(w.steward, ["select to_jsonb(r) as r from public.casework_set_deadline_status($1::uuid,'met') r", [w.deadline]])).toMatchObject({ status: "met" });
    });
  });

  describe("a bid round and the words of its key (#16752)", () => {
    const send = (key, { subject = "Night shift", opens = "2027-03-01T12:00:00Z", closes = "2027-03-09T12:00:00Z", status = "open", id = null } = {}) =>
      ["select public.save_chapter_bid_window($1::uuid,$2::text,$3::text,$4::timestamptz,$5::timestamptz,$6::text,$7::uuid) as r", [id, w.home, subject, opens, closes, status, key]];
    const REUSED = { ok: false, code: "22023", detail: "bid_window_request_reused", message: "this request was already used for another bid" };
    const round = async (id) => (await q("select * from private.chapter_bid_windows where id=$1", [id]))[0];
    // An hour old, then changed by a colleague.
    const changedByColleague = async (id) => {
      await c.query("update private.chapter_bid_windows set created_at=created_at-interval '1 hour', updated_at=updated_at-interval '1 hour' where id=$1", [id]);
      await ok(w.coordinator2, send(null, { id, subject: "Changed by a colleague" }));
    };

    it("refuses other words under a used key also after the round changed, and gives the same words their round", async () => {
      const key = randomUUID();
      const { id } = await ok(w.coordinator, send(key));
      expect(await call(w.coordinator, send(key, { subject: "Day shift" }))).toEqual(REUSED);
      await changedByColleague(id);
      const before = await round(id);
      for (const other of [{ subject: "Day shift" }, { subject: "Changed by a colleague" }, { opens: "2027-03-01T12:00:01Z" }, { closes: "2027-03-10T12:00:00Z" }, { status: "cancelled" }]) {
        expect(await call(w.coordinator, send(key, other)), JSON.stringify(other)).toEqual(REUSED);
      }
      expect(await ok(w.coordinator, send(key))).toEqual({ id });
      // The same moment written another way, and in a session with another time zone.
      await c.query("set local time zone 'Asia/Tokyo'");
      expect(await ok(w.coordinator, send(key, { subject: " Night shift ", opens: "2027-03-01T07:00:00-05:00" }))).toEqual({ id });
      expect(await round(id)).toEqual(before);
      expect((await q("select count(*)::int as n from private.chapter_bid_windows where chapter_id=$1", [w.home]))[0].n).toBe(1);
    });

    it("keeps only a hash of the words, and none without a key", async () => {
      const { id } = await ok(w.coordinator, send(randomUUID()));
      expect((await round(id)).request_words).toMatch(/^[0-9a-f]{32}$/);
      const { id: without } = await ok(w.coordinator, send(null));
      expect(await round(without)).toMatchObject({ request_key: null, request_words: null });
    });

    it("compares a round stored before as until now", async () => {
      const key = randomUUID();
      const { id } = await ok(w.coordinator, send(key));
      await c.query("update private.chapter_bid_windows set request_words=null where id=$1", [id]);
      expect(await ok(w.coordinator, send(key))).toEqual({ id });
      expect(await call(w.coordinator, send(key, { subject: "Day shift" }))).toEqual(REUSED);
      await changedByColleague(id);
      expect(await ok(w.coordinator, send(key))).toEqual({ id });
    });
  });

  it("answers the new forms to signed-in people only, with every value required", async () => {
    const rights = await q(`select has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('service_role', p.oid, 'execute') as service,
        has_function_privilege('authenticated', p.oid, 'execute') as signed_in, p.pronargdefaults as defaults
      from pg_proc p where p.oid = any($1::regprocedure[])`, [FORMS]);
    expect(rights).toEqual(FORMS.map(() => ({ anon: false, service: false, signed_in: true, defaults: 0 })));
  });

  // Skipped once a later migration replaces one of these functions: the undo then refuses.
  it.skipIf(laterMigrationsNaming(NAME, [...FORMS, BID].map((name) => name.split("(")[0])).length > 0)(
    "goes back to the earlier text and on again without a trace, and refuses a changed function both ways", async () => {
      const installed = await schemaDigest(c);
      const drift = async (name, file) => {
        await c.query("savepoint drift");
        const [{ def }] = await q("select pg_get_functiondef($1::regprocedure) as def", [name]);
        await c.query(def.replace("AS $function$", "AS $function$\n-- drift"));
        await expect(c.query(inTransaction(file)), name).rejects.toMatchObject({ code: "55000", message: expect.stringContaining(name) });
        await c.query("rollback to savepoint drift");
      };
      for (const name of [...FORMS, BID]) await drift(name, undoSql);
      await c.query(inTransaction(undoSql));
      expect((await q("select to_regprocedure(f) as v from unnest($1::text[]) f", [FORMS])).map(({ v }) => v)).toEqual(FORMS.map(() => null));
      await drift(BID, sql);
      await c.query(inTransaction(sql));
      expect(await schemaDigest(c)).toEqual(installed);
    }, 120_000);
});

live("two people save the same thing of a case at once", () => {
  const seenDeadline = async (db, w) => (await db.query("select status, due_at::text as due from public.casework_deadlines where id=$1", [w.deadline])).rows[0];
  const RESTRICTED = "Witness statements are sensitive";
  // What the first saves, what the second then sends for the same page, and what stands afterwards.
  const pairs = [
    ["a settlement", "case_settlement_changed", async (db, w) => [settle(w.caseId, null), settle(w.caseId, null, { terms: "Reinstated." })],
      "select terms as v from private.case_settlements where case_id=$1", () => SETTLED.terms],
    ["a restriction", "case_restriction_changed", async (db, w) => {
      // Only authorized staff may restrict a case, so the coordinator sets the first restriction with the save itself.
      await db.query("select set_config('request.jwt.claims',$1,true)", [claims(w.coordinator)]);
      await db.query("set local role authenticated");
      await db.query(...restrict(w.caseId, true, RESTRICTED, null));
      await db.query("reset role");
      // A restricted case is open to the second coordinator only by a grant.
      await db.query("insert into public.casework_access_grants(case_id,organization_id,chapter_id,grantee_user_id,granted_by,reason) values ($1,$2,$3,$4,$5,'Fictional help with this case')", [w.caseId, w.org, w.home, w.coordinator2.id, w.coordinator.id]);
      const { rows: [{ v }] } = await db.query("select restricted_at::text as v from public.member_cases where id=$1", [w.caseId]);
      return [restrict(w.caseId, true, "The supervisor is related to a Steward", v), restrict(w.caseId, false, null, v)];
    }, "select restriction_reason as v from public.member_cases where id=$1", () => "The supervisor is related to a Steward"],
    ["the Grievance coordinator", "case_coordinator_changed", async (db, w) => [assign(w.caseId, UNCHANGED, null, w.steward.id, w.coordinator.id), assign(w.caseId, UNCHANGED, w.coordinator2.id, w.steward.id, w.coordinator.id)],
      "select coordinator_user_id as v from public.member_cases where id=$1", () => null],
    ["a deadline", "case_deadline_changed", async (db, w) => { const seen = await seenDeadline(db, w); return [mark(w.deadline, "waived", seen), mark(w.deadline, "met", seen)]; },
      "select status as v from public.casework_deadlines where case_id=$1", () => "waived"],
  ];

  it.each(pairs)("keeps the first one: %s", async (_what, detail, prepare, read, stands) => {
    const [one, two] = [await connect("case-saves-shown-first"), await connect("case-saves-shown-second")];
    try {
      await one.query("begin");
      const w = await world(one);
      const [first, second] = await prepare(one, w);
      await one.query("commit"); // other proofs leave committed fictional rows behind as well
      const start = async (db, user) => { await db.query("begin"); await db.query("set local lock_timeout='20s'"); await db.query("select set_config('request.jwt.claims',$1,true)", [claims(user)]); await db.query("set local role authenticated"); };
      await start(one, w.coordinator);
      await start(two, w.coordinator2);
      await one.query(...first);
      const late = two.query(...second).then(() => "saved", (error) => `${error.code} ${error.detail}`);
      expect(await Promise.race([late, new Promise((done) => { setTimeout(() => done("waits"), 400); })])).toBe("waits");
      await one.query("commit");
      expect(await late).toBe(`PT409 ${detail}`);
      await two.query("rollback");
      expect((await one.query(read, [w.caseId])).rows[0].v).toBe(stands());
    } finally {
      for (const db of [one, two]) { await db.query("rollback").catch(() => {}); await db.end(); }
    }
  }, 60_000);
});
