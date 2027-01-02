// @vitest-environment node
// Ledger 1674: an already-unpublished rating must serialize its archive with
// replacement publication. Two transactions, no committed fixture or sleeps.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

describe.skipIf(!process.env.SUPABASE_DB_URL)('civic unpublished archive assessment lock', () => {
  let holder; let writer;
  beforeAll(async () => {
    const connectionString = assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    holder = new pg.Client({ connectionString, application_name: 'civic-1674-assessment-holder' });
    writer = new pg.Client({ connectionString, application_name: 'civic-1674-archive-writer' });
    await Promise.all([holder.connect(), writer.connect()]);
  });
  afterEach(async () => { await Promise.all([holder.query('rollback'), writer.query('rollback')]); });
  afterAll(async () => { await Promise.all([holder?.end(), writer?.end()]); });

  it.each([false, true])('archives only after the assessment lock is released (previously published: %s)', async (wasPublished) => {
    await writer.query('begin');
    const org = randomUUID(); const officer = randomUUID(); const session = randomUUID();
    const chapter = `civic-1674-${org}`; const key = 'bioguide:Z001674';
    await writer.query('insert into auth.users(id,email) values($1,$2)', [officer, `${officer}@example.invalid`]);
    await writer.query('insert into public.organizations(id,slug,name) values($1,$2,$2)', [org, chapter]);
    await writer.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values($1,$1,$1,'proof',$2,9967)", [chapter, org]);
    await writer.query('update public.member_profiles set chapter_id=$2 where id=$1', [officer, chapter]);
    await writer.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, officer]);
    await writer.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [officer, chapter]);
    await writer.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, officer]);
    await writer.query("insert into public.member_roles(user_id,chapter_id,role) values($1,$2,'admin') on conflict do nothing", [officer, chapter]);
    await writer.query("insert into public.member_role_chapters(user_id,chapter_id,role) values($1,$2,'admin') on conflict do nothing", [officer, chapter]);
    await writer.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, officer]);
    await writer.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), officer]);
    // Only the disposable owner prepares the prior unpublished state. A real
    // INSERT takes the assessment lock until transaction end, which would
    // prevent the independent holder from acquiring it before the operation
    // under test. Restore origin triggers before acting as the officer.
    const publishedAt = wasPublished ? new Date(Date.now() - 86_400_000).toISOString() : null;
    const history = wasPublished ? [{ grade: 'B', rationale: 'Supports safe staffing.', published_at: publishedAt }] : [];
    await writer.query("set local session_replication_role='replica'");
    const id = (await writer.query("insert into public.civic_official_ratings(org_id,official_key,official_name,office,cycle,grade,published,rationale,rated_by,published_history,published_at) values($1,$2,'Pat Example','Senator','2026','B',false,'Supports safe staffing.',$3,$4::jsonb,$5) returning id", [chapter, key, officer, JSON.stringify(history), publishedAt])).rows[0].id;
    await writer.query("set local session_replication_role='origin'");
    await writer.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: officer, role: 'authenticated', aal: 'aal2', session_id: session })]);
    await writer.query('set local role authenticated');
    await holder.query('begin');
    await holder.query("set local lock_timeout='2s'");
    await holder.query("select pg_advisory_xact_lock(hashtextextended('civic_grade_history:' || jsonb_build_array($1::text,$2::text,'2026'::text)::text,0))", [chapter, key]);
    await writer.query("set local lock_timeout='500ms'");
    await writer.query('savepoint held_assessment');
    await expect(writer.query('delete from public.civic_official_ratings where id=$1', [id])).rejects.toMatchObject({ code: '55P03' });
    await writer.query('rollback to savepoint held_assessment');
    await holder.query('rollback');
    // Allowed control: the exact same operation succeeds without the other
    // transaction's lock; no false pass from an authorization refusal.
    await writer.query('delete from public.civic_official_ratings where id=$1', [id]);
    await writer.query('reset role');
    await writer.query("select set_config('request.jwt.claims','',true)");
    const row = (await writer.query('select archived_at,published,published_history from public.civic_official_ratings where id=$1', [id])).rows[0];
    expect(row.archived_at).toBeInstanceOf(Date);
    expect(row.published).toBe(false);
    expect(row.published_history).toHaveLength(wasPublished ? 1 : 0);
  });
});
