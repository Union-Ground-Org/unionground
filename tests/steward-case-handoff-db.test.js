// @vitest-environment node
//
// REQ-UG-MEMBER-ADVOCACY-AUDIT-20261211 (#14158), standard 1.4 AS3.
//
// A Steward hands a case to another Steward only when that Steward accepts, and
// nothing on the case is lost. Before accepting, the other Steward learns nothing
// that names the member. The member hears of every change of Steward. Two
// fictional tenants; everything is rolled back.
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";
import { storedNoticeWords } from "./helpers/stored-notice-words.js";

const NAME = "steward_case_handoff";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("Steward case handoff (static)", () => {
  const sql = stripComments(loadMigrationSql(NAME));

  it("lets a shared demo persona practise only, by the guard every case table has", () => {
    expect(sql).toMatch(/create trigger a01_guard_shared_demo_case_write before insert or update or delete on private\.case_handoffs\s+for each row execute function private\.guard_shared_demo_case_write\(\);/);
  });

  it("keeps the table closed and every function behind the session and two-step checks", () => {
    expect(sql).toContain("revoke all on private.case_handoffs from public, anon, authenticated, service_role;");
    expect(sql).not.toMatch(/create policy|grant select|grant insert|grant update/i);
    for (const signature of ["public.get_case_handoff(p_case_id uuid)", "public.list_case_handoff_offers()", "public.get_my_caseload_balance()"]) {
      const body = stripComments(fnBody(sql, signature));
      expect(body).toContain("perform private.member_pin_require_full_session();");
      expect(body).toContain("private.mfa_satisfied() is not true");
    }
  });

  it("offers a case without anything that names the member", () => {
    const body = stripComments(fnBody(sql, "public.list_case_handoff_offers()"));
    expect(body).not.toMatch(/c\.title|c\.reference|c\.user_id|h\.note|'note'|'caseId'|'member'/);
  });

  it("stores the words the website and the phones translate", () => {
    const stored = [...loadMigrationSql(NAME).matchAll(/\('(case\.[a-z_.]+)', '(en|es)', '([^']*)', '([^']*)'\)/g)]
      .map(([, key, lang, title, body]) => storedNoticeWords({ key, lang, title, body }));
    expect(stored).toHaveLength(8);
    const phone = ["../apps/mobile/src/lib/activityRows.ts", "../apps/mobile/src/lib/storedNoticeWords.ts", "../src/lib/storedNoticeWords.js"]
      .map((path) => new URL(path, import.meta.url)).filter((path) => existsSync(path)).map((path) => readFileSync(path, "utf8")).join("\n");
    for (const { key, title, body } of stored) for (const lang of ["en", "es"]) {
      const shown = stored.find((row) => row.key === key && row.lang === lang);
      const website = notificationPresentation({ id: key, kind: "cases", copy_key: key, title, body }, { lang });
      // "Open issues" takes the reader's own name for that page (tests/case-handoff.test.jsx reads the rest).
      if (key === "case.steward_changed") expect(website.title, key).toBe(shown.title);
      else expect(website, key).toEqual({ title: shown.title, body: shown.body });
      for (const words of [title, body]) expect(phone, key).toContain(words);
    }
  });

  it("puts no name and no case detail in a notice", () => {
    for (const [, words] of sql.matchAll(/\('case\.(?:steward_changed|handoff\.\w+)', '(?:en|es)', ([^\n]+)\)/g)) expect(words).not.toMatch(/\{/);
  });

  it("pins every new function in the database contract", () => {
    const row = (sig) => contract.functions.find((entry) => entry.sig === sig);
    for (const [sig, exec] of [
      ["public.get_case_handoff(p_case_id uuid)", "authenticated"],
      ["public.list_case_handoff_offers()", "authenticated"],
      ["public.save_case_handoff(p_action text, p_case_id uuid, p_handoff_id uuid, p_to uuid, p_note text, p_share_reminders boolean)", "authenticated"],
      ["public.get_my_caseload_balance()", "authenticated"],
      ["private.case_handoff_block(p_case member_cases)", ""],
      ["private.case_handoff_eligible(p_case_id uuid, p_actor uuid)", ""],
      ["private.case_handoff_open(h private.case_handoffs)", ""],
      ["private.notify_member_of_case_steward()", ""],
    ]) expect(row(sig), sig).toMatchObject({ secdef: true, exec });
  });

  it("refuses to be undone while any note is stored, also on an open offer", () => {
    const folder = new URL("../supabase/rollback/", import.meta.url);
    const undo = readFileSync(new URL(readdirSync(folder).find((file) => file.endsWith(`_${NAME}.sql`)), folder), "utf8");
    expect(undo).toContain("where status in ('pending', 'accepted') and note is not null");
    expect(undo.indexOf("errcode = '55000'")).toBeLessThan(undo.indexOf("drop table private.case_handoffs"));
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("Steward case handoff on a disposable database", () => {
  let client;
  let t;

  async function person(organization, chapter, role = null) {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,'{}')", [id, `${id}@example.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, `Proof ${id.slice(0, 8)}`]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [organization, id]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
    await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    if (role) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    }
    return id;
  }

  async function as(userId, statement, args = [], aal = "aal2") {
    const session = randomUUID();
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,$3,now(),now())", [session, userId, aal]);
    await client.query("savepoint cell");
    let result;
    try {
      await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId, role: "authenticated", aal, session_id: session })]);
      await client.query("set local role authenticated");
      const { rows } = await client.query(statement, args);
      result = { ok: true, value: rows[0]?.v ?? null, rows };
      await client.query("reset role");
      await client.query("release savepoint cell");
    } catch (error) {
      await client.query("rollback to savepoint cell");
      result = { ok: false, code: error.code || "", detail: error.detail || "", message: error.message || "" };
    }
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
    return result;
  }
  const owner = async (statement, args = []) => (await client.query(statement, args)).rows;
  const read = (userId, caseId = t.case, aal) => as(userId, "select public.get_case_handoff($1) as v", [caseId], aal);
  const offers = (userId, aal) => as(userId, "select public.list_case_handoff_offers() as v", [], aal);
  const offer = (userId, to = t.next, { caseId = t.case, note = "Meeting on Tuesday.", reminders = false } = {}) =>
    as(userId, "select public.save_case_handoff('offer', $1, null, $2, $3, $4) as v", [caseId, to, note, reminders]);
  const answer = (userId, action, id) => as(userId, "select public.save_case_handoff($1, null, $2) as v", [action, id]);
  const steward = async (caseId = t.case) => (await owner("select steward_user_id from public.member_cases where id=$1", [caseId]))[0].steward_user_id;
  const notices = async (userId, key) => (await owner("select title, body, kind from public.member_notifications where user_id=$1 and copy_key=$2", [userId, key]));
  const unavailable = { ok: false, code: "42501", detail: "case_handoff_unavailable" };
  const changed = { ok: false, code: "42501", detail: "case_handoff_changed" };
  const noReceiver = { ok: false, code: "22023", detail: "case_handoff_receiver" };

  async function openCase(member, holder, chapter = t.main, organization = t.orgA) {
    const id = randomUUID();
    await client.query(
      `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,steward_name,coordinator_user_id,deadline,created_at)
       values($1,$2,$3,'Private proof title','other',$4,$5,$6,'Before',$7,current_date + 20,now() - interval '9 days')`,
      [id, member, `GR-${id.slice(0, 8)}`, organization, chapter, holder, t.coordinator]);
    return id;
  }
  // Only authorized staff may restrict a case; that rule has its own proof.
  async function restrict(caseId) {
    await client.query("set local session_replication_role = replica");
    await client.query("update public.member_cases set is_restricted=true, restricted_by=$2, restriction_reason='Fictional restriction for this proof', restricted_at=now() where id=$1", [caseId, t.coordinator]);
    await client.query("set local session_replication_role = origin");
  }

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "steward-case-handoff-proof" });
    await client.connect();
  });
  afterAll(async () => { await client?.end(); });

  beforeEach(async () => {
    await client.query("begin");
    await client.query("set local statement_timeout = '30s'");
    t = { orgA: randomUUID(), orgB: randomUUID() };
    t.main = `sch-main-${t.orgA}`; t.east = `sch-east-${t.orgA}`; t.other = `sch-other-${t.orgB}`;
    await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$2),($3,$4,$4)", [t.orgA, `sch-${t.orgA}`, t.orgB, `sch-${t.orgB}`]);
    await client.query(
      `insert into public.chapters(id,name,slug,region,organization_id,order_index)
       values ($1,'Main Floor',$1,'proof',$4,9971), ($2,'East Dock',$2,'proof',$4,9972), ($3,'Depot',$3,'proof',$5,9973)`,
      [t.main, t.east, t.other, t.orgA, t.orgB]);
    t.member = await person(t.orgA, t.main);
    t.holder = await person(t.orgA, t.main, "steward");
    t.next = await person(t.orgA, t.main, "steward");
    t.elsewhere = await person(t.orgA, t.main, "steward");
    t.east_steward = await person(t.orgA, t.east, "steward");
    t.foreign = await person(t.orgB, t.other, "steward");
    t.coordinator = await person(t.orgA, t.main, "coordinator");
    t.admin = await person(t.orgA, t.main, "admin");
    t.unitA = randomUUID(); t.unitB = randomUUID();
    await client.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$3,$4,'Proof unit A'),($2,$3,$4,'Proof unit B')", [t.unitA, t.unitB, t.orgA, t.main]);
    await client.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [t.unitA, t.main, t.member]);
    await scopeFixtureSteward(client, t.holder, t.main, t.unitA);
    await scopeFixtureSteward(client, t.next, t.main, t.unitA);
    await scopeFixtureSteward(client, t.elsewhere, t.main, t.unitB);
    await scopeFixtureSteward(client, t.east_steward, t.east);
    await scopeFixtureSteward(client, t.foreign, t.other);
    // Steward reading off, the default: a Steward reads only the cases they hold.
    await client.query("update private.chapter_access_policies set steward_grievances=false where chapter_id = any($1)", [[t.main, t.east, t.other]]);
    t.case = await openCase(t.member, t.holder);
  }, 60000);
  afterEach(async () => { await client.query("rollback"); });

  it("lists only live Stewards of the chapter who cover the member, with how many cases each holds", async () => {
    await openCase(t.member, t.next);
    const { value } = await read(t.holder);
    expect(value).toMatchObject({ mine: true, blocked: null, pending: null, notes: [], reminders: 0 });
    expect(value.candidates).toEqual([{ id: t.next, name: `Proof ${t.next.slice(0, 8)}`, open: 1 }]);
    for (const to of [t.elsewhere, t.east_steward, t.foreign, t.coordinator, t.member, t.holder, randomUUID(), null]) {
      expect(await offer(t.holder, to), String(to)).toMatchObject(noReceiver);
    }
    // Coverage and membership are read again as the offer is written.
    await client.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [t.next, t.main]);
    expect(await offer(t.holder)).toMatchObject(noReceiver);
  });

  it("tells the other Steward what kind of case it is, and nothing that names the member", async () => {
    expect((await offer(t.holder)).ok).toBe(true);
    const listed = (await offers(t.next)).value;
    expect(listed).toHaveLength(1);
    expect(Object.keys(listed[0]).sort()).toEqual(["caseType", "dueOn", "from", "id", "sentAt", "step", "stepName"]);
    expect(JSON.stringify(listed)).not.toMatch(/GR-|Private proof title|Meeting on Tuesday/);
    expect(JSON.stringify(listed)).not.toContain(t.member);
    expect(JSON.stringify(listed)).not.toContain(t.case);
    // #15869: the step has the name the union gives it, also from a procedure for this kind of case alone: the offer
    // says the kind itself.
    expect(listed[0].stepName).toBeNull();
    const procedure = randomUUID();
    await client.query("insert into public.casework_procedures(id,organization_id,case_type,name) values ($1,$2,$3,'Fictional procedure')", [procedure, t.orgA, listed[0].caseType]);
    await client.query(`insert into public.casework_procedure_steps(procedure_id,organization_id,position,key,label,deadline_rule)
      values ($1,$2,0,$3,'Talk with the director','{"kind":"none","count":0,"from":"step_entry"}')`, [procedure, t.orgA, listed[0].step]);
    expect((await offers(t.next)).value).toEqual([{ ...listed[0], stepName: "Talk with the director" }]);
    // Being asked opens nothing.
    expect(await read(t.next)).toMatchObject(unavailable);
    expect((await as(t.next, "select id from public.member_cases where id=$1", [t.case])).rows).toEqual([]);
    expect(await steward()).toBe(t.holder);
    expect(await notices(t.member, "case.steward_changed")).toEqual([]);
    expect(await notices(t.next, "case.handoff.offered")).toEqual([{ title: "A committee member asks you to take over an issue", body: "Open your issue list to accept or decline.", kind: "cases" }]);
    for (const who of [t.holder, t.elsewhere, t.east_steward, t.foreign]) expect((await offers(who)).value).toEqual([]);
    for (const who of [t.member, t.coordinator, t.admin]) expect(await offers(who)).toMatchObject({ ok: false, code: "42501" });
  });

  it("moves the case with its deadline and note on acceptance, and tells the member and the giver", async () => {
    await client.query("update public.member_profiles set language='es' where id=$1", [t.member]);
    const before = (await owner("select deadline, coordinator_user_id, reference, title from public.member_cases where id=$1", [t.case]))[0];
    const sent = (await offer(t.holder)).value;
    const taken = await answer(t.next, "accept", sent.id);
    expect(taken.value).toEqual({ id: sent.id, status: "accepted", caseId: t.case });
    const after = (await owner("select deadline, coordinator_user_id, reference, title, steward_user_id, steward_name from public.member_cases where id=$1", [t.case]))[0];
    expect(after).toMatchObject({ ...before, steward_user_id: t.next, steward_name: `Proof ${t.next.slice(0, 8)}` });
    const theirs = (await read(t.next)).value;
    expect(theirs).toMatchObject({ mine: true, pending: null });
    expect(theirs.notes).toMatchObject([{ note: "Meeting on Tuesday.", from: `Proof ${t.holder.slice(0, 8)}`, to: `Proof ${t.next.slice(0, 8)}` }]);
    // The giver's access ends with the case; the coordinator can still read the note.
    expect(await read(t.holder)).toMatchObject(unavailable);
    const seen = (await read(t.coordinator)).value;
    expect(seen).toMatchObject({ mine: false, candidates: [], notes: [{ note: "Meeting on Tuesday." }] });
    expect(await notices(t.member, "case.steward_changed")).toEqual([{ title: "Hay un cambio de miembro del comité en tu asunto",
      body: "Abre Asuntos para ver quién lo lleva ahora. Sus pasos, plazos, notas y documentos se quedan en el asunto.", kind: "cases" }]);
    expect(await notices(t.holder, "case.handoff.accepted")).toHaveLength(1);
    const audit = await owner("select actor_id, before_assignment, after_assignment from public.member_case_assignment_audit where case_id=$1", [t.case]);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor_id: t.next, before_assignment: { stewardUserId: t.holder }, after_assignment: { stewardUserId: t.next, coordinatorUserId: t.coordinator } });
    // A lost reply gets the same answer, and nothing is sent twice.
    expect((await answer(t.next, "accept", sent.id)).value).toEqual({ id: sent.id, status: "accepted", caseId: t.case });
    expect(await notices(t.member, "case.steward_changed")).toHaveLength(1);
  });

  it("tells the member once, also when both Stewards write to them about the case", async () => {
    // Messages about a case are migration 20261221037000; without it the handoff alone is counted.
    const [{ messages }] = await owner("select to_regprocedure('public.send_steward_message(text,uuid,uuid,text,uuid)') is not null as messages");
    const share = (from) => as(from, "select public.send_steward_message('member_share', $1, $2, 'What we ask for at the meeting.', $3) as v", [t.case, t.member, randomUUID()]);
    const told = async () => (await owner("select id::text, copy_key from public.member_notifications where user_id=$1", [t.member]));
    if (messages) expect(await share(t.holder)).toMatchObject({ ok: true });
    const before = new Set((await told()).map((row) => row.id));
    const sent = (await offer(t.holder)).value;
    expect(await answer(t.next, "accept", sent.id)).toMatchObject({ ok: true });
    expect((await told()).filter((row) => !before.has(row.id)).map((row) => row.copy_key)).toEqual(["case.steward_changed"]);
    if (!messages) return;
    // From then on only the new Steward writes about the case, and that is no second notice of a change.
    expect(await share(t.holder)).toMatchObject({ ok: false, code: "42501" });
    expect(await share(t.next)).toMatchObject({ ok: true });
    expect(await notices(t.member, "case.steward_changed")).toHaveLength(1);
  });

  it("keeps the note for the Steward after next, and when the giver's account is gone", async () => {
    const sent = (await offer(t.holder)).value;
    await answer(t.next, "accept", sent.id);
    await client.query("update private.case_handoffs set from_steward_id=null where id=$1", [sent.id]);
    expect((await read(t.next)).value.notes).toMatchObject([{ note: "Meeting on Tuesday.", from: null }]);
    await client.query("update public.member_cases set steward_user_id=$2 where id=$1", [t.case, t.holder]);
    expect((await read(t.holder)).value.notes).toHaveLength(1);
    expect(await read(t.next)).toMatchObject(unavailable);
  });

  // The two people point at member_profiles, which goes with the account, and not
  // at auth.users, which every sign-in writes.
  it("lets an account be deleted: the person is taken out, the case keeps its note, and a deleted member's case takes its handoffs along", async () => {
    const keys = await owner(`select conname, confrelid::regclass::text as parent, confdeltype as action from pg_constraint
      where conrelid='private.case_handoffs'::regclass and contype='f' order by conname`);
    expect(keys.map((key) => key.parent)).not.toContain("auth.users");
    expect(keys.filter((key) => key.conname.includes("steward"))).toMatchObject([{ parent: "member_profiles", action: "n" }, { parent: "member_profiles", action: "n" }]);
    const row = async (id) => (await owner("select from_steward_id, to_steward_id, note, status from private.case_handoffs where id=$1", [id]))[0];
    const remove = (id) => client.query("delete from auth.users where id=$1", [id]);

    // An offer to somebody whose account goes: still the giver's to take back.
    const later = await person(t.orgA, t.main, "steward");
    await scopeFixtureSteward(client, later, t.main, t.unitA);
    const second = await openCase(t.member, t.holder);
    const open = (await offer(t.holder, later, { caseId: second })).value;
    await remove(later);
    expect(await row(open.id)).toMatchObject({ from_steward_id: t.holder, to_steward_id: null, status: "pending" });
    expect((await read(t.holder, second)).value.pending).toMatchObject({ id: open.id, to: null });
    expect((await answer(t.holder, "cancel", open.id)).value).toMatchObject({ status: "cancelled" });

    // The giver's account goes after one handoff and during another.
    const sent = (await offer(t.holder)).value;
    await answer(t.next, "accept", sent.id);
    const waiting = (await offer(t.holder, t.next, { caseId: second })).value;
    await remove(t.holder);
    expect(await row(sent.id)).toEqual({ from_steward_id: null, to_steward_id: t.next, note: "Meeting on Tuesday.", status: "accepted" });
    expect((await read(t.next)).value.notes).toMatchObject([{ note: "Meeting on Tuesday.", from: null }]);
    expect(await row(waiting.id)).toMatchObject({ from_steward_id: null, to_steward_id: t.next });
    expect((await offers(t.next)).value).toEqual([]);
    // Also from a screen that still shows it, the case has no Steward now and nobody takes it by an old offer.
    for (const action of ["accept", "decline"]) expect(await answer(t.next, action, waiting.id)).toMatchObject(changed);
    expect(await steward(second)).toBeNull();

    // The member's account: their cases go, and every handoff of them.
    await remove(t.member);
    expect(await owner("select id from private.case_handoffs where organization_id=$1", [t.orgA])).toEqual([]);
  });

  it("moves the giver's private reminders on the case only when the giver says so", async () => {
    const add = (caseId) => client.query("insert into private.steward_private_reminders(owner_id,organization_id,title,remind_on,case_id,attached_at) values($1,$2,'Call the witness',current_date + 3,$3,case when $3::uuid is not null then now() end)", [t.holder, t.orgA, caseId]);
    await add(t.case); await add(null);
    expect((await read(t.holder)).value.reminders).toBe(1);
    const owners = async () => (await owner("select owner_id from private.steward_private_reminders where organization_id=$1 order by case_id nulls last", [t.orgA])).map((row) => row.owner_id);
    await answer(t.next, "accept", (await offer(t.holder)).value.id);
    expect(await owners()).toEqual([t.holder, t.holder]);
    // Back again, this time with the reminders: the one that was there, not one added after the offer.
    await client.query("update public.member_cases set steward_user_id=$2 where id=$1", [t.case, t.holder]);
    const sent = (await offer(t.holder, t.next, { reminders: true })).value;
    await client.query("insert into private.steward_private_reminders(owner_id,organization_id,title,remind_on,case_id,attached_at) values($1,$2,'Only for me',current_date + 3,$3,now() + interval '1 minute')", [t.holder, t.orgA, t.case]);
    await answer(t.next, "accept", sent.id);
    expect(await owner("select title, owner_id from private.steward_private_reminders where organization_id=$1 and case_id is not null order by title", [t.orgA]))
      .toEqual([{ title: "Call the witness", owner_id: t.next }, { title: "Only for me", owner_id: t.holder }]);
  });

  it("changes nothing when the offer is declined or taken back", async () => {
    const first = (await offer(t.holder)).value;
    expect((await offer(t.holder)).value).toEqual(first);
    expect(await offer(t.holder, t.next, { note: "Another note" })).toMatchObject({ ok: false, detail: "case_handoff_pending" });
    expect((await read(t.holder)).value.pending).toMatchObject({ id: first.id, to: `Proof ${t.next.slice(0, 8)}` });
    for (const who of [t.holder, t.elsewhere, t.foreign, t.coordinator, t.member]) expect((await answer(who, "accept", first.id)).ok).toBe(false);
    expect((await answer(t.next, "decline", first.id)).value).toMatchObject({ status: "declined", caseId: null });
    expect(await notices(t.holder, "case.handoff.declined")).toHaveLength(1);
    expect(await answer(t.next, "accept", first.id)).toMatchObject(changed);
    const second = (await offer(t.holder)).value;
    expect(await answer(t.next, "cancel", second.id)).toMatchObject(changed);
    expect((await answer(t.holder, "cancel", second.id)).value.status).toBe("cancelled");
    expect(await answer(t.next, "accept", second.id)).toMatchObject(changed);
    expect((await offers(t.next)).value).toEqual([]);
    expect(await steward()).toBe(t.holder);
    expect(await notices(t.member, "case.steward_changed")).toEqual([]);
  });

  it("ends an offer when the case moves another way, and lets the new Steward offer it", async () => {
    const stale = (await offer(t.holder)).value;
    const assigned = await as(t.coordinator, "select public.assign_member_case($1,$2,$3) as v", [t.case, t.next, t.coordinator]);
    expect(assigned.ok).toBe(true);
    // The member hears of a Grievance coordinator's change too.
    expect(await notices(t.member, "case.steward_changed")).toHaveLength(1);
    expect((await offers(t.next)).value).toEqual([]);
    expect(await answer(t.next, "accept", stale.id)).toMatchObject(changed);
    // Nobody is told that a case is "still yours" which they no longer hold.
    expect(await answer(t.next, "decline", stale.id)).toMatchObject(changed);
    expect(await notices(t.holder, "case.handoff.declined")).toEqual([]);
    expect(await offer(t.holder)).toMatchObject(unavailable);
    expect((await offer(t.next, t.holder)).ok).toBe(true);
    expect(await owner("select status from private.case_handoffs where id=$1", [stale.id])).toEqual([{ status: "cancelled" }]);
  });

  it("does not bring an ended offer back when the case returns to its giver", async () => {
    const old = (await offer(t.holder)).value;
    await client.query("update private.case_handoffs set created_at = created_at - interval '1 minute' where id=$1", [old.id]);
    for (const to of [t.next, t.holder]) expect((await as(t.coordinator, "select public.assign_member_case($1,$2,$3) as v", [t.case, to, t.coordinator])).ok).toBe(true);
    expect(await steward()).toBe(t.holder);
    expect((await offers(t.next)).value).toEqual([]);
    expect((await read(t.holder)).value.pending).toBeNull();
    for (const action of ["accept", "decline"]) expect(await answer(t.next, action, old.id)).toMatchObject(changed);
    const again = (await offer(t.holder)).value;
    expect(again.id).not.toBe(old.id);
    expect(await owner("select status from private.case_handoffs where id=$1", [old.id])).toEqual([{ status: "cancelled" }]);
    expect((await answer(t.next, "accept", again.id)).value).toMatchObject({ status: "accepted", caseId: t.case });
  });

  it("refuses acceptance once the receiver no longer covers the member", async () => {
    const sent = (await offer(t.holder)).value;
    await client.query("delete from private.chapter_unit_members where user_id=$1", [t.member]);
    expect((await offers(t.next)).value).toEqual([]);
    expect(await answer(t.next, "accept", sent.id)).toMatchObject(changed);
    expect(await steward()).toBe(t.holder);
  });

  it("leaves a restricted and a closed case to the Grievance coordinator", async () => {
    await restrict(t.case);
    expect((await read(t.holder)).value).toMatchObject({ blocked: "restricted", candidates: [] });
    expect(await offer(t.holder)).toMatchObject({ ok: false, detail: "case_handoff_blocked" });
    const closed = await openCase(t.member, t.holder);
    await client.query("update public.member_cases set status='resolved' where id=$1", [closed]);
    expect((await read(t.holder, closed)).value).toMatchObject({ blocked: "closed", candidates: [] });
    expect(await offer(t.holder, t.next, { caseId: closed })).toMatchObject({ ok: false, detail: "case_handoff_blocked" });
  });

  it("refuses everyone who does not hold the case, their own case, and a session without two steps, with one answer", async () => {
    const own = await openCase(t.holder, t.holder);
    for (const [who, caseId] of [[t.next, t.case], [t.elsewhere, t.case], [t.east_steward, t.case], [t.foreign, t.case], [t.member, t.case], [t.holder, own], [t.holder, randomUUID()]]) {
      expect(await read(who, caseId)).toMatchObject(unavailable);
    }
    expect(await offer(t.holder, t.next, { caseId: own })).toMatchObject(unavailable);
    expect(await offer(t.holder, t.next, { caseId: randomUUID() })).toMatchObject(unavailable);
    expect(await offer(t.next, t.elsewhere)).toMatchObject(unavailable);
    expect(await offer(t.coordinator)).toMatchObject({ ok: false, code: "42501" });
    expect(await read(t.holder, t.case, "aal1")).toMatchObject({ ok: false, code: "42501" });
    expect(await offers(t.next, "aal1")).toMatchObject({ ok: false, code: "42501" });
    expect((await as(t.holder, "select * from private.case_handoffs")).ok).toBe(false);
  });

  it("bounds the note, and stores an empty one as none", async () => {
    expect(await offer(t.holder, t.next, { note: "x".repeat(2001) })).toMatchObject({ ok: false, detail: "case_handoff_note" });
    const sent = (await offer(t.holder, t.next, { note: "   \n " })).value;
    await answer(t.next, "accept", sent.id);
    expect((await read(t.next)).value.notes).toEqual([]);
  });

  it("gives a Steward their own load beside the average of the whole chapter, also when they see one unit", async () => {
    const balance = (who, aal) => as(who, "select public.get_my_caseload_balance() as v", [], aal);
    const far = await person(t.orgA, t.main);
    await client.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [t.unitB, t.main, far]);
    // The holder's case (due in 20 days) with a step that was due, another past its own day, a closed one and their own.
    await client.query("insert into public.casework_deadlines(case_id,organization_id,chapter_id,label,kind,due_at,time_zone,status,created_by) values ($1,$2,$3,'Step 1','response',now() - interval '3 days','America/New_York','active',$4)", [t.case, t.orgA, t.main, t.holder]);
    const past = await openCase(t.member, t.holder);
    await client.query("update public.member_cases set deadline = current_date - 5 where id=$1", [past]);
    await client.query("update public.member_cases set status='resolved' where id=$1", [await openCase(t.member, t.holder)]);
    await openCase(t.holder, t.holder);
    // Seven cases of members the holder's unit does not reach, all with one colleague.
    for (let n = 0; n < 7; n += 1) await openCase(far, t.elsewhere);
    expect((await balance(t.holder)).value).toEqual({ open: 2, overdue: 2, average: 3 });
    expect((await balance(t.next)).value).toEqual({ open: 0, overdue: 0, average: 3 });
    // With two Stewards the average would be the other one's count.
    await client.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [t.next, t.main]);
    expect((await balance(t.holder)).value).toEqual({ open: 2, overdue: 2, average: null });
    for (const who of [t.member, t.coordinator, t.admin, t.next]) expect(await balance(who)).toMatchObject({ ok: false, code: "42501" });
    expect(await balance(t.holder, "aal1")).toMatchObject({ ok: false, code: "42501" });
  });

  it("sends the member one notice for several cases moved together, and none for a seed or for a case just opened", async () => {
    const second = await openCase(t.member, t.holder);
    const row = (caseId, from, to) => client.query("insert into public.member_case_assignment_audit(case_id,actor_id,actor_name,before_assignment,after_assignment) values($1,$2,'Proof',$3,$4)",
      [caseId, t.coordinator, JSON.stringify({ stewardUserId: from }), JSON.stringify({ stewardUserId: to })]);
    await row(t.case, t.holder, t.next);
    expect(await notices(t.member, "case.steward_changed")).toEqual([]);
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: t.coordinator, role: "authenticated", aal: "aal2" })]);
    await row(t.case, t.next, t.next);
    expect(await notices(t.member, "case.steward_changed")).toEqual([]);
    await row(t.case, t.holder, t.next);
    await row(second, t.holder, null);
    expect(await notices(t.member, "case.steward_changed")).toHaveLength(1);
    await client.query("delete from public.member_notifications where user_id=$1", [t.member]);
    const opened = await openCase(t.member, t.holder);
    await client.query("update public.member_cases set created_at=now() where id=$1", [opened]);
    await row(opened, null, t.holder);
    expect(await notices(t.member, "case.steward_changed")).toEqual([]);
    await client.query("select set_config('request.jwt.claims','',true)");
  });
});
