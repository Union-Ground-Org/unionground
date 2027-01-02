-- REQ-UNIONGROUND-ADMIN-AUDIT-LEDGER-EXPORT-20261218 (#14684): an organization
-- Admin exports the local's audit ledger for a chosen period as CSV, after a
-- fresh two-step check, and the export writes its own audit row. Owner pick
-- 21A: MFA plus its own audit row.
--
-- 1. private.organization_audit_ledger_items(org, since, until, limit): the
--    three sources the Admin's audit ledger reads (organization_audit_ledger,
--    organization_audit_events and member_admin_audit), normalized exactly as
--    public.list_organization_audit_ledger normalizes them, for a period and
--    at most limit rows from each source, oldest first, so the export's read
--    stays bounded on each table's organization and time index. The reader
--    itself is unchanged (its predecessor digest is checked below);
--    tests/admin-audit-ledger-export-db.test.js keeps the two projections
--    identical.
-- 2. private.recent_second_factor_satisfied(): an aal2 session whose TOTP or
--    WebAuthn step (or verified passkey session) is under ten minutes old, the
--    rule public.authorize_member_account_deletion applies to a member with a
--    TOTP factor. That function keeps its own copy for now.
-- 3. public.export_organization_audit_ledger(expected org, from, to, locale):
--    an organization Admin of a union (never the platform organization), with
--    a PIN full session, MFA and a fresh second factor. The period is days in
--    the local's time zone, To inclusive, at most 366 days and 10,000 rows; a
--    larger one is refused with the reason, never cut short; the count, the
--    cap and the file come from one bounded statement. The file holds
--    only the local's rows. People are account ids plus the actor's name when
--    the actor is a member of this organization; details keep only the
--    ledger's closed detail keys, and any other key (an account email, a
--    written reason) is named as withheld, its value left out. It takes the exclusive case-graph gate first, since
--    it writes its own organization_audit_ledger row (domain exports, event
--    audit_ledger_export, with the period and the row count).
-- 4. The ledger's closed metadata keys gain fromDay and toDay for that row.
-- Rollback: supabase/rollback/20261218288000_admin_audit_ledger_csv_export.sql
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
        from pg_catalog.pg_proc p
       where p.oid = pg_catalog.to_regprocedure('public.list_organization_audit_ledger(integer,timestamp with time zone,uuid,text,text)'))
     is distinct from 'd38a2bdbbbf1809262823ffeb191b337' then
    raise exception 'unreviewed predecessor: public.list_organization_audit_ledger' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.organization_audit_ledger_items(uuid,timestamp with time zone,timestamp with time zone,integer)') is not null
     or pg_catalog.to_regprocedure('private.recent_second_factor_satisfied()') is not null
     or pg_catalog.to_regprocedure('public.export_organization_audit_ledger(uuid,date,date,text)') is not null then
    raise exception 'audit ledger export already installed' using errcode = '55000';
  end if;
end;
$predecessors$;

alter table public.organization_audit_ledger
  drop constraint organization_audit_ledger_metadata_keys,
  add constraint organization_audit_ledger_metadata_keys
    check ((metadata - array['organizationId', 'chapterId', 'slug', 'name', 'role', 'userId', 'status', 'requireStaffMfa', 'entityType', 'entityId', 'fromStatus', 'toStatus', 'fromRole', 'toRole', 'action', 'eventType', 'domain', 'jobName', 'runId', 'remediation', 'outcome', 'count', 'fieldsChanged', 'reasonCode', 'exportType', 'cadence', 'dataClass', 'retentionDays', 'eligibleCount', 'deletedCount', 'remainingCount', 'mode', 'executionEnabled', 'operation', 'reviewStatus', 'version', 'selfReview', 'payloadDigest', 'sourceId', 'sourceKind', 'deliveredCount', 'suppressedCount', 'periodId', 'lengthDays', 'entryId', 'actionKind', 'keptCount', 'undoneCount', 'imagesCleared', 'fromDay', 'toDay']::text[]) = '{}'::jsonb);

