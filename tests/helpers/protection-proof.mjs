// The people and places the *-guards-db tests share: organizations with
// chapters, members with and without a role, whole crowds for the small-group
// limits, and one call as one of them. Everything lives in one transaction on
// an owned disposable database; every case rolls back to its own savepoint.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { assertDisposableProofUrl } from "../../scripts/run-required-db-proofs.mjs";
import { scopeFixtureSteward } from "./steward-unit-fixtures.js";

export function protectionProof(name, setUp = async () => {}) {
  let client;
  let order = 180000;
  const q = async (text, values = []) => (await client.query(text, values)).rows;
  const proof = {
    q,
    async one(text, values) { return (await q(text, values))[0]; },

    // An organization with `chapters` chapters: { id, chapters: [id, ...] }.
    async organization({ chapters = 1, kind } = {}) {
      const id = randomUUID();
      const slug = `proof-${id.slice(0, 8)}`;
      await q("insert into public.organizations(id,slug,name) values($1,$2,$2)", [id, slug]);
      if (kind) await q("update public.organizations set kind=$2 where id=$1", [id, kind]);
      const ids = Array.from({ length: chapters }, (_, index) => `${slug}-${index}`);
      for (const chapter of ids) await q("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,$3)", [chapter, id, order++]);
      return { id, chapters: ids };
    },

    // Active members, without a role and without a session.
    async crowd(count, organization, chapter = organization.chapters[0]) {
      const ids = Array.from({ length: count }, () => randomUUID());
      if (!count) return ids;
      await q("insert into auth.users(id,email,email_confirmed_at) select id, id::text || '@example.invalid', now() from unnest($1::uuid[]) id", [ids]);
      await q("update public.member_profiles set chapter_id=$2, full_name='Fictional Member' where id = any($1::uuid[])", [ids, chapter]);
      await q("insert into public.organization_memberships(organization_id,user_id,status) select $2,id,'active' from unnest($1::uuid[]) id on conflict do nothing", [ids, organization.id]);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) select id,$2,'active' from unnest($1::uuid[]) id on conflict do nothing", [ids, chapter]);
      return ids;
    },

    // One person who can sign in. role: a chapter role; organizationRole: a grant for the whole organization.
    async person(organization, { chapter = organization.chapters[0], role, organizationRole, twoStep = true } = {}) {
      const [id] = await proof.crowd(1, organization, chapter);
      const session = randomUUID();
      if (twoStep) await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,$3,now(),now())", [session, id, twoStep ? "aal2" : "aal1"]);
      if (role) {
        await q("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [id, role, chapter]);
        await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [id, role, chapter]);
        if (role === "steward") await scopeFixtureSteward(client, id, chapter);
      }
      if (organizationRole) await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [organization.id, id, organizationRole]);
      return { id, session, aal: twoStep ? "aal2" : "aal1", chapter, organization };
    },

    // One call as a person, as "anon", as "service" or, with null, as the owner of the function
    // without any signed-in person. A refusal leaves nothing behind and comes back as { code, message }.
    async as(who, text, values = [], claims = {}) {
      const role = who === "anon" ? "anon" : who === "service" ? "service_role" : who ? "authenticated" : null;
      await q("savepoint one_call");
      try {
        await q("select set_config('request.jwt.claims', $1, true)", [role ? JSON.stringify({ role, ...(who.id ? { sub: who.id, session_id: who.session, aal: who.aal } : {}), ...claims }) : ""]);
        if (role) await q(`set local role ${role}`);
        const rows = await q(text, values);
        await q("reset role");
        await q("select set_config('request.jwt.claims', '', true)");
        await q("release savepoint one_call");
        return { rows, value: rows[0] ? Object.values(rows[0])[0] : undefined };
      } catch (error) {
        await q("rollback to savepoint one_call");
        await q("release savepoint one_call");
        // A misspelled name is a mistake of the test, never a refusal.
        if (["42703", "42883", "42P01", "42601"].includes(error.code)) throw error;
        return { code: error.code, message: error.message };
      }
    },
    // The same person after giving only a password: two-step sign-in still open.
    halfWay: (person) => ({ ...person, aal: "aal1" }),

    // The same person signed in with a PIN on a shared phone: a restricted session.
    async withPin(person) {
      await q("insert into private.member_pin_sessions(session_id,user_id) values($1,$2) on conflict do nothing", [person.session, person.id]);
      return person;
    },

    setting: (organization, key, value) => q(`insert into public.organization_setting_values(organization_id,setting_key,value) values($1,$2,$3::jsonb)
      on conflict (organization_id,setting_key) do update set value=excluded.value`, [organization.id, key, JSON.stringify(value)]),
  };

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: name });
    await client.connect();
    await q("begin");
    await q("set local statement_timeout = '60s'");
    await q("set local lock_timeout = '15s'");
    await setUp(proof);
  }, 120_000);
  beforeEach(async () => { await q("savepoint one_case"); });
  afterEach(async () => { await q("rollback to savepoint one_case"); await q("reset role"); });
  afterAll(async () => {
    await client?.query("rollback").catch(() => {});
    await client?.end();
  });
  return proof;
}

