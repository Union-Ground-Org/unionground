// @vitest-environment node
// #16296: an Admin is told once when their chapter's setup leaves a member's case with nobody who can open it: by the
// daily look, never by a filing, and without a word about a case. Fictional people only.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const file = (kind) => {
  // Literal paths let the proof inventory see a rollback-only change.
  if (kind === "rollback") return readFileSync("supabase/rollback/20261221067258_admin_told_once_about_case_setup.sql", "utf8");
  if (kind === "migrations") return readFileSync("supabase/migrations/20261221067258_admin_told_once_about_case_setup.sql", "utf8");
  throw new Error(`Unknown SQL file kind: ${kind}`);
};

describe("the look at a chapter's case setup (#16296, static)", () => {
  it("reads no case and names nobody in the notice", () => {
    const code = file("migrations").replace(/^--.*$/gm, "");
    expect(code).not.toMatch(/member_cases|casework_/);
    expect(code).toContain("'chapter.case_setup', 'en', 'Your chapter''s case setup needs a look', 'If a member files a case there, there may be nobody who can open it.");
    expect(code).toContain("'chapter.case_setup', 'es', 'La configuración de casos de tu capítulo necesita atención', 'Si un miembro presenta ahí un caso, puede que no haya nadie que pueda abrirlo.");
    // The union is the only name put into the words.
    expect(code.match(/'\{\w+\}'/g)).toEqual(["'{organization}'"]);
    expect(code).toContain("pg_catalog.replace(words.body, '{organization}', o.name)");
  });

  // #15912: two fragments let the look run before the leadership claims, or without its limits.
  it("pins the whole command of the leadership job in the database contract", () => {
    const [, command] = file("migrations").match(/command := \$command\$([\s\S]*?)\$command\$/);
    const job = JSON.parse(readFileSync("scripts/db-contract.json", "utf8")).cron.find((entry) => entry.jobname === "chapter-leadership-claims-tick");
    expect(job).toMatchObject({ schedule: "10-55/15 * * * *", active: true, commandContains: [command] });
    // As scripts/verify-db-contract.mjs compares it with the live job.
    const passes = (live) => job.commandContains.every((needle) => live.toLowerCase().includes(needle.toLowerCase()));
    const [claims, look] = command.trim().split("\n");
    expect(passes(command)).toBe(true);
    for (const other of [`\n${look}\n${claims}\n`, `\n${claims}\n`, command.replace("set local statement_timeout = '20s'; ", ""), command.replace("set local lock_timeout = '3s'; ", ""),
      command.replace("commit;\nbegin; ", ""), command.replace("(200)", "(1000)")]) {
      expect(other).not.toBe(command);
      expect(passes(other), other).toBe(false);
    }
  });
});

