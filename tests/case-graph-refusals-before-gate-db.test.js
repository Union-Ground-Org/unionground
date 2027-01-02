// @vitest-environment node
// An earlier access fix
// (#12677), area 1. The 21 service-role job entry points refuse a caller that
// is not service_role before they take private.lock_case_graph, so a refused
// call neither waits for nor holds the global case-graph gate (509, 700).
// While another transaction holds that gate, a refused call to each function
// answers at once, and an accepted call still waits for the gate.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { helperFirst, parseFunctions, proveCaseGraphInventory, readMigrationFunctions } from '../scripts/account-case-graph-inventory.mjs';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

const MIGRATION = '20261206094980_service_role_entry_points_refuse_before_case_graph_gate';
const migrationSql = readFileSync(new URL(`../supabase/migrations/${MIGRATION}.sql`, import.meta.url), 'utf8');
const area1 = parseFunctions(migrationSql);
const MEMBER = '00000000-0000-4000-8000-000000012677';
const claims = role => JSON.stringify({ role, sub: MEMBER, aud: role === 'service_role' ? undefined : 'authenticated' });
// A wait for the gate ends with lock_timeout (55P03) or statement_timeout (57014).
const WAITED = new Set(['55P03', '57014']);
// A service_role caller passes the role check, so these are
// the argument refusals each function makes before the gate, with an argument
// it refuses and its own answer. An argument not listed is null. Every other
// function refuses only by role, so its service_role call must wait for the
// gate. Moving any of these checks back below the gate fails the test.
const SERVICE_REFUSALS = {
  'public.claim_organization_calendar_oauth_state': { expect: { code: '42501' } },
  'public.complete_account_notice_mail': { args: ['null::uuid', '1', 'true'], expect: { value: 'false' } },
  'public.complete_organization_calendar_oauth': { expect: { code: '22023' } },
  'public.prepare_account_notice_mail': { args: ['null::uuid', '1', "'{}'::jsonb"], expect: { value: null } },
  'public.record_constant_contact_sync_run': { args: ['extensions.gen_random_uuid()', "'bogus'"], expect: { code: '22023' } },
  'public.record_intake_topic_dispatch_run': { args: ['extensions.gen_random_uuid()', "'bogus'"], expect: { code: '22023' } },
  'public.record_organization_calendar_push_result': { expect: { code: '22023' } },
  'public.record_organization_calendar_push_run': { expect: { code: '22023' } },
  'public.record_scheduled_job_alerts_run': { args: ['extensions.gen_random_uuid()', "'bogus'"], expect: { code: '22023' } },
  'public.reserve_google_drive_filing_folder': { expect: { code: '22023' } },
  'public.retain_compass_training_pair': { expect: { value: 'false' } },
  'public.run_due_organization_coordination_exports': { args: ['pg_catalog.now()', '0'], expect: { code: '22023' } },
};

