// @vitest-environment node
// #16025: a Steward finds an approved form again. Who may see the line is who may open the official copy.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures, scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

// #15981 lets this list find a name without its accents, so that file comes off first.
const undo = [findMigrationName("name_searches_nothing_left_after_folding"), findMigrationName("name_searches_in_a_very_large_chapter"), findMigrationName("name_searches_accent_typed_alone"), "20261221067170_name_searches_find_accents.sql", "20261221067132_steward_finds_approved_forms.sql"].map((name) =>
  readFileSync(new URL(`../supabase/rollback/${name}`, import.meta.url), "utf8")
    .replace(/^(begin|commit);$/gm, "").replace("notify pgrst, 'reload schema';", "")).join("\n");

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("a Steward finds an approved form again", () => {
  let db, orgs, chapters, units;
  const users = {}, forms = {};
  const q = (statement, args) => db.query(statement, args);
  const claims = (user, role = "authenticated") => q("select set_config('request.jwt.claims',$1,true)",
    [user ? JSON.stringify({ sub: user.id, session_id: user.session, role, aal: "aal2" }) : ""]);
  // One statement as the signed-in person; what it changes stays only when asked.
  async function as(name, statement, args = [], keep = false, role = "authenticated") {
    await q("savepoint call");
    await claims(users[name], role);
    await q(`set local role ${role}`);
    let answer;
    try { answer = { rows: (await q(statement, args)).rows }; } catch (error) { answer = { code: error.code, message: error.message }; keep = false; }
    if (keep) await q("reset role"); else await q("rollback to savepoint call");
    await q("release savepoint call"); await q("reset role"); await claims(null);
    return answer;
  }
  const does = async (name, statement, args) => {
    const answer = await as(name, statement, args, true);
    expect(answer.rows, `${name}: ${answer.message}`).toBeDefined();
    return answer.rows[0]?.v;
  };
  async function person(name, org, open, others = []) {
    const user = users[name] = { id: randomUUID(), session: randomUUID() };
    await q("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await q("insert into public.organization_memberships(organization_id,user_id) values($1,$2)", [orgs[org], user.id]);
    for (const chapter of [open, ...others]) await q("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [user.id, chapters[chapter]]);
    await q("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, chapters[open], `Fictional ${name}`]);
  }
  async function chapterSteward(name, places) {
    for (const [chapter, unit] of places) {
      await q("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2) on conflict do nothing", [users[name].id, chapters[chapter]]);
      await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [users[name].id, chapters[chapter]]);
      await scopeFixtureSteward(db, users[name].id, chapters[chapter], units[unit]);
    }
  }
  const unit = async (name, chapter) => {
    units[name] = (await q("insert into private.chapter_units(organization_id,chapter_id,name) values($1,$2,$3) returning id",
      [orgs.maple, chapters[chapter], `Fictional ${name}`])).rows[0].id;
  };
  const inUnit = (name, unitName, chapter) => q("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [units[unitName], chapters[chapter], users[name].id]);
  // By the calls the apps use: the member fills it in, signs it where it needs that, and sends it; a Steward approves it.
  async function approved(name, member, by, template) {
    const { rows: [{ keys }] } = await q("select private.form_required_keys($1,(select max(version) from public.form_templates where key=$1 and active)) keys", [template]);
    const id = await does(member, "select public.save_form_draft($1,$2,0) v", [template, JSON.stringify(Object.fromEntries((keys ?? []).map(key => [key, "Fictional answer"])))]);
    if (template === "grievance") await does(member, "select public.sign_member_form($1,$2,true) v", [id, JSON.stringify([[{ x: 0, y: 0 }, { x: 10, y: 10 }]])]);
    await does(member, "select public.submit_form($1) v", [id]);
    await does(by, "select public.steward_start_review($1) v", [id]);
    await does(by, "select public.approve_form($1) v", [id]);
    return forms[name] = id;
  }
  const opens = async (name, id) => ({
    first: (await as(name, "select public.can_access_form_filing($1) v", [id])).rows?.[0]?.v === true,
    second: Boolean((await as(name, "select public.get_form_filing_payload($1,$2) v", [id, users[name].id], false, "service_role")).rows?.[0]?.v),
  });

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "steward-approved-forms-proof" });
    await db.connect(); await q("begin");
    const tag = randomUUID().slice(0, 8);
    orgs = { maple: randomUUID(), oak: randomUUID() }; units = {};
    chapters = { cedar: `found-cedar-${tag}`, birch: `found-birch-${tag}`, elm: `found-elm-${tag}` };
    for (const [name, id] of Object.entries(orgs)) await q("insert into public.organizations(id,slug,name,kind) values($1::uuid,$1::text,$2,'union')", [id, `Fictional ${name}`]);
    for (const [name, id] of Object.entries(chapters)) await q("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,9990)", [id, name, orgs[name === "elm" ? "oak" : "maple"]]);
    await unit("cedarUnit", "cedar"); await unit("cedarOther", "cedar"); await unit("birchUnit", "birch"); await unit("birchOther", "birch");
    await person("carried", "maple", "birch");
    await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'steward')", [orgs.maple, users.carried.id]);
    await migrateLegacyStewardFixtures(db);
    await person("member", "maple", "birch"); await inUnit("member", "birchUnit", "birch");
    // Stands in Cedar, is a member of Birch too.
    await person("away", "maple", "cedar", ["birch"]); await inUnit("away", "birchUnit", "birch"); await inUnit("away", "cedarUnit", "cedar");
    await person("unitSteward", "maple", "birch"); await chapterSteward("unitSteward", [["birch", "birchUnit"]]);
    await person("cedarSteward", "maple", "cedar"); await chapterSteward("cedarSteward", [["cedar", "cedarUnit"]]);
    await person("otherUnit", "maple", "birch"); await chapterSteward("otherUnit", [["birch", "birchOther"]]);
    // Two chapters: public.member_roles names Cedar only, public.member_role_chapters both.
    await person("twoChapters", "maple", "cedar", ["birch"]); await chapterSteward("twoChapters", [["cedar", "cedarUnit"], ["birch", "birchUnit"]]);
    // A Steward who is a coordinator of the chapter too: the first check reads a case for them as coordinator.
    await person("both", "maple", "birch"); await chapterSteward("both", [["birch", "birchUnit"]]);
    await q("insert into public.member_roles(user_id,role,chapter_id) values($1,'coordinator',$2)", [users.both.id, chapters.birch]);
    await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2)", [users.both.id, chapters.birch]);
    await person("group", "maple", "cedar", ["birch"]); await chapterSteward("group", [["cedar", "cedarOther"], ["birch", "birchOther"]]);
    await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'steward')", [orgs.maple, users.group.id]);
    await q("insert into private.organization_group_steward_roots(organization_id,user_id,group_id,role) select organization_id,$2,id,'steward' from private.organization_groups where organization_id=$1 and parent_id is null", [orgs.maple, users.group.id]);
    await person("strangerMember", "oak", "elm");
    await person("stranger", "oak", "elm");
    await q("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [users.stranger.id, chapters.elm]);
    await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [users.stranger.id, chapters.elm]);
    await approved("plain", "member", "unitSteward", "service_request");
    await approved("sworn", "member", "unitSteward", "grievance");
    await approved("awayPlain", "away", "cedarSteward", "service_request");
    await approved("awaySworn", "away", "cedarSteward", "grievance");
  }, 60000);
  beforeEach(async () => { await q("savepoint scenario"); });
  afterEach(async () => { await q("rollback to savepoint scenario"); await q("release savepoint scenario"); });
  afterAll(async () => { if (db) { await q("rollback"); await db.end(); } });

  const list = async (name, args = {}) => {
    const answer = await as(name, "select public.list_approved_member_forms($1,$2,$3,$4) v", [args.search ?? null, args.at ?? null, args.id ?? null, args.limit ?? null]);
    return answer.rows ? answer.rows[0].v : answer;
  };
  // Every page, so that a short one is not taken for the end.
  async function all(name, args = {}) {
    const items = []; let next = {}, pages = 0;
    do {
      const page = await list(name, { ...args, at: next.approvedAt, id: next.id });
      expect(page.items, `${name}: ${page.message}`).toBeDefined();
      items.push(...page.items); next = page.next; pages += 1;
    } while (next && pages < 200);
    return items;
  }
  const named = async (name, args) => (await all(name, args)).map(item => Object.keys(forms).find(key => forms[key] === item.id) ?? item.id).sort();
  const everybody = () => Object.keys(users);
  // A state the app reaches by its own ways, written here without them.
  async function without(triggers) {
    await q("set local session_replication_role=replica");
    try { return await triggers(); } finally { await q("set local session_replication_role=origin"); }
  }

  it("opens the copy for the same people by both of its checks", async () => {
    const seen = {};
    for (const name of everybody()) for (const [form, id] of Object.entries(forms)) {
      const { first, second } = await opens(name, id);
      if (first !== second) seen[`${name} ${form}`] = { first, second };
    }
    expect(seen).toEqual({});
  });

  // An access change: every person with every form, asked before this file and after it, in every situation that moves
  // coverage. A copy opens when both checks say yes, so that is what is compared; the second check alone is compared
  // too, though only the server can ask it, and only after the first said yes.
  it("opens nothing that the first check refused before, closes nothing, and opens more for the four named groups only", async () => {
    const ask = async () => {
      const answers = {};
      for (const name of everybody()) for (const [form, id] of Object.entries(forms)) answers[`${name} ${form}`] = await opens(name, id);
      return answers;
    };
    const { rows: [{ id: fictionalCase }] } = await q("insert into public.member_cases(user_id,reference,title,case_type,step,status,chapter_id,organization_id) values($1,$2,'Fictional case','grievance','Step 1','active',$3,$4) returning id",
      [users.member.id, `F-${randomUUID().slice(0, 8)}`, chapters.birch, orgs.maple]);
    const onCase = steward => without(async () => {
      await q("update public.member_forms set case_id=$2 where id=$1", [forms.sworn, fictionalCase]);
      await q("update public.member_cases set steward_user_id=$2 where id=$1", [fictionalCase, steward && users[steward].id]);
    });
    const joinOak = async (...names) => {
      for (const name of names) {
        await q("insert into public.organization_memberships(organization_id,user_id) values($1,$2)", [orgs.oak, users[name].id]);
        await q("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [users[name].id, chapters.elm]);
        await q("update public.member_profiles set chapter_id=$2 where id=$1", [users[name].id, chapters.elm]);
      }
    };
    const situations = {
      "as it stands": async () => {},
      "on a case nobody has": () => onCase(null),
      "on a case of the Steward of two chapters": () => onCase("twoChapters"),
      "on a case of the unit's Steward": () => onCase("unitSteward"),
      "on a case nobody has, in a chapter that opened its cases to Stewards": async () => {
        await onCase(null);
        await q("insert into private.chapter_access_policies(chapter_id,steward_grievances) values($1,true) on conflict(chapter_id) do update set steward_grievances=true", [chapters.birch]);
      },
      "on a restricted case": async () => { await onCase("unitSteward"); await without(() => q("update public.member_cases set is_restricted=true, restriction_reason='Fictional reason', restricted_at=now() where id=$1", [fictionalCase])); },
      "the member has another union open": () => joinOak("member"),
      "the Stewards have another union open": () => joinOak("unitSteward", "twoChapters", "group", "carried", "both"),
      "the member left the chapter": () => q("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [users.member.id]),
      "the Stewards left the chapter": () => q("update public.member_chapter_memberships set status='revoked', revoked_at=now() where chapter_id=$1 and user_id=any($2)", [chapters.birch, ["unitSteward", "twoChapters", "group", "carried", "both"].map(name => users[name].id)]),
    };
    const opened = {}, closed = [], secondOnly = [];
    let pairs = 0;
    for (const [situation, arrange] of Object.entries(situations)) {
      await q("savepoint situation");
      await arrange();
      await q("savepoint former");
      await q(undo);
      const before = await ask();
      await q("rollback to savepoint former");
      const after = await ask();
      for (const [pair, now] of Object.entries(after)) {
        const then = before[pair]; pairs += 1;
        expect(now.first, `${situation}: ${pair}`).toBe(then.first);
        if (now.first && now.second && !then.second) (opened[situation] ??= []).push(pair);
        if (then.first && then.second && !now.second) closed.push(`${situation}: ${pair}`);
        if (!now.first && now.second && !then.second) secondOnly.push(`${situation}: ${pair}`);
      }
      await q("rollback to savepoint situation"); await q("release savepoint situation");
    }
    // Who gains: a Steward carried over for the whole union, one of two chapters, one who covers a group of chapters,
    // and one of a unit whose member stands in another chapter. Each was refused by the second check only.
    const elsewhere = ["unitSteward awayPlain", "both awayPlain"];
    const ordinary = ["carried plain", "carried awayPlain", "carried awaySworn", "twoChapters plain", "group plain", ...elsewhere];
    const every = [...ordinary, "carried sworn", "twoChapters sworn", "group sworn"];
    const expected = {
      "as it stands": every,
      "on a case nobody has": ordinary,
      "on a case of the Steward of two chapters": [...ordinary, "twoChapters sworn"],
      "on a case of the unit's Steward": ordinary,
      "on a case nobody has, in a chapter that opened its cases to Stewards": every,
      "on a restricted case": ordinary,
      "the member has another union open": every,
      "the member left the chapter": ["carried awayPlain", "carried awaySworn", ...elsewhere],
      "the Stewards left the chapter": ["group plain", "group sworn"],
    };
    const sorted = lists => Object.fromEntries(Object.entries(lists).map(([situation, list]) => [situation, list.toSorted()]));
    expect(closed).toEqual([]);
    expect(secondOnly).toEqual([]);
    expect(sorted(opened)).toEqual(sorted(expected));
    expect(pairs).toBe(everybody().length * Object.keys(forms).length * Object.keys(situations).length);
  }, 180000);

  it("lists for each Steward the forms whose copy they can open, and refuses everybody else", async () => {
    const lists = {};
    for (const name of everybody()) {
      const answer = await list(name);
      if (answer.code) { lists[name] = answer.code; continue; }
      const found = await named(name), can = [];
      for (const [form, id] of Object.entries(forms)) { const { first, second } = await opens(name, id); if (first && second) can.push(form); }
      expect(found, name).toEqual(can.sort());
      lists[name] = found;
    }
    expect(lists).toEqual({
      member: "42501", away: "42501", strangerMember: "42501",
      carried: ["awayPlain", "awaySworn", "plain", "sworn"], group: ["awayPlain", "awaySworn", "plain", "sworn"],
      unitSteward: ["awayPlain", "plain", "sworn"], both: ["awayPlain", "plain", "sworn"], twoChapters: ["awayPlain", "awaySworn", "plain", "sworn"],
      cedarSteward: ["awayPlain", "awaySworn"], otherUnit: [], stranger: [],
    });
  });

  it("says the form, the member, the approval and the date of the signature, and nothing the form holds", async () => {
    const items = await all("unitSteward"), line = key => items.find(item => item.id === forms[key]);
    expect(Object.keys(line("sworn")).sort()).toEqual(["approvedAt", "approvedByName", "id", "memberInitials", "memberName", "signedAt", "templateKey", "templateScope", "templateVersion", "userId"]);
    expect(line("sworn")).toMatchObject({ memberName: "Fictional member", approvedByName: "Fictional unitSteward", templateKey: "grievance" });
    expect(Date.parse(line("sworn").signedAt)).not.toBeNaN();
    expect(line("plain").signedAt).toBeNull();
    expect(JSON.stringify(items)).not.toContain("Fictional answer");
  });

  it("keeps a line whose approver is gone, and leaves out a form without an official copy", async () => {
    await without(() => q("update public.member_forms set artifact_approved_by=null where id=$1", [forms.plain]));
    await without(() => q("update public.member_forms set artifact_digest=null where id=$1", [forms.awayPlain]));
    const items = await all("unitSteward");
    expect(items.map(item => item.id).toSorted()).toEqual([forms.plain, forms.sworn].toSorted());
    expect(items.find(item => item.id === forms.plain).approvedByName).toBeNull();
    expect((await opens("unitSteward", forms.awayPlain)).second).toBe(false);
  });

  it("follows the member and the Steward when they leave", async () => {
    await q("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [users.member.id]);
    expect(await named("unitSteward")).toEqual(["awayPlain"]);
    await q("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [users.unitSteward.id, chapters.birch]);
    expect((await list("unitSteward")).code).toBe("42501");
  });

  it("shows a form only in the union it was sent in, the Steward's own form too", async () => {
    await q("insert into public.organization_memberships(organization_id,user_id) values($1,$2),($1,$3)", [orgs.oak, users.member.id, users.unitSteward.id]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$3),($2,$3)", [users.member.id, users.unitSteward.id, chapters.elm]);
    await approved("own", "unitSteward", "carried", "service_request");
    // The member opens the other union: the Steward keeps the lines, the other union's Steward gets none.
    await q("update public.member_profiles set chapter_id=$2 where id=$1", [users.member.id, chapters.elm]);
    expect(await named("unitSteward")).toEqual(["awayPlain", "own", "plain", "sworn"]);
    expect(await named("stranger")).toEqual([]);
    // The Steward opens the other union, where they are a Steward too.
    await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [users.unitSteward.id, chapters.elm]);
    await q("update public.member_profiles set chapter_id=$2 where id=$1", [users.unitSteward.id, chapters.elm]);
    expect(await named("unitSteward")).toEqual([]);
    delete forms.own;
  });

  it("asks for the second factor and a full session", async () => {
    await q("savepoint weak");
    await q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: users.unitSteward.id, session_id: users.unitSteward.session, role: "authenticated", aal: "aal1" })]);
    await q("set local role authenticated");
    await expect(q("select public.list_approved_member_forms()")).rejects.toMatchObject({ code: "42501" });
    await q("rollback to savepoint weak");
    await q("set local role anon");
    await expect(q("select public.list_approved_member_forms()")).rejects.toMatchObject({ code: "42501" });
    await q("rollback to savepoint weak");
  });

  it("follows the case of a form", async () => {
    const { rows: [{ id }] } = await q("insert into public.member_cases(user_id,reference,title,case_type,step,status,chapter_id,organization_id) values($1,$2,'Fictional case','grievance','Step 1','active',$3,$4) returning id",
      [users.member.id, `F-${randomUUID().slice(0, 8)}`, chapters.birch, orgs.maple]);
    await without(() => q("update public.member_forms set case_id=$2 where id=$1", [forms.sworn, id]));
    expect(await named("unitSteward")).toEqual(["awayPlain", "plain"]);
    await q("update public.member_cases set steward_user_id=$2 where id=$1", [id, users.unitSteward.id]);
    expect(await named("unitSteward")).toEqual(["awayPlain", "plain", "sworn"]);
    expect(await opens("unitSteward", forms.sworn)).toEqual({ first: true, second: true });
    expect(await named("twoChapters")).toEqual(["awayPlain", "awaySworn", "plain"]);
  });

  it("finds by the member's name, and takes the signs of a pattern as letters", async () => {
    expect(await named("twoChapters", { search: " fictional AWAY " })).toEqual(["awayPlain", "awaySworn"]);
    // With an accent the name was not saved with (#15981).
    expect(await named("twoChapters", { search: " fictional \u00c1W\u00e0Y " })).toEqual(["awayPlain", "awaySworn"]);
    // An accent typed by itself is a search that finds nobody, not a blank one (#16383).
    expect((await named("twoChapters", { search: " " })).length).toBeGreaterThan(1);
    for (const search of ["\u0301", "\u0301 \u0301"]) expect(await named("twoChapters", { search }), JSON.stringify(search)).toEqual([]);
    expect(await named("twoChapters", { search: "%" })).toEqual([]);
    expect(await named("twoChapters", { search: "_" })).toEqual([]);
    expect((await list("twoChapters", { search: "x".repeat(101) })).code).toBe("22023");
    expect((await list("twoChapters", { id: forms.plain })).code).toBe("22023");
  });

  // Rows as an approval leaves them. Their digests are made up, which only the copy itself would notice.
  const many = (count, owners, at) => q(`insert into public.member_forms(user_id,template_key,template_version,status,answers,submitted_at,organization_id,reviewed_at,content_digest,artifact_digest,artifact_approved_at,artifact_approved_by)
    select ($1::uuid[])[1+(n%cardinality($1::uuid[]))],'service_request',1,'approved','{}',now(),$2,now(),repeat('a',64),repeat('b',64),${at},$3 from generate_series(1,$4::int) n returning id`,
  [owners, orgs.maple, users.unitSteward.id, count]);

  it("pages through every line once, also when many were approved in the same instant", async () => {
    const { rows } = await many(120, [users.member.id], "now()-interval '1 day'");
    const first = await list("unitSteward");
    expect(first.items).toHaveLength(50);
    const found = (await all("unitSteward")).map(item => item.id);
    expect(new Set(found).size).toBe(found.length);
    expect(found.toSorted()).toEqual([...rows.map(row => row.id), forms.plain, forms.sworn, forms.awayPlain].toSorted());
    expect((await all("unitSteward", { limit: 7 })).map(item => item.id)).toEqual(found);
    expect((await list("unitSteward", { limit: 5000 })).items).toHaveLength(50);
  });

  it("answers within a second among 8,000 members", async () => {
    const ids = Array.from({ length: 8000 }, () => randomUUID());
    await q("set local session_replication_role=replica");
    await q("insert into auth.users(id,email) select id, id||'@example.invalid' from unnest($1::uuid[]) id", [ids]);
    await q("insert into public.member_profiles(id,full_name,initials,chapter_id) select id,'Fictional crowd '||n,'FC',$2 from unnest($1::uuid[]) with ordinality c(id,n) on conflict(id) do update set chapter_id=excluded.chapter_id", [ids, chapters.birch]);
    await q("insert into public.organization_memberships(organization_id,user_id) select $2,id from unnest($1::uuid[]) id on conflict do nothing", [ids, orgs.maple]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id) select id,$2 from unnest($1::uuid[]) id on conflict do nothing", [ids, chapters.birch]);
    // Half of them in the Steward's unit.
    await q("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) select $2,$3,id from unnest($1::uuid[]) id", [ids.slice(0, 4000), units.birchUnit, chapters.birch]);
    await many(12000, ids, "now()-n*interval '1 minute'");
    await q("set local session_replication_role=origin");
    // Without statistics for a table it filled a moment ago, PostgreSQL compares every member with every other one.
    for (const table of ["public.member_forms", "public.member_profiles", "public.organization_memberships", "public.member_chapter_memberships", "private.chapter_unit_members"]) await q(`analyze ${table}`);
    const times = {};
    for (const [what, name, args] of [["unit", "unitSteward", {}], ["whole", "carried", {}], ["search", "unitSteward", { search: "crowd 3999" }], ["none", "otherUnit", {}], ["nothing found", "carried", { search: "nobody" }]]) {
      for (let turn = 0; turn < 3; turn += 1) {
        const began = performance.now(), page = await list(name, args);
        expect(page.items, `${what}: ${page.message}`).toBeDefined();
        (times[what] ??= []).push(Math.round(performance.now() - began));
      }
    }
    console.info("Approved forms, 8,000 members, ms", JSON.stringify(times));
    expect(Math.max(...Object.values(times).map(turns => Math.min(...turns)))).toBeLessThan(1000);
  }, 180000);
});
