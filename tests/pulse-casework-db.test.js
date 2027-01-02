// @vitest-environment node
import {randomUUID} from 'node:crypto';
import {readdirSync,readFileSync} from 'node:fs';
import pg from 'pg';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,it as scenario} from 'vitest';
import {runnerTimeout} from '../scripts/lib/runner-timeout.mjs';
import {sourceTransactionProblem} from '../scripts/hosted-migration-apply-runner.mjs';
import {assertDisposableProofUrl} from '../scripts/run-required-db-proofs.mjs';
import {releaseLearningPeriodHold} from './helpers/learningPeriodHold.js';
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";

const MIGRATION='supabase/migrations/20261123141000_pulse_casework_reads.sql';
// #12669: the four reads count members, not cases (option C of #8927).
const MEMBERS_MIGRATION='supabase/migrations/20261206094000_pulse_casework_members_not_cases.sql';
// #12684: each completed week is frozen per reader once shown.
const FREEZE_MIGRATION='supabase/migrations/20261209122000_pulse_casework_freeze_completed_weeks.sql';
// Tooling ledger 1489: the latest completed week is stored on its first served read.
const FIRST_READ_MIGRATION='supabase/migrations/20261211083000_pulse_casework_freeze_on_first_read.sql';
// Days to resolve reads owners only for weeks it does not serve stored.
const OWNERS_ONCE_MIGRATION='supabase/migrations/20261211143000_pulse_days_to_resolve_reads_owners_once.sql';
const CASEWORK_KEYS=['ready:open-overdue','ready:resolution-rate','ready:days-to-resolve','ready:casework'];

it('can rehearse the complete migrations through the hosted transaction parser',()=>{
  for(const file of [MIGRATION,MEMBERS_MIGRATION,FREEZE_MIGRATION,FIRST_READ_MIGRATION,OWNERS_ONCE_MIGRATION])expect(sourceTransactionProblem(readFileSync(file,'utf8'))).toBeNull();
});

it('reads Days to resolve owners only for weeks not served stored, once per week, band and owner',()=>{
  const code=readFileSync(OWNERS_ONCE_MIGRATION,'utf8').replace(/--.*$/gm,'');
  const helper=code.slice(code.indexOf('function private.pulse_days_to_resolve_owners('),code.indexOf('function public.get_pulse_days_to_resolve('));
  const read=code.slice(code.indexOf('function public.get_pulse_days_to_resolve('));
  // No read of every case of the chapter: owners come from the helper, for the weeks still pending.
  expect(read).not.toContain('private.pulse_casework_rows(');
  const lookup=read.indexOf("and f.chart = 'days-to-resolve' and f.week_starts_on = week_start and f.anonymity_floor = floor_value);\n    if figure is null then");
  const owners=read.indexOf('from private.pulse_days_to_resolve_owners(org, chapter, pending) o;');
  const guard=read.indexOf("private.pulse_release_safe(org, pg_catalog.jsonb_build_array(quick, middle, slow), 'days-to-resolve:' || week_start::text)");
  const store=read.indexOf("values (org, chapter, (select auth.uid()), 'days-to-resolve', week_start, floor_value, figure ->> 'state', figure)");
  expect(lookup).toBeGreaterThan(0);
  expect(owners).toBeGreaterThan(lookup);
  expect(guard).toBeGreaterThan(owners);
  expect(store).toBeGreaterThan(guard);
  // Each band is still one set of distinct owners.
  for(const band of [1,2,3])expect(read).toContain(`pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.band = ${band})`);
  // The helper keeps every filter of private.pulse_casework_rows that Days to resolve depends on,
  // and its read rule probe stops at the first readable case of a week, band and owner.
  for(const needle of ['private.chapter_case_readable(x.case_row)','private.casework_resolve_procedure((x.case_row).organization_id, (x.case_row).chapter_id, (x.case_row).case_type) is not null',
    'c.learning_undone_at is null','c.user_id is distinct from (select auth.uid())',"c.status <> 'active'",'intake.recorded_at is not null',
    'r.resolved_on >= w.week_starts_on and r.resolved_on < w.week_starts_on + 7'])expect(helper).toContain(needle);
  expect(helper).toMatch(/and private\.chapter_case_readable\(x\.case_row\)\s*limit 1\s*\) readable;/);
  expect(code).toContain('revoke all on function private.pulse_days_to_resolve_owners(uuid,text,date[]) from public, anon, authenticated, service_role;');
  expect(code).toContain('revoke execute on function public.get_pulse_days_to_resolve(text) from service_role;');
  // Only Days to resolve changes.
  expect(code.match(/create (or replace )?function/g)).toHaveLength(2);
});

// Tooling ledger 1489: the newest definition of each weekly Casework read
// stores every completed week, the latest one too, on its first served read:
// no five-minute wait after the week ends, so a served figure never changes.
it('stores the latest completed week on its first served read in the newest definition of each weekly read (ledger 1489)',()=>{
  const files=readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')).sort()
    .map(f=>({f,sql:readFileSync(`supabase/migrations/${f}`,'utf8')}));
  for(const [name,chart] of [['get_pulse_resolution_rate','resolution-rate'],['get_pulse_days_to_resolve','days-to-resolve'],['get_pulse_casework','casework']]){
    const newest=files.filter(({sql})=>sql.includes(`function public.${name}(p_chapter_id text)`)).at(-1);
    const text=newest.sql.replace(/--.*$/gm,'');
    const body=text.slice(text.indexOf(`function public.${name}(p_chapter_id text)`));
    const fn=body.slice(0,body.indexOf('$function$;'));
    expect(fn).not.toMatch(/settled|time '00:05'|ago > 1/);
    const store=fn.indexOf(`values (org, chapter, (select auth.uid()), '${chart}', week_start, floor_value, figure ->> 'state', figure)`);
    expect(store).toBeGreaterThan(fn.indexOf('if figure is null then'));
  }
});

it('serves a stored completed week before asking the guard, and stores it for the caller only (#12684)',()=>{
  const code=readFileSync(FREEZE_MIGRATION,'utf8').replace(/--.*$/gm,'');
  for(const chart of ['resolution-rate','days-to-resolve']){
    const at=code.indexOf(`and f.chart = '${chart}' and f.week_starts_on = week_start and f.anonymity_floor = floor_value);\n    if figure is null then`);
    expect(at).toBeGreaterThan(0);
    const read=code.slice(at);
    // The stored week is looked up first; the guard runs only when there is none,
    // and the week is then stored for the caller and served as stored.
    expect(read.indexOf('if figure is null then')).toBeLessThan(read.indexOf('private.pulse_release_safe(org'));
    const store=read.indexOf(`values (org, chapter, (select auth.uid()), '${chart}', week_start, floor_value, figure ->> 'state', figure)`);
    expect(read.indexOf('private.pulse_release_safe(org')).toBeLessThan(store);
    // The latest week is stored only once it has been over for five minutes (#13554).
    expect(read.lastIndexOf('if ago > 1 or settled then',store)).toBeGreaterThan(read.indexOf('private.pulse_release_safe(org'));
  }
  // Casework still runs each week's own live guard, stored or not, and the
  // eight-weeks status needs it (#13554); the stored figure is what is served.
  const work=code.slice(code.indexOf('function public.get_pulse_casework('));
  const guard=work.indexOf("'casework:' || week_start::text);");
  const lookupAt=work.indexOf("and f.chart = 'casework' and f.week_starts_on = week_start and f.anonymity_floor = floor_value);\n    if figure is null then");
  const store=work.indexOf("values (org, chapter, (select auth.uid()), 'casework', week_start, floor_value, figure ->> 'state', figure)");
  expect(guard).toBeGreaterThan(0);
  expect(work.indexOf('every_week := every_week and safe;')).toBeGreaterThan(guard);
  expect(lookupAt).toBeGreaterThan(work.indexOf('every_week := every_week and safe;'));
  expect(store).toBeGreaterThan(lookupAt);
  expect(work.lastIndexOf('if ago > 1 or settled then',store)).toBeGreaterThan(lookupAt);
  expect(work.indexOf("every_week := every_week and figure->>'state' = 'ready';")).toBeGreaterThan(store);
  // Keyed per reader (#12669 commitment) and per floor in force (#13554):
  // every lookup names the caller and the organization's current floor.
  expect(code.match(/f\.reader_id = \(select auth\.uid\(\)\)/g)).toHaveLength(6);
  expect(code.match(/f\.anonymity_floor = floor_value\)/g)).toHaveLength(6);
  expect(code.match(/floor_value := private\.organization_limit\(org, 'limits\.analytics\.anonymity_floor'\);/g)).toHaveLength(3);
  expect(code.match(/settled := pg_catalog\.now\(\) >= \(\(this_week \+ time '00:05'\) at time zone 'America\/New_York'\);/g)).toHaveLength(3);
  // A learning-period undo removes the organization's stored weeks once its checks pass (#13554).
  const undo=code.slice(code.indexOf('FUNCTION private.learning_undo_case(p_mode text, p_entry jsonb)'));
  expect(undo.indexOf("elsif p_mode <> 'apply' then")).toBeGreaterThan(0);
  expect(undo.indexOf('delete from private.pulse_casework_frozen_weeks w where w.organization_id = case_row.organization_id;'))
    .toBeGreaterThan(undo.indexOf("elsif p_mode <> 'apply' then"));
  // Open and overdue stays live and is not redefined here.
  expect(code).not.toMatch(/function public\.get_pulse_open_overdue/);
});

