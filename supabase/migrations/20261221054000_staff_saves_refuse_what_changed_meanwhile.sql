-- #15730: a staff save says what the person saw, and is refused when that is
-- no longer what is stored.
--
-- Each of these functions replaces a whole row. They took no version, so a
-- form opened before a colleague's change put the older values back, access
-- that had just been taken away included. Each now takes one more, optional
-- parameter, p_expected: the values the person saw, by column name. When one
-- of them has changed, the save is refused with PT409 and nothing is written.
-- A save that asks for exactly what is stored is answered: it is the person's
-- own save again, after an answer that came late or never.
--
-- A page may name its save (p_expected.save) and its earlier saves that got no
-- answer (p_expected.unanswered). When one of those is stored after all and the
-- item is no longer as asked, the save is refused too: a colleague may have
-- changed it back. Committee and steward settings keep the name in their audit
-- entry; the welcome saves have a receipt under theirs. The other five carry a
-- version or a time of change, which the page reads itself.
--
-- A call without p_expected (a page opened earlier) saves as before, with one
-- exception: it is refused the same way when it would give back what is shut
-- now, because it cannot say whether that was shut meanwhile. That is wider
-- access or a longer window (committee, steward settings), a wider audience
-- (document, space, minutes notice), and anything archived, retired or
-- cancelled (document, space, Compass source, welcome
-- campaign and enrollment). Phones only add new entries, which stay as they are.
-- An onboarding step or a welcome message that is switched off is not on that
-- list. save_chapter_contact_log has the same gap and follows in its own
-- migration: 20261221034050 (#15854) replaces it first.
--
-- The website that sends p_expected goes live before this is applied.
-- Only functions change: no table, trigger or policy is touched. The bodies are
-- the live ones plus the lines around private.assert_saw_current.
-- update_chapter_record_content, also on the record, was retired in
-- 20260830060000 and nobody can call it.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.save_chapter_committee(uuid,text,text,text,date,date,boolean)', 'b5c189ac9c188e9c8f9228679a719468'),
    ('public.set_chapter_access_policy(text,boolean,text)', '41993238b4210bae73373979b8420145'),
    ('public.update_chapter_document_content(uuid,text,text,text,text,text,text)', '2ae37925b7443210842ece65600fa7b9'),
    ('public.update_chapter_space_content(uuid,text,text,text,boolean,text,text)', '9e7b61b4915464df58339c228b741347'),
    ('public.save_minutes_pre_event_notice(uuid,text,text,integer)', 'ed2f26b2a6bb6c653dd70fd1bc78dd15'),
    ('public.save_chapter_kb_article(uuid,text,text,text,text,text[],text,boolean,text)', '7fd5a188ecaa00f42307df414f042488'),
    ('public.save_organization_onboarding_step(uuid,text,text,integer,boolean,uuid)', 'd06e6965a57f3e131d51496ea56e5df2'),
    ('public.save_welcome_campaign_step(uuid,uuid,integer,integer,text,text,text,boolean,uuid)', '09cf947c43b3558c18a91a956b1e4abc'),
    ('public.save_welcome_campaign(uuid,text,text,uuid)', 'fb9180f989a694adc43e454cb6a25c26'),
    ('public.transition_member_welcome_enrollment(uuid,text,uuid)', '9b4bf02beb34e7f0a412bd45e39c3eea')
  ) v(signature,digest) loop
    if (select md5(prosrc) from pg_proc where oid=to_regprocedure(reviewed.signature)) is distinct from reviewed.digest then
      raise exception 'unreviewed predecessor: %',reviewed.signature using errcode='55000';
    end if;
  end loop;
end;
$preflight$;

create function private.assert_saw_current(p_stored anyelement, p_expected jsonb, p_fields text[], p_asked jsonb, p_gives_back boolean default false, p_own_arrived boolean default false)
returns void language plpgsql stable set search_path = '' as $function$
-- p_stored: the row, read under its lock. p_fields: the columns the person
-- saw. p_asked: the columns as this save would store them. p_gives_back:
-- whether it would open again what is shut now. p_own_arrived: an earlier save
-- of this person that never got its answer is stored after all.
declare
  stored jsonb := pg_catalog.to_jsonb(p_stored);
  other jsonb;
