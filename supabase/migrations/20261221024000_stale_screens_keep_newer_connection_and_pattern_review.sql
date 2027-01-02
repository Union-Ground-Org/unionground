-- BUG-UNIONGROUND-SETUP-REQUEST-RESETS-AN-APPROVED-CONNECTION-20261223 (#15535)
-- BUG-UNIONGROUND-PATTERN-REVIEW-SAVE-OVERWRITES-UNSEEN-REVIEW-20261223 (#15526, first line)
-- BUG-UNIONGROUND-PULSE-OLD-LAYOUT-SHOWS-EMPTY-PULSE-20261223 (#15500, second line)
--
-- In the first two, a screen that shows older rows could replace something newer.
--
-- 1. public.request_chapter_connection_setup put any stored connection back to
--    configuring and cleared its approval. A request for a connection that is
--    already active now changes nothing and answers with the stored row, whose
--    status 'active' tells the client what to say. Unset, configuring, disabled
--    and error rows are handled as before.
-- 2. public.casework_review_retaliation_pattern replaced whatever review was
--    stored. A second form takes the reviewed_at the person last saw (null when
--    they saw no review) and refuses with PT409 / pattern_review_changed when
--    another review is stored, before anything is written. The save itself, its
--    journal and audit rows and every other refusal stay in the four-argument
--    form, which is not replaced: store builds in use call it. The new argument
--    has no default, so PostgREST always finds one function for either call.
-- 3. public.get_pulse_layout, as 20261221021000 leaves it: an old shared layout
--    that names only cards this hat cannot show left the hat with an empty
--    Pulse, also once a website board or a share had copied it onto the hat's
--    own row. A saved list with no card left for the hat now reads as the
--    standard Pulse. An empty layout a person saved and an explicit reset keep
--    their meaning.
--
-- No table, row, policy or existing grant changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.request_chapter_connection_setup(text,text)', 'bd9559db297c794c3bb745a7d877efd4'),
    ('public.casework_review_retaliation_pattern(uuid,text,text,text)', 'abc8fc053ef741a751c1afb539aff252'),
    ('public.get_pulse_layout(text,text)', 'c21d303173e75698d4218c0352f64e44')
  ) expected(signature, source_md5) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(reviewed.signature) and p.prosecdef)
       is distinct from reviewed.source_md5 then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

CREATE OR REPLACE FUNCTION public.request_chapter_connection_setup(p_capability text, p_provider_label text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare caller uuid := (select auth.uid()); chapter text := private.current_member_chapter(); saved public.chapter_connection_readiness%rowtype;
begin
  if caller is null or chapter is null or not private.member_has_chapter_role(chapter, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_capability not in ('sms','calendar_google','calendar_microsoft','cba','notion','enterprise') then
    raise exception 'unknown capability' using errcode = '22023';
  end if;
  insert into public.chapter_connection_readiness as connection
    (chapter_id, capability, status, provider_label, public_message, requested_by)
  values (chapter, p_capability, 'configuring', pg_catalog.left(pg_catalog.btrim(coalesce(p_provider_label,'')),100),
    'Setup requested. An operator must verify the chapter-owned provider before activation.', caller)
  on conflict (chapter_id, capability) do update
    set status = 'configuring', provider_label = excluded.provider_label,
        public_message = excluded.public_message, requested_by = caller,
        verified_at = null, updated_at = pg_catalog.clock_timestamp()
    -- #15535: an approved connection keeps its approval. The conflict locks the
    -- row first, so this reads the newest status even if it was approved just now.
    where connection.status <> 'active'
  returning * into saved;
  if not found then
    select * into saved from public.chapter_connection_readiness c
    where c.chapter_id = chapter and c.capability = p_capability;
  end if;
  return pg_catalog.to_jsonb(saved);
end;
end;
$function$;

create function public.casework_review_retaliation_pattern(
  p_pattern_id uuid, p_status text, p_disposition text, p_note text, p_expected_reviewed_at timestamptz
)
returns public.casework_retaliation_patterns
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare v_reviewed_at timestamptz;
begin
  perform private.casework_require_mfa();
  -- Only a pattern this person may review is locked or compared. A missing one
  -- and another organization's both fall through to the refusal below (#8795).
  select p.reviewed_at into v_reviewed_at from public.casework_retaliation_patterns p
  where p.id = p_pattern_id
    and ((p.chapter_id is not null and private.member_has_chapter_role(p.chapter_id, array['coordinator','advisor','admin','vp']))
      or private.has_organization_role(p.organization_id, array['coordinator','advisor','admin','vp']))
  for update;
  if found and v_reviewed_at is distinct from p_expected_reviewed_at then
    raise exception 'someone else has changed this since' using errcode = 'PT409', detail = 'pattern_review_changed';
  end if;
  return public.casework_review_retaliation_pattern(p_pattern_id, p_status, p_disposition, p_note);
end;
end;
$function$;
revoke all on function public.casework_review_retaliation_pattern(uuid,text,text,text,timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.casework_review_retaliation_pattern(uuid,text,text,text,timestamptz) to authenticated;
comment on function public.casework_review_retaliation_pattern(uuid,text,text,text,timestamptz) is
  'Saves a pattern review only while the stored reviewed_at is the one the caller last saw; otherwise PT409 pattern_review_changed (#15526).';

create or replace function public.get_pulse_layout(p_chapter_id text,p_hat text default 'member')
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare org uuid; keys text[]; stored jsonb; cards jsonb; customized boolean; shared boolean;
begin
  perform private.lock_case_graph_read();
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  keys := private.pulse_layout_options(p_chapter_id,p_hat);
  select l.entries into stored from private.pulse_layouts l
    where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id
      and p_hat <> 'regional_rep' and l.hat in (p_hat,'legacy')
    order by (l.hat = p_hat) desc limit 1;
  select coalesce(pg_catalog.jsonb_agg(e.value order by e.ordinality),'[]'::jsonb) into cards
    from pg_catalog.jsonb_array_elements(coalesce(stored,'[]'::jsonb)) with ordinality e(value,ordinality)
    where (e.value->>'key') = any(keys);
  -- #15500: a saved list with no card left for this hat reads as the standard
  -- Pulse, whichever row holds it: a website board or a share copies the old
  -- layout onto the hat's own row. An empty list is the person's choice.
  customized := stored is not null and (stored = '[]'::jsonb or cards <> '[]'::jsonb);
  -- #14614 (owner pick 1A): whether this hat's layouts are shared with the chapter.
  shared := p_hat <> 'regional_rep' and exists (select 1 from private.pulse_layouts l
    where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id
      and l.hat = p_hat and l.share_id is not null);
  return pg_catalog.jsonb_build_object('customized',customized,'shared',shared,
    'entries',cards,'options',pg_catalog.to_jsonb(keys));
end;
$function$;

notify pgrst, 'reload schema';
commit;