create function private.organization_audit_ledger_items(
  p_org uuid,
  p_since timestamptz,
  p_until timestamptz,
  p_limit integer
)
returns table (id uuid, occurred_at timestamptz, domain text, action text, item jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
        (
        select
          l.id,
          l.occurred_at,
          l.domain,
          l.action,
          pg_catalog.jsonb_build_object(
            'id', l.id,
            'organizationId', l.organization_id,
            'domain', l.domain,
            'eventType', l.event_type,
            'action', l.action,
            'actorUserId', l.actor_user_id,
            'entityType', l.entity_type,
            'entityId', l.entity_id,
            'occurredAt', l.occurred_at,
            'source', l.source,
            'metadata', l.metadata
          ) as item
        from public.organization_audit_ledger l
        where l.organization_id = p_org
          and l.occurred_at >= p_since
          and l.occurred_at < p_until
        order by l.occurred_at, l.id
        limit p_limit
        )
        union all
        (
        select
          e.id,
          e.created_at,
          classified.domain,
          classified.action,
          pg_catalog.jsonb_build_object(
            'id', e.id,
            'organizationId', e.organization_id,
            'domain', classified.domain,
            'eventType', e.event_type,
            'action', classified.action,
            'actorUserId', e.actor_user_id,
            'entityType', case
              when e.event_type = 'member_access_recorded'
                and e.metadata ->> 'entityType' in ('member', 'case')
                then e.metadata ->> 'entityType'
              else 'organization'
            end,
            'entityId', e.metadata ->> 'entityId',
            'occurredAt', e.created_at,
            'source', 'organization_audit_events',
            'metadata', e.metadata
          )
        from public.organization_audit_events e
        cross join lateral (values (
          case
            when e.event_type like 'qa_%' then 'knowledge'
            when e.event_type = 'analytics_snapshot_read' then 'data_access'
            when e.event_type = 'analytics_export_requested' then 'exports'
            when e.event_type like 'integration_%' or e.event_type like 'organization_job_%' then 'operations'
            when e.event_type = 'staff_mfa_policy_changed' then 'security'
            when e.event_type like 'organization_membership_%' or e.event_type like 'organization_role_%' then 'membership'
            when e.event_type like 'survey_%' or e.event_type like 'live_poll_%'
              or e.event_type like 'weekly_question_%' or e.event_type = 'pulse_prompt_saved' then 'communications'
            else 'administration'
          end,
          case
            when e.event_type in ('first_organization_bootstrap', 'qa_question_asked', 'qa_official_replied', 'qa_follow_up_replied') then 'create'
            when e.event_type in ('organization_membership_granted', 'organization_role_granted') then 'grant'
            when e.event_type in ('organization_membership_revoked', 'organization_role_revoked') then 'revoke'
            when e.event_type = 'qa_deleted' then 'delete'
            when e.event_type = 'analytics_snapshot_read' then 'read'
            when e.event_type = 'analytics_export_requested' then 'export'
            when e.event_type = 'organization_job_acknowledged' then 'acknowledge'
            when e.event_type = 'organization_job_retry_requested' then 'retry_requested'
            when e.event_type like 'integration_%' or e.event_type = 'staff_mfa_policy_changed' then 'settings_change'
            when e.event_type in ('survey_privacy_floor_changed', 'survey_operations_configured', 'weekly_question_policy_saved') then 'settings_change'
            else 'update'
          end
        )) as classified(domain, action)
        where e.organization_id = p_org
          and e.created_at >= p_since
          and e.created_at < p_until
        order by e.created_at, e.id
        limit p_limit
        )
        union all
        (
        select
          a.id,
          a.created_at,
          classified.domain,
          classified.action,
          pg_catalog.jsonb_build_object(
            'id', a.id,
            'organizationId', a.organization_id,
            'domain', classified.domain,
            'eventType', case a.action
              when 'grant_role' then 'role.granted'
              when 'revoke_role' then 'role.revoked'
              when 'create_event' then 'event.created'
              when 'update_event' then 'event.updated'
              when 'cancel_event' then 'event.cancelled'
              when 'restore_event' then 'event.restored'
              when 'delete_event' then 'event.deleted'
              when 'reset_mfa' then 'mfa.reset'
              when 'claim_reward' then 'reward.claimed'
              when 'grant_reward' then 'reward.granted'
              when 'revoke_reward' then 'reward.revoked'
              when 'fulfill_reward' then 'reward.fulfilled'
              when 'set_staff_mfa_policy' then 'mfa.policy_changed'
              when 'create_campaign' then 'campaign.created'
              when 'update_campaign_draft' then 'campaign.updated'
              when 'publish_campaign' then 'campaign.published'
              when 'close_campaign' then 'campaign.closed'
              when 'recover_signin_address' then 'signin.recovered'
              when 'recover_signin_address_failed' then 'signin.recovery_failed'
              when 'review_email_intake' then 'email.intake_reviewed'
              when 'create_chapter' then 'chapter.created'
              when 'update_chapter' then 'chapter.updated'
              when 'grant_chapter_membership' then 'membership.granted'
              when 'revoke_chapter_membership' then 'membership.revoked'
              else 'settings.changed'
            end,
            'action', classified.action,
            'actorUserId', a.actor,
            'entityType', case
              when a.action in ('grant_role', 'revoke_role') then 'role_grant'
              when a.action in ('create_event', 'update_event', 'cancel_event', 'restore_event', 'delete_event') then 'event'
              when a.action ~ 'reward' then 'reward'
              when a.action in ('grant_chapter_membership', 'revoke_chapter_membership') then 'membership'
              when a.action in ('create_chapter', 'update_chapter') then 'chapter'
              when a.action ~ '(mfa|signin|sign_in|compass_ai_provider)' then 'security_policy'
              when a.action ~ 'campaign' then 'campaign'
              else 'organization'
            end,
            'entityId', coalesce(a.target_user::text, a.detail->>'eventId', a.detail->>'chapterId', a.organization_id::text),
            'occurredAt', a.created_at,
            'source', 'member_admin_audit',
            'metadata', pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
              'organizationId', a.organization_id,
              'chapterId', a.detail->>'chapterId',
              'role', a.detail->>'role',
              'userId', a.target_user,
              'status', a.detail->>'status'
            ))
          )
        from public.member_admin_audit a
        cross join lateral (values (
          case
            when a.action ~ '(event|checkin)' then 'community_events'
            when a.action ~ '(case|form|filing|cosign)' then 'casework'
            when a.action ~ '(message|broadcast|campaign|notification|email)' then 'communications'
            when a.action ~ '(document|record|task_template)' then 'knowledge'
            when a.action ~ '(reward|point|tier)' then 'rewards'
            when a.action ~ '(export)' then 'exports'
            when a.action ~ '(analytics)' then 'data_access'
            when a.action ~ '(mfa|signin|sign_in|signout|account_deletion|security|compass_ai_provider)' then 'security'
            when a.action ~ '(member|role|invitation|chapter_membership)' then 'membership'
            else 'administration'
          end,
          case
            when a.action ~ 'grant' then 'grant'
            when a.action ~ 'revoke' then 'revoke'
            when a.action ~ '(delete|remove|deactivate|cancel|close)' then 'delete'
            when a.action ~ '(create|add|invite)' then 'create'
            when a.action ~ '(send|publish)' then 'send'
            when a.action ~ 'export' then 'export'
            when a.action ~ '(login|signin|sign_in)' then 'login'
            when a.action ~ '(read|list|search|view)' then 'read'
            when a.action ~ 'acknowledge' then 'acknowledge'
            when a.action ~ 'retry' then 'retry_requested'
            else 'settings_change'
          end
        )) as classified(domain, action)
        where a.organization_id = p_org
          and a.created_at >= p_since
          and a.created_at < p_until
        order by a.created_at, a.id
        limit p_limit
        )