begin
  if p_expected is not null and (pg_catalog.jsonb_typeof(p_expected) <> 'object' or not p_expected ?& p_fields) then
    raise exception 'expected values must name %', pg_catalog.array_to_string(p_fields, ', ') using errcode = '22023';
  end if;
  -- Both sides through the row's own types, so a time or a number compares as
  -- a value. A save that asks for what is stored replaces nobody's values: it
  -- is the person's own save again, whose first answer came late or never.
  other := pg_catalog.to_jsonb(pg_catalog.jsonb_populate_record(p_stored, p_asked));
  if not exists (select 1 from pg_catalog.jsonb_object_keys(p_asked) field
    where coalesce(other -> field, 'null'::jsonb) is distinct from coalesce(stored -> field, 'null'::jsonb)) then
    return;
  end if;
  -- The person's earlier save arrived, and this is not what it stored: somebody
  -- has changed the item since, back to what it was perhaps, or that save
  -- arrived this moment. The values alone do not show it.
  if p_own_arrived then
    raise exception 'changed since it was opened' using errcode = 'PT409', detail = 'changed_since_own_save';
  end if;
  if p_expected is null then
    if p_gives_back is not true then return; end if;
  else
    other := pg_catalog.to_jsonb(pg_catalog.jsonb_populate_record(p_stored, p_expected));
    if not exists (select 1 from pg_catalog.unnest(p_fields) field
      where coalesce(other -> field, 'null'::jsonb) is distinct from coalesce(stored -> field, 'null'::jsonb)) then
      return;
    end if;
  end if;
  raise exception 'changed since it was opened' using errcode = 'PT409', detail = 'changed_since_opened';
end;
$function$;
revoke all on function private.assert_saw_current(anyelement,jsonb,text[],jsonb,boolean,boolean) from public, anon, authenticated, service_role;

