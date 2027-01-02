-- Clear deleted account identity.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessors$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(c.oid)) from pg_catalog.pg_constraint c
      where c.conrelid = 'public.member_invitations'::pg_catalog.regclass
        and c.conname = 'member_invitations_normalized_email_check') is distinct from '2c4ed6ae5866e72ca592751ff868f629'
    or (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(c.oid)) from pg_catalog.pg_constraint c
      where c.conrelid = 'public.member_requests'::pg_catalog.regclass
        and c.conname = 'member_requests_shape') is distinct from '2bf335ab878529cc357aede17839efcb' then
    raise exception 'unreviewed predecessor: invitation address or member request check' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('private.stamp_channel_post_author()'))) is distinct from '44a4b5e9f4793cfc4ce34a5ad74345ed' then
    raise exception 'unreviewed predecessor: private.stamp_channel_post_author()' using errcode = '55000';
  end if;
end;
$predecessors$;

select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

alter table public.member_invitations drop constraint member_invitations_normalized_email_check;
alter table public.member_invitations add constraint member_invitations_normalized_email_check check (
  (normalized_email = '' and status in ('accepted', 'revoked', 'superseded') and token_hash is null)
  or (
    normalized_email = pg_catalog.lower(pg_catalog.btrim(normalized_email))
    and pg_catalog.char_length(normalized_email) between 3 and 254
    and normalized_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  )
);

alter table public.member_requests drop constraint member_requests_shape;
alter table public.member_requests add constraint member_requests_shape check (
  (kind = 'invitation_suggestion' and requested_role is null
    and ((invitee_name is not null and invitee_email is not null)
      or (status <> 'pending' and invitee_name is null and invitee_email is null)))
  or (kind = 'access_request' and invitee_name is null and invitee_email is null
    and requested_role in ('steward', 'coordinator', 'advisor'))
);

-- p_user_ids: the accounts deleted. p_emails: their addresses, less any another
-- account uses. p_through: rows made later under one of those addresses belong
-- to someone being asked in again and are kept. Cleared rows are not rewritten.
create function private.clear_deleted_account_identity(p_user_ids uuid[], p_emails text[], p_through timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(p_user_ids, array[]::uuid[]);
  update public.member_invitations i
  set normalized_email = '', full_name = 'Deleted account', first_name = 'Deleted', initials = 'D',
    status = case when i.status in ('accepted', 'revoked') then i.status else 'superseded' end,
    token_hash = null, failure_code = null, learning_revoke_held_at = null
  where i.normalized_email <> ''
    and case
      when i.status = 'accepted' then i.auth_user_id = any(p_user_ids)
        or (i.auth_user_id is null and i.normalized_email = any(p_emails))
      when i.status in ('pending', 'accepting') then i.auth_user_id = any(p_user_ids)
        or (i.kind = 'reactivation' and i.normalized_email = any(p_emails))
      else i.normalized_email = any(p_emails) and i.created_at <= p_through
    end;
  update public.member_requests r
  set invitee_name = null, invitee_email = null, note = null
  where r.kind = 'invitation_suggestion' and r.status <> 'pending'
    and r.invitee_email = any(p_emails) and r.created_at <= p_through;
  update public.organization_import_rows row_item
  set normalized_data = '{}'::jsonb
  where row_item.normalized_data <> '{}'::jsonb
    and (row_item.normalized_data ->> '_resolved_member_id' = any(p_user_ids::text[])
      or pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'member_id')) = any(p_user_ids::text[])
      or (row_item.created_at <= p_through
        and pg_catalog.lower(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'email',
          row_item.normalized_data ->> 'member_email'))) = any(p_emails)));
end;
$function$;
revoke all on function private.clear_deleted_account_identity(uuid[], text[], timestamptz) from public, anon, authenticated, service_role;
comment on function private.clear_deleted_account_identity(uuid[], text[], timestamptz) is
  '#15592: clears the name, address and import details of deleted accounts from finished invitations, decided invitation suggestions and roster import rows. Called by the auth.users delete trigger and by its own migration only.';

create function private.clear_deleted_account_identity_before_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  addresses text[];
begin
  perform private.lock_case_graph(array[old.id], array[]::uuid[]);
  -- An account being set up for an invitation is removed when that fails; the
  -- invitation is still open and keeps what it was sent with.
  if coalesce(old.raw_app_meta_data ->> 'union_ground_provisioning', '') = 'pending'
    and not exists (select 1 from public.member_invitations i where i.auth_user_id = old.id and i.status = 'accepted') then
    return old;
  end if;
  -- The address now, and the one each accepted invitation went to: a person
  -- may have changed it since.
  select coalesce(pg_catalog.array_agg(distinct known.address), array[]::text[]) into addresses
  from (
    select pg_catalog.lower(pg_catalog.btrim(old.email::text)) as address
    union all
    select i.normalized_email from public.member_invitations i
    where i.auth_user_id = old.id and i.status = 'accepted'
  ) known
  where known.address <> '' and not exists (
    select 1 from auth.users other
    where other.id <> old.id and pg_catalog.lower(pg_catalog.btrim(other.email::text)) = known.address
  );
  perform private.clear_deleted_account_identity(array[old.id], addresses, 'infinity'::timestamptz);
  return old;