describe('area 1 refuses before the case-graph gate (static)', () => {
  it('re-emits each of the 21 entry points with its refusals ahead of the gate', () => {
    expect(area1).toHaveLength(21);
    for (const fn of area1) expect(helperFirst(fn.source), fn.name).toBe(true);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live('area 1 refuses before the case-graph gate (installed)', () => {
  it('answers a refused call at once while the gate is held, and an accepted call still waits', async () => {
    const url = assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    const holder = new pg.Client({ connectionString: url, application_name: 'case-graph-refusals-gate-holder' });
    const caller = new pg.Client({ connectionString: url, application_name: 'case-graph-refusals-caller' });
    await holder.connect(); await caller.connect();
    const call = async (sql, role) => {
      await caller.query('begin');
      try {
        await caller.query("select set_config('lock_timeout', '1000ms', true), set_config('statement_timeout', '1500ms', true)");
        await caller.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claim.sub', $3, true)", [claims(role), role, MEMBER]);
        const started = performance.now();
        try {
          const { rows } = await caller.query(sql);
          return { ms: performance.now() - started, code: null, value: rows[0]?.result ?? null };
        } catch (error) {
          return { ms: performance.now() - started, code: error.code, message: error.message };
        }
      } finally {
        await caller.query('rollback');
      }
    };
    try {
      const version = MIGRATION.split('_')[0];
      expect((await holder.query('select version from supabase_migrations.schema_migrations where version=$1', [version])).rows).toHaveLength(1);
      const { rows: installed } = await holder.query(`select n.nspname || '.' || p.proname name, p.prosrc source,
          pg_catalog.oidvectortypes(p.proargtypes) argtypes, p.proretset retset
        from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
        where n.nspname || '.' || p.proname = any($1::text[])`, [area1.map(fn => fn.name)]);
      expect(installed.map(row => row.name).sort()).toEqual(area1.map(fn => fn.name).sort());
      for (const row of installed) {
        const original = area1.find(fn => fn.name === row.name);
        // #15190 adds the pending reset sweep after the same refusal and gate;
        // #16047 judges an event email by any chapter of its reader, and #16388
        // keeps nothing of a shared demo person for Compass training.
        const expected = ['public.claim_account_notice_mail', 'public.get_event_notification_email', 'public.retain_compass_training_pair'].includes(row.name)
          ? latestSource.get(`${row.name}/${original.arity}`) : original.source;
        expect(row.source, row.name).toBe(expected);
        expect(helperFirst(row.source), row.name).toBe(true);
      }
      await holder.query('begin');
      await proveCaseGraphInventory(holder);
      await holder.query('select pg_catalog.pg_advisory_xact_lock(509, 700)');
      for (const row of installed) {
        const args = row.argtypes ? row.argtypes.split(', ').map(type => `null::${type}`).join(', ') : '';
        const sql = row.retset ? `select count(*) result from ${row.name}(${args})` : `select ${row.name}(${args})::text result`;
        const refused = await call(sql, 'authenticated');
        expect(WAITED.has(refused.code), `${row.name} waited for the gate: ${refused.code} ${refused.message ?? ''}`).toBe(false);
        expect(refused.ms, row.name).toBeLessThan(900);
        // The refusal is the function's own answer: its 42501 or 22023, or its refusal value.
        if (refused.code) expect(['42501', '22023'], `${row.name}: ${refused.code} ${refused.message}`).toContain(refused.code);
      }
      expect(Object.keys(SERVICE_REFUSALS).every(name => installed.some(row => row.name === name))).toBe(true);
      for (const row of installed) {
        const types = row.argtypes ? row.argtypes.split(', ') : [];
        const refusal = SERVICE_REFUSALS[row.name];
        const args = (refusal?.args ?? types.map(type => `null::${type}`)).join(', ');
        const sql = row.retset ? `select count(*) result from ${row.name}(${args})` : `select ${row.name}(${args})::text result`;
        const answer = await call(sql, 'service_role');
        if (!refusal) {
          // Refused only by role: a service_role call still waits for the gate.
          expect(WAITED.has(answer.code), `${row.name} as service_role should wait for the gate: ${answer.code} ${answer.message ?? ''}`).toBe(true);
          continue;
        }
        expect(WAITED.has(answer.code), `${row.name} waited for the gate as service_role: ${answer.code} ${answer.message ?? ''}`).toBe(false);
        expect(answer.ms, row.name).toBeLessThan(900);
        if (refusal.expect.code) expect(answer.code, `${row.name}: ${answer.message ?? ''}`).toBe(refusal.expect.code);
        else expect({ code: answer.code, value: answer.value }, row.name).toEqual({ code: null, value: refusal.expect.value });
      }
      const accepted = await call('select public.claim_account_notice_mail(null::uuid, 0)::text result', 'service_role');
      expect(WAITED.has(accepted.code), `service_role call should wait for the gate: ${accepted.code} ${accepted.message ?? ''}`).toBe(true);
    } finally {
      await holder.query('rollback').catch(() => {});
      await holder.end(); await caller.end();
    }
  }, 180_000);
});

// Areas 2 and 3: the member and staff RPCs and the private helpers. Each is
// called with null arguments, no signed-in user and the role 'authenticated';
// these overrides pick a refused value where a null argument would pass the
// first check.
const AREAS_2_3 = '20261206104020_member_staff_rpcs_and_private_helpers_refuse_before_case_graph_gate';
const areas23 = parseFunctions(readFileSync(new URL(`../supabase/migrations/${AREAS_2_3}.sql`, import.meta.url), 'utf8'));
// A later migration may re-emit a converted function (#12895's 20261206104240
// moves two of them to the shared read admission, still after their refusals),
// so the installed body is the latest definition.
const latestSource = new Map(readMigrationFunctions('supabase/migrations').map(fn => [`${fn.name}/${fn.arity}`, fn.source]));
// Converted functions a later migration retired: no longer installed, so the
// installed proof covers the rest. 20261208230000 (#13203) drops the Fireworks
// failover authorization with the failover itself.
const RETIRED = new Set(['public.authorize_compass_ai_failover/3']);
const installed23 = areas23.filter(fn => !RETIRED.has(`${fn.name}/${fn.arity}`));
const REFUSED_ARGUMENTS = {
  'public.complete_engagement_delivery': { p_success: 'false', p_error_code: "'not a code!'" },
  'private.learning_undo_automation': { p_entry: `'{"target_table":"public.cases"}'::jsonb` },
  'private.org_structure_write_blocks': { p_blocks: "'{}'::jsonb" },
  'private.redact_member_message_row': { p_reason: "'not a reason'" },
  'private.run_due_live_poll_transitions': { p_limit: '0' },
  'private.run_due_weekly_question_selections': { p_limit: '0' },
  'private.run_survey_operations_sweep': { p_limit: '0' },
};

describe('areas 2 and 3 refuse before the case-graph gate (static)', () => {
  it('re-emits each converted function with its refusals ahead of the gate', () => {
    expect(areas23).toHaveLength(49);
    for (const fn of areas23) expect(helperFirst(fn.source), `${fn.name}/${fn.arity}`).toBe(true);
  });
});

live('areas 2 and 3 refuse before the case-graph gate (installed)', () => {
  it('answers a refused call to each converted function at once while the gate is held', async () => {
    const url = assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    const holder = new pg.Client({ connectionString: url, application_name: 'case-graph-refusals-23-gate-holder' });
    const caller = new pg.Client({ connectionString: url, application_name: 'case-graph-refusals-23-caller' });
    await holder.connect(); await caller.connect();
    const call = async (sql, role, sub) => {
      await caller.query('begin');
      try {
        await caller.query("select set_config('lock_timeout', '1000ms', true), set_config('statement_timeout', '1500ms', true)");
        const jwt = JSON.stringify(sub ? { role, sub } : { role });
        await caller.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claim.sub', $3, true)", [jwt, role, sub ?? '']);
        const started = performance.now();
        try {
          await caller.query(sql);
          return { ms: performance.now() - started, code: null };
        } catch (error) {
          return { ms: performance.now() - started, code: error.code, message: error.message };
        }
      } finally {
        await caller.query('rollback');
      }
    };
    try {
      expect((await holder.query('select version from supabase_migrations.schema_migrations where version=$1', [AREAS_2_3.split('_')[0]])).rows).toHaveLength(1);
      const { rows: installed } = await holder.query(`select n.nspname || '.' || p.proname name, p.pronargs arity, p.prosrc source, p.proretset retset,
          array(select a.name from unnest(coalesce(p.proargnames, array[]::text[]), coalesce(p.proargmodes, array_fill('i'::"char", array[p.pronargs])))
            with ordinality a(name, mode, ord) where a.mode in ('i', 'b', 'v') order by a.ord) names,
          array(select pg_catalog.format_type(t, null) from unnest(p.proargtypes::oid[]) t) types
        from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
        where n.nspname || '.' || p.proname = any($1::text[])`, [[...new Set(installed23.map(fn => fn.name))]]);
      const converted = installed.filter(row => installed23.some(fn => fn.name === row.name && fn.arity === row.arity));
      expect(installed23).toHaveLength(48);
      expect(converted).toHaveLength(installed23.length);
      for (const row of converted) {
        expect(row.source, row.name).toBe(latestSource.get(`${row.name}/${row.arity}`));
      }
      await holder.query('begin');
      await proveCaseGraphInventory(holder);
      await holder.query('select pg_catalog.pg_advisory_xact_lock(509, 700)');
      for (const row of converted) {
        const overrides = REFUSED_ARGUMENTS[row.name] ?? {};
        const args = row.types.map((type, i) => `${row.names[i]} => ${overrides[row.names[i]] ?? 'null'}::${type}`).join(', ');
        const sql = row.retset ? `select count(*) from ${row.name}(${args})` : `select ${row.name}(${args})::text`;
        const refused = await call(sql, 'authenticated', null);
        expect(WAITED.has(refused.code), `${row.name}/${row.arity} waited for the gate: ${refused.code} ${refused.message ?? ''}`).toBe(false);
        expect(refused.ms, `${row.name}/${row.arity}`).toBeLessThan(900);
        // The answer is the function's own refusal: an error code its pre-gate refusals raise
        // (P0001 for a RAISE without one), or the value one of them returns.
        if (refused.code) {
          const pre = row.source.slice(0, row.source.indexOf('perform private.lock_case_graph('));
          const codes = new Set([...pre.matchAll(/errcode\s*=\s*'([0-9A-Z]{5})'/gi)].map(m => m[1]));
          if ([...pre.matchAll(/\braise\s+exception\b[^;]*;/gi)].some(m => !/\berrcode\b/i.test(m[0]))) codes.add('P0001');
          expect([...codes], `${row.name}/${row.arity}: ${refused.code} ${refused.message}`).toContain(refused.code);
        }
      }
      // A call that passes the cheap checks still waits for the gate.
      const accepted = await call('select private.run_due_live_poll_transitions(p_limit => 5)', 'service_role', null);
      expect(WAITED.has(accepted.code), `an accepted call should wait for the gate: ${accepted.code} ${accepted.message ?? ''}`).toBe(true);
    } finally {
      await holder.query('rollback').catch(() => {});
      await holder.end(); await caller.end();
    }
  }, 180_000);
});