live("the look at a chapter's case setup on a disposable database", () => {
  let c, w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "case-setup-notice" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function person(chapter, { org = [], roles = [], secondStep = true, language = "en" } = {}) {
    const id = randomUUID();
    await c.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [id, chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name='Fictional person', language=$3 where id=$1", [id, chapter, language]);
    for (const role of org) await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [w.org, id, role]);
    for (const role of [...org, ...roles]) await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [id, role, chapter]);
    for (const role of roles) await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    if (secondStep) await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    return id;
  }
  // The look runs in the day where the chapter is: a zone where it is this hour now.
  async function clock(hour) {
    const { rows: [zone] } = await c.query("select name from pg_timezone_names where name ~ '^(America|Europe|Asia|Africa|Australia|Pacific|Atlantic|Indian)/' and date_part('hour', now() at time zone name) = $1 order by name limit 1", [hour]);
    await c.query("update public.organizations set time_zone=$2 where id=$1", [w.org, zone.name]);
  }
  async function chapter(name) {
    const id = `setup-${name}-${randomUUID().slice(0, 8)}`;
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98541)", [id, w.org]);
    return id;
  }
  beforeEach(async () => {
    await c.query("begin");
    w = { org: randomUUID() };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Larch union')", [w.org, `setup-${randomUUID().slice(0, 8)}`]);
    await c.query("update public.platform_setting_definitions set release_at = null where key = 'features.governance.group_time_zones'");
    await c.query("insert into public.organization_setting_values(organization_id,setting_key,value) values ($1,'features.governance.group_time_zones','true'::jsonb)", [w.org]);
    await clock(12);
    w.a = await chapter("a");
    w.unionAdmin = await person(w.a, { org: ["admin"] });
    w.member = await person(w.a);
  });
  afterEach(async () => { await c.query("rollback"); });

  const look = async () => (await c.query("select private.notify_case_setup_gaps(1000) n")).rows[0].n;
  const told = async () => (await c.query("select n.user_id, n.title, n.body, n.kind from public.member_notifications n join public.organization_memberships m on m.user_id = n.user_id and m.organization_id = $1 where n.copy_key = 'chapter.case_setup' order by n.created_at, n.user_id", [w.org])).rows;
  const people = async () => (await told()).map((row) => row.user_id);
  // Whether the look has a gap on its books for the chapter.
  const mark = async (id = w.a) => (await c.query("select open_since is not null gap from private.chapter_case_setup_checks where chapter_id=$1", [id])).rows[0]?.gap;
  // One transaction has one now(), so time passes by moving what is stored back.
  const pass = async (time) => {
    await c.query("update private.chapter_case_setup_checks set checked_at = checked_at - $1::interval, open_since = open_since - $1::interval", [time]);
    await c.query("update public.member_notifications set created_at = created_at - $1::interval, read_at = read_at - $1::interval where copy_key = 'chapter.case_setup'", [time]);
  };
  const nextDay = () => pass("1 day");
  const read = (person = null) => c.query("update public.member_notifications set read_at = now() where copy_key = 'chapter.case_setup' and read_at is null and ($1::uuid is null or user_id = $1)", [person]);
  const reason = async (id = w.a) => (await c.query("select private.chapter_case_reader_gap($1) r", [id])).rows[0].r;

  it("tells the chapter's own Admin once, and again only when the gap came back", async () => {
    const admin = await person(w.a, { roles: ["admin"], language: "es" });
    const president = await person(w.a, { roles: ["vp"] });
    expect(await reason()).toBe("none");
    await look();
    expect(await told()).toEqual([{ user_id: admin, title: "La configuración de asuntos de tu campaña necesita atención", body: "Si un trabajador presenta ahí un asunto, puede que no haya nadie que pueda abrirlo. Con tu rol de Administrador/a en Fictional Larch union, abre Inicio. Requiere tu atención muestra la campaña y el paso que falta: nombrar líder de la campaña, que esa persona active el inicio de sesión en dos pasos o permitir que los miembros del comité lean los asuntos.", kind: "general" }]);
    expect(await people()).not.toContain(president);
    // The same day, and every day the gap stays, read or not.
    await look();
    await read();
    for (let day = 0; day < 3; day += 1) { await nextDay(); await look(); }
    expect(await people()).toEqual([admin]);
    // Closed, then open again.
    const [first, second] = [await person(w.a, { roles: ["coordinator"] }), await person(w.a, { roles: ["coordinator"] })];
    expect(await reason()).toBeNull();
    await nextDay();
    await look();
    expect(await mark()).toBe(false);
    await c.query("delete from public.member_role_chapters where user_id = any($1) and role='coordinator'", [[first, second]]);
    expect(await reason()).toBe("none");
    await look();
    expect(await people()).toEqual([admin]);
    await nextDay();
    await look();
    expect(await people()).toEqual([admin, admin]);
  }, 120000);

  it("tells the union's Admin where the chapter has none who can sign in, and nobody else", async () => {
    await person(w.a, { roles: ["admin"], secondStep: false });
    const banned = await person(w.a, { roles: ["admin"] });
    await c.query("update auth.users set banned_until = now() + interval '1 day' where id=$1", [banned]);
    await person(w.a, { roles: ["steward"] });
    await look();
    expect(await people()).toEqual([w.unionAdmin]);
    expect((await told())[0].title).toBe("Your campaign's issue setup needs a look");
  }, 120000);

  it("tells nobody while there is nobody to tell, and then the first Admin who is ready", async () => {
    await c.query("update auth.mfa_factors set status='unverified' where user_id=$1", [w.unionAdmin]);
    await look();
    expect(await told()).toEqual([]);
    expect(await mark()).toBe(true);
    await c.query("update auth.mfa_factors set status='verified' where user_id=$1", [w.unionAdmin]);
    await nextDay();
    await look();
    expect(await people()).toEqual([w.unionAdmin]);
    expect(await mark()).toBe(true);
  }, 120000);

  it("sends one notice to a person who leads several chapters", async () => {
    w.b = await chapter("b");
    await person(w.b);
    await look();
    expect([await mark(w.a), await mark(w.b)]).toEqual([true, true]);
    expect(await people()).toEqual([w.unionAdmin]);
  }, 120000);

  it("is silent for a covered chapter, a coordinator's own case, a chapter without members and a suspended union", async () => {
    await person(w.a, { roles: ["coordinator"] });
    expect(await reason()).toBe("single");
    w.b = await chapter("b");
    expect(await reason(w.b)).toBe("none");
    await look();
    expect(await told()).toEqual([]);
    expect([await mark(w.a), await mark(w.b)]).toEqual([false, false]);
    await c.query("update public.organizations set status='suspended' where id=$1", [w.org]);
    await c.query("delete from private.chapter_case_setup_checks");
    await look();
    expect(await mark()).toBeUndefined();
  }, 120000);

  it("does not look at night, and forgets a chapter that is gone", async () => {
    await clock(3);
    await c.query("insert into private.chapter_case_setup_checks(chapter_id,checked_at) values ('setup-gone', now())");
    await look();
    expect(await told()).toEqual([]);
    expect(await mark()).toBeUndefined();
    expect(await mark("setup-gone")).toBeUndefined();
    await clock(16);
    await look();
    expect(await people()).toEqual([w.unionAdmin]);
  }, 120000);

  // As the member does it on the website.
  async function fileCase(user) {
    const session = randomUUID();
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, user]);
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: user, session_id: session, aal: "aal2" })]);
    await c.query("set local role authenticated");
    await c.query("select public.create_member_case('Fictional race',null,'Pay','')");
    await c.query("reset role");
    await c.query("select set_config('request.jwt.claims', '', true)");
  }
  it("does the same whether or not somebody filed a case", async () => {
    const answers = [];
    for (const files of [false, true]) {
      await c.query("savepoint filing");
      if (files) await fileCase(w.member);
      expect((await c.query("select count(*)::int n from public.member_cases where user_id=$1", [w.member])).rows[0].n).toBe(files ? 1 : 0);
      const before = (await told()).length;
      await look();
      answers.push([before, await told(), await mark()]);
      await c.query("rollback to savepoint filing");
    }
    expect(answers[0][1]).toHaveLength(1);
    expect(answers[1]).toEqual(answers[0]);
  }, 120000);

  it("is closed to every client", async () => {
    const { rows: [rights] } = await c.query(`select bool_or(has_function_privilege(r, f, 'execute')) functions, bool_or(has_table_privilege(r, 'private.chapter_case_setup_checks', 'select')) rows
      from unnest(array['anon','authenticated','service_role']) r, unnest(array['private.notify_case_setup_gaps(integer)','private.chapter_case_setup_recipients(uuid,text)']) f`);
    expect(rights).toEqual({ functions: false, rows: false });
    await c.query("savepoint limits");
    await expect(c.query("select private.notify_case_setup_gaps(0)")).rejects.toMatchObject({ code: "22023" });
    await c.query("rollback to savepoint limits");
  });

  it("runs beside the leadership job in its own transaction, and the undo gives the job back", async () => {
    const { rows: [cron] } = await c.query("select to_regclass('cron.job') is not null there");
    const job = async () => cron.there ? (await c.query("select command, schedule, active from cron.job where jobname='chapter-leadership-claims-tick'")).rows : [];
    const after = await job();
    if (cron.there) {
      expect(after).toHaveLength(1);
      expect(after[0].command.trim().split("\n")).toEqual([
        "begin; select private.finalize_due_chapter_leadership_claims(50); commit;",
        "begin; set local statement_timeout = '20s'; set local lock_timeout = '3s'; select private.notify_case_setup_gaps(200); commit;",
      ]);
    }
    await c.query(strip(file("rollback")));
    if (cron.there) expect(await job()).toEqual([{ ...after[0], command: "select private.finalize_due_chapter_leadership_claims(50);" }]);
    expect((await c.query("select count(*)::int n from private.notification_copy where key='chapter.case_setup'")).rows[0].n).toBe(0);
    await c.query(strip(file("migrations")));
    expect(await job()).toEqual(after);
  }, 60000);

  const recipients = async (org = w.org, place = w.a) => (await c.query("select person from private.chapter_case_setup_recipients($1,$2) person order by person", [org, place])).rows.map((row) => row.person);
  it.each([[false, true], [true, false], [true, true], [false, false]])("asks both kinds of Admin for a second step (staff must: %s, members must: %s)", async (staff, member) => {
    await c.query("delete from public.org_security_policy where organization_id=$1", [w.org]);
    await c.query("insert into public.org_security_policy(organization_id,require_staff_mfa,require_member_mfa) values ($1,$2,$3)", [w.org, staff, member]);
    const admin = await person(w.a, { roles: ["admin"], secondStep: false });
    const required = staff || member;
    expect(await recipients()).toEqual([required ? w.unionAdmin : admin]);
    await c.query("update auth.mfa_factors set status='unverified' where user_id=$1", [w.unionAdmin]);
    expect(await recipients()).toEqual(required ? [] : [admin]);
  }, 60000);

  it("tells nobody of another union, under two-step recovery or without a place in the union", async () => {
    const own = w.org;
    const admin = await person(w.a, { roles: ["admin"] });
    w.org = randomUUID();
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Alder union')", [w.org, `setup-${randomUUID().slice(0, 8)}`]);
    const [other, there] = [w.org, await chapter("other")];
    const otherAdmin = await person(there, { org: ["admin"] });
    w.org = own;
    expect(await recipients(other, there)).toEqual([otherAdmin]);
    for (const [org, place] of [[own, there], [other, w.a], [null, w.a], [own, "does-not-exist"]]) expect(await recipients(org, place)).toEqual([]);
    expect(await recipients()).toEqual([admin]);
    await c.query("insert into private.member_mfa_recovery_locks(user_id,claim_token_hash) values ($1,repeat('a',64))", [admin]);
    expect(await recipients()).toEqual([w.unionAdmin]);
    await c.query("delete from public.member_chapter_memberships where user_id=$1", [w.unionAdmin]);
    expect(await recipients()).toEqual([]);
  }, 60000);

  it.each([[8, false], [9, true], [16, true], [17, false]])("goes by the chapter's own clock (%s o'clock, tells: %s)", async (hour, tells) => {
    await clock(tells ? 3 : 12);
    const { rows: [zone] } = await c.query("select name from pg_timezone_names where name ~ '^(America|Europe|Asia|Africa|Australia|Pacific|Atlantic|Indian)/' and date_part('hour', now() at time zone name) = $1 order by name limit 1", [hour]);
    await c.query("update public.chapters set time_zone=$2 where id=$1", [w.a, zone.name]);
    await look();
    expect(await people()).toEqual(tells ? [w.unionAdmin] : []);
    expect(await mark()).toBe(tells ? true : undefined);
  }, 60000);

  it("tells one person who leads many chapters once", async () => {
    for (let count = 0; count < 25; count += 1) await person(await chapter(`many-${count}`));
    await look();
    expect(await people()).toEqual([w.unionAdmin]);
    expect((await c.query("select count(*)::int n from private.chapter_case_setup_checks s join public.chapters h on h.id = s.chapter_id where h.organization_id=$1 and s.open_since is not null", [w.org])).rows[0].n).toBe(26);
  }, 120000);

  // Cases, forms, messages and two-step sign-in wait for this lock.
  const holdsTheCaseLock = async () => (await c.query("select exists(select 1 from pg_locks where locktype='advisory' and pid=pg_backend_pid() and classid=509 and objid=700 and granted) held")).rows[0].held;
  it("takes the shared case lock only when it has somebody to tell", async () => {
    await look();
    expect(await people()).toEqual([w.unionAdmin]);
    expect(await holdsTheCaseLock()).toBe(true);
    await c.query("rollback");
    await c.query("begin");
    await c.query("delete from private.chapter_case_setup_checks");
    // Every chapter without a reachable Admin is looked at; the others had their look today.
    await c.query("insert into private.chapter_case_setup_checks(chapter_id,checked_at) select c.id, case when exists (select 1 from private.chapter_case_setup_recipients(c.organization_id, c.id)) then now() else now() - interval '1 day' end from public.chapters c");
    expect(await holdsTheCaseLock()).toBe(false);
    await look();
    expect(await holdsTheCaseLock()).toBe(false);
  }, 60000);

  it("tells of a second gap the day after, when its Admin read today's notice already", async () => {
    await look();
    await pass("5 minutes");
    await read();
    await pass("10 minutes");
    w.b = await chapter("b");
    await person(w.b);
    await look();
    expect(await people()).toEqual([w.unionAdmin]);
    expect([await mark(w.a), await mark(w.b)]).toEqual([true, true]);
    await nextDay();
    await look();
    expect(await people()).toEqual([w.unionAdmin, w.unionAdmin]);
    expect(await mark(w.b)).toBe(true);
    await read();
    await nextDay();
    await look();
    expect(await people()).toHaveLength(2);
  }, 60000);

  // #15912: the second gap's chapter has two Admins, and only one of them can be told today.
  it("tells every Admin of a chapter once, also the one who has to wait a day", async () => {
    const both = await person(w.a, { roles: ["admin"] });
    await look();
    expect(await people()).toEqual([both]);
    await pass("5 minutes");
    await read();
    await pass("10 minutes");
    w.b = await chapter("b");
    const other = await person(w.b, { roles: ["admin"] });
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [both, w.b]);
    await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'admin',$2) on conflict do nothing", [both, w.b]);
    await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'admin',$2)", [both, w.b]);
    expect(await recipients(w.org, w.b)).toEqual([both, other].sort());
    await look();
    expect((await people()).sort()).toEqual([both, other].sort());
    await nextDay();
    await look();
    expect((await people()).sort()).toEqual([both, both, other].sort());
    for (let day = 0; day < 3; day += 1) { await read(); await nextDay(); await look(); }
    expect(await people()).toHaveLength(3);
  }, 60000);

  it("tells whoever becomes an Admin while the gap is open, and nobody a second time", async () => {
    const first = await person(w.a, { roles: ["admin"] });
    await look();
    await read(first);
    await nextDay();
    const later = await person(w.a, { roles: ["admin"] });
    await look();
    expect((await people()).sort()).toEqual([first, later].sort());
    await nextDay();
    await look();
    expect(await people()).toHaveLength(2);
  }, 60000);

  it("counts a notice read after a gap opened as told, whenever it was sent", async () => {
    await look();
    await nextDay();
    w.b = await chapter("b");
    await person(w.b);
    await look();
    await pass("1 hour");
    await read();
    await nextDay();
    await look();
    expect(await people()).toEqual([w.unionAdmin]);
  }, 60000);

  // Gives somebody the Admin role in one more chapter, of this union or another.
  async function alsoAdmin(id, place, org) {
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [id, place]);
    await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'admin',$2) on conflict do nothing", [id, place]);
    await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'admin',$2)", [id, place]);
  }
  // A second union with a gap of its own, led by somebody who is an Admin here too.
  async function otherUnion(id) {
    const own = w.org;
    w.org = randomUUID();
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Alder union')", [w.org, `setup-${randomUUID().slice(0, 8)}`]);
    await c.query("insert into public.organization_setting_values(organization_id,setting_key,value) values ($1,'features.governance.group_time_zones','true'::jsonb)", [w.org]);
    await clock(12);
    const made = [w.org, await chapter("other")];
    await alsoAdmin(id, made[1], made[0]);
    w.org = own;
    return made;
  }
  const notices = async (id) => (await c.query("select organization_id org, body from public.member_notifications where user_id=$1 and copy_key='chapter.case_setup' order by created_at", [id])).rows;
  it("tells an Admin of two unions of each union's gap, one a day, and names the union", async () => {
    const both = await person(w.a, { roles: ["admin"] });
    const own = w.org;
    await look();
    expect((await notices(both)).map((row) => row.org)).toEqual([own]);
    expect((await notices(both))[0].body).toContain("With your Admin role in Fictional Larch union, open Home.");
    // The other union's gap opens while the first notice still waits unread; it is read the same day.
    await pass("1 hour");
    const [other, there] = await otherUnion(both);
    expect(await recipients(other, there)).toEqual([both]);
    await look();
    expect(await mark(there)).toBe(true);
    await pass("1 hour");
    await read(both);
    expect((await notices(both)).map((row) => row.org)).toEqual([own]);
    for (let day = 0; day < 3; day += 1) { await nextDay(); await look(); await read(both); }
    expect((await notices(both)).map((row) => row.org)).toEqual([own, other]);
    expect((await notices(both))[1].body).toContain("With your Admin role in Fictional Alder union, open Home.");
  }, 120000);

  it("sends an Admin of two unions one notice a day when both gaps are found in one look", async () => {
    const both = await person(w.a, { roles: ["admin"] });
    const [other] = await otherUnion(both);
    await look();
    expect(await notices(both)).toHaveLength(1);
    await nextDay();
    await look();
    expect((await notices(both)).map((row) => row.org).sort()).toEqual([w.org, other].sort());
    await nextDay();
    await look();
    expect(await notices(both)).toHaveLength(2);
  }, 60000);

  it("does not take a read time that is still to come for a notice read after a newer gap opened", async () => {
    await look();
    await c.query("update public.member_notifications set read_at = now() + interval '30 days' where copy_key = 'chapter.case_setup' and user_id = $1", [w.unionAdmin]);
    await nextDay();
    w.b = await chapter("b");
    await person(w.b);
    // The first gap is told already: its notice came after it opened.
    await c.query("savepoint first");
    await c.query("delete from public.member_chapter_memberships where chapter_id=$1", [w.b]);
    await look();
    expect(await people()).toEqual([w.unionAdmin]);
    await c.query("rollback to savepoint first");
    await look();
    expect(await people()).toEqual([w.unionAdmin, w.unionAdmin]);
    await nextDay();
    await look();
    expect(await people()).toHaveLength(2);
  }, 60000);

  const strip = (sql) => sql.replace(/^begin;\s*$/m, "").replace(/^commit;\s*$/m, "");
  const appendTo = async (signature) => {
    const { rows: [{ source }] } = await c.query("select pg_get_functiondef($1::regprocedure) source", [signature]);
    const at = source.lastIndexOf("$function$");
    await c.query(`${source.slice(0, at)}\n-- later\n${source.slice(at)}`);
  };
  it.each(["private.chapter_case_reader_gap(text)", "private.case_reader_can_sign_in(uuid,uuid)", "private.case_reader_lacks_second_step(uuid,uuid)"])("does not install over another version of %s", async (signature) => {
    await c.query(strip(file("rollback")));
    await appendTo(signature);
    await expect(c.query(strip(file("migrations")))).rejects.toMatchObject({ code: "55000", message: `unreviewed predecessor: ${signature}` });
  }, 60000);

  it.each(["private.chapter_case_setup_recipients(uuid,text)", "private.notify_case_setup_gaps(integer)"])("the undo does not take away a later version of %s", async (signature) => {
    await appendTo(signature);
    await expect(c.query(strip(file("rollback")))).rejects.toMatchObject({ code: "55000" });
  }, 60000);

  it("the undo leaves the notices that were sent", async () => {
    await look();
    const sent = await told();
    expect(sent).toHaveLength(1);
    await c.query(strip(file("rollback")));
    expect(await told()).toEqual(sent);
  }, 60000);
});