it('reads no mutable clock, temporary table, case content or identity into a payload',()=>{
  for(const file of [MIGRATION,MEMBERS_MIGRATION]){
    const code=readFileSync(file,'utf8').replace(/--.*$/gm,'');
    expect(code).not.toMatch(/updated_at|recorded_at\s+from\s+public\.member_case_outcomes|member_case_outcomes/);
    expect(code).not.toMatch(/temporary|temp\s+table/i);
    for(const column of ['title','description','remedy_sought','reference','steward_name','coordinator_name','label'])
      expect(code).not.toMatch(new RegExp(`\\bc\\.${column}\\b|\\bd\\.${column}\\b`));
    // People leave a read only as privacy groups handed to the release guard.
    expect(code).toContain("private.pulse_release_safe(org");
  }
});

it('sends each bucket one set of distinct owners, with no exact-total grouping, mean or day total left (#12669)',()=>{
  const code=readFileSync(MEMBERS_MIGRATION,'utf8').replace(/--.*$/gm,'');
  expect(code).not.toMatch(/pulse_contribution_groups\((?!jsonb\))|pulse_total_groups\((?!jsonb\))|meanDays|total_days|'comparison'/);
  expect(code).toMatch(/drop function private\.pulse_contribution_groups\(jsonb\);\s*drop function private\.pulse_total_groups\(jsonb\);/);
  // The floor is the organization's own; no setting of it is written here.
  expect(code).not.toMatch(/organization_setting_values/);
  expect(code.match(/'counts', ?'members'/g)).toHaveLength(4);
});

it('scopes only the Casework reads to a partition per chart and week, and keeps every other caller organization-wide (partition D, #12669)',()=>{
  const code=readFileSync(MEMBERS_MIGRATION,'utf8').replace(/--.*$/gm,'');
  // The two-argument guard every other Pulse chart calls now names the organization-wide scope.
  // It takes the case-graph gate first, as every writer of the partition must.
  expect(code).toMatch(/create or replace function private\.pulse_release_safe\(p_org uuid, p_groups jsonb\)[\s\S]*?begin\s*perform private\.lock_case_graph\(array\[auth\.uid\(\)\],array\[\]::uuid\[\]\);\s*return private\.pulse_release_safe\(p_org, p_groups, ''\);/);
  // Each Casework release names its chart and week; none uses the two-argument form.
  const calls=[...code.matchAll(/private\.pulse_release_safe\(org, ([\s\S]*?)\);/g)].map(m=>m[1]);
  expect(calls).toHaveLength(5);
  for(const call of calls)expect(call).toMatch(/'(open-overdue|resolution-rate|days-to-resolve|casework|casework-status):' \|\|/);
  // The refinement is the guard's own: the scoped guard keeps its floor read and its checks.
  expect(code).toContain("if pg_catalog.jsonb_array_length(newcomers)<floor_value then return false; end if;");
});

