// #9276: retained probes, narrowed to this class and made strict.
// Run exclusively inside run-local-disposable-db.mjs a disposable host. All rows roll back.
import assert from 'node:assert/strict';
import { randomUUID as uuid, randomBytes, createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { protectArguments, revealRow } from '../../api/_lib/sensitiveContent.js';
import { sensitiveKeyring } from '../../api/_lib/sensitiveDataCrypto.js';
import { assertDisposableProofUrl } from '../run-required-db-proofs.mjs';
import { assertFirstCallResponseEqual, GENERATED_IDENTITY_COLUMNS } from '../lib/private-key-isolation-proof.mjs';

const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false });
const out = process.env.C306_OUTPUT;
assert(out, 'C306_OUTPUT must be an external scratch path');
const results = [];
const sourceFileSha256 = `sha256:${createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex')}`;
const sessions = {};
const candidates = ["create_my_organization", "clear_organization_catalog_placement", "set_organization_catalog_placement", "create_organization_coordination_record", "transition_organization_coordination_record", "create_member_mentorship_pair", "save_member_mentorship_goal", "record_member_hr_contact", "save_organization_onboarding_step", "save_organization_analytics_layout", "respond_chapter_handshake", "countersign_chapter_handshake", "close_chapter_handshake", "share_chapter_handshake_document", "request_chapter_handshake", "create_chapter_handshake_offer", "request_partner_founder_invitation", "alert_member_emergency_steward", "vouch_for_organization_claims", "create_member_accommodation_request", "send_connected_workflow_message", "vote_organization_coalition_decision"];
const O = ['e1b8374d-a54a-49b2-9c4e-dee6a8eef66e', uuid()];
const C = ['c306-pine', 'c306-elm', 'c306-cedar'];
const U = ['e68fb07e-40e1-42f6-b7e2-d3cd196d6040', '65c5225c-106f-4632-b6c1-2d129c0f0271', uuid(), uuid()];
const A = U[0], B = U[2], member = U[1];
// Fixed synthetic values pair the old stored receipts with their original inputs.
// This proof needs archived identifier shapes, not a runtime hash.
const FIXTURE_KEY = '00000000-0000-4000-8000-000000000076';
const FIXTURE_MENTORSHIP_PAIR = '94dcde38-2201-4f22-abf7-a663660387e6';
const LEGACY_FIXTURE_KEYS = Object.freeze({
  create_my_organization: '714583d9-e335-1145-be16-60582a5d1121',
  clear_organization_catalog_placement: '686f3bcb-5671-a9a2-669a-01049fb5024a',
  set_organization_catalog_placement: '686f3bcb-5671-a9a2-669a-01049fb5024a',
  create_organization_coordination_record: '5bb84950-7f07-10df-f59d-69c1648ea452',
  transition_organization_coordination_record: '7121b65d-5ef2-31b4-d14f-bf492eaecb79',
  create_member_mentorship_pair: '0d587537-76f0-261c-c9d2-f489213aab24',
  save_member_mentorship_goal: '979a2add-74f6-31a9-ea1f-1ba7af53a341',
  record_member_hr_contact: '9eccdd43-2619-8ac7-a9bb-6d4d02f50360',
  save_organization_onboarding_step: '48fdeca6-1e9c-7bf6-a0c9-1987bd01b459',
  save_organization_analytics_layout: 'bf970af6-9f91-9d60-a86d-a8529611f7a9',
  chapterHandshake: '8207a877-5b36-e3e3-33bc-36b2f3544a40',
  create_chapter_handshake_offer: '959f26a3-8dfd-96e5-c32b-ff4aeb57babc',
  request_partner_founder_invitation: '5841ef1b-195f-8948-e8fc-22e45dc95d61',
  vote_organization_coalition_decision: '813db241-0c3e-8730-f08b-3af21a6d1828',
  alert_member_emergency_steward: 'df1c896f-85c5-b52a-e707-867c4f3c3323',
});
const fixtureIdentifiers = new Set([...O, ...C, ...U]);
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const val = async (sql, args = []) => (await q(sql, args))[0];
const strings = value => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];
function rememberFixtureIdentifiers(row) {
  for (const [key, value] of Object.entries(row)) if (key === 'id' || key.endsWith('_id') || key === 'slug' || key === 'idempotency_key') {
    for (const id of strings(value)) fixtureIdentifiers.add(id);
  }
}
async function identitySnapshot() {
  const selects = Object.entries(GENERATED_IDENTITY_COLUMNS).flatMap(([table, columns]) => columns.map(column =>
    `select '${table}' as "table", '${column}' as "column", ${column}::text as value from ${table} where ${column} is not null`));
  return q(selects.join(' union all '));
}
async function seed(table, data) {
  assert(/^(public|private)\.[a-z_]+$/.test(table));
  const cols = Object.keys(data);
  await q('savepoint fixture_seed');
  await q('set local session_replication_role=replica');
  try { const result = (await q(`insert into ${table}(${cols.join(',')}) values (${cols.map((_, i) => `$${i + 1}`).join(',')}) returning *`, Object.values(data)))[0]; rememberFixtureIdentifiers(result); await q('set local session_replication_role=origin'); await q('release savepoint fixture_seed'); return result; }
  catch (error) { await q('rollback to savepoint fixture_seed'); throw error; }
}
async function act(user, sql, args = [], inspect = null, keep = false, identityEvidence = null) {
  await q('savepoint rpc');
  let result;
  try {
    if (identityEvidence) Object.assign(identityEvidence, { before: await identitySnapshot(), protected: [...fixtureIdentifiers, ...strings(args)] });
    await q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: 'authenticated', aal: 'aal2', session_id: sessions[user] })]);
    await q('set local role authenticated');
    result = { ok: true, value: (await q(`select ${sql} as v`, args))[0].v };
    await q('reset role');
    if (inspect) result.effect = await inspect();
    if (identityEvidence) identityEvidence.after = await identitySnapshot();
    if (keep) await q('release savepoint rpc'); else await q('rollback to savepoint rpc');
  } catch (error) {
    await q('rollback to savepoint rpc');
    result = { ok: false, code: error.code, message: error.message, detail: error.detail ?? null, hint: error.hint ?? null };
  }
  return result;
}
function success(r) { assert(r.ok, JSON.stringify(r)); return r.value; }
async function probe(name, run) {
  if (process.env.C306_ONLY && !name.match(new RegExp(process.env.C306_ONLY))) return;
  await q('savepoint candidate');
  try {
    // Read the installed newest function, including migration-generated wrappers.
    const defs = await q("select p.oid::regprocedure::text signature,pg_get_functiondef(p.oid) definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=$1 order by 1", [name.split('/')[0]]);
    appendFileSync(`${out}.definitions.txt`, JSON.stringify({ name, defs }) + '\n');
    assert.equal(defs.length, 1, 'each class member has one reviewed signature');
    const input = await val("select pg_get_function_identity_arguments(p.oid) arguments from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=$1", [name]);
    const measured = await run();
    const absentFresh = measured.absentFresh ?? measured.absent;
    const presentFresh = measured.presentFresh ?? measured.present;
    assertFirstCallResponseEqual({ presentFresh, absentFresh, firstCallIdentityEvidence: measured.firstCallIdentityEvidence }, name);
    const r = { name, signature: `${name}(${input.arguments})`, ...measured, absentFresh, presentFresh, firstCallResponseEqual: true };
    results.push(r); appendFileSync(`${out}.jsonl`, JSON.stringify(r) + '\n');
    process.stdout.write(`${name}: ${r.verdict}\n`);
  } catch (error) {
    const r = { name, verdict: 'SETUP-ERROR', error: error.message, code: error.code, stack: error.stack };
    results.push(r); appendFileSync(`${out}.jsonl`, JSON.stringify(r) + '\n');
    process.stdout.write(`${name}: SETUP-ERROR ${error.message}\n`);
  } finally { await q('rollback to savepoint candidate'); }
}
const rec = (org, user, kind, extra = {}) => seed('public.organization_coordination_records', {
  id: uuid(), organization_id: org, created_by: user, kind, title: 'Fictional Probe record', status: 'active', idempotency_key: uuid(), ...extra,
});
const audit = (key) => seed('public.organization_audit_ledger', { organization_id: O[1], domain: 'administration', event_type: 'c306_probe', action: 'create', entity_type: 'organization', idempotency_key: key });

