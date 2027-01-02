// @vitest-environment node
// #15944: a thread, a request, a submitted form and a contact note belong to one
// union, and that union decides which Stewards read and answer them, whichever
// union or chapter the member has open.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
// Twice: with the union recorded on every item, and without it, when the member's memberships on its date decide.
for (const field of ["recorded", "empty"]) live(`Steward items follow their own union on an owned disposable database, union ${field}`, () => {
  let db;
  const tag = randomUUID().slice(0, 8);
  // Maple has two chapters, Oak one. The member belongs to all three.
  const unions = { maple: randomUUID(), oak: randomUUID() };
  const chapters = { cedar: `item-cedar-${tag}`, birch: `item-birch-${tag}`, elm: `item-elm-${tag}` };
  const home = { cedar: "maple", birch: "maple", elm: "oak" };
  const users = {}, items = {}, units = {};
  // Recorded: one member of both unions made both. Empty: two members of both unions, one who was first in Maple alone
  // and one who was first in Oak alone; each made theirs in that time.
  const owners = field === "recorded" ? { mapleItems: "member", oakItems: "member" } : { mapleItems: "member", oakItems: "second" };
  const claimed = user => `select set_config('request.jwt.claims','${user ? JSON.stringify({ sub: user.id, session_id: user.session, role: "authenticated", aal: "aal2" }) : ""}',true)`;
  const claims = user => db.query(claimed(user));
  // The sweep makes thousands of calls, so what stands around one call goes in one round trip each way.
  async function attempt(name, sql, args = [], keep = false) {
    let kept = false;
    await db.query(`savepoint door; ${claimed(users[name])}; set local role authenticated`);
    try {
      const { rows } = await db.query(sql, args);
      kept = keep;
      return { rows };
    } catch (error) {
      return { code: error.code, message: error.message, detail: error.detail };
    } finally {
      await db.query(`${kept ? "reset role" : "rollback to savepoint door"}; release savepoint door; reset role; ${claimed(null)}`);
    }
  }
  const does = async (name, sql, args) => {
    const result = await attempt(name, sql, args, true);
    expect(result.rows, `${name}: ${result.message}`).toBeDefined();
    return result.rows;
  };
  const scalar = async (name, sql, args) => (await does(name, sql, args))[0].v;
  async function join(name, chapter) {
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing", [unions[home[chapter]], users[name].id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users[name].id, chapters[chapter]]);
  }
  async function visit(name, chapter) {
    if (name === "member" && users.second) await visit("second", chapter);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [users[name].id, chapters[chapter]]);
    await db.query("update public.member_chapter_memberships set last_selected_at=clock_timestamp() where user_id=$1 and chapter_id=$2", [users[name].id, chapters[chapter]]);
  }
  async function person(name, chapter, role) {
    const user = users[name] = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await join(name, chapter); await visit(name, chapter);
    await db.query("update public.member_profiles set full_name=$2 where id=$1", [user.id, `Fictional ${name === "second" ? "member" : name}`]);
    if (role) {
      await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [user.id, role, chapters[chapter]]);
      await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [user.id, role, chapters[chapter]]);
    }
  }
  async function limitTo(name, chapter, unit) {
    await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'steward',$3)", [users[name].id, chapters[chapter], units[unit]]);
  }
  // What the member makes while one chapter is open, by the calls the apps use.
  async function itemsIn(name, chapter) {
    const owner = owners[name], member = users[owner].id, made = items[name] = { union: home[chapter], owner };
    await visit(owner, chapter);
    const words = `Fictional words of ${name}`, answers = JSON.stringify({ summary: words });
    made.thread = (await scalar(owner, "select public.start_member_conversation($1) v", [words])).conversationId;
    made.message = (await db.query("select id from public.member_messages where conversation_id=$1", [made.thread])).rows[0].id;
    made.request = (await scalar(owner, "select public.request_member_steward(null) v")).id;
    const { rows: [{ keys }] } = await db.query("select private.form_required_keys('service_request',1) keys");
    made.form = await scalar(owner, "select public.save_form_draft('service_request',$1,0) v", [JSON.stringify(Object.fromEntries(keys.map(key => [key, words])))]);
    made.file = randomUUID(); made.stored = `${member}/${made.form}/${made.file}/proof.pdf`;
    await db.query("insert into public.member_form_files(id,form_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at) values($1,$2,$3,'proof.pdf','application/pdf',10,$4,now())", [made.file, made.form, made.stored, member]);
    await db.query("update public.member_forms set status='submitted',submitted_at=now(),organization_id=$2 where id=$1", [made.form, unions[made.union]]);
    // The sworn form and the approved filing need a drawn signature; these rows stand for them.
    made.sworn = (await db.query("insert into public.member_forms(user_id,template_key,template_version,status,answers,submitted_at,organization_id) values($1,'grievance',1,'submitted',$3,now(),$2) returning id", [member, unions[made.union], answers])).rows[0].id;
    made.approved = (await db.query("insert into public.member_forms(user_id,template_key,template_version,status,answers,submitted_at,organization_id) values($1,'service_request',1,'approved',$3,now(),$2) returning id", [member, unions[made.union], answers])).rows[0].id;
    made.note = (await db.query("insert into public.member_contact_notes(conversation_id,member_user_id,chapter_id,author_id,note) values($1,$2,$3,$4,$5) returning id", [made.thread, member, chapters[chapter], users[`${chapter}Steward`].id, words])).rows[0].id;
  }
  const rows = made => [["member_conversations", made.thread], ["member_steward_requests", made.request], ["member_forms", made.form], ["member_forms", made.sworn], ["member_forms", made.approved]];
  async function forget(made, when) {
    for (const [table, id] of rows(made)) await db.query(`update public.${table} set organization_id=null,created_at=${when}${table === "member_forms" ? `,submitted_at=${when}` : ""} where id=$1`, [id]);
  }
  const since = (name, union, when) => db.query(`update public.organization_memberships set created_at=${when} where user_id=$1 and organization_id=$2`, [users[name].id, unions[union]]);

  const holds = (result, id) => Boolean(result.rows && JSON.stringify(result.rows).includes(id));
  const done = result => Boolean(result.rows);
  const named = (result, id) => Boolean(result.rows?.some(row => row.id === id && row.member_name === "Fictional member"));
  // Every way a Steward has to one item. Open: the call answers with it or changes it.
  const doors = {
    "read the thread": async (who, i) => holds(await attempt(who, "select id from public.member_conversations where id=$1", [i.thread]), i.thread),
    "read its messages": async (who, i) => holds(await attempt(who, "select id from public.member_messages where conversation_id=$1", [i.thread]), i.message),
    "page its messages": async (who, i) => holds(await attempt(who, "select id from public.list_steward_thread_messages($1)", [i.thread]), i.message),
    "find it in the inbox, with the name": async (who, i) => named(await attempt(who, "select id, member_name from public.list_steward_conversations()"), i.thread),
    "find it by the name": async (who, i) => named(await attempt(who, "select id, member_name from public.list_steward_conversations('all','fictional member')"), i.thread),
    "reply": async (who, i) => done(await attempt(who, "select public.send_steward_reply($1,'Fictional answer') v", [i.thread])),
    "answer one message": async (who, i) => done(await attempt(who, "select public.reply_to_member_message('private',$1,'Fictional answer') v", [i.message])),
    "schedule a reply": async (who, i) => done(await attempt(who, "select public.schedule_member_message($1,'Fictional answer',now()+interval '1 day') v", [i.thread])),
    "save the message for later": async (who, i) => done(await attempt(who, "select public.toggle_member_saved_message('private',$1) v", [i.message])),
    "list the notes": async (who, i) => holds(await attempt(who, "select public.list_member_contact_notes($1) v", [i.thread]), i.note),
    "write a note": async (who, i) => done(await attempt(who, "select public.create_member_contact_note($1,'Fictional note') v", [i.thread])),
    "make a task from it": async (who, i) => done(await attempt(who, "select public.create_chapter_task_from_source('message',$1) v", [i.message])),
    "see its hold": async (who, i) => holds(await attempt(who, "select conversation_id from public.get_member_conversation_legal_holds(array[$1::uuid])", [i.thread]), i.thread),
    "share into it": async (who, i) => holds(await attempt(who, "select public.list_item_share_conversations(null,'steward') v"), i.thread),
    "read the request": async (who, i) => holds(await attempt(who, "select id from public.member_steward_requests where id=$1", [i.request]), i.request),
    "list the request, with the name": async (who, i) => named(await attempt(who, "select id, member_name from public.list_steward_requests()"), i.request),
    "acknowledge the request": async (who, i) => done(await attempt(who, "select public.triage_steward_request($1,'acknowledge') v", [i.request])),
    "close the request": async (who, i) => done(await attempt(who, "select public.triage_steward_request($1,'close') v", [i.request])),
    "read the form": async (who, i) => holds(await attempt(who, "select id from public.member_forms where id=$1", [i.form]), i.form),
    "read the sworn form": async (who, i) => holds(await attempt(who, "select id from public.member_forms where id=$1", [i.sworn]), i.sworn),
    "list the form, with the name": async (who, i) => named(await attempt(who, "select id, member_name from public.list_steward_forms()"), i.form),
    "list the sworn form": async (who, i) => named(await attempt(who, "select id, member_name from public.list_steward_forms()"), i.sworn),
    "find the form to share": async (who, i) => holds(await attempt(who, "select public.list_conversation_named_items('','form') v"), i.form),
    "read its status": async (who, i) => done(await attempt(who, "select public.get_form_filing_status($1) v", [i.form])),
    "read the status of the sworn form": async (who, i) => done(await attempt(who, "select public.get_form_filing_status($1) v", [i.sworn])),
    "read its file": async (who, i) => holds(await attempt(who, "select id from public.member_form_files where id=$1", [i.file]), i.file),
    "open its stored file": async (who, i) => (await attempt(who, "select private.can_read_member_form_object('member-form-files',$1) v", [i.stored])).rows?.[0]?.v === true,
    "start the review": async (who, i) => done(await attempt(who, "select public.steward_start_review($1) v", [i.form])),
    "send the form back": async (who, i) => done(await attempt(who, "select public.return_form($1,'Fictional reason') v", [i.form])),
    "send the sworn form back": async (who, i) => done(await attempt(who, "select public.return_form($1,'Fictional reason') v", [i.sworn])),
    "download the filing": async (who, i) => (await attempt(who, "select public.can_access_form_filing($1) v", [i.approved])).rows?.[0]?.v === true,
  };
  const every = Object.keys(doors);
  const openDoors = async (who, name) => {
    const open = [];
    for (const [door, tried] of Object.entries(doors)) if (await tried(who, items[name])) open.push(door);
    return open;
  };
  // The whole surface, not the list above: every table and view a signed-in person may read, and every function they
  // may call whose arguments can be filled with this item. An answer names the item when it holds its words, or an id
  // of it that was not passed in.
  const MARK = { conversation: ["thread"], thread: ["thread"], place: ["thread"], message: ["message"], source: ["message"], request: ["request"],
    form: ["form", "sworn", "approved"], file: ["file"], note: ["note"], user: ["member"], member: ["member"], owner: ["member"], target: ["member", "message"], id: ["thread", "message", "request", "form", "sworn", "note"] };
  const guess = (arg, type, made) => {
    if (type === "uuid" || type === "uuid[]") {
      const [, keys] = Object.entries(MARK).find(([kind]) => arg.includes(kind)) ?? [null, []];
      const ids = keys.length ? keys.map(key => key === "member" ? users[made.owner].id : made[key]) : [randomUUID()];
      return type === "uuid" ? ids : ids.map(id => [id]);
    }
    if (arg.includes("kind")) return ["private", "message", "form"];
    if (/hat|role/.test(arg)) return ["steward"];
    if (type === "text") return ["Fictional"];
    if (type === "integer" || type === "bigint") return [20];
    if (type === "boolean") return [true];
    if (type === "jsonb") return ["{}"];
    if (/time|date/.test(type)) return ["2026-12-31"];
    return null;
  };
  async function sweep(who, name) {
    const made = items[name], found = [], words = `Fictional words of ${name}`;
    const ids = ["thread", "message", "request", "form", "sworn", "approved", "file", "note"].map(key => made[key]);
    const { rows: relations } = await db.query(`select c.relname name, (select string_agg(format('%I',a.attname),',') from pg_attribute a
      where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped and has_column_privilege('authenticated',c.oid,a.attnum,'select')) columns
      from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v','m','p')
        and has_any_column_privilege('authenticated',c.oid,'select') order by 1`);
    for (const relation of relations) {
      const result = await attempt(who, `select 1 from (select ${relation.columns} from public.${relation.name}) r where strpos(r::text,$1)>0 or r::text ~ $2 limit 1`, [words, ids.join("|")]);
      if (result.rows?.length) found.push(`table ${relation.name}`);
    }
    const { rows: functions } = await db.query(`select p.oid::regprocedure::text sig, p.proname name, p.proretset many,
      coalesce((select jsonb_agg(jsonb_build_object('name',a.name,'type',a.type::regtype::text) order by a.at)
        from unnest(p.proargnames[1:p.pronargs],p.proargtypes::oid[]) with ordinality a(name,type,at) where a.at<=p.pronargs-p.pronargdefaults),'[]') args
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f'
        and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'execute') order by 1`);
    let called = 0;
    for (const fn of functions) {
      const values = fn.args.map(({ name: arg, type }) => guess(arg, type, made));
      if (values.includes(null)) continue;
      const turns = Math.max(1, ...values.map(options => options.length));
      for (let turn = 0; turn < turns; turn += 1) {
        const given = values.map(options => options[turn % options.length]), passed = JSON.stringify(given);
        const call = `public.${fn.name}(${fn.args.map(({ name: arg, type }, at) => `${arg} => $${at + 1}::${type}`).join(",")})`;
        called += 1;
        const answer = JSON.stringify((await attempt(who, fn.many ? `select * from ${call}` : `select ${call} v`, given)).rows ?? null);
        if (answer.includes(words) || ids.some(id => answer.includes(id) && !passed.includes(id))) { found.push(`function ${fn.sig}`); break; }
      }
    }
    return { found, called, relations: relations.length };
  }
  const counts = async who => {
    const badge = (await does(who, "select public.get_steward_badge_counts() v"))[0].v;
    const desk = (await does(who, "select * from public.get_steward_desk_kpis()"))[0];
    return { requests: badge.openRequests, forms: badge.formsInbox, deskRequests: Number(desk.open_requests), awaiting: Number(desk.awaiting_reply) };
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "steward-items-own-union-proof" });
    await db.connect(); await db.query("begin");
    for (const [name, id] of Object.entries(unions)) await db.query("insert into public.organizations(id,slug,name,kind) values($1::uuid,$1::text,$2,'union')", [id, `Fictional ${name} Union`]);
    for (const [name, id] of Object.entries(chapters)) {
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,9990)", [id, name, unions[home[name]]]);
      await db.query("insert into public.chapter_workstreams(chapter_id,name) values($1,'General') on conflict do nothing", [id]);
    }
    await person("member", "cedar");
    if (field === "empty") await person("second", "elm");
    for (const chapter of ["cedar", "birch", "elm"]) for (const [title, role] of [["Steward", "steward"], ["Coordinator", "coordinator"], ["Advisor", "advisor"], ["Admin", "admin"], ["President", "vp"]]) {
      await person(`${chapter}${title}`, chapter, role);
    }
    for (const [unit, chapter] of [["cedarUnit", "cedar"], ["cedarOther", "cedar"], ["elmUnit", "elm"]]) {
      units[unit] = randomUUID();
      await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,$4)", [units[unit], unions[home[chapter]], chapters[chapter], `Fictional ${unit}`]);
    }
    for (const [name, chapter, unit] of [["cedarUnitSteward", "cedar", "cedarUnit"], ["cedarOtherSteward", "cedar", "cedarOther"], ["elmUnitSteward", "elm", "elmUnit"]]) {
      await person(name, chapter, "steward"); await limitTo(name, chapter, unit);
    }
    const inUnit = (name, unit, chapter) => db.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [units[unit], chapters[chapter], users[name].id]);
    await inUnit("member", "cedarUnit", "cedar");
    if (field === "recorded") await itemsIn("mapleItems", "cedar");
    else { await inUnit("second", "elmUnit", "elm"); await itemsIn("mapleItems", "cedar"); await itemsIn("oakItems", "elm"); await join("second", "cedar"); await inUnit("second", "cedarUnit", "cedar"); }
    await join("member", "elm"); await inUnit("member", "elmUnit", "elm");
    if (field === "recorded") await itemsIn("oakItems", "elm");
    else {
      for (const [name, first, later] of [["member", "maple", "oak"], ["second", "oak", "maple"]]) { await since(name, first, "now()-interval '100 days'"); await since(name, later, "now()-interval '10 days'"); }
      for (const made of Object.values(items)) await forget(made, "now()-interval '50 days'");
    }
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await db.query("release savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  for (const open of ["cedar", "elm"]) {
    it(`gives each union's Stewards their own items and no other while the member has ${home[open]} open`, async () => {
      await visit("member", open);
      for (const who of ["cedarSteward", "cedarUnitSteward"]) {
        expect(await openDoors(who, "mapleItems"), who).toEqual(every);
        expect(await openDoors(who, "oakItems"), who).toEqual([]);
      }
      for (const who of ["elmSteward", "elmUnitSteward"]) {
        expect(await openDoors(who, "oakItems"), who).toEqual(every);
        expect(await openDoors(who, "mapleItems"), who).toEqual([]);
      }
      for (const who of ["cedarSteward", "cedarUnitSteward", "elmSteward", "elmUnitSteward"]) {
        expect(await counts(who), who).toEqual({ requests: 1, forms: 2, deskRequests: 1, awaiting: 1 });
      }
    }, 120000);

    it(`keeps the limits of a unit, another chapter and every other role while the member has ${home[open]} open`, async () => {
      await visit("member", open);
      for (const who of ["cedarOtherSteward", "birchSteward"]) for (const name of ["mapleItems", "oakItems"]) expect(await openDoors(who, name), `${who}, ${name}`).toEqual([]);
      for (const chapter of ["cedar", "birch", "elm"]) for (const title of ["Coordinator", "Advisor", "Admin", "President"]) for (const name of ["mapleItems", "oakItems"]) {
        // An Admin sees that a hold can be placed on a thread of their own union, never the thread.
        const own = title === "Admin" && home[chapter] === items[name].union ? ["see its hold"] : [];
        expect(await openDoors(`${chapter}${title}`, name), `${chapter}${title}, ${name}`).toEqual(own);
      }
    }, 120000);

    it(`leaves the member everything while they have ${home[open]} open`, async () => {
      await visit("member", open);
      for (const made of Object.values(items)) {
        for (const [table, id] of [["member_conversations", made.thread], ["member_messages", made.message], ["member_steward_requests", made.request], ["member_forms", made.form], ["member_forms", made.sworn], ["member_forms", made.approved], ["member_form_files", made.file]]) {
          expect(await does(made.owner, `select id from public.${table} where id=$1`, [id]), table).toEqual([{ id }]);
        }
        expect(await scalar(made.owner, "select public.can_access_form_filing($1) v", [made.approved])).toBe(true);
        await does(made.owner, "select public.send_member_message($1,'Fictional word') v", [made.thread]);
      }
    });
  }

  it("names an item to nobody of the other union, over every readable table and every function that takes one", async () => {
    for (const [open, name, titles] of [["elm", "mapleItems", ["Steward", "UnitSteward", "Coordinator", "Advisor", "Admin", "President"]], ...(field === "empty" ? [["cedar", "oakItems", ["Steward"]]] : [])]) {
      await visit("member", open);
      for (const title of field === "empty" ? titles : ["Steward"]) {
        const { found, called, relations } = await sweep(`${open}${title}`, name);
        expect(found, `${open}${title}, ${name}`).toEqual([]);
        expect(called).toBeGreaterThan(200); expect(relations).toBeGreaterThan(100);
      }
    }
  }, 300000);

  it("gives what a member active in both unions sends now to the one they have open, and never to both", async () => {
    const { rows: [{ keys }] } = await db.query("select private.form_required_keys('service_request',1) keys");
    for (const [open, own, other] of [["cedar", "cedarSteward", "elmSteward"], ["elm", "elmSteward", "cedarSteward"]]) {
      await visit("member", open);
      const request = (await scalar("member", "select public.request_member_steward(null) v")).id;
      const form = await scalar("member", "select public.save_form_draft('service_request',$1,0) v", [JSON.stringify(Object.fromEntries(keys.map(key => [key, "Fictional"])))]);
      await does("member", "select public.submit_form($1) v", [form]);
      for (const now of ["cedar", "elm"]) {
        await visit("member", now);
        for (const [table, id] of [["member_steward_requests", request], ["member_forms", form]]) {
          const reads = async who => holds(await attempt(who, `select id from public.${table} where id=$1`, [id]), id);
          expect([await reads(own), await reads(other), await reads("member")], `${table} made in ${open}, ${now} open`).toEqual([true, false, true]);
        }
      }
    }
  });

  if (field === "recorded") it("records the union of a request, a thread and a form as they are made, and never takes it from the client", async () => {
    for (const made of Object.values(items)) {
      for (const [table, id] of [["member_conversations", made.thread], ["member_steward_requests", made.request]]) {
        expect((await db.query(`select organization_id v from public.${table} where id=$1`, [id])).rows[0].v).toBe(unions[made.union]);
      }
    }
    const refused = await attempt("member", "insert into public.member_steward_requests(user_id,organization_id) values($1,$2)", [users.member.id, unions.maple]);
    expect(refused.code).toBe("42501");
    // A draft has no union until it is sent: begun in Maple, sent in Oak, it is Oak's. Sent back, it stays there.
    await visit("member", "cedar");
    const { rows: [{ keys }] } = await db.query("select private.form_required_keys('service_request',1) keys");
    const form = await scalar("member", "select public.save_form_draft('service_request',$1,0) v", [JSON.stringify(Object.fromEntries(keys.map(key => [key, "Fictional"])))]);
    const union = async () => (await db.query("select organization_id v from public.member_forms where id=$1", [form])).rows[0].v;
    expect(await union()).toBe(null);
    await visit("member", "elm");
    await does("member", "select public.submit_form($1) v", [form]);
    expect(await union()).toBe(unions.oak);
    await does("elmSteward", "select public.return_form($1,'Fictional reason') v", [form]);
    await visit("member", "cedar");
    await does("member", "select public.submit_form($1) v", [form]);
    expect(await union()).toBe(unions.oak);
    expect(holds(await attempt("elmSteward", "select id from public.member_forms where id=$1", [form]), form)).toBe(true);
    expect(holds(await attempt("cedarSteward", "select id from public.member_forms where id=$1", [form]), form)).toBe(false);
  });

  if (field === "recorded") it("lets the member's memberships decide, and a recorded union only narrow", async () => {
    await since("member", "maple", "now()-interval '100 days'"); await since("member", "oak", "now()-interval '10 days'");
    const made = items.mapleItems;
    const readers = async note => { for (const open of ["cedar", "elm"]) { await visit("member", open); expect([await openDoors("cedarSteward", "mapleItems"), await openDoors("elmSteward", "mapleItems")], `${note}, ${open}`).toEqual(expected); } };
    let expected = [every, []];
    // Older than every recorded membership: the first union.
    await forget(made, "now()-interval '200 days'"); await readers("older than all");
    // From the time in both, without a recorded union: it cannot be shown. The union joined later gets nothing, the
    // first keeps the access it had, which is while the member has it open, and the member keeps it.
    await forget(made, "now()-interval '5 days'");
    for (const [open, own] of [["cedar", every], ["elm", []]]) {
      await visit("member", open);
      expect([await openDoors("cedarSteward", "mapleItems"), await openDoors("elmSteward", "mapleItems")], `in both, ${open}`).toEqual([own, []]);
    }
    expected = [[], []];
    expect(await does("member", "select id from public.member_conversations where id=$1", [made.thread])).toEqual([{ id: made.thread }]);
    // A recorded union the member did not belong to on the date opens nothing.
    await forget(made, "now()-interval '50 days'");
    for (const [table, id] of rows(made)) await db.query(`update public.${table} set organization_id=$2 where id=$1`, [id, unions.oak]);
    await readers("recorded elsewhere");
  }, 120000);

  it("leaves a change of chapter inside one union as it was", async () => {
    await join("member", "birch");
    // Whole-chapter coverage carried over from before units; only the migration of that time may write such a row.
    await person("cedarCarriedSteward", "cedar", "steward");
    await db.query("set local session_replication_role=replica");
    await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id,legacy_chapter_coverage) values($1,$2,'steward',$3,true)", [users.cedarCarriedSteward.id, chapters.cedar, units.cedarOther]);
    await db.query("set local session_replication_role=origin");
    const readers = async () => {
      const open = {};
      for (const who of ["cedarSteward", "cedarUnitSteward", "cedarOtherSteward", "cedarCarriedSteward", "birchSteward"]) {
        const found = await openDoors(who, "mapleItems");
        if (found.length) open[who] = found;
      }
      return open;
    };
    // Measured on the texts before this rule: a Steward for a whole chapter has every door while the member has
    // that chapter open; a Steward for a unit keeps these doors by membership, and the others only in their chapter.
    const only = ["answer one message", "schedule a reply", "save the message for later", "list the notes", "write a note", "share into it",
      "read the sworn form", "list the sworn form", "read the status of the sworn form", "send the sworn form back"];
    const byMembership = every.filter(door => !only.includes(door));
    await visit("member", "cedar"); expect(await readers()).toEqual({ cedarSteward: every, cedarUnitSteward: every, cedarCarriedSteward: every });
    await visit("member", "birch");
    const { cedarCarriedSteward: carried, ...others } = await readers();
    expect(others).toEqual({ cedarUnitSteward: byMembership, birchSteward: every });
    // Carried-over coverage reads there by membership and answers nothing.
    expect([carried.includes("read the thread"), carried.includes("reply"), carried.includes("send the form back")]).toEqual([true, false, false]);
    // In the other union, the chapter last open in this one counts: nobody gains and nobody loses.
    await visit("member", "elm"); expect(await readers()).toEqual({ cedarUnitSteward: byMembership, cedarCarriedSteward: carried, birchSteward: every });
    expect(await openDoors("elmSteward", "mapleItems")).toEqual([]);
  }, 120000);

  it("holds for a Steward over a group of chapters", async () => {
    await person("groupSteward", "birch");
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'steward')", [unions.maple, users.groupSteward.id]);
    const region = randomUUID();
    const { rows: [root] } = await db.query("select id from private.organization_groups where organization_id=$1 and parent_id is null", [unions.maple]);
    await db.query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values($1,$2,$3,'Fictional region','Region')", [unions.maple, region, root.id]);
    await db.query("update private.organization_groups set parent_id=$3 where organization_id=$1 and chapter_id=$2", [unions.maple, chapters.cedar, region]);
    await db.query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id) values($1,$2,'steward',$3)", [unions.maple, users.groupSteward.id, region]);
    for (const open of ["cedar", "elm"]) {
      await visit("member", open);
      expect(await openDoors("groupSteward", "mapleItems"), open).toEqual(every);
      expect(await openDoors("groupSteward", "oakItems"), open).toEqual([]);
    }
  }, 60000);

  const leave = async (chapter, name = "member") => {
    await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [users[name].id, chapters[chapter]]);
    await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1 and organization_id=$2", [users[name].id, unions[home[chapter]]]);
  };
  const draft = async (name = "member", kind = "service_request") => {
    const { rows: [{ keys }] } = await db.query("select private.form_required_keys($1,1) keys", [kind]);
    return scalar(name, "select public.save_form_draft($1,$2,0) v", [kind, JSON.stringify(Object.fromEntries(keys.map(key => [key, "Fictional"])))]);
  };

  it("never files a form where no Steward could read it", async () => {
    await visit("member", "cedar");
    const form = await draft();
    expect(await scalar("member", "select public.submit_form($1) v", [form])).toMatchObject({ status: "submitted", stewardCanRead: true });
    await does("cedarSteward", "select public.return_form($1,'Fictional reason') v", [form]);
    // The member leaves that union and sends the form again from the one they are in.
    await visit("member", "elm"); await leave("cedar");
    const row = async () => (await db.query("select status,organization_id from public.member_forms where id=$1", [form])).rows[0];
    // One that hangs on a case of the union they left cannot come along: refused, and nothing is stored.
    await db.query("savepoint tied");
    const matter = randomUUID();
    await claims(users.cedarCoordinator);
    await db.query("insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,articles,step,status) values($5,$1,$2,$3,$4,'Fictional matter','Other','Article 9','Step 1','active')", [users.cedarOtherSteward.id, unions.maple, chapters.cedar, "ITEM-2", matter]);
    await claims(null);
    await db.query("set local session_replication_role=replica");
    await db.query("update public.member_forms set case_id=$2 where id=$1", [form, matter]);
    await db.query("set local session_replication_role=origin");
    expect(await attempt("member", "select public.submit_form($1) v", [form], true)).toMatchObject({ code: "22023", detail: "form_union_left" });
    expect(await row()).toEqual({ status: "returned", organization_id: unions.maple });
    await db.query("rollback to savepoint tied"); await db.query("release savepoint tied");
    // An ordinary one goes to the union it is sent in.
    await does("member", "select public.submit_form($1) v", [form]);
    expect(await row()).toEqual({ status: "submitted", organization_id: unions.oak });
    const reads = async who => [holds(await attempt(who, "select id from public.member_forms where id=$1", [form]), form), holds(await attempt(who, "select id from public.list_steward_forms()"), form), done(await attempt(who, "select public.steward_start_review($1) v", [form]))];
    expect([await reads("elmSteward"), await reads("cedarSteward")]).toEqual([[true, true, true], [false, false, false]]);
  });

  it("tells the member at once when no Steward can read a form they send", async () => {
    await person("lone", "birch");
    const form = await draft("lone");
    const sent = async () => { await db.query("savepoint sent"); const answer = await attempt("lone", "select public.submit_form($1) v", [form], true);
      const { rows: [{ status }] } = await db.query("select status from public.member_forms where id=$1", [form]);
      await db.query("rollback to savepoint sent"); await db.query("release savepoint sent"); return { answer, status }; };
    expect(await sent()).toMatchObject({ answer: { rows: [{ v: { status: "submitted", stewardCanRead: true } }] }, status: "submitted" });
    // Nobody left who covers the member: it is filed, and the answer says that no Steward can read it yet.
    await db.query("delete from public.member_role_chapters where user_id=$1", [users.birchSteward.id]);
    await db.query("delete from public.member_roles where user_id=$1", [users.birchSteward.id]);
    expect(await sent()).toMatchObject({ answer: { rows: [{ v: { status: "submitted", stewardCanRead: false, submittedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) } }] }, status: "submitted" });
    // Their only union has ended: a first submission is refused and stays a draft.
    await leave("birch", "lone");
    expect(await sent()).toMatchObject({ answer: { code: "22023", detail: "form_union_left" }, status: "draft" });
    // Saving goes on, and so does discarding.
    expect(await draft("lone")).toBe(form);
    expect(await scalar("lone", "select public.discard_form_draft($1) v", [form])).toMatchObject({ discarded: true });
  });

  it("says for a grievance form whether a Steward may read that one", async () => {
    await join("member", "birch"); await visit("member", "birch");
    await db.query("delete from public.member_role_chapters where user_id=$1", [users.birchSteward.id]);
    await db.query("delete from public.member_roles where user_id=$1", [users.birchSteward.id]);
    const send = async kind => {
      const form = await draft("member", kind);
      if (kind === "grievance") await does("member", "select public.sign_member_form($1,null,true,null,'Fictional Member') v", [form]);
      const { stewardCanRead } = await scalar("member", "select public.submit_form($1) v", [form]);
      const readers = [];
      for (const who of Object.keys(users).filter(name => name.endsWith("Steward"))) if (holds(await attempt(who, "select id from public.member_forms where id=$1", [form]), form)) readers.push(who);
      return { stewardCanRead, readers };
    };
    // The one Steward left covers a unit in the member's other chapter: an ordinary form reaches them, a grievance form does not.
    expect(await send("service_request")).toEqual({ stewardCanRead: true, readers: ["cedarUnitSteward"] });
    expect(await send("grievance")).toEqual({ stewardCanRead: false, readers: [] });
    await visit("member", "cedar");
    expect(await send("grievance")).toEqual({ stewardCanRead: true, readers: ["cedarSteward", "cedarUnitSteward"] });
  });

  it("lets a member put away a form a Steward returned in a union they have left, and start a new one", async () => {
    // That union's own version of the form, which no other union can take.
    await db.query(`insert into public.form_templates select (pg_catalog.jsonb_populate_record(null::public.form_templates,
      pg_catalog.to_jsonb(t) || pg_catalog.jsonb_build_object('organization_id', $1::uuid, 'is_platform_seed', false, 'version', 900, 'active', true))).*
      from public.form_templates t where t.key='service_request' and t.version=1`, [unions.maple]);
    await visit("member", "cedar");
    const form = await draft();
    const row = async id => (await db.query("select template_version,status,organization_id,answers from public.member_forms where id=$1", [id])).rows[0];
    expect(await row(form)).toMatchObject({ template_version: 900, status: "draft" });
    await does("member", "select public.submit_form($1) v", [form]);
    const discard = id => attempt("member", "select public.discard_form_draft($1) v", [id], true);
    const refused = { code: "22023", message: "form not found" };
    expect(await discard(form)).toMatchObject(refused);
    await does("cedarSteward", "select public.return_form($1,'Fictional reason') v", [form]);
    // As long as it can be sent again it stays, also while another union is open.
    expect(await discard(form)).toMatchObject(refused);
    await visit("member", "elm"); expect(await discard(form)).toMatchObject(refused);
    await leave("cedar");
    expect(await attempt("member", "select public.submit_form($1) v", [form], true)).toMatchObject({ code: "22023", detail: "form_union_left" });
    expect(await attempt("elmSteward", "select public.discard_form_draft($1) v", [form], true)).toMatchObject(refused);
    expect(await discard(form)).toMatchObject({ rows: [{ v: { discarded: true, archived: true } }] });
    expect(await row(form)).toMatchObject({ status: "archived", organization_id: unions.maple, answers: expect.objectContaining({}) });
    expect(await attempt("member", "select public.restore_member_form_draft($1) v", [form], true)).toMatchObject({ code: "42501" });
    const fresh = await draft();
    expect(fresh).not.toBe(form);
    expect(await scalar("member", "select public.submit_form($1) v", [fresh])).toMatchObject({ status: "submitted", stewardCanRead: true });
    expect(await row(fresh)).toMatchObject({ template_version: 1, organization_id: unions.oak });
    // An ordinary form that was returned can be sent in the open union, so it is not put away.
    await does("elmSteward", "select public.return_form($1,'Fictional reason') v", [fresh]);
    expect(await discard(fresh)).toMatchObject(refused);
  });

  it("counts a Steward who signs in with a security key, whichever union the member has open", async () => {
    await db.query("delete from auth.mfa_factors where user_id=any($1)", [["cedarSteward", "cedarUnitSteward"].map(name => users[name].id)]);
    const send = () => attempt("member", "select public.send_member_message($1,'Fictional word') v", [items.mapleItems.thread]);
    for (const open of ["cedar", "elm"]) { await visit("member", open); expect(await send(), open).toMatchObject({ code: "22023", detail: "no_steward_assigned" }); }
    await db.query("update private.verified_key_policy set enabled=true, allow_staff=true, credential_eligibility='non_backup' where singleton");
    await db.query("insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values(gen_random_uuid(),$1,'passkey',now(),now())", [users.cedarSteward.session]);
    await db.query("insert into private.verified_key_sessions(session_id,user_id,challenge_sha256,assertion_sha256,backup_eligible,backed_up) values($1,$2,repeat('a',64),repeat('b',64),false,false)", [users.cedarSteward.session, users.cedarSteward.id]);
    for (const open of ["cedar", "elm"]) { await visit("member", open); expect(done(await send()), open).toBe(true); }
  });

  it("offers a draft shared with a Steward as a card in the union it is shared in", async () => {
    for (const [open, own, other] of [["cedar", "cedarSteward", "elmSteward"], ["elm", "elmSteward", "cedarSteward"]]) {
      await visit("member", open); await db.query("savepoint shared");
      const form = await draft(), offered = async who => holds(await attempt(who, "select public.list_conversation_named_items('','form') v"), form);
      expect(await offered(own), `${open}, not shared`).toBe(false);
      await does("member", "select public.set_member_draft_steward_share($1,$2,true) v", [form, users[own].id]);
      expect([await offered(own), await offered(other), await offered("member")], open).toEqual([true, false, true]);
      await db.query("rollback to savepoint shared"); await db.query("release savepoint shared");
    }
  });

  it("closes the items of a union to its Stewards once the member has left it, and opens them to nobody else", async () => {
    await visit("member", "elm");
    await leave("cedar");
    for (const who of ["cedarSteward", "cedarUnitSteward", "elmSteward", "elmUnitSteward"]) expect(await openDoors(who, "mapleItems"), who).toEqual([]);
    expect(await openDoors("elmSteward", "oakItems")).toEqual(every);
    // A word into the old general thread would reach nobody, so it is refused before it is stored.
    expect(await attempt("member", "select public.send_member_message($1,'Fictional word') v", [items.mapleItems.thread])).toMatchObject({ code: "22023", detail: "no_steward_assigned" });
    await does(items.oakItems.owner, "select public.send_member_message($1,'Fictional word') v", [items.oakItems.thread]);
  }, 120000);

  it("gives the items back to their union when the member returns to it", async () => {
    const left = async (table, column, id, status) => db.query(`update public.${table} set status='${status}',revoked_at=${status === "revoked" ? "now()" : "null"} where user_id=$1 and ${column}=$2`, [users.member.id, id]);
    await visit("member", "elm");
    for (const status of ["revoked", "active"]) {
      await left("member_chapter_memberships", "chapter_id", chapters.cedar, status); await left("organization_memberships", "organization_id", unions.maple, status);
      const own = status === "active" ? every : [];
      expect([await openDoors("cedarSteward", "mapleItems"), await openDoors("elmSteward", "mapleItems")], `${status}, elm`).toEqual([own, []]);
    }
    await visit("member", "cedar");
    expect([await openDoors("cedarSteward", "mapleItems"), await openDoors("elmSteward", "mapleItems")], "returned, cedar").toEqual([every, []]);
  }, 60000);

  it("keeps one general thread and one thread with a Steward in each union", async () => {
    await visit("member", "cedar");
    expect((await attempt("member", "select public.start_member_conversation('Fictional word') v")).code).toBe("23505");
    const first = await scalar("member", "select public.start_member_steward_conversation($1,'Fictional word') v", [users.cedarSteward.id]);
    const again = await scalar("member", "select public.start_member_steward_conversation($1,'Fictional word') v", [users.cedarSteward.id]);
    expect([again.conversationId, again.created]).toEqual([first.conversationId, false]);
    await join("cedarSteward", "elm");
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [users.cedarSteward.id, chapters.elm]);
    await visit("cedarSteward", "elm"); await visit("member", "elm");
    const other = await scalar("member", "select public.start_member_steward_conversation($1,'Fictional word') v", [users.cedarSteward.id]);
    expect(other.created).toBe(true); expect(other.conversationId).not.toBe(first.conversationId);
    // One person, a Steward in both unions: they work with the items of the one they have open.
    expect(await openDoors("cedarSteward", "oakItems")).toEqual(every);
    expect(await openDoors("cedarSteward", "mapleItems")).toEqual([]);
    await visit("cedarSteward", "cedar");
    expect(await openDoors("cedarSteward", "mapleItems")).toEqual(every);
    expect(await openDoors("cedarSteward", "oakItems")).toEqual([]);
  }, 120000);

  if (field === "recorded") it("lets an assigned case open the threads of its own union only", async () => {
    // A Steward in both unions, on the member's case in Maple; each union has a thread bound to another Steward.
    await join("cedarSteward", "elm");
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [users.cedarSteward.id, chapters.elm]);
    await visit("member", "cedar"); await claims(users.member);
    await db.query("insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,articles,step,status,steward_user_id) values(gen_random_uuid(),$1,$2,$3,'ITEM-1','Fictional matter','Other','Article 9','Step 1','active',$4)", [users.member.id, unions.maple, chapters.cedar, users.cedarSteward.id]);
    await claims(null);
    const bound = {};
    for (const [union, steward] of [["maple", "cedarUnitSteward"], ["oak", "elmUnitSteward"]]) {
      bound[union] = (await db.query("insert into public.member_conversations(user_id,title,steward_user_id,organization_id) values($1,'Fictional thread',$2,$3) returning id", [users.member.id, users[steward].id, unions[union]])).rows[0].id;
      await db.query("insert into private.chapter_access_policies(chapter_id,steward_grievances) values($1,false) on conflict (chapter_id) do update set steward_grievances=false", [chapters[union === "oak" ? "elm" : "cedar"]]);
    }
    const reads = async id => [holds(await attempt("cedarSteward", "select id from public.member_conversations where id=$1", [id]), id), done(await attempt("cedarSteward", "select public.send_steward_reply($1,'Fictional answer') v", [id]))];
    await visit("cedarSteward", "cedar"); await visit("member", "cedar");
    expect(await reads(bound.maple)).toEqual([true, true]);
    await visit("cedarSteward", "elm"); await visit("member", "elm");
    expect(await reads(bound.oak)).toEqual([false, false]);
    expect(await reads(items.oakItems.thread)).toEqual([true, true]);
  });

  it("opens a case from a form only while its member has the form's union open", async () => {
    const opened = async (who, name) => {
      await db.query("update public.member_forms set status='approved' where id=$1", [items[name].sworn]);
      return done(await attempt(who, "select public.open_form_as_case($1) v", [items[name].sworn]));
    };
    await visit("member", "cedar");
    expect([await opened("cedarSteward", "mapleItems"), await opened("elmSteward", "oakItems"), await opened("cedarSteward", "oakItems")]).toEqual([true, false, false]);
    await visit("member", "elm");
    expect([await opened("cedarSteward", "mapleItems"), await opened("elmSteward", "oakItems"), await opened("elmSteward", "mapleItems")]).toEqual([false, true, false]);
  });

  it("keeps an Admin's hold with the union of the thread", async () => {
    for (const open of ["cedar", "elm"]) {
      await visit("member", open);
      for (const [who, name, other] of [["cedarAdmin", "mapleItems", "oakItems"], ["elmAdmin", "oakItems", "mapleItems"]]) {
        const listed = await attempt(who, "select conversation_id from public.list_legal_hold_conversations('')");
        expect([holds(listed, items[name].thread), holds(listed, items[other].thread)], `${who}, ${open}`).toEqual([true, false]);
        expect(done(await attempt(who, "select public.place_member_message_legal_hold($1,'litigation') v", [items[name].thread]))).toBe(true);
        expect((await attempt(who, "select public.place_member_message_legal_hold($1,'litigation') v", [items[other].thread])).code).toBe("42501");
        // A hold the thread's own union placed is seen and lifted there alone.
        const mine = { cedarAdmin: "elmAdmin", elmAdmin: "cedarAdmin" }[who];
        await db.query("savepoint held");
        await does(mine, "select public.place_member_message_legal_hold($1,'litigation') v", [items[other].thread]);
        expect(holds(await attempt(who, "select conversation_id from public.list_member_message_legal_holds()"), items[other].thread)).toBe(false);
        expect(holds(await attempt(who, "select conversation_id from public.get_member_conversation_legal_holds(array[$1::uuid])", [items[other].thread]), items[other].thread)).toBe(false);
        expect(await scalar(who, "select public.release_member_message_legal_hold($1) v", [items[other].thread])).toEqual({ released: false });
        expect((await scalar(mine, "select public.release_member_message_legal_hold($1) v", [items[other].thread])).released).toBe(true);
        await db.query("rollback to savepoint held"); await db.query("release savepoint held");
      }
    }
  });

  it("sends a scheduled reply only while its Steward still reads the thread in its union", async () => {
    await visit("member", "elm");
    await does("cedarSteward", "select public.schedule_member_message($1,'Fictional answer',now()+interval '1 day') v", [items.mapleItems.thread]);
    // A reply left over from before the rule, by a Steward of the other union.
    await db.query("insert into public.member_scheduled_messages(actor_id,conversation_id,recipient_id,sender_kind,body,scheduled_for) values($1,$2,$3,'steward','Fictional answer',now()+interval '1 day')", [users.elmSteward.id, items.mapleItems.thread, users.member.id]);
    await db.query("update public.member_scheduled_messages set scheduled_for=now()-interval '1 minute' where conversation_id=$1", [items.mapleItems.thread]);
    await db.query("select private.dispatch_due_member_messaging(100)");
    const { rows } = await db.query("select actor_id,status from public.member_scheduled_messages where conversation_id=$1", [items.mapleItems.thread]);
    expect(Object.fromEntries(rows.map(row => [row.actor_id, row.status]))).toEqual({ [users.cedarSteward.id]: "sent", [users.elmSteward.id]: "failed" });
  });

  it("brings a request and an emergency alert to a Steward of the union the member has open, every time", async () => {
    // With an older thread of the other union beside it, whose union is recorded or not.
    for (const [open, own, other] of [["cedar", "cedarSteward", "elmSteward"], ["elm", "elmSteward", "cedarSteward"]]) {
      await visit("member", open); await db.query("savepoint help");
      const notices = async who => (await db.query("select 1 from public.member_notifications where user_id=$1", [users[who].id])).rows.length;
      const before = { [own]: await notices(own), [other]: await notices(other) };
      const { id, stewards_notified: told } = await scalar("member", "select public.request_member_steward(null) v");
      expect(told, open).toBeGreaterThan(0);
      const alert = await scalar("member", "select public.alert_member_emergency_steward('unsafe_work',array[0],'Fictional alert',$1) v", [randomUUID()]);
      expect(alert.stewardsNotified, open).toBeGreaterThan(0);
      for (const [who, count] of [[own, 2], [other, 0]]) {
        expect(await notices(who) - before[who], `${who}, ${open}`).toBe(count);
      }
      expect(holds(await attempt(own, "select id from public.member_steward_requests where id=$1", [id]), id)).toBe(true);
      expect(holds(await attempt(other, "select id from public.member_steward_requests where id=$1", [id]), id)).toBe(false);
      const checklist = async who => (await attempt(who, "select public.get_member_support_workspace('steward') v")).rows?.[0]?.v?.emergencyChecklists ?? [];
      const seen = JSON.stringify(await checklist(own)), elsewhere = JSON.stringify(await checklist(other));
      expect([seen.includes("Fictional alert"), elsewhere.includes("Fictional alert")], open).toEqual([true, false]);
      await db.query("rollback to savepoint help"); await db.query("release savepoint help");
    }
  });

  it("delivers a member's scheduled message into the thread of a union that is not open", async () => {
    for (const open of ["cedar", "elm"]) {
      await visit("member", open); await db.query("savepoint due");
      const { id } = await scalar("member", "select public.schedule_member_message($1,'Fictional word',now()+interval '1 day') v", [items.mapleItems.thread]);
      await db.query("update public.member_scheduled_messages set scheduled_for=now()-interval '1 minute' where id=$1", [id]);
      await db.query("select private.dispatch_due_member_messaging(100)");
      expect((await db.query("select status from public.member_scheduled_messages where id=$1", [id])).rows, open).toEqual([{ status: "sent" }]);
      await db.query("rollback to savepoint due"); await db.query("release savepoint due");
    }
  });

  it("tells a Steward nothing about the member's other union", async () => {
    await visit("member", "elm");
    const { rows: [{ v: source }] } = await db.query("select private.cw_resolve_source($1,'private_message',$2) v", [users.cedarSteward.id, items.mapleItems.message]);
    expect(source).toMatchObject({ ok: true, chapterId: chapters.cedar, organizationId: unions.maple });
    expect((await does("cedarSteward", "select id from public.member_profiles where id=$1", [users.member.id]))).toEqual([]);
    const { id } = await scalar("cedarSteward", "select public.create_member_contact_note($1,'Fictional note') v", [items.mapleItems.thread]);
    expect((await db.query("select chapter_id v from public.member_contact_notes where id=$1", [id])).rows[0].v).toBe(chapters.cedar);
  });

  it("is seen by this proof when the union is no longer asked", async () => {
    await db.query("create or replace function private.item_union(p_member uuid, p_organization uuid, p_at timestamptz) returns uuid language sql stable security definer set search_path = '' as $f$ select c.organization_id from public.member_profiles p join public.chapters c on c.id=p.chapter_id where p.id=p_member $f$");
    await visit("member", "elm");
    expect((await openDoors("elmSteward", "mapleItems")).length).toBeGreaterThan(5);
    expect(await openDoors("cedarSteward", "mapleItems")).not.toEqual(every);
    // The same fault in one read rule, where the sweep has to find the table and the list that reads it.
    await db.query("alter policy member_steward_requests_select on public.member_steward_requests using (user_id=(select auth.uid()) or user_id in (select private.steward_item_member_ids()))");
    const { found } = await sweep("elmSteward", "mapleItems");
    expect(found).toEqual(expect.arrayContaining(["table member_steward_requests", "function list_steward_requests(text,text,text,timestamp with time zone,uuid,integer)"]));
  }, 60000);
});
