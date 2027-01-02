-- Rollback for supabase/migrations/20261221024000_stale_screens_keep_newer_connection_and_pattern_review.sql (#15535, #15526, #15500).
-- Run it before the rollback of 20261221021000, which checks the Pulse reader restored here.
-- Withdraw any client that sends p_expected_reviewed_at first: its call finds no
-- function after this. It restores the exact earlier setup function, so a repeat
-- request can reset an approved connection again, and the Pulse reader exactly
-- as 20261221021000 wrote it. No row is touched.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.request_chapter_connection_setup(text,text)', 'f1254394f1f79a76c3e1336076ade922'),
    ('public.casework_review_retaliation_pattern(uuid,text,text,text,timestamptz)', '090568469c5979762258255033ead72d'),
    ('public.get_pulse_layout(text,text)', 'e24aadd256583a4fafc385f38e3d6c6c')
  ) expected(signature, source_md5) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(reviewed.signature) and p.prosecdef)
       is distinct from reviewed.source_md5 then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

drop function public.casework_review_retaliation_pattern(uuid,text,text,text,timestamptz) restrict;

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
  insert into public.chapter_connection_readiness
    (chapter_id, capability, status, provider_label, public_message, requested_by)
  values (chapter, p_capability, 'configuring', pg_catalog.left(pg_catalog.btrim(coalesce(p_provider_label,'')),100),
    'Setup requested. An operator must verify the chapter-owned provider before activation.', caller)
  on conflict (chapter_id, capability) do update
    set status = 'configuring', provider_label = excluded.provider_label,
        public_message = excluded.public_message, requested_by = caller,
        verified_at = null, updated_at = pg_catalog.clock_timestamp()
  returning * into saved;
  return pg_catalog.to_jsonb(saved);
end;
end;
$function$;

create or replace function public.get_pulse_layout(p_chapter_id text,p_hat text default 'member')
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare org uuid; keys text[]; entries jsonb; customized boolean; shared boolean;
begin
  perform private.lock_case_graph_read();
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  keys := private.pulse_layout_options(p_chapter_id,p_hat);
  select l.entries into entries from private.pulse_layouts l
    where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id
      and p_hat <> 'regional_rep' and l.hat in (p_hat,'legacy')
    order by (l.hat = p_hat) desc limit 1;
  customized := entries is not null;
  -- #14614 (owner pick 1A): whether this hat's layouts are shared with the chapter.
  shared := p_hat <> 'regional_rep' and exists (select 1 from private.pulse_layouts l
    where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id
      and l.hat = p_hat and l.share_id is not null);
  return pg_catalog.jsonb_build_object('customized',customized,'shared',shared,
    'entries',coalesce((select pg_catalog.jsonb_agg(e.value order by e.ordinality)
      from pg_catalog.jsonb_array_elements(coalesce(entries,'[]'::jsonb)) with ordinality e(value,ordinality)
      where (e.value->>'key') = any(keys)),'[]'::jsonb),
    'options',pg_catalog.to_jsonb(keys));
end;
$function$;

notify pgrst, 'reload schema';
commit;
