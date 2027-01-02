// @vitest-environment node
// #16040: private.member_support_covered_members answers for everybody at once
// what private.member_support_covers_member answers for one person. The single
// rule is the measure here: every reader is compared with it person by person,
// in cases worked out by hand and in random unions built from a fixed seed.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

// Mulberry32: the same unions on every run.
function seeded(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p) => next() < p, pick: (list) => list[Math.floor(next() * list.length)] };
}

describe.skipIf(!process.env.SUPABASE_DB_URL)("a Steward's covered members as one set", () => {
  let db;
  const query = async (sql, args) => (await db.query(sql, args)).rows;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "support-coverage-set-proof" });
    await db.connect();
  }, 60_000);
  beforeEach(async () => {
    await query("begin");
    await query("set local statement_timeout='120s'");
    // Rows are placed as a finished union would hold them; the triggers that
    // guard how they get there have their own proofs.
    await query("set local session_replication_role='replica'");
  });
  afterEach(async () => { await query("rollback"); });
  afterAll(async () => { await db?.end(); });

  const insert = (table, row) => query(
    `insert into ${table}(${Object.keys(row).join(",")}) values(${Object.keys(row).map((_, i) => `$${i + 1}`).join(",")})`, Object.values(row));

  async function organization(chapters, { mfa = false, status = "active" } = {}) {
    const id = randomUUID();
    await insert("public.organizations", { id, slug: `set-${id}`, name: `Fictional Set Local ${id}`, status });
    await insert("public.org_security_policy", { id: true, organization_id: id, require_staff_mfa: mfa, require_member_mfa: false });
    const root = randomUUID();
    await insert("private.organization_groups", { id: root, organization_id: id, name: "Whole local", kind: "Local" });
    const org = { id, root, chapters: [] };
    for (let i = 0; i < chapters; i += 1) org.chapters.push(await chapter(id, root));
    return org;
  }
  async function chapter(organizationId, root) {
    const id = `set-${randomUUID()}`;
    await insert("public.chapters", { id, name: id, slug: id, order_index: 9000, organization_id: organizationId });
    if (!organizationId) return { id };
    const group = randomUUID(), units = [];
    await insert("private.organization_groups", { id: group, organization_id: organizationId, parent_id: root, name: "Chapter", kind: "Chapter", chapter_id: id });
    for (const name of ["Everyone else", "Day", "Night"]) {
      const unit = randomUUID();
      units.push(unit);
      await insert("private.chapter_units", { id: unit, organization_id: organizationId, chapter_id: id, name, kind: "unit", is_default: name === "Everyone else" });
    }
    return { id, group, units };
  }
  const revoked = (live) => (live ? { status: "active" } : { status: "revoked", revoked_at: new Date() });
  async function person({ home = null, orgs = [], chapters = [], units = [], factor = true }) {
    const id = randomUUID(), session = randomUUID();
    await insert("auth.users", { id, email: `${id}@example.invalid` });
    await insert("auth.sessions", { id: session, user_id: id, aal: "aal2", created_at: new Date(), updated_at: new Date() });
    if (factor) await insert("auth.mfa_factors", { id: randomUUID(), user_id: id, factor_type: "totp", status: "verified", created_at: new Date(), updated_at: new Date() });
    await insert("public.member_profiles", { id, full_name: "Invented Person", chapter_id: home });
    for (const [organization_id, live = true] of orgs) await insert("public.organization_memberships", { organization_id, user_id: id, ...revoked(live) });
    for (const [chapter_id, live = true] of chapters) await insert("public.member_chapter_memberships", { user_id: id, chapter_id, ...revoked(live) });
    for (const [unit_id, chapter_id] of units) await insert("private.chapter_unit_members", { unit_id, chapter_id, user_id: id });
    return { id, session, home };
  }
  const grant = (who, org, role = "steward") => insert("public.organization_role_grants", { organization_id: org.id, user_id: who.id, role });
  async function chapterSteward(who, at, unit = null, whole = false) {
    await insert("public.member_role_chapters", { user_id: who.id, role: "steward", chapter_id: at.id });
    if (unit) await insert("private.chapter_role_scopes", { user_id: who.id, chapter_id: at.id, role: "steward", unit_id: unit, legacy_chapter_coverage: whole });
  }
  const assign = (who, org, at, unit, whole = false) => insert("private.organization_steward_unit_assignments", {
    organization_id: org.id, user_id: who.id, chapter_id: at.id, unit_id: unit, legacy_chapter_coverage: whole });
  const anchor = (who, org, group) => insert("private.organization_group_steward_roots", { organization_id: org.id, user_id: who.id, group_id: group });

  // The set, and the single rule asked once for each active member.
  async function compare(reader, org) {
    await query("savepoint reader");
    try {
      await query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: reader.id, role: "authenticated", session_id: reader.session, aal: "aal2" })]);
      const [row] = await query(`select
        array(select m from private.member_support_covered_members($1) m order by m) as set,
        array(select m.user_id from public.organization_memberships m
          where m.organization_id=$1 and m.status='active' and private.member_support_covers_member($1,m.user_id) order by 1) as single`, [org.id]);
      expect(row.set, "the set differs from the single rule").toEqual(row.single);
      return row.set;
    } catch (error) {
      // No organization to read: the page refuses such a caller before either rule.
      if (error.code === "42501") return null;
      throw error;
    } finally {
      await query("rollback to savepoint reader");
    }
  }
  // The website and the phones read the open alerts' words from the table
  // itself (#16223); the full page is the measure for that read.
  async function alertsBothWays(reader, org) {
    const attempt = async (sql, args) => {
      await query("savepoint alerts");
      try {
        await query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: reader.id, role: "authenticated", session_id: reader.session, aal: "aal2" })]);
        await query("set local role authenticated");
        return (await query(sql, args))[0].v;
      } catch (error) {
        if (error.code === "42501") return "refused";
        throw error;
      } finally {
        await query("rollback to savepoint alerts");
      }
    };
    return {
      short: await attempt(`select array(select id::text from public.member_emergency_checklists
        where organization_id=$1 and status='alerted' and member_user_id<>$2 order by 1) v`, [org.id, reader.id]),
      full: await attempt(`select array(select row->>'id' from pg_catalog.jsonb_array_elements(
        public.get_member_support_workspace('steward')->'emergencyChecklists') row where row->>'memberUserId'<>$1 order by 1) v`, [reader.id]),
    };
  }
  const ids = (...people) => people.map((one) => one.id).sort();

  it("covers exactly the people each kind of Steward should", async () => {
    const org = await organization(3), [north, south, east] = org.chapters;
    const region = randomUUID();
    await insert("private.organization_groups", { id: region, organization_id: org.id, parent_id: org.root, name: "Region", kind: "Region" });
    await query("update private.organization_groups set parent_id=$1 where id=any($2)", [region, [south.group, east.group]]);
    const inside = (at, unit, extra = {}) => person({ home: at.id, orgs: [[org.id]], chapters: [[at.id]], units: unit ? [[unit, at.id]] : [], ...extra });
    const [, day, night] = north.units;
    const dayMember = await inside(north, day), nightMember = await inside(north, night), unplaced = await inside(north);
    const southMember = await inside(south), eastMember = await inside(east);
    // Belongs to South, and is a member of North's day unit as well.
    const both = await person({ home: south.id, orgs: [[org.id]], chapters: [[south.id], [north.id]], units: [[day, north.id]] });
    // Left the union; left the chapter.
    await person({ home: north.id, orgs: [[org.id, false]], chapters: [[north.id]], units: [[day, north.id]] });
    const leftChapter = await person({ home: north.id, orgs: [[org.id]], chapters: [[north.id, false]], units: [[day, north.id]] });

    const steward = (at = north) => inside(at, at.units[1]);
    const unitSteward = await steward();
    await chapterSteward(unitSteward, north, day);
    const wholeSteward = await steward();
    await chapterSteward(wholeSteward, north, day, true);
    const plainSteward = await steward();
    await chapterSteward(plainSteward, north);
    const restSteward = await steward();
    await chapterSteward(restSteward, north, north.units[0]);
    const unionUnit = await steward();
    await grant(unionUnit, org); await assign(unionUnit, org, north, night);
    const unionWhole = await steward();
    await grant(unionWhole, org); await assign(unionWhole, org, north, night, true);
    const regionSteward = await steward();
    await grant(regionSteward, org); await anchor(regionSteward, org, region);
    const grantOnly = await steward();
    await grant(grantOnly, org);
    const officer = await steward();
    for (const role of ["coordinator", "advisor", "admin", "vp"]) await grant(officer, org, role);
    const ended = await person({ home: south.id, orgs: [[org.id]], chapters: [[south.id], [north.id, false]] });
    await chapterSteward(ended, north, day);

    const stewards = [unitSteward, wholeSteward, plainSteward, restSteward, unionUnit, unionWhole, regionSteward, grantOnly, officer];
    const inDay = [dayMember, both, ...stewards], wholeNorth = [dayMember, nightMember, unplaced, leftChapter, both, ...stewards];
    expect(await compare(unitSteward, org)).toEqual(ids(...inDay));
    expect(await compare(wholeSteward, org)).toEqual(ids(...wholeNorth));
    // Without an assignment the role reads the people whose own chapter it is.
    expect(await compare(plainSteward, org)).toEqual(ids(...wholeNorth.filter((one) => one !== both)));
    expect(await compare(restSteward, org)).toEqual(ids(unplaced));
    expect(await compare(unionUnit, org)).toEqual(ids(nightMember));
    expect(await compare(unionWhole, org)).toEqual(ids(...wholeNorth));
    expect(await compare(regionSteward, org)).toEqual(ids(southMember, eastMember, both, ended));
    for (const nobody of [grantOnly, officer, ended, dayMember]) expect(await compare(nobody, org)).toEqual([]);
    // Coverage taken away, and coverage moved, count at once.
    await query("delete from private.organization_group_steward_roots where user_id=$1", [regionSteward.id]);
    expect(await compare(regionSteward, org)).toEqual([]);
    await query("update private.chapter_role_scopes set unit_id=$2 where user_id=$1", [unitSteward.id, night]);
    expect(await compare(unitSteward, org)).toEqual(ids(nightMember));
  }, 120_000);

  it("covers nobody without the second sign-in step the union asks for", async () => {
    const org = await organization(1, { mfa: true }), [only] = org.chapters;
    const at = { home: only.id, orgs: [[org.id]], chapters: [[only.id]] };
    const ready = await person(at), missing = await person({ ...at, factor: false });
    for (const one of [ready, missing]) await chapterSteward(one, only);
    expect(await compare(ready, org)).toEqual(ids(ready, missing));
    expect(await compare(missing, org)).toEqual([]);
    // A passkey session elsewhere on the account does not lend this one its
    // second step (#14011).
    const keySession = randomUUID(), sha = () => `${randomUUID()}${randomUUID()}`.replaceAll("-", "");
    await query("update private.verified_key_policy set enabled=true, allow_staff=true, credential_eligibility='non_backup' where singleton");
    await query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal1',clock_timestamp(),clock_timestamp())", [keySession, missing.id]);
    await insert("auth.mfa_amr_claims", { id: randomUUID(), session_id: keySession, authentication_method: "passkey", created_at: new Date(), updated_at: new Date() });
    await insert("private.verified_key_sessions", { session_id: keySession, user_id: missing.id, challenge_sha256: sha(), assertion_sha256: sha(), backup_eligible: false, backed_up: false });
    expect((await query("select private.steward_reader_second_factor($1,$2) v", [missing.id, org.id]))[0].v).toBe(true);
    expect(await compare(missing, org)).toEqual([]);
  }, 60_000);

  it.each([1, 3])("agrees with the single rule for everybody in random union %i", async (seed) => {
    const { chance, pick } = seeded(seed);
    const orgs = [await organization(4, { mfa: chance(0.5) }), await organization(2)];
    const outside = await chapter(null);
    const [org] = orgs;
    const region = randomUUID();
    await insert("private.organization_groups", { id: region, organization_id: org.id, parent_id: org.root, name: "Region", kind: "Region" });
    await query("update private.organization_groups set parent_id=$1 where id=any($2)", [region, [org.chapters[2].group, org.chapters[3].group]]);
    const people = [];
    for (let i = 0; i < 45; i += 1) {
      const from = chance(0.85) ? org : orgs[1];
      const own = chance(0.06) ? outside : pick(from.chapters);
      const second = pick(org.chapters), chapters = [[own.id, chance(0.92)]];
      if (second !== own && chance(0.4)) chapters.push([second.id, chance(0.85)]);
      const units = [];
      for (const at of [own, second]) if (at.units && (at !== second || second !== own) && chance(0.6)) units.push([pick(at.units.slice(1)), at.id]);
      const one = await person({ home: own.id, orgs: [[org.id, chance(0.92)], ...(chance(0.2) ? [[orgs[1].id]] : [])], chapters, units, factor: chance(0.85) });
      people.push(one);
      if (chance(0.45)) await grant(one, org);
      const held = await query("select 1 from public.organization_role_grants where user_id=$1", [one.id]);
      for (const at of org.chapters) {
        if (chance(0.15)) await chapterSteward(one, at, chance(0.75) ? pick(at.units) : null, chance(0.3));
        if (held.length && chance(0.2)) await assign(one, org, at, pick(at.units), chance(0.3));
      }
      if (held.length && chance(0.25)) await anchor(one, org, pick([region, org.root, pick(org.chapters).group]));
      if (own === outside || chance(0.05)) {
        await insert("public.member_roles", { user_id: one.id, role: "steward", chapter_id: chance(0.5) ? own.id : null });
        if (own === outside && chance(0.5)) await chapterSteward(one, outside);
      }
    }
    const sizes = [];
    for (const one of people) await insert("public.member_emergency_checklists", {
      id: randomUUID(), organization_id: org.id, member_user_id: one.id, scenario: "unsafe_work", status: "alerted", notes: "Private emergency note", alerted_at: new Date() });
    for (const one of people) {
      sizes.push((await compare(one, org))?.length ?? 0);
      const { short, full } = await alertsBothWays(one, org);
      if (one.home === outside.id) expect(short).toEqual([]);
      else expect(short, "the short read of the alerts differs from the page").toEqual(full === "refused" ? [] : full);
    }
    // The comparison means something only when readers differ.
    expect(new Set(sizes).size).toBeGreaterThan(5);
    expect(Math.max(...sizes)).toBeGreaterThan(10);
  }, 180_000);

  it("answers a Steward of a union of 5,000 in under two seconds", async () => {
    const org = await organization(20), [first] = org.chapters;
    const steward = await person({ home: first.id, orgs: [[org.id]], chapters: [[first.id]], units: [[first.units[1], first.id]] });
    await chapterSteward(steward, first, first.units[1]);
    const whole = await person({ home: first.id, orgs: [[org.id]], chapters: [[first.id]] });
    await grant(whole, org); await anchor(whole, org, org.root);
    await query(`create temporary table crowd on commit drop as
      select gen_random_uuid() id, ($1::text[])[1 + n % 20] chapter_id, ($2::uuid[])[1 + n % 20] unit_id, n from generate_series(1,4998) n`,
    [org.chapters.map((one) => one.id), org.chapters.map((one) => one.units[1])]);
    await query("insert into auth.users(id,email) select id, id||'@example.invalid' from crowd");
    await query("insert into public.member_profiles(id,full_name,chapter_id) select id,'Invented Person '||n,chapter_id from crowd");
    await query("insert into public.organization_memberships(organization_id,user_id,status) select $1,id,'active' from crowd", [org.id]);
    await query("insert into public.member_chapter_memberships(user_id,chapter_id,status) select id,chapter_id,'active' from crowd");
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) select unit_id,chapter_id,id from crowd where n % 40 < 20");
    await query("insert into public.member_emergency_checklists(id,organization_id,member_user_id,scenario,status,notes,alerted_at) select gen_random_uuid(),$1,id,'unsafe_work','alerted','Private emergency note',now() from crowd where n=40", [org.id]);
    // #16029: also include a departed-member tier-2 fallback alert (left the union,
    // zero notified recipients, alert chapter outside every Steward's scope) so the
    // 5,000-member timing check proves tier 2 scans only Steward role holders, not all 5,000 members.
    const emptyChapterId = `set-proof-unstewarded-${randomUUID().slice(0, 8)}`;
    await insert("public.chapters", { id: emptyChapterId, organization_id: org.id, name: "Unstewarded Chapter", slug: emptyChapterId, order_index: 99 });
    const departed = await person({ home: emptyChapterId, orgs: [[org.id]], chapters: [[emptyChapterId]] });
    await query("insert into public.member_emergency_checklists(id,organization_id,member_user_id,scenario,status,notes,alerted_at,alert_chapter_id) values(gen_random_uuid(),$1,$2,'disciplinary_meeting','alerted','Departed fallback note',now(),$3)", [org.id, departed.id, emptyChapterId]);
    await query("update public.organization_memberships set status='revoked', revoked_at=now() where organization_id=$1 and user_id=$2", [org.id, departed.id]);
    for (const [reader, covered] of [[steward, 125], [whole, 5000]]) {
      await query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: reader.id, role: "authenticated", session_id: reader.session, aal: "aal2" })]);
      await query("set local statement_timeout='2s'");
      await query("set local role authenticated");
      const [{ v }] = await query("select public.get_member_support_workspace('steward') v");
      await query("reset role");
      await query("set local statement_timeout='120s'");
      expect(v.emergencyChecklists.map((row) => row.notes).sort()).toEqual(["Departed fallback note", "Private emergency note"]);
      expect(v.mentorshipDirectory).toHaveLength(covered);
    }
  }, 180_000);

  it("is out of reach for everybody who signs in", async () => {
    const [row] = await query(`select r, has_function_privilege(r,'private.member_support_covered_members(uuid)','execute') may
      from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r,'private.member_support_covered_members(uuid)','execute')`);
    expect(row).toBeUndefined();
  });
});