drop function public.save_chapter_committee(uuid,text,text,text,date,date,boolean);
CREATE FUNCTION public.save_chapter_committee(p_id uuid, p_chapter text, p_name text, p_purpose text, p_starts_on date, p_ends_on date, p_grievance_access boolean, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare result private.chapter_committees%rowtype;
begin
  if not private.mfa_satisfied() or not private.chapter_access_leadership(p_chapter) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:'||private.current_member_organization()::text,509));
  if not private.mfa_satisfied() or not private.chapter_access_leadership(p_chapter) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  if p_id is null then
    insert into private.chapter_committees(chapter_id,name,purpose,starts_on,ends_on,grievance_access)
    values(p_chapter,pg_catalog.btrim(p_name),pg_catalog.btrim(p_purpose),p_starts_on,p_ends_on,coalesce(p_grievance_access,false)) returning * into result;
  else
    select * into result from private.chapter_committees where id=p_id and chapter_id=p_chapter for update;
    if not found then raise exception 'committee not found' using errcode='P0002'; end if;
    -- Every access through a committee ends with its window.
    perform private.assert_saw_current(result,p_expected,array['name','purpose','starts_on','ends_on','grievance_access'],
      pg_catalog.jsonb_build_object('name',pg_catalog.btrim(p_name),'purpose',pg_catalog.btrim(p_purpose),'starts_on',p_starts_on,'ends_on',p_ends_on,'grievance_access',coalesce(p_grievance_access,false)),
      (p_grievance_access and not result.grievance_access) or p_starts_on<result.starts_on
        or coalesce(p_ends_on,'infinity'::date)>coalesce(result.ends_on,'infinity'::date),
      exists(select 1 from public.member_admin_audit a where a.actor=auth.uid() and a.action='committee_updated'
        and a.detail->>'committeeId'=p_id::text and p_expected->'unanswered' ? (a.detail->>'save')));
    update private.chapter_committees set name=pg_catalog.btrim(p_name),purpose=pg_catalog.btrim(p_purpose),starts_on=p_starts_on,ends_on=p_ends_on,grievance_access=coalesce(p_grievance_access,false)
    where id=p_id and chapter_id=p_chapter returning * into result;
    if not found then raise exception 'committee not found' using errcode='P0002'; end if;
  end if;
  insert into public.member_admin_audit(actor,action,detail) values(auth.uid(),'committee_updated',pg_catalog.jsonb_build_object('committeeId',result.id,'chapterId',p_chapter)
    ||case when p_expected ? 'save' then pg_catalog.jsonb_build_object('save',(p_expected->>'save')::uuid) else '{}'::jsonb end);
  return pg_catalog.to_jsonb(result);
end;
end;
$function$;
revoke all on function public.save_chapter_committee(uuid,text,text,text,date,date,boolean,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_chapter_committee(uuid,text,text,text,date,date,boolean,jsonb) to authenticated;

drop function public.set_chapter_access_policy(text,boolean,text);
CREATE FUNCTION public.set_chapter_access_policy(p_chapter text, p_steward_grievances boolean, p_steward_breadth text, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare stored private.chapter_access_policies%rowtype;
begin
  if not private.mfa_satisfied() or not private.chapter_access_leadership(p_chapter) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:'||private.current_member_organization()::text,509));
  if not private.mfa_satisfied() or not private.chapter_access_leadership(p_chapter) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  select * into stored from private.chapter_access_policies where chapter_id=p_chapter for update;
  -- Without a row the chapter has the table's defaults, as its page shows.
  if not found then stored.steward_grievances:=false; stored.steward_breadth:='chapter'; end if;
  perform private.assert_saw_current(stored,p_expected,array['steward_grievances','steward_breadth'],
    pg_catalog.jsonb_build_object('steward_grievances',p_steward_grievances,'steward_breadth',p_steward_breadth),
    (p_steward_grievances and not stored.steward_grievances) or (p_steward_breadth='local' and stored.steward_breadth='chapter'),
    exists(select 1 from public.member_admin_audit a where a.actor=auth.uid() and a.action='access_policy_updated'
      and a.detail->>'chapterId'=p_chapter and p_expected->'unanswered' ? (a.detail->>'save')));
  insert into private.chapter_access_policies(chapter_id,steward_grievances,steward_breadth) values(p_chapter,p_steward_grievances,p_steward_breadth)
  on conflict(chapter_id) do update set steward_grievances=excluded.steward_grievances,steward_breadth=excluded.steward_breadth;
  insert into public.member_admin_audit(actor,action,detail) values(auth.uid(),'access_policy_updated',pg_catalog.jsonb_build_object('chapterId',p_chapter,'stewardGrievances',p_steward_grievances,'stewardBreadth',p_steward_breadth)
    ||case when p_expected ? 'save' then pg_catalog.jsonb_build_object('save',(p_expected->>'save')::uuid) else '{}'::jsonb end);
  return pg_catalog.jsonb_build_object('updated',true);
end;
end;
$function$;
revoke all on function public.set_chapter_access_policy(text,boolean,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.set_chapter_access_policy(text,boolean,text,jsonb) to authenticated;

drop function public.update_chapter_document_content(uuid,text,text,text,text,text,text);
CREATE FUNCTION public.update_chapter_document_content(p_id uuid, p_title text, p_document_type text, p_summary text, p_body text, p_visibility text, p_action text DEFAULT 'save'::text, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare row public.chapter_documents%rowtype; chapter text := private.current_member_chapter();
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then raise exception 'authentication required' using errcode='42501'; end if;
  if p_action not in ('save','republish','archive') then raise exception 'invalid document action' using errcode='22023'; end if;
  if p_document_type not in ('contract','policy','minutes','training','template','other') or p_visibility not in ('chapter','staff') then raise exception 'invalid document fields' using errcode='22023'; end if;
  select d.* into row from public.chapter_documents d
  where d.id=p_id and d.chapter_id=chapter
    and private.chapter_document_container_allows(chapter,d.access_unit_id,d.access_committee_id)
  for update of d;
  if row.id is null then raise exception 'document unavailable' using errcode='22023'; end if;
  if not ((private.member_has_chapter_staff_grant(chapter,array['steward','coordinator','advisor','admin','vp']) and private.chapter_document_container_allows(chapter,row.access_unit_id,row.access_committee_id) and private.unit_staff_capability_allows(chapter,row.access_unit_id,'documents')) or private.chapter_officer_can_for_scope(chapter,'documents',row.access_unit_id,row.access_committee_id)) then raise exception 'document outside access scope' using errcode='42501'; end if;
  perform private.assert_saw_current(row,p_expected,array['title','document_type','summary','body','visibility','status'],
    pg_catalog.jsonb_build_object('title',btrim(p_title),'document_type',p_document_type,'summary',coalesce(p_summary,''),'body',coalesce(p_body,''),'visibility',p_visibility,
      'status',case when p_action='archive' then 'archived' when p_action='republish' then 'published' else row.status end),
    (p_visibility='chapter' and row.visibility='staff') or (p_action='republish' and row.status='archived'));
  if p_action='save' and row.status='published' then raise exception 'published document requires a new version or archive' using errcode='55000'; end if;
  update public.chapter_documents d set title=btrim(p_title), document_type=p_document_type, summary=coalesce(p_summary,''), body=coalesce(p_body,''), visibility=p_visibility,
    status=case when p_action='archive' then 'archived' when p_action='republish' then 'published' else d.status end,
    version=case when p_action='republish' then d.version+1 else d.version end,
    published_at=case when p_action='republish' then now() else d.published_at end
  where d.id=p_id and d.chapter_id=chapter returning d.* into row;
  if row.id is null then raise exception 'document unavailable' using errcode='22023'; end if;
  return to_jsonb(row);
end;
end;
end;
$function$;
revoke all on function public.update_chapter_document_content(uuid,text,text,text,text,text,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.update_chapter_document_content(uuid,text,text,text,text,text,text,jsonb) to authenticated;

drop function public.update_chapter_space_content(uuid,text,text,text,boolean,text,text);
CREATE FUNCTION public.update_chapter_space_content(p_id uuid, p_name text, p_description text, p_visibility text, p_archive boolean DEFAULT false, p_name_es text DEFAULT NULL::text, p_description_es text DEFAULT NULL::text, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare row public.chapter_spaces%rowtype; chapter text := private.assert_publisher();
begin
  if p_visibility not in ('chapter','staff','private') then raise exception 'invalid visibility' using errcode='22023'; end if;
  select s.* into row from public.chapter_spaces s where s.id=p_id and s.chapter_id=chapter for update;
  if row.id is null then raise exception 'space unavailable' using errcode='22023'; end if;
  perform private.assert_saw_current(row,p_expected,array['name','description','name_es','description_es','visibility','archived_at'],
    pg_catalog.jsonb_build_object('name',btrim(p_name),'description',coalesce(p_description,''),'visibility',p_visibility,
      'archived_at',case when p_archive then coalesce(row.archived_at,now()) end,
      'name_es',case when p_name_es is null then row.name_es else nullif(btrim(p_name_es),'') end,
      'description_es',case when p_description_es is null then row.description_es else nullif(btrim(p_description_es),'') end),
    pg_catalog.array_position(array['chapter','staff','private'],p_visibility)<pg_catalog.array_position(array['chapter','staff','private'],row.visibility)
      or (p_archive is not true and row.archived_at is not null));
  update public.chapter_spaces s set name=btrim(p_name), description=coalesce(p_description,''), visibility=p_visibility,
    archived_at=case when p_archive then coalesce(s.archived_at, now()) else null end,
    name_es=case when p_name_es is null then s.name_es else nullif(btrim(p_name_es), '') end,
    description_es=case when p_description_es is null then s.description_es else nullif(btrim(p_description_es), '') end
  where s.id=p_id and s.chapter_id=chapter returning s.* into row;
  if row.id is null then raise exception 'space unavailable' using errcode='22023'; end if;
  return to_jsonb(row);
end;
end;
end;
$function$;
revoke all on function public.update_chapter_space_content(uuid,text,text,text,boolean,text,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.update_chapter_space_content(uuid,text,text,text,boolean,text,text,jsonb) to authenticated, service_role;

drop function public.save_minutes_pre_event_notice(uuid,text,text,integer);
CREATE FUNCTION public.save_minutes_pre_event_notice(p_record_id uuid, p_event_id text, p_audience text, p_hours_before integer DEFAULT NULL::integer, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  ctx record;
  target public.chapter_records%rowtype;
  meeting public.member_events%rowtype;
  existing private.meeting_minutes_event_notices%rowtype;
  saved private.meeting_minutes_event_notices%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into ctx from private.institutional_context(true);
  if not private.organization_feature_enabled(ctx.organization_id, 'features.automation.minutes_pre_event_notice') then
    raise exception 'pre-meeting notices are turned off for this organization' using errcode = '42501';
  end if;
  if p_audience is null or p_audience not in ('all_members', 'stewards_only')
     or (p_hours_before is not null and p_hours_before not between 1 and 336) then
    raise exception 'invalid pre-meeting notice' using errcode = '22023';
  end if;

  select * into target from public.chapter_records r
  where r.id = p_record_id and r.chapter_id = ctx.chapter_id
    and private.chapter_record_manageable(r.chapter_id,r.access_unit_id,r.access_committee_id)
  for update;
  if target.id is null or target.record_type <> 'minutes' or target.archived_at is not null then
    raise exception 'minutes record not found' using errcode = 'P0002';
  end if;
  -- Members can only open a chapter-visible record, so a staff-only record can
  -- only be announced to staff.
  if p_audience = 'all_members' and target.visibility <> 'chapter' then
    raise exception 'a staff-only record can only be announced to stewards' using errcode = '22023';
  end if;

  select * into meeting from public.member_events e
  where e.id = p_event_id and e.chapter_id = ctx.chapter_id;
  if meeting.id is null or meeting.cancelled_at is not null or meeting.starts_at <= pg_catalog.now() then
    raise exception 'upcoming meeting not found' using errcode = 'P0002';
  end if;

  select * into existing from private.meeting_minutes_event_notices n
  where n.record_id = target.id
  for update;
  if existing.record_id is not null and existing.status = 'sent' and existing.event_id = meeting.id then
    raise exception 'this notice was already sent for that meeting' using errcode = '22023';
  end if;

  -- No notice yet: every expected value is null.
  perform private.assert_saw_current(existing,p_expected,array['event_id','audience','hours_before','status'],
    pg_catalog.jsonb_build_object('event_id',meeting.id,'audience',p_audience,'hours_before',p_hours_before,'status','scheduled'),
    p_audience='all_members' and existing.audience='stewards_only' and existing.status='scheduled');

  insert into private.meeting_minutes_event_notices (
    record_id, organization_id, chapter_id, event_id, audience, hours_before
  ) values (
    target.id, ctx.organization_id, ctx.chapter_id, meeting.id, p_audience, p_hours_before
  )
  on conflict (record_id) do update set
    event_id = excluded.event_id,
    audience = excluded.audience,
    hours_before = excluded.hours_before,
    status = 'scheduled',
    outcome = null,
    recipient_count = 0,
    failed_count = 0,
    processed_at = null,
    updated_at = pg_catalog.now()
  returning * into saved;

  return private.minutes_pre_event_notice_json(saved);
end;
end;
$function$;
revoke all on function public.save_minutes_pre_event_notice(uuid,text,text,integer,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_minutes_pre_event_notice(uuid,text,text,integer,jsonb) to authenticated;

drop function public.save_chapter_kb_article(uuid,text,text,text,text,text[],text,boolean,text);
CREATE FUNCTION public.save_chapter_kb_article(p_article_id uuid, p_kind text, p_title text, p_article_ref text, p_body text, p_keywords text[], p_status text, p_confirm_verified boolean, p_chapter_id text DEFAULT NULL::text, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS public.member_kb_articles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  org uuid := private.mi1_w2_selected_organization();
  home_chapter text := private.current_member_chapter();
  requested_chapter text := nullif(pg_catalog.btrim(coalesce(p_chapter_id, '')), '');
  caller_chapter text := coalesce(requested_chapter, home_chapter);
  clean_kind text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_kind, '')));
  clean_title text := pg_catalog.btrim(coalesce(p_title, ''));
  clean_ref text := pg_catalog.btrim(coalesce(p_article_ref, ''));
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''));
  clean_status text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_status, '')));
  clean_keywords text[];
  saved public.member_kb_articles%rowtype;
  next_id uuid;
  manual_correction boolean := false;
begin
  if caller is null
     or caller_chapter is null
     or not private.mi1_w2_same_org_chapter(org, caller_chapter)
     or not (
       private.mi1_knowledge_collection_staff(org)
       or (
         caller_chapter is not distinct from home_chapter
         and public.member_has_role(array['steward','coordinator','advisor','admin','vp'])
       )
     ) then
    raise exception 'staff role and authorized chapter required' using errcode = '42501';
  end if;

  if clean_kind not in ('contract', 'rights', 'faq') then
    raise exception 'invalid knowledge kind' using errcode = '22023';
  end if;
  if clean_status not in ('draft', 'published') then
    raise exception 'invalid knowledge status' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_title) not between 1 and 200 then
    raise exception 'title must be between 1 and 200 characters' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_ref) not between 1 and 120 then
    raise exception 'reference must be between 1 and 120 characters' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_body) not between 1 and 100000 then
    raise exception 'content must be between 1 and 100000 characters' using errcode = '22023';
  end if;
  if pg_catalog.cardinality(coalesce(p_keywords, '{}'::text[])) > 30
     or exists (
       select 1
       from pg_catalog.unnest(coalesce(p_keywords, '{}'::text[])) as keyword(value)
       where pg_catalog.char_length(pg_catalog.btrim(keyword.value)) > 80
     ) then
    raise exception 'keywords must contain at most 30 values of at most 80 characters' using errcode = '22023';
  end if;
  if clean_status = 'published' and p_confirm_verified is not true then
    raise exception 'verification confirmation is required before publication' using errcode = '22023';
  end if;

  select coalesce(
    pg_catalog.array_agg(cleaned order by cleaned) filter (where cleaned <> ''),
    '{}'::text[]
  )
  into clean_keywords
  from (
    select distinct pg_catalog.btrim(value) as cleaned
    from pg_catalog.unnest(coalesce(p_keywords, '{}'::text[])) as keyword(value)
  ) normalized;

  if p_article_id is null then
    next_id := extensions.gen_random_uuid();
    insert into public.member_kb_articles (
      id, slug, kind, title, article_ref, body, keywords, order_index,
      chapter_id, status, is_sample, version, created_by, updated_by,
      verified_by, verified_at, updated_at, content_origin
    )
    select
      next_id,
      'chapter-kb-' || pg_catalog.replace(next_id::text, '-', ''),
      clean_kind,
      clean_title,
      clean_ref,
      clean_body,
      clean_keywords,
      coalesce(pg_catalog.max(article.order_index), 0) + 1,
      caller_chapter,
      clean_status,
      false,
      1,
      caller,
      caller,
      case when clean_status = 'published' then caller else null end,
      case when clean_status = 'published' then pg_catalog.now() else null end,
      pg_catalog.now(),
      -- Stated, never defaulted. A new article typed by staff has no Storage
      -- provenance and cannot acquire one here: the column list above does not
      -- mention knowledge_source_id, and 'authored' requires it to be null.
      'authored'
    from public.member_kb_articles article
    where article.chapter_id = caller_chapter
    returning * into saved;
  else
    select * into saved
    from public.member_kb_articles article
    where article.id = p_article_id
      and article.chapter_id = caller_chapter
      and not article.is_sample
    for update;

    if not found then
      raise exception 'knowledge article is not available in this chapter' using errcode = '42501';
    end if;

    -- The second publication route to a Storage-derived row, now gated on the
    -- whole withholding predicate. Its two halves keep the two refusal shapes
    -- this record already established, and neither is an oracle:
    --   * A WITHHELD article answers exactly as an absent one does. Its text
    --     cannot be proved to have come from the source it names, so it may
    --     not be edited, re-published or re-verified, and saying so distinctly
    --     would report the existence of content that is being withheld.
    --   * A lapsed verdict keeps 42501 'file inspection required', for exactly
    --     the reason restore_chapter_kb_revision refuses it, with the same
    --     SQLSTATE and the same message.
    -- Authored articles carry a null knowledge_source_id and stay editable.
    if not private.knowledge_article_content_current(saved) then
      if saved.content_origin = 'unresolved' then
        raise exception 'knowledge article is not available in this chapter' using errcode = '42501';
      end if;
      raise exception 'file inspection required' using errcode = '42501';
    end if;

    perform private.assert_saw_current(saved, p_expected, array['version'],
      pg_catalog.jsonb_build_object('kind',clean_kind,'title',clean_title,'article_ref',clean_ref,'body',clean_body,'keywords',clean_keywords,'status',clean_status),
      saved.status = 'retired');
    manual_correction := (saved.kind, saved.title, saved.article_ref, saved.body, saved.keywords)
      is distinct from (clean_kind, clean_title, clean_ref, clean_body, clean_keywords);
    update public.member_kb_articles
       set kind = clean_kind,
           title = clean_title,
           article_ref = clean_ref,
           body = clean_body,
           keywords = clean_keywords,
           status = clean_status,
           version = version + 1,
           updated_by = caller,
           verified_by = case when clean_status = 'published' then caller else null end,
           verified_at = case when clean_status = 'published' then pg_catalog.now() else null end,
           updated_at = pg_catalog.now()
     where id = p_article_id
     returning * into saved;
  end if;

  insert into public.member_kb_article_revisions (
    article_id, chapter_id, version, status, kind, title, article_ref, body,
    keywords, changed_by, verified_by, verified_at,
    content_origin, knowledge_source_id
  ) values (
    saved.id, saved.chapter_id, saved.version, saved.status, saved.kind,
    saved.title, saved.article_ref, saved.body, saved.keywords, caller,
    saved.verified_by, saved.verified_at,
    saved.content_origin,
    saved.knowledge_source_id
  );

  if saved.knowledge_source_id is not null then
    perform private.record_knowledge_workflow_provenance(
      saved.knowledge_source_id, saved.id, saved.version, manual_correction, saved.status = 'published');
  end if;
  return saved;
