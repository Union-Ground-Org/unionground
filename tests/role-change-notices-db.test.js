// @vitest-environment node
//
// #15796: a person whose role or region is given, changed or ended is told
// (*_role_changes_and_first_steward_notices.sql), and Access history names the role, the place
// and the region.
//
// Offline half: the texts exist in English and Spanish and the website and the
// phones recognize them. Live half (disposable loopback only, one rolled-back
// transaction per test): who is told for each writer, once per event, never the
// person who makes the change, and what the person reads in Access history.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { presentAccessHistory } from "../src/features/accessHistory/presenters.js";
import { normalizeAccessEvent } from "../src/features/accessHistory/event.js";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { presentRoleNotice, roleNotices } from "../src/lib/roleNoticeCopy.js";
import { ROLE_NAMES } from "../src/lib/roleNames.js";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";
import { storedNoticeWords } from "./helpers/stored-notice-words.js";

const sql = loadMigrationSql("role_changes_and_first_steward_notices");
const texts = [...sql.matchAll(/^ {2}\('((?:role|case)\.[a-z._]+)', '(en|es)', '([^']+)', '([^']+)'\)/gm)]
  .map(([, key, lang, title, body]) => ({ key, lang, title, body }));
const WORDS = {
  en: { role: "Regional rep", place: "Fictional Valley Union", region: "Fictional North", scope: "Fictional Depot", name: "Someone in your union", days: "January 4, 2027 through February 1, 2027" },
  es: { role: "Representante regional", place: "Fictional Valley Union", region: "Fictional North", scope: "Fictional Depot", name: "Una persona de tu sindicato", days: "4 de enero de 2027 al 1 de febrero de 2027" },
};
const fill = (text, lang) => text.replace(/\{(\w+)\}/g, (_, word) => WORDS[lang][word]);
// What the reader sees: the stand-in for an unnamed person in this edition's words.
const SHOWN_NAME = { en: "Someone in your campaign", es: "Una persona de tu campaña" };
const fillShown = (text, lang) => text.replace(/\{(\w+)\}/g, (_, word) => (word === "name" ? SHOWN_NAME[lang] : WORDS[lang][word]));

