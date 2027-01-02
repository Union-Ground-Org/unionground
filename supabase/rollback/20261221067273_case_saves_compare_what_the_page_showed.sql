-- Undo of 20261221067273: the four case saves with a version go, the first forms were
-- never changed, and the bid round compares its key as 20261221067244 left it. The hash of
-- the first words of each round goes with its column; nothing else is stored in it.
-- It runs before the undo of 20261221067244, which refuses while this file stands.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $drift$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.save_case_settlement(uuid,timestamptz,date,text[],bigint,bigint,text,uuid)', 'b4e54ebe305944bb8d6f71bfcb979579'),
    ('public.casework_set_restriction(uuid,boolean,text,timestamptz)', 'f28ad0f1a0677f6e86d589a1459351e3'),
    ('public.assign_member_case(uuid,uuid,uuid,uuid,uuid)', 'a1f6c65e7b494fe24a361b2afc11488d'),
    ('public.casework_set_deadline_status(uuid,text,text,timestamptz)', '3ecab3d9a3226da07f1b1da7fefe4014'),
    ('public.save_chapter_bid_window(uuid,text,text,timestamptz,timestamptz,text,uuid)', '6db8ad299b03e52c1d8d1f639f12adac')
  ) v(signature, digest) loop
    if not exists (select 1 from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(reviewed.signature) and pg_catalog.md5(p.prosrc) = reviewed.digest) then
      raise exception 'unreviewed drift before the rollback: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$drift$;

drop function public.save_case_settlement(uuid,timestamptz,date,text[],bigint,bigint,text,uuid);
drop function public.casework_set_restriction(uuid,boolean,text,timestamptz);
drop function public.assign_member_case(uuid,uuid,uuid,uuid,uuid);
drop function public.casework_set_deadline_status(uuid,text,text,timestamptz);

create or replace function public.save_chapter_bid_window(
  p_id uuid,
  p_chapter_id text,
  p_subject text,
  p_opens_at timestamptz,
  p_closes_at timestamptz,
  p_status text default 'open',
  p_request_key uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Posting writes every bid of the round, so their bidders join the lock.
  perform private.lock_case_graph(
    array[auth.uid()] || coalesce((select pg_catalog.array_agg(b.user_id) from private.chapter_bid_entries b where b.window_id = p_id), array[]::uuid[]),
    array[]::uuid[]);
  perform private.member_pin_require_full_session();

declare
  window_id uuid;
  clean_subject text := pg_catalog.btrim(coalesce(p_subject, ''));
  current_window private.chapter_bid_windows%rowtype;
  unexplained integer;
  -- The key counts for the person who sent it, and names nobody.
  sent_key uuid := pg_catalog.md5(auth.uid()::text || ':' || p_request_key::text)::uuid;
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_subject) not between 3 and 200
     or p_opens_at is null or p_closes_at is null or p_closes_at <= p_opens_at
     or coalesce(p_status, '') not in ('open', 'awarded', 'cancelled') then
    raise exception 'invalid bid window' using errcode = '22023', detail = 'bid_window_invalid';
  end if;

  if p_id is null then
    insert into private.chapter_bid_windows (organization_id, chapter_id, subject, opens_at, closes_at, status, posted_at, request_key)
    select chapter.organization_id, chapter.id, clean_subject, p_opens_at, p_closes_at, p_status,
      case when p_status = 'awarded' then pg_catalog.now() end, sent_key
    from public.chapters chapter where chapter.id = p_chapter_id
    on conflict (chapter_id, request_key) where request_key is not null do nothing
    returning id into window_id;
    if window_id is null and sent_key is not null then
      -- Sent again after a lost answer (#15968): the round it made the first
      -- time, as it is now. Other words need their own key.
      select * into current_window from private.chapter_bid_windows w
      where w.chapter_id = p_chapter_id and w.request_key = sent_key;
      if current_window.updated_at = current_window.created_at
         and (current_window.subject, current_window.opens_at, current_window.closes_at, current_window.status)
           is distinct from (clean_subject, p_opens_at, p_closes_at, p_status) then
        raise exception 'this request was already used for another bid' using errcode = '22023', detail = 'bid_window_request_reused';
      end if;
      window_id := current_window.id;
    end if;
  else
    select * into current_window from private.chapter_bid_windows w
    where w.id = p_id and w.chapter_id = p_chapter_id
    for update;
    if not found then
      raise exception 'not found' using errcode = 'P0002';
    end if;
    -- REQ-UNIONGROUND-BID-RESULTS-AND-SENIORITY-LIST-OPEN-TO-MEMBERS-20261201:
    -- posted results are final. An award still changes as a correction with
    -- a reason (public.award_chapter_bid); the round itself never does.
    if current_window.status = 'awarded' then
      raise exception 'a posted bid round cannot be changed' using errcode = '22023', detail = 'bid_window_posted';
    end if;
    -- Gate round 1 (r1s1, r1g1): an award's reason is checked when it is
    -- saved, but a later change to another bid (a cleared senior award, a
    -- changed choice) can leave an earlier award passing over a senior bidder
    -- with no reason. Posting checks the whole round.
    if p_status = 'awarded' then
      unexplained := private.chapter_bid_unexplained_pass_overs(current_window.id);
      if unexplained > 0 then
        raise exception 'every award that passes over a more senior bidder needs a reason before posting'
          using errcode = '22023', detail = 'bid_window_unexplained_pass_over', hint = unexplained::text;
      end if;
    end if;
    update private.chapter_bid_windows w
    set subject = clean_subject, opens_at = p_opens_at, closes_at = p_closes_at, status = p_status,
        posted_at = case when p_status = 'awarded' then pg_catalog.now() end,
        updated_at = pg_catalog.now()
    where w.id = current_window.id
    returning w.id into window_id;
    if p_status = 'awarded' then
      update private.chapter_bid_entries b
      set posted_award = b.award
      where b.window_id = current_window.id;
    end if;
  end if;
  return pg_catalog.jsonb_build_object('id', window_id);
end;
end;
$function$;

alter table private.chapter_bid_windows drop column request_words;

notify pgrst, 'reload schema';
commit;