end;
end;
$function$;
revoke all on function public.save_chapter_kb_article(uuid,text,text,text,text,text[],text,boolean,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_chapter_kb_article(uuid,text,text,text,text,text[],text,boolean,text,jsonb) to authenticated;
comment on function public.save_chapter_kb_article(uuid,text,text,text,text,text[],text,boolean,text,jsonb) is
  'MFA-aware staff-only create/edit/publish path accepts only the current chapter or an explicitly selected same-organization chapter; a new article states content_origin = ''authored'' explicitly and every successful save appends an immutable revision carrying the article''s own stated origin, so a staff edit of Storage-derived language stays derived. A withheld article answers exactly as an absent one does; a derived article whose originating Storage source has lost its current ledger verdict is refused 42501 ''file inspection required''.';

drop function public.save_organization_onboarding_step(uuid,text,text,integer,boolean,uuid);
CREATE FUNCTION public.save_organization_onboarding_step(p_step_id uuid, p_title text, p_description text, p_position integer, p_active boolean, p_idempotency_key uuid, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare org uuid := private.member_support_selected_organization(); step_id uuid := coalesce(p_step_id, p_idempotency_key); row_out record; stored public.organization_onboarding_steps%rowtype;
begin
  if not private.member_support_is_staff(org) then raise exception 'staff role and MFA required' using errcode = '42501'; end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title, ''))) not between 1 and 160
    or pg_catalog.char_length(coalesce(p_description, '')) > 2000
    or p_position not between 0 and 1000 then raise exception 'invalid onboarding step' using errcode = '22023'; end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.organization_onboarding_steps used
    where used.id = step_id and used.organization_id = org) then
    step_id := private.scoped_operation_key('onboarding-step', org::text, step_id, org, null);
  end if;

  if p_step_id is not null then
    select * into stored from public.organization_onboarding_steps s where s.id = step_id and s.organization_id = org for update;
    if found then
      perform private.assert_saw_current(stored, p_expected, array['title','description','position','active'],
        pg_catalog.jsonb_build_object('title',pg_catalog.btrim(p_title),'description',coalesce(p_description,''),'position',p_position,'active',coalesce(p_active,true)));
    end if;
  end if;

  begin
    insert into public.organization_onboarding_steps (
      id, organization_id, title, description, position, active, created_by
    ) values (
      step_id, org, pg_catalog.btrim(p_title), coalesce(p_description, ''), p_position, coalesce(p_active, true), (select auth.uid())
    ) on conflict (id) do update set
      title = excluded.title, description = excluded.description, position = excluded.position,
      active = excluded.active, updated_at = pg_catalog.now()
    where public.organization_onboarding_steps.organization_id = org
    returning id, position, active, updated_at into row_out;
  exception when unique_violation then
    raise exception 'onboarding position already in use' using errcode = '22023';
  end;
  if row_out.id is null then raise exception 'step not found in selected organization' using errcode = '22023'; end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.member_support_events used
    where used.id = p_idempotency_key and used.organization_id = org and used.actor_user_id = (select auth.uid())) then
    p_idempotency_key := private.scoped_operation_key('onboarding-step-event', org::text || ':' || (select auth.uid())::text, p_idempotency_key, org, (select auth.uid()));
  end if;

  perform private.member_support_record_event(p_idempotency_key, org, null, 'onboarding_step', row_out.id, 'configured');
  return pg_catalog.jsonb_build_object('id', row_out.id, 'position', row_out.position, 'active', row_out.active, 'updatedAt', row_out.updated_at);
