// @vitest-environment node
// #15959, step one: opening or downloading a file of a member's case, form or
// Pay and proof log, and reading a form that was handed in, leaves one entry in
// the member's access history. Every role is asked both questions for each kind:
// may this person read it, and is it recorded. The two never part.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { samplePersonas } from "../src/lib/sampleBackend.js";
import { filesStandingOn } from "./helpers/files-standing-on.js";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const FRAGMENT = "member_file_openings_leave_an_entry";
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
// #15912's word stands in the same check of member_access_events. The undo here
// goes through beside it; the forward file goes on again only without it.
const LATER = "case_opened_without_a_role_there_says_so";
const laterOff = async (db) => {
  const above = laterMigrationsNaming(findMigrationName(LATER), ["public.record_member_access_event", "public.list_my_access_history", "member_access_events_actor_role_bounded"]);
  // This edition's role names stand on one of those files, so they come off before it.
  const later = [...above.map((entry) => entry.name), findMigrationName("notice_sentences_in_this_editions_words"), ...filesStandingOn("notice_sentences_in_this_editions_words")];
  for (const name of [...[...new Set(later)].sort().reverse(), findMigrationName(LATER)]) {
    await db.query(inTransaction(readFileSync(new URL(`../supabase/rollback/${name}`, import.meta.url), "utf8")));
  }
};
const REFUSED = { code: "42501", message: "not authorized", entries: 0 };
const ACTIONS = { case_file: "opened_case_file", form_file: "opened_form_file", pay_proof_file: "opened_pay_proof_file", form: "viewed_form" };

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("openings of a member's files on an owned disposable database", () => {
  let db;
  const org = randomUUID(), other = randomUUID();
  const cedar = `open-cedar-${org}`, birch = `open-birch-${org}`, maple = `open-maple-${org}`;
  const users = {}, ids = {};
  const STAFF = {
    cedarSteward: [cedar, "steward"], cedarOtherSteward: [cedar, "steward"], cedarCoordinator: [cedar, "coordinator"],
    cedarAdvisor: [cedar, "advisor"], cedarAdmin: [cedar, "admin"], cedarPresident: [cedar, "vp"],
    birchSteward: [birch, "steward"], birchCoordinator: [birch, "coordinator"],
    unionCoordinator: [cedar, null, "coordinator"], unionAdvisor: [cedar, null, "advisor"], unionAdmin: [cedar, null, "admin"], unionPresident: [birch, null, "vp"],
    noRole: [cedar, null],
  };
  const claims = (user, over = {}) => db.query("select set_config('request.jwt.claims',$1,true)", [user ? JSON.stringify({ sub: user.id, session_id: user.session, role: "authenticated", aal: "aal2", ...over }) : "{}"]);

  async function person(name, home, chapter, email = null) {
    const user = users[name] = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [user.id, email ?? `${user.id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [home, user.id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id, chapter]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [user.id, chapter, `${name} Fictional`]);
  }
  async function hat(name, role, chapter) {
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [users[name].id, role, chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [users[name].id, role, chapter]);
  }
  async function form(template, status, organization = org, owner = users.member) {
    const id = randomUUID();
    await db.query("insert into public.member_forms(id,user_id,template_key,status,answers,organization_id,submitted_at) values($1,$2,$3,$4,'{}'::jsonb,$5,now())", [id, owner.id, template, status, organization]);
    return id;
  }
  async function formFile(formId) {
    const id = randomUUID();
    await db.query("insert into public.member_form_files(id,form_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at) values($1,$2,$3,'fictional pay slip.pdf','application/pdf',9,$4,now())",
      [id, formId, `${formId}/${id}.pdf`, users.member.id]);
    return id;
  }
  async function payFile(shared, attachedCase = null) {
    const entry = randomUUID(), id = randomUUID();
    await db.query("insert into public.member_evidence_log_entries(id,organization_id,chapter_id,user_id,entry_kind,title,time_zone,shared_with_steward,shared_at,attached_case_id,attached_at) values($1,$2,$3,$4,'pay_stub','Fictional stub','America/New_York',$5,$6,$7,$8)",
      [entry, org, cedar, users.member.id, shared, shared ? new Date() : null, attachedCase, attachedCase ? new Date() : null]);
    await db.query("insert into public.member_evidence_log_files(id,entry_id,organization_id,user_id,object_name,filename,mime_type,size_bytes,confirmed_at) values($1,$2,$3,$4,$5,'fictional stub.pdf','application/pdf',9,now())",
      [id, entry, org, users.member.id, `evidence-log/${id}.pdf`]);
    return id;
  }

  // What the rule that decides the read says, in the words of that rule.
  const RULE = {
    case_file: "select private.can_read_member_case_object(bucket_id,object_name) v from public.member_case_files where id=$1",
    form_file: "select private.can_read_member_form_object(bucket_id,object_name) v from public.member_form_files where id=$1",
    pay_proof_file: "select private.can_read_member_evidence_log_object(bucket_id,object_name) v from public.member_evidence_log_files where id=$1",
  };
  const written = async (who) => (await db.query("select count(*)::int n from public.member_access_events where actor_user_id=$1", [users[who].id])).rows[0].n;
  async function open(who, kind, id) {
    const before = await written(who);
    await claims(users[who]);
    await db.query("set local role authenticated");
    await db.query("savepoint entry");
    let answer = null, refusal = null;
    try { answer = (await db.query("select public.record_member_file_opening($1,$2) v", [kind, id])).rows[0].v; }
    catch (error) { refusal = { code: error.code, message: error.message }; await db.query("rollback to savepoint entry"); }
    await db.query("reset role");
    const entry = answer?.id ? (await db.query("select organization_id,subject_user_id,actor_user_id,actor_role,action,entity_type,entity_id from public.member_access_events where id=$1", [answer.id])).rows[0] : null;
    return { ...refusal, answer, entry, entries: await written(who) - before };
  }
  async function mayRead(who, kind, id) {
    await claims(users[who]);
    if (kind !== "form") return (await db.query(RULE[kind], [id])).rows[0]?.v ?? false;
    await db.query("set local role authenticated");
    const { rows } = await db.query("select id from public.member_forms where id=$1", [id]);
    await db.query("reset role");
    return rows.length === 1;
  }
  async function everybody(kind, id, subject = users.member) {
    const readers = [];
    for (const who of [...Object.keys(STAFF), "mapleSteward"]) {
      const allowed = await mayRead(who, kind, id);
      const asked = await open(who, kind, id);
      expect(Boolean(asked.entry), `${who}, ${kind}: may read ${allowed}, ${asked.message ?? "recorded"}`).toBe(allowed);
      if (allowed) {
        expect(asked.entry).toMatchObject({ organization_id: org, subject_user_id: subject.id, actor_user_id: users[who].id, action: ACTIONS[kind], entity_type: kind, entity_id: id });
        expect(asked.entries).toBe(1);
        readers.push(who);
      } else expect(asked).toMatchObject(REFUSED);
    }
    return readers;
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "member-file-openings-proof" });
    await db.connect(); await db.query("begin");
    await db.query("update public.platform_setting_definitions set release_at=null where key='features.rights.pay_and_proof_log'");
    for (const [id, name] of [[org, "Fictional Cedar and Birch Union"], [other, "Fictional Maple Union"]]) {
      await db.query("insert into public.organizations(id,slug,name,kind) values($1::uuid,$1::text,$2,'union')", [id, name]);
    }
    for (const [chapter, name, home, index] of [[cedar, "Cedar", org, 9971], [birch, "Birch", org, 9972], [maple, "Maple", other, 9973]]) {
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,$4)", [chapter, name, home, index]);
    }
    await person("member", org, cedar);
    for (const [name, [chapter, role, wide]] of Object.entries(STAFF)) {
      await person(name, org, chapter);
      if (role) await hat(name, role, chapter);
      if (wide) await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [org, users[name].id, wide]);
    }
    await person("mapleSteward", other, maple);
    await hat("mapleSteward", "steward", maple);

    // A Steward of Birch who has Cedar open, and somebody Birch's Stewards cover.
    await person("birchStewardInCedar", org, cedar);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users.birchStewardInCedar.id, birch]);
    await hat("birchStewardInCedar", "steward", birch);
    STAFF.birchStewardInCedar = [cedar];
    await person("birchMember", org, birch);

    ids.case = randomUUID();
    await claims(users.member);
    await db.query("insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,step,status) values($1,$2,$3,$4,$5,'Fictional matter','Other','Step 1','active')",
      [ids.case, users.member.id, org, cedar, `OPN-${ids.case.slice(0, 8)}`]);
    await claims(null);
    await db.query("update public.member_cases set steward_user_id=$2 where id=$1", [ids.case, users.cedarSteward.id]);
    ids.caseFile = randomUUID();
    await db.query("insert into public.member_case_files(id,case_id,user_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at) values($1,$2,$3,$4,'fictional letter.pdf','application/pdf',9,$3,now())",
      [ids.caseFile, ids.case, users.member.id, `${ids.case}/${ids.caseFile}.pdf`]);
    // A handed-in form takes no new file, so the file is there before it is sent.
    await db.query("set local session_replication_role = replica");
    ids.form = await form("service_request", "submitted");
    ids.formFile = await formFile(ids.form);
    ids.draft = await form("service_request", "draft");
    ids.draftFile = await formFile(ids.draft);
    ids.grievance = await form("grievance", "submitted");
    ids.birchForm = await form("service_request", "submitted", org, users.birchMember);
    await db.query("set local session_replication_role = origin");
    ids.payFile = await payFile(true);
    ids.casePayFile = await payFile(true, ids.case);
    ids.privatePayFile = await payFile(false);
    // Making the case and its file may have left entries of its own.
    await db.query("delete from public.member_access_events where organization_id=$1", [org]);
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await db.query("release savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("records each role that may read a case file, and refuses every other", async () => {
    const readers = await everybody("case_file", ids.caseFile);
    expect(readers).toEqual(expect.arrayContaining(["cedarSteward", "cedarCoordinator", "unionCoordinator"]));
    for (const who of ["noRole", "cedarOtherSteward", "cedarAdmin", "unionAdmin", "unionPresident", "birchSteward", "birchCoordinator", "mapleSteward"]) expect(readers).not.toContain(who);
  }, 60000);

  it.each(["form", "form_file"])("records each role that may read a handed-in form (%s), and refuses every other", async (kind) => {
    const readers = await everybody(kind, kind === "form" ? ids.form : ids.formFile);
    expect(readers).toContain("cedarSteward");
    for (const who of ["noRole", "cedarCoordinator", "birchSteward", "mapleSteward"]) expect(readers).not.toContain(who);
    expect((await open("cedarSteward", "form", ids.grievance)).answer).toMatchObject({ recorded: true });
  }, 60000);

  // Another Steward of the chapter reads its handed-in forms, but not one that
  // belongs to a case they may not open.
  it("follows the case that a handed-in form belongs to", async () => {
    expect(await everybody("form", ids.form)).toContain("cedarOtherSteward");
    await db.query("delete from public.member_access_events where organization_id=$1", [org]);
    await db.query("set local session_replication_role = replica");
    await db.query("update public.member_forms set case_id=$2 where id=$1", [ids.form, ids.case]);
    await db.query("set local session_replication_role = origin");
    const readers = await everybody("form", ids.form);
    expect(readers).toContain("cedarSteward");
    expect(readers).not.toContain("cedarOtherSteward");
  }, 60000);

  // The row rule takes every chapter of the open union where somebody is a
  // Steward, so a form they can read must open whichever chapter they have open.
  it("records a Steward who has another chapter of the union open", async () => {
    const readers = await everybody("form", ids.birchForm, users.birchMember);
    expect(readers).toEqual(expect.arrayContaining(["birchSteward", "birchStewardInCedar"]));
    expect(readers).not.toContain("cedarSteward");
  }, 60000);

  // An approved form is no longer in the row rule: its official copy decides.
  it("records an approved form for whoever may open its official copy, and refuses every other", async () => {
    await db.query("set local session_replication_role = replica");
    await db.query("update public.member_forms set status='approved',artifact_digest=repeat('a',64),artifact_approved_at=now(),artifact_approved_by=$2 where id=$1", [ids.form, users.cedarSteward.id]);
    await db.query("set local session_replication_role = origin");
    const opened = [];
    for (const who of [...Object.keys(STAFF), "mapleSteward"]) {
      await claims(users[who]);
      const { rows: [{ v: allowed }] } = await db.query("select public.can_access_form_filing($1) v", [ids.form]);
      const asked = await open(who, "form", ids.form);
      expect(Boolean(asked.entry), `${who}: ${allowed}, ${asked.message ?? "recorded"}`).toBe(allowed === true);
      if (allowed) opened.push(who);
    }
    expect(opened).toContain("cedarSteward");
    expect(opened).not.toContain("noRole");
  }, 60000);

  it("records each role that may read a shared Pay and proof file, on its own and on a case", async () => {
    const alone = await everybody("pay_proof_file", ids.payFile);
    expect(alone).toContain("cedarSteward");
    for (const who of ["noRole", "birchSteward", "mapleSteward"]) expect(alone).not.toContain(who);
    expect(await everybody("pay_proof_file", ids.casePayFile)).toContain("cedarCoordinator");
  }, 60000);

  it("follows a case that is restricted, and one whose member has left the union", async () => {
    await claims(users.cedarCoordinator);
    await db.query("update public.member_cases set is_restricted=true,restriction_reason='Fictional reason',restricted_at=now(),restricted_by=$2 where id=$1", [ids.case, users.cedarCoordinator.id]);
    const restricted = await everybody("case_file", ids.caseFile);
    expect(restricted).toContain("cedarSteward");
    expect(restricted).not.toContain("cedarCoordinator");
    await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1", [users.member.id]);
    await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1", [users.member.id]);
    await db.query("delete from public.member_access_events where organization_id=$1", [org]);
    expect(await everybody("case_file", ids.caseFile)).toContain("cedarSteward");
  }, 60000);

  it("tells nobody about a draft or a file the member kept to themselves", async () => {
    expect(await everybody("form", ids.draft)).toEqual([]);
    expect(await everybody("form_file", ids.draftFile)).toEqual([]);
    expect(await everybody("pay_proof_file", ids.privatePayFile)).toEqual([]);
  }, 60000);

  it("records a co-signer, who holds no office, as a member", async () => {
    await db.query("set local session_replication_role = replica");
    const shared = await form("alliance_grievance", "submitted");
    await db.query("insert into public.member_form_cosigners(form_id,cosigner_user_id,invited_email,invited_by,status) values($1,$2,'cosigner@example.invalid',$3,'accepted')", [shared, users.noRole.id, users.member.id]);
    await db.query("set local session_replication_role = origin");
    expect(await mayRead("noRole", "form", shared)).toBe(true);
    expect((await open("noRole", "form", shared)).entry).toMatchObject({ action: "viewed_form", actor_role: "member", subject_user_id: users.member.id });
  });

  // An office in another union says nothing about this case or form, and an
  // entry cannot be corrected later. Both have that other union open.
  async function alsoInMaple(name, role = null) {
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing", [other, users[name].id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active') on conflict do nothing", [users[name].id, maple]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [users[name].id, maple]);
    if (role) await hat(name, role, maple);
  }
  it.each([["case_file", "caseFile"], ["pay_proof_file", "casePayFile"]])("names no office of another union for somebody with access to the case (%s)", async (kind, file) => {
    await person("mapleCoordinator", other, maple);
    await hat("mapleCoordinator", "coordinator", maple);
    await alsoInMaple("member");
    expect(await open("mapleCoordinator", kind, ids[file])).toMatchObject(REFUSED);
    await db.query("insert into public.casework_access_grants(case_id,organization_id,chapter_id,grantee_user_id,granted_by,reason) values($1,$2,$3,$4,$5,'Fictional reason')", [ids.case, org, cedar, users.mapleCoordinator.id, users.cedarCoordinator.id]);
    await claims(users.mapleCoordinator);
    expect((await db.query("select private.current_mobile_staff_organization() o, private.member_access_actor_role($1,$2) here, private.member_access_actor_role($3,$2) there", [org, users.mapleCoordinator.id, other])).rows).toEqual([{ o: other, here: null, there: "coordinator" }]);
    const allowed = await mayRead("mapleCoordinator", kind, ids[file]);
    const asked = await open("mapleCoordinator", kind, ids[file]);
    expect(Boolean(asked.entry), asked.message ?? "recorded").toBe(allowed);
    if (kind === "case_file") expect(allowed).toBe(true);
    if (allowed) expect(asked.entry).toMatchObject({ organization_id: org, subject_user_id: users.member.id, actor_role: "member" });
  });

  it("names no office of another union for a co-signer", async () => {
    await db.query("set local session_replication_role = replica");
    const shared = await form("alliance_grievance", "submitted");
    await db.query("insert into public.member_form_cosigners(form_id,cosigner_user_id,invited_email,invited_by,status) values($1,$2,'cosigner@example.invalid',$3,'accepted')", [shared, users.noRole.id, users.member.id]);
    await db.query("set local session_replication_role = origin");
    await alsoInMaple("noRole", "coordinator");
    await claims(users.noRole);
    expect((await db.query("select private.current_mobile_staff_organization() o")).rows).toEqual([{ o: other }]);
    expect(await mayRead("noRole", "form", shared)).toBe(true);
    expect((await open("noRole", "form", shared)).entry).toMatchObject({ organization_id: org, action: "viewed_form", actor_role: "member", subject_user_id: users.member.id });
  });

  // An unsent form carries no union. Nobody guesses one: an entry would tell a
  // union about a form that is not its own, and could not be corrected later.
  async function secondUnion(openUnion, joinedFirst = org) {
    await db.query("update public.organization_memberships set created_at=now()-interval '9 days' where user_id=$1 and organization_id=$2", [users.member.id, org]);
    await alsoInMaple("member");
    if (joinedFirst !== org) await db.query("update public.organization_memberships set created_at=now()-interval '19 days' where user_id=$1 and organization_id=$2", [users.member.id, joinedFirst]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [users.member.id, openUnion === org ? cedar : maple]);
  }
  const unrecorded = async (template, status) => {
    const id = await form(template, status, null);
    if (status === "draft") await db.query("update public.member_forms set submitted_at=null where id=$1", [id]);
    return id;
  };
  const itemUnion = async (id) => (await db.query("select private.item_union(user_id,organization_id,coalesce(submitted_at,created_at)) u from public.member_forms where id=$1", [id])).rows[0].u;
  it.each([
    ["is in two unions and has the later one open", null], ["is in two unions and has the first one open", org],
    ["left one of two unions", null], ["is in no union", null], ["is in one union", org],
  ])("opens an unsent form without a union for its co-signer only where nothing is guessed: its member %s", async (state, known) => {
    const third = randomUUID(), oak = `open-oak-${third}`;
    await db.query("insert into public.organizations(id,slug,name,kind) values($1::uuid,$1::text,'Fictional Oak Union','union')", [third]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Oak',$1,$2,9974)", [oak, third]);
    await person("oakCoordinator", third, oak);
    await hat("oakCoordinator", "coordinator", oak);
    if (/two unions/.test(state)) await secondUnion(/first one open/.test(state) ? org : other);
    await db.query("set local session_replication_role = replica");
    const draft = await unrecorded("alliance_grievance", "draft");
    await db.query("insert into public.member_form_cosigners(form_id,cosigner_user_id,invited_email,invited_by,status) values($1,$2,'cosigner@example.invalid',$3,'accepted')", [draft, users.oakCoordinator.id, users.member.id]);
    if (/^left/.test(state)) await db.query("update public.organization_memberships set status='revoked',revoked_at=now()+interval '1 minute' where user_id=$1 and organization_id=$2", [users.member.id, org]);
    if (/no union/.test(state)) {
      await db.query("delete from public.organization_memberships where user_id=$1", [users.member.id]);
      await db.query("delete from public.member_chapter_memberships where user_id=$1", [users.member.id]);
      await db.query("update public.member_profiles set chapter_id=null where id=$1", [users.member.id]);
    }
    await db.query("set local session_replication_role = origin");
    expect(await itemUnion(draft)).toBe(known);
    expect(await mayRead("oakCoordinator", "form", draft)).toBe(true);
    const asked = await open("oakCoordinator", "form", draft);
    if (/one union$/.test(state)) expect(asked.entry).toMatchObject({ organization_id: org, subject_user_id: users.member.id, actor_role: "member" });
    else expect(asked).toMatchObject({ code: "55000", message: "no union to record this opening in", entry: null, entries: 0 });
    expect((await db.query("select count(*)::int n from public.organization_audit_events where organization_id=$1 and metadata->>'userId'=$2", [third, users.member.id])).rows).toEqual([{ n: 0 }]);
  });

  it("opens a draft shared with a Steward under the union recorded with the share, and its file", async () => {
    await secondUnion(org, other);
    // The member's own draft of before: nobody has two unsent forms of one kind.
    const { draft, draftFile: file } = ids;
    await db.query("set local session_replication_role = replica");
    await db.query("update public.member_forms set organization_id=null,submitted_at=null where id=$1", [draft]);
    await db.query("set local session_replication_role = origin");
    expect(await itemUnion(draft)).toBeNull();
    expect(await open("cedarSteward", "form", draft)).toMatchObject(REFUSED);
    await db.query("insert into private.member_draft_steward_shares(form_id,steward_id,organization_id,chapter_id) values($1,$2,$3,$4)", [draft, users.cedarSteward.id, org, cedar]);
    for (const [kind, id] of [["form", draft], ["form_file", file]]) {
      expect(await mayRead("cedarSteward", kind, id), kind).toBe(true);
      expect((await open("cedarSteward", kind, id)).entry, kind).toMatchObject({ organization_id: org, subject_user_id: users.member.id, actor_role: "steward" });
    }
  });

  it("opens a draft begun before its member joined a second union, and shared there, under the union of the share", async () => {
    await secondUnion(other);
    const { draft, draftFile: file } = ids;
    await db.query("set local session_replication_role = replica");
    await db.query("update public.member_forms set organization_id=null,submitted_at=null,created_at=now()-interval '5 days' where id=$1", [draft]);
    await db.query("set local session_replication_role = origin");
    // By its date alone the draft would belong to the first union.
    expect(await itemUnion(draft)).toBe(org);
    expect(await open("mapleSteward", "form", draft)).toMatchObject(REFUSED);
    await db.query("insert into private.member_draft_steward_shares(form_id,steward_id,organization_id,chapter_id) values($1,$2,$3,$4)", [draft, users.mapleSteward.id, other, maple]);
    for (const [kind, id] of [["form", draft], ["form_file", file]]) {
      expect(await mayRead("mapleSteward", kind, id), kind).toBe(true);
      expect((await open("mapleSteward", kind, id)).entry, kind).toMatchObject({ organization_id: other, subject_user_id: users.member.id, actor_role: "steward" });
    }
  });

  it("opens a form sent without a recorded union for the Steward who may read it, in the union that lets them", async () => {
    await secondUnion(org);
    await db.query("set local session_replication_role = replica");
    const sent = await unrecorded("service_request", "submitted");
    await db.query("set local session_replication_role = origin");
    expect(await mayRead("cedarSteward", "form", sent)).toBe(true);
    expect((await open("cedarSteward", "form", sent)).entry).toMatchObject({ organization_id: org, actor_role: "steward" });
  });

  it("writes no entry for the member's own openings, and still lets the file open", async () => {
    for (const [kind, id] of [["case_file", ids.caseFile], ["form_file", ids.formFile], ["form", ids.form], ["form", ids.draft], ["pay_proof_file", ids.privatePayFile]]) {
      expect(await open("member", kind, id)).toMatchObject({ answer: { ok: true, recorded: false }, entries: 0 });
    }
  });

  it("answers a shared demo persona as practice and writes nothing", async () => {
    await db.query("update auth.users set email=$2 where id=$1", [users.cedarCoordinator.id, `gone-${users.cedarCoordinator.id}@example.invalid`]);
    const { email } = samplePersonas()[0];
    await db.query("update auth.users set email=$2 where email=$1", [email, `moved-${randomUUID()}@example.invalid`]);
    await db.query("update auth.users set email=$2 where id=$1", [users.cedarCoordinator.id, email]);
    expect(await open("cedarCoordinator", "case_file", ids.caseFile)).toMatchObject({ answer: { ok: true, recorded: false, practice: true }, entries: 0 });
  });

  it("writes one entry for the same person and file within ten minutes, and one for each other person, file and later time", async () => {
    const first = await open("cedarSteward", "case_file", ids.caseFile);
    expect(first.entries).toBe(1);
    expect(await open("cedarSteward", "case_file", ids.caseFile)).toMatchObject({ entries: 0, answer: { recorded: true, id: first.answer.id } });
    expect((await open("cedarCoordinator", "case_file", ids.caseFile)).entries).toBe(1);
    expect((await open("cedarSteward", "pay_proof_file", ids.payFile)).entries).toBe(1);
    await db.query("update public.member_access_events set occurred_at=now()-interval '11 minutes' where id=$1", [first.answer.id]);
    expect((await open("cedarSteward", "case_file", ids.caseFile)).entries).toBe(1);
  });

  // Every case write waits for one lock. An opening that writes nothing must not.
  it("asks for the case lock only when an entry is due", async () => {
    expect((await open("cedarSteward", "case_file", ids.caseFile)).entries).toBe(1);
    await db.query("create or replace function private.lock_case_graph(p_auth_ids uuid[], p_case_ids uuid[]) returns void language plpgsql security definer set search_path = '' as $f$ begin raise exception 'the lock was asked for'; end $f$");
    expect(await open("cedarSteward", "case_file", ids.caseFile)).toMatchObject({ entries: 0, answer: { recorded: true } });
    expect(await open("member", "case_file", ids.caseFile)).toMatchObject({ answer: { ok: true, recorded: false } });
    expect(await open("noRole", "case_file", ids.caseFile)).toMatchObject(REFUSED);
    expect(await open("cedarCoordinator", "case_file", ids.caseFile)).toMatchObject({ message: "the lock was asked for", entries: 0 });
  });

  it("shows the member who, what and when, and no file name", async () => {
    for (const [kind, id] of [["case_file", ids.caseFile], ["form_file", ids.formFile], ["form", ids.form], ["pay_proof_file", ids.payFile]]) await open("cedarSteward", kind, id);
    await claims(users.member);
    await db.query("set local role authenticated");
    const { rows: [{ v: list }] } = await db.query("select public.list_my_access_history(30) v");
    await db.query("reset role");
    expect(list.map((row) => row.action).sort()).toEqual(Object.values(ACTIONS).sort());
    expect(new Set(list.map((row) => row.actorLabel))).toEqual(new Set(["cedarSteward"]));
    expect(JSON.stringify(list)).not.toMatch(/fictional (?:pay slip|letter|stub)/i);
    const audits = (await db.query("select metadata::text m from public.organization_audit_events where actor_user_id=$1 and event_type='member_access_recorded'", [users.cedarSteward.id])).rows;
    expect(audits).toHaveLength(4);
    expect(JSON.stringify(audits)).not.toMatch(/fictional (?:pay slip|letter|stub)/i);
  });

  // Step one only: the storage rules are as they were, so a direct request is
  // still served and still leaves nothing. Step two changes this test.
  it("leaves the storage rules alone: reading by the rule itself writes nothing", async () => {
    for (const [kind, id] of [["case_file", ids.caseFile], ["form_file", ids.formFile], ["pay_proof_file", ids.payFile]]) {
      expect(await mayRead("cedarSteward", kind, id)).toBe(true);
      expect((await db.query("select provolatile v from pg_proc where oid=$1::regprocedure", [{ case_file: "private.can_read_member_case_object(text,text)", form_file: "private.can_read_member_form_object(text,text)", pay_proof_file: "private.can_read_member_evidence_log_object(text,text)" }[kind]])).rows[0].v).toBe("s");
    }
    expect(await written("cedarSteward")).toBe(0);
  });

  it("gives what does not exist, a wrong kind and an unfinished sign-in their own plain refusals", async () => {
    expect(await open("cedarSteward", "case_file", randomUUID())).toMatchObject(REFUSED);
    expect(await open("cedarSteward", "form_file", ids.caseFile)).toMatchObject(REFUSED);
    expect(await open("cedarSteward", "case_file", null)).toMatchObject(REFUSED);
    expect(await open("cedarSteward", "chapter_file", ids.caseFile)).toMatchObject({ code: "22023", message: "invalid kind", entries: 0 });
    await db.query("update auth.sessions set aal='aal1' where id=$1", [users.cedarSteward.session]);
    await claims(users.cedarSteward, { aal: "aal1" });
    await db.query("set local role authenticated");
    await expect(db.query("select public.record_member_file_opening('case_file',$1)", [ids.caseFile])).rejects.toMatchObject({ code: "42501", message: "mfa required" });
  });

  it("asks a restricted PIN sign-in to step up, in the words the pages know", async () => {
    await db.query("insert into private.member_pin_sessions(session_id,user_id) values($1,$2)", [users.cedarSteward.session, users.cedarSteward.id]);
    expect(await open("cedarSteward", "case_file", ids.caseFile)).toMatchObject({ code: "42501", message: "step-up required", entries: 0 });
  });

  it("is closed to people who are not signed in and to the server's own key", async () => {
    const { rows: [grants] } = await db.query(`select has_function_privilege('anon',f,'execute') anon, has_function_privilege('service_role',f,'execute') service,
      has_function_privilege('authenticated',f,'execute') signed_in from (select 'public.record_member_file_opening(text,uuid)'::regprocedure::oid f) t`);
    expect(grants).toEqual({ anon: false, service: false, signed_in: true });
  });

  it("stops where somebody else has changed one of the three checks, on and off", async () => {
    const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8"));
    await db.query("alter table public.member_access_events drop constraint member_access_events_entity_type_check, add constraint member_access_events_entity_type_check check (entity_type in ('member','case','role_grant','form','case_file','form_file','pay_proof_file','later'))");
    for (const text of [undo, inTransaction(loadMigrationSql(FRAGMENT))]) {
      await db.query("savepoint changed");
      await expect(db.query(text)).rejects.toMatchObject({ code: "55000", message: "unreviewed constraint: member_access_events_entity_type_check" });
      await db.query("rollback to savepoint changed");
    }
  });

  it("takes off only its own function, never a later version of it", async () => {
    const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8"));
    const { rows: [{ text }] } = await db.query("select pg_get_functiondef('public.record_member_file_opening(text,uuid)'::regprocedure) as text");
    await db.query(text.replace("interval '10 minutes'", "interval '11 minutes'"));
    await db.query("savepoint later");
    await expect(db.query(undo)).rejects.toMatchObject({ code: "55000", message: "unreviewed function: public.record_member_file_opening" });
    await db.query("rollback to savepoint later");
    expect((await open("cedarSteward", "case_file", ids.caseFile)).entries).toBe(1);
  });

  // #16458 has an undo of its own that stops when a right on its tables changed
  // later. Staff who cannot open files must not wait for that.
  it("comes off although somebody granted a right on a member's table later", async () => {
    const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8"));
    await db.query("grant select on public.member_cases to service_role; grant select (id) on public.member_cases to service_role; grant references on public.member_messages to service_role");
    await db.query(undo);
    expect((await db.query("select to_regprocedure('public.record_member_file_opening(text,uuid)') as gone")).rows).toEqual([{ gone: null }]);
  });

  // #15912 adds its own word to the check of the role and leaves it there while
  // an entry uses it. The function must still come off; the checks then stay.
  it.each([["without", false], ["with", true]])("comes off beside #15912's word, %s an entry that uses it, and leaves the checks", async (_name, used) => {
    const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8"));
    await db.query("alter table public.member_access_events drop constraint member_access_events_actor_role_bounded, add constraint member_access_events_actor_role_bounded check (actor_role in ('steward','coordinator','advisor','admin','vp','member','case_access'))");
    if (used) await db.query("insert into public.member_access_events(organization_id,subject_user_id,actor_user_id,actor_role,action,entity_type,entity_id) values($1,$2,$3,'case_access','viewed_case','case',$4)", [org, users.member.id, users.cedarSteward.id, ids.case]);
    const checks = () => db.query("select conname,pg_get_constraintdef(oid) d from pg_constraint where conrelid='public.member_access_events'::regclass and contype='c' order by 1").then(({ rows }) => rows);
    const before = await checks();
    await db.query(undo);
    expect((await db.query("select to_regprocedure('public.record_member_file_opening(text,uuid)') as gone")).rows).toEqual([{ gone: null }]);
    expect(await checks()).toEqual(before);
    // The limit that the undo's first lines name.
    await db.query("savepoint again");
    await expect(db.query(inTransaction(loadMigrationSql(FRAGMENT)))).rejects.toMatchObject({ code: "55000", message: "unreviewed constraint: member_access_events_actor_role_bounded" });
    await db.query("rollback to savepoint again");
  });

  it("comes off and goes on again, and an undo keeps the entries that were written", async () => {
    const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8"));
    const later = laterMigrationsNaming(findMigrationName(FRAGMENT), ["public.record_member_file_opening", "member_access_events_action_check"]);
    if (later.some((entry) => entry.hits.length)) return;
    await laterOff(db);
    const after = await schemaDigest(db);
    await db.query("savepoint undo");
    await db.query(undo);
    await expect(db.query("savepoint gone").then(() => db.query("insert into public.member_access_events(organization_id,subject_user_id,actor_user_id,actor_role,action,entity_type) values($1,$2,$3,'steward','viewed_form','form')", [org, users.member.id, users.cedarSteward.id]))).rejects.toMatchObject({ code: "23514" });
    await db.query("rollback to savepoint gone");
    await db.query(inTransaction(loadMigrationSql(FRAGMENT)));
    expect(await schemaDigest(db)).toEqual(after);
    const { answer } = await open("cedarSteward", "form", ids.form);
    await db.query(undo);
    expect((await db.query("select action from public.member_access_events where id=$1", [answer.id])).rows).toEqual([{ action: "viewed_form" }]);
    await db.query(inTransaction(loadMigrationSql(FRAGMENT)));
    expect(await schemaDigest(db)).toEqual(after);
  }, 60000);
});
