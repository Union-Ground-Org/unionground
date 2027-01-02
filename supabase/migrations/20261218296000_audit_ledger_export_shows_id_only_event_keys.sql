-- UX-UNIONGROUND-AUDIT-EXPORT-WITHHOLDS-ID-ONLY-EVENT-KEYS-20261220 (#15170):
-- the audit ledger export (#14684, 20261218288000) kept only the ledger's own
-- closed detail keys, so it also withheld audit-event keys that hold only ids,
-- counts, dates, flags or fixed codes (questionId, replyId, provider,
-- failureClass, requestedBy and the like). Owner pick 1A
-- keeps ids and names and withholds emails and free text, so those keys are
-- shown now. Eight keys that can hold typed text or contact data stay
-- withheld: accountEmail, reason, resolution, evidenceReference, article, category, library, host. Every other byte of the export is its
-- latest definition, and the migration refuses to apply if that has changed.
-- Rollback: supabase/rollback/20261218296000_audit_ledger_export_shows_id_only_event_keys.sql
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
       where p.oid = pg_catalog.to_regprocedure('public.export_organization_audit_ledger(uuid,date,date,text)'))
     is distinct from '3d7bbaa8ced3e1d1f82c7510d7337504' then
    raise exception 'unreviewed predecessor: public.export_organization_audit_ledger' using errcode = '55000';
  end if;
end;
$predecessors$;

CREATE OR REPLACE FUNCTION public.export_organization_audit_ledger(p_expected_org uuid, p_from date, p_to date, p_locale text DEFAULT 'en'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    -- Details keep the ledger's and the audit events' closed detail keys that
    -- hold ids, counts, dates, flags or fixed codes (#15170). A key that can
    -- hold typed text or contact data (an account email, a written reason or
    -- resolution, an evidence reference, a contract article, a category or
    -- library label, an integration host) is named under "withheld" and its
    -- value left out (owner pick 1A project decision).
    left join lateral (
      select coalesce(pg_catalog.jsonb_object_agg(meta.key, meta.value) filter (where meta.key = any (allowed.keys)), '{}'::jsonb)
          || case when pg_catalog.bool_or(not (meta.key = any (allowed.keys)))
               then pg_catalog.jsonb_build_object('withheld',
                 pg_catalog.jsonb_agg(meta.key order by meta.key) filter (where not (meta.key = any (allowed.keys))))
               else '{}'::jsonb end as shown
        from pg_catalog.jsonb_each(case when pg_catalog.jsonb_typeof(row_item.item -> 'metadata') = 'object' then row_item.item -> 'metadata' else '{}'::jsonb end) meta
        cross join (select array['organizationId', 'chapterId', 'slug', 'name', 'role', 'userId', 'status', 'requireStaffMfa', 'entityType', 'entityId', 'fromStatus', 'toStatus', 'fromRole', 'toRole', 'action', 'eventType', 'domain', 'jobName', 'runId', 'remediation', 'outcome', 'count', 'fieldsChanged', 'reasonCode', 'exportType', 'cadence', 'dataClass', 'retentionDays', 'eligibleCount', 'deletedCount', 'remainingCount', 'mode', 'executionEnabled', 'operation', 'reviewStatus', 'version', 'selfReview', 'payloadDigest', 'sourceId', 'sourceKind', 'deliveredCount', 'suppressedCount', 'periodId', 'lengthDays', 'entryId', 'actionKind', 'keptCount', 'undoneCount', 'imagesCleared', 'fromDay', 'toDay', 'requireMemberMfa', 'questionId', 'replyId', 'targetKind', 'voted', 'kind', 'surface', 'exportFormat', 'rowCount', 'expiresAt', 'grade', 'stepNumber', 'effectiveOn', 'provider', 'events', 'surveyId', 'sessionId', 'privacyMinResponses', 'caseId', 'fromStep', 'toStep', 'previousDeadline', 'newDeadline', 'alertId', 'reminderId', 'restricted', 'fileId', 'indexStatus', 'byteSize', 'handoffId', 'fromStewardId', 'toStewardId', 'clauseId', 'collectionId', 'visibility', 'scope', 'itemKind', 'itemId', 'included', 'articleId', 'restoredRevisionId', 'restoredFromVersion', 'newVersion', 'fields', 'campaignId', 'batchId', 'scopeKind', 'amountCents', 'obligationId', 'receiptNumber', 'eventKind', 'channel', 'attemptId', 'selectedHat', 'requestedBy', 'reservationId', 'failureClass', 'publishedPreserved', 'publishedCandidatesStaged', 'publishedRetirementsStaged', 'staleCandidatesCleared', 'draftsRetired', 'oauthStateFinalized', 'resumedRecordedExchange', 'spaceId', 'postingMode', 'slowModeSeconds', 'approvalsRequired', 'taskId', 'reviewId', 'promptId', 'pollId']::text[] as keys) allowed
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

update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in ('public.export_organization_audit_ledger(uuid,date,date,text)'::regprocedure)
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