end;
end;
$function$;
revoke all on function public.save_organization_onboarding_step(uuid,text,text,integer,boolean,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_organization_onboarding_step(uuid,text,text,integer,boolean,uuid,jsonb) to authenticated;

drop function public.save_welcome_campaign_step(uuid,uuid,integer,integer,text,text,text,boolean,uuid);
CREATE FUNCTION public.save_welcome_campaign_step(p_campaign_id uuid, p_step_id uuid, p_position integer, p_delay_days integer, p_locale text, p_subject text, p_body text, p_active boolean, p_idempotency_key uuid, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.require_member_operations_admin();
  saved uuid;
  request_payload jsonb;
  prior jsonb;
  stored public.organization_welcome_campaign_steps%rowtype;
  result jsonb;
begin
  if p_idempotency_key is null or p_position not between 0 and 50 or p_delay_days not between 0 and 365
     or not private.is_language(p_locale)
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_subject, ''))) not between 1 and 200
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_body, ''))) not between 1 and 10000
     or not exists (select 1 from public.organization_welcome_campaigns campaign where campaign.id = p_campaign_id and campaign.organization_id = org) then
    raise exception 'invalid welcome step' using errcode = '22023';
  end if;
  request_payload := pg_catalog.jsonb_build_object(
    'campaignId', p_campaign_id, 'stepId', p_step_id, 'position', p_position,
    'delayDays', p_delay_days, 'locale', p_locale,
    'subjectSha256', pg_catalog.encode(extensions.digest(p_subject, 'sha256'), 'hex'),
    'bodySha256', pg_catalog.encode(extensions.digest(p_body, 'sha256'), 'hex'),
    'active', coalesce(p_active, true)
  );
  prior := private.member_operations_replay(
    org, 'save_welcome_campaign_step', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  if p_step_id is null then
    insert into public.organization_welcome_campaign_steps (
      organization_id, campaign_id, position, delay_days, locale, subject, body, active
    ) values (org, p_campaign_id, p_position, p_delay_days, p_locale, pg_catalog.btrim(p_subject), pg_catalog.btrim(p_body), coalesce(p_active, true))
    returning id into saved;
  else
    select * into stored from public.organization_welcome_campaign_steps step
    where step.id = p_step_id and step.campaign_id = p_campaign_id and step.organization_id = org for update;
    if not found then raise exception 'not found' using errcode = 'P0002'; end if;
    perform private.assert_saw_current(stored, p_expected, array['position','delay_days','locale','subject','body','active'],
      pg_catalog.jsonb_build_object('position',p_position,'delay_days',p_delay_days,'locale',p_locale,'subject',pg_catalog.btrim(p_subject),'body',pg_catalog.btrim(p_body),'active',coalesce(p_active,true)),
      false,
      exists(select 1 from private.mi1_w2_operation_receipts receipt where receipt.organization_id = org
        and receipt.operation = 'save_welcome_campaign_step' and p_expected->'unanswered' ? receipt.idempotency_key::text));
    update public.organization_welcome_campaign_steps set position = p_position, delay_days = p_delay_days,
      locale = p_locale, subject = pg_catalog.btrim(p_subject), body = pg_catalog.btrim(p_body),
      active = coalesce(p_active, true), updated_at = pg_catalog.now()
    where id = p_step_id and campaign_id = p_campaign_id and organization_id = org returning id into saved;
    if saved is null then raise exception 'not found' using errcode = 'P0002'; end if;
  end if;
  perform private.mi1_w2_write_audit(org, 'welcome_campaign_step_saved', pg_catalog.jsonb_build_object(
    'organizationId', org, 'campaignId', p_campaign_id,
    'entityType', 'welcome_campaign_step', 'entityId', saved,
    'action', case when p_step_id is null then 'created' else 'updated' end
  ));
  result := pg_catalog.jsonb_build_object('id', saved, 'campaignId', p_campaign_id);
  perform private.member_operations_store_receipt(
    org, 'save_welcome_campaign_step', p_idempotency_key, request_payload, result
  );
  return result;
end;
end;
$function$;
revoke all on function public.save_welcome_campaign_step(uuid,uuid,integer,integer,text,text,text,boolean,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_welcome_campaign_step(uuid,uuid,integer,integer,text,text,text,boolean,uuid,jsonb) to authenticated;

drop function public.save_welcome_campaign(uuid,text,text,uuid);
CREATE FUNCTION public.save_welcome_campaign(p_campaign_id uuid, p_name text, p_state text, p_idempotency_key uuid, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.require_member_operations_admin();
  saved uuid;
  request_payload jsonb;
  prior jsonb;
  stored public.organization_welcome_campaigns%rowtype;
  result jsonb;
begin
  if p_idempotency_key is null or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_name, ''))) not between 1 and 160
     or p_state not in ('draft','active','paused','archived') then
    raise exception 'invalid welcome campaign' using errcode = '22023';
  end if;
  request_payload := pg_catalog.jsonb_build_object(
    'campaignId', p_campaign_id, 'name', pg_catalog.btrim(p_name), 'state', p_state
  );
  prior := private.member_operations_replay(
    org, 'save_welcome_campaign', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  if p_campaign_id is null then
    insert into public.organization_welcome_campaigns (organization_id, name, state, created_by, updated_by)
    values (org, pg_catalog.btrim(p_name), p_state, (select auth.uid()), (select auth.uid())) returning id into saved;
  else
    select * into stored from public.organization_welcome_campaigns campaign
    where campaign.id = p_campaign_id and campaign.organization_id = org for update;
    if not found then raise exception 'not found' using errcode = 'P0002'; end if;
    perform private.assert_saw_current(stored, p_expected, array['name','state'],
      pg_catalog.jsonb_build_object('name',pg_catalog.btrim(p_name),'state',p_state), stored.state = 'archived' and p_state <> 'archived',
      exists(select 1 from private.mi1_w2_operation_receipts receipt where receipt.organization_id = org
        and receipt.operation = 'save_welcome_campaign' and p_expected->'unanswered' ? receipt.idempotency_key::text));
    update public.organization_welcome_campaigns set name = pg_catalog.btrim(p_name), state = p_state,
      updated_by = (select auth.uid()), updated_at = pg_catalog.now()
    where id = p_campaign_id and organization_id = org returning id into saved;
    if saved is null then raise exception 'not found' using errcode = 'P0002'; end if;
  end if;
  perform private.mi1_w2_write_audit(org, 'welcome_campaign_saved', pg_catalog.jsonb_build_object(
    'organizationId', org, 'campaignId', saved, 'status', p_state
  ));
  result := pg_catalog.jsonb_build_object('id', saved, 'state', p_state);
  perform private.member_operations_store_receipt(
    org, 'save_welcome_campaign', p_idempotency_key, request_payload, result
  );
  return result;
end;
end;
$function$;
revoke all on function public.save_welcome_campaign(uuid,text,text,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_welcome_campaign(uuid,text,text,uuid,jsonb) to authenticated;

drop function public.transition_member_welcome_enrollment(uuid,text,uuid);
CREATE FUNCTION public.transition_member_welcome_enrollment(p_enrollment_id uuid, p_state text, p_idempotency_key uuid, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.require_member_operations_admin();
  request_payload jsonb;
  prior jsonb;
  prior_state text;
  enrollment_campaign uuid;
  stored public.member_welcome_enrollments%rowtype;
  result jsonb;
begin
  if p_idempotency_key is null or p_state not in ('active','paused','cancelled') then
    raise exception 'invalid enrollment state' using errcode = '22023';
  end if;
  request_payload := pg_catalog.jsonb_build_object('enrollmentId', p_enrollment_id, 'state', p_state);
  prior := private.member_operations_replay(
    org, 'transition_member_welcome_enrollment', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  if p_state = 'active' and not exists (
    select 1 from public.member_welcome_enrollments enrollment
    join public.organization_memberships membership
      on membership.organization_id = enrollment.organization_id
      and membership.user_id = enrollment.member_user_id
    where enrollment.id = p_enrollment_id and enrollment.organization_id = org
      and membership.status = 'active' and membership.revoked_at is null
  ) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select enrollment.* into stored
  from public.member_welcome_enrollments enrollment
  where enrollment.id = p_enrollment_id and enrollment.organization_id = org and enrollment.state <> 'completed'
  for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  perform private.assert_saw_current(stored, p_expected, array['state'],
    pg_catalog.jsonb_build_object('state',p_state), stored.state = 'cancelled' and p_state <> 'cancelled',
    exists(select 1 from private.mi1_w2_operation_receipts receipt where receipt.organization_id = org
      and receipt.operation = 'transition_member_welcome_enrollment' and p_expected->'unanswered' ? receipt.idempotency_key::text));
  prior_state := stored.state;
  enrollment_campaign := stored.campaign_id;
  update public.member_welcome_enrollments set state = p_state, updated_at = pg_catalog.now()
  where id = p_enrollment_id and organization_id = org and state <> 'completed';
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  perform private.mi1_w2_write_audit(org, 'welcome_enrollment_transitioned', pg_catalog.jsonb_build_object(
    'organizationId', org, 'campaignId', enrollment_campaign,
    'entityType', 'welcome_enrollment', 'entityId', p_enrollment_id,
    'fromStatus', prior_state, 'toStatus', p_state
  ));
  result := pg_catalog.jsonb_build_object('id', p_enrollment_id, 'state', p_state);
  perform private.member_operations_store_receipt(
    org, 'transition_member_welcome_enrollment', p_idempotency_key, request_payload, result
  );
  return result;
end;
end;
$function$;
revoke all on function public.transition_member_welcome_enrollment(uuid,text,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.transition_member_welcome_enrollment(uuid,text,uuid,jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
