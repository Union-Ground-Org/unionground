// @vitest-environment node
//
// REQ-UNIONGROUND-CHAPTER-ROSTER-DELEGATE-20261217 (#14531): the roster
// officer, a chapter office that sends plain roster invitations into its own
// chapter and reads and exports that chapter's directory, without
// administrator access. Only organization and chapter administrators grant or
// revoke it, from a full aal2 session with a second factor; the holder uses it
// only from such a session. It ships behind the held switch
// features.member_invitations.roster_office. Fictional tenants; every refusal
// has an allowed control; every row is rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, latestFnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { releaseLearningPeriodHold } from "./helpers/learningPeriodHold.js";

const MIGRATION = "20261218221000_chapter_roster_officer.sql";
const SWITCH = "features.member_invitations.roster_office";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const functionMap = JSON.parse(readFileSync(new URL("../config/function-map.json", import.meta.url), "utf8"));
const lower = (text) => stripComments(text).toLowerCase();

describe("chapter roster officer (static)", () => {
  const sql = loadMigrationSql(MIGRATION);
  const code = stripComments(sql);

  it("runs in one transaction behind the reviewed predecessors and holds its switch", () => {
    expect(code.trimStart().startsWith("begin;")).toBe(true);
    expect(code.trimEnd().endsWith("commit;")).toBe(true);
    expect(code).toContain("raise exception 'Unreviewed roster officer predecessor'");
    expect(code).toContain(`('${SWITCH}', 'boolean', 'Chapter roster officer',`);
    expect(code).toMatch(/'true', null, null, null, 2687, 'security', true, true, 'infinity'\);/);
    expect(functionMap.functions.find((entry) => entry.id === "admin-desk").switches).toContain(SWITCH);
  });

  it("grants the office only through administrators, never the President's office branch or a capability", () => {
    const writer = lower(latestFnBody("set_member_chapter_role"));
    expect(writer).toContain("'secretary', 'records', 'treasurer', 'roster') then");
    // The President's branch still names only the three offices.
    expect(writer).toContain("(p_role in ('secretary','records','treasurer') and private.member_has_chapter_role(p_chapter_id,array['vp']))");
    expect(writer).toContain("if p_role = 'roster' then\n    perform private.member_pin_require_full_session();\n    if not private.roster_office_session() then");
    expect(writer).toContain(`and not private.organization_feature_enabled(target_org, '${SWITCH}') then`);
    // Naming is journalled once for
    // a learning-period Undo; set_member_access_role journals for its inner call.
    expect(writer).toContain("if coalesce(pg_catalog.current_setting('sg.learning_role_scope_writer', true), '') <> '1' then");
    expect(writer).not.toContain("p_role <> 'roster'");
    const undo = lower(latestFnBody("private.learning_undo_chapter_role"));
    expect(undo).toContain("if role_name = 'roster' then\n      perform private.member_pin_require_full_session();\n      if not private.roster_office_session() then");
    expect(undo).toContain(`if not private.organization_feature_enabled(chapter_org, '${SWITCH}') then`);
    expect(undo).toContain("(role_name in ('secretary', 'records', 'treasurer') and private.member_has_chapter_role(chapter, array['vp']))");
    const membershipUndo = lower(latestFnBody("private.learning_undo_chapter_membership"));
    expect(membershipUndo).toContain("if item ->> 'role' = 'roster' then\n            perform private.member_pin_require_full_session();");
    expect(membershipUndo).toContain(`if not private.organization_feature_enabled(chapter_org, '${SWITCH}') then`);
    // No capability row or organization grant names it (the re-emitted Undo
    // handler keeps its existing scope handling for the scoped roles).
    // (The re-emitted membership Undo keeps its existing last-admin check.)
    const own = code.replace(stripComments(fnBody(sql, "private.learning_undo_chapter_membership(")), "");
    expect(own).not.toMatch(/chapter_role_capabilities|organization_role_grants/);
    expect(code).not.toMatch(/'roster'[^;]*chapter_role_scopes|chapter_role_scopes[^;]*'roster'/);
    // Member operations stay administrator-only: this migration never names them.
    expect(code).not.toMatch(/stage_member_operations_import|member_operations_batch/);
  });

  it("checks a full aal2 session with a second factor for the session, the holder and the admin read", () => {
    const session = lower(fnBody(sql, "private.roster_office_session("));
    for (const part of ["not private.member_pin_session_restricted()", "private.mfa_satisfied()",
      "coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'", "private.has_second_factor((select auth.uid()))"]) {
      expect(session).toContain(part);
    }
    const holder = lower(fnBody(sql, "private.chapter_roster_office_holder("));
    expect(holder).toContain("private.roster_office_session()");
    expect(holder).toContain("p_chapter_id = private.current_member_chapter()");
    expect(holder).toContain(`private.organization_feature_enabled(p_organization_id, '${SWITCH}')`);
    expect(holder).toContain("private.member_has_chapter_role(p_chapter_id, array['roster'])");
    const read = lower(fnBody(sql, "public.get_chapter_roster_office("));
    expect(read).toContain("private.roster_office_session()");
    // Off, it lists only people still holding the office.
    expect(read).toContain("'enabled', enabled,");
    expect(read).toContain("where enabled and m.chapter_id = p_chapter_id");
    expect(read).not.toMatch(/email|phone/);
  });

  it("exports directory fields only and names every staff role in both languages", () => {
    const exporter = lower(latestFnBody("export_member_directory_csv"));
    for (const banned of ["email", "address", "member_cases", "ballot"]) expect(exporter).not.toContain(banned);
    expect(exporter).toContain("when 'coordinator' then case when spanish then 'coordinador/a de quejas' else 'grievance coordinator' end");
    expect(exporter).toContain("when 'roster' then case when spanish then 'encargado/a de la lista' else 'roster officer' end");
    expect(exporter).toContain("when roster_office then 'roster_office'");
  });

  it("sends a roster officer's invitations only through the server, charged to the officer's own allowance", () => {
    // The user-callable roster create and delivery stay Main's, administrator-only.
    expect(code).not.toMatch(/function public\.(create_roster_member_invitation|record_member_invitation_delivery)\(/i);
    expect(lower(latestFnBody("create_roster_member_invitation"))).not.toContain("roster_office");
    expect(lower(latestFnBody("private.require_member_invitation_inviter_chapter"))).not.toContain("roster");
    expect(lower(latestFnBody("private.member_invitation_chapter_administrable"))).not.toContain("roster");
    const create = lower(fnBody(sql, "public.create_roster_officer_invitation("));
    expect(create).toContain("coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' or caller is null");
    expect(create).toContain("join public.member_role_chapters rc on rc.user_id = p.id and rc.chapter_id = c.id and rc.role = 'roster'");
    expect(create).toContain("hashtextextended('organization-role:' || caller_org::text, 509)");
    expect(create).toContain("hashtextextended('member-chapter:' || caller::text, 0)");
    // Every row is charged to the officer's own scopes, and the founding caps
    // are checked, before the answer can depend on the address.
    const branch = create.indexOf("select 1 from auth.users u");
    for (const step of ["'roster-officer:' || caller::text, 'roster-hour'", "'roster-officer:' || caller::text, 'roster-day'",
      "not private.organization_clears_signup_boundary(caller_org)"]) {
      expect(create.indexOf(step), step).toBeGreaterThan(-1);
      expect(create.indexOf(step), step).toBeLessThan(branch);
    }
    // The officer's own scope, never the chapter's or an administrator's.
    expect(create).not.toMatch(/'chapter:' \|\||'admin:' \|\|/);
    for (const name of ["create_roster_officer_invitation(uuid, text, text, text, text, text)", "record_roster_officer_invitation_delivery(uuid, uuid, integer, text)"]) {
      expect(code).toContain(`revoke all on function public.${name} from public, anon, authenticated, service_role;\ngrant execute on function public.${name} to service_role;`);
    }
    expect(lower(fnBody(sql, "public.record_roster_officer_invitation_delivery("))).toContain("source = 'roster' and invited_by = caller");
    expect(lower(fnBody(sql, "public.roster_officer_invitation_session("))).toContain("private.chapter_roster_office_holder(organization, chapter)");
  });

  it("pins the new functions in the database contract", () => {
    expect(contract.functions.find((row) => row.sig === "public.get_chapter_roster_office(p_chapter_id text, p_query text)"))
      .toMatchObject({ secdef: true, exec: "authenticated" });
    expect(contract.functions.find((row) => row.sig === "public.roster_officer_invitation_session()")).toMatchObject({ secdef: true, exec: "authenticated" });
    for (const sig of ["public.create_roster_officer_invitation(p_actor uuid, p_chapter_id text, p_email text, p_full_name text, p_locale text, p_token_hash text)",
      "public.record_roster_officer_invitation_delivery(p_actor uuid, p_invitation_id uuid, p_delivery_version integer, p_outcome text)"]) {
      expect(contract.functions.find((row) => row.sig === sig), sig).toMatchObject({ secdef: true, exec: "service_role" });
    }
    for (const name of ["roster_office_session()", "chapter_roster_office_holder(p_organization_id uuid, p_chapter_id text)"]) {
      expect(contract.functions.find((row) => row.sig === `private.${name}`), name).toMatchObject({ secdef: true, exec: "" });
    }
    expect(contract.functions.some((row) => row.sig.startsWith("private.require_roster_invitation_chapter("))).toBe(false);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("chapter roster officer on a disposable database", () => {
  let client;

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    client = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "chapter-roster-officer-rollback-proof" });
    await client.connect();
    await client.query("set statement_timeout = '15s'");
  });

  afterAll(async () => {
    await client?.end();
  });

  async function tenants() {
    const orgA = randomUUID();
    const orgB = randomUUID();
    const main = `hbr-main-${orgA}`;
    const east = `hbr-east-${orgA}`;
    const other = `pkt-${orgB}`;
    await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$3), ($4,$5,$6)",
      [orgA, `hbr-${orgA}`, `Harrow Bay Library Workers ${orgA}`, orgB, `pkt-${orgB}`, `Port Kinsey Transit ${orgB}`]);
    await client.query(
      `insert into public.chapters(id,name,slug,region,organization_id,order_index)
       values ($1,'Main Branch',$1,'proof',$4,9981), ($2,'Eastside Branch',$2,'proof',$4,9982), ($3,'Depot',$3,'proof',$5,9983)`,
      [main, east, other, orgA, orgB]);
    return { orgA, orgB, main, east, other };
  }

  async function person(t, chapter, { organization = t.orgA, role = null, name = null } = {}) {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, name ?? `Proof ${id.slice(0, 8)}`]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [organization, id]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
    await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    if (role) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [id, role, chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    }
    return id;
  }

  async function actAs(userId, { pin = false, aal = "aal2" } = {}) {
    const session = randomUUID();
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,$3,now(),now())", [session, userId, aal]);
    if (pin) await client.query("insert into private.member_pin_sessions(session_id,user_id) values ($1,$2)", [session, userId]);
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId, role: "authenticated", aal, session_id: session })]);
    await client.query("set local role authenticated");
  }

  async function asOwner() {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
  }

  async function capture(statement, args = []) {
    await client.query("savepoint cell");
    try {
      const result = await client.query(statement, args);
      await client.query("release savepoint cell");
      return { ok: true, value: result.rows[0]?.v ?? null, code: "", message: "" };
    } catch (error) {
      await client.query("rollback to savepoint cell");
      return { ok: false, value: null, code: error.code || "", message: error.message || "" };
    }
  }

  async function as(userId, statement, args = [], options = {}) {
    await actAs(userId, options);
    const result = await capture(statement, args);
    await asOwner();
    return result;
  }

  const release = () => client.query("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
  const setRole = (actor, user, chapter, enabled, options) => as(actor,
    "select public.set_member_chapter_role($1, $2, 'roster', $3) as v", [user, chapter, enabled], options);
  const holds = async (user, chapter) => (await client.query(
    "select count(*)::integer as n from public.member_role_chapters where user_id=$1 and chapter_id=$2 and role='roster'", [user, chapter])).rows[0].n === 1;
  const access = (userId, options) => as(userId, "select public.get_member_directory_access() as v", [], options);
  const directory = (userId, options) => as(userId, "select public.get_admin_member_directory('', null, null, 50) as v", [], options);
  const exported = (userId, org, chapter, locale = "en", options) => as(userId, "select public.export_member_directory_csv($1, $2, $3) as v", [org, chapter, locale], options);
  const hash = () => randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
  const invite = (userId, chapter, options, email = `${randomUUID()}@example.invalid`) => as(userId,
    "select public.create_roster_member_invitation($1, 'Rosa Prueba', $2, 'es', $3) as v", [email, chapter, hash()], options);
  const officeRead = (userId, chapter, query = "", options) => as(userId, "select public.get_chapter_roster_office($1, $2) as v", [chapter, query], options);
  // The API's route for a roster officer: their own session, then the server's create.
  async function asService(statement, args = []) {
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "service_role" })]);
    await client.query("set local role service_role");
    const result = await capture(statement, args);
    await asOwner();
    return result;
  }
  const officerSession = (userId, options) => as(userId, "select public.roster_officer_invitation_session() as v", [], options);
  const officerSend = (userId, chapter, email = `${randomUUID()}@example.invalid`) => asService(
    "select public.create_roster_officer_invitation($1, $2, $3, 'Rosa Prueba', 'es', $4) as v", [userId, chapter, email, hash()]);
  const officerRecord = (userId, invitation, outcome = "sent") => asService(
    "select public.record_roster_officer_invitation_delivery($1, $2, $3, $4) as v", [userId, invitation.invitationId, invitation.deliveryVersion, outcome]);

  it("does not exist while the switch is held", async () => {
    await client.query("begin");
    try {
      const t = await tenants();
      const admin = await person(t, t.main, { role: "admin" });
      const member = await person(t, t.main);
      expect(await setRole(admin, member, t.main, true)).toMatchObject({ ok: false, code: "22023", message: "unknown role" });
      expect(await holds(member, t.main)).toBe(false);
      expect(await officeRead(admin, t.main)).toMatchObject({ ok: true, value: { chapterId: t.main, enabled: false, holders: [], members: [] } });
      // A row written outside the writer still opens nothing while held.
      const holder = await person(t, t.main, { role: "roster" });
      expect((await access(holder)).value).toEqual({ canRead: false });
      expect(await directory(holder)).toMatchObject({ ok: false, code: "42501" });
      expect(await exported(holder, t.orgA, t.main)).toMatchObject({ ok: false, code: "42501" });
      expect(await invite(holder, t.main)).toMatchObject({ ok: false, code: "42501" });
      expect(await officerSession(holder)).toMatchObject({ ok: false, code: "42501", message: "roster officer required" });
      expect(await officerSend(holder, t.main)).toMatchObject({ ok: false, code: "42501", message: "roster officer required" });
      // Control: the chapter admin's own roster send still works, with Main's answer.
      expect(await invite(admin, t.main)).toMatchObject({ ok: true, value: { accepted: true, send: true, source: "roster" } });
    } finally {
      await client.query("rollback");
    }
  });

  it("is granted and revoked only by an administrator in a full aal2 session", async () => {
    await client.query("begin");
    try {
      await release();
      const t = await tenants();
      const chapterAdmin = await person(t, t.main, { role: "admin" });
      const orgAdmin = await person(t, t.east);
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin')", [t.orgA, orgAdmin]);
      const president = await person(t, t.main, { role: "vp" });
      const eastAdmin = await person(t, t.east, { role: "admin" });
      const member = await person(t, t.main, { name: "Marta Lista" });
      const other = await person(t, t.main, { name: "Otto Lista" });

      expect(await setRole(president, member, t.main, true)).toMatchObject({ ok: false, code: "42501" });
      expect(await setRole(eastAdmin, member, t.main, true)).toMatchObject({ ok: false, code: "42501" });
      expect(await setRole(member, other, t.main, true)).toMatchObject({ ok: false, code: "42501" });
      expect(await setRole(chapterAdmin, member, t.main, true, { aal: "aal1" })).toMatchObject({ ok: false, code: "42501" });
      expect(await setRole(chapterAdmin, member, t.main, true, { pin: true })).toMatchObject({ ok: false, code: "42501" });
      expect(await holds(member, t.main)).toBe(false);

      expect(await setRole(chapterAdmin, member, t.main, true)).toMatchObject({ ok: true, value: { role: "roster", enabled: true } });
      expect(await holds(member, t.main)).toBe(true);
      const audit = await client.query("select action, detail from public.member_admin_audit where actor=$1 and target_user=$2", [chapterAdmin, member]);
      expect(audit.rows).toEqual([{ action: "grant_role", detail: { role: "roster", chapterId: t.main, changed: true } }]);
      // The organization admin grants from another chapter of the organization.
      expect(await setRole(orgAdmin, other, t.main, true)).toMatchObject({ ok: true });

      const read = await officeRead(chapterAdmin, t.main);
      expect(read.ok, read.message).toBe(true);
      expect(read.value.holders).toEqual([{ userId: member, name: "Marta Lista" }, { userId: other, name: "Otto Lista" }]);
      expect(read.value.members.map((row) => row.userId)).toEqual(expect.arrayContaining([chapterAdmin, president]));
      expect(read.value.members.map((row) => row.userId)).not.toContain(member);
      expect(JSON.stringify(read.value)).not.toContain("example.invalid");
      expect((await officeRead(chapterAdmin, t.main, "Marta")).value.members).toEqual([]);
      for (const refused of [president, member, eastAdmin]) {
        expect(await officeRead(refused, t.main)).toMatchObject({ ok: false, code: "42501" });
      }
      expect(await officeRead(chapterAdmin, t.main, "", { aal: "aal1" })).toMatchObject({ ok: false, code: "42501" });

      // Revoking also needs the step-up session, and works with the switch off.
      expect(await setRole(president, member, t.main, false)).toMatchObject({ ok: false, code: "42501" });
      expect(await setRole(chapterAdmin, member, t.main, false, { aal: "aal1" })).toMatchObject({ ok: false, code: "42501" });
      await client.query("insert into public.organization_setting_values(organization_id,setting_key,value) values ($1,$2,'false'::jsonb)", [t.orgA, SWITCH]);
      expect(await setRole(chapterAdmin, president, t.main, true)).toMatchObject({ ok: false, code: "22023", message: "unknown role" });
      // Switched off, administrators still see who holds it, to remove them.
      const off = await officeRead(chapterAdmin, t.main);
      expect(off).toMatchObject({ ok: true, value: { enabled: false, members: [] } });
      expect(off.value.holders.map((row) => row.userId).sort()).toEqual([member, other].sort());
      expect(await officeRead(president, t.main)).toMatchObject({ ok: false, code: "42501" });
      expect(await setRole(chapterAdmin, member, t.main, false)).toMatchObject({ ok: true, value: { enabled: false } });
      expect(await holds(member, t.main)).toBe(false);
    } finally {
      await client.query("rollback");
    }
  });

  it("reads and exports only the holder's chapter directory, without email, in a full aal2 session", async () => {
    await client.query("begin");
    try {
      await release();
      const t = await tenants();
      const admin = await person(t, t.main, { role: "admin" });
      const holder = await person(t, t.main, { name: "Rita Lista" });
      const coordinator = await person(t, t.main, { role: "coordinator", name: "Carla Quejas" });
      const member = await person(t, t.main, { name: "Mario Socio" });
      const eastMember = await person(t, t.east);
      expect(await setRole(admin, holder, t.main, true)).toMatchObject({ ok: true });

      expect((await access(holder)).value).toEqual({ canRead: true, canExport: true, scope: "chapter", chapterId: t.main });
      const read = await directory(holder);
      expect(read.ok, read.message).toBe(true);
      const ids = read.value.items.map((item) => item.userId);
      expect(ids).toEqual(expect.arrayContaining([holder, coordinator, member, admin]));
      expect(ids).not.toContain(eastMember);
      expect(read.value.items.every((item) => item.displayTitleEditable === false)).toBe(true);
      expect(JSON.stringify(read.value)).not.toContain("example.invalid");

      const english = await exported(holder, t.orgA, t.main);
      expect(english.ok, english.message).toBe(true);
      const [header, ...rows] = english.value.csv.trim().split("\r\n");
      expect(header).toBe("Full name,Member since,Chapter,Officer title,Staff roles,Pronouns,Job title,Worksite,Shift,Job classification,Phone");
      expect(rows.find((row) => row.startsWith('"Rita Lista"'))).toContain('"Roster officer"');
      expect(rows.find((row) => row.startsWith('"Carla Quejas"'))).toContain('"Grievance coordinator"');
      expect(english.value.csv).not.toContain("example.invalid");
      const spanish = await exported(holder, t.orgA, t.main, "es");
      expect(spanish.value.csv).toContain("Encargado/a de la lista");
      expect(spanish.value.csv).toContain("Coordinador/a de quejas");
      const logged = await client.query("select entity_id, metadata from public.organization_audit_ledger where actor_user_id=$1 and event_type='member_directory_export'", [holder]);
      expect(logged.rows.map((row) => row.metadata.role)).toEqual(["roster_office", "roster_office"]);
      expect(logged.rows[0].entity_id).toBe(t.main);

      for (const options of [{ aal: "aal1" }, { pin: true }]) {
        expect((await access(holder, options)).value).toEqual({ canRead: false });
        expect(await directory(holder, options)).toMatchObject({ ok: false, code: "42501" });
        expect(await exported(holder, t.orgA, t.main, "en", options)).toMatchObject({ ok: false, code: "42501" });
      }
      // Control: an ordinary member reads nothing.
      expect((await access(member)).value).toEqual({ canRead: false });
      // The organization turning the switch off ends the office's reads.
      await client.query("insert into public.organization_setting_values(organization_id,setting_key,value) values ($1,$2,'false'::jsonb)", [t.orgA, SWITCH]);
      expect((await access(holder)).value).toEqual({ canRead: false });
      expect(await exported(holder, t.orgA, t.main)).toMatchObject({ ok: false, code: "42501" });
    } finally {
      await client.query("rollback");
    }
  });

  it("sends a roster officer's plain invitations only through the server, into their own chapter, and nothing else", async () => {
    await client.query("begin");
    try {
      await release();
      const t = await tenants();
      const admin = await person(t, t.main, { role: "admin" });
      const holder = await person(t, t.main);
      expect(await setRole(admin, holder, t.main, true)).toMatchObject({ ok: true });

      // The route's first step, under the officer's own session.
      expect(await officerSession(holder)).toMatchObject({ ok: true, value: { userId: holder, chapterId: t.main } });
      for (const options of [{ aal: "aal1" }, { pin: true }]) {
        expect(await officerSession(holder, options)).toMatchObject({ ok: false, code: "42501" });
      }
      expect(await officerSession(admin)).toMatchObject({ ok: false, code: "42501" });

      // The server creates and records the invitation for the officer.
      const sent = await officerSend(holder, t.main);
      expect(sent, JSON.stringify(sent)).toMatchObject({ ok: true, value: { accepted: true, send: true, source: "roster" } });
      const row = (await client.query("select chapter_id, initial_role, source, invited_by, status, expires_at > now() + interval '6 days' as week from public.member_invitations where id=$1", [sent.value.invitationId])).rows[0];
      expect(row).toEqual({ chapter_id: t.main, initial_role: null, source: "roster", invited_by: holder, status: "pending", week: true });
      expect(await officerRecord(holder, sent.value)).toMatchObject({ ok: true, value: { recorded: true } });

      // Called directly with the officer's own access, nothing reads whether
      // an address has an account: every roster and delivery call is refused.
      const direct = [
        ["select public.create_roster_member_invitation($1, 'Ana Prueba', $2, 'en', $3) as v", [`${randomUUID()}@example.invalid`, t.main, hash()]],
        ["select public.create_roster_officer_invitation($1, $2, $3, 'Ana Prueba', 'en', $4) as v", [holder, t.main, `${randomUUID()}@example.invalid`, hash()]],
        ["select public.record_roster_officer_invitation_delivery($1, $2, $3, 'sent') as v", [holder, sent.value.invitationId, sent.value.deliveryVersion]],
        ["select public.record_member_invitation_delivery($1, $2, 'sent') as v", [sent.value.invitationId, sent.value.deliveryVersion]],
        ["select public.create_member_invitation($1, 'Ana Prueba', $2, null, 'en', $3) as v", [`${randomUUID()}@example.invalid`, t.main, hash()]],
        ["select public.get_member_invitations(50) as v", []],
        ["select public.stage_member_operations_import('member', 'members.csv', '{}'::jsonb, '[]'::jsonb, $1) as v", [randomUUID()]],
      ];
      for (const [statement, args] of direct) {
        const refused = await as(holder, statement, args);
        expect(refused, statement).toMatchObject({ ok: false, code: "42501" });
        expect(refused.value, statement).toBeNull();
      }

      // Another chapter and another sender's invitation are refused.
      expect(await officerSend(holder, t.east)).toMatchObject({ ok: false, code: "42501", message: "roster officer required" });
      const adminSent = await invite(admin, t.main);
      expect(adminSent).toMatchObject({ ok: true, value: { send: true } });
      expect(await officerRecord(holder, adminSent.value)).toMatchObject({ ok: true, value: { recorded: false } });
      // Revoked, the server sends nothing more for them.
      expect(await setRole(admin, holder, t.main, false)).toMatchObject({ ok: true });
      expect(await officerSend(holder, t.main)).toMatchObject({ ok: false, code: "42501", message: "roster officer required" });
    } finally {
      await client.query("rollback");
    }
  });

  it("offers a learning-period Undo of naming and removing, journalled once, under the grant's own checks", async () => {
    await client.query("begin");
    try {
      await release();
      await releaseLearningPeriodHold(client);
      const t = await tenants();
      const admin = await person(t, t.main, { role: "admin" });
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin')", [t.orgA, admin]);
      const otherAdmin = await person(t, t.main, { role: "admin" });
      const first = await person(t, t.main, { name: "Una Lista" });
      const second = await person(t, t.main, { name: "Dos Lista" });
      expect(await as(admin, "select public.start_organization_learning_period() as v")).toMatchObject({ ok: true });
      const journal = async (user) => (await client.query(
        "select id, action_kind, version from private.learning_action_journal where target_table = 'public.member_role_chapters' and target_id = $1 order by created_at, id",
        [`${user}:roster:${t.main}`])).rows;
      const undo = (actor, entry, options) => as(actor, "select public.undo_my_learning_action($1, $2) as v", [entry.id, entry.version], options);

      // Each server path journals the naming once.
      expect(await setRole(admin, first, t.main, true)).toMatchObject({ ok: true });
      expect(await as(admin, "select public.set_member_access_role($1, $2, 'roster', true) as v", [second, t.main])).toMatchObject({ ok: true });
      const [named] = await journal(first);
      expect(await journal(first)).toEqual([expect.objectContaining({ action_kind: "chapter_role_grant" })]);
      expect(await journal(second)).toEqual([expect.objectContaining({ action_kind: "chapter_role_grant" })]);

      // Refused for another person, a session without the second step, and
      // while the switch is held or turned off; nothing changes.
      expect(await undo(otherAdmin, named)).toMatchObject({ ok: false, code: "P0002" });
      expect(await undo(admin, named, { aal: "aal1" })).toMatchObject({ ok: false, code: "42501" });
      await client.query("update public.platform_setting_definitions set release_at = 'infinity' where key = $1", [SWITCH]);
      expect(await undo(admin, named)).toMatchObject({ ok: false, code: "42501", message: "roster office unavailable" });
      await release();
      await client.query("insert into public.organization_setting_values(organization_id,setting_key,value) values ($1,$2,'false'::jsonb)", [t.orgA, SWITCH]);
      expect(await undo(admin, named)).toMatchObject({ ok: false, code: "42501", message: "roster office unavailable" });
      await client.query("delete from public.organization_setting_values where organization_id = $1 and setting_key = $2", [t.orgA, SWITCH]);
      expect(await holds(first, t.main)).toBe(true);

      // The namer undoes exactly that grant; the other naming stands.
      expect(await undo(admin, named)).toMatchObject({ ok: true });
      expect(await holds(first, t.main)).toBe(false);
      expect(await holds(second, t.main)).toBe(true);
      expect((await undo(admin, { ...named, version: named.version + 1 })).value).toMatchObject({ status: "already_undone" });

      // A removal is journalled once and its Undo names them again, under the same checks.
      expect(await setRole(admin, second, t.main, false)).toMatchObject({ ok: true });
      const removed = (await journal(second)).find((entry) => entry.action_kind === "chapter_role_revoke");
      expect((await journal(second)).filter((entry) => entry.action_kind === "chapter_role_revoke")).toHaveLength(1);
      expect(await undo(admin, removed, { pin: true })).toMatchObject({ ok: false, code: "42501" });
      expect(await undo(admin, removed)).toMatchObject({ ok: true });
      expect(await holds(second, t.main)).toBe(true);
    } finally {
      await client.query("rollback");
    }
  });
  it("charges every row to the officer's own allowance and answers alike for every address", async () => {
    await client.query("begin");
    try {
      await release();
      const t = await tenants();
      const admin = await person(t, t.main, { role: "admin" });
      const holder = await person(t, t.main);
      expect(await setRole(admin, holder, t.main, true)).toMatchObject({ ok: true });
      const account = await person(t, t.east);
      const accountEmail = (await client.query("select email from auth.users where id = $1", [account])).rows[0].email;
      const used = async (scope, operation) => (await client.query(
        "select coalesce((select request_count from private.member_invitation_admin_limits where scope_key = $1 and operation = $2), 0)::integer as n",
        [scope, operation])).rows[0].n;
      const officer = async () => [await used(`roster-officer:${holder}`, "roster-hour"), await used(`roster-officer:${holder}`, "roster-day")];
      const chapterAndAdmin = async () => [await used(`chapter:${t.main}`, "roster-day"), await used(`admin:${admin}`, "roster-hour")];

      // Before exhaustion: an address in use and a new one each cost one unit
      // of the officer's own hour and day, and nothing of the chapter's or the administrator's.
      const start = await officer();
      const shared = await chapterAndAdmin();
      const first = await officerSend(holder, t.main, accountEmail);
      expect(first, JSON.stringify(first)).toMatchObject({ ok: true, value: { accepted: true, send: false } });
      expect(await officer()).toEqual(start.map((n) => n + 1));
      expect(await officerSend(holder, t.main)).toMatchObject({ ok: true, value: { accepted: true, send: true } });
      expect(await officer()).toEqual(start.map((n) => n + 2));
      expect(await chapterAndAdmin()).toEqual(shared);
      // An administrator's sends move the chapter's allowance, never the officer's,
      // and an address in use still costs them nothing (the October rule).
      const before = await officer();
      expect(await invite(admin, t.main)).toMatchObject({ ok: true, value: { send: true } });
      const afterAdmin = await chapterAndAdmin();
      expect(afterAdmin).toEqual(shared.map((n) => n + 1));
      expect(await invite(admin, t.main, undefined, accountEmail)).toMatchObject({ ok: true, value: { accepted: true, send: false } });
      expect(await chapterAndAdmin()).toEqual(afterAdmin);
      expect(await officer()).toEqual(before);

      const spend = (operation, count) => client.query(
        "insert into private.member_invitation_admin_limits(scope_key, operation, window_started_at, request_count) values ($1, $2, now(), $3) on conflict (scope_key, operation) do update set window_started_at = now(), request_count = $3",
        [`roster-officer:${holder}`, operation, count]);
      const hourly = (await client.query("select private.organization_limit($1, 'limits.security.invitation_roster_admin_hourly') as n", [t.orgA])).rows[0].n;
      const daily = (await client.query("select private.organization_limit($1, 'limits.security.invitation_roster_chapter_daily') as n", [t.orgA])).rows[0].n;
      for (const [operation, limit] of [["roster-hour", hourly], ["roster-day", daily]]) {
        // At the last unit: whichever address comes first uses it; then both are refused alike.
        await client.query("savepoint spent");
        await spend(operation, limit - 1);
        expect(await officerSend(holder, t.main, accountEmail), operation).toMatchObject({ ok: true, value: { accepted: true, send: false } });
        const known = await officerSend(holder, t.main, accountEmail);
        const unknown = await officerSend(holder, t.main);
        expect(known, operation).toEqual(unknown);
        expect(known, operation).toMatchObject({ ok: false, code: "P0001", message: "invitation rate limited" });
        expect(await used(`roster-officer:${holder}`, operation), operation).toBe(limit);
        // The administrators' chapter allowance is untouched by the officer's exhaustion.
        expect(await invite(admin, t.main), operation).toMatchObject({ ok: true, value: { send: true } });
        await client.query("rollback to savepoint spent");
      }

      // At an unverified organization's founding cap, both are refused alike.
      await client.query("update public.organizations set self_serve_created_at = now() - interval '1 day', verified_at = null where id = $1", [t.orgA]);
      const seeded = (await client.query(
        "select count(*)::integer as n from public.member_invitations i join public.chapters c on c.id = i.chapter_id where c.organization_id = $1 and i.created_at > now() - interval '24 hours'",
        [t.orgA])).rows[0].n;
      for (let index = seeded; index < 20; index += 1) {
        await client.query(
          `insert into public.member_invitations (normalized_email, full_name, first_name, initials, chapter_id, initial_role, locale, token_hash, status, delivery_version, invited_by, expires_at)
           values ($1, 'Cap Invitee', 'Cap', 'CI', $2, null, 'en', $3, 'pending', 1, $4, clock_timestamp() + interval '7 days')`,
          [`cap-${randomUUID()}@example.invalid`, t.main, hash(), admin]);
      }
      const knownAtCap = await officerSend(holder, t.main, accountEmail);
      const unknownAtCap = await officerSend(holder, t.main);
      expect(knownAtCap).toEqual(unknownAtCap);
      expect(knownAtCap).toMatchObject({ ok: false, code: "P0001", message: "invitation rate limited" });
    } finally {
      await client.query("rollback");
    }
  });

  it("puts a roster officer back with an undone chapter removal only under the office's checks", async () => {
    await client.query("begin");
    try {
      await release();
      await releaseLearningPeriodHold(client);
      const t = await tenants();
      const admin = await person(t, t.main, { role: "admin" });
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin')", [t.orgA, admin]);
      const holder = await person(t, t.main, { name: "Rita Lista" });
      await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [holder, t.east]);
      expect(await setRole(admin, holder, t.main, true)).toMatchObject({ ok: true });
      expect(await as(admin, "select public.start_organization_learning_period() as v")).toMatchObject({ ok: true });
      expect(await as(admin, "select public.revoke_member_chapter_membership($1, $2) as v", [holder, t.main])).toMatchObject({ ok: true });
      expect(await holds(holder, t.main)).toBe(false);
      const [removal] = (await client.query(
        "select id, version from private.learning_action_journal where target_table = 'public.member_chapter_memberships' and target_id = $1",
        [`m:${holder}:${t.main}`])).rows;
      const undo = (options) => as(admin, "select public.undo_my_learning_action($1, $2) as v", [removal.id, removal.version], options);
      expect(await undo({ aal: "aal1" })).toMatchObject({ ok: false, code: "42501" });
      await client.query("insert into public.organization_setting_values(organization_id,setting_key,value) values ($1,$2,'false'::jsonb)", [t.orgA, SWITCH]);
      expect(await undo()).toMatchObject({ ok: false, code: "42501", message: "roster office unavailable" });
      expect(await holds(holder, t.main)).toBe(false);
      await client.query("delete from public.organization_setting_values where organization_id = $1 and setting_key = $2", [t.orgA, SWITCH]);
      expect(await undo()).toMatchObject({ ok: true });
      expect(await holds(holder, t.main)).toBe(true);
    } finally {
      await client.query("rollback");
    }
  });
});
