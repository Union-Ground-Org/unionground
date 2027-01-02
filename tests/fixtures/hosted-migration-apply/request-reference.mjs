// The requests the apply runner sent before it learned to take a listed file's
// tables first (scripts/hosted-migration-apply-runner.mjs at deb1b2c8f10,
// #15808), written out without importing anything from the runner.
// tests/hosted-migration-apply-lock-first.test.js holds the requests of every
// file that is not on the list to these bytes. Change a line here only
// together with a reviewed change of what every migration sends.
const HELD_START = "do $held1$ begin perform set_config('hosted_apply.tables',(select jsonb_object_agg(c.oid::text,n.nspname||'.'||c.relname)::text from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p','m','v','f')),true); perform set_config('hosted_apply.started',extract(epoch from clock_timestamp())::text,true); exception when others then null; end; $held1$;\n";
const HELD_END = "do $held2$ declare ended text:=extract(epoch from clock_timestamp())::text; begin if current_setting('hosted_apply.tables',true) is null then return; end if; perform set_config('hosted_apply.held',jsonb_build_object('began',extract(epoch from now()),'started',current_setting('hosted_apply.started',true)::numeric,'ended',ended::numeric,'locks',(select coalesce(jsonb_agg(jsonb_build_object('on',h.held,'modes',h.modes) order by h.held),'[]') from (select x.held,jsonb_agg(distinct x.mode) modes from (select case when l.locktype='advisory' then 'advisory lock '||case when l.objsubid=1 then ((l.classid::bigint<<32)|l.objid::bigint)::text else l.classid::text||', '||l.objid::text end else current_setting('hosted_apply.tables',true)::jsonb->>coalesce(i.indrelid,l.relation)::text end held,l.mode from pg_catalog.pg_locks l left join pg_catalog.pg_index i on l.locktype='relation' and i.indexrelid=l.relation where l.pid=pg_backend_pid() and l.granted and l.locktype in ('relation','advisory') and l.mode in ('ShareLock','ShareRowExclusiveLock','ExclusiveLock','AccessExclusiveLock')) x where x.held is not null group by x.held) h))::text,true); exception when others then null; end; $held2$;\n";
const ANSWER = "current_setting('hosted_apply.held',true) held_locks,extract(epoch from clock_timestamp())::text held_until";
const SETTINGS = "set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';\n";

const run = (mark, { file, sha256, body, source }) => `${mark}${file} sha256 ${sha256}\n${body}\ninsert into supabase_migrations.schema_migrations(version,name,statements) values ('${file.slice(0, 14)}','${file.slice(15, -4)}',array[$src_late2d$${source}$src_late2d$]::text[]);\n`;

// cte and state: the kit's lifecycle-cte.sql and state-select.sql. pre: the
// preflight's state hash. post: the approved rehearsal's, only for the apply.
export function referenceRequest({ cte, state, pre, post = null, prior = [], file }) {
  const read = `${cte.trimEnd()},\nst as materialized (${state.trim()} state)\n`;
  const hash = `(${read}select encode(sha256(convert_to(st.state::text,'UTF8')),'hex') from st)`;
  return `begin isolation level read committed;\n${SETTINGS}lock table supabase_migrations.schema_migrations in share row exclusive mode;\n`
    + `do $pre$ begin if current_setting('transaction_read_only')<>'off' or ${hash}<>'${pre}' then raise exception 'Exact preflight state drift'; end if; end; $pre$;\n`
    + HELD_START
    + (prior.length ? prior.map((one) => run("-- prior ", one)).join("") + SETTINGS : "")
    + run("-- ", file)
    + `set local search_path='';set local statement_timeout='60s';\n${HELD_END}`
    + (post
      ? `do $post$ begin if ${hash}<>'${post}' then raise exception 'Post state differs from the validated rehearsal'; end if; end; $post$;\nselect ${ANSWER};\ncommit;\n`
      : `${read}select st.state,encode(sha256(convert_to(st.state::text,'UTF8')),'hex') state_sha256,${ANSWER} from st;\nrollback;\n`);
}
