// @vitest-environment node
//
// An earlier access fix
// (#16131). Members read that an organization's Advisor, Admin and President see
// a case's details and history, but not its notes, documents or attached
// entries. With one ordinary, one restricted and one hidden-identity case this
// proves for each role: details and history answer as before, words written in a
// case and what is attached to it answer only who can open the case, and what is
// withheld says so. Every person is fictional and every write rolls back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const FRAGMENT = "case_words_and_changes_ask_who_can_open_the_case";
const NAME = findMigrationName(FRAGMENT);
const rollbackSql = readFileSync(new URL(`../supabase/rollback/${NAME}`, import.meta.url), "utf8");
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const OFFICERS = ["advisor", "admin", "vp"];
const KINDS = ["ordinary", "restricted", "hidden"];

describe("the migration file", () => {
  it("passes the hosted transaction parser, both ways, and opens only the three helpers a row policy asks", () => {
    const sql = loadMigrationSql(FRAGMENT);
    expect(sourceTransactionProblem(sql)).toBeNull();
    expect(sourceTransactionProblem(rollbackSql)).toBeNull();
    expect([...sql.matchAll(/^grant execute on function ([\w.]+)/gmu)].map((match) => match[1]).sort())
      .toEqual(["private.case_words_open", "private.contact_version_open", "private.retaliation_pattern_open"]);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("words in a case ask who can open it", () => {
  let client;
  const w = { org: randomUUID(), cases: {}, category: null };
  const chapter = `case-words-${w.org.slice(0, 8)}`;
  const other = `${chapter}-other`;
  const people = {};

  async function person(label, roles = [], { chapterRole = null, at = chapter } = {}) {
    const user = randomUUID();
    const session = randomUUID();
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, `${user}@example.invalid`]);
    await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
    await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic factor','totp','verified',now(),now())", [randomUUID(), user]);
    if (!people.owner) {
      await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [w.org, chapter, user]);
      for (const [name, order] of [[chapter, 9944], [other, 9945]]) {
        await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,$3)", [name, w.org, order]);
      }
    }
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [w.org, user]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, at]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, at]);
    for (const role of roles) {
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [w.org, user, role]);
    }
    if (chapterRole) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [user, chapterRole, at]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [user, chapterRole, at]);
    }
    people[label] = { id: user, session };
  }
  const claim = (who) => client.query("select set_config('request.jwt.claims',$1,true)",
    [JSON.stringify({ role: "authenticated", sub: who.id, session_id: who.session, aal: "aal2" })]);
  async function kept(label, sql, params = []) {
    await claim(people[label]);
    await client.query("set local role authenticated");
    const { rows } = await client.query(sql, params);
    await client.query("reset role");
    return rows;
  }
  // One call under its own savepoint: its rows, or the refusal's code.
  async function ask(label, sql, params = []) {
    await client.query("savepoint ask");
    try { return await kept(label, sql, params); }
    catch (error) { await client.query("rollback to savepoint ask"); return { refused: error.code }; }
  }
  const value = async (label, sql, params) => { const rows = await ask(label, sql, params); return rows.refused ? rows : rows[0].v; };
  const words = (kind, what) => `Secret ${what} ${kind}`;
  const table = (name, kind) => [`select * from public.${name} where case_id=$1`, [w.cases[kind].id]];

  // A case whose own member is a Steward and which another Steward works.
  async function ownCase(run) {
    await client.query("savepoint own_case");
    const c = { id: randomUUID(), mine: randomUUID(), other: randomUUID() };
    await client.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,coordinator_user_id,step,status,is_restricted,deadline)
      values($1,$2,'WORDS-OWN','Own case','Discipline',$3,$4,$5,$6,'Step 2','active',false,current_date + 3)`, [c.id, people.grievant.id, w.org, chapter, people.steward.id, people.coordinator.id]);
    c.entry = (await kept("coordinator", "select (public.casework_log_management_behavior($1,'Standing manager',null,null,now(),$2,$3)).id v", [c.id, w.category, "Note on the manager"]))[0].v;
    await kept("coordinator", "select public.casework_add_management_addendum($1,'Addendum to it')", [c.entry]);
    for (const [report, reporter] of [[c.mine, people.grievant.id], [c.other, people.owner.id]]) {
      await client.query(`insert into public.casework_retaliation_reports(id,organization_id,chapter_id,reporter_user_id,case_id,incident_at,management_person,protected_activity,adverse_action,idempotency_key)
        values($1,$2,$3,$4,$5,now() - interval '3 days','[encrypted]','[encrypted]','[encrypted]',gen_random_uuid())`, [report, w.org, chapter, reporter, c.id]);
    }
    await run(c);
    await client.query("rollback to savepoint own_case");
  }
  // Reports are planted without their envelope. The file and its undo check the triggers, so they run with it on.
  const envelopes = async (state) => {
    for (const name of ["casework_retaliation_reports", "casework_retaliation_patterns"]) await client.query(`alter table public.${name} ${state} trigger sensitive_envelopes`);
  };
  const staffWordsClosedToItsMember = (when) => ownCase(async (c) => {
    const read = async (label) => ({
      notes: (await ask(label, "select id from public.casework_management_entries where case_id=$1", [c.id])).length,
      addenda: (await ask(label, "select id from public.casework_management_addenda where entry_id=$1", [c.entry])).length,
      reports: (await ask(label, "select id from public.casework_retaliation_reports where case_id=$1", [c.id])).map((row) => row.id).sort(),
    });
    expect(await read("grievant"), when).toEqual({ notes: 0, addenda: 0, reports: [c.mine] });
    expect(await read("coordinator"), when).toEqual({ notes: 1, addenda: 1, reports: [c.mine, c.other].sort() });
  });

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "case-words-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '180s'");
    await client.query("set local lock_timeout = '15s'");
    await person("owner");
    await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [w.org]);
    await person("steward", ["steward"]);
    // A Steward too, but in the case below its own member.
    await person("grievant", ["steward"]);
    await person("coordinator", ["coordinator"]);
    await person("covering", [], { chapterRole: "coordinator" });
    for (const role of OFFICERS) await person(role, [role]);
    await person("adminCoordinator", ["admin"], { chapterRole: "coordinator" });
    for (const [n, kind] of KINDS.entries()) {
      const id = randomUUID();
      w.cases[kind] = { id };
      await client.query(
        `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,coordinator_user_id,step,status,is_restricted,deadline,restriction_reason,restricted_at,restricted_by)
         values($1,$2,$3,$4,'Discipline',$5,$6,$7,$8,'Step 2','active',$9,current_date + 3,case when $9 then 'Proof restriction' end,case when $9 then now() end,case when $9 then $8::uuid end)`,
        [id, people.owner.id, `WORDS-${n}`, words(kind, "title"), w.org, chapter, people.steward.id, people.coordinator.id, kind === "restricted"]);
    }
    await client.query("insert into private.case_identity_privacy(case_id) values($1)", [w.cases.hidden.id]);
    await migrateLegacyStewardFixtures(client);
    w.category = (await client.query("select (private.organization_setting_text_list($1,'lists.casework.management_behavior_categories'))[1] v", [w.org])).rows[0].v;
    await envelopes("disable");
    const pattern = async (reports, label, count = reports.length) => {
      const id = randomUUID();
      await client.query("insert into public.casework_retaliation_patterns(id,organization_id,chapter_id,fingerprint,subject_label,report_count) values($1::uuid,$2,$3,$1::uuid::text,$4,$5)", [id, w.org, chapter, label, count]);
      for (const report of reports) await client.query("insert into public.casework_retaliation_pattern_reports(pattern_id,report_id,organization_id) values($1,$2,$3)", [id, report, w.org]);
      await client.query("insert into public.casework_retaliation_pattern_notes(pattern_id,organization_id,body,created_by) values($1,$2,$3,$4)", [id, w.org, `Note on ${label}`, people.coordinator.id]);
      return id;
    };
    for (const kind of KINDS) {
      const c = w.cases[kind];
      await client.query("insert into public.steward_email_intakes(chapter_id,provider_message_digest,from_address,subject,body_text,received_at,routed_case_id) values($1,encode(extensions.digest($2,'sha256'),'hex'),$3,$4,$5,now(),$6)",
        [chapter, `words-${c.id}`, `${kind}@example.invalid`, words(kind, "subject"), words(kind, "email"), c.id]);
      c.contact = (await client.query("insert into public.chapter_contact_log(organization_id,chapter_id,subject_user_id,contact_kind,channel,purpose,summary,outcome,occurred_at,case_id,created_by) values($1,$2,$3,'member','phone',$4,$5,$6,now(),$7,$8) returning id",
        [w.org, chapter, people.owner.id, words(kind, "purpose"), words(kind, "summary"), words(kind, "outcome"), c.id, people.coordinator.id])).rows[0].id;
      c.entry = (await kept("coordinator", "select (public.casework_log_management_behavior($1,'Standing manager',null,null,now(),$2,$3)).id v", [c.id, w.category, words(kind, "behaviour in a meeting")]))[0].v;
      await kept("coordinator", "select public.casework_add_management_addendum($1,$2)", [c.entry, words(kind, "addendum")]);
      c.request = (await kept("coordinator", "select public.casework_log_information_request($1,'Shift schedules',current_date - 3,current_date + 5) v", [c.id]))[0].v.id;
      await kept("coordinator", "select public.casework_record_information_response($1,current_date - 1,$2)", [c.request, words(kind, "answer")]);
      // Two reports: a pattern is drawn from at least two.
      c.report = randomUUID();
      const second = randomUUID();
      for (const report of [c.report, second]) {
        await client.query(`insert into public.casework_retaliation_reports(id,organization_id,chapter_id,reporter_user_id,case_id,incident_at,management_person,protected_activity,adverse_action,idempotency_key)
          values($1,$2,$3,$4,$5,now() - interval '3 days','[encrypted]','[encrypted]','[encrypted]',gen_random_uuid())`, [report, w.org, chapter, people.owner.id, c.id]);
      }
      c.pattern = await pattern([c.report, second], `Pattern ${kind}`);
    }
    w.mixed = await pattern([w.cases.ordinary.report, w.cases.restricted.report], "Pattern mixed");
    w.gone = await pattern([], "Pattern of deleted reports", 2);
  }, 240000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("nothing of the case itself changes: its window and its history answer as before", async () => {
    const opens = async (label) => (await ask(label, "select id from public.member_cases where id = any($1::uuid[])", [KINDS.map((kind) => w.cases[kind].id)])).length;
    for (const [label, window] of [["owner", 3], ["steward", 3], ["coordinator", 3], ["covering", 1], ["advisor", 0], ["admin", 0], ["vp", 0]]) expect(await opens(label), label).toBe(window);
    for (const kind of KINDS) {
      for (const label of ["admin", "vp", "coordinator", "steward"]) {
        expect((await ask(label, "select * from public.casework_case_history($1,100,null)", [w.cases[kind].id])).length, `${label} ${kind}`).toBeGreaterThan(0);
      }
      expect((await ask("advisor", "select * from public.casework_case_history($1,100,null)", [w.cases[kind].id])).length > 0, kind).toBe(kind !== "restricted");
    }
  });

  it("the history gives the three no notes on managers and no retaliation report", async () => {
    for (const label of OFFICERS) for (const kind of KINDS) {
      const text = JSON.stringify(await ask(label, "select * from public.casework_case_history($1,100,null)", [w.cases[kind].id]));
      // That an addendum was added stays in the history; its words and the entry itself do not.
      expect(text, `${label} ${kind}`).not.toMatch(/Secret (?:behaviour in a meeting|addendum)|"casework_(?:management_entries|management_addenda|retaliation_reports)"/);
    }
    const open = JSON.stringify(await ask("coordinator", "select * from public.casework_case_history($1,100,null)", [w.cases.restricted.id]));
    for (const part of [words("restricted", "behaviour in a meeting"), words("restricted", "addendum"), '"casework_retaliation_reports"']) expect(open).toContain(part);
  });

  it.each(KINDS)("emails, reports, notes on managers and answers of a %s case are closed to the three and open to who works it", async (kind) => {
    const c = w.cases[kind];
    for (const label of OFFICERS) {
      expect(await ask(label, "select public.list_case_steward_emails($1) v", [c.id]), label).toEqual({ refused: "P0002" });
      for (const name of ["casework_retaliation_reports", "casework_management_entries"]) expect(await ask(label, ...table(name, kind)), `${label} ${name}`).toEqual([]);
      expect(await ask(label, "select * from public.casework_management_addenda where entry_id=$1", [c.entry]), label).toEqual([]);
      const requests = await value(label, "select public.casework_list_information_requests($1) v", [c.id]);
      if (label === "advisor" && kind === "restricted") expect(requests).toEqual({ refused: "P0002" });
      else expect(requests, label).toEqual([expect.objectContaining({ asked: "Shift schedules", status: "answered", responseNote: null, answerWithheld: true, files: [] })]);
    }
    for (const label of ["steward", "coordinator"]) {
      expect(JSON.stringify(await value(label, "select public.list_case_steward_emails($1) v", [c.id])), label).toContain(words(kind, "email"));
      for (const [name, rows] of [["casework_retaliation_reports", 2], ["casework_management_entries", 1]]) expect((await ask(label, ...table(name, kind))).length, `${label} ${name}`).toBe(rows);
      expect((await ask(label, "select * from public.casework_management_addenda where entry_id=$1", [c.entry])).length, label).toBe(1);
      expect(await value(label, "select public.casework_list_information_requests($1) v", [c.id]), label)
        .toEqual([expect.objectContaining({ responseNote: words(kind, "answer"), answerWithheld: false })]);
    }
  });

  it("a Steward who is the case's own member opens it, and reads no note on managers, no addendum and no other person's report in it", async () => {
    await ownCase(async (c) => {
      // Both doors stand open to this person: only the former staff question closes the words.
      await claim(people.grievant);
      expect((await client.query("select private.member_has_chapter_staff_grant($1,array['steward']) staff, private.case_words_open($2) opens, private.casework_staff_can_read($2) reads", [chapter, c.id])).rows[0])
        .toEqual({ staff: true, opens: true, reads: false });
    });
    await staffWordsClosedToItsMember("with the file");
  });

  it("the coordinator of the unit the member left still reads the words of the running case, the coordinator of another unit none", async () => {
    // #16048: a running case stays with the coordinator of the unit its member left.
    await client.query("savepoint left_unit");
    const units = { formerUnit: randomUUID(), otherUnit: randomUUID() };
    for (const [label, unit] of Object.entries(units)) {
      await person(label, [], { chapterRole: "coordinator" });
      await client.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,$4)", [unit, w.org, chapter, `Fictional ${label}`]);
      await client.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'coordinator',$3)", [people[label].id, chapter, unit]);
    }
    await client.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [units.formerUnit, chapter, people.owner.id]);
    await client.query("set local session_replication_role = replica");
    await client.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [people.owner.id, chapter]);
    await client.query("set local session_replication_role = origin");
    const c = w.cases.ordinary;
    for (const [label, rows] of [["formerUnit", 1], ["otherUnit", 0]]) {
      expect((await ask(label, ...table("casework_management_entries", "ordinary"))).length, label).toBe(rows);
      expect((await ask(label, "select id from public.casework_management_addenda where entry_id=$1", [c.entry])).length, label).toBe(rows);
      expect((await ask(label, ...table("casework_retaliation_reports", "ordinary"))).length, label).toBe(2 * rows);
      const emails = await value(label, "select public.list_case_steward_emails($1) v", [c.id]);
      if (rows) expect(JSON.stringify(emails)).toContain(words("ordinary", "email"));
      else expect(emails).toEqual({ refused: "P0002" });
    }
    await client.query("rollback to savepoint left_unit");
  });

  it("a pattern answers only who may read every report in it, and its links and notes follow", async () => {
    const seen = async (label) => {
      const labels = (await ask(label, "select subject_label from public.casework_retaliation_patterns where organization_id=$1", [w.org])).map((row) => row.subject_label).sort();
      const notes = (await ask(label, "select body from public.casework_retaliation_pattern_notes where organization_id=$1", [w.org])).map((row) => row.body.replace("Note on ", "")).sort();
      expect(notes, label).toEqual(labels);
      return labels;
    };
    for (const label of OFFICERS) expect(await seen(label), label).toEqual([]);
    expect(await seen("coordinator")).toEqual(["Pattern hidden", "Pattern mixed", "Pattern of deleted reports", "Pattern ordinary", "Pattern restricted"]);
    // Covers the chapter: the ordinary case only, so not the mixed pattern.
    expect(await seen("covering")).toEqual(["Pattern of deleted reports", "Pattern ordinary"]);
    for (const label of OFFICERS) {
      expect(await ask(label, "select public.casework_review_retaliation_pattern($1,'dismissed',null,null)", [w.cases.ordinary.pattern]), label).toHaveProperty("refused");
      expect(await ask(label, "select id from public.sensitive_pattern_source($1,null)", [chapter]), label).toEqual([]);
    }
    expect(await ask("covering", "select public.casework_review_retaliation_pattern($1,'investigating',null,null)", [w.cases.ordinary.pattern])).toHaveLength(1);
  });

  it("the staff list of what to do next refuses the Admin role, and an Admin who coordinates gets only cases they can open", async () => {
    expect(await value("admin", "select public.get_case_queue_next_actions('admin',50) v")).toEqual({ refused: "42501" });
    const both = await value("adminCoordinator", "select public.get_case_queue_next_actions('coordinator',100) v");
    expect(both.enabled).toBe(true);
    const listed = new Set(both.items.map((item) => item.caseId));
    const opened = new Set((await ask("adminCoordinator", "select id from public.member_cases where organization_id=$1", [w.org])).map((row) => row.id));
    expect([...listed].filter((id) => !opened.has(id))).toEqual([]);
    expect((await value("coordinator", "select public.get_case_queue_next_actions('coordinator',100) v")).items.length).toBeGreaterThan(0);
  });

  it("the chapter's email inbox keeps an attached email in the list and withholds its words from who cannot open the case", async () => {
    const inbox = async (label) => (await value(label, "select public.list_steward_email_intakes('all',100) v"));
    const admin = await inbox("admin");
    expect(admin).toHaveLength(3);
    for (const row of admin) expect(row).toMatchObject({ from: null, subject: null, text: null, textWithheld: true, caseAttached: true });
    const steward = await inbox("steward");
    expect(steward.map((row) => row.text).sort()).toEqual(KINDS.map((kind) => words(kind, "email")).sort());
    expect(steward.every((row) => row.textWithheld === false)).toBe(true);
  });

  it("the contact log keeps the entry, its date and channel, and withholds the words; a private case also keeps whom", async () => {
    for (const label of OFFICERS) {
      const { contacts } = await value(label, "select public.get_institutional_records_workspace() v");
      const mine = Object.fromEntries(contacts.map((row) => [row.id, row]));
      for (const kind of KINDS) {
        const row = mine[w.cases[kind].contact];
        if (label === "advisor" && kind === "restricted") { expect(row).toBeUndefined(); continue; }
        expect(row, `${label} ${kind}`).toMatchObject({ purpose: null, summary: null, outcome: null, textWithheld: true, channel: "phone" });
        expect(row.occurred_at).toBeTruthy();
        expect(row.subject_user_id, `${label} ${kind}`).toBe(kind === "ordinary" ? people.owner.id : null);
        if (kind !== "ordinary") expect(row.subjectName).toBeNull();
      }
      expect(JSON.stringify(contacts), label).not.toContain("Secret");
      expect(JSON.stringify(await value(label, "select public.list_member_contact_log($1) v", [people.owner.id])), label).not.toContain("Secret");
    }
    const { contacts } = await value("coordinator", "select public.get_institutional_records_workspace() v");
    expect(contacts.map((row) => row.summary).sort()).toEqual(KINDS.map((kind) => words(kind, "summary")).sort());
    expect(contacts.every((row) => !("textWithheld" in row))).toBe(true);
  });

  it("a withheld entry cannot be written over, and restoring one from the archive gives no words back", async () => {
    const save = (label, kind) => ask(label, "select public.save_chapter_contact_log($1,'member','phone','New purpose','New summary',null,now(),null,$2,$3,null,false) v",
      [w.cases[kind].contact, people.owner.id, w.cases[kind].id]);
    for (const label of OFFICERS) expect(await save(label, "ordinary"), label).toHaveProperty("refused");
    // Nor by leaving the case out of the call.
    expect(await ask("admin", "select public.save_chapter_contact_log($1,'member','phone','New purpose','New summary',null,now(),null,null,null,null,false) v", [w.cases.ordinary.contact])).toEqual({ refused: "P0002" });
    await client.query("savepoint covering_save");
    expect(await save("covering", "ordinary")).toHaveLength(1);
    await client.query("rollback to savepoint covering_save");
    await client.query("savepoint archive");
    await client.query("update public.chapter_contact_log set archived_at=now() where organization_id=$1", [w.org]);
    const listed = await ask("admin", "select * from public.list_archived_chapter_contacts($1,$2,0,26)", [chapter, w.org]);
    expect(listed).toHaveLength(3);
    for (const row of listed) expect(row).toMatchObject({ kind: "contact", title: null, body: null, outcome: null });
    const restored = await value("admin", "select public.restore_chapter_contact_log($1,$2,$3) v", [w.cases.restricted.contact, chapter, w.org]);
    expect(restored).toMatchObject({ id: w.cases.restricted.contact, archived_at: null, purpose: null, summary: null, subject_user_id: null });
    await client.query("rollback to savepoint archive");
    expect((await client.query("select summary from public.chapter_contact_log where id=$1", [w.cases.restricted.contact])).rows[0].summary).toBe(words("restricted", "summary"));
  });

  // #15730 compares a save with what the person saw. Its "changed since it was
  // opened" must not tell a guess at a withheld text from the text itself.
  it("a guess at a withheld text is answered like any other, and only who can open the case hears that it changed", async () => {
    const seen = async (kind, change = {}) => {
      const { rows } = await client.query("select to_jsonb(l) v from public.chapter_contact_log l where l.id=$1", [w.cases[kind].contact]);
      return JSON.stringify({ ...rows[0].v, ...change });
    };
    const save = (label, kind, expected, caseId = null) => ask(label,
      "select public.save_chapter_contact_log($1,'member','phone','New purpose','New summary',null,now(),null,$2,$3,null,false,null,$4::jsonb) v",
      [w.cases[kind].contact, people.owner.id, caseId, expected]);
    for (const kind of KINDS) {
      const right = await seen(kind);
      const wrong = await seen(kind, { summary: "A guess" });
      for (const label of OFFICERS) {
        const answer = await save(label, kind, right);
        expect(answer, `${label} ${kind}`).toEqual(label === "admin" ? { refused: "P0002" } : { refused: expect.not.stringMatching("PT409") });
        expect(await save(label, kind, wrong), `${label} ${kind}`).toEqual(answer);
      }
      expect(JSON.parse(await seen(kind)).summary).toBe(words(kind, "summary"));
    }
    // The comparison itself is alive for somebody who can open the case.
    const open = w.cases.ordinary.id;
    expect(await save("covering", "ordinary", await seen("ordinary", { summary: "A guess" }), open)).toEqual({ refused: "PT409" });
    await client.query("savepoint saved");
    expect(await save("covering", "ordinary", await seen("ordinary"), open)).toHaveLength(1);
    await client.query("rollback to savepoint saved");
  });

  it("the records export: a restricted or hidden-identity case leaves with its reference and the neutral line, and no words of a closed case leave", async () => {
    for (const label of ["admin", "vp", "adminCoordinator"]) {
      const { rows } = await value(label, "select public.request_filtered_organization_export(array['cases','contacts'],'json',null,null,gen_random_uuid()) v");
      const cases = Object.fromEntries(rows.filter((row) => row.domain === "cases").map((row) => [row.values.caseId, row.values]));
      expect(cases[w.cases.ordinary.id], label).toMatchObject({ reference: "WORDS-0", title: words("ordinary", "title"), memberId: people.owner.id });
      for (const [kind, reference] of [["restricted", "WORDS-1"], ["hidden", "WORDS-2"]]) {
        expect(cases[w.cases[kind].id], `${label} ${kind}`).toMatchObject({ reference, title: "Discipline · Step 2", status: null, deadline: null, memberId: null });
      }
      const contacts = Object.fromEntries(rows.filter((row) => row.domain === "contacts").map((row) => [row.values.contactId, row.values]));
      expect(contacts[w.cases.ordinary.contact].summary, label).toBe(label === "adminCoordinator" ? words("ordinary", "summary") : null);
      for (const kind of ["restricted", "hidden"]) {
        expect(contacts[w.cases[kind].contact], `${label} ${kind}`).toMatchObject({ purpose: null, summary: null, outcome: null, subjectMemberId: null, channel: "phone" });
      }
      const closed = rows.filter((row) => [w.cases.restricted.id, w.cases.hidden.id].includes(row.values.caseId));
      expect(JSON.stringify(closed), label).not.toContain("Secret");
      expect(JSON.stringify(closed), label).not.toContain(people.owner.id);
    }
  });

  // One word of its own in every typed field of the three cases, saved by the calls people use where there is one.
  async function plantEveryWord() {
    const fields = new Set();
    const say = (kind, field) => { fields.add(field); return `Marker-${field}-${kind} written here`; };
    const must = async (label, sql, params = []) => {
      const rows = await ask(label, sql, params);
      if (rows.refused) throw new Error(`${label}: ${sql} was refused with ${rows.refused}`);
      return rows[0]?.v;
    };
    await person("granted", [], { chapterRole: "coordinator" });
    for (const [n, kind] of KINDS.entries()) {
      const c = w.cases[kind];
      const on = (label, call, ...params) => must(label, `select to_jsonb(public.${call}) v`, [c.id, ...params]);
      c.alert = (await on("coordinator", "casework_create_alert($1,'custom','warning',$2)", say(kind, "alert"))).id;
      await must("steward", "select to_jsonb(public.casework_acknowledge_alert($1,$2)) v", [c.alert, say(kind, "alertnote")]);
      c.deadline = (await on("coordinator", "casework_create_deadline($1,'hearing',$2,now() + interval '5 days')", say(kind, "deadlinelabel"))).id;
      c.extension = (await must("steward", "select to_jsonb(public.casework_request_deadline_extension($1,now() + interval '9 days',$2,gen_random_uuid())) v", [c.deadline, say(kind, "extensionreason")])).id;
      await must("coordinator", "select to_jsonb(public.casework_decide_deadline_extension($1,'approved',$2)) v", [c.extension, say(kind, "extensiondecision")]);
      await on("coordinator", "casework_link_cases($1,$2,$3,$4)", w.cases[KINDS[(n + 1) % 3]].id, say(kind, "linkrelation"), say(kind, "linknote"));
      c.flag = (await on("steward", "casework_flag_retaliation_incident($1,current_date - 9,$2,'other')", say(kind, "flagnote"))).id;
      await on("coordinator", "casework_add_case_note($1,$2,'{}'::uuid[])", say(kind, "note"));
      await on("coordinator", "coordinator_log_case_contact($1,'phone','outbound',$2,now())", say(kind, "casecontact"));
      await on("coordinator", "casework_advance_step($1,'Step 2','Step 3',$2,gen_random_uuid())", say(kind, "stepoutcome"));
      await on("coordinator", "coordinator_update_case($1,null,null,current_date + 20,$2)", say(kind, "deadlinereason"));
      // A change of articles alone has a read rule of its own.
      await on("coordinator", "coordinator_update_case($1,null,null,'-infinity',$2,'Article 7')", say(kind, "articlesreason"));
      await on("coordinator", "casework_grant_access($1,$2,$3)", people.granted.id, say(kind, "grantreason"));
      // Saved first without a case, tied to it afterwards: its first version names no case.
      const contact = "select public.save_chapter_contact_log($1,'member','phone',$2,$3,$4,now(),null,$5,$6) v";
      c.tied = (await must("coordinator", contact, [null, say(kind, "contactpurpose"), say(kind, "firstsummary"), say(kind, "contactoutcome"), people.owner.id, null])).id;
      await must("coordinator", contact, [c.tied, say(kind, "contactpurpose"), say(kind, "contactsummary"), say(kind, "contactoutcome"), people.owner.id, c.id]);
      c.asked = (await on("coordinator", "casework_log_information_request($1,$2,current_date - 3,current_date + 5)", say(kind, "asked"))).id;
      c.file = randomUUID();
      await client.query("insert into public.member_case_files(id,case_id,user_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at) values($1,$2,$3,$4,$5,'application/pdf',10,$3,now())",
        [c.file, c.id, people.owner.id, `${people.owner.id}/${c.id}/${c.file}.pdf`, `${say(kind, "filename")}.pdf`]);
      await must("coordinator", "select public.casework_record_information_response($1,current_date - 1,$2,array[$3]::uuid[]) v", [c.asked, say(kind, "answer"), c.file]);
      await must("coordinator", "select to_jsonb(public.casework_log_management_behavior($1,'Standing manager',null,null,now(),$2,$3)) v", [c.id, w.category, say(kind, "managernote")]);
      await client.query("update public.member_cases set description=$2,remedy_sought=$3,restriction_reason=case when is_restricted then $4 end where id=$1",
        [c.id, say(kind, "description"), say(kind, "remedy"), say(kind, "restrictionreason")]);
      // The note one Steward leaves the next shows once the case was taken over.
      await client.query("insert into private.case_handoffs(organization_id,chapter_id,case_id,from_steward_id,to_steward_id,note,status,resolved_at) values($1,$2,$3,$4,$5,$6,'accepted',now())",
        [w.org, chapter, c.id, people.grievant.id, people.steward.id, say(kind, "handoffnote")]);
      await on("coordinator", "coordinator_record_case_outcome($1,'settled',$2)", say(kind, "outcome"));
      await on("coordinator", "save_case_settlement($1,current_date - 2,array['other'],null,null,$2,null)", say(kind, "settlementterms"));
    }
    return [...fields].sort();
  }
  // What a test changes is taken back, also when it fails.
  const undone = (name, run) => async () => {
    await client.query(`savepoint ${name}`);
    try { await run(); } finally { await client.query(`rollback to savepoint ${name}`); }
  };
  const markers = (value) => [...JSON.stringify(value ?? null).matchAll(/Marker-(\w+?)-(?:ordinary|restricted|hidden) written here/gu)].map(([, field]) => field);
  // What stays open to the three although they cannot open the case, and by which ruling. Anything else fails below.
  const DETAILS = ["deadlinelabel", "description", "remedy"];
  const ACCESS = ["grantreason", "restrictionreason"];
  const OPEN_TABLES = {
    casework_deadlines: ["deadlinelabel"],
    // The words of a step move stand in the history, where the member reads them too (#15869).
    casework_step_transitions: ["stepoutcome"],
  };
  const openCalls = (label) => ({
    // Members are told that the three see a case's details and history. Reasons of access decisions: who may take one (#15200).
    casework_case_history: [...DETAILS, ...(label === "advisor" ? [] : ACCESS), "stepoutcome"].sort(),
    casework_desk_case_details: ["deadlinelabel"],
    casework_list_information_requests: ["asked"],
    ...(label === "advisor" ? {} : { casework_grant_access: ["grantreason"], casework_revoke_access: ["grantreason"], casework_set_restriction: ["description", "remedy"] }),
    // #14671: the Admin and President read a settlement, the Advisor of an unrestricted case.
    get_case_settlement: ["settlementterms"],
    // Ruled to stay (controller, December 24, 2026): behind its own switch, features.ai_assistant.case_context_includes_narrative,
    // off by default; members are told of the three latest notes in a sentence of its own (mcases.noteAccess).
    get_compass_case_context: ["note"],
  });

  it("no table, view or call hands a word of a case to the three beyond the listed ones, and who works it reads every word", undone("every_word", async () => {
    const fields = await plantEveryWord();
    // Every switch on: a call that is off by default would otherwise prove nothing.
    await client.query("create or replace function private.organization_feature_enabled(p_organization_id uuid, p_key text) returns boolean language plpgsql stable security definer set search_path = '' as $f$ begin return true; end; $f$");
    const { rows: relations } = await client.query(`select c.relname as name, (select string_agg(quote_ident(attname),',') from pg_attribute
        where attrelid=c.oid and attnum>0 and not attisdropped and has_column_privilege('authenticated',c.oid,attnum,'select')) as columns
      from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','v','m','p') and has_any_column_privilege('authenticated',c.oid,'select') order by 1`);
    const { rows: calls } = await client.query(`select p.proname as name, coalesce(p.proargnames[1:p.pronargs],'{}') as names, p.pronargs - p.pronargdefaults as required,
        (select coalesce(array_agg(format_type(t,null) order by i),'{}') from unnest(p.proargtypes::oid[]) with ordinality a(t,i)) as types
      from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f' and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'execute') order by p.oid::regprocedure::text`);
    expect(relations.length).toBeGreaterThan(150);
    expect(calls.length).toBeGreaterThan(1000);
    const argument = (name, type, c, hat) => {
      const known = { p_request_id: c.asked, p_alert_id: c.alert, p_entry_id: c.entry, p_report_id: c.report, p_pattern_id: c.pattern, p_deadline_id: c.deadline, p_extension_id: c.extension, p_flag_id: c.flag,
        p_contact_id: c.tied, p_file_id: c.file, p_grant_id: c.grant, p_organization_id: w.org, p_expected_organization: w.org, p_expected_organization_id: w.org, p_expected_org: w.org,
        p_member_id: people.owner.id, p_user_id: people.owner.id, p_member_user_id: people.owner.id, p_target_user_id: people.owner.id, p_grantee_user_id: people.granted.id, p_steward_user_id: people.steward.id };
      if (type === "uuid") return known[name] ?? (/idempotency|operation/u.test(name) ? randomUUID() : c.id);
      if (type === "uuid[]") return [c.id];
      if (type === "text") {
        if (/chapter/u.test(name)) return chapter;
        if (/hat|role/u.test(name)) return hat;
        if (/kind/u.test(name)) return "case";
        return /_id$/u.test(name) ? c.id : "Probe text long enough";
      }
      if (type === "boolean") return false;
      if (type === "date" || /timestamp/u.test(type)) return "2027-01-20";
      if (type === "jsonb") return "{}";
      if (type === "text[]") return ["cases", "contacts"];
      return /int|numeric/u.test(type) ? 50 : null;
    };
    // Each read stands alone, and gives its locks back.
    const alone = async (label, sql, params) => {
      await client.query("savepoint probe");
      await client.query("set local statement_timeout = '10s'");
      const rows = await ask(label, sql, params);
      await client.query("rollback to savepoint probe");
      await client.query("release savepoint probe");
      return rows.refused ? [] : rows;
    };
    const sweep = async (label) => {
      const tables = {};
      const answers = {};
      const files = new Set();
      const note = (into, name, rows) => { for (const field of markers(rows)) (into[name] ??= new Set()).add(field); };
      for (const { name, columns } of relations) {
        const rows = await alone(label, `select ${columns} from public.${name}`);
        note(tables, name, rows);
        if (KINDS.some((kind) => JSON.stringify(rows).includes(w.cases[kind].file))) files.add(name);
      }
      for (const { name, names, types, required } of calls) for (const kind of KINDS) {
        if (!names.length && kind !== "ordinary") continue;
        for (const takes of new Set([required, names.length])) {
          const used = names.slice(0, takes);
          for (const hat of used.some((one) => /hat|role/u.test(one)) ? ["coordinator", "advisor", "admin", "vp"] : [""]) {
            note(answers, name, await alone(label, `select to_jsonb(x) v from public.${name}(${used.map((one, i) => `${one} => $${i + 1}::${types[i]}`).join(",")}) x`,
              used.map((one, i) => argument(one, types[i], w.cases[kind], hat))));
          }
        }
      }
      const plain = (seen) => Object.fromEntries(Object.entries(seen).map(([name, set]) => [name, [...set].sort()]));
      return { tables: plain(tables), calls: plain(answers), files: [...files] };
    };
    for (const kind of KINDS) w.cases[kind].grant = (await client.query("select id from public.casework_access_grants where case_id=$1", [w.cases[kind].id])).rows[0].id;
    for (const label of OFFICERS) {
      const seen = await sweep(label);
      expect(seen.tables, label).toEqual(OPEN_TABLES);
      expect(seen.files, label).toEqual([]);
      expect(seen.calls, label).toEqual(openCalls(label));
    }
    const { tables, calls: answers } = await sweep("coordinator");
    expect([...new Set([...Object.values(tables), ...Object.values(answers)].flat())].sort()).toEqual(fields);
  }), 240000);

  it("the history keeps what happened, when and with what status, without the words typed beside it", undone("history", async () => {
    await plantEveryWord();
    const versions = async (label, kind) => (await ask(label, "select * from public.casework_case_history($1,100,null)", [w.cases[kind].id]))
      .filter((row) => row.kind === "fields").map((row) => row.details);
    const of = (rows, table, op) => rows.find((row) => row.table === table && row.op === op)?.changes ?? {};
    for (const label of OFFICERS) for (const kind of label === "advisor" ? ["ordinary", "hidden"] : KINDS) {
      const rows = await versions(label, kind);
      const at = `${label} ${kind}`;
      expect(of(rows, "casework_alerts", "INSERT"), at).toMatchObject({ severity: { new: "warning" } });
      expect(of(rows, "casework_alerts", "INSERT"), at).not.toHaveProperty("message");
      expect(of(rows, "casework_alert_acknowledgements", "INSERT"), at).toHaveProperty("alert_id");
      expect(of(rows, "casework_alert_acknowledgements", "INSERT"), at).not.toHaveProperty("note");
      expect(of(rows, "casework_deadline_extensions", "INSERT"), at).toHaveProperty("requested_due_at");
      expect(of(rows, "casework_deadline_extensions", "INSERT"), at).not.toHaveProperty("reason");
      expect(of(rows, "casework_deadline_extensions", "UPDATE"), at).toMatchObject({ status: { new: "approved" } });
      expect(of(rows, "casework_deadline_extensions", "UPDATE"), at).not.toHaveProperty("decision_note");
      // The articles themselves changed in sight; the reason beside them is typed.
      expect(rows.some((row) => row.table === "member_cases" && row.changes.articles?.new === "Article 7"), at).toBe(true);
    }
    // A link shows only to who may read both cases, and its words to who can open both.
    expect(of(await versions("admin", "ordinary"), "casework_entity_links", "INSERT")).toHaveProperty("target_case_id");
    const works = JSON.stringify(await versions("coordinator", "restricted"));
    for (const field of ["alert", "alertnote", "extensionreason", "extensiondecision", "linkrelation", "linknote", "grantreason"]) expect(works).toContain(`Marker-${field}-restricted`);
  }));

  it("tables hold back what the calls hold back: every saved version of a contact, requests, alerts, extensions, links and reasons", undone("tables", async () => {
    await plantEveryWord();
    const reads = (kind) => {
      const c = w.cases[kind];
      return {
        versions: ["select id from public.chapter_contact_log_versions where contact_id=$1", [c.tied], 2],
        requests: ["select response_note from public.casework_information_requests where case_id=$1", [c.id], 2],
        requestFiles: ["select file_id from public.casework_information_request_files where case_id=$1", [c.id], 1],
        alerts: ["select message from public.casework_alerts where case_id=$1", [c.id], 1],
        acknowledgements: ["select note from public.casework_alert_acknowledgements where alert_id=$1", [c.alert], 1],
        extensions: ["select reason from public.casework_deadline_extensions where deadline_id=$1", [c.deadline], 1],
        links: ["select note from public.casework_entity_links where source_case_id=$1", [c.id], 1],
        reasons: ["select reason from public.coordinator_case_audit where case_id=$1 and reason like 'Marker-articles%'", [c.id], 1],
      };
    };
    for (const kind of KINDS) for (const [what, [sql, params, rows]] of Object.entries(reads(kind))) {
      for (const label of OFFICERS) expect(await ask(label, sql, params), `${label} ${kind} ${what}`).toEqual([]);
      expect(await ask("coordinator", sql, params), `coordinator ${kind} ${what}`).toHaveLength(rows);
      // The assigned Steward reads the change trail of articles only; the rest as before.
      expect(await ask("steward", sql, params), `steward ${kind} ${what}`).toHaveLength(rows);
    }
    // The member goes on reading their own requests and extensions.
    for (const what of ["requests", "extensions"]) {
      const [sql, params, rows] = reads("ordinary")[what];
      expect(await ask("owner", sql, params), `owner ${what}`).toHaveLength(rows);
    }
    // The note beside a possible retaliation, by its call: the row stays, and says that its words are held back.
    const flags = async (label) => (await value(label, "select public.casework_list_case_retaliation_flags($1) v", [w.cases.ordinary.id])).flags;
    for (const label of OFFICERS) expect(await flags(label), label).toEqual([expect.objectContaining({ status: "open", note: null, noteWithheld: true })]);
    expect(await flags("steward")).toEqual([expect.objectContaining({ note: "Marker-flagnote-ordinary written here", noteWithheld: false })]);
  }));

  it("the rollback gives the former answers back, and the migration applies again on top of it", async () => {
    // The undo checks every function of this file, both parts. A later file that replaces one keeps it from running;
    // one that only calls them does not. A refusal without such a file is a fault.
    const installs = [...new Set([...loadMigrationSql(FRAGMENT).matchAll(/^create (?:or replace )?function ((?:public|private)\.\w+)\(/gimu)].map(([, name]) => name))];
    expect(installs.length).toBeGreaterThan(40);
    // Files that name one of these functions, not one reported only for a schema-wide statement.
    const later = laterMigrationsNaming(NAME, installs).filter(({ hits }) => installs.some((name) => hits.includes(name)));
    await client.query("savepoint undo");
    await envelopes("enable");
    const refused = await client.query(inTransaction(rollbackSql)).then(() => null, (error) => error);
    if (refused) {
      expect({ code: refused.code, later: later.length > 0 }, refused.message).toEqual({ code: "55000", later: true });
      await client.query("rollback to savepoint undo");
      return;
    }
    for (const name of ["casework_management_entries", "casework_information_requests"]) expect((await ask("admin", ...table(name, "restricted"))).length, name).toBe(1);
    expect(JSON.stringify(await value("admin", "select public.list_case_steward_emails($1) v", [w.cases.restricted.id]))).toContain("Secret");
    // The file only ever takes reading away: this was closed before it, too.
    await envelopes("disable");
    await staffWordsClosedToItsMember("without the file");
    await envelopes("enable");
    await client.query(inTransaction(loadMigrationSql(FRAGMENT)));
    for (const name of ["casework_management_entries", "casework_information_requests"]) expect(await ask("admin", ...table(name, "restricted")), name).toEqual([]);
    await client.query("rollback to savepoint undo");
  }, 120000);
});
