-- This edition only. Five functions write a sentence a person reads, and
-- private.role_name gives the role names that go into a notice. They
-- now say what the website says: committee member, campaign lead, campaign
-- chair, campaign and issue. Only those words change; private.role_name also
-- names the Organizer role. Every other line is the text it replaces.
-- 'Chapter steward' in private.dispatch_due_member_messaging stays: the apps
-- know a conversation by it. So do the titles of automation tasks: a table
-- constraint and the task trigger compare them word for word.
-- Rollback: supabase/rollback/20261221067270_notice_sentences_in_this_editions_words.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
declare
  pin record;
begin
  for pin in select * from (values
    ('public.approve_form(uuid,text,jsonb)', '7bb7720d673554899993be5fb693e18d'),
    ('public.return_form(uuid,text)', '56e3c78fe28527c2f194400bf6a61b0a'),
    ('private.mi1_w2_resolve_handoff(uuid,text)', '8b732b2eb68021bf1d481c577d49da9e'),
    ('private.dispatch_due_member_messaging(integer)', '8519f31dddb29917a7fb2d351d42f51f'),
    ('private.produce_channel_post_alerts(uuid)', '10b34b1d3a8dd7c7b39f5997b17e2ae0'),
    ('private.role_name(text,text)', '4c87a40237324b9b85c1c6ba43900839')
  ) as installed(signature, digest) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(pin.signature))) is distinct from pin.digest then
      raise exception 'unreviewed predecessor: %', pin.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