end;
$function$;
revoke all on function private.clear_deleted_account_identity_before_delete() from public, anon, authenticated, service_role;
comment on function private.clear_deleted_account_identity_before_delete() is
  '#15592: before an account is deleted, clears the name, address and import details others entered for the person.';

create trigger clear_deleted_account_identity before delete on auth.users
  for each row execute function private.clear_deleted_account_identity_before_delete();

CREATE OR REPLACE FUNCTION private.stamp_channel_post_author()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  -- BEFORE-trigger name ordering runs this ahead of stamp_product_identity,
  -- so author_id may still be unset here; resolve the author the same way it
  -- will be stamped.
  post_author uuid := coalesce(new.author_id, (select auth.uid()));
  display_name text;
  display_initials text;
  display_role text;
begin
  if tg_op = 'UPDATE' then
    -- Author identity is immutable once written, with one exception: deleting
    -- the author's account empties author_id, and the name goes with it
    -- (#15592). Nothing else may empty it (private.stamp_product_identity).
    new.author_name := old.author_name;
    new.author_initials := old.author_initials;
    new.author_role := old.author_role;
    if pg_catalog.pg_trigger_depth() > 1 and old.author_id is not null and new.author_id is null
       and not exists (select 1 from auth.users u where u.id = old.author_id) then
      new.author_name := 'Deleted account';
      new.author_initials := '';
    end if;
    return new;
  end if;

  select p.full_name, p.initials into display_name, display_initials
  from public.member_profiles p
  where p.id = post_author;

  select case
      when exists (
        select 1 from public.member_roles r
        where r.user_id = post_author and r.role = 'vp'
      ) then 'president'
      when exists (
        select 1 from public.member_roles r
        where r.user_id = post_author and r.role = 'steward'
      ) then 'steward'
    end into display_role;

  new.author_name := coalesce(display_name, 'Chapter member');
  new.author_initials := coalesce(display_initials, '·');
  new.author_role := display_role;
  return new;
end;
$function$;
revoke all on function private.stamp_channel_post_author() from public, anon, authenticated, service_role;

-- Earlier deletions. An accepted invitation with no account is one whose
-- account was deleted: accepting always records the account.
do $earlier$
declare
  former record;
  gone uuid[];
begin
  for former in
    select i.normalized_email as address, pg_catalog.max(i.accepted_at) as accepted_at,
      exists (select 1 from auth.users u
        where pg_catalog.lower(pg_catalog.btrim(u.email::text)) = i.normalized_email) as used_again
    from public.member_invitations i
    where i.status = 'accepted' and i.auth_user_id is null and i.normalized_email <> ''
    group by i.normalized_email
  loop
    if former.used_again then
      -- Someone uses the address now. Only the accepted invitation is known to
      -- be the deleted account's.
      update public.member_invitations i
      set normalized_email = '', full_name = 'Deleted account', first_name = 'Deleted', initials = 'D'
      where i.status = 'accepted' and i.auth_user_id is null and i.normalized_email = former.address;
    else
      perform private.clear_deleted_account_identity(array[]::uuid[], array[former.address], former.accepted_at);
    end if;
  end loop;
  select coalesce(pg_catalog.array_agg(distinct (r.normalized_data ->> '_resolved_member_id')::uuid), array[]::uuid[]) into gone
  from public.organization_import_rows r
  where r.normalized_data ->> '_resolved_member_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and not exists (select 1 from auth.users u where u.id::text = r.normalized_data ->> '_resolved_member_id');
  perform private.clear_deleted_account_identity(gone, array[]::text[], 'infinity'::timestamptz);
end;
$earlier$;

-- Their posts. Nothing is locked when no post matches.
do $earlier_posts$
begin
  if exists (select 1 from public.chapter_thread_posts
      where author_id is null and author_name not in ('', 'Chapter member', 'Deleted account')) then
    alter table public.chapter_thread_posts disable trigger chapter_thread_posts_stamp_author;
    alter table public.chapter_thread_posts disable trigger chapter_thread_posts_bump_thread;
    update public.chapter_thread_posts
    set author_name = 'Deleted account', author_initials = ''
    where author_id is null and author_name not in ('', 'Chapter member', 'Deleted account');
    alter table public.chapter_thread_posts enable trigger chapter_thread_posts_bump_thread;
    alter table public.chapter_thread_posts enable trigger chapter_thread_posts_stamp_author;
  end if;
end;
$earlier_posts$;

insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'trigger' and s.schema_name = 'auth' and s.table_name = 'users' and s.object_name = 'clear_deleted_account_identity')
  or (s.kind = 'function' and s.schema_name = 'private'
    and (s.object_name like 'clear\_deleted\_account\_identity%' or s.object_name = 'stamp_channel_post_author()'))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;
