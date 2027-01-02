// @vitest-environment node
//
// Who may read and change which row, table by table, as the database's own row
// rules decide it. Every table in the database gets one made-up row that
// belongs to another union, one that belongs to a fellow member of the same
// chapter and one that is the member's own, each with its parents. Then a
// member and a person with every office try to read, change, delete, add and
// give away each of them. A new table is covered the day it is added.
//
// Tables that may show a stranger's row are named below with the reason. A
// table that stands there without need fails too, so the lists stay true.
import { afterEach, describe, expect, it } from "vitest";
import { OFFICES, plantedRows } from "./helpers/planted-rows.mjs";
import { live, protectionProof } from "./helpers/protection-proof.mjs";

// Public reference data: laws, maps, officials, the union directory and the
// lessons on rights. No union's or person's own row. The local offices and
// officials a union enters are shared on purpose (their column `shared`); who
// entered them stands in columns nobody may read.
const PUBLIC = [
  "civic_bills", "civic_district_aliases", "civic_districts", "civic_local_jurisdictions", "civic_local_officials", "civic_official_votes", "civic_officials", "civic_places", "civic_roll_calls",
  "member_rights_lessons", "union_orgs",
];
// What the members of one chapter share: its spaces, its task board, its published records, and what
// their union publishes to them (pay scales, case types, whom to call). Also the chapter's own events, its own link to
// the union directory, and the blank form templates of its union (nobody's filled-in form). That chapter staff may also read
// the confirmed link of another union's chapter is not settled by this list: the planted link is only a request.
const SHARED = [
  "chapter_channel_poll_options", "chapter_channel_polls", "chapter_connection_readiness", "chapter_records", "chapter_space_controls", "chapter_space_members", "chapter_spaces",
  "chapter_task_activity", "chapter_task_assignments", "chapter_task_attachments", "chapter_task_comments", "chapter_task_dependencies", "chapter_task_subtasks",
  "chapter_task_template_details", "chapter_tasks", "chapter_thread_posts", "chapter_threads", "chapter_union_org_bindings", "chapter_workstreams", "chapters", "contract_clauses",
  "form_templates", "member_events", "organization_case_types", "organization_hr_directory", "organization_onboarding_steps", "organization_pulse_prompts", "organizations", "pay_scale_grades", "pay_scale_steps",
];

// What every chapter of a union may read: the other chapters' names, and what the union publishes to all, its blank form templates among it.
const UNION = ["chapters", "contract_clauses", "form_templates", "organization_case_types", "organizations", "pay_scale_grades", "pay_scale_steps"];

// Rules that reach further than they let anything be written. The columns that would take the row over are not granted.
// Known and on the follow-up list: a Steward's rule for changing a channel names their chapter only for the new row.
const HALF = ["change chapter_threads, but for its new value"];

// A second rule that always applies names the chapter or the union again, so one rule that is too wide does not open these.
const NARROWED = ["member_cases", "member_guide_messages", "member_guide_threads"];
// The same for reading: what a task, a form or an automation belongs to is asked again.
const READ_NARROWED = [...NARROWED, "chapter_tasks", "member_forms", "organization_automation_definitions", "organization_automation_effects", "organization_automation_runs"].sort();

// What a member's own row may point at although another row of that kind stands beside it: a public lesson, and a space of their own chapter.
const MIXED = ["member", "staff"].flatMap((who) => [
  `${who} chapter_space_members.space_id fellow`,
  ...["member_rights_progress", "member_steward_requests"].flatMap((name) => ["foreign", "neighbour", "fellow"].map((world) => `${who} ${name}.lesson_id ${world}`)),
]);

// Here the rule leaves the value open and the missing grant is the only lock: nobody may add such a row directly.
const OWN_KIND = ["member_cases.organization_id foreign", "member_cases.chapter_id foreign", "member_cases.chapter_id neighbour", "member_conversations.organization_id foreign", "member_saved_views.organization_id foreign",
  "member_steward_requests.organization_id foreign"];
