-- REQ-UNIONGROUND-MULTI-PICK-AUTHORING-BEHIND-SERVER-GUARD-20261202 (#11547)
--
-- A ballot can let each voter choose up to max_selections options
-- (20261201072353, #9504), cast through public.submit_ballot_choices. The
-- single-choice public.submit_ballot_vote never read that limit: an older
-- installed phone app shows one radio, sends one option through it, and gets
-- the final receipt, so the voter loses the other choices for good. This
-- restates Main's installed submit_ballot_vote with one edit: a ballot whose
-- max_selections is above one is refused (22023) before any receipt or choice
-- is written. One-choice ballots cast exactly as before; every eligibility,
-- two-step, finality and secrecy check is unchanged, and CREATE OR REPLACE
-- keeps the grants. Current web and phone clients send every vote on such a
-- ballot through submit_ballot_choices. The editors keep offering one choice
-- per voter until a follow-up turns MULTI_PICK_BALLOT_AUTHORING_OPEN on, after
-- this migration is verified on Production (a web deploy precedes the apply).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

do $c683_11547_predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.submit_ballot_vote(text,text)'::regprocedure)
    is distinct from '851f3aabfbf204b8ceee9463c7d0bb14' then
    raise exception 'unreviewed predecessor body: public.submit_ballot_vote(text,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.submit_ballot_vote(text,text)'::regprocedure)) is distinct from '1b8b53dd5ab8fe42411199829a4842e2' then
    raise exception 'unreviewed predecessor: public.submit_ballot_vote(text,text)' using errcode = '55000';
  end if;
end;
$c683_11547_predecessor$;

CREATE OR REPLACE FUNCTION public.submit_ballot_vote(p_ballot_id text, p_option_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  ballot record;
  akey text;
  awarded integer;
  logged boolean;
  code text;
begin
  if caller is null or not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  select b.id, b.active, b.closes_at, b.max_selections into ballot
  from public.member_ballots b
  where b.id = p_ballot_id and b.campaign_state = 'open'
    and private.can_read_vote_campaign(b.organization_id, b.chapter_id);
  if not found then raise exception 'ballot not found' using errcode = '22023'; end if;
  if not ballot.active or ballot.closes_at <= now() then raise exception 'this ballot is closed' using errcode = '22023'; end if;
  -- #11547: a ballot that lets each voter choose several options is cast only
  -- through submit_ballot_choices, so a client that offers one choice (an
  -- older installed phone app) cannot finalize a single pick on it.
  if ballot.max_selections > 1 then
    raise exception 'this ballot allows several choices; update the app or vote on the web' using errcode = '22023';
  end if;
  if not exists (select 1 from public.member_ballot_options o where o.id = p_option_id and o.ballot_id = p_ballot_id) then
    raise exception 'invalid option for this ballot' using errcode = '22023';
  end if;
  code := private.issue_ballot_receipt(p_ballot_id, caller);
  if code is null then raise exception 'your vote is already recorded' using errcode = '22023'; end if;
  insert into public.member_ballot_choices (ballot_id, option_id, stress_run_id)
  values (p_ballot_id, p_option_id,
    (select l.run_id from private.member_stress_ledger l where l.user_id = caller limit 1));
  akey := 'vote-' || p_ballot_id;
  insert into public.member_action_log (user_id, action_key, action_kind)
  values (caller, akey, 'vote') on conflict (user_id, action_key) do nothing returning true into logged;
  if coalesce(logged, false) then select e.points into awarded from public.member_point_events e where e.user_id = caller and e.action_key = akey; end if;
  return pg_catalog.jsonb_build_object('receiptCode', code, 'awardedPoints', coalesce(awarded, 0));
end;
end;
$function$;

commit;
