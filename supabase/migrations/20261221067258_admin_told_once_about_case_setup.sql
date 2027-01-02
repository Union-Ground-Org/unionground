-- BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224 (#16296), second file.
--
-- When a chapter's setup leaves a member's case with nobody who can open it,
-- each of its Admins is told once, by a daily look and never by a filing: a notice at the
-- moment of filing would tell the Admin that somebody just filed.
--
-- The look reads private.chapter_case_reader_gap (20261221067229): roles, units
-- and the chapter's setting, never a case. The notice says what the setup
-- lacks and the ways to end it. It names the union whose Home lists the chapter,
-- and no chapter, member, coordinator or case.
--
-- * Once per gap and Admin. private.chapter_case_setup_checks remembers since when
--   the gap is open, and no person. An Admin was told when a notice of this kind
--   from the same union came or was read since then, or still waits unread: it
--   names no chapter, and that union's Home lists them all. So two Admins of one
--   chapter each hear, also when one of them must wait a day, and so does whoever
--   becomes an Admin meanwhile. An Admin of two unions hears of each.
-- * The device writes when a notice was read. A time still to come proves nothing:
--   rather one notice too many than none.
-- * The mark goes when the gap closes, so a gap that comes back is told again.
-- * Known and accepted: when the union's own time limit for notices has deleted an
--   Admin's notice, a gap that is still open is told to them once more.
-- * To the chapter's own Admins, and without one to the union's. Only to people
--   who can sign in and see the list the notice leads to. With nobody to tell,
--   nothing is marked, and the next day looks again.
-- * One person hears once a day at most, however many chapters they lead. A gap
--   they could not be told of today keeps its turn for the next day.
-- * Between 9 AM and 5 PM where the chapter is.
-- * A gap that concerns only a coordinator's own case ("single") sends nothing.
--
-- No new job: chapter-leadership-claims-tick, which already looks after who leads
-- a chapter, gets a second statement in its own transaction. A failure here is
-- that job's failure, which is already reported, and never takes back a claim.
--
-- Rollback: the file of the same name in supabase/rollback.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
declare
  needed record;
begin
  -- The rule of 20261221067229, exactly as reviewed.
  for needed in select * from (values
    ('private.chapter_case_reader_gap(text)', 'b3e77daa2e8cfe05b1852abbe4e00a95'),
    ('private.case_reader_can_sign_in(uuid,uuid)', '9bc940658c4b99c5035fa4044fc2e67e'),
    ('private.case_reader_lacks_second_step(uuid,uuid)', '98504c75712534cb1fcebd7a0f28f4f0')
  ) rule(signature, source) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(needed.signature)) is distinct from needed.source then
      raise exception 'unreviewed predecessor: %', needed.signature using errcode = '55000';
    end if;
  end loop;
  if pg_catalog.to_regprocedure('private.organization_admin_recipients(uuid)') is null
    or pg_catalog.to_regprocedure('private.group_time_zone(uuid,text,uuid)') is null then
    raise exception 'missing predecessor of the case setup notice' using errcode = '55000';
  end if;
end;
$preflight$;

insert into private.notification_copy (key, lang, title, body) values
  ('chapter.case_setup', 'en', 'Your chapter''s case setup needs a look', 'If a member files a case there, there may be nobody who can open it. With your Admin role in {organization}, open Home. Needs your attention shows the chapter and the step it takes: name a Grievance coordinator, have that coordinator turn on two-step sign-in, or let Stewards read cases.'),
  ('chapter.case_setup', 'es', 'La configuración de casos de tu capítulo necesita atención', 'Si un miembro presenta ahí un caso, puede que no haya nadie que pueda abrirlo. Con tu rol de Administrador/a en {organization}, abre Inicio. Requiere tu atención muestra el capítulo y el paso que falta: nombrar Coordinador/a de quejas, que esa persona active el inicio de sesión en dos pasos o permitir que los Delegados/as lean los casos.');

-- No foreign key on purpose: a key to public.chapters would make every change of
-- a chapter wait on this table. The look removes the rows of chapters that went.
create table private.chapter_case_setup_checks (
  chapter_id text primary key,
  checked_at timestamptz not null,
  open_since timestamptz
);
alter table private.chapter_case_setup_checks enable row level security;
alter table private.chapter_case_setup_checks force row level security;
revoke all on table private.chapter_case_setup_checks from public, anon, authenticated, service_role;
comment on table private.chapter_case_setup_checks is
  '#16296: internal. When the daily look last read a chapter''s case setup, and since when it finds a gap there. No person and no case.';

create function private.chapter_case_setup_recipients(p_organization uuid, p_chapter text)
returns setof uuid language plpgsql stable security definer set search_path = '' as $function$
begin
  -- Reject a mismatched pair before either the chapter or fallback path.
  if not exists (select 1 from public.chapters c where c.id = p_chapter
      and c.organization_id = p_organization) then
    return;
  end if;
  return query
    select distinct r.user_id from private.effective_chapter_roles r
    join public.member_chapter_memberships m
      on m.user_id = r.user_id and m.chapter_id = r.chapter_id and m.status = 'active'
    join public.organization_memberships o
      on o.organization_id = p_organization and o.user_id = r.user_id and o.status = 'active'
    where r.chapter_id = p_chapter and r.role = 'admin'
      and private.case_reader_can_sign_in(r.user_id, p_organization)
      and not private.case_reader_lacks_second_step(r.user_id, p_organization);
  if found then
    return;
  end if;
  return query
    select admin.user_id from private.organization_admin_recipients(p_organization) admin(user_id)
    where private.case_reader_can_sign_in(admin.user_id, p_organization)
      and not private.case_reader_lacks_second_step(admin.user_id, p_organization);
end;
$function$;

