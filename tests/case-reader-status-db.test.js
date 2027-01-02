// @vitest-environment node
// #16296: a case must not stay with nobody unnoticed. The one rule (private.case_readers) against the real read of
// the case, the member's own question, the Admin's line and the new-case notice. Fictional people only.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("who can open a member's case", () => {
  let c, w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "case-reader-status" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  // keep=false takes back whatever a successful call wrote.
  async function call(text, values, user, keep = false) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal: user.aal ?? "aal2" })]);
      await c.query("set local role authenticated");
      const { rows } = await c.query(text, values);
      await c.query("reset role");
      await c.query(keep ? "release savepoint call" : "rollback to savepoint call");
      return { ok: true, value: rows[0] ? Object.values(rows[0])[0] : undefined };
    } catch (error) {
      await c.query("rollback to savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }
  const must = async (...args) => {
    const result = await call(...args, true);
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    return result.value;
  };

  async function person(chapter, { org = [], chapterRoles = [], secondStep = true } = {}) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3, language='en' where id=$1", [user.id, chapter, `Proof ${user.id.slice(0, 6)}`]);
    for (const role of org) await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [w.org, user.id, role]);
    for (const role of [...org, ...chapterRoles]) await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
    for (const role of chapterRoles) await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
    if (secondStep) await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }

  beforeEach(async () => {
    await c.query("begin");
    const s = randomUUID().slice(0, 8);
    w = { org: randomUUID(), a: `nobody-a-${s}`, b: `nobody-b-${s}`, unit: randomUUID() };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Larch union')", [w.org, `nobody-${s}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$3,98531), ($2,$2,$2,$3,98532)", [w.a, w.b, w.org]);
    await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,'Proof shop')", [w.unit, w.org, w.a]);
    w.people = {
      orgAdmin: await person(w.a, { org: ["admin"] }), chapterAdmin: await person(w.a, { chapterRoles: ["admin"] }),
      orgPresident: await person(w.a, { org: ["vp"] }), chapterPresident: await person(w.a, { chapterRoles: ["vp"] }),
      orgAdvisor: await person(w.a, { org: ["advisor"] }), chapterAdvisor: await person(w.a, { chapterRoles: ["advisor"] }),
      steward: await person(w.a), coordinatorOfB: await person(w.b, { chapterRoles: ["coordinator"] }), otherMember: await person(w.a),
      stewardOfB: await person(w.b, { chapterRoles: ["steward"] }),
    };
    w.member = await person(w.a);
    const admin = w.people.orgAdmin;
    for (const user of [w.member, w.people.steward]) await must("select public.set_chapter_access_member($1,$2,$3,null,true)", [w.a, user.id, w.unit], admin);
    await must("select public.set_member_access_role($1,$2,'steward',true,$3,null)", [w.people.steward.id, w.a, w.unit], admin);
  });
  afterEach(async () => { await c.query("rollback"); });

  const file = async (user = w.member) => (await must("select public.create_member_case('Fictional race',null,'Pay','')", [], user)).caseId;
  const role = (user, name, on = true, unit = null, chapter = w.a) => must("select public.set_member_access_role($1,$2,$3,$4,$5,null)", [user.id, chapter, name, on, unit], w.people.orgAdmin);
  // The save says what it saw (20261221054000).
  async function reading(on, breadth = "chapter", chapter = w.a) {
    const { rows: [seen] } = await c.query("select steward_grievances, steward_breadth from private.chapter_access_policies where chapter_id=$1", [chapter]);
    await must("select public.set_chapter_access_policy($1,$2,$3,$4)", [chapter, on, breadth, JSON.stringify(seen)], w.people.orgAdmin);
  }
  const readers = async (user = w.member, chapter = w.a) => (await c.query("select person, role from private.case_readers(private.case_to_be($1,$2)) order by person", [chapter, user.id])).rows;
  const status = (user = w.member, id = null) => call("select public.get_my_case_reader_status($1)", [id], user);
  const list = async (user = w.people.orgAdmin) => (await must("select public.list_chapters_without_case_reader()", [], user));
  const reason = async (user) => (await list(user)).find((row) => row.chapterId === w.a)?.reason ?? null;
  const opens = async (id, user) => { const r = await call("select id from public.member_cases where id=$1", [id], user); return r.ok && r.value === id; };
  const everybody = () => Object.entries(w.people);

  // The rule may name only people who really open the case, and when it names nobody, nobody does.
  // stranger: may open it, but it is on none of their lists.
  async function agrees(id, { stranger = [] } = {}) {
    const named = (await readers()).map((row) => row.person), really = [];
    for (const [name, user] of everybody()) if (await opens(id, user)) really.push(name);
    const names = everybody().filter(([, user]) => named.includes(user.id)).map(([name]) => name);
    expect(names.filter((name) => !really.includes(name))).toEqual([]);
    if (!names.length) expect(really).toEqual(stranger);
    expect((await status(w.member, id)).value.canOpen).toBe(names.length > 0);
    expect((await status()).value.canOpen).toBe(names.length > 0);
    return { names, really };
  }

  it("answers for every way into the gap and every way out", async () => {
    const id = await file();
    expect(await agrees(id)).toEqual({ names: [], really: [] });
    expect(await list()).toEqual([
      { chapterId: w.a, chapterName: w.a, reason: "none", stewardReading: false },
      { chapterId: w.b, chapterName: w.b, reason: "single", stewardReading: false },
    ]);
    // Named, but two-step sign-in is off.
    w.people.unready = await person(w.a, { secondStep: false });
    await role(w.people.unready, "coordinator");
    expect((await agrees(id)).names).toEqual([]);
    expect(await reason()).toBe("two_step");
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), w.people.unready.id]);
    expect((await agrees(id)).names).toEqual(["unready"]);
    // The one coordinator is also a member: their own case has nobody.
    expect(await reason()).toBe("single");
    expect(await readers(w.people.unready)).toEqual([]);
    expect((await status(w.people.unready)).value.canOpen).toBe(false);
    w.people.second = await person(w.a);
    await role(w.people.second, "coordinator");
    expect(await reason()).toBeNull();
    expect((await status(w.people.unready)).value.canOpen).toBe(true);
    // An account that cannot sign in opens nothing.
    await c.query("update auth.users set banned_until = now() + interval '1 day' where id = any($1)", [[w.people.unready.id, w.people.second.id]]);
    expect(await readers()).toEqual([]);
    expect(await reason()).toBe("none");
    await c.query("update auth.users set banned_until = null where id = any($1)", [[w.people.unready.id, w.people.second.id]]);
    await role(w.people.second, "coordinator", false);
    await role(w.people.unready, "coordinator", false);
    expect((await agrees(id)).names).toEqual([]);
    // Steward reading opened: the Steward covers the member's unit.
    await reading(true);
    expect((await agrees(id)).names).toEqual(["steward"]);
    expect((await readers())[0].role).toBe("steward");
  }, 120000);

  it("a coordinator of one unit covers that unit, and the Admin hears of the rest", async () => {
    const other = randomUUID();
    await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,'Other proof shop')", [other, w.org, w.a]);
    w.people.ofUnit = await person(w.a);
    await role(w.people.ofUnit, "coordinator", true, other);
    const id = await file();
    expect((await agrees(id)).names).toEqual([]);
    await must("select public.set_chapter_access_member($1,$2,$3,null,true)", [w.a, w.people.otherMember.id, other], w.people.orgAdmin);
    expect((await readers(w.people.otherMember)).map((row) => row.person)).toEqual([w.people.ofUnit.id]);
    expect(await reason()).toBe("part");
    // One member speaks for all who share the units: the same answer as asking for each.
    const { rows: [each] } = await c.query(`select bool_or(private.case_reader_exists($1,m.user_id)) some, bool_and(private.case_reader_exists($1,m.user_id)) every
      from public.member_chapter_memberships m where m.chapter_id=$1 and m.status='active' and m.user_id <> $2`, [w.a, w.people.ofUnit.id]);
    expect(each).toEqual({ some: true, every: false });
    // Steward reading open, and no Steward of the member's unit.
    await role(w.people.ofUnit, "coordinator", false);
    await reading(true);
    expect((await readers(w.people.otherMember))).toEqual([]);
    expect(await reason()).toBe("part");
  }, 120000);

  // #16048: the unit row survives the move, and the rule reads it.
  it("a member who moved to another chapter: only a coordinator of the unit they left who can work counts", async () => {
    const other = randomUUID();
    await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,'Other proof shop')", [other, w.org, w.a]);
    w.people.ofUnit = await person(w.a);
    w.people.ofOther = await person(w.a);
    await role(w.people.ofUnit, "coordinator", true, w.unit);
    await role(w.people.ofOther, "coordinator", true, other);
    const id = await file();
    expect((await agrees(id)).names).toEqual(["ofUnit"]);
    await must("select public.grant_member_chapter_membership($1,$2)", [w.member.id, w.b], w.people.orgAdmin);
    await must("select public.revoke_member_chapter_membership($1,$2)", [w.member.id, w.a], w.people.orgAdmin);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [w.member.id, w.b]);
    const named = async () => (await readers()).map((row) => row.person);
    const canOpen = async () => (await status(w.member, id)).value.canOpen;
    expect(await named()).toEqual([w.people.ofUnit.id]);
    expect(await canOpen()).toBe(true);
    expect(await opens(id, w.people.ofUnit)).toBe(true);
    expect(await opens(id, w.people.ofOther)).toBe(false);
    // Without two-step sign-in, or out of the chapter, that coordinator opens nothing.
    for (const [off, on] of [
      ["update auth.mfa_factors set status='unverified' where user_id=$1", "update auth.mfa_factors set status='verified' where user_id=$1"],
      ["update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", "update public.member_chapter_memberships set status='active', revoked_at=null where user_id=$1"],
    ]) {
      await c.query(off, [w.people.ofUnit.id]);
      expect([off, await named(), await canOpen()]).toEqual([off, [], false]);
      await c.query(on, [w.people.ofUnit.id]);
      expect([on, await canOpen()]).toEqual([on, true]);
    }
    // Taken out of the unit, the member has nobody there any more.
    await c.query("delete from private.chapter_unit_members where user_id=$1 and chapter_id=$2", [w.member.id, w.a]);
    expect(await named()).toEqual([]);
    expect(await canOpen()).toBe(false);
  }, 120000);

  it("a member in no unit belongs to the chapter's default unit, before and after a move", async () => {
    const { rows: [standard] } = await c.query("select id from private.chapter_units where chapter_id=$1 and is_default", [w.a]);
    w.people.ofDefault = await person(w.a);
    w.people.ofUnit = await person(w.a);
    await role(w.people.ofDefault, "coordinator", true, standard.id);
    await role(w.people.ofUnit, "coordinator", true, w.unit);
    const loose = w.people.otherMember;
    const { rows: placed } = await c.query("select 1 from private.chapter_unit_members where user_id=$1 and chapter_id=$2", [loose.id, w.a]);
    expect(placed).toEqual([]);
    const cases = [[loose, await file(loose), "ofDefault", "ofUnit"], [w.member, await file(), "ofUnit", "ofDefault"]];
    const check = async () => {
      for (const [user, id, reads, not] of cases) {
        expect((await readers(user)).map((row) => row.person)).toEqual([w.people[reads].id]);
        expect((await status(user, id)).value.canOpen).toBe(true);
        expect([reads, await opens(id, w.people[reads])]).toEqual([reads, true]);
        expect([not, await opens(id, w.people[not])]).toEqual([not, false]);
      }
    };
    await check();
    for (const [user] of cases) {
      await must("select public.grant_member_chapter_membership($1,$2)", [user.id, w.b], w.people.orgAdmin);
      await must("select public.revoke_member_chapter_membership($1,$2)", [user.id, w.a], w.people.orgAdmin);
      await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [user.id, w.b]);
    }
    await check();
    await c.query("update auth.mfa_factors set status='unverified' where user_id=$1", [w.people.ofDefault.id]);
    expect(await readers(loose)).toEqual([]);
    expect((await status(loose, cases[0][1])).value.canOpen).toBe(false);
  }, 120000);

  it("a Steward of another chapter who may open every case of the local is not somebody the case reaches", async () => {
    const id = await file();
    await role(w.people.steward, "steward", false);
    await reading(true);
    await reading(true, "local", w.b);
    expect((await agrees(id, { stranger: ["stewardOfB"] })).names).toEqual([]);
    const waiting = await call("select public.list_unassigned_chapter_cases()", [], w.people.stewardOfB);
    expect(JSON.stringify(waiting.value ?? null)).not.toContain(id);
    expect(await reason()).toBe("none");
  }, 120000);

  it("filing changes nothing in the Admin's answer and tells the Admin nothing", async () => {
    const before = JSON.stringify(await list());
    const id = await file();
    expect(JSON.stringify(await list())).toBe(before);
    expect(JSON.stringify(await list())).not.toContain(id);
    const { rows } = await c.query("select count(*)::int n from public.member_notifications where user_id = any($1::uuid[]) and copy_key like 'case.%'", [everybody().map(([, user]) => user.id)]);
    expect(rows[0].n).toBe(0);
  }, 120000);

  it("the new-case notice goes to exactly the people the rule names", async () => {
    const told = async () => (await c.query("select user_id, copy_key from public.member_notifications where copy_key in ('case.queue.new','case.waiting.new') and user_id = any($1::uuid[]) order by user_id", [everybody().map(([, user]) => user.id)])).rows;
    await reading(true);
    await file();
    expect(await told()).toEqual([{ user_id: w.people.steward.id, copy_key: "case.waiting.new" }]);
    w.people.named = await person(w.a);
    await role(w.people.named, "coordinator");
    await c.query("delete from public.member_notifications where user_id = any($1::uuid[])", [everybody().map(([, user]) => user.id)]);
    await must("select public.create_member_case('Fictional race two',null,'Pay','')", [], w.people.otherMember);
    expect(await told()).toEqual([{ user_id: w.people.named.id, copy_key: "case.queue.new" }]);
    expect((await readers(w.people.otherMember)).map((row) => row.person)).toEqual([w.people.named.id]);
  }, 120000);

  it("a coordinator's own case reaches the Stewards when no other coordinator covers it", async () => {
    const told = async () => (await c.query("select user_id, copy_key from public.member_notifications where copy_key in ('case.queue.new','case.waiting.new') and user_id = any($1::uuid[]) order by user_id", [everybody().map(([, user]) => user.id)])).rows;
    w.people.pat = await person(w.a);
    await must("select public.set_chapter_access_member($1,$2,$3,null,true)", [w.a, w.people.pat.id, w.unit], w.people.orgAdmin);
    await role(w.people.pat, "coordinator");
    // Steward reading closed: nobody, and Pat reads that before filing.
    expect(await readers(w.people.pat)).toEqual([]);
    expect((await status(w.people.pat)).value.canOpen).toBe(false);
    await reading(true);
    const id = await file(w.people.pat);
    expect(await told()).toEqual([{ user_id: w.people.steward.id, copy_key: "case.waiting.new" }]);
    expect(await readers(w.people.pat)).toEqual([{ person: w.people.steward.id, role: "steward" }]);
    expect((await status(w.people.pat, id)).value.canOpen).toBe(true);
    expect(await opens(id, w.people.steward)).toBe(true);
    // With a second coordinator the case is theirs, and the Stewards hear nothing.
    w.people.second = await person(w.a);
    await role(w.people.second, "coordinator");
    await c.query("delete from public.member_notifications where user_id = any($1::uuid[])", [everybody().map(([, user]) => user.id)]);
    await must("select public.create_member_case('Fictional race two',null,'Pay','')", [], w.people.pat);
    expect(await told()).toEqual([{ user_id: w.people.second.id, copy_key: "case.queue.new" }]);
  }, 120000);

  it("a case with a hidden identity counts only the people named on it, and never the member", async () => {
    const id = await file();
    const canOpen = async () => (await status(w.member, id)).value.canOpen;
    w.people.first = await person(w.a);
    w.people.second = await person(w.a);
    await role(w.people.first, "coordinator");
    await role(w.people.second, "coordinator");
    await c.query("update public.member_cases set coordinator_user_id=$2 where id=$1", [id, w.people.first.id]);
    await c.query("insert into private.case_identity_privacy(case_id) values ($1)", [id]);
    expect([await opens(id, w.people.first), await opens(id, w.people.second), await canOpen()]).toEqual([true, false, true]);
    // The named coordinator is gone; the second covers the chapter and still cannot open it, also with a grant.
    await role(w.people.first, "coordinator", false);
    await c.query("insert into public.casework_access_grants(case_id,organization_id,chapter_id,grantee_user_id,granted_by,reason) values ($1,$2,$3,$4,$5,'Fictional reason')", [id, w.org, w.a, w.people.second.id, w.people.orgAdmin.id]);
    expect([await opens(id, w.people.first), await opens(id, w.people.second), await canOpen()]).toEqual([false, false, false]);
    // A new case does reach the second one.
    expect((await status()).value.canOpen).toBe(true);
    // The Steward named on it opens it, until the role is gone.
    await c.query("update public.member_cases set steward_user_id=$2 where id=$1", [id, w.people.steward.id]);
    expect([await opens(id, w.people.steward), await canOpen()]).toEqual([true, true]);
    await role(w.people.steward, "steward", false);
    expect([await opens(id, w.people.steward), await canOpen()]).toEqual([false, false]);
  }, 120000);

  it("a member who is a Steward and named on their own case is nobody else", async () => {
    const id = await file(w.people.steward);
    await c.query("update public.member_cases set steward_user_id=$2 where id=$1", [id, w.people.steward.id]);
    expect((await status(w.people.steward, id)).value.canOpen).toBe(false);
  }, 120000);

  // From here on: every kind of person and case against the real read of the case row, under the row rules.
  // Rows are written past the triggers, so that states the app would tidy up are asked about as well.
  const raw = async (sql, values = []) => {
    if (w.quiet) return (await c.query(sql, values)).rows;
    await c.query("set local session_replication_role = replica");
    const { rows } = await c.query(sql, values);
    await c.query("set local session_replication_role = origin");
    return rows;
  };
  // For a test that has made all its people and only writes this way: the triggers stay off until it ends.
  const triggersOff = async () => { await c.query("set local session_replication_role = replica"); w.quiet = true; };
  // Really opens: with any chapter of theirs chosen, as the app lets them.
  async function reallyOpens(id, user) {
    const { rows } = await c.query("select chapter_id from public.member_chapter_memberships where user_id=$1 and status='active' order by chapter_id", [user.id]);
    for (const { chapter_id: open } of rows) {
      await raw("update public.member_profiles set chapter_id=$2 where id=$1 and chapter_id is distinct from $2", [user.id, open]);
      if (await opens(id, user)) return true;
    }
    return false;
  }
  async function caseOf(user, chapter) {
    const id = randomUUID();
    await raw(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id) values ($1::uuid,$2,left($1::text,8),'Fictional shift','Pay',$3,$4)`, [id, user.id, w.org, chapter]);
    return id;
  }
  const chapterRole = async (user, name, { chapter = w.a, unit = null, committee = null, whole = false } = {}) => {
    await raw("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, name, chapter]);
    await raw("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, name, chapter]);
    if (unit || committee) await raw("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id,committee_id,legacy_chapter_coverage) values ($1,$2,$3,$4,$5,$6)", [user.id, chapter, name, unit, committee, whole]);
  };
  const unionRole = async (user, name, { chapter = w.a, unit = null, whole = false } = {}) => {
    await raw("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2) on conflict do nothing", [w.org, user.id, name]);
    await raw("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,null) on conflict do nothing", [user.id, name]);
    if (unit) await raw("insert into private.organization_steward_unit_assignments(organization_id,user_id,chapter_id,unit_id,legacy_chapter_coverage) values ($1,$2,$3,$4,$5)", [w.org, user.id, chapter, unit, whole]);
  };
  // A region over both chapters; home null means a role in the whole union.
  async function region() {
    if (w.region) return w.region;
    const [root] = await raw("select id from private.organization_groups where organization_id=$1 and parent_id is null", [w.org]);
    const top = root?.id ?? randomUUID();
    if (!root) await raw("insert into private.organization_groups(id,organization_id,parent_id,name,kind) values ($2,$1,null,'Union','union')", [w.org, top]);
    w.region = randomUUID();
    await raw("insert into private.organization_groups(id,organization_id,parent_id,name,kind) values ($2,$1,$3,'Fictional region','region')", [w.org, w.region, top]);
    for (const chapter of [w.a, w.b]) {
      const moved = await raw("update private.organization_groups set parent_id=$3 where organization_id=$1 and chapter_id=$2 returning id", [w.org, chapter, w.region]);
      if (!moved.length) await raw("insert into private.organization_groups(id,organization_id,parent_id,name,kind,chapter_id) values ($2,$1,$3,'Chapter','chapter',$4)", [w.org, randomUUID(), w.region, chapter]);
    }
    return w.region;
  }
  const groupRole = async (user, name, home) => raw("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id) values ($1,$2,$3,$4,$5)", [w.org, user.id, name, await region(), home]);
  async function committee(members, { grievance = true, over = false } = {}) {
    const id = randomUUID();
    await raw("insert into private.chapter_committees(id,chapter_id,name,purpose,starts_on,ends_on,grievance_access) values ($1::uuid,$2,left($1::text,8),'Proof',current_date-30,$3,$4)", [id, w.a, over ? new Date(Date.now() - 5 * 86400000) : null, grievance]);
    for (const user of members) await raw("insert into private.chapter_committee_members(committee_id,chapter_id,user_id) values ($1,$2,$3)", [id, w.a, user.id]);
    return id;
  }
  const into = (user, unit) => raw("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3) on conflict do nothing", [unit, w.a, user.id]);
  const open = (on, breadth = "chapter", chapter = w.a) => raw("insert into private.chapter_access_policies(chapter_id,steward_grievances,steward_breadth) values ($1,$2,$3) on conflict (chapter_id) do update set steward_grievances=$2, steward_breadth=$3", [chapter, on, breadth]);
  const newUnit = async (name) => { const id = randomUUID(); await raw("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,$4)", [id, w.org, w.a, name]); return id; };

  const emptyChapter = async () => { for (const user of [...Object.values(w.people), w.member]) await raw("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [user.id, w.a]); };
  const word = async () => (await c.query("select private.chapter_case_reader_gap($1) word", [w.a])).rows[0].word;
  const step = (user) => raw("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);

  it("the one person who opens cases has nobody for their own, whichever role that is", async () => {
    await emptyChapter();
    const { rows: [standard] } = await c.query("select id from private.chapter_units where chapter_id=$1 and is_default", [w.a]);
    await into(await person(w.a), w.unit);
    const ways = {
      "Steward of the chapter": (p) => chapterRole(p, "steward", { unit: standard.id, whole: true }), "Steward of the unit": async (p) => { await into(p, w.unit); await chapterRole(p, "steward", { unit: w.unit }); },
      "union Steward": async (p) => { await into(p, w.unit); await unionRole(p, "steward", { unit: w.unit }); },
      "coordinator of the chapter": (p) => chapterRole(p, "coordinator"), "union coordinator": (p) => unionRole(p, "coordinator"),
      "region coordinator": async (p) => { await unionRole(p, "coordinator"); await groupRole(p, "coordinator", null); },
    };
    for (const [name, setup] of Object.entries(ways)) {
      await c.query("savepoint way");
      await open(name.includes("Steward"));
      const only = await person(w.a);
      await setup(only);
      expect([name, await word(), (await status(only)).value.canOpen]).toEqual([name, "single", false]);
      const second = await person(w.a);
      await setup(second);
      expect([name, await word(), (await status(only)).value.canOpen]).toEqual([name, null, true]);
      await c.query("rollback to savepoint way");
    }
  }, 120000);

  it("a Steward named on a case counts only while they can open it", async () => {
    const other = await newUnit("Office"), id = await caseOf(w.member, w.a), named = await person(w.a);
    await chapterRole(named, "steward", { unit: other });
    await raw("update public.member_cases set steward_user_id=$2 where id=$1", [id, named.id]);
    const both = async () => [await opens(id, named), (await status(w.member, id)).value.canOpen];
    expect(await both()).toEqual([false, false]);
    await raw("update private.chapter_role_scopes set unit_id=$2 where user_id=$1", [named.id, w.unit]);
    expect(await both()).toEqual([true, true]);
  }, 120000);

  it("says that a second step is missing only where it would change something", async () => {
    await emptyChapter();
    const other = await newUnit("Office");
    await into(await person(w.a), w.unit);
    const elsewhere = await person(w.a, { secondStep: false }), here = await person(w.b, { secondStep: false });
    await into(elsewhere, w.unit);
    await chapterRole(elsewhere, "coordinator", { unit: other });
    expect(await word()).toBe("none");
    await step(elsewhere);
    expect(await word()).toBe("none");
    await unionRole(here, "coordinator");
    expect(await word()).toBe("two_step");
    await step(here);
    expect(await word()).toBeNull();
  }, 120000);

  it("counts the second step as the union asks for it", async () => {
    await emptyChapter();
    const member = await person(w.a), plain = await person(w.a, { secondStep: false }), id = await caseOf(member, w.a);
    await chapterRole(plain, "coordinator");
    plain.aal = "aal1";
    const says = async () => [await opens(id, plain), (await status(member, id)).value.canOpen, await word()];
    const asks = async (staff, all) => {
      await raw("delete from public.org_security_policy where organization_id=$1", [w.org]);
      await raw("insert into public.org_security_policy(organization_id,require_staff_mfa,require_member_mfa) values ($1,$2,$3)", [w.org, staff, all]);
    };
    await asks(true, false);
    expect(await says()).toEqual([false, false, "two_step"]);
    await asks(false, true);
    expect(await says()).toEqual([false, false, "two_step"]);
    await asks(false, false);
    expect(await says()).toEqual([true, true, "single"]);
  }, 120000);

  it("agrees with the real read for every kind of person and case", async () => {
    const other = await newUnit("Other proof shop");
    const { rows: [standard] } = await c.query("select id from private.chapter_units where chapter_id=$1 and is_default", [w.a]);
    const loose = w.people.otherMember, moved = await person(w.a), member = w.member;
    await into(moved, w.unit);
    await raw("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [moved.id]);
    await raw("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [moved.id, w.b]);
    await raw("update public.member_profiles set chapter_id=$2 where id=$1", [moved.id, w.b]);
    const inCommittee = await committee([member]), quiet = await committee([member], { grievance: false }), ended = await committee([member], { over: true });
    const people = {};
    const add = async (name, setup, options = {}, chapter = w.a) => { people[name] = await person(chapter, options); await setup(people[name]); };
    await add("coordinator", (p) => chapterRole(p, "coordinator"));
    await add("coordinator without a second step", (p) => chapterRole(p, "coordinator"), { secondStep: false });
    await add("coordinator who left the chapter", async (p) => { await chapterRole(p, "coordinator"); await raw("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [p.id]); await raw("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [p.id, w.b]); });
    await add("coordinator of the unit", (p) => chapterRole(p, "coordinator", { unit: w.unit }));
    await add("coordinator of the other unit", (p) => chapterRole(p, "coordinator", { unit: other }));
    await add("coordinator of the default unit", (p) => chapterRole(p, "coordinator", { unit: standard.id }));
    await add("coordinator of the committee", (p) => chapterRole(p, "coordinator", { committee: inCommittee }));
    await add("coordinator of a committee without grievances", (p) => chapterRole(p, "coordinator", { committee: quiet }));
    await add("coordinator of an ended committee", (p) => chapterRole(p, "coordinator", { committee: ended }));
    await add("coordinator of B", (p) => chapterRole(p, "coordinator", { chapter: w.b }), {}, w.b);
    await add("union coordinator", (p) => unionRole(p, "coordinator"), {}, w.b);
    await add("union coordinator without a chapter", async (p) => { await unionRole(p, "coordinator"); await raw("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [p.id]); });
    await add("union coordinator who left the union", async (p) => { await unionRole(p, "coordinator"); await raw("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1", [p.id]); });
    await add("region coordinator", async (p) => { await chapterRole(p, "coordinator", { chapter: w.b }); await groupRole(p, "coordinator", w.b); }, {}, w.b);
    await add("region coordinator by the union", async (p) => { await unionRole(p, "coordinator"); await groupRole(p, "coordinator", null); }, {}, w.b);
    await add("coordinator who is a union Admin", async (p) => { await chapterRole(p, "coordinator"); await unionRole(p, "admin"); });
    await add("coordinator with a Steward unit elsewhere", async (p) => { await chapterRole(p, "coordinator"); await chapterRole(p, "steward", { unit: other }); });
    await add("Steward of the chapter", (p) => chapterRole(p, "steward", { unit: standard.id, whole: true }));
    await add("Steward of the unit", (p) => chapterRole(p, "steward", { unit: w.unit }));
    await add("Steward of the other unit", (p) => chapterRole(p, "steward", { unit: other }));
    await add("Steward of the default unit", (p) => chapterRole(p, "steward", { unit: standard.id }));
    await add("Steward without a unit", (p) => chapterRole(p, "steward"));
    await add("Steward without a second step", (p) => chapterRole(p, "steward", { unit: standard.id, whole: true }), { secondStep: false });
    await add("Steward who left the chapter", async (p) => { await chapterRole(p, "steward", { unit: standard.id, whole: true }); await raw("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [p.id]); await raw("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [p.id, w.b]); });
    await add("union Steward of the unit", (p) => unionRole(p, "steward", { unit: w.unit }), {}, w.b);
    await add("union Steward of the chapter", (p) => unionRole(p, "steward", { unit: standard.id, whole: true }), {}, w.b);
    await add("union Steward without a unit", (p) => unionRole(p, "steward"));
    await add("region Steward by the union", async (p) => { await unionRole(p, "steward"); await groupRole(p, "steward", null); }, {}, w.b);
    await add("Steward of B, whole local", (p) => chapterRole(p, "steward", { chapter: w.b }), {}, w.b);
    for (const name of ["orgAdmin", "orgPresident", "orgAdvisor", "chapterAdmin", "chapterPresident", "chapterAdvisor"]) people[name] = w.people[name];
    people["plain member"] = await person(w.a);

    const clear = "steward_user_id=null, coordinator_user_id=null, is_restricted=false, restriction_reason=null, restricted_at=null, restricted_by=null";
    const restricted = "is_restricted=true, restriction_reason='Fictional reason', restricted_at=now(), restricted_by=$2";
    const states = [["plain", ""], ["shared", "", "grant"], ["named coordinator", "coordinator_user_id=$2"], ["named Steward", "steward_user_id=$2"],
      ["restricted", restricted], ["restricted, shared", restricted, "grant"], ["restricted, named coordinator", `${restricted}, coordinator_user_id=$2`], ["restricted, named Steward", `${restricted}, steward_user_id=$2`],
      ["hidden", "", "hidden"], ["hidden, shared", "", "hidden grant"], ["hidden, named coordinator", "coordinator_user_id=$2", "hidden"], ["hidden, named Steward", "steward_user_id=$2", "hidden"],
      ["restricted and hidden, named Steward", `${restricted}, steward_user_id=$2`, "hidden"]];
    await triggersOff();
    const wrong = [], tally = { yes: 0, no: 0 }, seen = new Set(), strangers = new Set();
    for (const stewardsRead of [false, true]) {
      await open(stewardsRead); await open(true, "local", w.b);
      for (const [whose, owner] of [["member", member], ["loose", loose], ["moved", moved]]) {
        const id = await caseOf(owner, w.a);
        for (const [state, set, extra = ""] of states) {
          for (const [name, user] of Object.entries(people)) {
            await c.query("savepoint cell");
            await raw(`update public.member_cases set ${clear} where id=$1`, [id]);
            if (set) await raw(`update public.member_cases set ${set} where id=$1`, [id, user.id]);
            if (extra.includes("hidden")) await raw("insert into private.case_identity_privacy(case_id) values ($1)", [id]);
            if (extra.includes("grant")) await raw("insert into public.casework_access_grants(case_id,organization_id,chapter_id,grantee_user_id,granted_by,reason) values ($1,$2,$3,$4,$5,'Fictional reason')", [id, w.org, w.a, user.id, w.people.orgAdmin.id]);
            const { rows: [ours] } = await c.query(`select private.case_reader_opens($2,'coordinator',c) coordinator, private.case_reader_opens($2,'steward',c) steward, r.named, r.coordinated
              from public.member_cases c cross join lateral (select coalesce(bool_or(person=$2),false) named, coalesce(bool_or(role='coordinator'),false) coordinated from private.case_readers(c)) r where c.id=$1`, [id, user.id]);
            const real = await reallyOpens(id, user), says = ours.coordinator || ours.steward, cell = `${stewardsRead ? "Stewards read" : "closed"} | ${whose} | ${state} | ${name}`;
            if (real && !says && name === "Steward of B, whole local") strangers.add(cell);
            else if (real !== says) wrong.push(`${cell}: really ${real}, we say ${says}`);
            // Everybody who can open it is named; only a Steward by chapter reading is passed over while a coordinator is there.
            if (says !== ours.named && !(says && !ours.coordinator && ours.coordinated)) wrong.push(`${cell}: opens ${says}, named ${ours.named}`);
            tally[real ? "yes" : "no"] += 1;
            if (real) seen.add(name);
            await c.query("rollback to savepoint cell");
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    if (process.env.CASE_READER_COUNTS) process.stdout.write(`cells ${JSON.stringify(tally)} strangers ${strangers.size}\n`);
    // The comparison says something only if both answers occur, for many kinds of people.
    expect(tally.yes).toBeGreaterThan(200);
    expect(tally.no).toBeGreaterThan(200);
    expect(strangers.size).toBeGreaterThan(0);
    for (const name of ["coordinator", "region coordinator", "union coordinator", "Steward of the unit", "union Steward of the unit", "region Steward by the union", "coordinator of B", "coordinator of the committee", "coordinator who is a union Admin"]) expect([name, seen.has(name)]).toEqual([name, true]);
  }, 900000);

  // The Admin's word against what really happens: everybody files, and so does a twin of each without a role.
  it("the Admin's word is what the real reads add up to, for made-up chapters of every shape", async () => {
    let seed = 20261225;
    // The same chapters in every run (mulberry32).
    const pick = (list) => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return list[((t ^ (t >>> 14)) >>> 0) % list.length];
    };
    await emptyChapter();
    const other = await newUnit("Other proof shop");
    const { rows: [standard] } = await c.query("select id from private.chapter_units where chapter_id=$1 and is_default", [w.a]);
    const kinds = {
      member: () => {}, "coordinator, chapter": (p) => chapterRole(p, "coordinator"), "coordinator, unit": (p) => chapterRole(p, "coordinator", { unit: pick([w.unit, other, standard.id]) }),
      "coordinator, committee": (p) => chapterRole(p, "coordinator", { committee: w.team }), "coordinator, union": (p) => unionRole(p, "coordinator"),
      "coordinator, region": async (p) => { await unionRole(p, "coordinator"); await groupRole(p, "coordinator", null); },
      "Steward, chapter": (p) => chapterRole(p, "steward", { unit: standard.id, whole: true }), "Steward, unit": (p) => chapterRole(p, "steward", { unit: pick([w.unit, other, standard.id]) }),
      "union Steward, unit": (p) => unionRole(p, "steward", { unit: pick([w.unit, other]) }), "union Steward, nowhere": (p) => unionRole(p, "steward"),
      "Steward, region": async (p) => { await unionRole(p, "steward"); await groupRole(p, "steward", null); },
    };
    const words = {}, wrong = [];
    async function truth(inside, everybody) {
      await c.query("savepoint truth");
      let reached = false, missed = false, alone = false;
      const covered = async (owner) => {
        const id = await caseOf(owner, w.a);
        for (const user of everybody) if (user.id !== owner.id && await reallyOpens(id, user)) return true;
        return false;
      };
      for (const user of inside) {
        const twin = await person(w.a);
        await raw("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) select unit_id, chapter_id, $2 from private.chapter_unit_members where user_id=$1 and chapter_id=$3", [user.id, twin.id, w.a]);
        await raw("insert into private.chapter_committee_members(committee_id,chapter_id,user_id) select committee_id, chapter_id, $2 from private.chapter_committee_members where user_id=$1 and chapter_id=$3", [user.id, twin.id, w.a]);
        const like = await covered(twin), own = like && await covered(user);
        reached ||= own; missed ||= !like; alone ||= like && !own;
      }
      await c.query("rollback to savepoint truth");
      return reached && missed ? "part" : !reached && missed ? "none" : alone ? "single" : null;
    }
    for (let round = 0; round < Number(process.env.CASE_READER_ROUNDS ?? 50); round += 1) {
      await c.query("savepoint round");
      w.region = null; w.team = await committee([], { grievance: pick([true, true, false]), over: pick([true, false, false]) });
      await open(pick([true, false]));
      const inside = [], everybody = [], shape = [], unready = [];
      for (let n = pick([1, 2, 3, 4, 5]); n > 0; n -= 1) {
        const kind = pick(["member", "member", ...Object.keys(kinds)]), away = kind !== "member" && /union|region/.test(kind) && pick([true, false, false]);
        const ready = kind === "member" || pick([true, true, false]), user = await person(away ? w.b : w.a, { secondStep: ready });
        await kinds[kind](user);
        const unit = away ? null : pick([w.unit, other, null]);
        if (unit) await into(user, unit);
        const team = !away && pick([true, false, false]);
        if (team) await raw("insert into private.chapter_committee_members(committee_id,chapter_id,user_id) values ($1,$2,$3)", [w.team, w.a, user.id]);
        shape.push(`${kind}${away ? " from B" : unit === w.unit ? " in 1" : unit ? " in 2" : ""}${team ? " in the team" : ""}${ready ? "" : " WITHOUT step"}`);
        everybody.push(user);
        if (!away) inside.push(user);
        if (!ready && kind.startsWith("coordinator")) unready.push(user);
      }
      if (inside.length) {
        const said = await word(), real = await truth(inside, everybody);
        let expected = real;
        if (real === "none") for (const user of unready) {
          await c.query("savepoint step");
          await step(user);
          if (await truth(inside, everybody) !== "none") expected = "two_step";
          await c.query("rollback to savepoint step");
        }
        words[said] = (words[said] ?? 0) + 1;
        if (said !== expected) wrong.push(`${shape.join("; ")}: really ${expected}, we say ${said}`);
      }
      await c.query("rollback to savepoint round");
    }
    expect(wrong).toEqual([]);
    for (const each of ["none", "two_step", "part", "single", "null"]) expect([each, words[each] ?? 0], JSON.stringify(words)).not.toEqual([each, 0]);
    if (process.env.CASE_READER_COUNTS) process.stdout.write(`words ${JSON.stringify(words)}\n`);
  }, 900000);

  it("answers only whom it concerns, and the case itself opens for nobody more", async () => {
    const id = await file();
    for (const [name, user] of everybody()) {
      const leads = ["orgAdmin", "orgPresident", "chapterAdmin", "chapterPresident"].includes(name);
      const asked = await call("select public.list_chapters_without_case_reader()", [], user);
      expect([name, asked.ok]).toEqual([name, leads]);
      if (!leads) expect(asked.code).toBe("42501");
      expect((await status(user, id)).code).toBe("42501");
      expect([name, await opens(id, user)]).toEqual([name, false]);
      expect((await call("select private.case_reader_exists($1,$2)", [w.a, w.member.id], user)).code).toBe("42501");
    }
    // A chapter Admin reads their own chapter, not the one beside it.
    expect((await list(w.people.chapterAdmin)).map((row) => row.chapterId)).toEqual([w.a]);
    // Another union: nothing of this one.
    const mine = w; w = { ...w, org: randomUUID(), z: `nobody-z-${randomUUID().slice(0, 8)}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional Alder union')", [w.org, w.z]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98533)", [w.z, w.org]);
    const stranger = await person(w.z, { org: ["admin"] });
    expect((await list(stranger)).map((row) => row.chapterId)).toEqual([w.z]);
    expect((await status(stranger, id)).code).toBe("42501");
    w = mine;
    // Without the second step an Admin reads nothing.
    const plain = await person(w.a, { org: ["admin"], secondStep: false });
    expect((await call("select public.list_chapters_without_case_reader()", [], plain)).code).toBe("42501");
  }, 120000);
});