async function fixtureEdit(sql, args = []) {
  await q('set local session_replication_role=replica');
  try { return await q(sql, args); } finally { await q('set local session_replication_role=origin'); }
}
async function pairedOnce(user, sql, args, table, insert, alias) {
  const name = /public\.([a-z_]+)\(/.exec(sql)?.[1];
  assert(candidates.includes(name), 'fresh comparison requires its reviewed producer name');
  const firstCallIdentityEvidence = { absent: {}, present: {} };
  const absentFresh = await act(user, sql, args, null, false, firstCallIdentityEvidence.absent); success(absentFresh);
  const row = await insert();
  assert(row?.id, 'the foreign fixture must have its own identity');
  if (alias) {
    const field = 'idempotency_key' in row ? 'idempotency_key' : 'id';
    await fixtureEdit(`update ${table} set ${field}=$1 where id=$2`, [alias, row.id]);
    row[field] = alias;
  }
  rememberFixtureIdentifiers(row);
  const identity = { id: row.id, ...(row.organization_id ? { organization_id: row.organization_id } : {}) };
  const read = () => q(`select to_jsonb(t) row from ${table} t where to_jsonb(t) @> $1::jsonb`, [JSON.stringify(identity)]);
  const before = await read(); assert.equal(before.length, 1);
  // A fresh valid operation must work even with the foreign legacy key present.
  const presentFresh = await act(user, sql, args, null, true, firstCallIdentityEvidence.present); success(presentFresh);
  assertFirstCallResponseEqual({ presentFresh, absentFresh, firstCallIdentityEvidence }, name, `${name}: complete fresh pair`);
  const present = await act(user, sql, args); success(present);
  assert.deepEqual(await read(), before, 'all foreign columns must remain unchanged');
  await q('savepoint absent_foreign');
  await fixtureEdit(`delete from ${table} t where to_jsonb(t) @> $1::jsonb`, [JSON.stringify(identity)]);
  const absent = await act(user, sql, args); success(absent);
  // No UUID, error, field, timestamp or receipt is removed or normalized.
  // Compare the SAME real own receipt/row with the foreign key present/absent.
  assert.deepEqual(present, absent);
  await q('rollback to savepoint absent_foreign; release savepoint absent_foreign');
  const after = await read(); assert.deepEqual(after, before);
  return { verdict: 'PROVEN', controlPassed: true, responseEqual: true, foreignUnchanged: true,
    absentFresh, presentFresh, firstCallIdentityEvidence, present, absent, foreignBefore: before, foreignAfter: after };
}

async function paired(user, sql, args, table, insert, legacyAlias) {
  assert(legacyAlias, 'a historical comparison requires a fixture key');
  await q('savepoint raw_key_pair');
  const rawKeyPair = await pairedOnce(user, sql, args, table, insert);
  await q('rollback to savepoint raw_key_pair; release savepoint raw_key_pair');
  const result = await pairedOnce(user, sql, args, table, insert, legacyAlias);
  return { ...result, rawKeyPair, legacyAlias };
}

await db.connect();
try {
  await q('begin'); await q("set local statement_timeout='30s'");
  if (process.env.C306_APPLY_DELTA) {
    const migration = readFileSync(process.env.C306_APPLY_DELTA, 'utf8');
    await q(migration.slice(migration.indexOf('-- Remaining #9276')).replace(/commit;\s*$/i, ''));
  }
  for (let i = 0; i < 2; i++) await q('insert into public.organizations(id,slug,name) values($1,$2,$3)', [O[i], `probe-fictional-${i}`, `Fictional Probe ${i}`]);
  for (let i = 0; i < 3; i++) await q('insert into public.chapters(id,slug,name,region,organization_id,order_index) values($1,$1,$2,$3,$4,$5)', [C[i], `Fictional Probe Chapter ${i}`, 'proof', O[i === 2 ? 1 : 0], 9990 + i]);
  for (let i = 0; i < U.length; i++) {
    const chap = i < 2 || i === 4 ? C[0] : i === 5 ? C[1] : C[2];
    const org = i === 2 || i === 3 ? O[1] : O[0];
    await q('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [U[i], `c306-${i}@example.invalid`]);
    await q('update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1', [U[i], chap, `Fictional Probe Person ${i}`]);
    await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing", [org, U[i]]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now()) on conflict do nothing", [U[i], chap]);
    sessions[U[i]] = uuid();
    await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [sessions[U[i]], U[i]]);
    await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [uuid(), U[i]]);
    if (i === 0 || i === 2 || i === 4) {
      await q("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2)", [U[i], chap]);
      await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'admin',$2)", [U[i], chap]);
    }
    if (i === 0 || i === 2) for (const role of ['admin', 'coordinator', 'vp', 'steward', 'advisor']) await q('insert into public.organization_role_grants(user_id,organization_id,role) values($1,$2,$3)', [U[i], org, role]);
  }

  // C. Global create/update ids and operation keys: compare a real valid creation to the refusal.
  for (const name of ['create_my_organization', 'clear_organization_catalog_placement', 'set_organization_catalog_placement', 'create_organization_coordination_record', 'transition_organization_coordination_record', 'create_member_mentorship_pair', 'save_member_mentorship_goal', 'record_member_hr_contact', 'save_organization_onboarding_step', 'save_organization_analytics_layout']) await probe(name, async () => {
    const key = FIXTURE_KEY; let sql, args, insert;
    if (['create_my_organization', 'clear_organization_catalog_placement', 'set_organization_catalog_placement'].includes(name)) {
      sql = name === 'create_my_organization' ? "public.create_my_organization('Fictional New Probe',$1)" : name === 'clear_organization_catalog_placement' ? "public.clear_organization_catalog_placement('admin',$2,$1)" : "public.set_organization_catalog_placement('admin',$2,null,null,null,true,$1)";
      args = name === 'create_my_organization' ? [key] : [key, O[0]]; insert = () => audit(key);
    } else if (name === 'create_organization_coordination_record') {
      sql = "public.create_organization_coordination_record('mission','Fictional mission','','staff',null,null,null,'{}',$1)"; args = [key]; insert = () => rec(O[1], B, 'mission', { idempotency_key: key });
    } else if (name === 'transition_organization_coordination_record') {
      const own = await rec(O[0], A, 'mission'); const foreign = await rec(O[1], B, 'mission');
      sql = "public.transition_organization_coordination_record($1,'pause','{}',0,$2)"; args = [own.id, key];
      insert = () => seed('public.organization_coordination_events', { record_id: foreign.id, organization_id: O[1], actor_user_id: B, event_type: 'paused', idempotency_key: key });
    } else if (name === 'create_member_mentorship_pair') {
      sql = "public.create_member_mentorship_pair($1,$2,current_date,$3)"; args = [A, member, key];
      insert = () => seed('public.member_mentorship_pairs', { id: key, organization_id: O[1], mentor_user_id: B, mentee_user_id: U[3], created_by: B });
    } else if (name === 'save_member_mentorship_goal') {
      const own = await seed('public.member_mentorship_pairs', { id: FIXTURE_MENTORSHIP_PAIR, organization_id: O[0], mentor_user_id: A, mentee_user_id: member, created_by: A });
      const foreign = await seed('public.member_mentorship_pairs', { id: uuid(), organization_id: O[1], mentor_user_id: B, mentee_user_id: U[3], created_by: B });
      sql = "public.save_member_mentorship_goal($1,$2,'Fictional goal',false,$3)"; args = [own.id, key, uuid()];
      insert = () => seed('public.member_mentorship_goals', { id: key, organization_id: O[1], pair_id: foreign.id, title: 'Fictional foreign goal', created_by: B });
    } else if (name === 'record_member_hr_contact') {
      // #13841: a contact for another member needs a steward who covers them,
      // so A is that member's unit steward for this probe only.
      await q("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2) on conflict do nothing", [A, C[0]]);
      await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2) on conflict do nothing", [A, C[0]]);
      const unit = (await val('select id from private.chapter_units where chapter_id=$1 order by is_default desc,id limit 1', [C[0]])).id;
      await q("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'steward',$3) on conflict(user_id,chapter_id,role) do update set unit_id=excluded.unit_id,committee_id=null,legacy_chapter_coverage=false", [A, C[0], unit]);
      await q('insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3) on conflict do nothing', [unit, C[0], member]);
      sql ="public.record_member_hr_contact($1,'email','Fictional purpose','reached','',now(),null,$2)"; args = [member, key];
      insert = () => seed('public.member_hr_contacts', { id: key, organization_id: O[1], member_user_id: U[3], actor_user_id: B, channel: 'email', purpose: 'Fictional foreign purpose', disposition: 'reached', occurred_at: new Date() });
    } else if (name === 'save_organization_onboarding_step') {
      sql = "public.save_organization_onboarding_step($1,'Fictional step','',987,true,$2)"; args = [key, uuid()];
      insert = () => seed('public.organization_onboarding_steps', { id: key, organization_id: O[1], title: 'Fictional foreign step', position: 987, created_by: B });
    } else {
      sql = "public.save_organization_analytics_layout($1,'Fictional layout','personal',null,$2,$3)";
      args = [key, JSON.stringify({ datasetId: 'organization:chapter-health', chartType: 'bar', title: 'Fictional chart' }), uuid()];
      insert = () => seed('public.organization_analytics_layouts', { id: key, organization_id: O[1], owner_user_id: B, scope: 'personal', name: 'Fictional foreign layout', spec: '{}' });
    }
    const tables = {
      create_my_organization: 'public.organization_audit_ledger', clear_organization_catalog_placement: 'public.organization_audit_ledger',
      set_organization_catalog_placement: 'public.organization_audit_ledger', create_organization_coordination_record: 'public.organization_coordination_records',
      transition_organization_coordination_record: 'public.organization_coordination_events', create_member_mentorship_pair: 'public.member_mentorship_pairs',
      save_member_mentorship_goal: 'public.member_mentorship_goals', record_member_hr_contact: 'public.member_hr_contacts',
      save_organization_onboarding_step: 'public.organization_onboarding_steps', save_organization_analytics_layout: 'public.organization_analytics_layouts',
    };
    const legacyAlias = LEGACY_FIXTURE_KEYS[name];
    const result = await paired(A, sql, args, tables[name], insert, legacyAlias);
    if (name === 'save_organization_analytics_layout') {
      // A3: a fresh operation key must update the row allocated for the same
      // caller-supplied ID, even though its stored ID is derived.
      const update = await act(A, sql, [key, args[1], uuid()]);
      assert.equal(success(update).id, result.presentFresh.value.id);
      assert.deepEqual(await q('select to_jsonb(t) row from public.organization_analytics_layouts t where id=$1 and organization_id=$2', [legacyAlias, O[1]]), result.foreignBefore);
      result.updateControl = update;
    }
    if (name === 'create_my_organization') {
      const legacy = uuid();
      await seed('public.organization_audit_ledger', { organization_id: O[0], actor_user_id: A, domain: 'administration', event_type: 'organization_self_created', action: 'create', entity_type: 'organization', idempotency_key: legacy, metadata: JSON.stringify({ chapterId: C[0] }) });
      const replay = await act(A, sql, [legacy]);
      assert.equal(success(replay).organizationId, O[0]); assert.equal(replay.value.idempotent, true);
      result.legacyControl = replay;
    }
    return result;
  });

  await probe('vote_organization_coalition_decision', async () => {
    const key = FIXTURE_KEY;
    const coalition = await rec(O[0], A, 'coalition');
    const foreignCoalition = await rec(O[1], B, 'coalition');
    const campaign = await rec(O[0], A, 'coalition_campaign', { parent_id: coalition.id });
    const foreignCampaign = await rec(O[1], B, 'coalition_campaign', { parent_id: foreignCoalition.id });
    const subject = await rec(O[0], A, 'coalition_work_item', { parent_id: campaign.id });
    const foreignSubject = await rec(O[1], B, 'coalition_work_item', { parent_id: foreignCampaign.id });
    for (const org of O) await seed('public.organization_coordination_organization_participants', { record_id: campaign.id, organization_id: org, role: 'member', status: 'active' });
    await seed('public.organization_coordination_organization_participants', { record_id: foreignCampaign.id, organization_id: O[1], role: 'owner', status: 'active' });
    const decision = (record, item, org, user) => seed('public.organization_coalition_decisions', { campaign_id: record.id, subject_record_id: item.id, proposing_organization_id: org, proposed_by: user, title: 'Fictional coalition decision', action: 'pause_work', required_approvals: 2, idempotency_key: uuid() });
    const own = await decision(campaign, subject, O[0], A);
    const foreign = await decision(foreignCampaign, foreignSubject, O[1], B);
    return paired(A, "public.vote_organization_coalition_decision($1,'abstain','',$2)", [own.id, key], 'public.organization_coalition_decision_votes', () => seed('public.organization_coalition_decision_votes', { decision_id: foreign.id, organization_id: O[1], voter_user_id: B, vote: 'abstain', idempotency_key: key }), LEGACY_FIXTURE_KEYS.vote_organization_coalition_decision);
  });

  const office = async (id = 'c306-office') => seed('public.union_orgs', { id, olms_file_number: 799003001, name: 'Fictional Probe Office', affiliation: 'SYNTHETIC', level: 'local', city: 'Springfield', state: 'IL', sector_tags: ['transit'], enrichment_status: 'no_web_presence', atlas_manifest_sha: 'c306-local-proof' });
  const handshake = (catalog, chapter, receiving, status = 'active', requester = A) => seed('public.chapter_handshakes', { chapter_id: chapter, receiving_chapter_id: receiving, partner_org_id: catalog, title: 'Fictional handshake', purpose: 'Fictional document exchange', data_scope: 'docs_only', status, requested_by: requester, receiver_signed_by: B, receiver_signed_at: new Date() });
  for (const name of ['respond_chapter_handshake', 'countersign_chapter_handshake', 'close_chapter_handshake', 'share_chapter_handshake_document', 'request_chapter_handshake', 'create_chapter_handshake_offer', 'request_partner_founder_invitation']) await probe(name, async () => {
    await office(); const key = FIXTURE_KEY; let sql, args;
    const foreignHandshake = await handshake('c306-office', C[2], C[1], 'active', B);
    if (name === 'request_chapter_handshake') {
      await seed('public.chapter_union_org_bindings', { chapter_id: C[2], union_org_id: 'c306-office', status: 'verified', verified_by: B, verified_at: new Date() });
      await seed('public.organization_network_directory_profiles', { organization_id: O[1], display_name: 'Fictional Probe Partner', visibility: 'directory', contact_mode: 'disabled' });
      sql = "public.request_chapter_handshake('c306-office','Fictional request','Fictional purpose','docs_only',$1)"; args = [key];
    } else if (name === 'create_chapter_handshake_offer') {
      sql = "public.create_chapter_handshake_offer('admin',$1,'c306-office','Fictional offer','Fictional purpose','docs_only',$2)"; args = [C[0], key];
    } else if (name === 'request_partner_founder_invitation') {
      sql = "public.request_partner_founder_invitation('admin',$1,'c306-office',null,'Fictional Contact','c306-contact@example.invalid','en',$2)"; args = [C[0], key];
    } else {
      const h = name === 'respond_chapter_handshake' ? await handshake('c306-office', C[2], C[0], 'requested', B) : await handshake('c306-office', C[0], C[2], name === 'countersign_chapter_handshake' ? 'accepted' : 'active');
      sql = `public.${name}($1,${name === 'respond_chapter_handshake' ? "'decline'," : ''}${name === 'share_chapter_handshake_document' ? '$3,' : ''}$2)`; args = [h.id, key];
      if (name === 'share_chapter_handshake_document') {
        const doc = await seed('public.chapter_documents', { chapter_id: C[0], title: 'Fictional doc', document_type: 'other', status: 'published', visibility: 'chapter', created_by: A }); args.push(doc.id);
      }
    }
    const table = name === 'create_chapter_handshake_offer' ? 'private.chapter_handshake_offers' : name === 'request_partner_founder_invitation' ? 'private.chapter_partner_invitation_requests' : 'public.chapter_handshake_events';
    const insert = async () => {
    if (name === 'create_chapter_handshake_offer') return seed('private.chapter_handshake_offers', { organization_id: O[1], chapter_id: C[2], union_org_id: 'c306-office', title: 'Fictional foreign offer', purpose: 'Fictional purpose', data_scope: 'docs_only', expires_at: new Date(Date.now() + 86400000), idempotency_key: key, created_by: B });
    else if (name === 'request_partner_founder_invitation') return seed('private.chapter_partner_invitation_requests', { organization_id: O[1], chapter_id: C[2], union_org_id: 'c306-office', contact_name: 'Fictional Contact', contact_email: 'c306-foreign@example.invalid', locale: 'en', idempotency_key: key, created_by: B });
    else return seed('public.chapter_handshake_events', { handshake_id: foreignHandshake.id, idempotency_key: key, actor: B, actor_chapter_id: C[2], transition: 'closed', from_status: 'active', to_status: 'closed' });
    };
    return paired(A, sql, args, table, insert, LEGACY_FIXTURE_KEYS[name] ?? LEGACY_FIXTURE_KEYS.chapterHandshake);
  });


  await probe('alert_member_emergency_steward', async () => {
    const key = FIXTURE_KEY;
    await seed('public.member_emergency_checklists', { organization_id: O[0], member_user_id: member, scenario: 'unsafe_work', status: 'draft' });
    const sql = "public.alert_member_emergency_steward('unsafe_work',array[0]::integer[],'',$1)";
    const absent = await act(member, sql, [key]); success(absent);
    const foreign = success(await act(U[3], sql, [key], null, true));
    // The unchanged HR writer can plant any raw UUID, including the
    // caller's old predictable derived receipt. Neither requires a hash attack.
    const alias = LEGACY_FIXTURE_KEYS.alert_member_emergency_steward;
    for (const raw of [key, alias]) success(await act(B,
      "public.save_organization_hr_directory('Fictional HR','','','','','','',true,$1)", [raw], null, true));
    const read = () => q('select to_jsonb(c) row from public.member_emergency_checklists c where organization_id=$1 union all select to_jsonb(e) from public.member_support_events e where organization_id=$1 order by row', [O[1]]);
    const before = await read();
    const present = await act(member, sql, [key]); success(present);
    assert.deepEqual(present, absent); assert.deepEqual(await read(), before);
    return { verdict: 'PROVEN', controlPassed: true, responseEqual: true, foreignUnchanged: true, absent, present, foreign, legacyAlias: alias, foreignBefore: before, foreignAfter: await read() };
  });

  await probe('vouch_for_organization_claims', async () => {
    const key = uuid(); const id = uuid(); const sql = "public.vouch_for_organization_claims('admin',$1,$2::uuid[],$3)"; const args = [O[0], [id], key];
    const absent = await act(A, sql, args); assert.equal(absent.message, 'verified catalog identity required');
    await seed('private.catalog_review_events', { event_type: 'claim_vouched', actor_kind: 'organization_admin', actor_user_id: B, subject_kind: 'claim', organization_id: O[1], idempotency_key: key });
    const before = await q('select to_jsonb(e) row from private.catalog_review_events e where idempotency_key=$1', [key]);
    const present = await act(A, sql, args); assert.deepEqual(present, absent);
    const after = await q('select to_jsonb(e) row from private.catalog_review_events e where idempotency_key=$1', [key]); assert.deepEqual(after, before);
    // Valid own receipt branch: a previously vouched claim belongs to this verifier.
    await q('delete from private.catalog_review_events where idempotency_key=$1', [key]);
    await seed('private.organization_claims', { id, unlisted_name: 'Fictional Probe Organization', organization_id: O[1], claimant_user_id: B, claimant_name: 'Fictional Claimant', claimant_title: 'Coordinator', claimant_email: 'c306-claimant@example.invalid', claimant_email_scope: 'ab'.repeat(32), locale: 'en', attestation_version: 'claim-attest/1', attested_at: new Date(), status: 'approved', email_confirmed_at: new Date(), reviewed_at: new Date(), closed_at: new Date(), verifier_kind: 'sibling_organization', verification_method: 'sibling_handshake', vouching_organization_id: O[0] });
    await seed('private.catalog_review_events', { event_type: 'claim_vouched', actor_kind: 'organization_admin', actor_user_id: A, subject_kind: 'claim', claim_id: id, organization_id: O[1], idempotency_key: key });
    const control = await act(A, sql, args); assert.equal(success(control).idempotent, true);
    return { verdict: 'PROVEN', controlPassed: true, responseEqual: true, foreignUnchanged: true, control, absent, present, foreignBefore: before, foreignAfter: after };
  });


  await probe('create_member_accommodation_request', async () => {
    const key = uuid();
    const ring = sensitiveKeyring('saas', { SENSITIVE_DATA_KEYS: JSON.stringify({ v1: randomBytes(32).toString('base64') }), SENSITIVE_DATA_ACTIVE_KEY: 'v1' });
    async function call(user, org, keep = false) {
      const protectedValue = protectArguments('create_member_accommodation_request', { p_idempotency_key: key, p_request_type: 'schedule', p_description: 'Fictional private accommodation' }, org, ring);
      await q("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)");
      await q('set local role service_role');
      const ticket = await val('select public.stage_sensitive_write($1,$2,$3,$4) id', [user, protectedValue.p_operation, protectedValue.p_arguments, protectedValue.p_envelopes]);
      await q('reset role'); await q("select set_config('request.jwt.claims','',true)");
      return act(user, 'public.write_sensitive_content($1,$2,$3,$4)', [protectedValue.p_operation, protectedValue.p_arguments, protectedValue.p_envelopes, ticket.id], null, keep);
    }
    const absent = await call(member, O[0]); assert.equal(success(absent).id, key);
    const foreign = await call(U[3], O[1], true); assert.equal(success(foreign).id, key);
    const read = () => q('select to_jsonb(a) row from public.member_accommodation_requests a where organization_id=$1 and id=$2', [O[1], key]);
    const before = await read();
    const present = await call(member, O[0], true); assert.deepEqual(present, absent);
    const own = (await q('select * from public.member_accommodation_requests where organization_id=$1 and id=$2', [O[0], key]))[0];
    assert.equal(revealRow('member_accommodation_requests', own, ring).description, 'Fictional private accommodation');
    assert.deepEqual(await read(), before);
    return { verdict: 'PROVEN', controlPassed: true, responseEqual: true, foreignUnchanged: true, absent, present, foreignBefore: before, foreignAfter: await read(), note: 'Real encrypted envelope/ticket used via write_sensitive_content; plaintext rejection is not counted.' };
  });


  await probe('send_connected_workflow_message', async () => {
    await q("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [A, C[0]]);
    await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [A, C[0]]);
    await seed('public.member_events', { id: 'c306-message-event', chapter_id: C[0], title: 'Fictional message event', starts_at: new Date(Date.now() + 86400000), location: 'Fictional room', summary: 'Fictional consent control', order_index: 1, organizer_id: A });
    await seed('public.member_event_rsvps', { event_id: 'c306-message-event', user_id: member, status: 'going' });
    success(await act(member, "public.set_member_event_contact_opt_in('c306-message-event',true,$1)", [A], null, true));
    const control = await act(A, "public.send_connected_workflow_message('event','c306-message-event',$1::uuid[],'Fictional consenting message',$2,null,null)", [[member], uuid()]);
    assert.equal(success(control).sent, 1);
    const request = uuid(); const recipient = U[3]; const missingSource = uuid();
    const args = [missingSource, [recipient], request];
    const sql = "public.send_connected_workflow_message('task',$1,$2::uuid[],'Fictional message',$3,null,null)";
    const absent = await act(A, sql, args); assert.equal(absent.message, 'source unavailable');
    const { key } = await val('select md5($1::text || $2 || $3::text)::uuid key', [request, ':', recipient]);
    await audit(key);
    const before = await q('select to_jsonb(l) row from public.organization_audit_ledger l where idempotency_key=$1', [key]);
    const present = await act(A, sql, args); assert.deepEqual(present, absent);
    const after = await q('select to_jsonb(l) row from public.organization_audit_ledger l where idempotency_key=$1', [key]); assert.deepEqual(after, before);
    return { verdict: 'PROVEN', controlPassed: true, responseEqual: true, foreignUnchanged: true, control, absent, present, foreignBefore: before, foreignAfter: after };
  });


  if (!process.env.C306_ONLY) assert.equal(results.length, candidates.length, 'every research candidate must be attempted');
} finally {
  await q('rollback'); await db.end();
  writeFileSync(`${out}.json`, JSON.stringify({ source: process.env.C306_SOURCE, sourceFileSha256, candidates, results }, null, 2) + '\n');
}
if (results.some((r) => r.verdict !== 'PROVEN')) process.exitCode = 1;