describe("role change notices (offline)", () => {
  it("has every text in English and Spanish", () => {
    // case.steward_first (#15869) is in the same file.
    const keys = [...roleNotices.keys(), "case.steward.undone", "case.coordinator.undone", "case.steward_first"];
    expect(texts.map(({ key, lang }) => `${key} ${lang}`).sort()).toEqual(keys.flatMap((key) => [`${key} en`, `${key} es`]).sort());
  });

  it("shows each stored text in the reader's own language, on the website and on the phones", () => {
    const rows = texts.map(storedNoticeWords);
    for (const { key, lang: stored, title, body } of rows) {
      const kind = key.startsWith("case.") ? "cases" : "general";
      const item = { id: key, kind, copy_key: key, title: fill(title, stored), body: fill(body, stored) };
      for (const lang of ["en", "es"]) {
        const text = rows.find((row) => row.key === key && row.lang === lang);
        const shown = { title: fillShown(text.title, lang), body: fillShown(text.body, lang) };
        // "Open Cases" takes the reader's own name for that page (tests/case-handoff.test.jsx reads the rest).
        if (key === "case.steward_first") expect(notificationPresentation(item, { lang }).title).toBe(shown.title);
        else expect(notificationPresentation(item, { lang })).toEqual(shown);
        if (kind === "general") expect(presentRoleNotice(item, key, lang)).toEqual(shown);
      }
    }
  });

  it("leaves a text that matches neither edition as it is stored", () => {
    expect(presentRoleNotice({ kind: "general", title: "Another title", body: "Another body" }, "role.given", "es")).toBe(null);
    expect(presentRoleNotice({ kind: "general", title: "Another title", body: "Another body" }, null, "es")).toBe(null);
  });

  it("names each role as the website does", () => {
    const names = stripComments(loadMigrationSql("notice_sentences_in_this_editions_words"));
    for (const [role, [en, es, ...before]] of Object.entries(ROLE_NAMES)) {
      if (before.length) expect(sql).toContain(`when '${role}' then case when p_lang = 'es' then '${before[1]}' else '${before[0]}' end`);
      expect(names).toContain(`when '${role}' then case when p_lang = 'es' then '${es}' else '${en}' end`);
    }
  });

  it("changes no table, trigger or index", () => {
    expect(sql).not.toMatch(/\b(?:alter table|create table|create (?:constraint )?trigger|create (?:unique )?index)\b/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("role change notices on a disposable database", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "role-change-notices-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  const q = async (text, values = []) => (await c.query(text, values)).rows;
  async function call(user, text, values = []) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" })]);
      await c.query("set local role authenticated");
      const [row] = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, value: Object.values(row)[0] };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }
  const done = async (...args) => {
    const answer = await call(...args);
    expect(answer).toMatchObject({ ok: true });
    return answer.value;
  };
  async function person(name, { orgRoles = [], language = "en" } = {}) {
    const user = { id: randomUUID(), session: randomUUID(), name: `Fictional ${name}` };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, w.chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3, language=$4 where id=$1", [user.id, w.chapter, user.name, language]);
    for (const role of orgRoles) await c.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,$3)", [w.org, user.id, role]);
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }
  // Everything a person was told about roles and requests, oldest first.
  const told = async (user) => (await q(`select copy_key, kind, title, body from public.member_notifications
    where user_id=$1 and (copy_key like 'role.%' or copy_key like 'requests.%' or copy_key like 'admin.%') order by created_at, title`, [user.id]));
  const forget = () => c.query("delete from public.member_notifications");
  const accessRole = (user, role, on, unit = null, by = w.admin) =>
    call(by, "select public.set_member_access_role($1,$2,$3,$4,$5) as r", [user.id, w.chapter, role, on, unit]);
  const orgRole = (user, role, on, by = w.admin) => call(by, "select public.set_member_organization_role($1,$2,$3) as r", [user.id, role, on]);
  const region = (user, on, by = w.admin) =>
    call(by, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,$4) as r", [w.org, user.id, w.region, on]);
  const history = async (user) => presentAccessHistory({
    ok: true, rangeDays: 30,
    events: (await done(user, "select public.list_my_access_history(30) as r")).map(normalizeAccessEvent).filter((event) => event?.entityType === "role_grant"),
  }).events.map((event) => event.label).sort();

  beforeEach(async () => {
    await c.query("begin");
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), chapter: `roles-${suffix}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Valley Union')", [w.org, `roles-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Fictional Alder',$1,$2,98721)", [w.chapter, w.org]);
    const unit = async (name) => (await q("insert into private.chapter_units(organization_id,chapter_id,name,kind) values ($1,$2,$3,'unit') returning id", [w.org, w.chapter, name]))[0].id;
    w.unit = await unit("Fictional Night shift");
    w.depot = await unit("Fictional Depot");
    w.admin = await person("Admin", { orgRoles: ["admin"] });
    w.admin2 = await person("Other", { orgRoles: ["admin"] });
    w.member = await person("Member");
    w.miembro = await person("Miembro", { language: "es" });
    const root = (await q("select id from private.organization_groups where organization_id=$1 and parent_id is null", [w.org]))[0].id;
    w.region = randomUUID();
    await c.query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values ($1,$2,$3,'Fictional North','Region')", [w.org, w.region, root]);
    await c.query("set constraints all immediate");
    await c.query("set constraints all deferred"); // A Steward's role and unit are written one after the other.
    await forget();
  });
  afterEach(async () => { await c.query("rollback"); });

  it("tells a person once about a role in the chapter: given, moved to another unit, ended", async () => {
    expect(await accessRole(w.member, "steward", true, w.unit)).toMatchObject({ ok: true });
    expect(await told(w.member)).toEqual([{ copy_key: "role.given", kind: "general", title: "You now have the Committee member role in Fictional Alder",
      body: "Fictional Admin gave you this role. Access history on the website shows every change to your roles." }]);
    await forget();
    expect(await accessRole(w.member, "steward", true, w.unit)).toMatchObject({ ok: true });
    expect(await told(w.member)).toEqual([]);
    expect(await accessRole(w.member, "steward", true, w.depot)).toMatchObject({ ok: true });
    expect(await told(w.member)).toEqual([expect.objectContaining({ copy_key: "role.changed", title: "Your Committee member role in Fictional Alder changed",
      body: "Fictional Admin changed what it covers. It now covers Fictional Depot." })]);
    await forget();
    expect(await accessRole(w.member, "steward", false)).toMatchObject({ ok: true });
    expect((await told(w.member)).map((row) => row.copy_key)).toEqual(["role.ended"]);
    expect(await told(w.admin)).toEqual([]);
  });

  it("writes in the person's own language", async () => {
    expect(await accessRole(w.miembro, "coordinator", true)).toMatchObject({ ok: true });
    expect(await told(w.miembro)).toEqual([expect.objectContaining({ title: "Ahora tienes el rol de Líder de campaña en Fictional Alder" })]);
  });

  it("tells a Regional rep about the role and then about each region, and says both in Access history", async () => {
    expect(await orgRole(w.member, "regional_rep", true)).toMatchObject({ ok: true });
    expect(await told(w.member)).toEqual([expect.objectContaining({ copy_key: "role.given.regional_rep",
      title: "You now have the Regional rep role in Fictional Valley Union",
      body: "Fictional Admin gave you this role. An Advisor or an Admin assigns your region." })]);
    await forget();
    expect(await region(w.member, true)).toMatchObject({ ok: true });
    expect(await region(w.member, true)).toMatchObject({ ok: true });
    expect(await told(w.member)).toEqual([expect.objectContaining({ copy_key: "role.region_given", title: "You now cover Fictional North as Regional rep" })]);
    expect(await history(w.member)).toEqual([
      "Fictional gave you Fictional North to cover as Regional rep in Fictional Valley Union",
      "Fictional gave you the Regional rep role in Fictional Valley Union",
    ]);
    await forget();
    expect(await region(w.member, false)).toMatchObject({ ok: true });
    expect((await told(w.member)).map((row) => row.copy_key)).toEqual(["role.region_ended"]);
    expect(await history(w.member)).toContain("Fictional took Fictional North from what you cover as Regional rep in Fictional Valley Union");
    // #15912 stands under this: its key is in every entry, beside the role and the place.
    for (const entry of (await done(w.member, "select public.list_my_access_history(30) as r")).filter((event) => event.entityType === "role_grant")) {
      expect(entry).toMatchObject({ byCaseAccess: false, role: "regional_rep", place: "Fictional Valley Union" });
    }
    // Nobody else reads any of it.
    expect(await history(w.miembro)).toEqual([]);
  });

  it("tells nobody about a change they make to their own role, and names it as their own in Access history", async () => {
    expect(await orgRole(w.admin, "advisor", true)).toMatchObject({ ok: true });
    expect(await told(w.admin)).toEqual([]);
    expect(await history(w.admin)).toContain("You gave yourself the Advisor role in Fictional Valley Union");
  });

  it("sends one notice for several changes in one list", async () => {
    const change = (user, role) => ({ userId: user.id, role, action: "add", scope: "organization", chapterId: null });
    const apply = async (changes) => {
      const plan = await done(w.admin, "select public.preview_bulk_role_changes($1::jsonb) as r", [JSON.stringify(changes)]);
      return done(w.admin, "select public.apply_bulk_role_changes($1::jsonb,$2) as r", [JSON.stringify(changes), plan.fingerprint]);
    };
    await apply([change(w.member, "advisor"), change(w.member, "regional_rep"), change(w.miembro, "advisor")]);
    expect((await told(w.member)).map((row) => [row.copy_key, row.title])).toEqual([["role.several", "Several of your roles in Fictional Valley Union changed"]]);
    expect((await told(w.miembro)).map((row) => row.copy_key)).toEqual(["role.given"]);
  });

  it("sends one notice when an offboarding ends every role", async () => {
    for (const role of ["advisor", "regional_rep"]) expect(await orgRole(w.member, role, true)).toMatchObject({ ok: true });
    await forget();
    const preview = await done(w.admin, "select public.preview_member_offboarding($1) as r", [w.member.id]);
    await done(w.admin, "select public.offboard_member($1,$2::jsonb,$3) as r", [w.member.id, JSON.stringify({ cases: [], tasks: [], coverage: [] }), preview.fingerprint]);
    expect((await told(w.member)).map((row) => row.copy_key)).toEqual(["role.all_ended"]);
  });

  // #15811, #15957: whoever has a case back is sent to it only where a list of theirs shows it.
  it("tells the people of an undone assignment, and sends the one who has the case back to where it shows", async () => {
    const other = `roles-other-${w.chapter}`;
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Fictional Birch',$1,$2,98722)", [other, w.org]);
    const coordinator = async (name, chapters) => {
      const user = await person(name);
      for (const chapter of chapters) {
        await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [user.id, chapter]);
        await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", [user.id, chapter]);
        await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'coordinator',$2)", [user.id, chapter]);
      }
      return user;
    };
    const here = await coordinator("Here", [w.chapter]);
    const both = await coordinator("Both", [w.chapter, other]);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [both.id, other]);
    // Over the whole union, and no longer a member of the case's chapter.
    const far = await person("Far", { orgRoles: ["coordinator"] });
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [far.id, other]);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [far.id, other]);
    await c.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [far.id, w.chapter]);
    const caseId = randomUUID();
    await c.query("insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,articles,step,status) values ($1,$2,$3,$4,$5,'Fictional matter','Other','Article 9','Step 1','active')",
      [caseId, w.member.id, w.org, w.chapter, `RCN-${caseId.slice(0, 8)}`]);
    const undone = async (before, back) => {
      await c.query("savepoint undone");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: w.admin.id, session_id: w.admin.session, aal: "aal2" })]);
      await c.query("select private.notify_case_assignment_undone($1, array[null,null]::uuid[], array[$2,$3]::uuid[])", [caseId, before?.id ?? null, back?.id ?? null]);
      const rows = await q("select user_id, copy_key from public.member_notifications where kind='cases'");
      await c.query("rollback to savepoint undone");
      const names = new Map([[here.id, "here"], [both.id, "both"], [far.id, "far"]]);
      return rows.map((row) => `${names.get(row.user_id)}: ${row.copy_key}`).sort();
    };
    expect(await undone(null, here)).toEqual(["here: case.coordinator.undone"]);
    expect(await undone(here, both)).toEqual(["both: case.coordinator.assigned.other_chapter", "here: case.coordinator.undone"]);
    expect(await undone(both, far)).toEqual(["both: case.coordinator.undone", "far: case.coordinator.assigned.unlisted"]);
    expect(await undone(here, null)).toEqual(["here: case.coordinator.undone"]);
  });

  it("keeps the writer of these notices away from everybody who signs in", async () => {
    const answer = await call(w.member, "select private.notify_role_change($1,'role.given','admin','Fictional Alder') as r", [w.miembro.id]);
    expect(answer).toMatchObject({ ok: false, code: "42501" });
    expect(await told(w.miembro)).toEqual([]);
  });
});
