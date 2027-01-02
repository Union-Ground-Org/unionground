-- #12483 (REQ-UNIONGROUND-RAIL-DESK-STRIP-EARNED-REWARD-20261205): the desk
-- strip beside the desktop rail is an earned free cosmetic of a new kind,
-- `layout`. #12500 shipped the web and phone half (Rewards item, Settings
-- switch, the strip itself); this adds the catalog item and lets a person who
-- earned it select it. It is earned the same ways as the other free cosmetics:
-- an organization administrator's grant with a reason (grant_free_cosmetic
-- already takes any current catalog key), or the Know your rights checklist
-- milestone, which now awards it together with Learning Spark. As before, no
-- historical progress is scanned: a person who finished the checklist earlier
-- gets it from an administrator's grant. Desktop only, by the project decision of
-- December 6, 2026.
begin;

set local lock_timeout = '5s';

do $review$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.set_free_cosmetic(uuid,text,text)'::regprocedure))
    is distinct from 'eb7379b5444f5e3166a73ef3b453341a' then
    raise exception 'unreviewed predecessor: public.set_free_cosmetic(uuid,text,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.award_rights_checklist_cosmetic()'::regprocedure))
    is distinct from '0cf77812794b2fa6aed9feaf61eca1ac' then
    raise exception 'unreviewed predecessor: private.award_rights_checklist_cosmetic()' using errcode = '55000';
  end if;
end;
$review$;

alter table private.free_cosmetic_catalog drop constraint free_cosmetic_catalog_kind_check;
alter table private.free_cosmetic_catalog
  add constraint free_cosmetic_catalog_kind_check check (kind in ('theme','badge','icon','layout'));

insert into private.free_cosmetic_catalog(key,kind,label_en,label_es)
values ('desk-strip','layout','Desk strip','Franja de escritorios');

create or replace function public.set_free_cosmetic(p_organization_id uuid,p_kind text,p_item_key text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare org uuid;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  org := private.free_cosmetic_context();
  if org is distinct from p_organization_id then raise exception 'organization changed' using errcode='42501'; end if;
  if p_kind is null or p_kind not in ('theme','badge','icon','layout') then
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

-- The same verified checklist completion now earns the desk strip too, once.
create or replace function private.award_rights_checklist_cosmetic()
returns trigger language plpgsql security definer set search_path = '' as $$
declare org uuid; step_count integer;
begin
  perform private.lock_case_graph(array[auth.uid(),new.user_id],array[]::uuid[]);
  if auth.uid() is distinct from new.user_id or not private.mfa_satisfied() then return new; end if;
  select jsonb_array_length(l.steps) into step_count from public.member_rights_lessons l where l.id=new.lesson_id;
  if coalesce(step_count,0)=0 or cardinality(new.completed_steps)<>step_count
    or not (new.completed_steps @> array(select generate_series(0,step_count-1))) then return new; end if;
  if tg_op='UPDATE' and old.completed_steps @> array(select generate_series(0,step_count-1)) then return new; end if;
  org := private.free_cosmetic_context();
  insert into private.free_cosmetic_awards(organization_id,user_id,item_key,granted_by,source,reason,event_key)
    values(org,new.user_id,'learning-spark',new.user_id,'rights_checklist','rights_checklist_completed',new.lesson_id),
          (org,new.user_id,'desk-strip',new.user_id,'rights_checklist','rights_checklist_completed',new.lesson_id)
    on conflict(organization_id,user_id,item_key) do nothing;
  return new;
end;
$$;

revoke all on function public.set_free_cosmetic(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.set_free_cosmetic(uuid,text,text) to authenticated;
revoke all on function private.award_rights_checklist_cosmetic() from public,anon,authenticated,service_role;

-- The account-lifecycle trigger review follows the replaced trigger function.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select surface.kind,surface.schema_name,surface.table_name,surface.object_name,surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where surface.kind = 'function' and surface.schema_name = 'private'
  and surface.object_name = 'award_rights_checklist_cosmetic()'
on conflict(kind,schema_name,table_name,object_name)
do update set definition_hash=excluded.definition_hash;

notify pgrst, 'reload schema';
commit;
