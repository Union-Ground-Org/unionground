-- #13167 (REQ-UNIONGROUND-GLOW-FRAME-REWARD-AVATAR-AND-MEMBER-CARD-WEB-AND-APPS-20261208):
-- the project chose a rainbow Glow frame as a catalog reward on December 8, 2026
--: once a person holds it and
-- turns it on, a rainbow ring circles their avatar, and others see it wherever
-- the avatar shows. This is the website half; the phone apps are ruled, not
-- built, so the item is marked website only (W19) until they draw it.
--
--   1. A new cosmetic kind, `frame`, and the catalog item `glow-frame`. It is
--      earned as the other catalog rewards are: an administrator's grant with a
--      reason, or taken for its price in points once an organization sets one
--      (#12754). No milestone awards it.
--   2. public.set_free_cosmetic accepts the new kind. It is rebuilt on the
--      body 20261210233000 (#13171, the particles Home background, kind
--      `background`) left, which is checked first: that migration lands before
--      this one in the migration line, and both kinds stay accepted. Nothing
--      else in the body changes.
--   3. public.get_glow_frame_members(p_organization_id): the people of the
--      caller's selected organization who hold the Glow frame and have it on,
--      so the website can draw it on their avatars. The caller must be an
--      active member of that organization with the same checks as
--      get_free_cosmetics (signed in, two-step standing, the selected
--      organization). It returns user ids only: no name, no award, no reason,
--      no other cosmetic, and nobody outside that organization or no longer an
--      active member of it.
--
-- No table, policy or row other than the catalog item changes; the existing
-- selection and award tables already carry the kind and the item.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $review$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.set_free_cosmetic(uuid,text,text)'::regprocedure))
    is distinct from '8e94db6b6985f79be8afa200dfd4055a' then
    raise exception 'unreviewed predecessor: public.set_free_cosmetic(uuid,text,text)' using errcode = '55000';
  end if;
end;
$review$;

alter table private.free_cosmetic_catalog drop constraint free_cosmetic_catalog_kind_check;
alter table private.free_cosmetic_catalog
  add constraint free_cosmetic_catalog_kind_check check (kind in ('theme','badge','icon','layout','background','frame'));

insert into private.free_cosmetic_catalog(key,kind,label_en,label_es,website_only)
values ('glow-frame','frame','Glow frame','Marco brillante',true);

create or replace function public.set_free_cosmetic(p_organization_id uuid,p_kind text,p_item_key text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare org uuid;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  org := private.free_cosmetic_context();
  if org is distinct from p_organization_id then raise exception 'organization changed' using errcode='42501'; end if;
  if p_kind is null or p_kind not in ('theme','badge','icon','layout','background','frame') then
    raise exception 'invalid cosmetic kind' using errcode='22023';
  end if;
  if p_item_key is null then
    delete from private.free_cosmetic_selections where organization_id=org and user_id=auth.uid() and kind=p_kind;
    return;
  end if;
  if not exists(select 1 from private.free_cosmetic_awards a join private.free_cosmetic_catalog c on c.key=a.item_key
    where a.organization_id=org and a.user_id=auth.uid() and c.kind=p_kind and c.key=p_item_key
      and c.retired_at is null) then
    raise exception 'cosmetic not earned' using errcode='42501';
  end if;
  insert into private.free_cosmetic_selections(organization_id,user_id,kind,item_key)
    values(org,auth.uid(),p_kind,p_item_key)
    on conflict(organization_id,user_id,kind) do update set item_key=excluded.item_key,updated_at=now();
end;
$$;

-- Others see the frame wherever the avatar shows (the record's acceptance):
-- who in this organization has it on. Read under the case-graph read lock, as
-- get_free_cosmetics is, so an account deletion in flight is not half read.
create function public.get_glow_frame_members(p_organization_id uuid)
returns uuid[] language plpgsql security definer set search_path = '' as $$
declare org uuid;
begin
  perform private.lock_case_graph_read();
  org := private.free_cosmetic_context();
  if org is distinct from p_organization_id then raise exception 'organization changed' using errcode='42501'; end if;
  return coalesce((
    select pg_catalog.array_agg(s.user_id order by s.user_id)
    from private.free_cosmetic_selections s
    join private.free_cosmetic_catalog c on c.key = s.item_key and c.kind = s.kind and c.retired_at is null
    where s.organization_id = org and s.kind = 'frame' and s.item_key = 'glow-frame'
      and exists (
        select 1 from private.free_cosmetic_awards a
        where a.organization_id = org and a.user_id = s.user_id and a.item_key = s.item_key
      )
      and exists (
        select 1 from public.organization_memberships m
        where m.organization_id = org and m.user_id = s.user_id
          and m.status = 'active' and m.revoked_at is null
      )
  ), '{}'::uuid[]);
end;
$$;

revoke all on function public.set_free_cosmetic(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.set_free_cosmetic(uuid,text,text) to authenticated;
revoke all on function public.get_glow_frame_members(uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_glow_frame_members(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
