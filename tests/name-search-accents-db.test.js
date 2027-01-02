// @vitest-environment node
//
// #15981: a search for a person finds the name with or without its accents, in
// both directions, on every server search. Disposable database only; one
// fictional chapter, and everything rolls back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { foldForSearch } from "../src/lib/nameSearch.js";
import { findMigrationName } from "./helpers/migration.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

// What a search of its own looks like once the shared comparison is taken out.
const OWN_COMPARISON = /(?:full_name|first_name|name_key|member_label|sort_name)\b[^;\n]{0,60}\bi?like\b|(?:strpos|position)\s*\([^;\n]*(?:full_name|first_name|name_key|sort_name)\b/iu;
const ownComparison = (source) => source.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n")
  .replace(/private\.fold_for_search\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/gu, "folded")
  // A sort_name made by the shared comparison is one more name for its answer (#16383).
  .replace(/^[\s\S]*$/u, (text) => (/\bfolded\b[^\n]*\bas sort_name\b/u.test(text) && !/full_name\b[^\n]*\bas sort_name\b/u.test(text) ? text.replace(/\bsort_name\b/gu, "folded") : text))
  .split("\n").filter((line) => OWN_COMPARISON.test(line));

live("server searches of a person's name", () => {
  let client;
  const org = randomUUID();
  const chapter = `accents-${org}`;
  const space = randomUUID();
  const wide = randomUUID();
  const staff = {};
  const NAMES = ["Adrián Washington", "Adrian Quill", "Rosa Nuñez", "Beatriz Agüero"];
  const ids = {};

  const owner = async () => {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
  };
  const person = async (name, role = null) => {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@accents.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, name]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing", [org, id]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active') on conflict do nothing", [id, chapter]);
    if (role) {
      const session = randomUUID();
      await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
      await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [id, role, chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [id, role, chapter]);
      staff[role] = { id, session };
    }
    return id;
  };
  const claim = (role) => client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: staff[role].id, role: "authenticated", aal: "aal2", session_id: staff[role].session })]);
  const ask = async (role, statement, args) => {
    await owner();
    await claim(role);
    await client.query("set local role authenticated");
    await client.query("savepoint asked");
    try {
      const { rows } = await client.query(statement, args);
      await client.query("release savepoint asked");
      return { text: JSON.stringify(rows) };
    } catch (error) {
      await client.query("rollback to savepoint asked");
      return { code: error.code, message: error.message };
    } finally {
      await owner();
    }
  };

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "name-search-accents-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '60s'");
    await client.query("insert into public.organizations(id,slug,name) values($1,$2,'Fictional Accents Org')", [org, `accents-${org}`]);
    await client.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Harbor Local',$1,$2,9784)", [chapter, org]);
    for (const name of NAMES) ids[name] = await person(name);
    await person("Fictional Chapter Admin", "admin");
    await person("Fictional Steward", "steward");
    await client.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin') on conflict do nothing", [org, staff.admin.id]);
    // The channel takes its chapter and its owner from whoever makes it.
    await claim("admin");
    await client.query("insert into public.chapter_spaces(id,name,visibility) values($1,'Night shift','private'), ($2,'Whole chapter','chapter')", [space, wide]);
    await owner();
    // The roster office lists nobody while its switch is held.
    await client.query("update public.platform_setting_definitions set release_at = null where key = 'features.member_invitations.roster_office'");
    await client.query("insert into public.member_steward_requests(user_id,lesson_id,status) values($1,'weingarten','requested')", [ids[NAMES[0]]]);
  }, 120_000);

  afterAll(async () => {
    await client?.query("rollback").catch(() => {});
    await client?.end();
  });

  const SEARCHES = [
    ["admin", "admin_search_members", "select public.admin_search_members($1) as v", (typed) => [typed]],
    ["admin", "admin_search_recovery_members", "select public.admin_search_recovery_members($1) as v", (typed) => [typed]],
    ["admin", "get_member_operations_directory", "select public.get_member_operations_directory($1) as v", (typed) => [typed]],
    ["admin", "get_admin_member_directory", "select public.get_admin_member_directory($1) as v", (typed) => [typed]],
    ["admin", "get_chapter_access_workspace", "select public.get_chapter_access_workspace($2,0,0,0,$1) as v", (typed) => [typed, chapter]],
    ["admin", "search_chapter_space_members", "select public.search_chapter_space_members($2,$1) as v", (typed) => [typed, space]],
    ["admin", "search_regional_rep_candidates", "select public.search_regional_rep_candidates($2,$1) as v", (typed) => [typed, org]],
    ["steward", "list_case_member_candidates", "select public.list_case_member_candidates($1,'steward',$2) as v", (typed) => [typed, chapter]],
    ["steward", "search_chapter_seniority_members", "select public.search_chapter_seniority_members($2,$1) as v", (typed) => [typed, chapter]],
    ["admin", "list_channel_mention_candidates", "select public.list_channel_mention_candidates($2,$1) as v", (typed) => [typed, wide]],
    ["admin", "get_chapter_roster_office", "select public.get_chapter_roster_office($2,$1) as v", (typed) => [typed, chapter]],
    ["admin", "get_free_cosmetics", "select public.get_free_cosmetics($2,$1) as v", (typed) => [typed, org]],
    ["admin", "mi1_get_automation_scope_options", "select public.mi1_get_automation_scope_options('task',$2,$1) as v", (typed) => [typed, chapter]],
    ["admin", "list_chapter_finance_members", "select public.list_chapter_finance_members($2,$3,0,$1) as v", (typed) => [typed, org, chapter]],
    ["admin", "search_organization_coordination_members", "select public.search_organization_coordination_members($2,$1) as v", (typed) => [typed, org]],
    ["admin", "search_handoff_members", "select public.search_handoff_members($1) as v", (typed) => [typed]],
  ];

  // Automations offer only people who hold a staff role in the chapter and
  // have their second factor set up.
  const makeStewards = async () => {
    for (const name of NAMES) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [ids[name], chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [ids[name], chapter]);
      await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), ids[name]]);
    }
  };

  it.each(SEARCHES)("as %s, %s finds a name typed either way and shows it as saved", async (role, name, statement, args) => {
    const staffOnly = name === "mi1_get_automation_scope_options";
    if (staffOnly) {
      await client.query("savepoint staff_only");
      await makeStewards();
    }
    for (const typed of ["adrian", "ADRIAN", "Adrián", "ADRIÁN", "adrián".normalize("NFD")]) {
      const answer = await ask(role, statement, args(typed));
      expect(answer.message, typed).toBeUndefined();
      expect(answer.text, typed).toContain("Adrián Washington");
      expect(answer.text, typed).toContain("Adrian Quill");
      expect(answer.text, typed).not.toContain("Rosa Nuñez");
    }
    expect((await ask(role, statement, args("nunez"))).text).toContain("Rosa Nuñez");
    expect((await ask(role, statement, args("aguero"))).text).toContain("Beatriz Agüero");
    if (staffOnly) await client.query("rollback to savepoint staff_only");
  });

  // The Steward's own lists run as the Steward, who needs the comparison too.
  it("finds a member's request on the Steward desk", async () => {
    for (const typed of ["adrian", "ADRIÁN"]) {
      const answer = await ask("steward", "select member_name from public.list_steward_requests('all',$1)", [typed]);
      expect(answer.message).toBeUndefined();
      expect(answer.text).toContain("Adrián Washington");
    }
    expect((await ask("steward", "select member_name from public.list_steward_requests('all','rosa')")).text).toBe("[]");
    for (const list of ["list_steward_forms", "list_steward_conversations"]) {
      expect(await ask("steward", `select count(*)::int as n from public.${list}('all','adrian')`)).toEqual({ text: '[{"n":0}]' });
    }
  });

  it("still asks for enough letters: an accent typed by itself is not one, a Korean syllable is one", async () => {
    for (const typed of ["a", "a\u0301", "\u0301\u0301\u0301", "\uae40", "\uae40".normalize("NFD")]) {
      expect((await ask("admin", "select public.admin_search_members($1)", [typed])).code, JSON.stringify(typed)).toBe("22023");
      expect((await ask("steward", "select public.list_case_member_candidates($1,'steward',$2)", [typed, chapter])).code, JSON.stringify(typed)).toBe("22023");
    }
  });

  it("finds no intake request for an accent typed by itself", async () => {
    const pattern = async (name) => (await client.query("select prosrc from pg_catalog.pg_proc where proname = $1", [name])).rows.map((row) => row.prosrc);
    for (const name of ["list_intake_requests", "export_intake_requests"]) {
      const [source, ...more] = await pattern(name);
      expect(more).toEqual([]);
      expect(source, name).toContain("coalesce(nullif(pg_catalog.btrim(private.fold_for_search(search_text)), ''), search_text)");
    }
    expect((await client.query("select private.fold_for_search('Jos\u00e9') like '%' || coalesce(nullif(private.fold_for_search('\u0301'), ''), '\u0301') || '%' as found")).rows).toEqual([{ found: false }]);
  });

  // An accent alone has nothing left to compare. It used to count as no search
  // and listed everybody (#16383). It answers like a name nobody has.
  const ALONE = [
    ["admin", "get_chapter_access_workspace", "select public.get_chapter_access_workspace($2,0,0,0,$1) as v", (typed) => [typed, chapter]],
    ["admin", "get_free_cosmetics", "select public.get_free_cosmetics($2,$1) as v", (typed) => [typed, org]],
    ["admin", "mi1_get_automation_scope_options", "select public.mi1_get_automation_scope_options('task',$2,$1) as v", (typed) => [typed, chapter]],
    ["admin", "list_chapter_finance_members", "select public.list_chapter_finance_members($2,$3,0,$1) as v", (typed) => [typed, org, chapter]],
    ["admin", "list_legal_hold_conversations", "select * from public.list_legal_hold_conversations($1,0)", (typed) => [typed]],
    ["steward", "list_steward_conversations", "select * from public.list_steward_conversations('all',$1)", (typed) => [typed]],
    ["steward", "list_steward_forms", "select * from public.list_steward_forms('all',$1)", (typed) => [typed]],
    ["steward", "list_steward_requests", "select * from public.list_steward_requests('all',$1)", (typed) => [typed]],
    ["admin", "get_chapter_roster_office", "select public.get_chapter_roster_office($2,$1) as v", (typed) => [typed, chapter]],
    ["admin", "get_member_operations_directory", "select public.get_member_operations_directory($1) as v", (typed) => [typed]],
    ["admin", "list_channel_mention_candidates", "select public.list_channel_mention_candidates($2,$1) as v", (typed) => [typed, wide]],
    ["steward", "search_chapter_seniority_members", "select public.search_chapter_seniority_members($2,$1) as v", (typed) => [typed, chapter]],
  ];
  it.each(ALONE)("as %s, %s finds nobody for an accent typed by itself", async (role, name, statement, args) => {
    await client.query("savepoint alone");
    try {
      // Automations offer only people who hold a staff role.
      if (name === "mi1_get_automation_scope_options") await makeStewards();
      await client.query("insert into public.member_conversations(user_id,title,initials) values($1,'Fictional thread','AW')", [ids[NAMES[0]]]);
      await client.query("insert into public.member_forms(user_id,template_key,template_version,status,answers,organization_id,submitted_at) values($1,'alt_work',1,'submitted','{}',$2,now())", [ids[NAMES[0]], org]);
      const whole = await ask(role, statement, args(""));
      const nobody = await ask(role, statement, args("nobody-has-this"));
      expect([whole.message, nobody.message]).toEqual([undefined, undefined]);
      // A blank search still lists people, so the comparison is worth something.
      expect(whole.text).toContain("Adrián Washington");
      expect(nobody.text).not.toContain("Adrián Washington");
      expect((await ask(role, statement, args("adrian"))).text).toContain("Adrián Washington");
      for (const typed of ["\u0301", "\u0301\u0303", " \u0301", "\u05b8", "\u0301 \u0301", " \u0301  \u0303 "]) {
        const answer = await ask(role, statement, args(typed));
        // The directory asks for two characters, and one accent is one.
        if (name === "get_member_operations_directory" && typed.trim().length < 2) expect(answer.code, JSON.stringify(typed)).toBe("22023");
        else expect(answer, JSON.stringify(typed)).toEqual(nobody);
      }
    } finally {
      await client.query("rollback to savepoint alone");
      await owner();
    }
  });

  it("finds a request by the name without its accent, and none for an accent typed by itself, in both orders", async () => {
    await client.query("savepoint requests");
    try {
      const jose = await person("José Ejemplo");
      const other = await person("Alder Quinn");
      for (const id of [jose, other]) await client.query("insert into public.member_steward_requests(user_id,lesson_id,status) values($1,'weingarten','requested')", [id]);
      for (const sort of ["newest", "oldest"]) {
        const found = async (typed) => {
          const answer = await ask("steward", "select user_id, total_count::int as n from public.list_steward_requests('all',$1,$2)", [typed, sort]);
          expect(answer.message, typed).toBeUndefined();
          return JSON.parse(answer.text);
        };
        expect((await found("")).map((row) => row.user_id)).toEqual(expect.arrayContaining([jose, other]));
        for (const typed of ["Jose", "josé", "Jose\u0301", " JOSÉ "]) expect(await found(typed), typed).toEqual([{ user_id: jose, n: 1 }]);
        for (const accent of ["\u0301", " \u0301 ", "\u0303", "\u0301 \u0301"]) expect(await found(accent), JSON.stringify(accent)).toEqual([]);
      }
    } finally {
      await client.query("rollback to savepoint requests");
      await owner();
    }
  });

  // The rule about a person costs more than the name; asked about everybody it
  // took a second in a chapter of 10,000 (#16381).
  it("asks who may be found only about the people with that name", async () => {
    const { rows } = await client.query("select proname, prosrc from pg_catalog.pg_proc where proname in ('search_coordinator_people_candidates','list_channel_mention_candidates') order by 1");
    expect(rows).toHaveLength(2);
    expect(rows[0].prosrc).toMatch(/and case when needle = ''[^;]*?then private\.channel_member_can_read_space\(p\.id, space\.id\) else false end/);
    // #16383: in name order, until the list is full.
    expect(rows[1].prosrc).toMatch(/and pg_catalog\.strpos\(private\.fold_for_search\(p\.full_name\), needle\) > 0\s+order by p\.full_name, p\.id\s+loop\s+if private\.coordinator_people_target_allowed\(p_list, person\.id\) then/);
  });

  // The name is compared first, the rule after it. A person the rule hides must
  // answer exactly like a name nobody has: no row, no count, no refusal.
  it("answers for a hidden person exactly as for a name nobody has", async () => {
    await client.query("savepoint hidden");
    const elsewhere = `${chapter}-elsewhere`;
    await client.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Inland Local',$1,$2,9785)", [elsewhere, org]);
    const hidden = await person("Íngrid Solano");
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [hidden, elsewhere]);
    await client.query("update public.member_chapter_memberships set chapter_id=$2 where user_id=$1", [hidden, elsewhere]);
    await person("Fictional Coordinator", "coordinator");
    const list = randomUUID();
    await client.query("insert into private.coordinator_people_lists(id,organization_id,chapter_id,name) values($1,$2,$3,'Fictional list')", [list, org, chapter]);

    // She is there and the name finds her for whoever may see her.
    expect((await ask("admin", "select public.admin_search_members('ingrid') as v")).text).toContain("Íngrid Solano");
    const people = "select public.search_coordinator_people_candidates($1,$2) as v";
    expect((await ask("coordinator", people, [list, "adrian"])).text).toContain("Adrián Washington");
    await claim("coordinator");
    const allowed = await client.query("select private.coordinator_people_target_allowed($1,$2) as hidden, private.coordinator_people_target_allowed($1,$3) as shown", [list, hidden, ids[NAMES[0]]]);
    await owner();
    expect(allowed.rows).toEqual([{ hidden: false, shown: true }]);
    for (const typed of ["ingrid", "Íngrid Solano", "SOLANO"]) {
      expect(await ask("coordinator", people, [list, typed]), typed).toEqual(await ask("coordinator", people, [list, "nobody-has-this"]));
    }

    // A private channel offers only its readers, although the chapter has more people with that name.
    const mention = "select public.list_channel_mention_candidates($1,$2) as v";
    expect((await client.query("select private.channel_member_can_read_space($1,$2) as reads", [ids["Rosa Nuñez"], space])).rows).toEqual([{ reads: false }]);
    expect((await ask("admin", mention, [wide, "rosa"])).text).toContain("Rosa Nuñez");
    for (const [where, typed] of [[space, "rosa"], [space, "nunez"], [wide, "ingrid"], [space, "ingrid"]]) {
      expect(await ask("admin", mention, [where, typed]), typed).toEqual(await ask("admin", mention, [where, "nobody-has-this"]));
    }
    await client.query("rollback to savepoint hidden");
    delete staff.coordinator;
  });

  it("folds as the website and the phones do", async () => {
    const texts = [...NAMES, "", "O'Neil-Smith, Jr.", "João Conceição", "HÉLÈNE ÇELIK", "Ana 100% _\\", "Ñandú".normalize("NFD"), "김하늘", "김하늘".normalize("NFD"), "がぎ", "\u0645\u064f\u062d\u064e\u0645\u0651\u064e\u062f", "\u05d3\u05bc\u05b8\u05d5\u05b4\u05d3", "\u0622"];
    const { rows } = await client.query("select t.ordinality, private.fold_for_search(t.value) as folded from unnest($1::text[]) with ordinality t(value,ordinality) order by 1", [texts]);
    expect(rows.map((row) => row.folded)).toEqual(texts.map(foldForSearch));
    expect((await client.query("select private.fold_for_search(null) as folded")).rows).toEqual([{ folded: null }]);
  });

  it("is the only comparison: no server search of a name compares by itself", async () => {
    expect(ownComparison("where p.full_name ilike '%' || needle || '%'")).toHaveLength(1);
    expect(ownComparison("and pg_catalog.strpos(pg_catalog.lower(profile.full_name), needle) > 0")).toHaveLength(1);
    expect(ownComparison("and private.fold_for_search(p.full_name) like '%' || needle || '%'")).toEqual([]);
    // A comparison kept in a column of its own is seen too: get_group_placements had one (#16383).
    const column = (made) => `select ${made} as sort_name from people\nwhere pg_catalog.strpos(found.sort_name, search) > 0`;
    expect(ownComparison(column("pg_catalog.lower(profile.full_name)"))).toHaveLength(1);
    expect(ownComparison(column("pg_catalog.btrim(private.fold_for_search(profile.full_name))"))).toEqual([]);
    const former = readFileSync(new URL(`../supabase/rollback/${findMigrationName("name_searches_accent_typed_alone")}`, import.meta.url), "utf8");
    expect(ownComparison(former.slice(former.indexOf("FUNCTION public.get_group_placements"))).some((line) => line.includes("sort_name"))).toBe(true);
    const { rows } = await client.query(`select n.nspname || '.' || p.proname as name, p.prosrc as source
      from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public','private') and p.prokind = 'f'`);
    expect(rows.length).toBeGreaterThan(1000);
    const own = rows.filter((row) => ownComparison(row.source).length > 0).map((row) => row.name);
    // Tells apart the people a filing names; nobody types into it.
    expect(own.filter((name) => name !== "private.case_intake_candidates")).toEqual([]);
  });
});
