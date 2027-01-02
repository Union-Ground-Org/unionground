// @vitest-environment node
//
// #16459 and #16514, preparation only (20261221067238): the notice writer can take
// a case's chapter, the case reader asks less often, and three helpers for a later
// Case queue lie ready. Nobody may notice any of it. So these proofs compare with
// what 20261221067237 left, which the undo file brings back word for word:
// * the two files refuse to run over anything but the versions they were written for;
// * undo and a second apply change nothing else, and no client role reaches a helper;
// * for every kind of role the reader answers as before, case by case;
// * on all eight ways a new case begins, and for every notice text, the same notices.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, laterMigrationsNaming, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const SLUG = "coordinator_queue_lists_every_covered_chapter";
const forward = loadMigrationSql(SLUG);
const undo = readFileSync(new URL(`../supabase/rollback/${findMigrationName(SLUG)}`, import.meta.url), "utf8");
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const WRITER = "private.notify_member(uuid, text, jsonb, text)";
const READER = "private.case_reads_for_caller(uuid[])";
const HELPERS = ["private.coordinator_role_chapters()", "private.desk_queue_cases(text)", "private.coordinator_queue_page(text, date, uuid, integer)"];
const LEFT_ALONE = ["private.notify_new_case_reader(uuid, public.member_cases, text)", "private.coordinator_due_case_ids()", "private.casework_dashboard_open_cases()",
  "public.list_coordinator_cases(text, date, uuid, integer)", "public.get_coordinator_kpis()", "public.get_coordinator_desk_trends(text, integer)",
  "public.casework_dashboard_median_days_per_step()", "public.casework_dashboard_open_case_tiles()", "public.get_compass_staff_data_context(text[])"];
const pins = (sql) => [...sql.matchAll(/^ {4}\('([^']+)', '([0-9a-f]{32})', '([^']+)'\)/gmu)].map(([, routine, md5, rights]) => ({ routine, md5, rights }));
const bare = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const nameOf = (routine) => routine.split("(")[0];

