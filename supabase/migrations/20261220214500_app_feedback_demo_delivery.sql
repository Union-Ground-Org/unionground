-- #13905 area 5: App feedback from the demo really reaches Union Ground's
-- developers, marked as from the demo with the persona's role, and never with
-- a name or an email, whatever the reply switch says. The server limits how
-- many one visitor can send. Delivery stamp assigned by the maintainers:
-- 20261220214500 (moved from 20261220204000, 20261220211000 and 20261220213600 for #15224, #15205 and #15234).
--
-- Who is "the demo": the six shared SAMPLE entry personas
-- (private.is_shared_demo_persona_user) and the people of the hidden demo
-- organization (private.user_is_demo_persona, #12624). Every visitor of the
-- shared entry signs in as the same six accounts, so a visitor is the auth
-- session the demo entry mints for them (auth.jwt() ->> 'session_id'), never
-- the account. Only a hash of that session id is kept, beside each demo row,
-- for the limits and for showing a visitor what they sent in their session.
--
-- Limits (project decision and 2A, project decision
-- limits-13905): 5 accepted sends per demo session and 200 across all demo
-- sessions in any rolling 24 hours, both at once; each send frees its slot 24
-- hours after it was accepted. Starting another session does not reset the
-- demo-wide count. A replay of an earlier send (same session and key) is not a
-- new send and is never limited. Sends are serialized, so the counts hold
-- under concurrent sends. The refusal is SQLSTATE 54000 with the time the next
-- slot frees as its detail; the context shows the limits before sending.
--
-- Unchanged: the release switch stays OFF and is checked first, as before;
-- ordinary (non-demo) senders keep exactly their checks, identity and
-- results; the operator reader already shows demo rows without contact
-- (20261211093000). No grants on any private table, no legal wording, no
-- retention decision (area 6), no intake topics (area 4).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- One row per demo feedback, naming only the hashed visitor session.
create table private.app_feedback_demo_sends (
  feedback_id uuid primary key references private.app_feedback(id) on delete cascade,
  visitor uuid not null,
  sent_at timestamptz not null default pg_catalog.now()
);
alter table private.app_feedback_demo_sends enable row level security;
revoke all on private.app_feedback_demo_sends from public, anon, authenticated, service_role;
create index app_feedback_demo_sends_visitor on private.app_feedback_demo_sends (visitor, sent_at desc);
create index app_feedback_demo_sends_sent on private.app_feedback_demo_sends (sent_at);
-- It joins the case-graph closure through its feedback row, so it takes the
-- closure's statement lock and row keys like private.app_feedback.
create trigger a00_case_graph_lock before insert or update or delete on private.app_feedback_demo_sends
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.app_feedback_demo_sends
for each row execute function private.lock_case_graph_row_keys('', '');
comment on table private.app_feedback_demo_sends is
  '#13905 area 5: links each demo feedback row to a one-way hash of the demo visitor''s auth session, for the per-visitor and demo-wide limits and the visitor''s own list. No account, name, email or address. Links older than two days are removed by the next demo send.';

-- Whether the caller is one of the demo's accounts (either kind).
create function private.app_feedback_is_demo_account(p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select p_user is not null
    and (private.is_shared_demo_persona_user(p_user) or private.user_is_demo_persona(p_user));
$function$;
revoke all on function private.app_feedback_is_demo_account(uuid) from public, anon, authenticated, service_role;

-- The demo visitor: a full session of a demo account whose auth session
-- exists, as a one-way hash of that session id. Refuses everything else.
create function private.app_feedback_demo_visitor()
returns uuid language plpgsql stable security definer set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  session_text text := (select auth.jwt() ->> 'session_id');
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied()
    or not private.app_feedback_is_demo_account(caller)
    or coalesce(session_text, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or not exists (select 1 from auth.sessions s where s.id = session_text::uuid and s.user_id = caller) then
    raise exception 'full demo session required' using errcode = '42501';
  end if;
  return pg_catalog.substr(pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to('app-feedback-demo-visitor:' || session_text, 'UTF8'), 'sha256'), 'hex'), 1, 32)::uuid;
end;
$function$;
revoke all on function private.app_feedback_demo_visitor() from public, anon, authenticated, service_role;

-- The demo's limits for one visitor, and when a refused send may be retried:
-- retryAt is null while a send is allowed; otherwise the moment both limits
-- have a free slot again (the fifth-newest send of the session and the
-- 200th-newest of the demo each free theirs 24 hours after they were sent).
create function private.app_feedback_demo_limits(p_visitor uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  per_session constant integer := 5;
  all_sessions constant integer := 200;
  window_start timestamptz := pg_catalog.now() - interval '24 hours';
  session_free timestamptz;
  demo_free timestamptz;
begin
  select d.sent_at + interval '24 hours' into session_free from private.app_feedback_demo_sends d
    where d.visitor = p_visitor and d.sent_at > window_start
    order by d.sent_at desc offset per_session - 1 limit 1;
  select d.sent_at + interval '24 hours' into demo_free from private.app_feedback_demo_sends d
    where d.sent_at > window_start
    order by d.sent_at desc offset all_sessions - 1 limit 1;
  return pg_catalog.jsonb_build_object('perSession', per_session, 'allSessions', all_sessions, 'hours', 24,
    'retryAt', case when session_free is null and demo_free is null then null
      else greatest(session_free, demo_free) end);
end;
$function$;
revoke all on function private.app_feedback_demo_limits(uuid) from public, anon, authenticated, service_role;

-- Context: unchanged for everyone else (20261218221000). A demo session gets
-- its persona's role and union, no reply contact, and demo = true.
create or replace function public.get_my_app_feedback_context(p_organization_id uuid default null::uuid, p_chapter_id text default null::text, p_role text default 'member'::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  is_demo boolean;
  visitor_key uuid;
  organization uuid;
  union_name text;
  reply_name text;
  reply_email text;
begin
  is_demo := private.app_feedback_is_demo_account((select auth.uid()));
  if is_demo then
    visitor_key := private.app_feedback_demo_visitor();
  else
    caller := private.app_feedback_sender_caller();
  end if;
  if not coalesce((select r.enabled from private.app_feedback_release r where r.singleton), false) then
    return pg_catalog.jsonb_build_object('released', false);
  end if;
  perform private.lock_case_graph_read();
  organization := coalesce(p_organization_id, private.current_mobile_staff_organization());
  if organization is null or not private.is_organization_member(organization)
    or p_role is null or p_role not in ('member','steward','organizer','coordinator','regional_rep','advisor','admin','vp','secretary','records','treasurer','roster') then
    raise exception 'active organization and role required' using errcode = '42501';
  end if;
  if p_role <> 'member' and not (
    private.has_organization_role(organization, array[p_role])
    or (p_chapter_id is not null and exists (
      select 1 from public.chapters c where c.id = p_chapter_id and c.organization_id = organization
    ) and private.member_has_chapter_role(p_chapter_id, array[p_role]))
  ) then
    raise exception 'active organization and role required' using errcode = '42501';
  end if;
  select o.name into union_name from public.organizations o where o.id = organization and o.status = 'active';
  if coalesce(pg_catalog.length(pg_catalog.btrim(union_name)), 0) not between 1 and 200 then
    raise exception 'organization context unavailable' using errcode = '22023';
  end if;
  if is_demo then
    -- The demo never sends a name or an email, whatever the switch says.
    return pg_catalog.jsonb_build_object('released', true, 'context', pg_catalog.jsonb_build_object(
      'role', p_role, 'union', union_name, 'replyName', null, 'replyEmail', null, 'demo', true,
      'limit', private.app_feedback_demo_limits(visitor_key)));
  end if;
  select nullif(pg_catalog.btrim(p.full_name), '') into reply_name from public.member_profiles p where p.id = caller;
  select nullif(pg_catalog.btrim(u.email), '') into reply_email from auth.users u where u.id = caller;
  return pg_catalog.jsonb_build_object('released', true, 'context', pg_catalog.jsonb_build_object(
    'role', p_role, 'union', union_name, 'replyName', reply_name, 'replyEmail', reply_email));
end;
$function$;

-- Send: unchanged for everyone else (20261214121500). A demo send is kept
-- with no sender, as demo, without reply or contact, linked to its hashed
-- visitor, within the limits; its replay key is scoped to that visitor.
create or replace function public.send_app_feedback(
  p_body text, p_screen text, p_platform text, p_app_version text,
  p_device text, p_system text, p_browser text, p_language text,
  p_organization_id uuid, p_chapter_id text, p_role text,
  p_reply_allowed boolean, p_client_key uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  caller uuid;
  is_demo boolean;
  visitor_key uuid;
  submission_id uuid;
  context jsonb;
  retry_at timestamptz;
  item private.app_feedback%rowtype;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  is_demo := private.app_feedback_is_demo_account((select auth.uid()));
  if is_demo then
    visitor_key := private.app_feedback_demo_visitor();
  else
    caller := private.app_feedback_sender_caller();
  end if;
  if not coalesce((select r.enabled from private.app_feedback_release r where r.singleton), false) then
    raise exception 'app feedback is not released' using errcode = '42501';
  end if;
  if p_client_key is null or p_reply_allowed is null
    or coalesce(pg_catalog.length(pg_catalog.btrim(p_body)), 0) < 1 or pg_catalog.length(p_body) > 4000
    or coalesce(pg_catalog.length(pg_catalog.btrim(p_screen)), 0) < 1 or pg_catalog.length(p_screen) > 120
    or p_platform is null or p_platform not in ('web','ios','android')
    or coalesce(pg_catalog.length(pg_catalog.btrim(p_app_version)), 0) < 1 or pg_catalog.length(p_app_version) > 80
    or coalesce(pg_catalog.length(pg_catalog.btrim(p_device)), 0) < 1 or pg_catalog.length(p_device) > 160
    or coalesce(pg_catalog.length(pg_catalog.btrim(p_system)), 0) < 1 or pg_catalog.length(p_system) > 160
    or coalesce(pg_catalog.length(pg_catalog.btrim(p_browser)), 0) < 1 or pg_catalog.length(p_browser) > 160
    or p_language is null or p_language not in ('en','es') then
    raise exception 'feedback or disclosed context is invalid' using errcode = '22023';
  end if;
  context := public.get_my_app_feedback_context(p_organization_id, p_chapter_id, p_role)->'context';
  if context is null then raise exception 'app feedback is not released' using errcode = '42501'; end if;
  if is_demo then
    -- One demo send at a time, so the limits count every committed send.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('app-feedback-demo-sends', 0));
    submission_id := private.app_feedback_submission_id(visitor_key, p_client_key);
    select f.* into item from private.app_feedback f
      join private.app_feedback_demo_sends d on d.feedback_id = f.id
      where f.id = submission_id and f.demo and d.visitor = visitor_key;
    if not found then
      if exists (select 1 from private.app_feedback f where f.id = submission_id) then
        raise exception 'feedback key belongs to a different request' using errcode = '22023';
      end if;
      retry_at := (private.app_feedback_demo_limits(visitor_key)->>'retryAt')::timestamptz;
      if retry_at is not null then
        raise exception 'demo feedback limit reached' using errcode = '54000',
          detail = pg_catalog.to_jsonb(retry_at) #>> '{}';
      end if;
      delete from private.app_feedback_demo_sends d where d.sent_at < pg_catalog.now() - interval '2 days';
      insert into private.app_feedback(id,sender_user_id,body,screen,platform,app_version,device,system,browser,language,role,union_name,demo,reply_allowed,reply_name,reply_email)
      values (submission_id,null,p_body,p_screen,p_platform,p_app_version,p_device,p_system,p_browser,p_language,
        context->>'role',context->>'union',true,false,null,null)
      returning * into item;
      insert into private.app_feedback_demo_sends(feedback_id, visitor) values (item.id, visitor_key);
    elsif (item.body,item.screen,item.platform,item.app_version,item.device,item.system,item.browser,item.language,item.role,item.union_name)
      is distinct from (p_body,p_screen,p_platform,p_app_version,p_device,p_system,p_browser,p_language,context->>'role',context->>'union') then
      raise exception 'feedback key belongs to a different request' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('id', item.id, 'createdAt', item.created_at);
  end if;
  if p_reply_allowed and (
    coalesce(pg_catalog.length(pg_catalog.btrim(context->>'replyName')), 0) not between 1 and 200
    or coalesce(pg_catalog.length(pg_catalog.btrim(context->>'replyEmail')), 0) not between 1 and 320
  ) then
    raise exception 'account reply contact is unavailable' using errcode = '22023';
  end if;
  submission_id := private.app_feedback_submission_id(caller, p_client_key);
  insert into private.app_feedback(id,sender_user_id,body,screen,platform,app_version,device,system,browser,language,role,union_name,demo,reply_allowed,reply_name,reply_email)
  values (submission_id,caller,p_body,p_screen,p_platform,p_app_version,p_device,p_system,p_browser,p_language,
    context->>'role',context->>'union',false,p_reply_allowed,
    case when p_reply_allowed then context->>'replyName' end,
    case when p_reply_allowed then context->>'replyEmail' end)
  on conflict (id) do nothing;
  select f.* into item from private.app_feedback f where f.sender_user_id = caller and f.id = submission_id;
  if not found or (item.body,item.screen,item.platform,item.app_version,item.device,item.system,item.browser,item.language,item.role,item.union_name,item.reply_allowed)
    is distinct from (p_body,p_screen,p_platform,p_app_version,p_device,p_system,p_browser,p_language,context->>'role',context->>'union',p_reply_allowed) then
    raise exception 'feedback key belongs to a different request' using errcode = '22023';
  end if;
  return pg_catalog.jsonb_build_object('id', item.id, 'createdAt', item.created_at);
end;
$function$;

-- Own list: unchanged for everyone else (20261214121500). A demo session
-- reads only what its own visitor sent; other visitors of the same shared
-- account never appear.
create or replace function public.get_my_app_feedback(
  p_before_created_at timestamptz default null, p_before_id uuid default null, p_client_key uuid default null
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  caller uuid;
  is_demo boolean;
  visitor_key uuid;
  submission_id uuid;
  result jsonb;
  found_count integer;
begin
  is_demo := private.app_feedback_is_demo_account((select auth.uid()));
  if is_demo then
    visitor_key := private.app_feedback_demo_visitor();
  else
    caller := private.app_feedback_sender_caller();
  end if;
  if not coalesce((select r.enabled from private.app_feedback_release r where r.singleton), false) then
    return pg_catalog.jsonb_build_object('released', false);
  end if;
  if (p_before_created_at is null) <> (p_before_id is null)
    or (p_client_key is not null and p_before_id is not null) then
    raise exception 'complete cursor or replay key required' using errcode = '22023';
  end if;
  perform private.lock_case_graph_read();
  submission_id := private.app_feedback_submission_id(coalesce(caller, visitor_key), p_client_key);
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',f.id,'body',f.body,'screen',f.screen,'platform',f.platform,'appVersion',f.app_version,
    'device',f.device,'system',f.system,'browser',f.browser,'language',f.language,'role',f.role,
    'union',f.union_name,'createdAt',f.created_at,'readAt',f.read_at,'replyAllowed',f.reply_allowed
  ) order by f.created_at desc,f.id desc), '[]'::jsonb), pg_catalog.count(*) into result,found_count
  from (select a.* from private.app_feedback a
    where (case when is_demo
      then a.demo and exists (select 1 from private.app_feedback_demo_sends d where d.feedback_id = a.id and d.visitor = visitor_key)
      else a.sender_user_id = caller end)
    and (p_client_key is null or a.id = submission_id)
    and (p_before_created_at is null or (a.created_at,a.id) < (p_before_created_at,p_before_id))
    order by a.created_at desc,a.id desc limit 51) f;
  if found_count > 50 then result := result - 50; end if;
  return pg_catalog.jsonb_build_object('released', true,'rows',result,'hasOlder',found_count > 50);
end;
$function$;

-- The demo-send links' case-graph triggers join the account lifecycle
-- trigger review, as private.app_feedback's did (20261211093000). Their
-- callbacks are the existing, already reviewed lock functions; no other
-- trigger, rule or trigger-reached function changes here.
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'app_feedback_demo_sends'
  and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys')
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;
