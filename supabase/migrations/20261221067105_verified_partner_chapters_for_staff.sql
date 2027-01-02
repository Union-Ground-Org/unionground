-- #16292 step 1. A Steward or President picking a partner chapter should
-- read the directory entry of a chapter that has verified its link, and
-- nothing else about that row. The table's read policy still admits the
-- whole verified row, because the phone builds already in the stores ask
-- the table itself and an over-the-air update must not change that read.
-- The policy narrows to the caller's own chapter in step 2, once a store
-- build that calls this function is the oldest one still in use.
--
-- This function returns chapter_id and the entry's id, name, city, state
-- and affiliation, and only to chapter staff. The dates and the note stay
-- with the caller's own chapter.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function public.list_verified_partner_chapters()
returns table (
  chapter_id text,
  id text,
  name text,
  city text,
  state text,
  affiliation text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select b.chapter_id, o.id, o.name, o.city, o.state, o.affiliation
    from public.chapter_union_org_bindings b
    join public.union_orgs o on o.id = b.union_org_id
    join public.chapters c on c.id = b.chapter_id
   where (select auth.uid()) is not null
     and (select private.mfa_satisfied())
     and private.member_has_chapter_staff_grant(
           (select private.current_member_chapter()),
           array['steward','coordinator','advisor','admin','vp'])
     and private.organization_clears_signup_boundary(
           (select private.current_member_organization()))
     and b.status = 'verified'
     and (not o.is_fictional or private.member_can_read_fictional_registry(o.id))
     and (c.organization_id = (select private.current_member_organization())
          or private.organization_visible_in_directory(c.organization_id)
          or (c.organization_id is null
              and not exists (select 1 from private.bot_production_marks m
                where m.kind = 'chapter' and m.record_id = c.id)))
     and not private.chapter_belongs_to_platform(b.chapter_id)
     and not private.chapter_belongs_to_platform((select private.current_member_chapter()))
   order by o.name, b.chapter_id;
$function$;

revoke all on function public.list_verified_partner_chapters() from public, anon, authenticated, service_role;
grant execute on function public.list_verified_partner_chapters() to authenticated, service_role;

comment on function public.list_verified_partner_chapters() is
  'The directory entry of every chapter that has verified its union link: chapter_id and the entry''s id, name, city, state and affiliation, for chapter staff only. The dates and the note of another union''s row stay out. #16292 step 1; the table''s read policy narrows in step 2.';

commit;