const live=process.env.SUPABASE_DB_URL?describe:describe.skip;
live('Pulse Casework charts on an owned rollback database',()=>{
  // Ledger 1604: the Casework readers run the release guard once per week of
  // eight; get_pulse_days_to_resolve alone takes about 2.8 s a read at 625
  // cases on an idle host, so a two-read scenario can pass the 10 s default
  // under load. Every scenario gets a budget that fits, and a scenario that
  // still runs out is finished before afterEach rolls back: its body is not
  // stopped by the timeout, and its later statements (release or rollback to
  // its savepoint) would otherwise land after the scenario's rollback, abort
  // the one shared transaction and fail every later case.
  const SCENARIO_BUDGET=runnerTimeout(60_000);
  let running=null;
  const it=(name,body,budget=SCENARIO_BUDGET)=>scenario(name,(...args)=>{
    const done=Promise.resolve().then(()=>body(...args));
    // Waited on by afterEach only; the test itself reports any failure.
    running=done.catch(()=>{ /* reported by the test itself */ });
    return done;
  },budget);
  let db,org,foreignOrg,chapter,foreignChapter,admin,steward,member,foreign,people,outsiders,unitA,unitB,procedure;
  const sessions=new Map();
  let reference=0;
  async function fixture(sql,args=[]){
    await db.query('savepoint fixture_write');
    await db.query('set local session_replication_role=replica');
    try{return await db.query(sql,args);}
    catch(error){await db.query('rollback to savepoint fixture_write');throw error;}
    finally{await db.query('set local session_replication_role=origin');}
  }
  async function as(user,sql,args=[],aal='aal2'){
    await db.query('savepoint request');
    try{
      await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:user,role:'authenticated',aal,session_id:sessions.get(user)})]);
      await db.query('set local role authenticated');
      const result=(await db.query(sql,args)).rows[0]?.v;
      await db.query('reset role');await db.query('release savepoint request');return result;
    }catch(error){await db.query('rollback to savepoint request');throw error;}
  }
  // Each read names the chapter its screen shows; the foreign admin's screen shows the foreign chapter.
  const read=(name,user=steward,chapterID=user===foreign?foreignChapter:chapter)=>as(user,`select public.${name}($1) v`,[chapterID]);
  const options=(user)=>as(user,'select public.pulse_ready_chart_options() v');
  // Noon Eastern on a day counted from this Eastern week's Monday.
  async function eastern(day){
    return (await db.query("select (((date_trunc('week', now() at time zone 'America/New_York')::date + $1::int)::timestamp + time '12:00') at time zone 'America/New_York')::text v",[day])).rows[0].v;
  }
  // One case. intake/resolved are Eastern day offsets from this week's Monday;
  // history:false leaves out the INSERT version (a case older than the history).
  async function grievance(owner,{intake=-3,resolved=null,open=resolved===null,overdue=false,dateOnly=null,structured=null,history=true,chapterID=chapter,orgID=org,caseType='Pay'}={}){
    const id=randomUUID();
    await fixture("insert into public.member_cases(id,user_id,reference,title,case_type,status,organization_id,chapter_id,deadline) values($1,$2,$3,'Private case title',$4,$5,$6,$7,$8)",
      [id,owner,`PC-${++reference}`,caseType,open?'active':'resolved',orgID,chapterID,dateOnly??(overdue?'2000-01-03':null)]);
    if(history)await fixture("insert into private.casework_record_versions(case_id,organization_id,chapter_id,record_table,record_id,op,old_row,new_row,at) values($1::uuid,$2,$3,'member_cases',$1::text,'INSERT',null,'{\"status\":\"active\",\"title\":\"Private case title\"}',$4::timestamptz)",[id,orgID,chapterID,await eastern(intake)]);
    if(resolved!==null)await fixture("insert into private.casework_record_versions(case_id,organization_id,chapter_id,record_table,record_id,op,old_row,new_row,at) values($1::uuid,$2,$3,'member_cases',$1::text,'UPDATE','{\"status\":\"active\"}','{\"status\":\"resolved\"}',$4::timestamptz)",[id,orgID,chapterID,await eastern(resolved)]);
    if(structured)await fixture("insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,status,created_by) values($1,$2,$3,'filing','Private deadline label',now()+($4||' days')::interval,$5,$6)",[id,orgID,chapterID,String(structured.days),structured.status,admin]);
    return id;
  }
  const many=(owners,options)=>Promise.all(owners.map(owner=>grievance(owner,options)));
  // perOwner resolved cases for each owner in one statement (intake and first resolution recorded).
  async function bulk(owners,perOwner,{intake,resolved,tag}){
    await fixture(`with made as (
        insert into public.member_cases(id,user_id,reference,title,case_type,status,organization_id,chapter_id)
        select extensions.gen_random_uuid(),o,'PB-'||$5||'-'||o::text||'-'||n,'Private case title','Pay','resolved',$2,$3
        from unnest($1::uuid[]) o cross join generate_series(1,$4::int) n returning id)
      insert into private.casework_record_versions(case_id,organization_id,chapter_id,record_table,record_id,op,old_row,new_row,at)
      select id,$2,$3,'member_cases',id::text,'INSERT',null,'{"status":"active"}'::jsonb,$6::timestamptz from made
      union all select id,$2,$3,'member_cases',id::text,'UPDATE','{"status":"active"}'::jsonb,'{"status":"resolved"}'::jsonb,$7::timestamptz from made`,
      [owners,org,chapter,perOwner,tag,await eastern(intake),await eastern(resolved)]);
  }
  async function floor(value){
    await fixture("insert into public.organization_setting_values(organization_id,setting_key,value,updated_by) values($1,'limits.analytics.anonymity_floor',$2::jsonb,$3) on conflict(organization_id,setting_key) do update set value=excluded.value",[org,JSON.stringify(value),admin]);
  }
  const unitPeople=()=>people.slice(0,50);
  // #12684: a completed week is frozen once shown. Scenarios that re-read the
  // same week to prove the live guard forget the stored weeks first.
  const thaw=()=>fixture('delete from private.pulse_casework_frozen_weeks where organization_id=$1',[org]);
  beforeAll(async()=>{
    db=new pg.Client({connectionString:assertDisposableProofUrl(process.env.SUPABASE_DB_URL),application_name:'pulse-casework-rollback-proof'});
    await db.connect();await db.query('begin');await db.query("set local statement_timeout='60s'");
    org=randomUUID();foreignOrg=randomUUID();chapter='pulse-three-'+org;foreignChapter='pulse-three-'+foreignOrg;
    [admin,steward,member,foreign]=Array.from({length:4},()=>randomUUID());
    people=Array.from({length:100},()=>randomUUID());outsiders=Array.from({length:30},()=>randomUUID());
    const users=[admin,steward,member,foreign,...people,...outsiders];
    const abroad=new Set([foreign,...outsiders]);
    await db.query("insert into auth.users(id,email) select id,id::text||'@example.invalid' from unnest($1::uuid[]) id",[users]);
    await fixture("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Tamarack casework proof'),($2::uuid,$2::text,'Tamarack isolated casework proof')",[org,foreignOrg]);
    await fixture('insert into public.chapters(id,slug,name,organization_id,order_index) values($1,$1,$1,$2,997901),($3,$3,$3,$4,997902)',[chapter,org,foreignChapter,foreignOrg]);
    await fixture(OPEN_STEWARD_READING_SQL, [[org, foreignOrg]]);
    await fixture('update public.member_profiles set chapter_id=case when id=any($2::uuid[]) then $4 else $3 end where id=any($1::uuid[])',[users,[...abroad],chapter,foreignChapter]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) select case when id=any($2::uuid[]) then $4::uuid else $3::uuid end,id,'active' from unnest($1::uuid[]) id on conflict do nothing",[users,[...abroad],org,foreignOrg]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) select id,case when id=any($2::uuid[]) then $4 else $3 end,'active',true,now() from unnest($1::uuid[]) id on conflict(user_id,chapter_id) do update set status='active',pinned=true,last_selected_at=now()",[users,[...abroad],chapter,foreignChapter]);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2),($3,$4,'admin',$4)",[org,admin,foreignOrg,foreign]);
    unitA=randomUUID();unitB=randomUUID();
    await fixture("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$3,$4,'A'),($2,$3,$4,'B')",[unitA,unitB,org,chapter]);
    await fixture('insert into private.chapter_unit_members(unit_id,chapter_id,user_id) select case when n<=50 then $1::uuid else $2::uuid end,$3,u from unnest($4::uuid[]) with ordinality x(u,n)',[unitA,unitB,chapter,people]);
    for(const user of [admin,steward,member,foreign]){
      const session=randomUUID();sessions.set(user,session);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())",[session,user]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())",[randomUUID(),user]);
    }
    await as(admin,"select public.set_member_access_role($1,$2,'steward',true,$3,null) v",[steward,chapter,unitA]);
    procedure=randomUUID();
    await fixture("insert into public.casework_procedures(id,organization_id,chapter_id,case_type,name,created_by) values($1,$2,null,null,'Grievance procedure',$3),($4,$5,null,null,'Grievance procedure',$6)",[procedure,org,admin,randomUUID(),foreignOrg,foreign]);
  },120000);
  beforeEach(async()=>{await db.query('savepoint scenario');});
  afterEach(async()=>{if(running){await running;running=null;}await db.query('reset role');await db.query('rollback to savepoint scenario');},SCENARIO_BUDGET*2);
  afterAll(async()=>{if(db){await db.query('rollback');await db.end();}});

  it('offers the Casework group only to chapter case staff, and refuses members and other organizations alike',async()=>{
    for(const user of [admin,steward]){
      const offered=(await options(user)).filter(o=>o.group==='Casework');
      expect(offered.map(o=>o.key)).toEqual(CASEWORK_KEYS);
      expect(offered.map(o=>o.read)).toEqual(['get_pulse_open_overdue','get_pulse_resolution_rate','get_pulse_days_to_resolve','get_pulse_casework']);
    }
    for(const key of CASEWORK_KEYS)expect((await options(member)).map(o=>o.key)).not.toContain(key);
    await many(unitPeople().slice(0,25));
    for(const name of ['get_pulse_open_overdue','get_pulse_resolution_rate','get_pulse_days_to_resolve','get_pulse_casework']){
      expect(await read(name,member)).toEqual({state:'unavailable'});
      expect(await read(name,foreign)).toEqual(name==='get_pulse_open_overdue'?{state:'no_eligible_records',counts:'members',open:0,overdue:0,resolvedThisMonth:0,monthStart:expect.any(String),inReview:{state:'unavailable',reason:'no_review_stage_mapping'}}:expect.objectContaining({state:'ready',counts:'members'}));
      expect(await as(steward,`select public.${name}($1) v`,[chapter],'aal1')).toEqual({state:'unavailable'});
    }
    // The foreign admin counts nothing of this organization.
    expect((await read('get_pulse_casework',foreign)).weeks.every(w=>w.opened===0)).toBe(true);
  });

  it('puts the Casework keys in a staff layout, never a member layout, and lets staff save them',async()=>{
    const staffLayout=await as(steward,"select public.get_pulse_layout($1,'steward') v",[chapter]);
    expect(staffLayout.options).toEqual(expect.arrayContaining(CASEWORK_KEYS));
    const memberLayout=await as(member,"select public.get_pulse_layout($1,'member') v",[chapter]);
    for(const key of CASEWORK_KEYS)expect(memberLayout.options).not.toContain(key);
    await as(steward,"select public.save_pulse_layout($1,$2::jsonb,'steward') v",[chapter,JSON.stringify([{key:'ready:open-overdue',pinned:true}])]);
    expect((await as(steward,"select public.get_pulse_layout($1,'steward') v",[chapter])).entries).toEqual([{key:'ready:open-overdue',pinned:true}]);
    await expect(as(member,"select public.save_pulse_layout($1,$2::jsonb,'member') v",[chapter,JSON.stringify([{key:'ready:open-overdue',pinned:false}])])).rejects.toMatchObject({code:'42501'});
  });

  it('says a chapter with no grievance procedure is unavailable, never zero, and counts no generic case',async()=>{
    await many(unitPeople().slice(0,25),{overdue:true});
    await fixture('update public.casework_procedures set active=false where id=$1',[procedure]);
    for(const name of ['get_pulse_open_overdue','get_pulse_resolution_rate','get_pulse_days_to_resolve','get_pulse_casework'])
      expect(await read(name)).toEqual({state:'unavailable',reason:'no_grievance_procedure'});
    // A procedure for one case type maps only that type.
    await fixture("insert into public.casework_procedures(organization_id,chapter_id,case_type,name,created_by) values($1,$2,'Safety','Safety grievance procedure',$3)",[org,chapter,admin]);
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'no_eligible_records',open:0});
  });

  it('withholds open and overdue one person under the floor and shows it at the floor, counting members',async()=>{
    const owners=unitPeople().slice(0,24);
    await many(owners,{overdue:true});
    const hidden=await read('get_pulse_open_overdue');
    expect(hidden).toMatchObject({state:'withheld',open:null,overdue:null,resolvedThisMonth:null});
    expect(hidden).not.toHaveProperty('historyComplete');
    await grievance(people[24],{overdue:true});
    const shown=await read('get_pulse_open_overdue');
    expect(shown).toMatchObject({state:'ready',open:25,overdue:25,resolvedThisMonth:0,inReview:{state:'unavailable',reason:'no_review_stage_mapping'}});
    expect(JSON.stringify(shown)).not.toMatch(new RegExp([...owners,steward].join('|')));
    expect(JSON.stringify(shown)).not.toContain('Private');
  });

  it('withholds the related figures together when a remainder would reveal a small group',async()=>{
    await many(unitPeople().slice(0,25),{overdue:true});
    await grievance(people[25]);
    // 26 open, 25 overdue: the one on-time case would be open minus overdue.
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'withheld',open:null,overdue:null});
  });

  it('counts only the steward unit, never a neighbour unit or a neighbour organization',async()=>{
    await many(people.slice(50,75),{overdue:true});
    await many(outsiders.slice(0,25),{overdue:true,chapterID:foreignChapter,orgID:foreignOrg});
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'no_eligible_records',open:0,overdue:0});
    await many(unitPeople().slice(0,25),{overdue:true});
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'ready',open:25,overdue:25});
  });

  // #12669 condition 4 : every figure is
  // computed on the read itself over the reader's own readable rows. A unit
  // steward and a chapter-wide coordinator read the same chapter; the steward
  // counts only unit A. Sealing one unit-A case (the identity-private mark that
  // public.set_grievance_identity_private writes) takes it out of the
  // steward's next read: the same figure moves by one person and is withheld,
  // and a first read of another scope counts the steward's remaining rows.
  it('counts each reader over their own readable rows, and a sealed case leaves the unit steward\'s next read (#12669)',async()=>{
    const coordinator=member;
    await as(admin,"select public.set_member_access_role($1,$2,'coordinator',true,null,null) v",[coordinator,chapter]);
    const ownersA=unitPeople().slice(0,26), ownersB=people.slice(50,75);
    const cases=await many(ownersA,{intake:-5});
    await many(ownersB,{intake:-5});
    expect(await read('get_pulse_open_overdue',steward)).toMatchObject({state:'ready',open:26});
    expect(await read('get_pulse_open_overdue',coordinator)).toMatchObject({state:'ready',open:51});
    await fixture('insert into private.case_identity_privacy(case_id) values($1)',[cases[0]]);
    // The steward's same figure would now be 25: one person's change, withheld.
    const after=await read('get_pulse_open_overdue',steward);
    expect(after).toMatchObject({state:'withheld',open:null});
    // Last week's Casework is a fresh scope: the steward counts 25, the coordinator
    // both units (50, or 51 if the sealed case stays readable to a chapter coordinator).
    const lastWeek=(result)=>result.weeks[result.weeks.length-1];
    expect(lastWeek(await read('get_pulse_casework',steward))).toMatchObject({opened:25});
    expect([50,51]).toContain(lastWeek(await read('get_pulse_casework',coordinator)).opened);
  });

  // #12669: Open and overdue is a live snapshot keyed to the
  // current Eastern week, so its partition starts empty each Monday (residual (c)
  // in the migration's trust model). Pin that key, so a change to it is a
  // decision, not an accident.
  it('keys Open and overdue to the current Eastern week, the accepted weekly reset of a live snapshot (#12669 residual c)',async()=>{
    await many(unitPeople().slice(0,25),{overdue:true});
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'ready',open:25});
    const monday=(await db.query("select date_trunc('week', now() at time zone 'America/New_York')::date::text v")).rows[0].v;
    const scopes=(await db.query("select scope from private.pulse_release_partitions where organization_id=$1 and scope like 'open-overdue:%'",[org])).rows.map(r=>r.scope);
    expect(scopes).toEqual([`open-overdue:${monday}`]);
  });

  it('calls a case overdue from a current structured deadline first, and from a date-only deadline only without one',async()=>{
    const owners=unitPeople();
    await many(owners.slice(0,25),{structured:{days:-1,status:'missed'}});
    await many(owners.slice(25,50),{dateOnly:'2000-01-03',structured:{days:-1,status:'met'}});
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'ready',open:50,overdue:25});
  });

  it('counts a deadline the sweep marked missed as overdue before its moment, as the steward deadline list does',async()=>{
    await many(unitPeople().slice(0,25),{structured:{days:2,status:'missed'}});
    await many(unitPeople().slice(25,50),{structured:{days:2,status:'active'}});
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'ready',open:50,overdue:25});
  });

  it('binds each read to the chapter its screen names: another chapter, even one the caller staffs, is refused unless selected',async()=>{
    const second='pulse-three-b-'+org;
    await fixture('insert into public.chapters(id,slug,name,organization_id,order_index) values($1,$1,$1,$2,997903)',[second,org]);
    await fixture(OPEN_STEWARD_READING_SQL, [[org]]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now()) on conflict(user_id,chapter_id) do update set status='active'",[admin,second]);
    await many(unitPeople().slice(0,25),{overdue:true});
    // The organization admin staffs both chapters; the selection is the first.
    expect((await read('get_pulse_open_overdue',admin,chapter)).state).not.toBe('unavailable');
    for(const name of ['get_pulse_open_overdue','get_pulse_resolution_rate','get_pulse_days_to_resolve','get_pulse_casework']){
      expect(await read(name,admin,second)).toEqual({state:'unavailable'});
      expect(await read(name,steward,foreignChapter)).toEqual({state:'unavailable'});
      expect(await read(name,steward,null)).toEqual({state:'unavailable'});
    }
    // The selection moves to the second chapter: a read still naming the first is refused.
    await fixture('update public.member_profiles set chapter_id=$2 where id=$1',[admin,second]);
    expect(await read('get_pulse_open_overdue',admin,chapter)).toEqual({state:'unavailable'});
    expect(await read('get_pulse_open_overdue',admin,second)).toMatchObject({state:'no_eligible_records',open:0});
  });

  it('keeps resolved this month on a recorded resolution event, and marks cases older than the history',async()=>{
    // Month starts on the 1st; "this week" days 0..6 may straddle it, so resolve today.
    const today=Number((await db.query("select (now() at time zone 'America/New_York')::date - date_trunc('week', now() at time zone 'America/New_York')::date v")).rows[0].v);
    await many(unitPeople().slice(0,25),{intake:today-20,resolved:today});
    await many(unitPeople().slice(25,50).filter((person)=>person!==people[26]),{overdue:true});
    await grievance(people[26],{history:false,overdue:true});
    const result=await read('get_pulse_open_overdue');
    // The old case is not counted as resolved and no flag says it exists.
    expect(result).toMatchObject({state:'ready',open:25,overdue:25,resolvedThisMonth:25});
    expect(result).not.toHaveProperty('historyComplete');
  });

  it('rates resolution within sixty days per completed week, withholding a week one under the floor',async()=>{
    const owners=unitPeople();
    // Sixtieth day of these intakes falls on last week's Monday (week -7).
    await many(owners.slice(0,24),{intake:-67,resolved:-60});
    await many(owners.slice(25,49),{intake:-67});
    // A late resolution (day 61) still counts in the cohort, as not resolved in time.
    await grievance(owners[49],{intake:-67,resolved:-6});
    let rate=await read('get_pulse_resolution_rate');
    expect(rate.weeks).toHaveLength(8);
    expect(rate.weeks[7]).toMatchObject({state:'withheld',cohort:null,resolved:null,percentage:null});
    expect(rate.weeks.slice(0,7).every(w=>w.state==='no_eligible_records'&&w.percentage===null)).toBe(true);
    await grievance(owners[24],{intake:-67,resolved:-62});
    await thaw();
    rate=await read('get_pulse_resolution_rate');
    expect(rate.weeks[7]).toMatchObject({state:'ready',cohort:50,resolved:25,percentage:50});
    expect(rate).toMatchObject({state:'ready',days:60});
    expect(rate).not.toHaveProperty('historyComplete');
    expect(rate).not.toHaveProperty('total');
    expect(rate.counts).toBe('members');
  });

  it('rates a member resolved in time only when every one of their cases due that week was (#12669)',async()=>{
    const owners=unitPeople();
    await many(owners.slice(0,25),{intake:-67,resolved:-60});
    await many(owners.slice(25,50),{intake:-67});
    // A second case for an on-time member, resolved late: that member is no longer on time,
    // which would leave 24 on time and 26 not: withheld, never a one-person change.
    await grievance(owners[0],{intake:-67,resolved:-6});
    expect((await read('get_pulse_resolution_rate')).weeks[7]).toMatchObject({state:'withheld',cohort:null});
    // A second on-time case for an on-time member changes no figure.
    await fixture('delete from public.member_cases where user_id=$1 and organization_id=$2',[owners[0],org]);
    await grievance(owners[0],{intake:-67,resolved:-60});await grievance(owners[0],{intake:-67,resolved:-61});
    await thaw();
    expect((await read('get_pulse_resolution_rate')).weeks[7]).toMatchObject({state:'ready',cohort:50,resolved:25,percentage:50});
  });

  it('counts members per band of days to a first resolution, withholding a week one under the floor, with no mean (#12669)',async()=>{
    const owners=unitPeople();
    await many(owners.slice(0,24),{intake:-17,resolved:-7});
    let days=await read('get_pulse_days_to_resolve');
    expect(days.weeks[7]).toMatchObject({state:'withheld',under30:null,from30to60:null,over60:null});
    await grievance(owners[24],{intake:-17,resolved:-7});
    await thaw();
    days=await read('get_pulse_days_to_resolve');
    expect(days.weeks[7]).toMatchObject({state:'ready',under30:25,from30to60:0,over60:0});
    expect(days).toMatchObject({state:'ready',counts:'members'});
    expect(days).not.toHaveProperty('comparison');
    expect(JSON.stringify(days)).not.toMatch(/meanDays|resolved/);
    // Reopened and resolved again: only the first resolution counts.
    const again=await grievance(owners[25],{intake:-27,resolved:-14});
    await fixture("insert into private.casework_record_versions(case_id,organization_id,chapter_id,record_table,record_id,op,old_row,new_row,at) values($1::uuid,$2,$3,'member_cases',$1::text,'UPDATE','{\"status\":\"active\"}','{\"status\":\"resolved\"}',$4::timestamptz)",[again,org,chapter,await eastern(-7)]);
    await thaw();
    days=await read('get_pulse_days_to_resolve');
    expect(days.weeks[6]).toMatchObject({state:'withheld'});
    expect(days.weeks[7]).toMatchObject({state:'ready',under30:25});
  });

  it('withholds a week when one member moves to another band (mechanism A)',async()=>{
    const owners=unitPeople().slice(0,25);
    const first=await Promise.all(owners.map(owner=>grievance(owner,{intake:-17,resolved:-7})));
    expect((await read('get_pulse_days_to_resolve')).weeks[7]).toMatchObject({state:'ready',under30:25});
    // Same people, one case replaced by one that took 30 days: a band of one.
    await fixture('delete from public.member_cases where id=$1',[first[0]]);
    await grievance(owners[0],{intake:-37,resolved:-7});
    await thaw();
    expect((await read('get_pulse_days_to_resolve')).weeks[7]).toMatchObject({state:'withheld',under30:null,from30to60:null});
  });

  it('lets no member move a released figure by swapping cases inside a band: no day total is released',async()=>{
    const owners=unitPeople().slice(0,25);
    await bulk(owners,25,{intake:-17,resolved:-7,tag:'a'});
    expect((await read('get_pulse_days_to_resolve')).weeks[7]).toMatchObject({state:'ready',under30:25,from30to60:0,over60:0});
    // One owner's 25 cases leave and 25 others with another day count arrive in the
    // same band: the figures are sets of people, so nothing a reader sees changes.
    await fixture('delete from public.member_cases where user_id=$1 and organization_id=$2',[owners[0],org]);
    await bulk([owners[0]],25,{intake:-27,resolved:-7,tag:'b'});
    await thaw();
    expect((await read('get_pulse_days_to_resolve')).weeks[7]).toMatchObject({state:'ready',under30:25,from30to60:0,over60:0});
  });

  it('withholds a first release in which one member is alone in a band',async()=>{
    await many(unitPeople().slice(0,25),{intake:-17,resolved:-7});
    await grievance(people[25],{intake:-47,resolved:-7});
    expect((await read('get_pulse_days_to_resolve')).weeks[7]).toMatchObject({state:'withheld',under30:null});
  });

  it('leaves a case reopened after its first resolution out of the days-to-resolve bands',async()=>{
    const owners=unitPeople().slice(0,26);
    await many(owners.slice(0,25),{intake:-17,resolved:-7});
    await grievance(owners[25],{intake:-87,resolved:-7,open:true});
    expect((await read('get_pulse_days_to_resolve')).weeks[7]).toMatchObject({state:'ready',under30:25,from30to60:0,over60:0});
  });

  it('releases every week in bands with the same members, and no comparison of means',async()=>{
    const owners=unitPeople().slice(0,25);
    for(let ago=8;ago>=1;ago--)await many(owners,{intake:-7*ago-(ago>4?20:10),resolved:-7*ago});
    const days=await read('get_pulse_days_to_resolve');
    expect(days.weeks.every(w=>w.state==='ready'&&w.under30===25&&w.from30to60===0&&w.over60===0)).toBe(true);
    expect(days).not.toHaveProperty('comparison');
  });

  it('releases weekly opened and resolved together, and the cohort status only when no week is withheld',async()=>{
    const owners=unitPeople();
    await many(owners.slice(0,24),{intake:-5});
    let casework=await read('get_pulse_casework');
    expect(casework.weeks[7]).toMatchObject({state:'withheld',opened:null,resolved:null});
    expect(casework.weeks.slice(0,7).every(w=>w.state==='ready'&&w.opened===0&&w.resolved===0)).toBe(true);
    // The cohort total would equal the weeks' sum and reveal the withheld week.
    expect(casework.status).toMatchObject({state:'withheld',opened:null,resolvedInWeeks:null,open:null,resolved:null});
    expect(casework.tags).toEqual({state:'unavailable',reason:'no_approved_taxonomy'});
    await grievance(owners[24],{intake:-6});
    await thaw();
    casework=await read('get_pulse_casework');
    expect(casework.weeks[7]).toMatchObject({state:'ready',opened:25,resolved:0});
    expect(casework.status).toMatchObject({state:'ready',opened:25,resolvedInWeeks:0,open:25,resolved:0});
    expect(casework).not.toHaveProperty('historyComplete');
    expect(casework.counts).toBe('members');
  });

  it('counts each member once in the eight weeks status, however many weeks they opened a case in (#12669)',async()=>{
    const owners=unitPeople().slice(0,25);
    // The same 25 members open a case in each of two weeks and resolve the earlier one.
    await many(owners,{intake:-12,resolved:-9});
    await many(owners,{intake:-5});
    const casework=await read('get_pulse_casework');
    expect(casework.weeks[6]).toMatchObject({state:'ready',opened:25,resolved:25});
    expect(casework.weeks[7]).toMatchObject({state:'ready',opened:25,resolved:0});
    // 50 cases, 25 members: opened, resolved in the weeks, still open and now resolved are all the same 25.
    expect(casework.status).toMatchObject({state:'ready',opened:25,resolvedInWeeks:25,open:25,resolved:25});
  });

  it('withholds what was shown once the organization raises its floor',async()=>{
    await many(unitPeople().slice(0,25),{overdue:true});
    expect((await read('get_pulse_open_overdue')).state).toBe('ready');
    await floor(30);
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'withheld',open:null});
  });

  it('releases overlapping weeks and charts on their own partitions, and withholds a one-person change to the same week (partition D, #12669)',async()=>{
    // 30 members of the steward's unit open a case in the week before last and
    // 30 in last week; 20 are in both.
    await many(people.slice(0,30),{intake:-12});
    await many(people.slice(10,40),{intake:-5});
    let casework=await read('get_pulse_casework');
    // One organization-wide partition would refuse last week: it splits the first week's 30 into 20 and 10.
    expect(casework.weeks[6]).toMatchObject({state:'ready',opened:30});
    expect(casework.weeks[7]).toMatchObject({state:'ready',opened:30});
    expect(casework.status).toMatchObject({state:'ready',opened:40,open:40});
    // Another chart's set of the same people is released on its own partition too.
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'ready',open:40,overdue:0});
    // A refresh of the same week with one more member is still a one-person change.
    await grievance(people[40],{intake:-5});
    await thaw();
    casework=await read('get_pulse_casework');
    expect(casework.weeks[7]).toMatchObject({state:'withheld',opened:null});
    expect(casework.weeks[6]).toMatchObject({state:'ready',opened:30});
    // The Casework reads wrote only scoped partitions, never the organization-wide one.
    const scopes=(await db.query('select scope from private.pulse_release_partitions where organization_id=$1 order by scope',[org])).rows.map(r=>r.scope);
    expect(scopes.length).toBeGreaterThan(0);
    for(const scope of scopes)expect(scope).toMatch(/^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status):\d{4}-\d{2}-\d{2}$/);
  });

  it('refuses a partition scope that names no Casework chart and week (partition D, #12669)',async()=>{
    await expect(fixture("insert into private.pulse_release_partitions(organization_id,scope) values($1,'notices:2026-11-30')",[org]))
      .rejects.toMatchObject({code:'23514'});
    await fixture("insert into private.pulse_release_partitions(organization_id,scope) values($1,'casework:2026-11-30')",[org]);
    // The organization-wide partition and a scoped one live side by side, each with its own secret.
    await fixture("insert into private.pulse_release_partitions(organization_id) values($1)",[org]);
    const rows=(await db.query("select scope,encode(secret,'hex') s from private.pulse_release_partitions where organization_id=$1 order by scope",[org])).rows;
    expect(rows.map(r=>r.scope)).toEqual(['','casework:2026-11-30']);
    expect(rows[0].s).not.toBe(rows[1].s);
  });

  it('does not disclose a one-person change on refresh',async()=>{
    await many(unitPeople().slice(0,25),{overdue:true});
    expect((await read('get_pulse_open_overdue')).open).toBe(25);
    await grievance(people[25],{overdue:true});
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'withheld',open:null});
  });

  it('counts each member once, so a second case for a counted member changes no figure, and never releases a change one person made (#12669)',async()=>{
    const owners=unitPeople().slice(0,25);
    await many(owners);
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'ready',counts:'members',open:25,overdue:0});
    // A second open case for a member already counted: still 25 members, the same set.
    await grievance(owners[0]);
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'ready',open:25,overdue:0});
    // A member whose cases all leave is a one-person change: withheld.
    await fixture('delete from public.member_cases where user_id=$1 and organization_id=$2',[owners[0],org]);
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'withheld',open:null});
    // One overdue case for a counted member splits off a group of one: withheld.
    await grievance(owners[0]);await grievance(owners[1],{overdue:true});
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'withheld',open:null,overdue:null});
  });

  it('releases an uneven first distribution: most members with one case, some with two or three (#12669)',async()=>{
    const owners=unitPeople().slice(0,25);
    await many(owners,{overdue:true});
    await many(owners.slice(0,4),{overdue:true});await grievance(owners[0],{overdue:true});
    expect(await read('get_pulse_open_overdue')).toMatchObject({state:'ready',open:25,overdue:25});
    await many(owners,{intake:-5});await many(owners.slice(0,3),{intake:-4});
    expect((await read('get_pulse_casework')).weeks[7]).toMatchObject({state:'ready',opened:25});
  });

  it('admits staff by their grant for the selected chapter, not the legacy role row',async()=>{
    const second='pulse-three-c-'+org,coordinator=randomUUID(),session=randomUUID();
    await db.query("insert into auth.users(id,email) values($1::uuid,$1::text||'@example.invalid')",[coordinator]);
    await fixture('insert into public.chapters(id,slug,name,organization_id,order_index) values($1,$1,$1,$2,997904)',[second,org]);
    await fixture(OPEN_STEWARD_READING_SQL, [[org]]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing",[org,coordinator]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now()),($1,$3,'active',true,now()) on conflict(user_id,chapter_id) do update set status='active'",[coordinator,chapter,second]);
    // The legacy projection keeps the first chapter; the grants name both.
    await fixture("insert into public.member_roles(user_id,role,chapter_id) values($1,'coordinator',$2)",[coordinator,chapter]);
    await fixture("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2),($1,'coordinator',$3)",[coordinator,chapter,second]);
    await fixture('update public.member_profiles set chapter_id=$2 where id=$1',[coordinator,second]);
    sessions.set(coordinator,session);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())",[session,coordinator]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())",[randomUUID(),coordinator]);
    expect(await read('get_pulse_open_overdue',coordinator,second)).toMatchObject({state:'no_eligible_records',open:0});
    expect((await options(coordinator)).map(o=>o.key)).toEqual(expect.arrayContaining(CASEWORK_KEYS));
    // A chapter with no grant is still refused.
    await fixture('delete from public.member_role_chapters where user_id=$1 and chapter_id=$2',[coordinator,second]);
    expect(await read('get_pulse_open_overdue',coordinator,second)).toEqual({state:'unavailable'});
    // The grant in the chapter the legacy row still names is
    // revoked while another grant keeps that row; selecting it is refused, not zeros.
    await fixture("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2)",[coordinator,second]);
    await fixture('delete from public.member_role_chapters where user_id=$1 and chapter_id=$2',[coordinator,chapter]);
    await fixture('update public.member_profiles set chapter_id=$2 where id=$1',[coordinator,chapter]);
    expect((await db.query("select chapter_id from public.member_roles where user_id=$1 and role='coordinator'",[coordinator])).rows[0].chapter_id).toBe(chapter);
    for(const name of ['get_pulse_open_overdue','get_pulse_resolution_rate','get_pulse_days_to_resolve','get_pulse_casework'])
      expect(await read(name,coordinator,chapter)).toEqual({state:'unavailable'});
    expect((await options(coordinator)).map(o=>o.key)).not.toContain('ready:open-overdue');
  });

  it('refuses chapter staff with no second factor where the organization requires staff MFA',async()=>{
    const unenrolled=randomUUID(),session=randomUUID();
    await db.query("insert into auth.users(id,email) values($1::uuid,$1::text||'@example.invalid')",[unenrolled]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing",[org,unenrolled]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now()) on conflict(user_id,chapter_id) do update set status='active'",[unenrolled,chapter]);
    await fixture("insert into public.member_roles(user_id,role,chapter_id) values($1,'coordinator',$2)",[unenrolled,chapter]);
    await fixture("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2)",[unenrolled,chapter]);
    await fixture('update public.member_profiles set chapter_id=$2 where id=$1',[unenrolled,chapter]);
    sessions.set(unenrolled,session);
    // An aal1 session with no verified factor passes the member MFA predicate, not the staff requirement.
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal1',now(),now())",[session,unenrolled]);
    await many(unitPeople().slice(0,25),{overdue:true});
    expect(await as(unenrolled,'select private.mfa_satisfied() v',[],'aal1').catch(()=>null)).not.toBe(false);
    for(const name of ['get_pulse_open_overdue','get_pulse_resolution_rate','get_pulse_days_to_resolve','get_pulse_casework'])
      expect(await as(unenrolled,`select public.${name}($1) v`,[chapter],'aal1')).toEqual({state:'unavailable'});
    expect((await as(unenrolled,'select public.pulse_ready_chart_options() v',[],'aal1')).map(o=>o.key)).not.toContain('ready:open-overdue');
    // The layout options either refuse the hat or offer no Casework key.
    const layout=await as(unenrolled,"select public.get_pulse_layout($1,'coordinator') v",[chapter],'aal1').catch(()=>({options:[]}));
    expect(layout.options).not.toContain('ready:open-overdue');
  });

  it('gives a platform organization no Casework option and no figures',async()=>{
    await many(unitPeople().slice(0,25),{overdue:true});
    await fixture("update public.organizations set kind='union' where kind='platform'");
    await fixture("update public.organizations set kind='platform' where id=$1",[org]);
    expect((await options(admin)).map(o=>o.key)).not.toContain('ready:open-overdue');
    expect(await read('get_pulse_open_overdue',admin)).toEqual({state:'unavailable'});
  });

  // #12684: a completed week's figure is frozen for its reader the first time it is served.
  const frozen=(reader)=>db.query('select chart,week_starts_on::text w,state,figure from private.pulse_casework_frozen_weeks where organization_id=$1 and reader_id=$2 order by chart,week_starts_on',[org,reader]).then(r=>r.rows);
  // Tooling ledger 1489: every completed week, the latest one too, is stored
  // on its first served read; there is no five-minute wait after a week ends.
  it('stores the latest completed week on its first read, so a case deleted after that read leaves it unchanged (ledger 1489)',async()=>{
    const owners=unitPeople().slice(0,25);
    // Opened and resolved in the latest completed week (weeks[7]).
    const cases=await many(owners,{intake:-5,resolved:-4});
    const first=await read('get_pulse_casework');
    expect(first.weeks[7]).toMatchObject({state:'ready',opened:25,resolved:25});
    const latest=(await db.query("select (date_trunc('week', now() at time zone 'America/New_York')::date - 7)::text v")).rows[0].v;
    expect((await frozen(steward)).some(r=>r.chart==='casework'&&r.w===latest)).toBe(true);
    await fixture('delete from public.member_cases where id=$1',[cases[0]]);
    expect((await read('get_pulse_casework')).weeks[7]).toEqual(first.weeks[7]);
  });
  it('serves a closed week unchanged after later activity, a counted member\'s cases deleted and a reopened case (#12684)',async()=>{
    const owners=unitPeople().slice(0,25);
    // Due on day 60 the week before last, all in time; first resolved that week in under 30 days.
    const due=await many(owners,{intake:-74,resolved:-67});
    const fast=await many(owners,{intake:-24,resolved:-14});
    const first={rate:await read('get_pulse_resolution_rate'),days:await read('get_pulse_days_to_resolve'),casework:await read('get_pulse_casework')};
    expect(first.rate.weeks[6]).toMatchObject({state:'ready',cohort:25,resolved:25,percentage:100});
    expect(first.days.weeks[6]).toMatchObject({state:'ready',under30:25});
    expect(first.casework.weeks[6]).toMatchObject({state:'ready',resolved:25});
    expect(first.casework.weeks[4]).toMatchObject({state:'ready',opened:25});
    // Later: one more member in each week; one counted member's cases go, as
    // account deletion removes them; another's is reopened.
    await grievance(people[25],{intake:-74,resolved:-67});await grievance(people[25],{intake:-24,resolved:-14});
    await fixture('delete from public.member_cases where id=any($1::uuid[])',[[due[0],fast[0]]]);
    await fixture("update public.member_cases set status='active' where id=$1",[fast[1]]);
    const later={rate:await read('get_pulse_resolution_rate'),days:await read('get_pulse_days_to_resolve'),casework:await read('get_pulse_casework')};
    expect(later.rate.weeks).toEqual(first.rate.weeks);
    expect(later.days.weeks).toEqual(first.days.weeks);
    expect(later.casework.weeks).toEqual(first.casework.weeks);
    // The freeze is what holds them: the live figures would now differ.
    await thaw();
    expect((await read('get_pulse_days_to_resolve')).weeks[6]).not.toEqual(first.days.weeks[6]);
    expect((await read('get_pulse_resolution_rate')).weeks[6]).not.toEqual(first.rate.weeks[6]);
  });

  it('keeps a withheld closed week withheld, with the eight weeks status, and freezes each reader apart (#12684)',async()=>{
    const owners=unitPeople().slice(0,25);
    await many(owners.slice(0,24),{intake:-12});
    expect((await read('get_pulse_casework')).weeks[6]).toMatchObject({state:'withheld',opened:null});
    // The 25th member would release it live; the steward was already shown it withheld.
    await grievance(owners[24],{intake:-12});
    const again=await read('get_pulse_casework');
    expect(again.weeks[6]).toMatchObject({state:'withheld',opened:null,resolved:null});
    expect(again.status).toMatchObject({state:'withheld',opened:null});
    // Another reader's first read is their own: a chapter coordinator (whose
    // readable rows hold the same 25 people) is served the week released.
    const coordinator=member;
    await as(admin,"select public.set_member_access_role($1,$2,'coordinator',true,null,null) v",[coordinator,chapter]);
    expect((await read('get_pulse_casework',coordinator)).weeks[6]).toMatchObject({state:'ready',opened:25});
    expect((await read('get_pulse_casework')).weeks[6]).toMatchObject({state:'withheld'});
    const stored=await frozen(steward);
    expect(stored).toHaveLength(8);
    expect(stored.every(r=>r.chart==='casework'&&r.figure.state===r.state&&r.figure.weekStart===r.w)).toBe(true);
    // Only completed Eastern weeks are stored, the latest one included (ledger
    // 1489), and no person or case identifier.
    const monday=(await db.query("select date_trunc('week', now() at time zone 'America/New_York')::date::text v")).rows[0].v;
    const latest=(await db.query("select (date_trunc('week', now() at time zone 'America/New_York')::date - 7)::text v")).rows[0].v;
    expect(stored.every(r=>r.w<monday)).toBe(true);
    expect(stored.some(r=>r.w===latest)).toBe(true);
    const text=JSON.stringify(await db.query('select * from private.pulse_casework_frozen_weeks where organization_id=$1',[org]).then(r=>r.rows.map(({figure})=>figure)));
    for(const id of [...people,steward,admin,member])expect(text).not.toContain(id);
  });

  it('keeps frozen weeks private, refuses a figure with any other field, and removes them with the reader\'s account (#12684)',async()=>{
    const table=(await db.query("select c.relrowsecurity r,c.relforcerowsecurity f from pg_class c where c.oid='private.pulse_casework_frozen_weeks'::regclass")).rows[0];
    expect(table).toEqual({r:true,f:true});
    const grants=await db.query("select r,has_table_privilege(r,'private.pulse_casework_frozen_weeks','SELECT,INSERT,UPDATE,DELETE') t from unnest(array['anon','authenticated','service_role']) r");
    for(const row of grants.rows)expect(row.t).toBe(false);
    const fk=await db.query("select confdeltype d from pg_constraint where conrelid='private.pulse_casework_frozen_weeks'::regclass and confrelid='auth.users'::regclass");
    expect(fk.rows).toEqual([{d:'c'}]);
    await expect(fixture("insert into private.pulse_casework_frozen_weeks(organization_id,chapter_id,reader_id,chart,week_starts_on,anonymity_floor,state,figure) values($1,$2,$3,'casework','2026-11-30',25,'ready',$4)",
      [org,chapter,steward,JSON.stringify({weekStart:'2026-11-30',state:'ready',opened:25,people:[people[0]]})])).rejects.toMatchObject({code:'23514'});
    await expect(fixture("insert into private.pulse_casework_frozen_weeks(organization_id,chapter_id,reader_id,chart,week_starts_on,anonymity_floor,state,figure) values($1,$2,$3,'casework','2026-12-01',25,'ready',$4)",
      [org,chapter,steward,JSON.stringify({weekStart:'2026-12-01',state:'ready',opened:25})])).rejects.toMatchObject({code:'23514'});
  });

  it('recomputes a stored week under the live guard when the organization changes its floor, either way (#13554)',async()=>{
    await many(unitPeople().slice(0,25),{intake:-12});
    await floor(30);
    expect((await read('get_pulse_casework')).weeks[6]).toMatchObject({state:'withheld',opened:null});
    // Lowered: the week stored under 30 is not served under 25; it is recomputed and released.
    await floor(25);
    expect((await read('get_pulse_casework')).weeks[6]).toMatchObject({state:'ready',opened:25});
    // Raised: the week stored under 25 is not served under 40; the live guard withholds it.
    await floor(40);
    const raised=await read('get_pulse_casework');
    expect(raised.weeks[6]).toMatchObject({state:'withheld',opened:null});
    expect(raised.status).toMatchObject({state:'withheld',opened:null});
    // Each floor keeps its own stored week; a read serves only the current floor's.
    const rows=(await db.query("select anonymity_floor f,state from private.pulse_casework_frozen_weeks where organization_id=$1 and reader_id=$2 and chart='casework' and week_starts_on=$3::date order by anonymity_floor",[org,steward,raised.weeks[6].weekStart])).rows;
    expect(rows).toEqual([{f:25,state:'ready'},{f:30,state:'withheld'},{f:40,state:'withheld'}]);
  });

  it('withholds the eight weeks status when a member counted in a stored week is removed, though the stored week keeps its figure (#13554)',async()=>{
    const owners=unitPeople().slice(0,30);
    await many(owners,{intake:-12});
    const first=await read('get_pulse_casework');
    expect(first.weeks[6]).toMatchObject({state:'ready',opened:30});
    expect(first.status).toMatchObject({state:'ready',opened:30});
    // One counted member's cases go, as account deletion removes them.
    await fixture('delete from public.member_cases where user_id=$1 and organization_id=$2',[owners[0],org]);
    // Next week's status partition starts fresh: it would accept the 29 on its own.
    await fixture("delete from private.pulse_release_partitions where organization_id=$1 and scope like 'casework-status:%'",[org]);
    const later=await read('get_pulse_casework');
    // The stored week is served unchanged, but its own live guard refuses the
    // one-person change, so the status is withheld rather than released at 29.
    expect(later.weeks[6]).toEqual(first.weeks[6]);
    expect(later.status).toMatchObject({state:'withheld',opened:null,resolvedInWeeks:null,open:null,resolved:null});
  });

  it('removes the organization\'s stored weeks when a learning-period undo erases a practice case (#13554)',async()=>{
    const owners=unitPeople().slice(0,25);
    await many(owners.slice(0,24),{intake:-12});
    await releaseLearningPeriodHold(db);
    await as(admin,'select public.start_organization_learning_period() v');
    // The fixture organization was inserted with triggers off, so give it the default case catalog intake checks.
    await fixture('insert into public.organization_case_types(organization_id,type_key,label_en,label_es) select $1,d.type_key,d.label_en,d.label_es from private.default_organization_case_types() d on conflict do nothing',[org]);
    // A practice case the steward opened at intake for the 25th member, recorded in the week before last.
    const made=await as(steward,"select public.open_member_case($1,'Intake practice','Pay','',null,null,null,null,null,false) v",[owners[24]]);
    await fixture('update private.casework_record_versions set at=$2::timestamptz where case_id=$1',[made.caseId,await eastern(-12)]);
    expect((await read('get_pulse_casework')).weeks[6]).toMatchObject({state:'ready',opened:25});
    // Another reader's stored weeks in the organization go too.
    const coordinator=member;
    await as(admin,"select public.set_member_access_role($1,$2,'coordinator',true,null,null) v",[coordinator,chapter]);
    expect((await read('get_pulse_casework',coordinator)).weeks[6]).toMatchObject({state:'ready',opened:25});
    const entry=(await db.query("select id from private.learning_action_journal where target_table='public.member_cases' and target_id=$1 and action_kind='case_create'",[made.caseId])).rows[0].id;
    expect(await as(steward,'select public.undo_my_learning_action($1,1) v',[entry])).toMatchObject({status:'undone'});
    expect((await db.query('select count(*)::int n from private.pulse_casework_frozen_weeks where organization_id=$1',[org])).rows[0].n).toBe(0);
    // The next read recomputes the week without the practice case: 24 members, under the floor.
    expect((await read('get_pulse_casework')).weeks[6]).toMatchObject({state:'withheld',opened:null});
  });

  it('reads its clock from the trigger-captured case history that every case write feeds',async()=>{
    const {rows}=await db.query("select count(*)::int n from pg_trigger where tgrelid='public.member_cases'::regclass and tgname='casework_record_version' and not tgisinternal and tgenabled<>'D'");
    expect(rows[0].n).toBe(1);
    const grants=await db.query("select r,f,has_function_privilege(r,f,'EXECUTE') x from unnest(array['anon','authenticated','service_role']) r cross join unnest(array['private.pulse_days_to_resolve_owners(uuid,text,date[])','private.pulse_casework_rows(uuid,text)','private.pulse_casework_allowed(uuid,text)','private.pulse_casework_procedure(uuid,text)','public.get_pulse_open_overdue(text)','public.get_pulse_resolution_rate(text)','public.get_pulse_days_to_resolve(text)','public.get_pulse_casework(text)']) f");
    for(const row of grants.rows)expect(row.x).toBe(row.r==='authenticated'&&row.f.startsWith('public.'));
    // #12669: the exact-total grouping helpers are gone.
    const retired=await db.query("select to_regprocedure('private.pulse_contribution_groups(jsonb)') a,to_regprocedure('private.pulse_total_groups(jsonb)') b");
    expect(retired.rows[0]).toEqual({a:null,b:null});
  });

  it('freezes Days to resolve at the Eastern Monday boundary (1489 + 1664)',async()=>{
    const owners=unitPeople().slice(0,25);
    const ids=await many(owners,{intake:-8,resolved:-1});
    const next=await grievance(unitPeople()[25],{intake:-8,resolved:0});
    // One microsecond before Monday belongs to the completed week. Monday itself does not.
    await fixture(`update private.casework_record_versions set at=
      (date_trunc('week',now() at time zone 'America/New_York') at time zone 'America/New_York')
      - case when case_id=$1 then interval '0' else interval '1 microsecond' end
      where op='UPDATE' and case_id=any($2::uuid[])`,[next,[...ids,next]]);
    const first=await read('get_pulse_days_to_resolve');
    expect(first.weeks[7]).toMatchObject({state:'ready',under30:25,from30to60:0,over60:0});
    const stored=(await frozen(steward)).filter(r=>r.chart==='days-to-resolve');
    await fixture('delete from public.member_cases where id=$1',[ids[0]]);
    const again=await read('get_pulse_days_to_resolve');
    expect(stored.map(r=>r.figure)).toEqual(first.weeks);
    expect(again).toEqual(first);
    // The same reader without the stored figures now has only 24 eligible owners.
    await thaw();
    expect((await read('get_pulse_days_to_resolve')).weeks[7].state).toBe('withheld');
  });

  // The read 20261211143000 replaces, installed beside it for one
  // scenario (rolled back with it), so both answer the same steps.
  const BEFORE='private.pulse_days_to_resolve_before_1664';
  async function installBefore(){
    // The 1664 baseline needs its original one-row-per-case helper too.
    // Ledger 1675 changed the live helper to one witness per chart fact.
    const original=readFileSync('supabase/migrations/20261202042836_case_deadline_zones_remaining_readers.sql','utf8');
    const rows=original.match(/CREATE OR REPLACE FUNCTION private\.pulse_casework_rows\([^]*?\$function\$;/)[0];
    await db.query(rows.replace('private.pulse_casework_rows(', 'private.pulse_casework_rows_before_1664('));
    await db.query('revoke all on function private.pulse_casework_rows_before_1664(uuid,text) from public,anon,authenticated,service_role');
    const code=readFileSync(FIRST_READ_MIGRATION,'utf8');
    const start=code.indexOf('create or replace function public.get_pulse_days_to_resolve(p_chapter_id text)');
    const end=code.indexOf('$function$;',start)+'$function$;'.length;
    expect(start).toBeGreaterThan(0);
    await db.query(code.slice(start,end).replace('public.get_pulse_days_to_resolve(',`${BEFORE}(`)
      .replace('private.pulse_casework_rows(', 'private.pulse_casework_rows_before_1664('));
    await db.query(`revoke all on function ${BEFORE}(text) from public,anon,service_role`);
    await db.query(`grant usage on schema private to authenticated`);
    await db.query(`grant execute on function ${BEFORE}(text) to authenticated`);
  }
  // Runs the same steps against the replaced read and the new one, each from the
  // same state, with the eight Days to resolve partitions salted alike, and
  // returns what each served, the partitions it left and the weeks it stored.
  async function both(steps){
    const result={};
    for(const [key,name] of [['before',BEFORE],['after','public.get_pulse_days_to_resolve']]){
      await db.query('savepoint compare');
      try{
        await fixture("insert into private.pulse_release_partitions(organization_id,scope,secret) select $1,'days-to-resolve:'||(date_trunc('week', now() at time zone 'America/New_York')::date - 7*a)::text,decode(repeat('ab',32),'hex') from generate_series(1,8) a on conflict do nothing",[org]);
        const served=[];
        await steps(async(user=steward)=>{const value=await as(user,`select ${name}($1) v`,[chapter]);served.push(value);return value;});
        const partitions=(await db.query("select scope,atoms from private.pulse_release_partitions where organization_id=$1 and scope like 'days-to-resolve:%' order by scope",[org])).rows;
        const stored=(await db.query("select reader_id,week_starts_on::text w,anonymity_floor,state,figure from private.pulse_casework_frozen_weeks where organization_id=$1 and chart='days-to-resolve' order by 1,2,3",[org])).rows;
        result[key]={served,partitions,stored};
      }finally{await db.query('rollback to savepoint compare');}
    }
    return result;
  }

  it('serves what the replaced read served, and leaves the same partitions and stored weeks, across bands, the read rule and the freeze',async()=>{
    await installBefore();
    const unit=unitPeople();const other=people.slice(50,60);
    const restrict=(ids)=>fixture("update public.member_cases set is_restricted=true,restriction_reason='Proof restriction',restricted_at=now() where id=any($1::uuid[])",[ids]);
    const seal=(id)=>fixture('insert into private.case_identity_privacy(case_id) values($1)',[id]);
    // Latest week: 25 owners under 30 days; three of them also 30 to 60; one over 60 alone.
    await many(unit.slice(0,25),{intake:-17,resolved:-7});
    await many(unit.slice(0,3),{intake:-47,resolved:-6});
    await grievance(unit[3],{intake:-80,resolved:-5});
    // Week before: 26 owners 30 to 60; one more owner's only case there is restricted
    // (the steward may not read it); another has a sealed case and a readable one.
    await many(unit.slice(0,26),{intake:-50,resolved:-13});
    await restrict([await grievance(unit[26],{intake:-50,resolved:-13})]);
    await seal(await grievance(unit[27],{intake:-49,resolved:-12}));await grievance(unit[27],{intake:-48,resolved:-12});
    // Neighbour unit owners the steward does not read; a case with no recorded intake;
    // a reopened case; the steward's own case; an erased practice case; another chapter's case.
    await many(other,{intake:-40,resolved:-20});
    await grievance(unit[28],{intake:-40,resolved:-20,history:false});
    await grievance(unit[29],{intake:-40,resolved:-20,open:true});
    await grievance(steward,{intake:-40,resolved:-20});
    await fixture('update public.member_cases set learning_undone_at=now() where id=$1',[await grievance(unit[30],{intake:-40,resolved:-20})]);
    await grievance(unit[31],{intake:-40,resolved:-20,chapterID:foreignChapter,orgID:foreignOrg});
    // Older weeks: one released week of 25 in bands, one week one under the floor, history the eight weeks never show.
    await many(unit.slice(20,45),{intake:-61,resolved:-34});
    await many(unit.slice(0,24),{intake:-70,resolved:-48});
    await many(unit.slice(0,25),{intake:-400,resolved:-380});
    const result=await both(async(read)=>{
      await read();await read(admin);
      // A stored read; then one week thawed for the steward, after a member moves band there.
      await read();
      await fixture('delete from public.member_cases where user_id=$1 and organization_id=$2 and status=$3',[unit[4],org,'resolved']);
      await grievance(unit[4],{intake:-47,resolved:-7});
      await fixture("delete from private.pulse_casework_frozen_weeks where organization_id=$1 and reader_id=$2 and week_starts_on=(date_trunc('week', now() at time zone 'America/New_York')::date - 7)",[org,steward]);
      await read();
      // Every week thawed, under a higher floor and back.
      await thaw();await floor(26);await read();await floor(25);await thaw();await read();await read(admin);
    });
    expect(result.after).toEqual(result.before);
    // The steps are not trivial: the first read releases, withholds and has empty weeks.
    const states=new Set(result.before.served[0].weeks.map(w=>w.state));
    expect([...states].sort()).toEqual(['no_eligible_records','ready','withheld']);
    expect(result.before.served[0].weeks[6]).toMatchObject({state:'ready',under30:0,from30to60:27,over60:0});
    expect(result.before.partitions.some(p=>p.atoms.length>0)).toBe(true);
    expect(result.before.stored.length).toBeGreaterThan(0);
  },120000);

  it('counts only readable facts, stopping at one readable witness for identical cases (1675)',async()=>{
    const owners=unitPeople().slice(0,25);
    await bulk(owners,12,{intake:-67,resolved:-10,tag:'due'});
    await bulk(owners,12,{intake:-5,resolved:-4,tag:'recent'});
    await many(owners,{intake:-5,overdue:true});
    await db.query("set local track_functions='all'");
    const checks=async()=>(await db.query("select coalesce(sum(calls),0)::int n from pg_stat_xact_user_functions where schemaname='private' and funcname='chapter_case_readable'")).rows[0].n;
    // One witness per fact must not depend on the plan. CI's shared database
    // chose a hash plan that ran the read rule on every case (8,926 calls);
    // the second pass forces that kind of plan here.
    const plans=['enable_nestloop','enable_indexscan','enable_bitmapscan'];
    for(const forced of [false,true]){
      for(const setting of plans)await db.query(`set local ${setting}=${forced?'off':'on'}`);
      await thaw();
      for(const [name,expected] of [
        ['get_pulse_open_overdue',{open:25,overdue:25}],
        ['get_pulse_resolution_rate',{cohort:25,resolved:25,percentage:100}],
        ['get_pulse_casework',{opened:25,resolved:25}],
      ]){
        const before=await checks();
        const result=await read(name);
        expect(result.weeks?.[7]??result).toMatchObject({state:'ready',...expected});
        expect((await checks())-before).toBe(75);
      }
    }
    for(const setting of plans)await db.query(`set local ${setting}=on`);
    // Identical facts do not authorize an unreadable sibling; one
    // remaining readable case is enough, and none means withholding.
    await fixture("insert into private.case_identity_privacy(case_id) select id from public.member_cases where user_id=$1 and reference like 'PB-due-%' and reference not like '%-12'",[owners[0]]);
    await thaw();
    expect((await read('get_pulse_resolution_rate')).weeks[7]).toMatchObject({state:'ready',cohort:25});
    await fixture("insert into private.case_identity_privacy(case_id) select id from public.member_cases where user_id=$1 and reference like 'PB-due-%-12'",[owners[0]]);
    await thaw();
    expect((await read('get_pulse_resolution_rate')).weeks[7]).toMatchObject({state:'withheld',cohort:null});
    // SCENARIO_BUDGET scales with the CI runner; a fixed 60 s ran out on Depot.
  });

  it('reads 625 cases in one week, beside a year of older history, in a fraction of the time the replaced read took',async()=>{
    await installBefore();
    const owners=unitPeople().slice(0,25);
    await bulk(owners,25,{intake:-17,resolved:-7,tag:'timed'});
    await bulk(owners,10,{intake:-300,resolved:-290,tag:'older'});
    // Count the case read rule's calls in this transaction (rolled back with the scenario).
    await db.query("set local track_functions='all'");
    const checks=async()=>(await db.query("select coalesce(sum(calls),0)::int n from pg_stat_xact_user_functions where schemaname='private' and funcname='chapter_case_readable'")).rows[0].n;
    const timed=async(name,{stored=false}={})=>{
      if(!stored)await thaw();
      const calls=await checks();const start=performance.now();
      const value=await as(steward,`select ${name}($1) v`,[chapter]);
      return {ms:performance.now()-start,value,checks:(await checks())-calls};
    };
    const before=await timed(BEFORE);
    const after=await timed('public.get_pulse_days_to_resolve');
    expect(after.value).toEqual(before.value);
    expect(after.value.weeks[7]).toMatchObject({state:'ready',under30:25,from30to60:0,over60:0});
    // The replaced read checked every case of the chapter against the read rule;
    // this one checks one case per week, band and owner.
    expect(before.checks).toBeGreaterThanOrEqual(875);
    expect(after.checks).toBe(25);
    expect(after.ms).toBeLessThan(before.ms/4);
    // The weeks this read stored are served without reading an owner, including the latest week.
    const again=await timed('public.get_pulse_days_to_resolve',{stored:true});
    expect(again.value).toEqual(after.value);
    expect(again.checks).toBe(0);
    // The replaced read paid the whole cost again for weeks it served stored.
    expect((await timed(BEFORE,{stored:true})).checks).toBeGreaterThanOrEqual(875);
  },120000);
});
