// @vitest-environment node
//
// BUG-UNIONGROUND-A-FORM-NOBODY-IS-ASSIGNED-TO-READ-REACHES-AN-OFFICER-20261224 (#16151): the officers who can appoint
// a Steward hear of a submitted form that no Steward can read (*_forms_without_a_steward_reach_an_officer.sql).
//
// Offline half: the texts exist in English and Spanish and hold only the chapter. Live half (disposable loopback only,
// one rolled-back transaction per test): what waits, who is told and who never is, once a day, and when it ends.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";
import { storedNoticeWords } from "./helpers/stored-notice-words.js";

const FRAGMENT = "forms_without_a_steward_reach_an_officer";
const sql = loadMigrationSql(FRAGMENT);
const inTransaction = (text) => text.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const MISSING = "form.steward.missing";
const MEMBERS = "form.steward.members";
const KEYS = [MEMBERS, MISSING];
const texts = [...sql.matchAll(/\('(form\.steward\.[a-z]+)', '(en|es)', '([^']+)', '([^']+)'\)/g)]
  .map(([, key, lang, title, body]) => ({ key, lang, title, body }));

describe("forms without a Steward (offline)", () => {
  it("has both texts in English and Spanish, with the chapter as the only thing to fill in", () => {
    expect(texts.map(({ key, lang }) => `${key} ${lang}`).sort()).toEqual(KEYS.flatMap((key) => [`${key} en`, `${key} es`]));
    for (const { title, body } of texts) {
      expect(title).not.toMatch(/[{}]/);
      expect(body.match(/\{[^}]*\}/g)).toEqual(["{chapter}"]);
    }
  });

  it("does not say that a form waits where that could point to its sender", () => {
    const said = texts.filter(({ key }) => key === MEMBERS).map(({ title, body }) => `${title} ${body}`).join(" ");
    expect(said).not.toMatch(/is waiting|en espera|waits/i);
  });

  it("alters no table in use and leaves the submission alone", () => {
    expect(sql).not.toMatch(/\balter table (?:only )?public\.|create (?:constraint )?trigger|references public\.|function public\.submit_form/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("forms without a Steward on a disposable database", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "forms-without-steward-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  const q = async (text, values = []) => (await c.query(text, values)).rows;
  const one = async (text, values = []) => Object.values((await q(text, values))[0])[0];
  async function call(user, text, values = []) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal: user.aal ?? "aal2" })]);
      await c.query("set local role authenticated");
      const { rows } = await c.query(text, values);
      await c.query("reset role");
      await c.query("select set_config('request.jwt.claims', '', true)");
      await c.query("release savepoint call");
      return { ok: true, rows, value: rows[0] && Object.values(rows[0])[0] };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }
  const does = async (...args) => {
    const result = await call(...args);
    expect(result.ok, result.message).toBe(true);
    return result.value;
  };

  const orgOf = (chapter) => (chapter === w.oak ? w.oakOrg : w.org);
  async function join(user, chapter) {
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [orgOf(chapter), user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [user.id, chapter]);
  }
  const visit = async (user, chapter) => {
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [user.id, chapter]);
    await c.query("update public.member_chapter_memberships set last_selected_at=clock_timestamp() where user_id=$1 and chapter_id=$2", [user.id, chapter]);
  };
  async function give(user, role, chapter, unit = w.units[chapter]) {
    await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
    await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
    if (role === "steward" && unit) {
      await c.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'steward',$3)", [user.id, chapter, unit]);
    }
  }
  const take = async (user, role) => {
    await c.query("delete from private.chapter_role_scopes where user_id=$1 and role=$2", [user.id, role]);
    await c.query("delete from public.member_role_chapters where user_id=$1 and role=$2", [user.id, role]);
    await c.query("delete from public.member_roles where user_id=$1 and role=$2", [user.id, role]);
  };
  async function person(name, roles = [], chapter = w.home) {
    const user = { id: randomUUID(), session: randomUUID(), name: `Fictional ${name}` };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await join(user, chapter);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3, language='en' where id=$1", [user.id, chapter, user.name]);
    for (const role of roles) await give(user, role, chapter);
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    w.people[name] = user;
    return user;
  }
  const grant = (user, role, org = w.org) => c.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,$3)", [org, user.id, role]);
  const block = (user) => c.query("update auth.users set banned_until=now()+interval '1 day' where id=$1", [user.id]);
  async function unit(name, ...members) {
    const id = randomUUID();
    await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,$4)", [id, w.org, w.home, name]);
    for (const user of members) await c.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [id, w.home, user.id]);
    return id;
  }
  const form = (user, { template = "service_request", status = "submitted", org = w.org } = {}) => one(
    `insert into public.member_forms(user_id,template_key,template_version,status,answers,submitted_at,organization_id)
     values ($1,$2,1,$3,'{"summary":"Fictional secret answer"}',now(),$4) returning id`, [user.id, template, status, org]);

  // A moment on the chapter's own clock, `days` after today.
  const at = (days, time) => one("select ((private.local_day(private.record_time_zone($1,$2),now())+$3::int)::timestamp + $4::time) at time zone private.record_time_zone($1,$2)", [w.org, w.home, days, time]);
  // One look at every open form, then the notices as of a moment.
  const look = async (moment = null) => {
    await c.query("select private.check_forms_for_steward(500, interval '0', interval '1 minute')");
    return one("select told from private.tell_of_forms_without_steward(50, coalesce($1::timestamptz, now()))", [moment]);
  };
  // Everybody who has a notice, as "person: key", each checked for what it may hold.
  const told = async () => {
    const rows = await q(`select n.*, home.name as chapter_name from public.member_notifications n
      left join public.chapters home on home.id = n.source_chapter_id where n.copy_key = any($1) order by n.created_at`, [KEYS]);
    for (const row of rows) {
      expect(row.kind).toBe("forms");
      expect(row.organization_id).toBe(orgOf(row.source_chapter_id));
      expect(row.body).toContain(row.chapter_name);
      expect(JSON.stringify(row)).not.toMatch(/Fictional (?!Alder|Oak)|secret|service_request|grievance|\{chapter\}/i);
      for (const { id } of await q("select id from public.member_forms")) expect(JSON.stringify(row)).not.toContain(id);
    }
    const names = new Map(Object.entries(w.people).map(([name, user]) => [user.id, name]));
    return rows.map((row) => `${names.get(row.user_id)}: ${row.copy_key.split(".").at(-1)}`).sort();
  };
  const read = () => c.query("update public.member_notifications set read_at=now() where copy_key = any($1)", [KEYS]);
  const page = async (user, chapter = null) => does(user, "select public.get_forms_without_steward($1) v", [chapter]);
  const NEAR = ["admin: missing", "advisor: missing"];

  beforeEach(async () => {
    await c.query("begin");
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), oakOrg: randomUUID(), home: `forms-home-${suffix}`, other: `forms-other-${suffix}`, oak: `forms-oak-${suffix}`, units: {}, people: {} };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Alder union'),($3,$4,'Fictional Oak union')", [w.org, `alder-${suffix}`, w.oakOrg, `oak-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Alder North',$1,$4,98731),($2,'Alder South',$2,$4,98732),($3,'Oak East',$3,$5,98733)", [w.home, w.other, w.oak, w.org, w.oakOrg]);
    for (const chapter of [w.home, w.other, w.oak]) {
      w.units[chapter] = (await q("select id from private.chapter_units where chapter_id=$1 and is_default", [chapter]))[0].id;
    }
    await person("admin", ["admin"]);
    await person("advisor", ["advisor"]);
    await person("president", ["vp"]);
    await person("coordinator", ["coordinator"]);
    await person("secretary", ["secretary"]);
    await person("member");
    await person("second");
    await person("elsewhere", ["admin", "steward"], w.other);
    await grant(await person("unionAdmin", [], w.other), "admin");
    await grant(await person("unionAdvisor", [], w.other), "advisor");
    await person("oakAdmin", ["admin"], w.oak);
  });
  afterEach(async () => { await c.query("rollback"); });

  describe("who is told", () => {
    it("tells the Admin and the Advisor of a chapter without a Steward, and nobody else", async () => {
      await form(w.people.member);
      await look();
      expect(await told()).toEqual(NEAR);
    });

    it("hears of a form the member sends themselves, through the minute dispatcher", async () => {
      const keys = await one("select private.form_required_keys('service_request',1)");
      const draft = await does(w.people.member, "select public.save_form_draft('service_request',$1,0) v", [JSON.stringify(Object.fromEntries(keys.map((key) => [key, "Fictional secret answer"])))]);
      expect(await does(w.people.member, "select public.submit_form($1) v", [draft])).toMatchObject({ status: "submitted", stewardCanRead: false });
      await c.query("select private.run_minute_cron_task('casework-alert-escalation-tick')");
      expect(await told()).toEqual(NEAR);
    });

    it("writes in the officer's own language", async () => {
      await c.query("update public.member_profiles set language='es' where id=$1", [w.people.admin.id]);
      await form(w.people.member);
      await look();
      const [{ title, body }] = await q("select title, body from public.member_notifications where user_id=$1 and copy_key=$2", [w.people.admin.id, MISSING]);
      const spanish = storedNoticeWords({ key: MISSING, lang: "es" });
      expect({ title, body }).toEqual({ title: spanish.title, body: spanish.body.replace("{chapter}", "Alder North") });
    });

    it("goes to the union's Admin and Advisor when the chapter has none", async () => {
      await take(w.people.admin, "admin");
      await take(w.people.advisor, "advisor");
      await form(w.people.member);
      await look();
      expect(await told()).toEqual(["unionAdmin: missing", "unionAdvisor: missing"]);
    });

    it("also goes to them when nobody in the chapter's place can sign in", async () => {
      await take(w.people.advisor, "advisor");
      await block(w.people.admin);
      await form(w.people.member);
      await look();
      expect(await told()).toEqual(["unionAdmin: missing", "unionAdvisor: missing"]);
    });

    it("never tells the sender, and goes on to the union when the sender is the only one", async () => {
      await take(w.people.advisor, "advisor");
      await form(w.people.admin);
      await look();
      expect(await told()).toEqual(["unionAdmin: missing", "unionAdvisor: missing"]);
    });

    it("leaves out an Advisor for one unit, who cannot appoint a Steward for the chapter", async () => {
      await c.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'advisor',$3)", [w.people.advisor.id, w.home, w.units[w.home]]);
      await form(w.people.member);
      await look();
      expect(await told()).toEqual(["admin: missing"]);
    });

    it("tries again the next day when the whole union has nobody to tell", async () => {
      for (const [name, role] of [["admin", "admin"], ["advisor", "advisor"]]) await take(w.people[name], role);
      await c.query("delete from public.organization_role_grants where organization_id=$1", [w.org]);
      await form(w.people.member);
      expect(await look()).toBe(0);
      await give(w.people.admin, "admin", w.home);
      expect(await look()).toBe(0);
      expect(await look(await at(1, "09:01"))).toBe(1);
    });
  });

  describe("two unions", () => {
    beforeEach(async () => {
      await join(w.people.member, w.oak);
      await give(w.people.second, "steward", w.home);
    });

    it("tells only officers of the form's own union, whichever union the member has open", async () => {
      await form(w.people.member, { org: w.oakOrg });
      await look();
      expect(await told()).toEqual(["oakAdmin: members"]);
      await visit(w.people.member, w.oak);
      await look();
      expect(await told()).toEqual(["oakAdmin: members"]);
    });

    it("leaves out somebody who runs another union and is a plain member of this one", async () => {
      await take(w.people.second, "steward");
      await take(w.people.admin, "admin");
      await take(w.people.advisor, "advisor");
      await grant(w.people.oakAdmin, "admin", w.oakOrg);
      await join(w.people.oakAdmin, w.home);
      await form(w.people.member);
      await look();
      expect(await told()).toEqual(["unionAdmin: missing", "unionAdvisor: missing"]);
    });

    it("stays quiet while the Steward only has another union open", async () => {
      await form(w.people.member);
      await join(w.people.second, w.oak);
      await visit(w.people.second, w.oak);
      await look();
      expect(await told()).toEqual([]);
    });
  });

  describe("what waits", () => {
    it("leaves a form alone that a Steward covers, a draft, an approved one and one of somebody who left", async () => {
      await form(w.people.member, { status: "draft" });
      await form(w.people.member, { template: "grievance", status: "approved" });
      const left = await person("left");
      await form(left);
      await c.query("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1", [left.id]);
      await look();
      expect(await told()).toEqual([]);
      await form(w.people.second);
      await give(w.people.secretary, "steward", w.home);
      await look();
      expect(await told()).toEqual([]);
    });

    it("sees a unit without a Steward beside one that has one", async () => {
      const night = await unit("Night shift", w.people.member);
      await unit("Lab", w.people.president);
      const day = await unit("Day shift", w.people.second, w.people.secretary);
      await give(w.people.secretary, "steward", w.home, day);
      await form(w.people.second);
      await look();
      expect(await told()).toEqual([]);
      await form(w.people.member);
      await look();
      expect(await told()).toEqual(NEAR);
      const [shown] = await page(w.people.admin, w.home);
      expect(shown.units.map(({ name }) => name)).toEqual(expect.arrayContaining(["Lab", "Night shift"]));
      expect(shown.units.map(({ id }) => id)).toContain(night);
      expect(shown.units.map(({ id }) => id)).not.toContain(day);
    });

    it("sees a Steward who loses the role, the unit or the account", async () => {
      const day = await unit("Day shift", w.people.member);
      const lab = await unit("Lab", w.people.second);
      const steward = w.people.secretary;
      const lost = {
        role: () => does(w.people.admin, "select public.set_member_access_role($1,$2,'steward',false) v", [steward.id, w.home]),
        unit: () => does(w.people.admin, "select public.set_member_access_role($1,$2,'steward',true,$3) v", [steward.id, w.home, lab]),
        account: () => block(steward),
        membership: () => c.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [steward.id]),
      };
      await give(steward, "steward", w.home, day);
      await form(w.people.member);
      await look();
      expect(await told()).toEqual([]);
      for (const [name, lose] of Object.entries(lost)) {
        await c.query("savepoint covered");
        await lose();
        await look();
        expect((await told()).map((line) => line.split(":")[0]), name).toEqual(["admin", "advisor"]);
        await c.query("rollback to savepoint covered");
      }
    });

    it("asks for a Steward who may read grievances only for a grievance form", async () => {
      // The member also belongs to the other chapter, whose Steward reads their
      // ordinary forms through that; a grievance form is read only in the
      // chapter the member has open.
      await join(w.people.member, w.other);
      await form(w.people.member);
      await look();
      expect(await told()).toEqual([]);
      await form(w.people.member, { template: "grievance" });
      await look();
      expect(await told()).toEqual(NEAR);
    });
  });

  it("answers for every person as the read rules do, whatever kind of Steward they have", async () => {
    const day = await unit("Day shift", w.people.member, w.people.second);
    await give(w.people.secretary, "steward", w.home, day);
    await give(w.people.president, "steward", w.home);
    await join(w.people.member, w.other);
    await join(w.people.coordinator, w.other);
    await grant(await person("unionSteward"), "steward");
    await join(w.people.second, w.oak);
    const everybody = Object.values(w.people);
    // Wide open, and with each of the four Stewards gone in turn.
    for (const gone of [null, w.people.secretary, w.people.president, w.people.unionSteward, w.people.elsewhere]) {
      await c.query("savepoint coverage");
      if (gone) await block(gone);
      for (const chapter of [w.home, w.other, w.oak]) {
        for (const { id, name } of everybody) {
          const member = (await q("select 1 from public.member_chapter_memberships where user_id=$1 and chapter_id=$2", [id, chapter])).length > 0;
          if (!member) continue;
          const standing = await one("select private.member_chapter_in_union($1,$2)", [id, orgOf(chapter)]);
          const [{ asked, rule }] = await q(`select private.member_has_steward($1,$2,$3,false) asked,
            private.member_steward_reader_exists($1,$2) or exists (select 1 from public.member_profiles other where other.id <> $1
              and private.account_can_open_session(other.id) and private.case_note_mention_role_covers_member(other.id,$3,'steward',$1,false)) rule`, [id, orgOf(chapter), standing]);
          expect(asked, `${name} in ${chapter}, without ${gone?.name ?? "nobody"}`).toBe(rule);
        }
      }
      await c.query("rollback to savepoint coverage");
    }
  });

  describe("how often", () => {
    it("tells nobody twice of one form on one day, read or not, sent back or not", async () => {
      const id = await form(w.people.member);
      await look();
      await look();
      expect(await told()).toEqual(NEAR);
      await read();
      expect(await look()).toBe(0);
      await c.query("update public.member_forms set status='returned' where id=$1", [id]);
      await look();
      expect(await told()).toEqual([]);
      await c.query("update public.member_forms set status='submitted', submitted_at=now() where id=$1", [id]);
      expect(await look()).toBe(0);
      expect(await told()).toEqual([]);
    });

    it("tells of a second form only whoever has read the first notice", async () => {
      await form(w.people.member);
      await look();
      await c.query("update public.member_notifications set read_at=now() where user_id=$1", [w.people.admin.id]);
      await form(w.people.second);
      expect(await look()).toBe(1);
      expect(await told()).toEqual(["admin: missing", ...NEAR]);
    });

    it("keeps an old form found on the first look for the morning, and sends one notice for all of them", async () => {
      for (const name of ["member", "second"]) {
        const id = await form(w.people[name]);
        await c.query("update public.member_forms set submitted_at=now()-interval '40 days' where id=$1", [id]);
      }
      const early = await at(1, "05:00");
      await c.query("select private.check_forms_for_steward(500, interval '0', interval '1 minute')");
      expect(await one("select told from private.tell_of_forms_without_steward(50, $1)", [early])).toBe(0);
      expect(await one("select told from private.tell_of_forms_without_steward(50, $1)", [await at(1, "09:01")])).toBe(2);
      expect(await told()).toEqual(NEAR);
    });

    it("comes again the next morning from 9 AM of the chapter, then a week later, one at a time", async () => {
      await form(w.people.member);
      await look();
      expect(await look(await at(1, "08:59"))).toBe(0);
      expect(await look(await at(1, "09:01"))).toBe(2);
      expect(await told()).toEqual(NEAR);
      expect(await look(await at(1, "17:00"))).toBe(0);
      expect(await look(await at(4, "09:01"))).toBe(0);
      expect(await look(await at(8, "09:01"))).toBe(2);
      expect(await told()).toEqual(NEAR);
    });
  });

  it("ends when a Steward covers the member, and not while another form still waits", async () => {
    const day = await unit("Day shift", w.people.member);
    const lab = await unit("Lab", w.people.second);
    await form(w.people.member);
    await form(w.people.second);
    await look();
    expect(await told()).toHaveLength(2);
    const assign = (user, place) => does(w.people.admin, "select public.set_member_access_role($1,$2,'steward',true,$3) v", [user.id, w.home, place]);
    await assign(w.people.secretary, day);
    await look();
    expect(await told()).toHaveLength(2);
    await assign(w.people.coordinator, lab);
    expect(await page(w.people.admin)).toEqual([]);
    await look();
    expect(await told()).toEqual([]);
    expect(await q("select 1 from private.form_reader_checks where told_chapter is not null")).toEqual([]);
  });

  describe("asks again before it speaks", () => {
    // Everybody but the member gets a Steward; the member is alone in a unit without one.
    const coverTheOthers = async () => {
      await unit("Night shift", w.people.member);
      const others = ["admin", "advisor", "president", "coordinator", "secretary", "second"].map((name) => w.people[name]);
      await give(w.people.secretary, "steward", w.home, await unit("Day shift", ...others));
    };
    // The next notice is due, and the last look was five minutes ago.
    const dueAfterALook = async () => {
      await c.query("delete from public.member_notifications where copy_key = any($1)", [KEYS]);
      await c.query("update private.form_reader_checks set told_on=null, checked_at=now()-interval '5 minutes', judged_at=now()-interval '5 minutes'");
    };
    const minute = () => c.query("select private.run_minute_cron_task('casework-alert-escalation-tick')");

    it("does not say that a form waits once fewer than five others have no Steward, however short ago it looked", async () => {
      await form(w.people.member);
      await look();
      expect(await told()).toEqual(NEAR);
      expect(await page(w.people.admin, w.home)).toMatchObject([{ shows: "some" }]);
      await coverTheOthers();
      // The page asks at once, before any new look.
      expect(await page(w.people.admin, w.home)).toMatchObject([{ shows: "members", forms: null }]);
      await dueAfterALook();
      await minute();
      expect(await told()).toEqual(["admin: members", "advisor: members"]);
    });

    it("tells nobody when a Steward has come since the last look", async () => {
      await form(w.people.member);
      await look();
      await give(w.people.second, "steward", w.home);
      await dueAfterALook();
      await minute();
      expect(await told()).toEqual([]);
    });

    it("does not tell of an answer from an earlier run, and looks at a form that is not due only at its turn", async () => {
      await form(w.people.member);
      await look();
      await dueAfterALook();
      expect(await one("select told from private.tell_of_forms_without_steward()")).toBe(0);
      await minute();
      expect(await told()).toEqual(NEAR);
      await c.query("update private.form_reader_checks set checked_at=now()-interval '5 minutes', judged_at=now()-interval '5 minutes'");
      await c.query("select private.check_forms_for_steward()");
      expect(await one("select checked_at < now() from private.form_reader_checks")).toBe(true);
    });
  });

  it("takes the notice back with the last form, also one nobody was told of", async () => {
    await form(w.people.member);
    const quiet = await form(w.people.second);
    await look();
    await c.query("update private.form_reader_checks set told_chapter=null where form_id=$1", [quiet]);
    const [night, lab] = [await unit("Night shift", w.people.member), await unit("Lab", w.people.second)];
    await give(w.people.secretary, "steward", w.home, night);
    await look();
    expect(await told()).toEqual(NEAR);
    await give(w.people.coordinator, "steward", w.home, lab);
    await look();
    expect(await told()).toEqual([]);
  });

  describe("privacy", () => {
    it("does not say that a form waits in a place where fewer than five others have no Steward", async () => {
      const small = await person("lone", [], w.oak);
      await form(small, { org: w.oakOrg });
      await look();
      expect(await told()).toEqual(["oakAdmin: members"]);
      expect(await page(w.people.oakAdmin)).toMatchObject([{ chapterId: w.oak, chapterName: "Oak East", shows: "members", forms: null }]);
    });

    it("shows a number only once forms of five people wait", async () => {
      await form(w.people.member);
      await form(w.people.member, { template: "grievance" });
      await look();
      expect(await page(w.people.admin, w.home)).toMatchObject([{ shows: "some", forms: null }]);
      for (const name of ["second", "president", "coordinator"]) await form(w.people[name]);
      await look();
      expect(await page(w.people.admin, w.home)).toMatchObject([{ shows: "some", forms: null }]);
      await form(w.people.secretary);
      await look();
      const [shown] = await page(w.people.admin, w.home);
      expect(shown).toMatchObject({ shows: "number", forms: 6 });
      expect(Object.keys(shown).sort()).toEqual(["chapterId", "chapterName", "forms", "shows", "units"]);
    });

    it("answers only whoever can appoint a Steward there, with that union open", async () => {
      await form(w.people.member);
      await look();
      for (const name of ["admin", "advisor", "unionAdmin", "unionAdvisor"]) expect(await page(w.people[name]), name).toHaveLength(1);
      for (const name of ["member", "president", "coordinator", "secretary", "elsewhere", "oakAdmin"]) {
        expect(await page(w.people[name]), name).toEqual([]);
        expect(await page(w.people[name], w.home), name).toEqual([]);
      }
      await join(w.people.unionAdmin, w.oak);
      await visit(w.people.unionAdmin, w.oak);
      expect(await page(w.people.unionAdmin, w.home)).toEqual([]);
      expect(await call({ ...w.people.admin, aal: "aal1" }, "select public.get_forms_without_steward()")).toMatchObject({ ok: false, code: "42501" });
    });

    it("gives no officer a right to read the form, and nobody the table", async () => {
      const id = await form(w.people.member);
      await look();
      for (const name of ["admin", "advisor", "unionAdmin", "unionAdvisor"]) {
        expect((await call(w.people[name], "select id from public.member_forms where id=$1", [id])).rows, name).toEqual([]);
        expect(await call(w.people[name], "select * from private.form_reader_checks"), name).toMatchObject({ ok: false, code: "42501" });
      }
    });
  });

  it("clears its row when a form is deleted", async () => {
    const id = await form(w.people.member);
    await look();
    await c.query("delete from public.member_forms where id=$1", [id]);
    await look();
    expect(await told()).toEqual([]);
    await c.query("update private.form_reader_checks set told_on=told_on-1 where form_id=$1", [id]);
    await look();
    expect(await q("select 1 from private.form_reader_checks where form_id=$1", [id])).toEqual([]);
  });

  it("looks at every other form when one cannot be judged, tells every other chapter when one fails, and says so", async () => {
    const task = async () => {
      await c.query("select private.run_minute_cron_task('casework-alert-escalation-tick')");
      return one("select status from public.organization_job_runs where job_name='casework-alert-escalation-tick' order by started_at desc limit 1");
    };
    const timeless = await form(w.people.second);
    await c.query("update public.member_forms set submitted_at=null where id=$1", [timeless]);
    await form(w.people.member);
    await c.query("savepoint whole");
    expect(await task()).toBe("completed");
    expect(await told()).toEqual(NEAR);
    expect(await q("select 1 from private.form_reader_checks where form_id=$1 and waiting_since is not null", [timeless])).toHaveLength(1);
    await c.query("rollback to savepoint whole");
    // One form that raises.
    const gap = await one("select pg_get_functiondef('private.form_steward_gap(uuid)'::regprocedure)");
    const raising = gap.replace("\nbegin\n", `\nbegin\n  if p_form = '${timeless}' then raise exception 'proof'; end if;\n`);
    expect(raising).not.toBe(gap);
    await c.query(raising);
    expect(await task()).toBe("failed");
    expect(await told()).toEqual(NEAR);
    // Its older answer is told to nobody either.
    await c.query("delete from public.member_forms where user_id=$1", [w.people.member.id]);
    await c.query("delete from public.member_notifications where copy_key = any($1)", [KEYS]);
    await c.query("update private.form_reader_checks set organization_id=$2, chapter_id=$3, waiting_since=now(), checked_at=now()-interval '1 hour', judged_at=now()-interval '1 hour' where form_id=$1", [timeless, w.org, w.home]);
    expect(await task()).toBe("failed");
    expect(await told()).toEqual([]);
    await c.query("rollback to savepoint whole");
    // One chapter that raises.
    await form(await person("lone", [], w.oak), { org: w.oakOrg });
    await c.query("alter function private.steward_appointers(uuid,text,uuid) rename to steward_appointers_proof");
    await c.query(`create function private.steward_appointers(p_organization uuid, p_chapter text, p_sender uuid) returns setof uuid
      language plpgsql as $$ begin if p_chapter = '${w.oak}' then raise exception 'proof'; end if; return query select * from private.steward_appointers_proof(p_organization, p_chapter, p_sender); end; $$`);
    expect(await task()).toBe("failed");
    expect(await told()).toEqual(NEAR);
  });

  it("takes back the notice of every other chapter when one fails, and says so", async () => {
    const oakForm = await form(await person("lone", [], w.oak), { org: w.oakOrg });
    const nearForm = await form(w.people.member);
    await look();
    expect(await told()).toEqual([...NEAR, "oakAdmin: members"].sort());
    await c.query("update public.member_forms set status='returned' where id = any($1)", [[oakForm, nearForm]]);
    await c.query("savepoint whole");
    await look();
    expect(await told()).toEqual([]);
    await c.query("rollback to savepoint whole");
    await c.query(`create function private.proof_keeps_notice() returns trigger language plpgsql as $$ begin
      if old.source_chapter_id = '${w.oak}' then raise exception 'proof'; end if; return old; end; $$`);
    await c.query("create trigger proof_keeps_notice before delete on public.member_notifications for each row execute function private.proof_keeps_notice()");
    await c.query("select private.check_forms_for_steward(500, interval '0', interval '1 minute')");
    expect(await one("select failed from private.tell_of_forms_without_steward()")).toBe(1);
    expect(await told()).toEqual(["oakAdmin: members"]);
    // The next minute tries it again.
    await c.query("drop trigger proof_keeps_notice on public.member_notifications");
    await look();
    expect(await told()).toEqual([]);
  });

  it("comes off and goes on again: the undo leaves nothing behind and changes nothing else", async () => {
    const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8"));
    const own = ["account_can_open_session", "possible_stewards", "member_has_steward", "form_steward_gap", "five_others_without_steward", "steward_appointers",
      "form_notice_due", "check_forms_for_steward", "tell_of_forms_without_steward", "may_appoint_steward", "units_without_steward", "get_forms_without_steward"];
    const functions = [...own.map((name) => `private.${name}`), "private.run_minute_cron_task"];
    // Files that name one of these functions, not one reported only for a schema-wide statement.
    const replaced = laterMigrationsNaming(findMigrationName(FRAGMENT), functions).filter(({ hits }) => functions.some((name) => hits.includes(name)));
    if (replaced.length) {
      // A newer file stands on one of these functions: this undo must refuse, or that file names it only.
      const refused = await c.query("savepoint newer").then(() => c.query(undo)).then(() => null, (error) => error.code);
      if (refused) { expect(refused).toBe("55000"); return; }
      await c.query("rollback to savepoint newer");
    }
    const mine = `form_reader_checks|^(private|public)[.](${own.join("|")}|run_minute_cron_task)[(]`;
    const minute = () => one("select md5(prosrc) from pg_proc where oid='private.run_minute_cron_task(text)'::regprocedure");
    await form(w.people.member);
    await look();
    const [after, others] = [await schemaDigest(c), await schemaDigest(c, mine)];
    expect(after).not.toEqual(others);
    await c.query(undo);
    expect(await schemaDigest(c, mine)).toEqual(others);
    expect(await one("select to_regclass('private.form_reader_checks')::text")).toBeNull();
    expect(await q("select proname from pg_proc where proname = any($1)", [own])).toEqual([]);
    expect(await told()).toEqual([]);
    expect(await minute()).toBe(sql.match(/'private\.run_minute_cron_task\(text\)', '([0-9a-f]{32})'/u)[1]);
    await c.query(inTransaction(sql));
    expect(await schemaDigest(c)).toEqual(after);
    await look();
    expect(await told()).toEqual(NEAR);
  });

  it("names a unit whose only Steward cannot read there", async () => {
    const lab = await unit("Lab", w.people.member);
    await give(w.people.secretary, "steward", w.home, lab);
    await form(w.people.second);
    await look();
    const named = async () => (await page(w.people.admin, w.home))[0].units.map(({ id }) => id);
    expect(await named()).not.toContain(lab);
    await c.query("savepoint able");
    await c.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [w.people.secretary.id]);
    expect(await named()).toContain(lab);
    await c.query("rollback to savepoint able");
    await c.query("create or replace function private.staff_mfa_required(p_organization_id uuid) returns boolean language sql stable as $$ select true $$");
    expect(await named()).not.toContain(lab);
    await c.query("delete from auth.mfa_factors where user_id=$1", [w.people.secretary.id]);
    expect(await named()).toContain(lab);
  });

  it("shows a failed sweep as a failed task and still does the task's other work", async () => {
    await form(w.people.member);
    await c.query(`create or replace function private.tell_of_forms_without_steward(p_limit integer default 50, p_at timestamptz default pg_catalog.now(), out told integer, out failed integer)
      language plpgsql as $$ begin raise exception 'proof'; end; $$`);
    await c.query(`create or replace function private.casework_escalate_due_alerts(p_limit integer default 200) returns integer language plpgsql
      as $$ begin perform set_config('proof.escalated', 'yes', true); return 0; end; $$`);
    await c.query("select private.run_minute_cron_task('casework-alert-escalation-tick')");
    expect(await one("select current_setting('proof.escalated', true)")).toBe("yes");
    expect(await q("select status, failure_code from public.organization_job_runs where job_name='casework-alert-escalation-tick' order by started_at desc limit 1"))
      .toEqual([{ status: "failed", failure_code: "cron_failed" }]);
  });
});