$function$;
revoke all on function private.organization_audit_ledger_items(uuid, timestamptz, timestamptz, integer)
  from public, anon, authenticated, service_role;

create function private.recent_second_factor_satisfied()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  session_id_text text := (select auth.jwt() ->> 'session_id');
begin
  if caller is null or session_id_text is null
     or session_id_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    return false;
  end if;
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' or not private.mfa_satisfied() then
    return false;
  end if;
  return exists (
      select 1
      from auth.sessions s
      join auth.mfa_amr_claims amr on amr.session_id = s.id
      where s.id = session_id_text::uuid
        and s.user_id = caller
        and s.aal = 'aal2'
        and amr.authentication_method in ('totp', 'webauthn')
        and greatest(amr.created_at, amr.updated_at) >= pg_catalog.now() - interval '10 minutes'
    ) or private.recent_verified_key_session(caller, session_id_text::uuid);
end;
$function$;
revoke all on function private.recent_second_factor_satisfied()
  from public, anon, authenticated, service_role;

create function public.export_organization_audit_ledger(
  p_expected_org uuid,
  p_from date,
  p_to date,
  p_locale text default 'en'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- The audit write joins the case graph: take its lock before anything else.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  session_text text := (select auth.jwt() ->> 'session_id');
  org uuid;
  zone text;
  today date;
  since timestamptz;
  until timestamptz;
  total integer;
  spanish boolean;
  header text;
  lines text;
  crlf constant text := pg_catalog.chr(13) || pg_catalog.chr(10);
  previous_zone text := pg_catalog.current_setting('timezone');
begin
  perform private.member_pin_require_full_session();
  org := private.mi1_require_selected_organization();
  if not private.mfa_satisfied() then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  -- A caller with no verified second factor cannot refresh one: say so, rather
  -- than asking for a code they have no way to give.
  -- A passkey sign-in (a verified key session) is a second factor too: it
  -- falls through to the freshness check, and the card asks to sign in again.
  if not exists (select 1 from auth.mfa_factors factor where factor.user_id = caller and factor.status = 'verified')
     and not coalesce(case when session_text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       then private.verified_key_session(caller, session_text::uuid) end, false)
     and not private.recent_second_factor_satisfied() then
    raise exception 'MFA required' using errcode = '42501', hint = 'no_second_factor';
  end if;
  if not private.recent_second_factor_satisfied() then
    raise exception 'recent second-factor verification required' using errcode = '42501';
  end if;
  if org is distinct from p_expected_org then
    raise exception 'organization context changed' using errcode = 'PT409';
  end if;
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_locale is null or not private.is_language(p_locale) then
    raise exception 'locale out of range' using errcode = '22023';
  end if;
  spanish := p_locale = 'es';

  zone := coalesce(private.group_time_zone(org, null, null), 'UTC');
  today := private.local_day(zone, pg_catalog.now());
  if p_from is null or p_to is null or p_to < p_from or p_from > today then
    raise exception 'audit export period invalid' using errcode = '22023';
  end if;
  if p_to - p_from >= 366 then
    raise exception 'audit export period too long' using errcode = '22023', hint = 'max_days:366';
  end if;
  since := private.local_day_start(zone, p_from);
  until := private.local_day_start(zone, p_to + 1);

  -- Times are written in the local's own zone, with the offset and the zone
  -- named on every row (standard 2.5). The zone is put back before returning.
  perform pg_catalog.set_config('timezone', zone, true);
  header := pg_catalog.array_to_string(array[
    case when spanish then 'Fecha y hora' else 'Occurred at' end,
    case when spanish then 'Zona horaria' else 'Time zone' end,
    case when spanish then 'Origen' else 'Source' end,
    case when spanish then 'Área' else 'Domain' end,
    case when spanish then 'Evento' else 'Event' end,
    case when spanish then 'Acción' else 'Action' end,
    case when spanish then 'ID de quien lo hizo' else 'Actor ID' end,
    case when spanish then 'Quien lo hizo' else 'Actor' end,
    case when spanish then 'Tipo de registro' else 'Entity type' end,
    case when spanish then 'ID de registro' else 'Entity ID' end,
    case when spanish then 'Detalles' else 'Details' end
  ], ',');
  -- One statement, one snapshot: the count, the cap and the file agree. It
  -- reads at most 10,001 rows (the cap plus one), so a period over the cap is
  -- refused after a bounded read while the gate is held.
  select pg_catalog.count(*)::integer, pg_catalog.string_agg(pg_catalog.array_to_string(array[
      private.member_directory_csv_cell(pg_catalog.to_char(row_item.occurred_at, 'YYYY-MM-DD"T"HH24:MI:SSTZH:TZM')),
      private.member_directory_csv_cell(zone),
      private.member_directory_csv_cell(row_item.item ->> 'source'),
      private.member_directory_csv_cell(row_item.domain),
      private.member_directory_csv_cell(row_item.item ->> 'eventType'),
      private.member_directory_csv_cell(row_item.action),
      private.member_directory_csv_cell(row_item.item ->> 'actorUserId'),
      private.member_directory_csv_cell(actor.full_name),
      private.member_directory_csv_cell(row_item.item ->> 'entityType'),
      private.member_directory_csv_cell(row_item.item ->> 'entityId'),
      private.member_directory_csv_cell(details.shown::text)
    ], ','), crlf order by row_item.occurred_at, row_item.id)
    into total, lines
    from (
      select bounded.*
        from private.organization_audit_ledger_items(org, since, until, 10001) bounded
       order by bounded.occurred_at, bounded.id
       limit 10001
    ) row_item
    left join lateral (
      select profile.full_name
        from public.member_profiles profile
       where profile.id = (row_item.item ->> 'actorUserId')::uuid
         and nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), '') is not null
         and exists (
           select 1 from public.organization_memberships membership
            where membership.organization_id = org and membership.user_id = profile.id)
    ) actor on true
    -- Details keep only the ledger's own closed detail keys. Any other key (an
    -- account email, a written reason, any free text) is named under
    -- "withheld" and its value left out (owner pick 1A project decision).
    left join lateral (
      select coalesce(pg_catalog.jsonb_object_agg(meta.key, meta.value) filter (where meta.key = any (allowed.keys)), '{}'::jsonb)
          || case when pg_catalog.bool_or(not (meta.key = any (allowed.keys)))
               then pg_catalog.jsonb_build_object('withheld',
                 pg_catalog.jsonb_agg(meta.key order by meta.key) filter (where not (meta.key = any (allowed.keys))))
               else '{}'::jsonb end as shown
        from pg_catalog.jsonb_each(case when pg_catalog.jsonb_typeof(row_item.item -> 'metadata') = 'object' then row_item.item -> 'metadata' else '{}'::jsonb end) meta
        cross join (select array['organizationId', 'chapterId', 'slug', 'name', 'role', 'userId', 'status', 'requireStaffMfa', 'entityType', 'entityId', 'fromStatus', 'toStatus', 'fromRole', 'toRole', 'action', 'eventType', 'domain', 'jobName', 'runId', 'remediation', 'outcome', 'count', 'fieldsChanged', 'reasonCode', 'exportType', 'cadence', 'dataClass', 'retentionDays', 'eligibleCount', 'deletedCount', 'remainingCount', 'mode', 'executionEnabled', 'operation', 'reviewStatus', 'version', 'selfReview', 'payloadDigest', 'sourceId', 'sourceKind', 'deliveredCount', 'suppressedCount', 'periodId', 'lengthDays', 'entryId', 'actionKind', 'keptCount', 'undoneCount', 'imagesCleared', 'fromDay', 'toDay']::text[] as keys) allowed
    ) details on true;
  perform pg_catalog.set_config('timezone', previous_zone, true);
  if total > 10000 then
    raise exception 'audit export too large' using errcode = '22023', hint = 'max_rows:10000';
  end if;

  insert into public.organization_audit_ledger
    (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata)
  values (org, 'exports', 'audit_ledger_export', 'export', caller, 'organization', org::text,
    extensions.gen_random_uuid(),
    pg_catalog.jsonb_build_object(
      'count', total,
      'exportType', 'audit_ledger_csv',
      'fromDay', p_from::text,
      'toDay', p_to::text));

  return pg_catalog.jsonb_build_object(
    'csv', pg_catalog.chr(65279) || header || crlf || coalesce(lines || crlf, ''),
    'rowCount', total,
    'from', p_from,
    'to', p_to,
    'timeZone', zone,
    'fileName', 'audit-ledger-' || p_from::text || '-to-' || p_to::text || '.csv');
end;
end;
$function$;
revoke all on function public.export_organization_audit_ledger(uuid, date, date, text)
  from public, anon, authenticated, service_role;
grant execute on function public.export_organization_audit_ledger(uuid, date, date, text) to authenticated;

-- Keep the account-lifecycle review current for the replaced functions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'public.export_organization_audit_ledger(uuid,date,date,text)'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

do $assert_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
         from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_lifecycle$;

notify pgrst, 'reload schema';

commit;