const STAFF_KIND = ["casework_bargaining_workspaces.organization_id foreign", "casework_management_people.organization_id foreign", "casework_retaliation_patterns.organization_id foreign",
  "casework_retaliation_patterns.chapter_id foreign", "casework_retaliation_patterns.chapter_id neighbour"];
const GRANT_ONLY = [...OWN_KIND.map((one) => `member ${one}`), ...[...STAFF_KIND, ...OWN_KIND].map((one) => `staff ${one}`)];

(live ? describe : describe.skip)("the row rules of every table", () => {
  let tables;
  let planted;
  const people = {};
  const worlds = {};
  const proof = protectionProof("row-rules-sweep-proof", async ({ q }) => {
    planted = plantedRows(proof);
    const here = await proof.organization({ chapters: 2 });
    const there = await proof.organization();
    people.member = await proof.person(here);
    people.fellow = await proof.person(here);
    people.neighbour = await proof.person(here, { chapter: here.chapters[1] });
    people.stranger = await proof.person(there);
    people.staff = await proof.person(here, { role: "steward", organizationRole: "admin" });
    people.steward = await proof.person(here, { role: "steward" });
    for (const role of ["coordinator", "advisor", "vp"]) await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [here.id, people.staff.id, role]);
    tables = await planted.open();
    // How the caller can ask for one row: by its place (ctid) in the table. That asks for the right to read the whole table, so
    // where they may read only some columns, the row is known by what stands in those.
    await q(`create function public.row_rules_known(p_name text, p_place text, p_columns text[]) returns text language plpgsql security definer as $known$
      declare known text[] := '{}'; one text; value text;
      begin
        foreach one in array p_columns loop
          execute format('select %I::text from public.%s where ctid = %L::tid', one, p_name, p_place) into value;
          known := known || format('%I::text is not distinct from %L', one, value);
        end loop;
        return array_to_string(known, ' and ');
      end $known$`);
    await q(`create function public.row_rules_where(p_name text, p_place text) returns text language plpgsql as $where$
      declare place regclass := format('public.%s', p_name)::regclass; readable text[];
      begin
        select array_agg(attname::text order by attnum) into readable from pg_attribute
          where attrelid = place and attnum > 0 and not attisdropped and has_column_privilege(place, attnum, 'select');
        if readable is null or has_table_privilege(place, 'select') then return format('ctid = %L::tid', p_place); end if;
        return public.row_rules_known(p_name, p_place, readable);
      end $where$`);
    // One question for many tables: which of these rows does the caller see? A table the caller may not touch at all counts as unseen.
    await q(`create function public.row_rules_probe(p_names text[], p_places text[]) returns text[] language plpgsql as $probe$
      declare found text[] := '{}'; hit boolean;
      begin
        for n in 1 .. cardinality(p_names) loop
          begin execute format('select exists (select 1 from public.%s where %s)', p_names[n], public.row_rules_where(p_names[n], p_places[n])) into hit;
          exception when insufficient_privilege then hit := false; end;
          if hit then found := found || p_names[n]; end if;
        end loop;
        return found;
      end $probe$`);
    await q("grant execute on function public.row_rules_known(text, text, text[]), public.row_rules_where(text, text), public.row_rules_probe(text[], text[]) to anon, authenticated");
    worlds.foreign = await planted.plant("foreign", people.stranger, there);
    worlds.fellow = await planted.plant("fellow", people.fellow, here);
    worlds.neighbour = await planted.plant("neighbour", people.neighbour, here);
    // The member stays without an office, or the rules would let them see more.
    worlds.own = await planted.plant("own", people.member, here, { without: OFFICES });
    // Rows for a whole union name no chapter, so nothing but the union itself keeps them apart.
    worlds.union = await planted.plant("union", people.stranger, there, { chapterless: true });
  });

  const rowsOf = (world) => tables.map((table) => ({ ...table, row: worlds[world].rows[table.name] })).filter(({ row }) => row);
  async function seen(who, world) {
    const rows = rowsOf(world);
    const answer = await proof.as(who, "select public.row_rules_probe($1, $2)", [rows.map(({ name }) => name), rows.map(({ row }) => row.at)]);
    expect(answer).not.toHaveProperty("code");
    return answer.value;
  }
  // Names the tables when it fails, not only how many there are.
  const same = (names, wanted) => expect(names, `unexpected: ${beyond(names, wanted).join(" ") || "none"}; missing: ${beyond(wanted, names).join(" ") || "none"}`).toEqual(wanted);
  const beyond = (names, ...allowed) => names.filter((name) => !allowed.flat().includes(name));

  // Missing are the tables with one row for a whole union, which the first world took.
  it("have a row of each person in nearly every table", () => {
    expect(tables.length).toBeGreaterThan(340);
    for (const world of ["foreign", "fellow", "own"]) expect(worlds[world].failed.length, `${world}: ${worlds[world].failed}`).toBeLessThan(20);
  });

  it("show another union's row to nobody, whatever office they hold", async () => {
    same(await seen(people.member, "foreign"), PUBLIC);
    same(await seen(people.staff, "foreign"), PUBLIC);
    // The same rows are there for the person they belong to.
    expect(beyond(await seen(people.stranger, "foreign"), PUBLIC, SHARED).length).toBeGreaterThan(50);
  }, 60_000);

  it("show a member of the same chapter only what the chapter shares", async () => {
    same(await seen(people.member, "fellow"), [...PUBLIC, ...SHARED].sort());
    expect(beyond(await seen(people.member, "own"), PUBLIC, SHARED).length).toBeGreaterThan(50);
  }, 60_000);

  it("show a chapter's rows to no other chapter of the union, nor to its stewards", async () => {
    same(beyond(await seen(people.member, "neighbour"), PUBLIC), UNION);
    same(beyond(await seen(people.steward, "neighbour"), PUBLIC), UNION);
    // The person who runs the whole union does see them.
    expect(beyond(await seen(people.staff, "neighbour"), PUBLIC, UNION).length).toBeGreaterThan(40);
  }, 60_000);

  it("show what a whole union shares to that union only", async () => {
    for (const who of ["member", "steward", "staff"]) same(beyond(await seen(people[who], "union"), PUBLIC), []);
    expect(beyond(await seen(people.stranger, "union"), PUBLIC).length).toBeGreaterThan(50);
  }, 60_000);

  it("show nothing of a person to a sign-in that stopped halfway, or to nobody", async () => {
    same(beyond(await seen(proof.halfWay(people.member), "own"), PUBLIC), []);
    same(beyond(await seen(proof.halfWay(people.staff), "fellow"), PUBLIC), []);
    same(beyond(await seen("anon", "own"), PUBLIC), []);
  }, 60_000);

  // The grants on a table are a second lock in front of most row rules. For these cases they stand open, so the rules are asked alone.
  let opened = false;
  afterEach(() => { opened = false; });
  async function openGrants() {
    await proof.q("grant insert, update, delete on all tables in schema public to authenticated");
    await proof.q("grant usage on all sequences in schema public to authenticated"); // some tables number their rows
    opened = true;
  }

  // Change it, delete it, or add another one like it. Returns what got past the rules.
  // The change names no row, because a change that asks for its row first also
  // has to pass the rule for reading; whether the row was hit is looked up after.
  // Another row the caller may reach can stop such a change halfway: a key may
  // stand only once, and their own row may not go elsewhere. Then the row is
  // asked about again, alone in its table.
  async function touched(who, world) {
    const did = [];
    const hit = async (name, { at }) => !(await proof.q(`select 1 from public.${name} where ctid = '${at}'`)).length;
    for (const { name, columns, row, removes: granted } of rowsOf(world)) {
      const removes = opened || granted;
      const plain = ({ name: column, type }) => (/^jsonb?$/.test(type) ? JSON.stringify(row[column]) : row[column]);
      const open = columns.filter(({ change, made }) => !made && (opened || change));
      const free = open.find(({ name: column, type, single }) => !single && type !== "uuid" && !/chapter|_id$|_by$/.test(column)) ?? open[0];
      const given = columns.filter(({ name: column, write, made }) => (opened || write) && !made && column !== "id" && row[column] !== null);
      if (!free && !removes && !given.length) continue;
      await proof.q("savepoint touch");
      for (const [verb, may, text, values] of [["change", free, `update public.${name} set "${free?.name}" = $1`, free && [plain(free)]], ["delete", removes, `delete from public.${name}`, []]]) {
        if (!may) continue;
        let { code, message } = await proof.as(who, text, values);
        if (code) {
          // Without the references that other schemas keep to these rows.
          await proof.q(`set local session_replication_role = replica; delete from public.${name} where ctid <> '${row.at}'; set local session_replication_role = origin`);
          ({ code, message } = await proof.as(who, text, values));
        }
        // Reached, and stopped only by what may stand there afterwards: with another value the row could be taken over.
        if (/^new row violates row-level security/.test(message ?? "")) did.push(`${verb} ${name}, but for its new value`);
        // Only a refusal is a refusal: any other error leaves the question open.
        if (await hit(name, row) || ![undefined, "42501"].includes(code)) did.push(`${verb} ${name}${code ? ` ${code}` : ""}`);
        await proof.q("rollback to savepoint touch");
      }
      if (given.length) {
        // Any answer but a refusal means that the row rules let it through.
        const { code } = await proof.as(who, `insert into public.${name}(${given.map((one) => `"${one.name}"`).join(",")}) values(${given.map((_, index) => `$${index + 1}`).join(",")})`, given.map(plain));
        if (code !== "42501") did.push(`add ${name}`);
      }
      await proof.q("rollback to savepoint touch; release savepoint touch");
    }
    return did;
  }

  it.each([["member", "foreign"], ["staff", "foreign"], ["staff", "union"], ["member", "fellow"], ["member", "neighbour"], ["steward", "neighbour"]])("let a %s change, delete or add no %s row", async (who, world) => {
    await openGrants();
    same((await touched(people[who], world)).filter((one) => who === "member" || !HALF.includes(one)), []);
  }, 200_000);

  it("let a member do so with rows of their own", async () => {
    await openGrants();
    expect((await touched(people.member, "own")).length).toBeGreaterThan(10);
  }, 200_000);

  it("would name every table whose rule lets everybody reach the rows, whatever may stand there afterwards", async () => {
    await openGrants();
    const asked = rowsOf("foreign").map(({ name }) => name);
    for (const name of asked) await proof.q(`create policy sweep_half_open on public.${name} for update using (true) with check (false)`);
    const did = new Set((await touched(people.member, "foreign")).map((one) => one.replace(/,.*/, "").split(" ").slice(0, 2).join(" ")));
    same(asked.filter((name) => !did.has(`change ${name}`)), NARROWED);
  }, 200_000);

  // The question above is only worth something if a rule that is too wide shows.
  it("would name every table whose rules let everybody in", async () => {
    await openGrants();
    const asked = rowsOf("foreign").map(({ name }) => name);
    for (const name of asked) await proof.q(`create policy sweep_wide_open on public.${name} using (true) with check (true)`);
    const did = new Set((await touched(people.member, "foreign")).map((one) => one.replace(/,.*/, "").split(" ").slice(0, 2).join(" ")));
    for (const verb of ["change", "delete", "add"]) same(asked.filter((name) => !did.has(`${verb} ${name}`)), NARROWED);
  }, 200_000);

  // The same for reading, also where only some columns of a table may be read.
  it("would see every readable table whose rules let everybody in", async () => {
    const asked = rowsOf("foreign").map(({ name }) => name);
    const readable = async (right) => (await proof.q(`select name from unnest($1::text[]) name where ${right}('authenticated', format('public.%s', name), 'select')`, [asked])).map(({ name }) => name);
    const some = await readable("has_any_column_privilege");
    expect(beyond(some, await readable("has_table_privilege")).length).toBeGreaterThan(5);
    for (const name of asked) await proof.q(`create policy sweep_wide_open on public.${name} using (true)`);
    same(beyond(some, await seen(people.member, "foreign")).sort(), READ_NARROWED);
  }, 60_000);

  // One value of an own row exchanged for somebody else's: which of these rows still come in?
  async function mixed(columnsAsked) {
    const got = new Set();
    let tried = 0;
    for (const who of ["member", "staff"]) for (const { name, columns, row } of rowsOf("own")) {
      const given = columns.filter(({ name: column, write, made }) => (opened || write) && !made && column !== "id" && row[column] !== null);
      if (!given.length) continue;
      const add = async (values) => {
        await proof.q("savepoint mixed");
        const { code } = await proof.as(people[who], `insert into public.${name}(${given.map((one) => `"${one.name}"`).join(",")}) values(${given.map((_, index) => `$${index + 1}`).join(",")})`, values);
        await proof.q("rollback to savepoint mixed; release savepoint mixed");
        return code !== "42501";
      };
      const mine = given.map(({ name: column, type }) => (row[column] === people.member.id ? people[who].id : /^jsonb?$/.test(type) ? JSON.stringify(row[column]) : row[column]));
      if (!await add(mine)) continue;
      for (const world of ["foreign", "neighbour", "fellow"]) {
        const theirs = worlds[world].rows[name];
        for (const [index, { name: column, type }] of given.entries()) {
          // Only what points at a person, a union, a chapter or another row.
          if (!theirs || theirs[column] === null || theirs[column] === row[column] || !columnsAsked(column, type)) continue;
          tried += 1;
          if (await add(mine.map((value, at) => (at === index ? theirs[column] : value)))) got.add(`${who} ${name}.${column} ${world}`);
        }
      }
    }
    return { got: [...got], tried };
  }

  it("let nobody add a row of theirs to another person's or union's thing", async () => {
    const { got, tried } = await mixed((column, type) => type === "uuid" || /_id$/.test(column));
    expect(tried).toBeGreaterThan(20);
    same(got, MIXED);
  }, 60_000);

  it("let nobody write in another person's name, or into another chapter or union, also where only the grant stands in front", async () => {
    await openGrants();
    const { got, tried } = await mixed((column) => /^(created_by|author_id|user_id|owner_user_id|member_user_id|requester_id|reporter_id|rated_by|chapter_id|organization_id|org_id)$/.test(column));
    expect(tried).toBeGreaterThan(100);
    same(got, GRANT_ONLY);
  }, 200_000);

  it("let nobody give a row to another person, chapter or union", async () => {
    const stranger = people.stranger;
    const other = { [people.member.id]: stranger.id, [people.fellow.id]: stranger.id, [people.member.organization.id]: stranger.organization.id, [people.member.chapter]: stranger.chapter };
    const sweep = async (asked) => {
      const given = new Set();
      let tried = 0;
      for (const who of ["member", "staff"]) for (const world of ["own", "fellow"]) for (const { name, columns, row } of rowsOf(world)) for (const { name: column, change } of columns) {
        if (!asked(`${name}.${column}`, change) || !other[row[column]]) continue;
        tried += 1;
        await proof.q("savepoint give");
        const { value: where } = await proof.as(people[who], "select public.row_rules_where($1, $2)", [name, row.at]);
        if ((await proof.as(people[who], `update public.${name} set "${column}" = $1 where ${where} returning 1`, [other[row[column]]])).rows?.length) given.add(`${who} ${name}.${column}`);
        await proof.q("rollback to savepoint give; release savepoint give");
      }
      return { given: [...given], tried };
    };
    const { given, tried } = await sweep((_, change) => change);
    expect(tried).toBeGreaterThan(15);
    same(given, []);
    // The sweep does find such a column: with the right #16080 took away, an admin names anybody as the one who handled a request.
    await proof.q("grant update (handled_by) on public.chapter_governance_requests to authenticated");
    same((await sweep((name) => name === "chapter_governance_requests.handled_by")).given, ["staff chapter_governance_requests.handled_by"]);
  }, 60_000);
});
