-- #13171 (REQ-UNIONGROUND-HOME-PARTICLES-BACKGROUND-REWARD-20261208): the
-- owner ruled on December 8, 2026 (project decision, picks 14 and
-- 15) that particles are a catalog reward in the Home background's slot, under
-- the drift's Settings switch (record #12929). This adds the item as a new
-- cosmetic kind, `background`, and lets a person who holds it select it.
--
-- It is earned the ways every catalog item is: an organization administrator's
-- grant with a reason (grant_free_cosmetic takes any current catalog key) or,
-- once the organization prices it, by taking it for points
-- (take_free_cosmetic, #12754). No milestone awards it.
--
-- Only the catalog's kind check and set_free_cosmetic's kind list name the
-- kinds. Every other reader takes the kind from the catalog row:
-- get_free_cosmetics lists and orders by it, the selections table checks
-- (item_key, kind) against the catalog by foreign key, and grant, take, price
-- and the checklist award work by key. One selection per kind and person, so
-- choosing particles never touches a theme, badge, icon or desk strip choice.
-- Website only, as the desk strip is.
begin;

set local lock_timeout = '5s';

do $review$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.set_free_cosmetic(uuid,text,text)'::regprocedure))
    is distinct from '8b872fe5912ce0e1f6be218239c7761e' then
    raise exception 'unreviewed predecessor: public.set_free_cosmetic(uuid,text,text)' using errcode = '55000';
  end if;
end;
$review$;

alter table private.free_cosmetic_catalog drop constraint free_cosmetic_catalog_kind_check;
alter table private.free_cosmetic_catalog
  add constraint free_cosmetic_catalog_kind_check check (kind in ('theme','badge','icon','layout','background'));

insert into private.free_cosmetic_catalog(key,kind,label_en,label_es,website_only)
values ('particles','background','Particles','Partículas',true);

create or replace function public.set_free_cosmetic(p_organization_id uuid,p_kind text,p_item_key text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare org uuid;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  org := private.free_cosmetic_context();
  if org is distinct from p_organization_id then raise exception 'organization changed' using errcode='42501'; end if;
  if p_kind is null or p_kind not in ('theme','badge','icon','layout','background') then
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

revoke all on function public.set_free_cosmetic(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.set_free_cosmetic(uuid,text,text) to authenticated;

commit;