create function private.notify_case_setup_gaps(p_limit integer default 200)
returns integer language plpgsql volatile security definer set search_path = '' as $function$
declare
  started constant timestamptz := pg_catalog.clock_timestamp();
  due record;
  person uuid;
  people uuid[] := '{}'::uuid[];
  unions uuid[] := '{}'::uuid[];
  open_gap boolean;
  sent integer := 0;
begin
  -- First every question, and writes to its own table only: the shared case
  -- lock would keep every case, form and message save waiting meanwhile.
  if p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'invalid limit' using errcode = '22023';
  end if;
  delete from private.chapter_case_setup_checks seen
    where not exists (select 1 from public.chapters c where c.id = seen.chapter_id);
  for due in
    select c.id, c.organization_id, seen.open_since from public.chapters c
    join public.organizations o on o.id = c.organization_id and o.status = 'active'
    left join private.chapter_case_setup_checks seen on seen.chapter_id = c.id
    where (seen.checked_at is null or seen.checked_at <= pg_catalog.now() - interval '23 hours')
      and pg_catalog.date_part('hour', pg_catalog.now() at time zone private.group_time_zone(c.organization_id, c.id)) between 9 and 16
    order by seen.checked_at nulls first, c.id
    limit p_limit
  loop
    -- The rest has its turn in fifteen minutes.
    exit when pg_catalog.clock_timestamp() > started + interval '5 seconds';
    -- A chapter without members has nobody whose case could be stuck.
    open_gap := exists (select 1 from public.member_chapter_memberships m where m.chapter_id = due.id and m.status = 'active')
      and coalesce(private.chapter_case_reader_gap(due.id) in ('none', 'two_step', 'part'), false);
    insert into private.chapter_case_setup_checks as seen (chapter_id, checked_at, open_since)
      values (due.id, pg_catalog.now(), case when open_gap then pg_catalog.now() end)
      on conflict (chapter_id) do update set checked_at = excluded.checked_at,
        open_since = case when open_gap then coalesce(seen.open_since, excluded.open_since) end;
    if open_gap then
      for person in select p.user_id from private.chapter_case_setup_recipients(due.organization_id, due.id) p(user_id) order by p.user_id loop
        -- Told: a notice of this union waits unread, or came or was read since this
        -- gap opened. Whoever got one today, of any union, hears of this gap tomorrow.
        if not exists (select 1 from public.member_notifications n
            where n.user_id = person and n.copy_key = 'chapter.case_setup'
              and (n.created_at > pg_catalog.now() - interval '23 hours'
                or n.organization_id = due.organization_id and (n.read_at is null
                  or n.created_at >= coalesce(due.open_since, pg_catalog.now())
                  or n.read_at between coalesce(due.open_since, pg_catalog.now()) and pg_catalog.now()))) then
          people := people || person;
          unions := unions || due.organization_id;
        end if;
      end loop;
    end if;
  end loop;
  if pg_catalog.cardinality(people) = 0 then
    return 0;
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  for due in
    select distinct on (asked.id) asked.id, asked.organization_id
    from rows from (pg_catalog.unnest(people), pg_catalog.unnest(unions)) asked(id, organization_id)
    where not exists (select 1 from public.member_notifications n
      where n.user_id = asked.id and n.copy_key = 'chapter.case_setup'
        and (n.created_at > pg_catalog.now() - interval '23 hours'
          or n.organization_id = asked.organization_id and n.read_at is null))
    order by asked.id, asked.organization_id
  loop
    -- Not private.notify_member: it stores no union, and by it the next look, the
    -- page the notice opens and the union's own time limit go.
    insert into public.member_notifications (user_id, title, body, kind, copy_key, organization_id)
    select due.id, words.title, pg_catalog.replace(words.body, '{organization}', o.name), 'general', words.key, o.id
    from private.notification_copy words
    join public.organizations o on o.id = due.organization_id
    where words.key = 'chapter.case_setup' and words.lang = case when
      (select p.language from public.member_profiles p where p.id = due.id) = 'es' then 'es' else 'en' end;
    sent := sent + 1;
  end loop;
  return sent;
end;
$function$;

revoke all on function private.chapter_case_setup_recipients(uuid,text) from public, anon, authenticated, service_role;
revoke all on function private.notify_case_setup_gaps(integer) from public, anon, authenticated, service_role;
comment on function private.chapter_case_setup_recipients(uuid,text) is
  '#16296: who is told that a chapter''s case setup needs a look: its own Admins who can sign in, or without one the union''s. Internal.';
comment on function private.notify_case_setup_gaps(integer) is
  '#16296: pg_cron target (chapter-leadership-claims-tick, second statement). Reads each chapter''s case setup once a day and tells each of its Admins once per gap. Reads no case. Returns the number of notices.';

do $scheduler$
declare
  job bigint;
begin
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then return; end if;
  if coalesce(pg_catalog.current_setting('cron.database_name', true), 'postgres') <> pg_catalog.current_database() then return; end if;
  select case when count(*) = 1 and pg_catalog.bool_and(
      j.database = pg_catalog.current_database() and j.schedule = '10-55/15 * * * *'
      and j.command = 'select private.finalize_due_chapter_leadership_claims(50);') then min(j.jobid) end
    into job from cron.job j where j.jobname = 'chapter-leadership-claims-tick';
  if job is null then
    raise exception 'chapter-leadership-claims-tick is not the reviewed job' using errcode = '55000';
  end if;
  perform cron.alter_job(job, command := $command$
begin; select private.finalize_due_chapter_leadership_claims(50); commit;
begin; set local statement_timeout = '20s'; set local lock_timeout = '3s'; select private.notify_case_setup_gaps(200); commit;
$command$);
end;
$scheduler$;

commit;