CREATE OR REPLACE FUNCTION public.approve_form(p_form_id uuid, p_note text DEFAULT NULL::text, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  clean_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  rec record;
  signature record;
  current_digest text;
  approved_time timestamptz := now();
  frozen_digest text;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if clean_note is not null and (pg_catalog.char_length(clean_note) > 4000
      or pg_catalog.regexp_replace(clean_note,
        '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]') then
    raise exception 'note is invalid' using errcode = '22023';
  end if;
  perform private.lock_member_form(p_form_id);
  select f.id, f.user_id, f.status, f.template_key, f.template_version,
         f.answers, f.encrypted_content,
         coalesce(p.language, 'en') as lang into rec
    from (select scope_form.* from public.member_forms scope_form where private.member_form_scope_and_identity_allowed(scope_form)) f left join public.member_profiles p on p.id = f.user_id
    where f.id = p_form_id for update of f;
  if not found or rec.status not in ('submitted', 'in_review') or rec.user_id = caller
     or not private.steward_reads_form(rec.id) then
    raise exception 'form not found, not reviewable, or your own' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id and deletion_requested_at is not null) then
    raise exception 'form has a pending attachment deletion' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id and confirmed_at is null) then
    raise exception 'form has an unfinished attachment' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files ff
             where ff.form_id = p_form_id and ff.deletion_requested_at is null and ff.archived_at is null
               and not private.private_upload_is_current(ff.bucket_id, ff.object_name)) then
    raise exception 'form has an attachment without a current inspection' using errcode = '22023';
  end if;
  -- What the steward reviewed (#8707): the answers (ordinary) or the stored
  -- version (sealed), the confirmed attachments and the accepted co-signers
  -- the review showed, compared under the form lock before anything is
  -- approved, so a return and resubmission or a co-signer change after the
  -- steward's read is never approved unseen.
  if p_expected is not null then
    if pg_catalog.jsonb_typeof(p_expected) <> 'object'
       or (private.form_template_is_sealed(rec.template_key) and not (p_expected ? 'dataVersion'))
       or (not private.form_template_is_sealed(rec.template_key) and not (p_expected ? 'answers'))
       or pg_catalog.jsonb_typeof(p_expected->'attachmentIds') is distinct from 'array'
       or pg_catalog.jsonb_typeof(p_expected->'cosignerIds') is distinct from 'array' then
      raise exception 'expected review must name the reviewed answers, attachments and co-signers' using errcode = '22023';
    end if;
    if (private.form_template_is_sealed(rec.template_key)
          and (p_expected->>'dataVersion') is distinct from (rec.encrypted_content #>> '{answers,dataVersion}'))
       or (not private.form_template_is_sealed(rec.template_key)
          and (p_expected->'answers') is distinct from rec.answers)
       or ((
          select coalesce(pg_catalog.array_agg(distinct ff.id::text order by ff.id::text), '{}'::text[])
            from public.member_form_files ff
            where ff.form_id = p_form_id and ff.confirmed_at is not null and ff.archived_at is null
        ) is distinct from (
          select coalesce(pg_catalog.array_agg(distinct pg_catalog.lower(seen.id) order by pg_catalog.lower(seen.id)), '{}'::text[])
            from pg_catalog.jsonb_array_elements_text(p_expected->'attachmentIds') seen(id)
        ))
       or ((
          select coalesce(pg_catalog.array_agg(distinct c.id::text order by c.id::text), '{}'::text[])
            from public.member_form_cosigners c
            where c.form_id = p_form_id and c.status = 'accepted'
        ) is distinct from (
          select coalesce(pg_catalog.array_agg(distinct pg_catalog.lower(seen.id) order by pg_catalog.lower(seen.id)), '{}'::text[])
            from pg_catalog.jsonb_array_elements_text(p_expected->'cosignerIds') seen(id)
        )) then
      raise exception 'form changed since review' using errcode = 'PT409',
        detail = 'form_changed_since_review';
    end if;
  end if;
  current_digest := private.form_content_digest(p_form_id);
  select content_digest, signature_digest, strokes into signature
    from private.member_form_signatures
    where form_id = p_form_id and signer_kind = 'filer' and signer_user_id = rec.user_id;
  if signature.signature_digest is null
     or signature.content_digest <> current_digest
     or signature.signature_digest <> private.form_signature_digest(
       current_digest, rec.user_id, signature.strokes) then
    -- Only a signed-statement template needs it; any other is approved as
    -- unsigned, so no stale signature enters the approved artifact.
    if private.form_template_requires_signature(rec.template_key) then
      raise exception 'form does not have a current filer signature' using errcode = '22023';
    end if;
    signature.signature_digest := null;
  end if;
  if exists (
    select 1 from public.member_form_cosigners c
    where c.form_id = p_form_id and c.status = 'accepted'
      and (c.signature_digest is null or not exists (
        select 1 from private.member_form_signatures s
        where s.cosigner_id = c.id and s.signer_kind = 'cosigner'
          and s.content_digest = current_digest
          and s.signature_digest = c.signature_digest
          and s.signature_digest = private.form_signature_digest(
            current_digest, c.id, s.strokes)
      ))
  ) then
    raise exception 'form has an invalid co-signature' using errcode = '22023';
  end if;
  frozen_digest := private.form_artifact_digest(
    p_form_id, current_digest, signature.signature_digest,
    clean_note, caller, approved_time);
  update public.member_forms set
    status = 'approved', review_note = clean_note, reviewed_by = caller,
    reviewed_at = approved_time, content_digest = current_digest,
    artifact_digest = frozen_digest, artifact_approved_at = approved_time,
    artifact_approved_by = caller, updated_at = approved_time
  where id = p_form_id and private.member_form_case_readable(p_form_id);
  if rec.lang = 'es' then
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Formulario aprobado',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang)
        || ' — revisado y aprobado por tu miembro del comité. Ya puedes descargar tu copia oficial de Union Ground.'
        || case when clean_note is not null then ' Abre Formularios para leer la nota de tu miembro del comité.' else '' end, 'forms');
  else
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Form approved',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang)
        || ' — reviewed and approved by your committee member. Your Union Ground official filing copy is ready to download.'
        || case when clean_note is not null then ' Open Forms to read your committee member''s note.' else '' end, 'forms');
  end if;
  return pg_catalog.jsonb_build_object(
    'formId', p_form_id, 'status', 'approved',
    'artifactDigest', frozen_digest, 'approvedAt', approved_time);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.return_form(p_form_id uuid, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  clean_note text := pg_catalog.btrim(coalesce(p_note, ''));
  rec record;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if clean_note = '' or pg_catalog.char_length(clean_note) > 4000 then
    raise exception 'return note must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  if pg_catalog.regexp_replace(clean_note, '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]' then
    raise exception 'note contains unsupported control characters' using errcode = '22023';
  end if;

  select f.id, f.user_id, f.status, f.template_key, f.template_version, coalesce(p.language, 'en') as lang into rec
    from (select scope_form.* from public.member_forms scope_form where private.member_form_scope_and_identity_allowed(scope_form)) f
    left join public.member_profiles p on p.id = f.user_id
    where f.id = p_form_id for update of f;
  if not found or rec.status not in ('submitted', 'in_review') or rec.user_id = caller
     or not private.steward_reads_form(rec.id) then
    raise exception 'form not found, not reviewable, or your own' using errcode = '22023';
  end if;

  -- the one-active-per-template partial index covers draft+returned: if the
  -- member started a NEW draft of this template after submitting this row,
  -- flipping it to returned would collide. Surface a clean error instead of a
  -- unique_violation 500 — the steward can approve, or the member finishes
  -- the newer draft first.
  begin
    update public.member_forms
      set status = 'returned', review_note = clean_note, reviewed_by = caller, reviewed_at = now(), updated_at = now()
      where id = p_form_id and private.member_form_case_readable(p_form_id);
  exception when unique_violation then
    raise exception 'member already has an active draft of this template; approve instead or ask them to finish it' using errcode = '23505';
  end;

  if rec.lang = 'es' then
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Formulario devuelto',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang) || ' — devuelto por tu miembro del comité para cambios. Abre Formularios para leer su nota.', 'forms');
  else
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Form returned',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang) || ' — returned by your committee member for changes. Open Forms to read the note.', 'forms');
  end if;

  return pg_catalog.jsonb_build_object('formId', p_form_id, 'status', 'returned');
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.mi1_w2_resolve_handoff(p_handoff_id uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  handoff public.member_handoffs%rowtype;
  actor uuid := (select auth.uid());
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  -- A missing handoff and one the caller may not see get the same refusal,
  -- and no lock is taken on a handoff the caller may not see (#8914): read
  -- and check without a lock, then lock and check again.
  select * into handoff from public.member_handoffs where id = p_handoff_id;
  if not found
     or handoff.organization_id is distinct from org
     or not private.mi1_w2_handoff_visible(org, handoff) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select * into handoff from public.member_handoffs where id = p_handoff_id for update;
  if not found
     or handoff.organization_id is distinct from org
     or not private.mi1_w2_handoff_visible(org, handoff) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_action in ('acknowledged', 'declined') and handoff.to_steward_id is distinct from actor then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_action = 'cancelled'
     and handoff.initiated_by is distinct from actor
     and not private.mi1_w2_handoff_can_oversee(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if handoff.status = p_action then
    return pg_catalog.jsonb_build_object('id', handoff.id, 'status', handoff.status, 'kind', 'reuse');
  end if;
  if handoff.status <> 'pending' then
    raise exception 'This handoff is no longer pending.' using errcode = 'P0001';
  end if;
  -- #15783: a receiver whose Steward role, chapter or account ended while the
  -- handoff waited no longer takes the member over, and taking a member over
  -- needs the second factor staff need. Declining gives nothing and stays open.
  if p_action = 'acknowledged' and (
    not exists (
      select 1 from private.member_handoff_stewards(org, handoff.chapter_id) receiver
      where receiver.steward_id = actor
    )
    or (private.staff_mfa_required(org) and not private.has_second_factor(actor))
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  update public.member_handoffs
  set status = p_action,
      acknowledged_at = case when p_action = 'acknowledged' then pg_catalog.now() else null end,
      resolved_at = pg_catalog.now()
  where id = handoff.id;
  if p_action = 'acknowledged' then
    insert into public.member_steward_relationships (
      organization_id, chapter_id, member_user_id, steward_user_id
    ) values (
      org, handoff.chapter_id, handoff.member_user_id, handoff.to_steward_id
    )
    on conflict (organization_id, chapter_id, member_user_id) do update
      set steward_user_id = excluded.steward_user_id,
          updated_at = pg_catalog.now();
  end if;
  -- The locked pending -> acknowledged transition owns the notice. A reuse
  -- returned above, and a failed insert rolls back the relationship as well.
  -- Recipient and scope come from the authorized handoff, never the browser.
  if p_action = 'acknowledged' then
    insert into public.member_notifications
      (user_id, title, body, kind, copy_key, source_chapter_id, organization_id)
    -- The copy catalogue requires a body. This single-line event instead
    -- writes its fixed localized title here, without inventing a second line.
    select handoff.member_user_id,
           case when recipient.language = 'es' then 'Cambió tu miembro del comité' else 'Your committee member changed' end,
           '', 'general', 'member_support.steward_changed',
           handoff.chapter_id, handoff.organization_id
    from public.member_profiles recipient
    where recipient.id = handoff.member_user_id;
  end if;
  perform private.mi1_w2_write_audit(org, 'member_handoff_' || p_action, pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', handoff.chapter_id,
    'userId', handoff.member_user_id, 'status', p_action,
    'handoffId', handoff.id, 'fromStewardId', handoff.from_steward_id,
    'toStewardId', handoff.to_steward_id
  ));
  -- #15783: whoever waited for this answer learns of it.
  perform private.notify_member_handoff(handoff.id);
  return pg_catalog.jsonb_build_object('id', handoff.id, 'status', p_action, 'kind', p_action);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.dispatch_due_member_messaging(p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  job record;
  reminder record;
  sender_name text;
  new_message_id uuid;
  sent_count integer := 0;
  reminder_count integer := 0;
  failed_count integer := 0;
begin
  perform private.lock_message_lifecycle();
  if p_limit not between 1 and 500 then raise exception 'invalid dispatch limit' using errcode = '22023'; end if;

  for job in
    select scheduled.* from public.member_scheduled_messages scheduled
    where scheduled.status = 'pending' and scheduled.scheduled_for <= now()
    order by scheduled.scheduled_for, scheduled.id
    limit p_limit
    for update skip locked
  loop
    if not private.can_actor_send_private_message(job.actor_id, job.conversation_id, job.sender_kind)
       or not exists (select 1 from public.member_profiles recipient where recipient.id = job.recipient_id)
       or not exists (
         select 1 from public.member_conversations conversation
         where conversation.id = job.conversation_id and conversation.user_id = job.recipient_id
       ) then
      update public.member_scheduled_messages
      set status = 'failed', failure_reason = 'authorization-revoked',
          dispatched_at = now(), attempts = attempts + 1
      where id = job.id;
      failed_count := failed_count + 1;
      continue;
    end if;
    -- A member's scheduled message into a Chapter steward conversation that
    -- nobody could read fails instead of being stored as sent.
    if job.sender_kind = 'member'
       and exists (
         select 1 from public.member_conversations conversation
         where conversation.id = job.conversation_id and conversation.steward_user_id is null
       )
       and not private.conversation_steward_reader_exists(job.conversation_id) then
      update public.member_scheduled_messages
      set status = 'failed', failure_reason = 'authorization-revoked',
          dispatched_at = now(), attempts = attempts + 1
      where id = job.id;
      -- The inbox lists only pending schedules, so tell the member it was not sent.
      -- #16077: use the same item scope as the Steward check, even after a chapter switch.
      perform pg_catalog.set_config('private.notice_organization', coalesce((
        select private.item_union(c.user_id, c.organization_id, c.created_at)::text
        from public.member_conversations c where c.id = job.conversation_id
      ), ''), true);
      insert into public.member_notifications(user_id, title, body, kind)
      values (job.actor_id, 'Scheduled message not sent',
        'Your campaign has no committee member assigned yet, so a message you scheduled was not sent. To reach someone now, contact your campaign''s officers, such as the campaign chair or an Admin.',
        'messages');
      perform pg_catalog.set_config('private.notice_organization', '', true);
      failed_count := failed_count + 1;
      continue;
    end if;
    begin
      if job.sender_kind = 'member' then
        select coalesce(nullif(pg_catalog.btrim(profile.full_name), ''), 'Member') into sender_name
        from public.member_profiles profile where profile.id = job.actor_id;
      else
        sender_name := 'Chapter steward';
      end if;
      insert into public.member_messages(
        conversation_id, user_id, sender_kind, sender_name, body, scheduled_message_id)
      values (
        job.conversation_id, job.recipient_id, job.sender_kind, sender_name, job.body, job.id)
      on conflict (scheduled_message_id) do nothing
      returning id into new_message_id;
      if new_message_id is null then
        select id into new_message_id from public.member_messages where scheduled_message_id = job.id;
      end if;
      if job.sender_kind = 'member' then
        insert into public.member_action_log(user_id, action_key, action_kind)
        values (job.actor_id, 'message-' || new_message_id::text, 'message')
        on conflict (user_id, action_key) do nothing;
      end if;
      update public.member_conversations set updated_at = now() where id = job.conversation_id;
      update public.member_scheduled_messages
      set status = 'sent', sent_message_id = new_message_id, failure_reason = null,
          dispatched_at = now(), attempts = attempts + 1
      where id = job.id;
      sent_count := sent_count + 1;
    exception when others then
      update public.member_scheduled_messages
      set status = 'failed', failure_reason = 'dispatch-error',
          dispatched_at = now(), attempts = attempts + 1
      where id = job.id;
      failed_count := failed_count + 1;
    end;
  end loop;

  for reminder in
    select pending.* from public.member_message_reminders pending
    where pending.status = 'pending' and pending.remind_at <= now()
    order by pending.remind_at, pending.id
    limit p_limit
    for update skip locked
  loop
    if not private.can_read_message_source(reminder.owner_id, reminder.source_kind,
      reminder.private_message_id, reminder.channel_post_id, reminder.task_message_id) then
      update public.member_message_reminders
      set status = 'failed', delivered_at = now() where id = reminder.id;
      failed_count := failed_count + 1;
      continue;
    end if;
    insert into public.member_notifications(user_id, title, body, kind, message_reminder_id)
    values (reminder.owner_id, 'Message reminder', 'Open Messages to review your reminder.', 'general', reminder.id)
    on conflict (message_reminder_id) do nothing;
    update public.member_message_reminders
    set status = 'delivered', delivered_at = now() where id = reminder.id;
    reminder_count := reminder_count + 1;
  end loop;

  return pg_catalog.jsonb_build_object(
    'sent', sent_count, 'reminders', reminder_count, 'failed', failed_count);
end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.produce_channel_post_alerts(p_post_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  post record;
  mentions_on boolean;
  here_on boolean;
  keywords_on boolean;
  levels_on boolean;
  here_live boolean;
  author_label text;
  candidate record;
  delivered integer;
  regional_id uuid;
  regional_title text;
  regional_body text;
  regional_key text;
  hidden_from uuid[];
  notice_id uuid;
  nameless_title text;
begin
  -- Notices are case-graph writes (member_notifications): enter the gate
  -- before the first row read, as every graph writer does.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  here_live := false;
  delivered := 0;
  select p.id, p.thread_id, p.author_id, p.body, p.body_es, p.mentioned_user_ids, p.created_at, p.author_name,
         t.space_id, s.chapter_id, c.organization_id,
         p.regional_notice_user_ids, s.visibility as space_visibility, s.name as space_name, s.name_es as space_name_es
    into post
  from public.chapter_thread_posts p
  join public.chapter_threads t on t.id = p.thread_id
  join public.chapter_spaces s on s.id = t.space_id and s.archived_at is null
  join public.chapters c on c.id = s.chapter_id
  where p.id = p_post_id and p.deleted_at is null;
  if post.id is null or post.organization_id is null then
    return 0;
  end if;

  -- #15989: whoever blocked the author gets no notice of any kind, unless the
  -- post is official (private.channel_post_hidden_for).
  hidden_from := private.channel_post_hidden_from(post.id);

  mentions_on := private.organization_feature_enabled(post.organization_id, 'features.messaging.mentions');
  here_on := private.organization_feature_enabled(post.organization_id, 'features.messaging.here_mentions');
  keywords_on := private.organization_feature_enabled(post.organization_id, 'features.messaging.keyword_alerts');
  levels_on := private.organization_feature_enabled(post.organization_id, 'features.messaging.channel_notification_levels');

  -- @here: the message always posts; only the ping is rate-limited. One per
  -- author per channel per ten minutes; six per hour and twenty per day per
  -- author across the organization (old here-dispatch.ts cooldown + Patch2DA).
  -- A post's Spanish version counts like its original (body_es,
  -- REQ-UNIONGROUND-SPANISH-SPACES-AND-POSTS-20261030), for the ping and for
  -- the earlier pings that rate-limit it.
  if here_on and (private.channel_body_has_here(post.body) or private.channel_body_has_here(post.body_es)) then
    here_live := not exists (
      select 1 from public.chapter_thread_posts earlier
      join public.chapter_threads et on et.id = earlier.thread_id
      where earlier.author_id = post.author_id and earlier.id <> post.id
        and et.space_id = post.space_id
        and earlier.created_at >= post.created_at - interval '10 minutes'
        and earlier.created_at <= post.created_at
        and ((earlier.body ilike '%@here%' and private.channel_body_has_here(earlier.body))
          or (earlier.body_es ilike '%@here%' and private.channel_body_has_here(earlier.body_es)))
    );
    if here_live then
      here_live := (
        select pg_catalog.count(*) filter (where earlier.created_at >= post.created_at - interval '1 hour') < 6
          and pg_catalog.count(*) < 20
        from public.chapter_thread_posts earlier
        join public.chapter_threads et on et.id = earlier.thread_id
        join public.chapter_spaces es on es.id = et.space_id
        join public.chapters ec on ec.id = es.chapter_id and ec.organization_id = post.organization_id
        where earlier.author_id = post.author_id and earlier.id <> post.id
          and earlier.created_at >= post.created_at - interval '24 hours'
          and earlier.created_at <= post.created_at
          and ((earlier.body ilike '%@here%' and private.channel_body_has_here(earlier.body))
            or (earlier.body_es ilike '%@here%' and private.channel_body_has_here(earlier.body_es)))
      );
    end if;
  end if;

  author_label := coalesce(nullif(pg_catalog.btrim(post.author_name), ''), 'A campaign worker');

  for candidate in
    with reasons(user_id, reason, priority) as (
      select m.id, 'mention'::text, 1
      from pg_catalog.unnest(case when mentions_on then post.mentioned_user_ids else '{}'::uuid[] end) m(id)
      union all
      select online.user_id, 'here', 2
      from (
        select presence.user_id
        from public.member_presence presence
        where here_live
          and presence.organization_id = post.organization_id
          and presence.status = 'online'
          and presence.last_seen_at >= pg_catalog.now() - interval '5 minutes'
          and presence.user_id <> post.author_id
          and private.channel_member_can_read_space(presence.user_id, post.space_id)
        order by presence.last_seen_at desc, presence.user_id
        limit 200
      ) online
      union all
      select s.user_id, 'keyword', 3
      from public.chapter_space_notification_settings s
      where keywords_on
        and s.organization_id = post.organization_id and s.space_id = post.space_id
        and pg_catalog.cardinality(s.keywords) > 0
        and (private.channel_keywords_match(post.body, s.keywords)
          or (post.body_es is not null and private.channel_keywords_match(post.body_es, s.keywords)))
      union all
      select s.user_id, 'post', 4
      from public.chapter_space_notification_settings s
      where levels_on
        and s.organization_id = post.organization_id and s.space_id = post.space_id
        and s.notification_level = 'all'
    )
    select distinct on (r.user_id) r.user_id, r.reason
    from reasons r
    where r.user_id is not null and r.user_id <> post.author_id
      and r.user_id <> all (hidden_from)
    order by r.user_id, r.priority
    limit 1000
  loop
    continue when not private.channel_member_can_read_space(candidate.user_id, post.space_id);
    continue when private.channel_alert_decision(post.organization_id, post.space_id, candidate.user_id, candidate.reason) <> 'deliver';
    insert into public.member_notifications
      (user_id, title, body, kind, copy_key, organization_id, source_chapter_id, notice_channel_thread_id)
    select candidate.user_id,
      pg_catalog.replace(copy.title, '{name}', author_label),
      pg_catalog.replace(copy.body, '{name}', author_label),
      'messages', copy.key, post.organization_id, post.chapter_id, post.thread_id
    from private.notification_copy copy
    left join public.member_profiles profile on profile.id = candidate.user_id
    where copy.key = 'channel.' || candidate.reason
      and copy.lang in (coalesce(profile.language, 'en'), 'en')
    order by (copy.lang = coalesce(profile.language, 'en')) desc
    limit 1
    returning id into notice_id;
    if notice_id is null then
      raise exception 'unknown notification copy key: channel.%', candidate.reason;
    end if;
    -- #15601: a keyword alert names nobody.
    insert into private.member_notification_named_accounts (notification_id, account_id, title, body)
    select notice_id, post.author_id,
      pg_catalog.replace(copy.title, '{name}', private.deleted_account_label(copy.lang)),
      pg_catalog.replace(copy.body, '{name}', private.deleted_account_label(copy.lang))
    from private.notification_copy copy
    left join public.member_profiles profile on profile.id = candidate.user_id
    where copy.key = 'channel.' || candidate.reason
      and copy.lang in (coalesce(profile.language, 'en'), 'en')
      and pg_catalog.strpos(copy.title || copy.body, '{name}') > 0
    order by (copy.lang = coalesce(profile.language, 'en')) desc
    limit 1;
    delivered := delivered + 1;
  end loop;

  -- #14987: a covered Regional rep mentioned in a
  -- whole-chapter channel gets a name-only notice: the author's name and the
  -- channel's name, never the post's words, and no channel target, so it
  -- opens nothing. Coverage is checked again now; the rep's mention settings
  -- and the notice preferences and limits of every notice still apply; and
  -- one author reaches one rep about one channel at most once in ten minutes.
  if mentions_on and post.space_visibility = 'chapter' then
    for regional_id in
      select distinct r.id from pg_catalog.unnest(coalesce(post.regional_notice_user_ids, '{}'::uuid[])) r(id)
      where r.id is not null and r.id <> post.author_id
        and r.id <> all (hidden_from)
      order by r.id
      limit 20
    loop
      continue when private.channel_member_can_read_space(regional_id, post.space_id);
      continue when not private.regional_rep_covers_chapter(regional_id, post.organization_id, post.chapter_id);
      continue when private.channel_alert_decision(post.organization_id, post.space_id, regional_id, 'mention') <> 'deliver';
      regional_key := null;
      select pg_catalog.replace(pg_catalog.replace(copy.title, '{name}', author_label), '{channel}',
          case when copy.lang = 'es' then coalesce(nullif(pg_catalog.btrim(post.space_name_es), ''), post.space_name)
            else post.space_name end),
        copy.body, copy.key,
        pg_catalog.replace(pg_catalog.replace(copy.title, '{name}', private.deleted_account_label(copy.lang)), '{channel}',
          case when copy.lang = 'es' then coalesce(nullif(pg_catalog.btrim(post.space_name_es), ''), post.space_name)
            else post.space_name end)
        into regional_title, regional_body, regional_key, nameless_title
      from private.notification_copy copy
      left join public.member_profiles profile on profile.id = regional_id
      where copy.key = 'channel.regional_mention'
        and copy.lang in (coalesce(profile.language, 'en'), 'en')
      order by (copy.lang = coalesce(profile.language, 'en')) desc
      limit 1;
      if regional_key is null then
        raise exception 'unknown notification copy key: channel.regional_mention';
      end if;
      -- #15112: one notice per author, rep and channel in ten minutes, by id:
      -- an earlier post by the same author in the same channel that kept this
      -- rep for a name-only notice. Same-named authors or channels do not share
      -- it, and a rename does not reset it.
      continue when exists (
        select 1 from public.chapter_thread_posts earlier
        join public.chapter_threads earlier_thread on earlier_thread.id = earlier.thread_id
        where earlier_thread.space_id = post.space_id
          and earlier.author_id = post.author_id
          and earlier.id <> post.id
          and regional_id = any(earlier.regional_notice_user_ids)
          and earlier.created_at >= post.created_at - interval '10 minutes'
          and earlier.created_at <= post.created_at);
      insert into public.member_notifications
        (user_id, title, body, kind, copy_key, organization_id, source_chapter_id)
      values (regional_id, regional_title, regional_body, 'messages', regional_key, post.organization_id, post.chapter_id)
      returning id into notice_id;
      insert into private.member_notification_named_accounts (notification_id, account_id, title, body)
      values (notice_id, post.author_id, nameless_title, regional_body);
      delivered := delivered + 1;
    end loop;
  end if;
  return delivered;
end;
$function$;

CREATE OR REPLACE FUNCTION private.role_name(p_role text, p_lang text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  -- The names of standards 2.3, as the website's access.role labels.
  select case p_role
    when 'steward' then case when p_lang = 'es' then 'Miembro del comité' else 'Committee member' end
    when 'coordinator' then case when p_lang = 'es' then 'Líder de campaña' else 'Campaign lead' end
    when 'regional_rep' then case when p_lang = 'es' then 'Representante regional' else 'Regional rep' end
    when 'advisor' then case when p_lang = 'es' then 'Asesor/a' else 'Advisor' end
    when 'admin' then case when p_lang = 'es' then 'Administrador/a' else 'Admin' end
    when 'vp' then case when p_lang = 'es' then 'Presidencia de campaña' else 'Campaign chair' end
    when 'secretary' then case when p_lang = 'es' then 'Secretario/a' else 'Secretary' end
    when 'records' then case when p_lang = 'es' then 'Solo registros' else 'Records only' end
    when 'treasurer' then case when p_lang = 'es' then 'Tesorero/a' else 'Treasurer' end
    when 'organizer' then case when p_lang = 'es' then 'Organizador/a' else 'Organizer' end
    when 'roster' then case when p_lang = 'es' then 'Encargado/a de la lista' else 'Roster officer' end
    else p_role end;
$function$;

-- A function the account deletion review knows keeps its entry, with the new text.
update private.account_lifecycle_trigger_review r
set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where p.oid = any (array[
    'public.approve_form(uuid,text,jsonb)',
    'public.return_form(uuid,text)',
    'private.mi1_w2_resolve_handoff(uuid,text)',
    'private.dispatch_due_member_messaging(integer)',
    'private.produce_channel_post_alerts(uuid)',
    'private.role_name(text,text)'
  ]::pg_catalog.regprocedure[])
  and r.kind = 'function' and r.schema_name = n.nspname and r.table_name = ''
  and r.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle review incomplete after the notice sentences' using errcode = '55000';
  end if;
end;
$review$;

commit;
