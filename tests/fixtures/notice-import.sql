-- In a single rolled-back transaction: no auto-analyze can see this new chapter.
set local session_replication_role = replica;
create temp table crowd as select gen_random_uuid() as id from generate_series(1, 5000);
create temp table fresh as
  select 'new-hall'::text chapter, gen_random_uuid() org, id owner, gen_random_uuid() poll,
    gen_random_uuid() opt, gen_random_uuid() rec from crowd limit 1;
insert into public.organizations(id,slug,name,status,country,created_by)
  select org,'new-hall','Hall','active','US',owner from fresh;
insert into public.chapters(id,slug,name,organization_id,region,order_index)
  select chapter,chapter,'Hall',org,'East',998001 from fresh;
insert into auth.users(id,email) select id, id::text || '@example.invalid' from crowd;
insert into public.member_profiles(id,first_name,full_name,initials,chapter_id,role_line,member_since,language)
  select id,'F','F C','FC',chapter,'Member',2020,'en' from crowd, fresh;
insert into public.organization_memberships(organization_id,user_id,status)
  select org,id,'active' from crowd, fresh;
insert into public.member_chapter_memberships(user_id,chapter_id,status)
  select id,chapter,'active' from crowd, fresh;
insert into public.organization_live_polls(id,organization_id,chapter_id,title,state,eligibility,results_visibility,created_by,opens_at,closed_at)
  select poll,org,chapter,'P','closed','chapter','after_close',owner,now()-interval '1 hour',now()-interval '1 minute' from fresh;
insert into public.organization_live_poll_options(id,organization_id,poll_id,label,sort_index)
  select opt,org,poll,'Yes',0 from fresh;
insert into public.organization_live_poll_votes(organization_id,poll_id,option_id,voter_user_id)
  select org,poll,opt,id from crowd, fresh;
insert into public.member_events(id,title,starts_at,location,summary,check_in_code,order_index,chapter_id)
  select 'new-event','E',now()+interval '20 hours','Hall','Q','SG-TEST1',998001,chapter from fresh;
insert into public.chapter_records(id,chapter_id,record_type,title,body,occurred_at,created_by,lifecycle_status,visibility,version,published_at)
  select rec,chapter,'minutes','M','B',now(),owner,'published','chapter',1,now() from fresh;
insert into private.meeting_minutes_event_notices(record_id,organization_id,chapter_id,event_id,audience,hours_before,status)
  select rec,org,chapter,'new-event','all_members',48,'scheduled' from fresh;
set local session_replication_role = origin;
insert into private.notice_sends(source_kind,source_id,notice,organization_id)
  select 'live_poll',poll::text,'results',org from fresh union all
  select 'minutes',rec::text,'pre_event',org from fresh;
set local enable_nestloop = on;
set local statement_timeout = '3s';
