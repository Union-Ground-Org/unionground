// @vitest-environment node
//
// Every function a signed-in app may call, called with the numbers of somebody
// else's things: a case, a task, a form, a conversation, a person, a chapter.
// A person who holds every office in another union must get back nothing of
// this union's rows and must change none of them, and a member of the same
// chapter without an office only what the chapter shares. The numbers come
// from one made-up row in every table, so a new function is asked as well. Not
// every function gets through with made-up numbers: how many do is the first case.
//
// A refusal says little when the call would not have worked for anybody. So
// each function is first called by the people the things belong to, if need be
// with the row in another state ("closed", archived), until one of them gets
// through; the others then meet it in that same state.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { OFFICES, plantedRows } from "./helpers/planted-rows.mjs";
import { live, protectionProof } from "./helpers/protection-proof.mjs";

// The same for every union.
const PUBLIC = ["member_rights_lessons", "platform_setting_definitions", "union_orgs"];
// What a union publishes to all its chapters: its own words, pay scales, contract, forms, units, kit, first steps, and the partners it lists.
const UNION = [
  "get_group_time_zones shows private.chapter_units", "get_organization_form_document shows private.organization_form_documents", "get_organization_local_profile shows private.chapter_units",
  "list_chapter_units shows private.chapter_units", "list_organization_form_documents shows private.organization_form_documents",
  "get_my_kit_slot_settings shows private.organization_kit_slot_defaults", "get_organization_learning_period shows private.organization_learning_periods",
  "get_member_onboarding_guide shows organization_onboarding_steps", "get_member_organization_configuration shows organization_label_overrides", "get_member_support_workspace shows organization_onboarding_steps",
  "get_organization_coordination_extensions shows organization_network_directory_profiles", "list_contract_clauses shows contract_clauses", "list_pay_scale_grades shows pay_scale_grades",
];
// For a steward of another chapter of the union: which routes its automations may take.
const STEWARD = ["mi1_get_automation_routing_rules shows organization_automation_routing_rules"];
// What the members of one chapter share: polls, answered questions, the task board, the seniority list and its bids, and who is who.
const CHAPTER = [
  "cast_channel_poll_vote shows chapter_channel_poll_options,chapter_channel_polls", "ensure_chapter_default_workstream shows chapter_workstreams", "get_channel_poll_tally shows chapter_channel_poll_options,chapter_channel_polls",
  "list_member_chapter_bid_window_bids shows private.chapter_bid_entries", "list_member_chapter_bid_windows shows private.chapter_bid_windows", "list_member_chapter_seniority shows private.chapter_seniority_entries",
  "toggle_member_qa_vote shows member_qa_questions,member_qa_replies", "toggle_member_qa_vote UPDATE member_qa_questions", "get_member_organization_structure shows organization_relationships,organization_chart_nodes",
  "get_member_qa_question shows member_qa_questions,member_qa_replies", "get_pulse_meeting_poll shows chapter_channel_poll_options,chapter_channel_polls", "list_chapter_task_dependencies shows chapter_task_dependencies,chapter_tasks",
];
(live ? describe : describe.skip)("every callable database function, asked about somebody else's things", () => {
  let functions;
  let own;
  let known;
  const home = new Map();
  const people = {};
  const proof = protectionProof("stranger-call-sweep-proof", async ({ q }) => {
    const planted = plantedRows(proof);
    const here = await proof.organization({ chapters: 2 });
    const there = await proof.organization();
    people.member = await proof.person(here);
    // The same person with every office, for what only the named steward or author may do.
    people.officer = people.member;
    people.fellow = await proof.person(here);
    const offices = { role: "steward", organizationRole: "admin" };
    people.insider = await proof.person(here, offices);
    people.neighbour = await proof.person(here, { chapter: here.chapters[1], role: "steward" });
    people.stranger = await proof.person(there, offices);
    // Belongs to both unions and has the offices in the other one: an office there must not count here.
    people.guest = await proof.person(there, offices);
    await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [here.id, people.guest.id]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [people.guest.id, here.chapters[0]]);
    for (const [who, place] of [["insider", here], ["stranger", there], ["guest", there]]) for (const role of ["coordinator", "advisor", "vp"]) await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [place.id, people[who].id, role]);
    functions = await q(`select p.proname as name, quote_ident(p.proname) as quoted, p.prosrc as source, p.pronargdefaults as given, coalesce(p.proargnames, '{}') as names,
        array(select format_type(type, null) from unnest(p.proargtypes) with ordinality as argument(type, place) order by place) as types,
        array(select (select e.enumlabel::text from pg_enum e where e.enumtypid = type order by e.enumsortorder limit 1) from unnest(p.proargtypes) with ordinality as argument(type, place) order by place) as labels
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype and has_function_privilege('authenticated', p.oid, 'execute')
        and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') order by 1`);
    const hidden = functions.flatMap(({ source, names }) => names.map((name) => tableOf(source, name))).filter((name) => name?.includes("."));
    // And what belongs to a union as a whole. A hidden row about a person could shut that person out.
    const unions = new Set((await q("select 'private.' || c.relname as name from pg_class c where c.relnamespace = 'private'::regnamespace and c.relkind = 'r' and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'organization_id') and not exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname ~ '(user|member|owner|caller|actor|steward)(_user)?_id$' and not a.attisdropped)")).map(({ name }) => name));
    hidden.push(...functions.flatMap(({ source }) => written(source)).filter((name) => unions.has(name)));
    const tables = await planted.open({ also: [...new Set(hidden)] });
    // Every feature is on, also one that is held back for later.
    await q("update public.platform_setting_definitions set release_at = null, default_value = 'true', organization_editable = true where value_kind = 'boolean' and key like 'features.%'");
    await q(`insert into public.organization_setting_values(organization_id,setting_key,value) select o, key, 'true' from public.platform_setting_definitions, unnest($1::uuid[]) o where value_kind = 'boolean' and key like 'features.%' on conflict do nothing`, [[here.id, there.id]]);
    own = (await planted.plant("own", people.member, here, { without: OFFICES })).rows;
    // The sweep expects a past question. A generic UTC date can be this
    // chapter's current Monday, when the question belongs on the shared list.
    [own.member_weekly_questions] = await q(`update public.member_weekly_questions
      set week_start = date_trunc('week', private.chapter_local_day(chapter_id)::timestamp)::date - 7
      where id = $1 returning *, ctid::text as at`, [own.member_weekly_questions.id]);
    const marks = (names) => names.flatMap((name) => Object.values(own[name] ?? {})).filter((one) => typeof one === "string" && /^own-\d+$|^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(one));
    known = new Set(marks(Object.keys(own)));
    for (const one of marks(PUBLIC)) known.delete(one);
    for (const [name, row] of Object.entries(own)) for (const one of Object.values(row ?? {})) if (known.has(one) && !home.has(one)) home.set(one, name);
    // Every change of a planted row, and every row that names this member or carries this union's number, is written down.
    await q("create table public.sweep_changes(name text, theirs boolean)");
    await q("create table public.sweep_planted as select unnest($1::text[]) as id", [Object.values(own).map((row) => row?.id).filter((id) => typeof id === "string")]);
    await q(`create function public.sweep_note() returns trigger language plpgsql security definer set search_path = '' as $note$
      declare texts text := concat(case when tg_op <> 'INSERT' then to_jsonb(old)::text end, case when tg_op <> 'DELETE' then to_jsonb(new)::text end);
        theirs boolean := texts ~ '${people.member.id}' or (tg_op <> 'INSERT' and exists (select 1 from public.sweep_planted where id = to_jsonb(old) ->> 'id'));
      begin
        if theirs or texts ~ '${here.id}|${here.chapters[0]}' then insert into public.sweep_changes values (tg_op || ' ' || tg_table_name, theirs); end if;
        return null;
      end $note$`);
    for (const { name } of tables) await q(`create trigger sweep_note after insert or update or delete on ${name.includes(".") ? name : `public.${name}`} for each row execute function public.sweep_note()`);
    for (const entry of functions) entry.values = entry.types.map((type, index) => value(entry, entry.names[index] ?? "", type, entry.labels[index], index >= entry.types.length - entry.given));
  });

  // The table whose number the function itself compares this parameter with, as in "from public.member_cases c ... c.id = p_case_id".
  function tableOf(source, parameter) {
    const places = [...source.matchAll(/\b(?:from|join|update|into)\s+(?:public\.|(?=private\.))((?:private\.)?\w+)(?:\s+(?:as\s+)?(\w+))?/gi)];
    for (const found of source.matchAll(new RegExp(`(?:\\b(\\w+)\\.)?\\bid\\s*=\\s*${parameter}\\b`, "g"))) {
      const place = found[1] ? places.find((one) => one[2] === found[1] || one[1] === found[1]) : places.filter((one) => one.index < found.index).at(-1);
      if (place) return place[1];
    }
    return null;
  }

  // The tables a function changes or empties itself.
  const written = (source) => [...source.matchAll(/\b(?:update|delete from)\s+(?:public\.|(?=private\.))((?:private\.)?\w+)/gi)].map(([, name]) => name);

  // The number a parameter asks for: the union, the chapter, the member, or the planted row of the table that the name and the function's own text point at.
  function value({ source, names }, parameter, type, label, spare) {
    // What it is compared with in the row itself, as in "v_row.status <> p_expected_status": then the row's own value fits.
    const main = [...names.map((name) => tableOf(source, name)), ...written(source)].filter((name) => own[name]);
    for (const [, column] of source.matchAll(new RegExp(`\\b\\w+\\.(\\w+)\\s*(?:=|<>|is (?:not )?distinct from)\\s*${parameter}\\b`, "g"))) {
      const table = column === "id" || type.endsWith("[]") ? null : main.find((name) => own[name][column] !== undefined && own[name][column] !== null);
      if (table) return own[table][column];
    }
    const stem = parameter.replace(/^p_|_ids?$|^_/g, "").replace(/^(target|source|parent|expected)_/, "");
    const list = type.endsWith("[]");
    const wrap = (one) => (list && one !== null ? [one] : one);
    if (/cursor|before|after|since|until/.test(parameter)) return spare ? undefined : null;
    if (type.startsWith("uuid")) {
      if (/organization|^org$/.test(stem)) return wrap(own.organizations.id);
      if (/user|member$|person|recipient|assignee|steward|coordinator|author|owner|actor|subject|profile/.test(stem)) return wrap(people.member.id);
      const named = tableOf(source, parameter);
      if (own[named]?.id) return wrap(own[named].id);
      if (/idempotency|request_id|operation|token/.test(parameter)) return wrap(randomUUID());
      const fits = Object.keys(own).filter((name) => own[name]?.id && new RegExp(`(^|_)${stem.split("_").at(-1).replace(/y$/, "(y|ie)")}(e?s)?$`).test(name));
      const best = [...fits.filter((name) => source.includes(name)), ...Object.keys(own).filter((name) => own[name]?.id && new RegExp(`\\b${name}\\b`).test(source)), ...fits];
      return wrap(own[best[0]]?.id ?? randomUUID());
    }
    // Some tables number their rows with text.
    const row = /^text/.test(type) ? own[tableOf(source, parameter)] : null;
    if (row?.id) return wrap(row.id);
    if (/chapter/.test(stem) && /^(text|character)/.test(type)) return wrap(people.member.chapter);
    if (spare) return undefined;
    if (/hat$|^role$/.test(stem)) return "admin";
    if (list) return [];
    if (label) return label;
    // A word the function itself compares this parameter with, so that a call gets past "invalid status".
    if (/^(text|character|citext|name)/.test(type)) return source.match(new RegExp(`\\b${parameter}\\b[^;']{0,60}?(?:in|any|=|<>)\\s*\\(?\\s*(?:array\\s*\\[)?\\s*'([^']+)'`))?.[1] ?? "some words";
    if (/^jsonb?$/.test(type)) return new RegExp(`typeof\\(\\s*(?:coalesce\\()?${parameter}\\b[^)]*\\)*\\s*<>\\s*'array'`).test(source) ? "[]" : "{}";
    if (/^(timestamp|date)/.test(type)) return new Date().toISOString();
    if (/^time/.test(type)) return "09:00";
    if (/^(smallint|integer|bigint|numeric|real|double)/.test(type)) return 1;
    if (type === "boolean") return true;
    return null;
  }

  // The states a function may want its row in: every word its text compares a column of that row with, and "archived", "closed" and the like.
  function states({ source, names }) {
    const out = [[]];
    for (const table of new Set([...names.map((name) => tableOf(source, name)), ...written(source)])) {
      const row = own[table];
      if (!row) continue;
      const set = (column, sql) => `update ${table.includes(".") ? table : `public.${table}`} set "${column}" = ${sql} where ctid = '${row.at}'`;
      const words = [...source.matchAll(/\b(\w+)\s*(?:=|<>|is (?:not )?distinct from|(?:not )?in)\s*\(?\s*'([a-z_]+)'/g)].filter(([, column]) => column in row && typeof row[column] === "string").map(([, column, word]) => set(column, `'${word}'`));
      const times = [...source.matchAll(/\b(\w+_at) is (?:not )?null/g)].filter(([, column]) => column in row).map(([, column]) => set(column, row[column] ? "null" : "now()"));
      const [some, more] = [[...new Set(words)].slice(0, 5), [...new Set(times)].slice(0, 3)];
      // Two steps would need the row's new place, so those go in one.
      out.push(...some.map((one) => [one]), ...more.map((one) => [one]), ...some.slice(0, 2).flatMap((one) => more.map((two) => [one.replace(" where ", `, ${two.match(/set (.*) where/)[1]} where `)])));
    }
    return out.slice(0, 12);
  }

  // One call: what it showed of the planted rows beyond the numbers it was given, and what it changed.
  async function call(who, { quoted, names, types, values, state = [] }, signedIn = (person) => person) {
    const used = values.map((one, index) => ({ one, name: names[index], type: types[index] })).filter(({ one, name }) => one !== undefined && name);
    await proof.q("savepoint sweep");
    try { for (const step of state) await proof.q(step); } catch { await proof.q("rollback to savepoint sweep; release savepoint sweep"); return { shown: "", changed: [], code: "state" }; }
    if (who === "officer") for (const role of ["steward", "coordinator", "advisor", "admin", "vp"]) await proof.q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [people.member.organization.id, people.member.id, role]);
    await proof.q("delete from public.sweep_changes");
    const answer = await proof.as(signedIn(people[who]), `select * from public.${quoted}(${used.map(({ name, type }, index) => `"${name}" => $${index + 1}::${type}`).join(",")})`, used.map(({ one }) => one));
    if (/^5[348]|^57/.test(answer.code ?? "")) throw new Error(`${quoted}: ${answer.code} ${answer.message}`); // the database itself gave up, which is no refusal
    const text = answer.code ? "" : JSON.stringify(answer.rows);
    const shown = (text.match(/own-\d+|[0-9a-f]{8}-[0-9a-f-]{27}/g) ?? []).filter((one) => known.has(one) && !values.flat().includes(one) && one !== people.member.id && one !== people.member.organization.id);
    const changed = answer.code ? [] : (await proof.q("select distinct name from public.sweep_changes where theirs or $1", [["stranger", "guest"].includes(who)])).map(({ name }) => name);
    await proof.q("rollback to savepoint sweep; release savepoint sweep");
    return { shown: [...new Set(shown.map((one) => home.get(one)))].join(","), changed, code: answer.code, message: answer.message };
  }
  async function sweep(who) {
    await reachAll();
    const out = [];
    for (const entry of functions) {
      const { shown, changed } = await call(who, entry);
      if (shown) out.push(`${entry.name} shows ${shown}`);
      if (changed.length) out.push(`${entry.name} ${changed.join(", ")}`);
    }
    return out;
  }
  // The first of the people it belongs to, and the first state of the row, with which a function answers.
  async function reach(entry) {
    for (const state of states(entry)) for (const who of ["insider", "officer", "member"]) {
      const { shown, changed } = await call(who, { ...entry, state });
      if (shown || changed.length) { Object.assign(entry, { state, by: who }); return true; }
    }
    return false;
  }
  let reached;
  const reachAll = async () => {
    if (reached !== undefined) return reached;
    reached = 0;
    for (const entry of functions) if (await reach(entry)) reached += 1;
    return reached;
  };

  const same = (got, wanted) => {
    const names = [...new Set(got)].sort();
    const listed = [...wanted].sort();
    expect(names, `unexpected: ${names.filter((one) => !listed.includes(one)).join("; ") || "none"}; missing: ${listed.filter((one) => !names.includes(one)).join("; ") || "none"}`).toEqual(listed);
  };

  it("answers the people they belong to, so the silence below means something", async () => {
    expect(functions.length).toBeGreaterThan(1300);
    expect(await reachAll()).toBeGreaterThan(470);
  }, 400_000);

  // The same person, with the same numbers, for whom the function has just worked.
  const restrictedSessions = [
    ["before the second step", (person) => proof.halfWay(person)],
    ["after the session was ended", (person) => ({ ...person, session: "00000000-0000-4000-8000-000000000000" })],
  ];
  it.each(restrictedSessions)("shows and changes nothing for the very person it worked for, %s", async (_when, signedIn) => {
    await reachAll();
    const out = [];
    for (const entry of functions.filter(({ by }) => by)) {
      const { shown, changed } = await call(entry.by, entry, signedIn);
      if (shown) out.push(`${entry.name} shows ${shown}`);
      if (changed.length) out.push(`${entry.name} ${changed.join(", ")}`);
    }
    same(out, []);
  }, 300_000);

  it("shows and changes nothing for a person with every office in another union", async () => {
    same(await sweep("stranger"), []);
  }, 500_000);

  it("does not take an office in one union for an office in another", async () => {
    // Which of its own chapters stands first is its own choice.
    same(await sweep("guest"), ["set_my_chapter_pin UPDATE member_chapter_memberships"]);
  }, 500_000);

  it("shows a steward of another chapter what the whole union shares, and changes nothing", async () => {
    same(await sweep("neighbour"), [...UNION, ...STEWARD]);
  }, 500_000);

  it("shows a member of the same chapter this week's question but not last week's", async () => {
    const list = functions.find(({ name }) => name === "list_weekly_questions");
    expect(await call("fellow", list)).toMatchObject({ shown: "", changed: [], code: undefined });
    // Move just this question into the publishing window for this case.
    await proof.q("update public.member_weekly_questions set week_start = week_start + 7 where id = $1", [own.member_weekly_questions.id]);
    expect(await call("fellow", list)).toMatchObject({ shown: "member_weekly_questions", changed: [], code: undefined });
    for (const [, signedIn] of restrictedSessions) {
      expect(await call("member", list, signedIn)).toMatchObject({ shown: "", changed: [] });
    }
    for (const who of ["neighbour", "stranger", "guest"]) {
      expect(await call(who, list)).toMatchObject({ shown: "", changed: [] });
    }
  });

  it("shows a member of the same chapter what the chapter shares, and changes nothing", async () => {
    same(await sweep("fellow"), [...UNION, ...CHAPTER]);
  }, 500_000);
});