export const live = process.env.SUPABASE_DB_URL;
let place = 900000;

// One made-up row in any table, valid by type only: triggers and foreign keys
// step aside while it goes in, and the value checks of that table are dropped
// inside this rolled-back transaction. The triggers stand again afterwards. Text carries the mark, so a reader that lets it through shows it;
// a table without text is known by its made-up ids and by a day of its own.
// Returns everything the row can be recognised by.
export async function strayRow(q, table, fixed, mark, day) {
  const columns = await q(`select a.attname as name, format_type(coalesce(nullif(t.typbasetype, 0), a.atttypid), null) as type, a.attnotnull as needed, a.atthasdef as given,
      (select e.enumlabel from pg_enum e where e.enumtypid = a.atttypid order by e.enumsortorder limit 1) as label
    from pg_attribute a join pg_type t on t.oid = a.atttypid
    where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and a.attidentity = ''`, [table]);
  const known = [mark];
  const wordless = !columns.some((column) => /^(text|jsonb?)$/.test(column.type) && !column.label && !(column.name in fixed));
  const value = ({ name, type, label }) => {
    if (name in fixed) return fixed[name];
    if (label) return label;
    if (/time_?zone$/.test(name)) return "America/New_York";
    if (type.endsWith("[]")) return type === "text[]" ? [mark] : [];
    if (type === "uuid") { known.push(randomUUID()); return known.at(-1); }
    if (/^(text|character|citext|name)/.test(type)) return mark;
    if (/^jsonb?$/.test(type)) return JSON.stringify({ note: mark });
    if (/^(timestamp|date)/.test(type)) { if (!wordless || !day) return new Date().toISOString(); known.push(day); return day; }
    if (/^time/.test(type)) return "09:00";
    if (/^order_index$|_number$/.test(name)) return place++;
    if (/^(smallint|integer|bigint|numeric|real|double)/.test(type)) return 1;
    if (type === "boolean") return false;
    if (type === "bytea") return Buffer.from(mark);
    if (type === "inet") return "203.0.113.7";
    if (type === "interval") return "1 day";
    return null;
  };
  // What the table needs, what the caller fixes, and all text for the mark.
  const used = columns.filter((column) => column.name in fixed || (column.needed && !column.given) || (/^(text|jsonb?)$/.test(column.type) && !column.label)
    || (wordless && column.needed && /^(uuid|timestamp|date)/.test(column.type)));
  await q("set constraints all immediate"); // or the open checks of earlier rows would block the change below
  await q("set local session_replication_role = replica");
  const checks = await q("select quote_ident(conname) as name from pg_constraint where conrelid = $1::regclass and contype = 'c'", [table]);
  for (const { name } of checks) await q(`alter table ${table} drop constraint ${name}`);
  await q(`alter table ${table} disable trigger user`); // some sealed records keep theirs even in replica mode
  await q(`insert into ${table}(${used.map((column) => `"${column.name}"`).join(",")}) values(${used.map((_, index) => `$${index + 1}`).join(",")})`, used.map(value));
  await q(`alter table ${table} enable trigger user`);
  await q("set local session_replication_role = origin");
  return known;
}