describe("the preparation for the Case queue over several chapters: the files", () => {
  it("replaces the writer and the reader, adds three helpers, and touches nothing else", () => {
    for (const sql of [forward, undo]) {
      expect(sourceTransactionProblem(sql)).toBeNull();
      const code = stripComments(sql);
      expect([...code.matchAll(/^create or replace function ([a-z_.]+)\(/gimu)].map(([, name]) => name)).toEqual([nameOf(WRITER), nameOf(READER)]);
      // Outside the function bodies: no grant, and no table, policy, trigger or data.
      const statements = code.replace(/\$function\$[\s\S]*?\$function\$/gu, "");
      expect(statements).not.toMatch(/^\s*(?:grant|alter|insert|delete|truncate|(?:create|drop)\s+(?:policy|table|index|trigger|view|type|schema))\b/imu);
      expect(statements.match(/^\s*update\s+\S+/gimu).map((line) => line.trim())).toEqual(["update private.account_lifecycle_trigger_review"]);
    }
    expect([...stripComments(forward).matchAll(/^create function ([a-z_.]+)\(/gmu)].map(([, name]) => name)).toEqual(HELPERS.map(nameOf));
    expect([...forward.matchAll(/^revoke all on function (.+) from public, anon, authenticated, service_role;$/gmu)].map(([, routine]) => routine)).toEqual(HELPERS);
    expect([...undo.matchAll(/^drop function (.+);$/gmu)].map(([, routine]) => routine).sort()).toEqual([...HELPERS].sort());
  });

  it("pins every function it replaces or leaves in use, and in the undo all five it restores or drops", () => {
    expect(pins(forward).map(({ routine }) => routine)).toEqual([WRITER, READER, ...LEFT_ALONE]);
    expect(pins(undo).map(({ routine }) => routine)).toEqual([WRITER, READER, ...HELPERS]);
    for (const { routine, rights } of pins(undo)) expect([routine, rights]).toEqual([routine, "postgres=X/postgres"]);
  });

  it("tells the contract that no client role may execute a helper, and names no reader that a client could ask about them", () => {
    for (const routine of HELPERS) expect(contract.functions.find(({ sig }) => sig.startsWith(`${nameOf(routine)}(`))).toMatchObject({ secdef: true, exec: "" });
    for (const name of ["list_my_coordinator_chapters", "list_coordinator_chapter_stewards"]) expect(contract.functions.some(({ sig }) => sig.startsWith(`public.${name}(`))).toBe(false);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the preparation on an owned disposable database", () => {
  let db;
  const rows = async (sql, args) => (await db.query(sql, args)).rows;
  const claims = (user, aal = "aal2") => db.query("select set_config('request.jwt.claims',$1,true)", [user ? JSON.stringify({ sub: user.id, session_id: user.session, role: "authenticated", aal }) : ""]);
  // The code of a refusal, or null; whatever it did is taken back.
  async function refusal(sql, args = [], { role = null, message = false } = {}) {
    await db.query("savepoint door");
    try {
      if (role) await db.query(`set local role ${role}`);
      await db.query(sql, args);
      return null;
    } catch (error) {
      return message ? `${error.code} ${error.message}` : error.code;
    } finally {
      await db.query("rollback to savepoint door"); await db.query("release savepoint door");
    }
  }
  async function inside(work) {
    await db.query("savepoint part");
    try { return await work(); } finally { await db.query("rollback to savepoint part"); await db.query("release savepoint part"); }
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "coordinator-queue-preparation-proof" });
    await db.connect();
  });
  beforeEach(async () => { await db.query("begin"); });
  afterEach(async () => { await db.query("rollback"); });
  afterAll(async () => { await db?.end(); });

  // A later migration may replace one of the five. Then only that one may undo it,
  // and this file's undo has to refuse; the comparisons end with this version.
  async function superseded() {
    const replaced = [];
    for (const { routine, md5 } of pins(undo)) {
      const [row] = await rows("select md5(pg_get_functiondef(to_regprocedure($1))) as md5", [routine]);
      if (row.md5 !== md5) replaced.push(nameOf(routine));
    }
    if (!replaced.length) return false;
    const later = laterMigrationsNaming(findMigrationName(SLUG), replaced).flatMap(({ hits }) => hits);
    expect(later).toEqual(expect.arrayContaining(replaced));
    expect(await refusal(bare(undo))).toBe("55000");
    return true;
  }

  // A later migration may also replace or drop something this file leaves alone (#16347:
  // the due list). The undo and everything above stay provable; only putting this file on
  // again is not possible over it, and then it has to refuse.
  async function heldByALaterFile() {
    const moved = await inside(async () => {
      await db.query("select set_config('search_path','',true)");
      const found = [];
      for (const { routine, md5 } of pins(forward).filter(({ routine: name }) => LEFT_ALONE.includes(name))) {
        const [row] = await rows("select pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure($1))) as md5", [routine]);
        if (row.md5 !== md5) found.push(nameOf(routine));
      }
      return found;
    });
    if (!moved.length) return false;
    expect(laterMigrationsNaming(findMigrationName(SLUG), moved).flatMap(({ hits }) => hits)).toEqual(expect.arrayContaining(moved));
    await inside(async () => {
      await db.query(bare(undo));
      expect(await refusal(bare(forward), [], { message: true })).toMatch(/^55000 reviewed predecessor changed: /u);
    });
    return true;
  }

  describe("installing and undoing", () => {
    const review = () => rows("select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_review order by 1,2,3,4");
    const picture = async () => ({ schema: await schemaDigest(db), review: await review() });

    it("undoes and applies again with the same functions, comments, owners, rights and review entries", async () => {
      if (await superseded()) return;
      const held = await heldByALaterFile();
      const after = await picture();
      expect(await rows("select * from private.account_lifecycle_referential_action_trigger_issues()")).toEqual([]);
      await db.query(bare(undo));
      const before = await picture();
      expect({ ...before.schema, functions: "" }).toEqual({ ...after.schema, functions: "" });
      expect(Number(after.schema.functions.split(":")[0]) - Number(before.schema.functions.split(":")[0])).toBe(3);
      // One entry of the review moves with the writer, and no other.
      expect(before.review.filter((row, n) => row.definition_hash !== after.review[n].definition_hash).map((row) => row.object_name)).toEqual(["notify_member(p_user_id uuid, p_key text, p_args jsonb, p_kind text)"]);
      expect(await rows("select * from private.account_lifecycle_referential_action_trigger_issues()")).toEqual([]);
      if (held) return;
      await db.query(bare(forward));
      expect(await picture()).toEqual(after);
      await db.query(bare(undo));
      expect(await picture()).toEqual(before);
    }, runnerTimeout(60_000));

    const drifts = (routine) => [
      ["definition", `alter function ${routine} cost 4321`],
      ["owner", `grant create on schema ${routine.split(".")[0]} to authenticated; alter function ${routine} owner to authenticated`],
      ["rights", `grant execute on function ${routine} to anon`],
      ["rights of everybody", `grant execute on function ${routine} to public`],
    ];

    it("refuses to undo when the definition, the owner or the rights of any of the five changed", async () => {
      if (await superseded()) return;
      for (const routine of [WRITER, READER, ...HELPERS]) for (const [what, change] of drifts(routine)) await inside(async () => {
        await db.query(change);
        const refused = await refusal(bare(undo), [], { message: true });
        expect([routine, what, refused]).toEqual([routine, what, `55000 reviewed successor changed: ${routine}`]);
      });
      expect(await refusal(bare(undo))).toBeNull();
    }, runnerTimeout(60_000));

    it("refuses to undo while something else calls a helper or hands the writer a chapter", async () => {
      if (await superseded()) return;
      for (const text of ["perform private.desk_queue_cases();", "perform private.coordinator_role_chapters();", "perform private.coordinator_queue_page('all', null, null, 1);",
        "perform private.notify_member(null, 'case.queue.new', '{\"notice_case_chapter_id\":\"x\"}', 'cases');"]) await inside(async () => {
        await db.query(`create function private.later_use() returns void language plpgsql as $later$ begin ${text} end; $later$`);
        expect([text, await refusal(bare(undo), [], { message: true })]).toEqual([text, "55000 still in use by: private.later_use()"]);
      });
    });

    it("refuses to install over any other version of what it replaces or leaves in use, and over any trace of the queue", async () => {
      if (await superseded() || await heldByALaterFile()) return;
      expect(await refusal(bare(forward))).toBe("55000");
      await db.query(bare(undo));
      for (const routine of [WRITER, READER, ...LEFT_ALONE]) for (const [what, change] of drifts(routine)) await inside(async () => {
        await db.query(change);
        const refused = await refusal(bare(forward), [], { message: true });
        expect([routine, what, refused]).toEqual([routine, what, `55000 reviewed predecessor changed: ${routine}`]);
      });
      for (const trace of ["private.coordinator_role_chapters()", "private.desk_queue_cases()", "private.coordinator_queue_page()", "public.list_my_coordinator_chapters()", "public.list_coordinator_chapter_stewards(p_chapter_id text)"]) await inside(async () => {
        await db.query(`create function ${trace} returns void language sql as 'select'`);
        expect(await refusal(bare(forward), [], { message: true })).toMatch(/^55000 already installed: /u);
      });
      expect(await refusal(bare(forward))).toBeNull();
    }, runnerTimeout(60_000));

    it("refuses both ways when the writer's review entry is missing or another one", async () => {
      if (await superseded()) return;
      const edits = ["delete from private.account_lifecycle_trigger_review where object_name like 'notify_member(%'",
        "update private.account_lifecycle_trigger_review set definition_hash = repeat('0', 32) where object_name like 'notify_member(%'"];
      const both = async (sql) => { for (const edit of edits) await inside(async () => { await db.query(edit); expect(await refusal(bare(sql), [], { message: true })).toBe("55000 notify_member lifecycle review changed"); }); };
      await both(undo);
      if (await heldByALaterFile()) return;
      await db.query(bare(undo));
      await both(forward);
    });
  });

  it("keeps the helpers, the writer and the reader from every role a client can have", async () => {
    for (const routine of [...HELPERS, WRITER, READER]) {
      // Nobody but the owner and whoever may do everything anyway.
      const allowed = await rows("select rolname from pg_roles r where not rolsuper and has_function_privilege(r.oid, to_regprocedure($1), 'execute') and not pg_has_role(r.oid, 'postgres', 'usage')", [routine]);
      expect([routine, allowed]).toEqual([routine, []]);
      expect(await rows("select grantee::int from pg_proc p, aclexplode(p.proacl) where p.oid = to_regprocedure($1) and grantee <> p.proowner", [routine])).toEqual([]);
    }
    const calls = ["select private.coordinator_role_chapters()", "select private.desk_queue_cases()", "select private.coordinator_queue_page('all', null, null, 1)"];
    for (const role of ["anon", "authenticated", "service_role"]) for (const call of calls) expect([role, call, await refusal(call, [], { role })]).toEqual([role, call, "42501"]);
    // Only a helper calls a helper, and nothing a client can ask answers for them.
    if (await superseded()) return;
    expect(await rows("select p.oid::regprocedure::text as name from pg_proc p where p.prosrc ~ '(coordinator_role_chapters|desk_queue_cases|coordinator_queue_page)' order by 1"))
      .toEqual([{ name: "private.coordinator_queue_page(text,date,uuid,integer)" }, { name: "private.desk_queue_cases(text)" }]);
    expect(await rows("select proname from pg_proc where proname in ('list_my_coordinator_chapters','list_coordinator_chapter_stewards')")).toEqual([]);
  });

  // Two unions. In the first: Cedar with two units, Birch, and Aspen under a region.
  let w;
  async function person(name, chapters, { union = w.org, factor = true, language = "en" } = {}) {
    const user = w.people[name] = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    if (factor) await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [union, user.id]);
    for (const chapter of chapters) await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id, chapter]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name=$3,language=$4 where id=$1", [user.id, chapters[0], `Fictional ${name}`, language]);
    return user;
  }
  async function hat(name, role, chapter, unit) {
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [w.people[name].id, role, chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [w.people[name].id, role, chapter]);
    if (role === "steward") await scopeFixtureSteward(db, w.people[name].id, chapter, unit ?? null);
    else if (unit) await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,$3,$4)", [w.people[name].id, chapter, role, unit]);
  }
  const wholeUnion = (name, role) => db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [w.org, w.people[name].id, role]);
  async function world() {
    const org = randomUUID(), elsewhere = randomUUID();
    w = { org, elsewhere, people: {}, units: {}, cedar: `prep-cedar-${org}`, birch: `prep-birch-${org}`, aspen: `prep-aspen-${org}`, maple: `prep-maple-${org}` };
    await db.query("insert into public.organizations(id,slug,name,kind) values($1::uuid,$1::text,'Fictional Alder Union','union'),($2::uuid,$2::text,'Fictional Other Union','union')", [org, elsewhere]);
    for (const [n, chapter] of [w.cedar, w.birch, w.aspen, w.maple].entries()) {
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,$3)", [chapter, chapter === w.maple ? elsewhere : org, 9930 + n]);
    }
    for (const [name, chapter] of [["cedarUnit", w.cedar], ["cedarOther", w.cedar], ["birchUnit", w.birch]]) {
      w.units[name] = randomUUID();
      await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,$4)", [w.units[name], org, chapter, `Fictional ${name}`]);
    }
  }
  async function inUnit(unit, chapter, ...names) {
    for (const name of names) await db.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [w.units[unit], chapter, w.people[name].id]);
  }

  describe("the case reader", () => {
    const former = fnBody(undo, nameOf(READER)).replace(nameOf(READER), "private.case_reads_before");
    let cases;
    async function fill() {
      await world();
      const { org, cedar, birch, aspen, maple } = w;
      for (const [name, chapters] of [["cedarMember", [cedar]], ["cedarLoose", [cedar]], ["birchMember", [birch]], ["aspenMember", [aspen]], ["bothMember", [birch, cedar]], ["leftCedar", [birch, cedar]], ["leftUnion", [cedar]]]) await person(name, chapters);
      await person("mapleMember", [maple], { union: w.elsewhere });
      await inUnit("cedarUnit", cedar, "cedarMember", "bothMember", "leftCedar"); await inUnit("birchUnit", birch, "birchMember");
      // The changed line is about somebody who is a coordinator and a Steward with a limit at once.
      for (const name of ["unionCoordinator", "unionAndUnitSteward", "unionAndEmptyUnitSteward", "unionWithoutFactor", "unionStewardAndCoordinator", "advisor", "admin", "president"]) await person(name, [cedar, birch], { factor: name !== "unionWithoutFactor" });
      for (const name of ["unionCoordinator", "unionAndUnitSteward", "unionAndEmptyUnitSteward", "unionWithoutFactor", "unionStewardAndCoordinator"]) await wholeUnion(name, "coordinator");
      await person("stewardWithoutUnit", [cedar]);
      for (const name of ["unionStewardAndCoordinator", "stewardWithoutUnit"]) await wholeUnion(name, "steward");
      for (const [name, role] of [["advisor", "advisor"], ["admin", "admin"], ["president", "vp"]]) await wholeUnion(name, role);
      await hat("unionAndUnitSteward", "steward", cedar, w.units.cedarUnit); await hat("unionAndEmptyUnitSteward", "steward", cedar, w.units.cedarOther); await hat("unionWithoutFactor", "steward", cedar, w.units.cedarUnit);
      for (const name of ["cedarCoordinator", "cedarAndUnitSteward", "unitCoordinator", "unitAndOtherUnitSteward", "birchAndCedarSteward", "unitSteward", "chapterSteward", "acting", "regionAndUnitSteward", "everyHat"]) await person(name, [cedar, birch]);
      await hat("cedarCoordinator", "coordinator", cedar);
      await hat("cedarAndUnitSteward", "coordinator", cedar); await hat("cedarAndUnitSteward", "steward", cedar, w.units.cedarOther);
      await hat("unitCoordinator", "coordinator", cedar, w.units.cedarUnit);
      await hat("unitAndOtherUnitSteward", "coordinator", cedar, w.units.cedarUnit); await hat("unitAndOtherUnitSteward", "steward", cedar, w.units.cedarOther);
      await hat("birchAndCedarSteward", "coordinator", birch); await hat("birchAndCedarSteward", "steward", cedar, w.units.cedarUnit);
      await hat("unitSteward", "steward", cedar, w.units.cedarUnit); await hat("chapterSteward", "steward", cedar);
      await hat("acting", "coordinator", cedar); await hat("acting", "steward", cedar, w.units.cedarOther);
      await db.query("insert into private.acting_officer_terms(organization_id,chapter_id,role,officer_id,user_id,zone,starts_on,through_on,starts_at,ends_at,named_by) values($1,$2,'coordinator',$3,$4,'America/New_York',current_date-1,current_date+1,now()-interval '1 day',now()+interval '1 day',$3)", [org, birch, w.people.birchAndCedarSteward.id, w.people.acting.id]);
      for (const role of ["coordinator", "admin", "vp"]) await wholeUnion("everyHat", role);
      await hat("everyHat", "steward", cedar, w.units.cedarUnit);
      const region = randomUUID();
      const [root] = await rows("select id from private.organization_groups where organization_id=$1 and parent_id is null", [org]);
      await db.query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values($1,$2,$3,'Fictional region','Region')", [org, region, root.id]);
      await db.query("update private.organization_groups set parent_id=$3 where organization_id=$1 and chapter_id=any($2)", [org, [birch, aspen], region]);
      await hat("regionAndUnitSteward", "coordinator", cedar); await hat("regionAndUnitSteward", "steward", cedar, w.units.cedarUnit);
      await db.query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id) values($1,$2,'coordinator',$3,$4)", [org, w.people.regionAndUnitSteward.id, region, cedar]);
      await person("otherUnion", [maple], { union: w.elsewhere }); await hat("otherUnion", "coordinator", maple); await hat("otherUnion", "steward", maple);
      await db.query(OPEN_STEWARD_READING_SQL, [[org, w.elsewhere]]);

      // Every owner with every mix of restricted, hidden and undone, and who is named on the case.
      cases = {};
      await db.query("set local session_replication_role=replica");
      const named = [[null, null], ["unionAndUnitSteward", null], [null, "unionAndUnitSteward"], ["cedarAndUnitSteward", "unitSteward"], ["everyHat", "acting"], [null, "stewardWithoutUnit"]];
      let n = 0;
      for (const [owner, chapter] of [["cedarMember", cedar], ["cedarLoose", cedar], ["birchMember", birch], ["aspenMember", aspen], ["bothMember", cedar], ["bothMember", birch], ["leftCedar", cedar], ["leftUnion", cedar], ["mapleMember", maple], ["unionAndUnitSteward", cedar]]) {
        for (const restricted of [false, true]) for (const hidden of [false, true]) for (const [coordinator, steward] of named) {
          const id = randomUUID(); n += 1;
          const undone = n % 19 === 0;
          cases[id] = [owner, chapter.split("-")[1], restricted && "restricted", hidden && "hidden", undone && "undone", coordinator, steward].filter(Boolean).join(" ");
          await db.query(`insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,articles,step,status,deadline,is_restricted,restriction_reason,restricted_at,coordinator_user_id,steward_user_id,learning_undone_at)
            values($1,$2,$3,$4,$5,'Fictional matter','Other','Article 9','Step 1','active',current_date+3,$6::boolean,case when $6::boolean then 'Fictional reason' end,case when $6::boolean then now() end,$7,$8,case when $9::boolean then now() end)`,
          [id, w.people[owner].id, chapter === maple ? w.elsewhere : org, chapter, `PREP-${n}`, restricted, w.people[coordinator]?.id ?? null, w.people[steward]?.id ?? null, undone]);
          if (hidden) await db.query("insert into private.case_identity_privacy(case_id) values($1)", [id]);
          for (const [every, who, revoked] of [[3, "unionAndUnitSteward", false], [4, "unitAndOtherUnitSteward", false], [5, "cedarCoordinator", false], [7, "cedarAndUnitSteward", true]]) {
            if (n % every === 0) await db.query("insert into public.casework_access_grants(case_id,organization_id,chapter_id,grantee_user_id,reason,granted_by,revoked_at) values($1,$2,$3,$4,'Fictional reason',$4,case when $5::boolean then now() end)", [id, chapter === maple ? w.elsewhere : org, chapter, w.people[who].id, revoked]);
          }
        }
      }
      await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where (user_id=$1 and chapter_id=$3) or user_id=$2", [w.people.leftCedar.id, w.people.leftUnion.id, cedar]);
      await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1", [w.people.leftUnion.id]);
      await db.query("set local session_replication_role=origin");
      await db.query("analyze public.member_cases, public.casework_access_grants, private.case_identity_privacy, public.member_chapter_memberships, public.organization_memberships, public.member_role_chapters, private.chapter_role_scopes, private.chapter_unit_members");
      await db.query(former);
    }
    // Both readers for one person; every difference is named.
    async function differences(who, aal, seen, { rules = false, sample = 1 } = {}) {
      await claims(w.people[who], aal);
      const asked = Object.keys(cases).filter((_, n) => n % sample === 0);
      const answer = (reader) => `select case_id, jsonb_agg(jsonb_build_array(staff_can_read, readable, coordinated)) as v from ${reader}($1::uuid[]) group by case_id`;
      const found = await rows(`select c.id, now.v as now, before.v as before
          ${rules ? ", jsonb_build_array(jsonb_build_array(coalesce(private.casework_staff_can_read(c.id),false), coalesce(private.chapter_case_readable(c),false), coalesce(private.coordinator_covers_case(c),false)))" : ", null::jsonb"} as rule
        from public.member_cases c left join (${answer("private.case_reads_for_caller")}) now on now.case_id=c.id left join (${answer("private.case_reads_before")}) before on before.case_id=c.id
        where c.id=any($1::uuid[])`, [asked]);
      expect(found).toHaveLength(asked.length);
      for (const row of found) for (const [n, kind] of ["staff", "readable", "coordinated"].entries()) if (row.before?.[0][n]) seen[kind] = (seen[kind] ?? 0) + 1;
      return found.filter((row) => JSON.stringify(row.now) !== JSON.stringify(row.before) || !row.before || (rules && JSON.stringify(row.rule) !== JSON.stringify(row.now)))
        .map((row) => `${who} ${aal} ${cases[row.id]}: ${JSON.stringify([row.before, row.now, row.rule])}`);
    }
    async function everywhere(seen, options = {}, names = Object.keys(w.people)) {
      const found = [];
      for (const who of names) for (const aal of options.aals ?? ["aal2", "aal1"]) found.push(...await differences(who, aal, seen, options));
      return found;
    }
    // What can change under somebody: a role, a membership, the second step, a rule of the chapter.
    const LIMITED = ["unionAndUnitSteward", "unionAndEmptyUnitSteward", "cedarAndUnitSteward", "unitAndOtherUnitSteward", "birchAndCedarSteward", "acting", "regionAndUnitSteward", "everyHat"];
    const quietly = async (sql, args) => { await db.query("set local session_replication_role=replica"); await db.query(sql, args); await db.query("set local session_replication_role=origin"); };
    const ids = () => LIMITED.map((name) => w.people[name].id);
    const changes = {
      "another chapter open": () => db.query("update public.member_profiles set chapter_id=$2 where id=any($1)", [ids(), w.birch]),
      "no chapter open": () => db.query("update public.member_profiles set chapter_id=null where id=any($1)", [ids()]),
      "the coordinator role lost": async () => {
        for (const table of ["public.organization_role_grants", "public.member_role_chapters", "public.member_roles"]) await db.query(`delete from ${table} where user_id=any($1) and role='coordinator'`, [ids()]);
        await db.query("delete from private.organization_group_steward_roots where user_id=any($1)", [ids()]);
      },
      "the Steward role lost": async () => { for (const table of ["public.member_role_chapters", "public.member_roles"]) await db.query(`delete from ${table} where user_id=any($1) and role='steward'`, [ids()]); },
      "the membership of Cedar lost": () => db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=any($1) and chapter_id=$2", [ids(), w.cedar]),
      "the membership of the union lost": () => db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=any($1)", [ids()]),
      "no second factor": () => db.query("delete from auth.mfa_factors where user_id=any($1)", [ids()]),
      "Steward reading closed": () => db.query("update private.chapter_access_policies set steward_grievances=false where chapter_id=any($1)", [[w.cedar, w.birch, w.aspen]]),
      "every case restricted": () => quietly("update public.member_cases set is_restricted=true,restriction_reason='Fictional reason',restricted_at=now() where id=any($1)", [Object.keys(cases)]),
      "every grant ended": () => quietly("update public.casework_access_grants set revoked_at=now() where grantee_user_id=any($1)", [ids()]),
    };

    it("answers for every person as before and as the three one-case rules do, with and without the second sign-in step", async () => {
      if (await superseded()) return;
      await fill();
      const seen = {};
      expect(await everywhere(seen, { rules: true, aals: ["aal2"] })).toEqual([]);
      expect(await everywhere({}, { rules: true, aals: ["aal1"], sample: 2 }, [...LIMITED, "unionCoordinator", "unitSteward", "admin", "cedarMember"])).toEqual([]);
      // Many answers of each kind, so the comparison says something.
      for (const kind of ["staff", "readable", "coordinated"]) expect(seen[kind]).toBeGreaterThan(300);
    }, runnerTimeout(120_000));

    it("answers as before after a role, a membership, a factor, a policy or a restriction changed", async () => {
      if (await superseded()) return;
      await fill();
      for (const [name, change] of Object.entries(changes)) await inside(async () => {
        await change();
        expect([name, await everywhere({}, { sample: 4, aals: ["aal2"] }, [...LIMITED, "unitSteward"])]).toEqual([name, []]);
      });
    }, runnerTimeout(120_000));

    // Each protection taken out of the new text has to show, or the comparison is blind.
    it("notices each protection that is taken out", async () => {
      if (await superseded()) return;
      await fill();
      const text = fnBody(forward, nameOf(READER));
      for (const [what, from, to] of [
        ["a hidden identity", "when not r.private_identity and (not limited or r.covered) then true", "when not limited or r.covered then true"],
        ["the Steward's limit", "when not r.private_identity and (not limited or r.covered) then true", "when not r.private_identity then true"],
        ["the restriction", "j.in_scope and (not j.is_restricted or j.own", "j.in_scope and (true or j.own"],
        ["an undone case", "when r.undone then false", "when false then false"],
        ["the second step", "if private.mfa_satisfied() is not true then", "if false then"],
      ]) await inside(async () => {
        expect([what, text.split(from).length]).toEqual([what, 2]);
        await db.query(text.replace(from, to));
        expect([what, (await everywhere({}, { sample: 3 }, ["unionAndUnitSteward", "cedarAndUnitSteward", "unitAndOtherUnitSteward", "unitSteward", "everyHat"])).length > 0]).toEqual([what, true]);
      });
    }, runnerTimeout(180_000));
  });

  describe("the notice writer", () => {
    const as = async (name, sql, args = []) => {
      await claims(w.people[name]); await db.query("set local role authenticated");
      const [row] = await rows(sql, args);
      await db.query("reset role"); await claims(null);
      return row?.v;
    };
    async function offices() {
      await world();
      await person("coordinator", [w.cedar]); await hat("coordinator", "coordinator", w.cedar);
      await person("coordinatorAway", [w.birch, w.cedar], { language: "es" }); await hat("coordinatorAway", "coordinator", w.cedar); await hat("coordinatorAway", "coordinator", w.birch);
      await person("unionCoordinator", [w.birch]); await wholeUnion("unionCoordinator", "coordinator");
      await person("steward", [w.cedar]); await hat("steward", "steward", w.cedar, w.units.cedarUnit);
      await person("stewardAway", [w.birch, w.cedar]); await hat("stewardAway", "steward", w.cedar, w.units.cedarUnit);
      await person("member", [w.cedar]); await inUnit("cedarUnit", w.cedar, "member");
      await db.query("update private.notification_controls set outbound_enabled=true where id");
      await db.query("update public.platform_setting_definitions set release_at=null where key in ('features.steward.workplace_issues','features.rights.pay_and_proof_log')");
      await db.query("insert into public.organization_case_types(organization_id,type_key,label_en,label_es) select $1,d.type_key,d.label_en,d.label_es from private.default_organization_case_types() d on conflict do nothing", [w.org]);
      // The roles above were told of themselves.
      await db.query("delete from public.member_notifications where user_id=any($1)", [Object.values(w.people).map(({ id }) => id)]);
    }
    // A grievance form the member filled in, signed and sent.
    const form = async () => {
      const [{ k }] = await rows("select private.form_required_keys('grievance',(select max(version) from public.form_templates where key='grievance' and is_platform_seed)) k");
      const answers = JSON.stringify(Object.fromEntries(k.map((key) => [key, key.includes("date") ? "2026-11-02" : `Fictional ${key}`])));
      const id = await as("member", "select public.save_form_draft('grievance',$1::jsonb,0) v", [answers]);
      await as("member", "select public.sign_member_form($1,$2::jsonb,true) v", [id, JSON.stringify([[{ x: 0, y: 0 }, { x: 1, y: 1 }]])]);
      await as("member", "select public.submit_form($1) v", [id]);
      return id;
    };
    const report = async () => {
      const id = randomUUID();
      await claims(w.people.member);
      await db.query("insert into public.member_intake_reports(id,reporter_id,chapter_id,category,title,details,assigned_to) values($1,$2,$3,'safety','Blocked exit','The back door is locked at night.',$4)", [id, w.people.member.id, w.cedar, w.people.steward.id]);
      await claims(null);
      return id;
    };
    // The eight ways a client begins a case. create_member_case has the four arguments older
    // clients send; open_member_case is called with the ten and with the twelve it has now.
    const routes = {
      "create_member_case": () => as("member", "select public.create_member_case('Shift swap refused',current_date+30,'Other','Article 5') v"),
      "open_member_case, by the member with today's arguments": () => as("member", "select public.open_member_case(null,'Shift swap refused','Other','Article 5',null,'What happened',null,'A fair schedule',null,false,$1,'member') v", [w.cedar]),
      "open_member_case, by a Steward": () => as("steward", "select public.open_member_case($1,'Shift swap refused','Other','Article 5',null,'What happened',current_date-1,'A fair schedule','informal',false) v", [w.people.member.id]),
      "open_member_case, by a coordinator with another chapter open": () => as("coordinatorAway", "select public.open_member_case($1,'Shift swap refused','Other','Article 5',null,null,null,null,null,false) v", [w.people.member.id]),
      "attach_member_evidence_log_to_case": async () => {
        const { id } = await as("member", "select public.create_member_evidence_log_entry('other','Late pay','Three days late') v");
        await as("member", "select public.set_member_evidence_log_share($1,true) v", [id]);
        return as("member", "select public.attach_member_evidence_log_to_case($1,null,'From the log') v", [id]);
      },
      "convert_chapter_workplace_issue_to_case": async () => {
        const issue = await as("steward", "select public.save_chapter_workplace_issue(null,$1::jsonb,$2::uuid[],null,$3) v", [JSON.stringify({ chapterId: w.cedar, title: "Broken ladder", description: "A cracked rung.", worksiteUnitId: w.units.cedarUnit, raisedOn: (await rows("select (now() at time zone 'America/New_York')::date::text as day"))[0].day }), [w.people.member.id], randomUUID()]);
        return as("steward", "select public.convert_chapter_workplace_issue_to_case($1,$2,'{\"caseType\":\"Other\"}'::jsonb,$3) v", [issue.id, w.people.member.id, randomUUID()]);
      },
      "convert_member_intake_report": async () => as(w.converter, "select public.convert_member_intake_report($1,'case') v", [await report()]),
      "convert_steward_intake_report": async () => as("steward", "select public.convert_steward_intake_report($1,'case',$2,null::uuid) v", [await report(), w.cedar]),
      "open_form_as_case": async () => {
        const id = await form();
        await as("steward", "select public.approve_form($1,null) v", [id]);
        return as("steward", "select public.open_form_as_case($1) v", [id]);
      },
      "approve_and_open_case": async () => as("steward", "select public.approve_and_open_case($1,null) v", [await form()]),
    };
    const situations = {
      "with coordinators": async () => {},
      "with Stewards only": async () => {
        for (const table of ["public.organization_role_grants", "public.member_role_chapters", "public.member_roles"]) await db.query(`delete from ${table} where role='coordinator' and user_id=any($1)`, [[w.people.coordinatorAway.id, w.people.unionCoordinator.id]]);
        await db.query("delete from auth.mfa_factors where user_id=$1", [w.people.coordinator.id]);
        await db.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [w.org]);
        await db.query(OPEN_STEWARD_READING_SQL, [[w.org]]);
      },
      "with an unread notice of the hour, and a read one": async () => {
        for (const [who, read] of [["coordinator", null], ["unionCoordinator", "now()"]]) await db.query(`insert into public.member_notifications(user_id,title,body,kind,copy_key,source_chapter_id,read_at) values($1,'Earlier','Earlier','cases','case.queue.new',$2,${read})`, [w.people[who].id, w.cedar]);
      },
      "with a member of two chapters": async () => {
        await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [w.people.member.id, w.birch]);
      },
    };
    // Everything a notice leaves behind, without the ids that differ by chance.
    const notices = async () => {
      const names = new Map(Object.entries(w.people).map(([name, { id }]) => [id, name]));
      const found = await rows(`select n.user_id, n.title, n.body, n.kind, n.copy_key, n.source_chapter_id, n.notice_ballot_id, n.read_at is null as unread,
          (select jsonb_agg(jsonb_build_array(d.channel, d.status, d.last_error) order by d.channel, d.status) from public.member_notification_deliveries d where d.notification_id=n.id) as sent,
          (select jsonb_agg(jsonb_build_array(a.account_id, a.title, a.body) order by a.account_id) from private.member_notification_named_accounts a where a.notification_id=n.id) as named
        from public.member_notifications n where n.user_id=any($1)`, [Object.values(w.people).map(({ id }) => id)]);
      return found.map((row) => JSON.stringify({ ...row, user_id: names.get(row.user_id) }).replaceAll(/GR-[0-9A-Za-z-]+/gu, "GR")).sort();
    };
    async function begun() {
      const found = {};
      for (const [situation, prepare] of Object.entries(situations)) for (const [route, begin] of Object.entries(routes)) if (situation !== "with Stewards only" || !route.includes("another chapter open")) await inside(async () => {
        // The coordinator without a second step may convert nothing where it is required.
        w.converter = situation === "with Stewards only" ? "steward" : "coordinator";
        await prepare();
        await begin();
        found[`${situation}: ${route}`] = await notices();
      });
      return found;
    }

    it("sends on every way a case begins the notices the former writer sent", async () => {
      if (await superseded()) return;
      await offices();
      const now = await begun();
      // Every way tells somebody; only a Steward who takes the case with it leaves nobody to tell.
      for (const [route, found] of Object.entries(now)) if (!route.startsWith("with Stewards only")) expect([route, found.some((row) => /"case\.queue\.new/u.test(row))]).toEqual([route, true]);
      const all = Object.values(now).flat().join();
      for (const key of ["case.queue.new", "case.queue.new.other_chapter", "case.waiting.new", "case.waiting.new.other_chapter"]) expect(all).toContain(`"copy_key":"${key}"`);
      await db.query(bare(undo));
      expect(await begun()).toEqual(now);
      // A writer that forgot the caller's chapter has to show.
      await db.query(fnBody(forward, nameOf(WRITER)).replace("private.current_member_chapter() end,", "null end,"));
      expect(await inside(async () => { await as("steward", "select public.open_member_case($1,'Shift swap refused','Other','Article 5',null,null,null,null,null,true) v", [w.people.member.id]); return notices(); }))
        .not.toEqual(await inside(async () => { await db.query(fnBody(undo, nameOf(WRITER))); await as("steward", "select public.open_member_case($1,'Shift swap refused','Other','Article 5',null,null,null,null,null,true) v", [w.people.member.id]); return notices(); }));
    }, runnerTimeout(120_000));

    it("writes every notice text as before, in both languages, for two, three and four arguments", async () => {
      if (await superseded()) return;
      await offices();
      // What is sent on is compared above; without it all the texts take seconds.
      await db.query("update private.notification_controls set outbound_enabled=false where id");
      const args = JSON.stringify({ name: "Fictional member", member: "Fictional member", title: "Fictional title", notice_ballot_id: "ballot-1", chapter: "Cedar", reference: "GR-1", date: "Jan 5", count: 3 });
      const written = () => inside(async () => {
        await claims(w.people.member);
        await db.query(`do $all$ declare row record; begin
          for row in select distinct key from private.notification_copy order by key loop
            perform private.notify_member(person, row.key) from unnest(array['${w.people.coordinator.id}','${w.people.coordinatorAway.id}']::uuid[]) person;
            perform private.notify_member(person, row.key, '${args}'::jsonb) from unnest(array['${w.people.coordinator.id}','${w.people.coordinatorAway.id}']::uuid[]) person;
            perform private.notify_member(person, row.key, '${args}'::jsonb, kind) from unnest(array['${w.people.coordinator.id}','${w.people.coordinatorAway.id}']::uuid[]) person, unnest(array['cases','votes','deadlines']) kind;
            perform private.notify_member('${w.people.steward.id}', row.key, null, 'cases');
          end loop; end $all$`);
        return notices();
      });
      const now = await written();
      const [{ keys }] = await rows("select count(distinct key)::int as keys from private.notification_copy");
      expect(now).toHaveLength(keys * 11);
      await db.query(bare(undo));
      expect(await written()).toEqual(now);
    }, runnerTimeout(120_000));

    it("takes a case's chapter for the four notices of a new case only, and never shows it", async () => {
      if (await superseded()) return;
      await offices();
      await claims(w.people.member);
      const stored = async (key, kind) => {
        await db.query("delete from public.member_notifications where user_id=$1", [w.people.coordinator.id]);
        await db.query("select private.notify_member($1,$2,jsonb_build_object('notice_case_chapter_id',$3::text),$4)", [w.people.coordinator.id, key, w.birch, kind]);
        const [row] = await rows("select source_chapter_id, title || body as text from public.member_notifications where user_id=$1", [w.people.coordinator.id]);
        expect(row.text).not.toContain(w.birch);
        return row.source_chapter_id;
      };
      const four = ["case.queue.new", "case.queue.new.other_chapter", "case.waiting.new", "case.waiting.new.other_chapter"];
      for (const { key } of await rows("select distinct key from private.notification_copy order by key")) {
        expect([key, await stored(key, "cases")]).toEqual([key, four.includes(key) ? w.birch : w.cedar]);
        expect([key, await stored(key, "general")]).toEqual([key, w.cedar]);
      }
    }, runnerTimeout(60_000));
  });
});
