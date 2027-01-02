-- [LEDGER-1767] Record #9520. Message form cards and the item picker read the
-- exact authorized template version's registered Spanish label, with that
-- version's current English as the fallback. Before this, the payload read
-- form_templates.label_es directly: a whitespace-only label (and, once
-- 20261211121500 lets a template keep blank Spanish, an empty one) gave a
-- Spanish reader an empty card title and hid the form from picker searches.
-- Only the title expression and the two key columns of the lateral row change;
-- access rules, SECURITY DEFINER, search_path, the signature and the grants
-- are unchanged. This must be applied before 20261211121500.

begin;

create or replace function private.conversation_named_item_payload(p_kind text,p_id uuid,p_locale text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  caller uuid := auth.uid();
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  payload jsonb;
begin
  if caller is null or org is null or not private.mfa_satisfied()
    or not exists(select 1 from public.organizations o where o.id=org and o.status='active')
    or not exists(select 1 from public.organization_memberships om where om.user_id=caller and om.organization_id=org and om.status='active')
    or not exists(select 1 from public.member_chapter_memberships cm where cm.user_id=caller and cm.chapter_id=chapter and cm.status='active') then return null; end if;
  if p_kind='task' then
    if not private.member_has_chapter_staff_grant(chapter,array['steward','coordinator','advisor','admin','vp']) then return null; end if;
    select jsonb_build_object('kind','task','id',t.id,'title',t.title,'status',t.status,'dueOn',t.due_date,'closedAt',t.deleted_at,'chapterId',t.chapter_id,'timeZone',private.record_time_zone(org,t.chapter_id))
    into payload from public.chapter_tasks t join public.chapters ch on ch.id=t.chapter_id
    where t.id=p_id and t.chapter_id=chapter and ch.organization_id=org;
  elsif p_kind='form' then
    -- Exact permissive form read branches plus the existing restrictive case
    -- identity rule and archived-author rule. The title is the filed version,
    -- never answers, a signature or member content copied into the message.
    select jsonb_build_object('kind','form','id',f.id,
      'title',private.record_translation_text('public.form_templates',pg_catalog.jsonb_build_array(template.key,template.version)::text,'label',p_locale,template.label_en),
      'templateKey',f.template_key,'status',f.status,'dueOn',null,'closedAt',f.archived_at)
    into payload from public.member_forms f
    join public.member_profiles owner_profile on owner_profile.id=f.user_id
    join public.chapters owner_chapter on owner_chapter.id=owner_profile.chapter_id
    join lateral (select ft.key,ft.version,ft.label_en from public.form_templates ft
      where ft.key=f.template_key and ft.version=f.template_version and (ft.is_platform_seed or ft.organization_id=org)
        and (pg_catalog.to_jsonb(f)->>'template_scope' is null
          or coalesce(pg_catalog.to_jsonb(ft)->>'template_scope',ft.organization_id::text,'platform')=pg_catalog.to_jsonb(f)->>'template_scope')
      order by (ft.organization_id is not null) desc limit 1) template on true
    where f.id=p_id and coalesce(f.organization_id,owner_chapter.organization_id)=org
      and (f.user_id=caller
        or f.template_key='alliance_grievance' and public.caller_is_accepted_cosigner(f.id)
        or f.status in ('submitted','in_review') and f.user_id in (select private.staff_visible_member_ids('steward'))
        or private.member_draft_shared_to_caller(f))
      and private.member_form_scope_and_identity_allowed(f)
      and (f.status<>'archived' or f.user_id=caller);
  end if;
  return payload;
end;
$function$;
revoke all on function private.conversation_named_item_payload(text,uuid,text) from public,anon,authenticated,service_role;

commit;
