// @vitest-environment node
//
//
// (#16388). Every visitor of the public demo is the same seven people. The
// request hook refuses their writes that carry typed words before the called
// function runs. For everybody else it is one string search.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { samplePersonas } from "../src/lib/sampleBackend.js";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";
import { PRACTICE_CALLS } from "../src/lib/sharedDemoFetch.js";
import { LISTED_AHEAD, ON_OPEN, VISITOR_WRITES } from "./helpers/shared-demo-open-calls.js";
import { websiteCode } from "./helpers/website-writes.js";

const NAME = "shared_demo_typed_calls_are_practice";
const forward = loadMigrationSql(NAME);
const inverse = readFileSync(`supabase/rollback/${readdirSync("supabase/rollback").find((file) => file.endsWith(`_${NAME}.sql`))}`, "utf8");
const flat = (sql) => stripComments(sql).replace(/\s+/g, " ").trim();
const remaining = loadMigrationSql("shared_demo_remaining_writes_are_practice");
const undoRemaining = readFileSync(`supabase/rollback/${readdirSync("supabase/rollback").find((file) => file.endsWith("_shared_demo_remaining_writes_are_practice.sql"))}`, "utf8");
const paths = (sql) => [...sql.matchAll(/\('(\/[^']+)'\)/g)].map((match) => match[1]);
// A later file that adds a call with typed words puts it on the same list.
const later = readdirSync("supabase/migrations").filter((file) => file > readdirSync("supabase/migrations").find((each) => each.endsWith(`_${NAME}.sql`)) && !file.endsWith("_shared_demo_remaining_writes_are_practice.sql"))
  .flatMap((file) => readFileSync(`supabase/migrations/${file}`, "utf8").match(/insert into private\.shared_demo_practice_calls[^;]*;/g) ?? []);
const listed = [forward, remaining, ...later].flatMap(paths);
const SEVEN = samplePersonas().map((persona) => persona.email);
const ORDINARY = ["a.member@example.org", "someone@loadtest.example.com", "darnell.foster@example.invalid.example.org"];
const hook = /create or replace function public\.demo_request_audit\(\)[\s\S]*?\$function\$;/;

describe("a shared demo person's typed writes are practice, decided at the request", () => {
  it("lists every path once, each a plain path", () => {
    expect(sourceTransactionProblem(remaining)).toBeNull();
    expect(sourceTransactionProblem(undoRemaining)).toBeNull();
    expect(paths(remaining).sort()).toEqual([...VISITOR_WRITES, ...LISTED_AHEAD].map((name) => `/rpc/${name}`).sort());
    expect(paths(undoRemaining).sort()).toEqual(paths(remaining).sort());
    expect(sourceTransactionProblem(forward)).toBeNull();
    expect(sourceTransactionProblem(inverse)).toBeNull();
    expect(new Set(listed).size).toBe(listed.length);
    for (const path of listed) expect(path).toMatch(/^\/(rpc\/)?[a-z][a-z0-9_]*$/);
  });

  it("lists no call that also reads: those stay open, and the tables judge them", () => {
    for (const name of ["platform_announcement_request", "act_on_connected_workflow_reminder", "act_on_member_message", "toggle_member_qa_vote"]) {
      expect(listed).not.toContain(`/rpc/${name}`);
    }
    expect(listed.filter((path) => /^\/rpc\/(?:get|list|search|count|preview|can|read|mark(?!_appointment)|evaluate)_/.test(path))).toEqual([]);
  });

  // Read from the code, never from memory: every place where the website or a
  // phone writes a table or a file itself, without a function.
  it("knows every table and every file the website and the phones write themselves", () => {
    const files = execFileSync("git", ["ls-files", "src", "apps/mobile/src", "apps/mobile/app", "packages"], { encoding: "utf8" }).split("\n")
      .filter((file) => /\.(?:jsx?|tsx?|mjs)$/.test(file) && !/\.test\.|\/testing\/|\.d\.ts$/.test(file));
    const tables = new Set(); const uploads = {};
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/\.from\(\s*["'`]([a-z_]+)["'`]\s*\)\s*\.\s*(?:insert|update|upsert|delete)\(/g)) tables.add(match[1]);
      const count = [...text.matchAll(/\.(?:upload|uploadToSignedUrl|createSignedUploadUrl|move|copy)\(\s*(?:row|registered|target)\./g)].length;
      if (count) uploads[file] = count;
    }
    // Refused by the table's own guard (20261221067154, 20261221017000, 20261129161000).
    const guarded = ["civic_campaigns", "civic_local_flags", "civic_local_jurisdictions", "civic_local_officials", "civic_member_addresses", "civic_member_messages", "civic_official_ratings", "member_intake_reports", "member_push_subscriptions"];
    // A tick, a read mark or a choice from a list. The database proof below shows
    // from the grants and the column types that no words fit in.
    const withoutWords = ["member_action_log", "member_broadcast_receipts", "member_messages", "member_notifications", "member_rights_progress", "member_steward_requests"];
    const onTheList = listed.filter((path) => !path.startsWith("/rpc/")).map((path) => path.slice(1));
    expect([...tables].filter((table) => ![...guarded, ...withoutWords, ...onTheList].includes(table))).toEqual([]);
    // Each upload first registers its file by a call that a shared demo person is refused, and Storage has its own rule (20261202225119).
    expect(uploads).toEqual({ "apps/mobile/src/services/attachments.ts": 1, "apps/mobile/src/services/formFiles.ts": 1, "src/features/knowledge/knowledgeApi.js": 1, "src/lib/memberApi.js": 2 });
  });

  // The website answers these itself, for every role, before anything is sent.
  // So the second file cannot change a page of the demo website, apart from the
  // three named here: one the website never calls, the note that a guide step is
  // done, whose page ignores a refusal, and a coordinator's contact (#15869), whose
  // page says "Practice only" for the database's own refusal.
  it("changes nothing on a page of the website that already answers these calls as practice", () => {
    expect(VISITOR_WRITES.filter((name) => !PRACTICE_CALLS.has(name)).sort()).toEqual(["complete_staff_onboarding_step", "coordinator_log_case_contact_with", "save_pulse_layout"]);
    expect(websiteCode()).not.toContain("save_pulse_layout");
    for (const name of ON_OPEN) expect([name, PRACTICE_CALLS.has(name), listed.includes(`/rpc/${name}`)]).toEqual([name, false, false]);
  });

  // The hook's first step is a plain text search for the domain, so the stored
  // addresses must be lowercase. The sign-in service stores and signs every
  // address in lowercase, however it was typed (measured with the real service
  // on December 25, 2026, see #16449), and 20261107120000 refuses a new one.
  it("knows the seven by addresses in lowercase, the same in the seed's list and in the database's", () => {
    expect(SEVEN).toHaveLength(7);
    expect(SEVEN).toEqual(SEVEN.map((email) => email.toLowerCase()));
    const list = readFileSync("supabase/migrations/20261221033300_regional_rep_shared_demo_person.sql", "utf8")
      .match(/function private\.is_shared_demo_persona_email\([\s\S]*?\$function\$;/)[0];
    expect([...list.matchAll(/'([^'\s]+@[^'\s]+)'/g)].map((match) => match[1]).sort()).toEqual([...SEVEN].sort());
  });

  it("knows every setting the website writes, so a demo person can still choose each", () => {
    const api = readFileSync("src/lib/memberApi.js", "utf8");
    const keys = ["NOTIFICATION_TOPIC_KEYS", "ENGAGEMENT_EMAIL_PREFERENCE_KEYS", "REMINDER_PREFERENCE_KEYS"]
      .flatMap((name) => JSON.parse(api.match(new RegExp(`export const ${name} = (\\[[^\\]]+\\])`))[1]));
    // The database also knows upstream's dues topic, which this edition's website never writes.
    expect(keys).not.toContain("dues");
    const known = flat(remaining).match(/chosen\.name <> all \(array\[([^\]]+)\]/)[1];
    expect([...known.matchAll(/'([a-z]+)'/g)].map((match) => match[1]).sort()).toEqual([...keys, "dues"].sort());
  });

  it("alters no member table, puts a trigger on one, and the undo brings the old hook back word for word", () => {
    for (const sql of [forward, inverse]) expect(flat(sql)).not.toMatch(/alter table (?!private\.shared_demo_practice_calls)|lock table|cascade/i);
    expect(flat(forward).match(/create trigger \S+ .*? on \S+/gi)).toEqual(["create trigger a01_guard_shared_demo_action_key before insert or update on public.member_action_log"]);
    const before = readFileSync("supabase/migrations/20261211231000_demo_act_as_session_lifetime.sql", "utf8");
    expect(inverse.match(hook)[0]).toBe(before.match(hook)[0]);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("the request hook on a disposable database", () => {
  let client;
  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "shared-demo-typed-calls-proof" });
    await client.connect();
  });
  afterAll(async () => { await client?.end(); });

  // One request as PostgREST sends it: its token, its path, its role, then the hook.
  async function request(path, claims, { role = "authenticated", readOnly = false, before = null } = {}) {
    await client.query(readOnly ? "begin read only" : "begin");
    try {
      if (before) await client.query(before);
      await client.query("select set_config('request.jwt.claims', $1, true), set_config('request.path', $2, true), set_config('request.method', 'POST', true)", [typeof claims === "string" ? claims : JSON.stringify(claims), path]);
      await client.query(`set local role ${role}`);
      await client.query("select public.demo_request_audit()");
      return "sent";
    } catch (error) {
      return `${error.code} ${error.hint ?? error.message}`;
    } finally {
      await client.query("rollback");
    }
  }
  const as = (email, more = {}) => ({ sub: "00000000-0000-4000-8000-000000000001", role: "authenticated", email, ...more });
  const PRACTICE = "42501 shared-demo-practice-only";

  it("holds the list of the file, and nobody but the owner may read or write it", async () => {
    expect((await client.query("select path from private.shared_demo_practice_calls order by path collate \"C\"")).rows.map((row) => row.path)).toEqual([...listed].sort());
    const { rows } = await client.query(`select r.rolname from pg_roles r where r.rolname in ('anon','authenticated','service_role')
      and (has_table_privilege(r.oid, 'private.shared_demo_practice_calls', 'select, insert, update, delete') or has_function_privilege(r.oid, 'private.refuse_shared_demo_practice_call()', 'execute'))`);
    expect(rows).toEqual([]);
  });

  it("names only calls and tables that a signed-in person can reach", async () => {
    const { rows } = await client.query(`select x.path from unnest($1::text[]) x(path) where not case when x.path like '/rpc/%'
      then exists (select 1 from pg_proc p where p.proname = substr(x.path, 6) and p.pronamespace in ('public'::regnamespace, 'graphql_public'::regnamespace) and p.provolatile = 'v')
      else to_regclass('public.' || substr(x.path, 2)) is not null end`, [listed]);
    expect(rows.map(({ path }) => path).filter((path) => !LISTED_AHEAD.includes(path.replace("/rpc/", "")))).toEqual([]);
  });

  it.each(SEVEN)("refuses every listed write of %s, and lets a read and an open call pass", async (email) => {
    for (const path of listed) expect([path, await request(path, as(email))]).toEqual([path, PRACTICE]);
    for (const name of ON_OPEN) expect(await request(`/rpc/${name}`, as(email)), name).toBe("sent");
    for (const path of ["/rpc/get_member_support_workspace", "/rpc/toggle_member_qa_vote", "/member_notifications", "/"]) {
      expect([path, await request(path, as(email))]).toEqual([path, path === "/" ? PRACTICE : "sent"]);
    }
    expect(await request("/chapter_threads", as(email), { readOnly: true })).toBe("sent");
  });

  it("counts a path written another way as listed, and the address in any letter case", async () => {
    for (const path of ["/rpc/send_member%5Fmessage", "//rpc/send_member_message", "/rpc/send_member_message/", "/RPC/send_member_message", ""]) {
      expect([path, await request(path, as(SEVEN[0]))]).toEqual([path, PRACTICE]);
    }
    expect(await request("/rpc/submit_form", as(SEVEN[0].replace("darnell", "Darnell")))).toBe(PRACTICE);
  });

  it("knows a demo person by the address in the token in any letter case, the domain included", async () => {
    for (const email of SEVEN) {
      for (const claim of [email.toUpperCase(), email.replace("@example", "@Example")]) {
        expect([claim, await request("/rpc/send_member_message", as(claim))]).toEqual([claim, PRACTICE]);
      }
    }
  });

  // PostgREST opens a GET, and a POST to a stable or immutable function, READ
  // ONLY before it calls the hook. Measured with real calls on PostgREST 16.5
  // on December 25, 2026 (#16449): the hook itself saw transaction_read_only
  // "on", also for a function with a hyphen in its name. Here the transaction
  // is opened as PostgREST does it; a real call needs a committed account with
  // one of the seven addresses, which the other proofs on this database create too.
  it("lets every read of the seven pass, whatever its path looks like, and refuses the same path as a write", async () => {
    for (const email of SEVEN) {
      for (const path of ["/rpc/member_ai_chat", "/rpc/a-stable-read", "/rpc/send-member-message", "/rpc/send_member_message"]) {
        expect([path, await request(path, as(email), { readOnly: true })]).toEqual([path, "sent"]);
      }
      for (const path of ["/rpc/a-stable-read", "/rpc/send-member-message", "/rpc/send_member_message"]) {
        expect([path, await request(path, as(email))]).toEqual([path, PRACTICE]);
      }
      expect(await request("/rpc/member_ai_chat", as(email))).toBe("sent");
    }
  });

  it.each(ORDINARY)("sends every listed write of %s", async (email) => {
    for (const path of listed) expect([path, await request(path, as(email))]).toEqual([path, "sent"]);
    expect(await request("/rpc/send_member%5Fmessage", as(email))).toBe("sent");
  });

  it("judges the sign-in address only, never a word a person wrote into their own profile", async () => {
    expect(await request("/rpc/submit_form", as("a.member@example.org", { user_metadata: { email: SEVEN[0], name: SEVEN[0] } }))).toBe("sent");
  });

  it("leaves a request without a sign-in, and our own servers, alone", async () => {
    for (const [claims, role] of [["", "anon"], [{ role: "anon" }, "anon"], [{ role: "service_role" }, "service_role"]]) {
      expect(await request("/rpc/submit_form", claims, { role })).toBe("sent");
    }
  });

  it("is off when the list is empty", async () => {
    const before = "delete from private.shared_demo_practice_calls";
    for (const path of ["/rpc/submit_form", "/rpc/send_member%5Fmessage"]) expect(await request(path, as(SEVEN[0]), { before })).toBe("sent");
  });

  it("refuses the seven, and only them, when the list cannot be read", async () => {
    const before = "alter table private.shared_demo_practice_calls rename to shared_demo_practice_calls_away";
    expect(await request("/rpc/get_member_support_workspace", as(SEVEN[0]), { before })).toBe(PRACTICE);
    for (const email of ORDINARY) expect(await request("/rpc/submit_form", as(email), { before })).toBe("sent");
  });

  // Not from memory: the grants and the column types say where a signed-in
  // person can put words of their own into a table without a function. Such a
  // table is on the list, or a guard judges every row that a demo person writes.
  it("leaves no table open where a signed-in person can write words directly", async () => {
    const open = async () => (await client.query(`
      select c.relname || '.' || a.attname as place
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace and n.nspname in ('public', 'graphql_public')
      join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      join pg_type t on t.oid = a.atttypid
      left join pg_type e on e.oid = t.typelem and t.typcategory = 'A'
      where c.relkind in ('r', 'p', 'v', 'f')
        and (has_column_privilege('authenticated', c.oid, a.attnum, 'insert') or has_column_privilege('authenticated', c.oid, a.attnum, 'update'))
        -- Text of any kind, documents, and lists of them.
        and (coalesce(e.typcategory, t.typcategory) = 'S' or coalesce(e.typname, t.typname) in ('json', 'jsonb', 'xml', 'bytea', 'hstore'))
        -- The value has to stand in another table, or in a fixed list.
        and not exists (select 1 from pg_constraint o where o.conrelid = c.oid and o.contype = 'f' and o.conkey = array[a.attnum])
        and not exists (select 1 from pg_constraint o where o.conrelid = c.oid and o.contype = 'c' and o.conkey = array[a.attnum]
          and pg_get_constraintdef(o.oid) ~ ('^CHECK \\(\\(' || a.attname || ' = ANY \\(ARRAY\\['))
        and not exists (select 1 from private.shared_demo_practice_calls l where l.path = '/' || c.relname)
        and not exists (select 1 from pg_trigger g join pg_proc p on p.oid = g.tgfoid
          where g.tgrelid = c.oid and g.tgenabled in ('O', 'A') and p.pronamespace = 'private'::regnamespace
            and p.proname in ('guard_shared_demo_practice_write', 'guard_shared_demo_member_intake', 'guard_shared_demo_action_key'))
      order by 1`)).rows.map((row) => row.place);
    expect(await open()).toEqual([]);
    // The question itself finds such places: without the list these stand open.
    await client.query("begin");
    try {
      await client.query("delete from private.shared_demo_practice_calls");
      expect(await open()).toEqual(expect.arrayContaining(["chapter_documents.body", "chapter_thread_posts.body", "member_profiles.notification_prefs", "member_profiles.role_line"]));
    } finally { await client.query("rollback"); }
  });

  describe("the words beside a call that stays open", () => {
    // One demo person and one ordinary member, for one transaction each.
    async function person(email, work, { profile = true } = {}) {
      const id = "00000000-0000-4000-8000-00000000a16d", session = "00000000-0000-4000-8000-00000000b16d";
      await client.query("begin");
      try {
        if (!profile) await client.query("set local session_replication_role = replica");
        await client.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values($1, $2, '{}', '{}')", [id, email]);
        if (!profile) await client.query("set local session_replication_role = origin");
        else await client.query("insert into public.member_profiles(id, full_name) values($1, 'Fictional Person') on conflict (id) do nothing", [id]);
        await client.query("insert into auth.sessions(id, user_id, created_at, updated_at, aal) values($1, $2, now(), now(), 'aal2')", [session, id]);
        await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ ...as(email), sub: id, session_id: session, aal: "aal2" })]);
        const tried = async (sql, values, role = "authenticated") => {
          await client.query("savepoint one");
          try {
            if (role) await client.query(`set local role ${role}`);
            await client.query(sql, values);
            return "kept";
          } catch (error) { return `${error.code} ${error.hint ?? error.message}`; } finally { await client.query("rollback to savepoint one"); }
        };
        await work({ id, tried });
      } finally { await client.query("rollback"); }
    }
    const MINE = "ordinary.member@example.org";
    it.each([[SEVEN[0], PRACTICE], [MINE, "kept"]])("checks a new profile as well as a changed one (%s)", async (email, words) => {
      await person(email, async ({ id, tried }) => {
        const insert = "insert into public.member_profiles(id, role_line, notification_prefs) values($1, $2, $3)";
        for (const [role, prefs, expected] of [
          ["Member", { forms: true }, "kept"], ["Private words", {}, words],
          ["Member", { custom: true }, words],
        ]) {
          expect(await tried(insert, [id, role, prefs], null)).toBe(expected);
        }
        // The table checks the value type before the AFTER trigger sees the row.
        expect(await tried(insert, [id, "Member", { votes: "Private words" }], null))
          .toMatch(/^23514 .*member_profiles_notification_prefs_boolean/);
        expect(await tried("insert into public.member_profiles(id, full_name) values($1, 'Private words')", [id], null)).toBe(words);
        expect(await tried("insert into public.member_profiles(id, member_since) values($1, 1987)", [id], null)).toBe(words);
        await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
        expect(await tried(insert, [id, "Seed role", {}], null)).toBe("kept");
      }, { profile: false });
    });

    const tick = "insert into public.member_action_log(user_id, action_key, action_kind) values($1, $2, 'rights') on conflict (user_id, action_key) do nothing";

    it.each([[SEVEN[0], PRACTICE], [MINE, "kept"]])("keeps the key of a tick to what it names (%s)", async (email, words) => {
      const { rows: [{ id: lesson }] } = await client.query("select id from public.member_rights_lessons order by id limit 1");
      await person(email, async ({ id, tried }) => {
        // This edition closes the action log to members: no tick of theirs is taken, proper or not.
        for (const key of [`rights-${lesson}`, "call me at 555-0100"]) expect(await tried(tick, [id, key])).toMatch(/^42501 /);
        // The guard behind that door still judges each row. The log is opened for this transaction only.
        await client.query("grant insert on public.member_action_log to authenticated");
        await client.query("create policy proof_own_ticks on public.member_action_log for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))");
        expect(await tried(tick, [id, `rights-${lesson}`])).toBe("kept");
        for (const key of ["call me at 555-0100", "rights-call-me-at-555-0100", "steward-call-me", ""]) expect([key, await tried(tick, [id, key])]).toEqual([key, words]);
        // A proper tick first, and words in its place afterwards.
        await client.query(tick, [id, `rights-${lesson}`]);
        await client.query("grant update (action_key) on public.member_action_log to authenticated");
        expect(await tried("update public.member_action_log set action_key = $2 where user_id = $1", [id, "call me at 555-0100"])).toBe(words);
        // The functions of the database write other keys, as their owner.
        expect(await tried(tick, [id, "rsvp-an-event"], null)).toBe("kept");
      });
    });

    // The server stores a question to Compass with its own key, so the check of a request never sees it.
    it.each([[SEVEN[0], false], [MINE, true]])("keeps a question to Compass for training only from an ordinary member, also where it was switched on (%s)", async (email, kept) => {
      await person(email, async ({ id }) => {
        const org = "00000000-0000-4000-8000-00000000c16d", request = "00000000-0000-4000-8000-00000000d16d";
        await client.query("set local session_replication_role = replica");
        await client.query("insert into public.organizations(id, slug, name, created_by) values($1, 'fictional-union', 'Fictional Union', $2)", [org, id]);
        await client.query("insert into public.organization_memberships(organization_id, user_id, status) values($1, $2, 'active')", [org, id]);
        await client.query("insert into private.compass_training_organization_consents(organization_id, enabled, notice_version, enabled_by, updated_at) values($1, true, 'compass-training-v1', $2, now() - interval '1 hour')", [org, id]);
        await client.query("insert into private.compass_training_member_consents(organization_id, user_id, enabled, notice_version, updated_at) values($1, $2, true, 'compass-training-v1', now() - interval '1 hour')", [org, id]);
        await client.query("insert into public.member_ai_requests(id, user_id, compass_organization_id, created_at, dispatch_authorized_at) values($1, $2, $3, now(), now())", [request, id, org]);
        await client.query("set local session_replication_role = origin");
        await client.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', true)");
        const { rows } = await client.query("select public.retain_compass_training_pair($1, $2, 'question', 'call me at 555-0100', 'An answer', 'compass-training-v1') as kept", [request, id]);
        expect(rows).toEqual([{ kept }]);
        expect((await client.query("select count(*)::int as n from private.compass_training_samples where user_id = $1", [id])).rows).toEqual([{ n: kept ? 1 : 0 }]);
      });
    });

    it.each([[SEVEN[0], PRACTICE], [MINE, "kept"]])("keeps the line about one's work, the membership year and one's own names out of the settings (%s)", async (email, words) => {
      await person(email, async ({ id, tried }) => {
        await client.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
        await client.query("update public.member_profiles set member_since = 2011 where id = $1", [id]);
        await client.query("set local union_ground.shared_demo_persona_maintenance = 'off'");
        for (const [fields, answer] of [
          [{ role_line: "Call me at 555-0100" }, words], [{ notification_prefs: { "call me at 555-0100": true } }, words],
          // The year has a value before, and clearing it is a change as well.
          [{ member_since: 1987 }, words], [{ member_since: null }, words], [{ member_since: 1987, language: "es" }, words],
          [{ member_since: 2011, language: "es" }, "kept"],
          [{ notification_prefs: { deadlines: false, welcome: true, onboarding: false } }, "kept"], [{ dnd_enabled: true, language: "es" }, "kept"],
        ]) {
          expect([fields, await tried("select public.update_my_member_profile($1, $2)", [id, JSON.stringify(fields)])]).toEqual([fields, answer]);
        }
      });
    });
  });

  // Every read and every other call that a page or a screen can send, so no role
  // finds a page closed by the second file.
  it.each(samplePersonas().map(({ hat, email }) => [hat, email]))("lets %s send every call of the website and the phones that is not on the list", async (_hat, email) => {
    const files = execFileSync("git", ["ls-files", "src", "apps/mobile/src", "apps/mobile/app", "packages"], { encoding: "utf8" }).split("\n")
      .filter((file) => /\.(?:jsx?|tsx?|mjs)$/.test(file) && !/\.test\.|\/testing\/|\.d\.ts$/.test(file));
    const called = new Set(files.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/\brpc\(\s*["'`]([a-z0-9_]+)["'`]/g)].map((match) => match[1])));
    expect(called.size).toBeGreaterThan(800);
    const refused = [];
    for (const name of called) if (await request(`/rpc/${name}`, as(email)) !== "sent") refused.push(name);
    expect(refused.filter((name) => !listed.includes(`/rpc/${name}`))).toEqual([]);
    expect(refused.length).toBeGreaterThan(100);
  }, 120000);

  // The same person with the same role in the same made-up union, once under a
  // demo address and once under an ordinary one. The ordinary one is asked twice,
  // with the second file and after its undo, and has to get the same answer and
  // touch the same tables: that is what "no change for a real union" means here.
  describe.each(samplePersonas().map(({ hat, email }) => [hat, email]))("the 40 calls of the second file, as %s", (hat, demo) => {
    // The demo's organizing desk is worn with the Organizer role.
    const role = hat === "organize" ? "organizer" : hat;
    const ID = "00000000-0000-4000-8000-00000000a26d", SESSION = "00000000-0000-4000-8000-00000000b26d", ORG = "00000000-0000-4000-8000-00000000c26d", CHAPTER = "fictional-role-chapter";
    async function union(email, work) {
      await client.query("begin");
      try {
        await client.query("set local session_replication_role = replica");
        await client.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values($1, $2, '{}', '{}')", [ID, email]);
        await client.query("insert into auth.sessions(id, user_id, created_at, updated_at, aal) values($1, $2, now(), now(), 'aal2')", [SESSION, ID]);
        await client.query("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) values($1, $1, 'Fictional factor', 'totp', 'verified', now(), now())", [ID]);
        await client.query("insert into public.organizations(id, slug, name, created_by) values($1, 'fictional-role-union', 'Fictional Role Union', $2)", [ORG, ID]);
        await client.query("insert into public.chapters(id, name, slug, organization_id, is_default, order_index) values($1, 'Fictional Role Chapter', $1, $2, false, 9978)", [CHAPTER, ORG]);
        await client.query("insert into public.member_profiles(id, full_name, chapter_id) values($1, 'Fictional Person', $2) on conflict (id) do update set chapter_id = excluded.chapter_id", [ID, CHAPTER]);
        await client.query("insert into public.organization_memberships(organization_id, user_id, status) values($1, $2, 'active')", [ORG, ID]);
        await client.query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values($1, $2, 'active')", [ID, CHAPTER]);
        if (hat !== "member") {
          let granted = 0;
          for (const [sql, values] of [
            ["insert into public.organization_role_grants(organization_id, user_id, role, granted_by) values($1, $2, $3, $2)", [ORG, ID, role]],
            ["insert into public.member_roles(user_id, role) values($1, $2)", [ID, role]],
            ["insert into public.member_role_chapters(user_id, role, chapter_id) values($1, $2, $3)", [ID, role, CHAPTER]],
          ]) {
            await client.query("savepoint role");
            try { await client.query(sql, values); granted += 1; await client.query("release savepoint role"); } catch { await client.query("rollback to savepoint role"); }
          }
          expect(granted).toBeGreaterThan(0);
        }
        await client.query("set local session_replication_role = origin");
        await work();
      } finally { await client.query("rollback"); }
    }
    const writes = async () => Object.fromEntries((await client.query(`select schemaname || '.' || relname as name, n_tup_ins + n_tup_upd + n_tup_del as n
      from pg_stat_xact_user_tables where n_tup_ins + n_tup_upd + n_tup_del > 0`)).rows.map(({ name, n }) => [name, Number(n)]));
    const WORDS = "Fictional words 7";
    const GOOD = { p_config: '{"order":[],"hidden":[],"custom":[]}', p_shipping_address: null, p_document_id: null, p_deadline: "2099-01-04", p_incident_date: null, p_acting_role: null, p_occurred_on: null, p_side: "union",
      p_kind: "committee", p_channel: "phone", p_recurrence: "none", p_scope: "chapter", p_repeat_frequency: "monthly", p_timezone: "America/New_York" };
    // What each call answers, and which tables it touched on the way.
    async function ask(email) {
      const { rows } = await client.query(`select p.proname as name, (select jsonb_agg(jsonb_build_object('name', p.proargnames[i], 'type', format_type(a.type, null)) order by i)
        from unnest(p.proargtypes::oid[]) with ordinality a(type, i)) as args from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any($1) order by p.oid::regprocedure::text`, [VISITOR_WRITES]);
      expect(new Set(rows.map(({ name }) => name)).size).toBe(VISITOR_WRITES.length);
      const answers = [];
      for (const { name, args } of rows) {
        const value = ({ name: arg, type }) => {
          if (Object.hasOwn(GOOD, arg)) return GOOD[arg];
          if (type === "uuid") return /org/.test(arg) ? ORG : ID;
          if (type === "jsonb") return "{}";
          if (type.endsWith("[]")) return [];
          if (type === "boolean") return false;
          if (type === "date") return "2026-12-25";
          if (type.startsWith("timestamp")) return "2026-12-25T12:00:00Z";
          if (/int|numeric/.test(type)) return 1;
          return /chapter/.test(arg) ? CHAPTER : /hat|role/.test(arg) ? role : WORDS;
        };
        await client.query("savepoint call");
        const before = await writes();
        let answer = "kept";
        try {
          await client.query("select set_config('request.jwt.claims', $1, true), set_config('request.path', $2, true), set_config('request.method', 'POST', true)", [JSON.stringify({ sub: ID, session_id: SESSION, aal: "aal2", role: "authenticated", email }), `/rpc/${name}`]);
          await client.query("set local role authenticated");
          await client.query("select public.demo_request_audit()");
          await client.query(`select public."${name}"(${args.map((arg, at) => `$${at + 1}::${arg.type}`).join(", ")})`, args.map(value));
          await client.query("reset role");
        } catch (error) { answer = `${error.code} ${error.hint ?? error.message}`.replace(/[0-9a-f-]{36}/g, "id"); }
        // Read before the savepoint goes back: an ended call keeps its counts for the transaction.
        const failed = answer !== "kept";
        if (failed) await client.query("rollback to savepoint call");
        const after = await writes();
        if (!failed) await client.query("rollback to savepoint call");
        await client.query("set local role none");
        answers.push([name, answer, Object.keys(after).filter((table) => after[table] !== (before[table] ?? 0)).sort()]);
      }
      return answers;
    }

    it("are practice for the demo's person, and touch no table", async () => {
      await union(demo, async () => {
        for (const [name, answer, touched] of await ask(demo)) expect([name, answer, touched]).toEqual([name, PRACTICE, []]);
      });
    }, 120000);

    it("answer an ordinary person exactly as before the second file", async () => {
      const email = "ordinary.person@example.org";
      await union(email, async () => {
        const now = await ask(email);
        await client.query(undoRemaining.replace(/^begin;$/m, "").replace(/^commit;$/m, ""));
        expect((await client.query("select count(*)::int as n from pg_trigger where tgname = 'guard_shared_demo_profile_insert'")).rows).toEqual([{ n: 0 }]);
        const before = await ask(email);
        expect(now).toEqual(before);
        expect(now.filter(([, answer]) => answer.includes("practice"))).toEqual([]);
        // The comparison sees saves, not refusals alone.
        expect(now.filter(([, answer, touched]) => answer === "kept" && touched.length).map(([name]) => name)).toContain("save_my_report_preferences");
      });
    }, 120000);
  });

  it("gives an ordinary new account the same profile as before the second file", async () => {
    const id = "00000000-0000-4000-8000-00000000a36d";
    const made = async () => {
      await client.query("savepoint account");
      await client.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values($1, 'new.person@example.org', '{}', '{\"full_name\":\"New Person\"}')", [id]);
      await client.query("insert into public.member_profiles(id, full_name, role_line, member_since) values($1, 'New Person', 'Nurse, night shift', 1999) on conflict (id) do update set role_line = excluded.role_line, member_since = excluded.member_since", [id]);
      const { rows } = await client.query("select to_jsonb(p) - 'created_at' - 'updated_at' as profile from public.member_profiles p where id = $1", [id]);
      await client.query("rollback to savepoint account");
      return rows;
    };
    await client.query("begin");
    try {
      const now = await made();
      expect(now).toHaveLength(1);
      expect(now[0].profile).toMatchObject({ role_line: "Nurse, night shift", member_since: 1999 });
      await client.query(undoRemaining.replace(/^begin;$/m, "").replace(/^commit;$/m, ""));
      expect(now).toEqual(await made());
    } finally { await client.query("rollback"); }
  });

  it("stands in the lifecycle review as it is", async () => {
    const { rows } = await client.query(`select s.kind, s.object_name, r.definition_hash is not distinct from s.definition_hash as reviewed
      from private.account_lifecycle_trigger_surface() s left join private.account_lifecycle_trigger_review r using (kind, schema_name, table_name, object_name)
      where s.object_name in ('a01_guard_shared_demo_action_key', 'guard_shared_demo_profile_insert', 'guard_shared_demo_action_key()', 'guard_shared_demo_personal_data_write()') order by 1, 2`);
    expect(rows).toEqual([
      { kind: "function", object_name: "guard_shared_demo_action_key()", reviewed: true },
      { kind: "function", object_name: "guard_shared_demo_personal_data_write()", reviewed: true },
      { kind: "trigger", object_name: "a01_guard_shared_demo_action_key", reviewed: true },
      { kind: "trigger", object_name: "guard_shared_demo_profile_insert", reviewed: true },
    ]);
  });
});
