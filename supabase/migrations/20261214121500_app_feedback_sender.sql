-- #13905: shared sender context, submission and personal history.
-- Sender form/context and own list; ordinary demo accounts are refused until
-- area 5 supplies anonymous visitor delivery. Release remains OFF. No intake
-- topics, legal wording, retention decision or table grants change.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Limited chapter offices also wear a hat without gaining general staff
-- powers. Capture their real hat as context, with the same server role check.
alter table private.app_feedback drop constraint app_feedback_role_check;
alter table private.app_feedback add constraint app_feedback_role_check
  check (role in ('member','steward','organizer','coordinator','advisor','admin','vp','secretary','records','treasurer'));

create function private.app_feedback_sender_caller()
returns uuid language plpgsql stable security definer set search_path = ''
as $function$
declare caller uuid := (select auth.uid());
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied()
    or private.is_shared_demo_persona_user(caller)
    or private.user_is_demo_persona(caller) then
    raise exception 'full non-demo session required' using errcode = '42501';
  end if;
  return caller;
end;
$function$;
revoke all on function private.app_feedback_sender_caller() from public, anon, authenticated, service_role;

-- A nonce belongs to its authenticated sender, not a global caller-chosen row
-- id. Hashing only that pair gives a stable receipt without retaining another
-- identifier or exposing whether some other person's request key exists.
create function private.app_feedback_submission_id(p_user uuid, p_key uuid)
returns uuid language sql immutable strict set search_path = ''
as $function$
  select pg_catalog.substr(pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to('app-feedback:' || p_user::text || ':' || p_key::text, 'UTF8'),
    'sha256'), 'hex'), 1, 32)::uuid;
$function$;
revoke all on function private.app_feedback_submission_id(uuid, uuid) from public, anon, authenticated, service_role;

create function public.get_my_app_feedback_context(
  p_organization_id uuid default null, p_chapter_id text default null, p_role text default 'member'
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  caller uuid;
  organization uuid;
  union_name text;
  reply_name text;
  reply_email text;
begin
  caller := private.app_feedback_sender_caller();
  if not coalesce((select r.enabled from private.app_feedback_release r where r.singleton), false) then
    return pg_catalog.jsonb_build_object('released', false);
  end if;
  perform private.lock_case_graph_read();
  organization := coalesce(p_organization_id, private.current_mobile_staff_organization());
  if organization is null or not private.is_organization_member(organization)
    or p_role is null or p_role not in ('member','steward','organizer','coordinator','advisor','admin','vp','secretary','records','treasurer') then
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
  select nullif(pg_catalog.btrim(p.full_name), '') into reply_name from public.member_profiles p where p.id = caller;
  select nullif(pg_catalog.btrim(u.email), '') into reply_email from auth.users u where u.id = caller;
  return pg_catalog.jsonb_build_object('released', true, 'context', pg_catalog.jsonb_build_object(
    'role', p_role, 'union', union_name, 'replyName', reply_name, 'replyEmail', reply_email));
end;
$function$;
revoke all on function public.get_my_app_feedback_context(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.get_my_app_feedback_context(uuid, text, text) to authenticated;

create function public.send_app_feedback(
  p_body text, p_screen text, p_platform text, p_app_version text,
  p_device text, p_system text, p_browser text, p_language text,
  p_organization_id uuid, p_chapter_id text, p_role text,
  p_reply_allowed boolean, p_client_key uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  caller uuid;
  submission_id uuid;
  context jsonb;
  item private.app_feedback%rowtype;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := private.app_feedback_sender_caller();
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
revoke all on function public.send_app_feedback(text,text,text,text,text,text,text,text,uuid,text,text,boolean,uuid) from public, anon, authenticated, service_role;
grant execute on function public.send_app_feedback(text,text,text,text,text,text,text,text,uuid,text,text,boolean,uuid) to authenticated;

create function public.get_my_app_feedback(
  p_before_created_at timestamptz default null, p_before_id uuid default null, p_client_key uuid default null
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  caller uuid;
  submission_id uuid;
  result jsonb;
  found_count integer;
begin
  caller := private.app_feedback_sender_caller();
  if not coalesce((select r.enabled from private.app_feedback_release r where r.singleton), false) then
    return pg_catalog.jsonb_build_object('released', false);
  end if;
  if (p_before_created_at is null) <> (p_before_id is null)
    or (p_client_key is not null and p_before_id is not null) then
    raise exception 'complete cursor or replay key required' using errcode = '22023';
  end if;
  perform private.lock_case_graph_read();
  submission_id := private.app_feedback_submission_id(caller, p_client_key);
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',f.id,'body',f.body,'screen',f.screen,'platform',f.platform,'appVersion',f.app_version,
    'device',f.device,'system',f.system,'browser',f.browser,'language',f.language,'role',f.role,
    'union',f.union_name,'createdAt',f.created_at,'readAt',f.read_at,'replyAllowed',f.reply_allowed
  ) order by f.created_at desc,f.id desc), '[]'::jsonb), pg_catalog.count(*) into result,found_count
  from (select a.* from private.app_feedback a where a.sender_user_id = caller
    and (p_client_key is null or a.id = submission_id)
    and (p_before_created_at is null or (a.created_at,a.id) < (p_before_created_at,p_before_id))
    order by a.created_at desc,a.id desc limit 51) f;
  if found_count > 50 then result := result - 50; end if;
  return pg_catalog.jsonb_build_object('released', true,'rows',result,'hasOlder',found_count > 50);
end;
$function$;
revoke all on function public.get_my_app_feedback(timestamptz,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_my_app_feedback(timestamptz,uuid,uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
