begin;
select set_config('app.actor','45000000-0000-4000-8000-000000000001',true);
select set_config('app.org','45000000-0000-4000-8000-000000000010',true);
select set_config('app.allowed_scope','unit',true);

create function pg_temp.guide() returns jsonb language sql as $$
select '{"version":1,"title":"Understand the options","start":"Read the proposal","finish":"Decide what works for you","steps":[{"type":"decision","label":"Can you attend?","branches":[{"label":"Available","steps":[{"type":"action","label":"Read the dates"}]},{"label":"Unavailable","steps":[{"type":"action","label":"Review the alternate date"}]}]}]}'::jsonb
$$;
do $$
declare
  valid jsonb := pg_temp.guide();
  fixture_id uuid := '45000000-0000-4000-8000-000000000020';
  key uuid := '45000000-0000-4000-8000-000000000030';
  first jsonb;
begin
  if not private.valid_decision_guide(valid) then raise exception 'known-valid guide rejected'; end if;
  if private.valid_decision_guide(jsonb_set(valid,'{title}',to_jsonb(U&'\00A0Proposal'::text))) then
    raise exception 'non-breaking space at the start accepted';
  end if;
  if private.valid_decision_guide(jsonb_set(valid,'{title}',to_jsonb(U&'Proposal\0085text'::text))) then
    raise exception 'Unicode control character accepted';
  end if;
  if not private.valid_decision_guide(jsonb_set(valid,'{title}',to_jsonb(U&'D\00E9cision\00A0du jour'::text))) then
    raise exception 'ordinary Unicode text with an interior non-breaking space rejected';
  end if;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'unreviewed objects remain in the actual lifecycle inventory';
  end if;
  if private.valid_decision_guide(valid || '{"audience":"not allowed"}') then raise exception 'unknown keys accepted'; end if;
  if private.valid_decision_guide(jsonb_set(valid,'{steps,0,branches,1,steps}','[]')) then raise exception 'empty branch accepted'; end if;
  if private.valid_decision_guide(jsonb_set(valid,'{steps,0,branches,1,label}','"available"')) then raise exception 'duplicate labels accepted'; end if;
  if private.valid_decision_guide(jsonb_set(valid,'{steps}',(select jsonb_agg('{"type":"action","label":"Step"}'::jsonb) from generate_series(1,33)))) then
    raise exception 'unbounded action list accepted';
  end if;
  begin
    perform public.publish_notice_with_decision_guide('title','body','en','organization',null,null,null,null,valid,key);
    raise exception 'unauthorized audience accepted';
  exception when insufficient_privilege then null;
  end;
  if exists(select 1 from public.member_broadcasts) then raise exception 'denied publish left a row'; end if;
  first := public.publish_notice_with_decision_guide('title','body','en','chapter','chapter-a',fixture_id,null,null,valid,key);
  if first is distinct from public.publish_notice_with_decision_guide('title','body','en','chapter','chapter-a',fixture_id,null,null,valid,key) then
    raise exception 'replay did not return the first notice';
  end if;
  perform set_config('app.mfa', 'denied', true);
  begin
    perform public.publish_notice_with_decision_guide('title','body','en','chapter','chapter-a',fixture_id,null,null,valid,key);
    raise exception 'replay skipped MFA';
  exception when insufficient_privilege then null;
  end;
  perform set_config('app.mfa', 'allowed', true);
  perform set_config('app.pin_session', 'restricted', true);
  begin
    perform public.publish_notice_with_decision_guide('title','body','en','chapter','chapter-a',fixture_id,null,null,valid,key);
    raise exception 'replay accepted restricted PIN session';
  exception when insufficient_privilege then null;
  end;
  perform set_config('app.pin_session', 'allowed', true);
  if (select count(*) from public.member_broadcasts) <> 1 then raise exception 'replay duplicated notice'; end if;
  if exists (select from private.notice_guide_permit)
    or pg_catalog.has_table_privilege('authenticated','private.notice_guide_permit','insert')
    or pg_catalog.has_table_privilege('service_role','private.notice_guide_permit','insert')
    or pg_catalog.has_table_privilege('anon','private.notice_guide_permit','insert') then
    raise exception 'guide permit retained or client writable';
  end if;
  insert into public.member_broadcasts(id,organization_id,created_by)
    values ('plain',private.current_member_organization(),auth.uid());
  begin
    update public.member_broadcasts set decision_guide=valid where id='plain';
    raise exception 'a plain notice gained a guide in the same transaction';
  exception when object_not_in_prerequisite_state then null;
  end;
  delete from public.member_broadcasts where id='plain';
  begin
    perform public.publish_notice_with_decision_guide('title','body','en','chapter','chapter-a',fixture_id,null,null,valid || '{"title":"Different"}',key);
    raise exception 'changed guide reused the same key';
  exception when invalid_parameter_value then null;
  end;
  begin
    update public.member_broadcasts set decision_guide=null where public.member_broadcasts.id=first->>'broadcastId';
    raise exception 'published notice guide was removed';
  exception when object_not_in_prerequisite_state then null;
  end;
  insert into public.organization_live_polls (id,state,decision_guide) values (fixture_id,'draft',valid);
  update public.organization_live_polls set decision_guide=null where public.organization_live_polls.id=fixture_id;

  update public.organization_live_polls set decision_guide=valid, state='scheduled'
    where public.organization_live_polls.id=fixture_id;
  begin
    update public.organization_live_polls set decision_guide=null where public.organization_live_polls.id=fixture_id;
    raise exception 'scheduled poll guide was removed';
  exception when object_not_in_prerequisite_state then null;
  end;
  insert into public.organization_surveys(id,status,decision_guide) values (fixture_id,'draft',valid);
  update public.organization_surveys set decision_guide=null where public.organization_surveys.id=fixture_id;
  update public.organization_surveys set decision_guide=valid, status='open'
    where public.organization_surveys.id=fixture_id;
  begin
    update public.organization_surveys set decision_guide=null where public.organization_surveys.id=fixture_id;
    raise exception 'published survey guide was removed';
  exception when object_not_in_prerequisite_state then null;
  end;
  if pg_catalog.has_function_privilege('anon','public.get_member_notice_decision_guides(text[])','execute') then
    raise exception 'anonymous guide function access allowed';
  end if;
  perform set_config('app.notice_test_id', first->>'broadcastId', true);
end;
$$;

set local role authenticated;
do $$
declare test_id text := current_setting('app.notice_test_id');
begin
  if public.get_member_notice_decision_guides(array[test_id]) -> test_id is null then
    raise exception 'eligible reader lacks attached guide';
  end if;
  perform set_config('app.org','45000000-0000-4000-8000-000000000099',true);
  if public.get_member_notice_decision_guides(array[test_id]) <> '{}'::jsonb then
    raise exception 'cross-organization guide read allowed';
  end if;
end;
$$;
reset role;
rollback;
select 'Decision-guide database behavior passed' as result;
