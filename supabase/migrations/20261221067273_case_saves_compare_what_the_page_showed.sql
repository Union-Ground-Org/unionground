-- BUG-UNIONGROUND-GRIEVANCE-CLOSES-WITH-NOBODY-TOLD-20261228 (#16618), the saves that
-- replaced what a colleague had set, and
-- BUG-UNIONGROUND-BID-ROUND-SAME-KEY-DROPS-NEW-WORDS-20261229 (#16752).
--
-- Four saves of a case took no word of what the page had shown: a settlement, a
-- restriction with its reason, the Grievance coordinator, and a deadline marked met,
-- waived or reopened. The later save replaced the earlier one, and a button that meant
-- an old restriction lifted a new one. Each gets a second form with the version of that
-- one thing, not of the whole case, so a moved step refuses no settlement; for a deadline
-- that is its status and date. It is compared under the case lock. An older one is refused with PT409 and a detail that names what
-- changed, never who or to what; nothing is written. What is stored already as sent is
-- answered as saved and written nowhere again. Whoever may not make the save gets the
-- refusal of the save itself.
--
-- The first forms stay as they are for the pages and phones in use; the new ones have no
-- defaults, so no call fits both, and they call the first ones by name. Later files that
-- replace a first form (20261221067251, 20261221067257) need nothing from this one.
--
-- #16752: a new bid sent again under its key but with other words was called saved once
-- somebody had changed the round. What the key was sent with now stands beside it.
--
-- Locks: one column on private.chapter_bid_windows, last. After 20261221067244.
-- Rollback: supabase/rollback/20261221067273_case_saves_compare_what_the_page_showed.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
declare reviewed text;
begin
  if not exists (select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.save_chapter_bid_window(uuid,text,text,timestamptz,timestamptz,text,uuid)') and pg_catalog.md5(p.prosrc) = '6467b2dd5a45ae1905705949ce361f94'
      and p.prosecdef and p.proconfig = array['search_path=""'] and p.proowner::pg_catalog.regrole::text = 'postgres') then
    raise exception 'unreviewed predecessor: %', 'public.save_chapter_bid_window(uuid,text,text,timestamptz,timestamptz,text,uuid)' using errcode = '55000';
  end if;
  -- Only their names and arguments: the new forms add a comparison before them.
  foreach reviewed in array array[
    'public.save_case_settlement(uuid,date,text[],bigint,bigint,text,uuid)',
    'public.casework_set_restriction(uuid,boolean,text)',
    'public.assign_member_case(uuid,uuid,uuid,uuid)',
    'public.casework_set_deadline_status(uuid,text)',
    'public.can_record_case_settlement(uuid)',
    'private.casework_filing_row_decision(uuid,uuid)'
  ] loop
    if pg_catalog.to_regprocedure(reviewed) is null then
      raise exception 'missing predecessor: %', reviewed using errcode = '55000';
    end if;
  end loop;
  foreach reviewed in array array[
    'public.save_case_settlement(uuid,timestamptz,date,text[],bigint,bigint,text,uuid)',
    'public.casework_set_restriction(uuid,boolean,text,timestamptz)',
    'public.assign_member_case(uuid,uuid,uuid,uuid,uuid)',
    'public.casework_set_deadline_status(uuid,text,text,timestamptz)'
  ] loop
    if pg_catalog.to_regprocedure(reviewed) is not null then
      raise exception 'already installed: %', reviewed using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

create function public.save_case_settlement(p_case_id uuid, p_expected_updated_at timestamptz, p_settled_on date, p_outcome_types text[],
  p_back_pay_cents bigint, p_other_money_cents bigint, p_terms text, p_document_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
declare
  stored private.case_settlements%rowtype;
begin
  -- Compared only for whoever may record it. Everybody else gets the refusal of the save
  -- itself below, never that something changed.
  if private.mfa_satisfied() and public.can_record_case_settlement(p_case_id) then
    perform 1 from public.member_cases c where c.id = p_case_id for update;
    select s.* into stored from private.case_settlements s where s.case_id = p_case_id;
    -- Stored already as sent, by an earlier try or by somebody else: nothing to write.
    if (stored.settled_on, stored.back_pay_cents, stored.other_money_cents, stored.terms, stored.document_id)
         is not distinct from (p_settled_on, p_back_pay_cents, p_other_money_cents, pg_catalog.btrim(coalesce(p_terms, '')), p_document_id)
       and stored.outcome_types <@ p_outcome_types and p_outcome_types <@ stored.outcome_types then
      return pg_catalog.jsonb_build_object('caseId', stored.case_id, 'settledOn', stored.settled_on,
        'outcomeTypes', pg_catalog.to_jsonb(stored.outcome_types), 'backPayCents', stored.back_pay_cents,
        'otherMoneyCents', stored.other_money_cents, 'terms', stored.terms, 'documentId', stored.document_id,
        'updatedAt', stored.updated_at);
    end if;
    if stored.updated_at is distinct from p_expected_updated_at then
      raise exception 'settlement changed' using errcode = 'PT409', detail = 'case_settlement_changed';
    end if;
  end if;
  return public.save_case_settlement(p_case_id => p_case_id, p_settled_on => p_settled_on, p_outcome_types => p_outcome_types,
    p_back_pay_cents => p_back_pay_cents, p_other_money_cents => p_other_money_cents, p_terms => p_terms, p_document_id => p_document_id);
end;
end;
$function$;
revoke all on function public.save_case_settlement(uuid,timestamptz,date,text[],bigint,bigint,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.save_case_settlement(uuid,timestamptz,date,text[],bigint,bigint,text,uuid) to authenticated;
comment on function public.save_case_settlement(uuid,timestamptz,date,text[],bigint,bigint,text,uuid) is
  '#16618: public.save_case_settlement over the settlement the page showed (its updated_at, null for none), never over a newer one.';

create function public.casework_set_restriction(p_case_id uuid, p_restricted boolean, p_reason text, p_expected_restricted_at timestamptz)
returns public.member_cases language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
declare
  stored public.member_cases%rowtype;
begin
  perform private.casework_require_mfa();
  if private.casework_may_manage_case_access(p_case_id) then
    select c.* into stored from public.member_cases c where c.id = p_case_id for update;
    if stored.is_restricted = p_restricted
       and (not p_restricted or stored.restriction_reason = pg_catalog.btrim(p_reason)) then
      -- Nothing is written, so the case's own words do not go out without a history line.
      stored.description := null;
      stored.remedy_sought := null;
      return stored;
    end if;
    -- restricted_at is new with every restriction and null without one, so it tells a
    -- restriction that was lifted and set again from the one the page showed.
    if stored.restricted_at is distinct from p_expected_restricted_at then
      raise exception 'restriction changed' using errcode = 'PT409', detail = 'case_restriction_changed';
    end if;
  end if;
  return public.casework_set_restriction(p_case_id => p_case_id, p_restricted => p_restricted, p_reason => p_reason);
end;
end;
$function$;
revoke all on function public.casework_set_restriction(uuid,boolean,text,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.casework_set_restriction(uuid,boolean,text,timestamptz) to authenticated;
comment on function public.casework_set_restriction(uuid,boolean,text,timestamptz) is
  '#16618: public.casework_set_restriction over the restriction the page showed (its restricted_at, null for none), so a new one is never lifted unseen.';

create function public.assign_member_case(p_case_id uuid, p_steward uuid, p_coordinator uuid, p_expected_steward_id uuid, p_expected_coordinator_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
declare
  stored_steward uuid;
  stored_coordinator uuid;
  steward_as_asked boolean;
  coordinator_as_asked boolean;
begin
  perform private.member_pin_require_full_session();
  if private.mfa_satisfied() and public.member_has_role(array['coordinator', 'admin']) then
    select c.steward_user_id, c.coordinator_user_id into stored_steward, stored_coordinator from public.member_cases c
    where c.id = p_case_id and private.coordinator_covers_case(c) and private.chapter_case_staff_readable(c) for update of c;
    if found then
      -- The all-zero id leaves a role as it is.
      steward_as_asked := p_steward is not distinct from '00000000-0000-0000-0000-000000000000'::uuid or stored_steward is not distinct from p_steward;
      coordinator_as_asked := p_coordinator is not distinct from '00000000-0000-0000-0000-000000000000'::uuid or stored_coordinator is not distinct from p_coordinator;
      -- Sent again after a lost answer: the save itself would refuse the Steward it set.
      if steward_as_asked and coordinator_as_asked and stored_steward is distinct from p_expected_steward_id then return '{}'::jsonb; end if;
    end if;
    if found and not coordinator_as_asked and stored_coordinator is distinct from p_expected_coordinator_id then
      raise exception 'coordinator assignment changed' using errcode = 'PT409', detail = 'case_coordinator_changed';
    end if;
  end if;
  return public.assign_member_case(p_case_id => p_case_id, p_steward => p_steward, p_coordinator => p_coordinator,
    p_expected_steward_id => p_expected_steward_id);
end;
end;
$function$;
revoke all on function public.assign_member_case(uuid,uuid,uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.assign_member_case(uuid,uuid,uuid,uuid,uuid) to authenticated;
comment on function public.assign_member_case(uuid,uuid,uuid,uuid,uuid) is
  '#16618: public.assign_member_case that also compares the Grievance coordinator the page showed, when the coordinator is what changes.';

create function public.casework_set_deadline_status(p_deadline_id uuid, p_status text, p_expected_status text, p_expected_due_at timestamptz)
returns public.casework_deadlines language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  stored public.casework_deadlines%rowtype;
begin
  perform private.casework_require_mfa();
  if p_expected_status is null or p_expected_due_at is null then
    raise exception 'expected deadline required' using errcode = '22023';
  end if;
  select d.* into stored from public.casework_deadlines d
  where d.id = p_deadline_id and private.casework_staff_can_change(d.case_id) for update of d;
  if found then
    if p_status = 'active' and stored.status in ('active', 'extended') then return stored; end if;
    -- The same outcome again stays with the save itself. Only a waiver of Union Ground's
    -- own is compared: saving over it is a person's decision, and the deadline then no
    -- longer reopens by itself, so it has to be what the person saw.
    -- What the person saw is compared, not updated_at: only the sweep and the filing
    -- writer mark a deadline missed, so that alone is nobody's change.
    if (stored.status is distinct from p_status or (p_status = 'waived' and stored.kind = 'filing'
         and private.casework_filing_row_decision(stored.case_id, stored.id) = 'automatic'))
       and (stored.due_at is distinct from p_expected_due_at
         or (stored.status is distinct from p_expected_status
           and not (stored.status = 'missed' and p_expected_status in ('active', 'extended')))) then
      raise exception 'deadline changed' using errcode = 'PT409', detail = 'case_deadline_changed';
    end if;
  end if;
  return public.casework_set_deadline_status(p_deadline_id => p_deadline_id, p_status => p_status);
end;
end;
$function$;
revoke all on function public.casework_set_deadline_status(uuid,text,text,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.casework_set_deadline_status(uuid,text,text,timestamptz) to authenticated;
comment on function public.casework_set_deadline_status(uuid,text,text,timestamptz) is
  '#16618: public.casework_set_deadline_status over the deadline the page showed (its status and due date; missed by the system is no change).';

-- #16752 ----------------------------------------------------------------
alter table private.chapter_bid_windows add column request_words text;
comment on column private.chapter_bid_windows.request_words is
  'A one-way hash of the subject, times and status a new round was first sent with under its key (#16752): the same key with other words is refused, also after the round changed. Null without a key and for rounds stored before.';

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
  sent_words text;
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
    -- #16752: what this key was sent with, whatever becomes of the round later.
    sent_words := pg_catalog.md5(pg_catalog.jsonb_build_array(clean_subject,
      extract(epoch from p_opens_at), extract(epoch from p_closes_at), p_status)::text);
    insert into private.chapter_bid_windows (organization_id, chapter_id, subject, opens_at, closes_at, status, posted_at, request_key, request_words)
    select chapter.organization_id, chapter.id, clean_subject, p_opens_at, p_closes_at, p_status,
      case when p_status = 'awarded' then pg_catalog.now() end, sent_key, case when sent_key is not null then sent_words end
    from public.chapters chapter where chapter.id = p_chapter_id
    on conflict (chapter_id, request_key) where request_key is not null do nothing
    returning id into window_id;
    if window_id is null and sent_key is not null then
      -- Sent again after a lost answer (#15968): the round it made the first
      -- time, as it is now. Other words need their own key.
      select * into current_window from private.chapter_bid_windows w
      where w.chapter_id = p_chapter_id and w.request_key = sent_key;
      -- A round stored before this file has no words beside its key: it can only be
      -- compared while nobody has changed it.
      if (current_window.request_words is not null and current_window.request_words <> sent_words)
         or (current_window.request_words is null and current_window.updated_at = current_window.created_at
           and (current_window.subject, current_window.opens_at, current_window.closes_at, current_window.status)
             is distinct from (clean_subject, p_opens_at, p_closes_at, p_status)) then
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

notify pgrst, 'reload schema';
commit;
