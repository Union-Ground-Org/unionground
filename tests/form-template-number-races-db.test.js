// @vitest-environment node
// #9300: two people save a version of one form at the same moment, in two
// organizations and in one. Both saves count, and no number is given twice.
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';
import { shownTemplateVersion } from '../src/lib/formTemplateScope.js';

const prefix = `fr${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const fields = { steps: [{ title: { en: 'Question', es: 'Pregunta' }, fields: [{ key: 'answer', type: 'text', label: { en: 'Answer', es: 'Respuesta' }, required: true }] }] };
const orgs = { a: randomUUID(), b: randomUUID() };
const people = { first: { org: 'a' }, second: { org: 'a' }, neighbour: { org: 'b' } };
for (const person of Object.values(people)) Object.assign(person, { id: randomUUID(), session: randomUUID() });

describe.skipIf(!process.env.SUPABASE_DB_URL)('form template numbers under simultaneous saves', () => {
  const clients = [];
  let setup;
  const connect = async () => {
    const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'form-template-number-races' });
    await client.connect();
    await client.query("set statement_timeout='20s'");
    clients.push(client);
    return client;
  };
  // Opens the person's own transaction and saves; the caller decides when it commits.
  async function save(client, person, key) {
    await client.query('begin');
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: person.id, role: 'authenticated', aal: 'aal2', session_id: person.session })]);
    await client.query('set local role authenticated');
    return (await client.query('select public.upsert_form_template($1,$1,$1,null,null,null,0,1::smallint,true,$2) result', [key, fields])).rows[0].result.version;
  }
  async function together(one, other, key) {
    const [left, right] = [await connect(), await connect()];
    const first = await save(left, one, key);
    const second = save(right, other, key);
    // The second save is on its way while the first is not committed yet.
    await new Promise((resolve) => setTimeout(resolve, 150));
    await left.query('commit');
    const numbers = [first, await second];
    await right.query('commit');
    return numbers;
  }
  beforeAll(async () => {
    setup = await connect();
    await setup.query('begin');
    for (const person of Object.values(people)) await setup.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [person.id, `${prefix}-${person.id}@example.invalid`, { full_name: 'Form race' }]);
    for (const [name, id] of Object.entries(orgs)) {
      await setup.query('insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)', [id, `${prefix}-${name}`, people.first.id]);
      await setup.query("insert into public.chapters(id,name,slug,region,is_default,order_index,organization_id) values($1,$1,$1,'proof',false,9981,$2)", [`${prefix}-${name}`, id]);
    }
    for (const person of Object.values(people)) {
      const org = orgs[person.org];
      const chapter = `${prefix}-${person.org}`;
      await setup.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, person.id]);
      await setup.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [person.id, chapter]);
      await setup.query('update public.member_profiles set chapter_id=$2 where id=$1', [person.id, chapter]);
      await setup.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, person.id]);
      await setup.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [person.id, chapter]);
      await setup.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [person.id, chapter]);
      await setup.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [person.session, person.id]);
      await setup.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Form race','totp','verified',now(),now())", [randomUUID(), person.id]);
    }
    await setup.query('commit');
  }, 60_000);
  afterAll(async () => {
    try {
      // Later proofs expect a database without organizations.
      await setup.query('rollback');
      await setup.query('delete from public.form_templates where key like $1', [`${prefix}%`]);
      const users = Object.values(people).map((person) => person.id);
      // The grants go first with the row triggers off: an organization never
      // gives up its last administrator, and here the organization goes too.
      await setup.query('begin');
      await setup.query('set local session_replication_role=replica');
      for (const table of ['organization_role_grants', 'member_role_chapters', 'member_roles', 'member_chapter_memberships', 'organization_memberships']) {
        await setup.query(`delete from public.${table} where user_id=any($1::uuid[])`, [users]);
      }
      await setup.query('delete from public.dues_member_subjects where organization_id=any($1::uuid[])', [Object.values(orgs)]);
      await setup.query('commit');
      await setup.query('delete from auth.users where id=any($1::uuid[])', [users]);
      await setup.query('delete from public.chapters where organization_id=any($1::uuid[])', [Object.values(orgs)]);
      await setup.query('delete from public.organizations where id=any($1::uuid[])', [Object.values(orgs)]);
      expect((await setup.query('select count(*)::int n from public.organizations where id=any($1::uuid[])', [Object.values(orgs)])).rows[0].n).toBe(0);
    } finally {
      await Promise.all(clients.map((client) => client.end()));
    }
  }, 60_000);

  it('gives two organizations their own first version, whoever commits first', async () => {
    const key = `${prefix}_two`;
    const [ours, theirs] = await together(people.first, people.neighbour, key);
    expect([ours, theirs].map(shownTemplateVersion)).toEqual([1, 1]);
    expect(ours).not.toBe(theirs);
    const rows = (await setup.query('select organization_id,version from public.form_templates where key=$1 and active', [key])).rows;
    expect(new Map(rows.map((row) => [row.organization_id, row.version]))).toEqual(new Map([[orgs.a, ours], [orgs.b, theirs]]));
  }, 60_000);

  it('gives two administrators of one organization versions 1 and 2, with only the later one active', async () => {
    const key = `${prefix}_one`;
    const [first, second] = await together(people.first, people.second, key);
    expect([first, second].map(shownTemplateVersion)).toEqual([1, 2]);
    expect((await setup.query('select version from public.form_templates where key=$1 and active', [key])).rows).toEqual([{ version: second }]);
  }, 60_000);
});
