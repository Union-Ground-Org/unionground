-- BUG-UNIONGROUND-FILING-WINDOWS-HELD-SWITCH-RELEASE-BLOCKERS-20261222 (#15384):
-- release blockers for the held wage-claim filing deadline switch.
--  1. Staff and system syncs use the member's saved filing state inside the
--     definer and retire this function's rows for any other state, so no
--     duplicate organization-jurisdiction rows sit beside the member's choice.
--  2. A switch back to a state restores only rows this function waived.
--  3. The minute sweep returns right after the case graph gate, without
--     scanning cases, while no organization has the switch on.
--  4. Ten source titles lose research-log wording (members see them in the
--     citation line) and the Nebraska labor-retaliation window becomes not
--     verified, mirroring data/reference/labor-rights/filing-jurisdictions.json.
-- features.cases.wage_claim_deadlines stays held (release_at = 'infinity').
begin;
set local lock_timeout = '5s';
set local statement_timeout = '90s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

do $guard$
begin
  if (select count(*) from private.reference_filing_windows w
      join (values
      ('NM', 'wage_agency', 'prov-8d9681a8af51b068fb3d55b64a288ad55ad06716d92914f34ec7b9a0af44b808'),
      ('AL', 'wage_court', 'prov-9e7ffad46a14b1c8a0fd3ff84153fd73379ad46d87b290e5777fe71d4ea17c61'),
      ('AL', 'labor_retaliation', 'prov-2c4f142441b892708abc1e634968ea3974f4939accc9accb3aa79da2144a38f8'),
      ('CA', 'fair_employment', 'prov-9a28d803b0ab67f6faeb5f5d5ada04f660363342042a6704e5cad5ee9b631cdd'),
      ('IL', 'wage_court', 'prov-f227cb30042538844e70f417933cb6fd5e32c598397b02df2ef3784a457dd2fa'),
      ('KS', 'labor_retaliation', 'prov-c7e528121f5e99ccb73337b0159f5bb22adb2c49416b2a0f43d070b1d223b2c4'),
      ('MS', 'wage_court', 'prov-05af3d718d7881169b2a44240f3aa9fe5cea25e5afb89272b7b7a799de790008'),
      ('NE', 'labor_retaliation', 'prov-ac70b1fc8a219980c5f4fcfc6ae374488cc0160d4e5c273a7383349f05a088be'),
      ('AR', 'wage_agency', 'prov-93f5c9b56789a2c3c948555f2a5a71eec85d782ad4a0c5c29b3642fdcbf08447'),
      ('AR', 'labor_retaliation', 'prov-d647cfa22a44a81718b416377820528f4469a78c53c0b908862314d75be070e9'),
      ('GA', 'labor_retaliation', 'prov-1fd86e71bef51ebca682c8a4f7b1a16140b125a557651459d1cc5a67814a6b06')
      ) g(jurisdiction, rule_kind, provenance_id)
        on g.jurisdiction = w.jurisdiction and g.rule_kind = w.rule_kind
       and g.provenance_id = w.provenance ->> 'provenance_id') <> 11 then
    raise exception 'Unreviewed filing window predecessor rows' using errcode = '55000';
  end if;
  if (select release_at from public.platform_setting_definitions
      where key = 'features.cases.wage_claim_deadlines') is distinct from 'infinity'::timestamptz then
    raise exception 'features.cases.wage_claim_deadlines must stay held' using errcode = '55000';
  end if;
  -- Replace only the reviewed 20261214221500 bodies (#15420 r3o2).
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.casework_upsert_wage_filing_deadlines_for_case(uuid,text,boolean,uuid)'::regprocedure)
       is distinct from 'fe8920a9570c30988e715093d3ab19e9'
     or (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.casework_sync_wage_filing_deadlines_sweep(integer)'::regprocedure)
       is distinct from 'dcde1bdab40bafd19be5648a567935fd' then
    raise exception 'Unreviewed filing deadline function predecessor' using errcode = '55000';
  end if;
end;
$guard$;

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-6b93981a429175e24d75eb51fa96953f50f41f32bbd06e5e6e55348a41a1bf40","source":{"url":"https://www.dws.nm.gov/en-us/Labor-Relations/Labor-Information/Wage-and-Hour","publisher":"New Mexico Department of Workforce Solutions","title":"Labor Relations Division — Wage and Hour"},"retrieved_at":"2026-12-14T22:28:15.416Z","content_sha256":"a0c7b9fff4fdfcfdf44b6c4d652e856866809ce6c091139203dbac774fb10f03","capture":{"method":"authored"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":["prov-57c78e30ef131013af373dd367b461c661f51a967ab3193c4ebdf8f65b51e226"],"review":{"status":"unreviewed","reviewed_at":null,"note":"Official source URL could not be fetched directly by plain HTTP GET on 2026-12-14 (status 200, bot challenge); verify directly with the agency before legal reliance."},"reuse":{"basis":"public-record","note":"Research summary pending human verification against the linked official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'NM' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-8d9681a8af51b068fb3d55b64a288ad55ad06716d92914f34ec7b9a0af44b808';

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-82fc178168817404fa8a437d8c43d87cc46a8f7f1b4a3d38e08b670acc31ff35","source":{"url":"https://alaleg.gov/code-of-alabama?section=6-2-38","publisher":"Alabama Legislature","title":"Code of Alabama § 6-2-38"},"retrieved_at":"2026-12-14T22:01:45.000Z","content_sha256":"14999e64af5870475782232797c0002f3d0c1679ed4718997c2e184d67fa2862","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Not verified from raw HTML because alaleg.gov renders statute text client-side."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'AL' and rule_kind = 'wage_court'
   and provenance ->> 'provenance_id' = 'prov-9e7ffad46a14b1c8a0fd3ff84153fd73379ad46d87b290e5777fe71d4ea17c61';

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-2f7611cdf3932d9666c868018afdca50d8b507ca5f987141d701fd618f677bab","source":{"url":"https://alison.legislature.state.al.us/code-of-alabama?section=36-26A-4","publisher":"Alabama Legislature","title":"Ala. Code § 36-26A-4 — State Employee Protection Act civil filing period"},"retrieved_at":"2026-12-14T22:08:00.000Z","content_sha256":"950bf73a254370e8ee0ebd87ada1341862d7aed3190c993c3e447aa58e7423e8","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Matches existing reviewed entry in data/reference/labor-rights/filing-jurisdictions.json; alaleg.gov redirects SPA shell on raw HTTP GET."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'AL' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-2c4f142441b892708abc1e634968ea3974f4939accc9accb3aa79da2144a38f8';

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-e7885bc7518d25228680af5c0cc3a767ed32a8795416666f86a1abd61e389442","source":{"url":"https://calcivilrights.ca.gov/complaintprocess/","publisher":"California Civil Rights Department","title":"Complaint Process"},"retrieved_at":"2026-12-14T22:28:08.968Z","content_sha256":"1e2973c9265fe7a161619eca61e795efbd74113ee0c7b7872317d18005b2ae9c","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Not verified via direct HTTP GET due to HTTP 403."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'CA' and rule_kind = 'fair_employment'
   and provenance ->> 'provenance_id' = 'prov-9a28d803b0ab67f6faeb5f5d5ada04f660363342042a6704e5cad5ee9b631cdd';

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-35c1837858d7354a7e931746efd668b009eb36a74319284a76b57552e9d4016e","source":{"url":"https://labor.illinois.gov/laws-rules/fls/wage-payment-collection.html","publisher":"Illinois Department of Labor","title":"Wage Payment and Collection Act"},"retrieved_at":"2026-12-14T22:06:32.000Z","content_sha256":"4878526089bf6577e76d98c187e19bf32fb538d90f983bb82d0035475b0f879b","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Not verified from ilga.gov raw text due to SSL intermediate cert error."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'IL' and rule_kind = 'wage_court'
   and provenance ->> 'provenance_id' = 'prov-f227cb30042538844e70f417933cb6fd5e32c598397b02df2ef3784a457dd2fa';

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-6744f9310e130d0a78370a81efc5a06c5d977d741a0542074474e5b82820f507","source":{"url":"https://www.ksrevisor.gov/statutes/chapters/ch75/075_029_0073.html","publisher":"Kansas Office of Revisor of Statutes","title":"K.S.A. § 75-2973 — Kansas Whistleblower Act"},"retrieved_at":"2026-12-14T22:28:09.609Z","content_sha256":"6016a783a92a241b1df093bff7f33034bd960574f69c3ed9e2107845a31bd810","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'KS' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-c7e528121f5e99ccb73337b0159f5bb22adb2c49416b2a0f43d070b1d223b2c4';

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-94ca1cf329ff2e0164b622d58e5d729157800b9a2a47410aa1d4dd87db6119a1","source":{"url":"https://www.sos.ms.gov/communications-publications/mississippi-code","publisher":"Mississippi Secretary of State","title":"Mississippi Code (Miss. Code Ann. § 15-1-29)"},"retrieved_at":"2026-12-14T22:28:12.739Z","content_sha256":"2f42d2280a9f4e8b94fbc205c00511c1deaf66ffebb1bb1acc7aa7136f536ae6","capture":{"method":"authored"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":["prov-57c78e30ef131013af373dd367b461c661f51a967ab3193c4ebdf8f65b51e226"],"review":{"status":"unreviewed","reviewed_at":null,"note":"Official source URL could not be fetched directly by plain HTTP GET on 2026-12-14 (status 403, bot challenge); verify directly with the agency before legal reliance."},"reuse":{"basis":"public-record","note":"Research summary pending human verification against the linked official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'MS' and rule_kind = 'wage_court'
   and provenance ->> 'provenance_id' = 'prov-05af3d718d7881169b2a44240f3aa9fe5cea25e5afb89272b7b7a799de790008';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-4b202999daa2f29d1dab454cbca26ecc97a6257e1d1e79ada6db54af9ae96233","source":{"url":"https://nebraskalegislature.gov/laws/statutes.php?statute=48-1231","publisher":"Nebraska Legislature","title":"Neb. Rev. Stat. § 48-1231 — Claim for wages or unlawful retaliation or discrimination"},"retrieved_at":"2026-12-14T22:28:13.803Z","content_sha256":"e8a5739025a1fba014644f6d7175e015d141593f4bd2b1c72571f44d54a85cb0","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 22, 2026 source review: § 48-1231(2) states no limitation period and covers only employers outside the Fair Employment Practice Act; NEOC charges use 300 days (§ 48-1118(2)). No single window is scheduled."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'NE' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-ac70b1fc8a219980c5f4fcfc6ae374488cc0160d4e5c273a7383349f05a088be';

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-96e03d74dbacba23c33b876451a56e57592826bf859ec14252d69a99d235b517","source":{"url":"https://www.labor.arkansas.gov/labor/labor-standards/wage-claims/","publisher":"Arkansas Department of Labor and Licensing","title":"Wage Claims"},"retrieved_at":"2026-12-14T22:28:08.965Z","content_sha256":"8aa909e277c6dc4d727bdf368a6123195b66b8b5946e0eb46e0641f210b04b46","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Not verified from official .gov text."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'AR' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-93f5c9b56789a2c3c948555f2a5a71eec85d782ad4a0c5c29b3642fdcbf08447';

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-b11a3fd4aea94dc708e7cc444663ec9a559ddb70be78642c92eb3ae656694fe3","source":{"url":"https://www.govinfo.gov/content/pkg/USCOURTS-ared-4_23-cv-00064/pdf/USCOURTS-ared-4_23-cv-00064-0.pdf#page=8","publisher":"U.S. Government Publishing Office (govinfo.gov)","title":"Arkansas Whistle-Blower Act, Ark. Code § 21-1-604"},"retrieved_at":"2026-12-14T22:28:08.967Z","content_sha256":"89a5c03265137a58945104afa5a87bc6840023011a48079b12380d1ee6b7020b","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'AR' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-d647cfa22a44a81718b416377820528f4469a78c53c0b908862314d75be070e9';

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-f49c04d707e18509ea337fa18bc3c36a70660d5d7423c6fb167c94ad2be44e38","source":{"url":"https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t45-%28v33%29-2016-pdf.pdf#page=6","publisher":"Georgia General Assembly","title":"O.C.G.A. § 45-1-4 — Georgia Whistleblower Act"},"retrieved_at":"2026-12-14T22:28:09.307Z","content_sha256":"7dfce9a0fd881a38e20b981057d1c7d9604a487d426981e4992711b67eb355b7","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'GA' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-1fd86e71bef51ebca682c8a4f7b1a16140b125a557651459d1cc5a67814a6b06';

create or replace function private.casework_upsert_wage_filing_deadlines_for_case(
  p_case_id uuid,
  p_state text default null,
  p_require_incident_date boolean default false,
  p_actor_user_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_case public.member_cases%rowtype;
  v_is_owner boolean;
  v_kinds text[];
  v_state_info jsonb;
  v_saved_state text;
  v_state text;
  v_requested_state text;
  v_incident_on date;
  v_zone text;
  v_now timestamptz;
  v_win record;
  v_retired record;
  v_existing public.casework_deadlines%rowtype;
  v_inserted public.casework_deadlines%rowtype;
  v_deadline_date date;
  v_due_at timestamptz;
  v_reminder_at timestamptz;
  v_label text;
  v_changed integer;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[p_case_id]);
  v_now := pg_catalog.now();
  v_changed := 0;

  select * into v_case
  from public.member_cases
  where id = p_case_id
    and status = 'active'
    and learning_undone_at is null
  for share;
  if not found then
    return 0;
  end if;

  if not private.organization_feature_enabled(v_case.organization_id, 'features.cases.wage_claim_deadlines') then
    return 0;
  end if;

  if p_require_incident_date is true and v_case.incident_date is null then
    return 0;
  end if;

  v_kinds := private.casework_filing_window_kinds(v_case.case_type);
  if exists (
    select 1 from public.casework_retaliation_flags f
    where f.case_id = v_case.id and f.status in ('open', 'confirmed')
  ) then
    select coalesce(pg_catalog.array_agg(distinct k), array[]::text[]) into v_kinds
    from pg_catalog.unnest(v_kinds || array['labor_retaliation', 'fair_employment']::text[]) k;
  end if;
  if coalesce(pg_catalog.array_length(v_kinds, 1), 0) = 0 then
    return 0;
  end if;

  -- Never read civic_member_addresses when persisting casework_deadlines labels.
  v_state_info := private.member_filing_state(v_case.user_id, v_case.organization_id, false);
  if coalesce(v_state_info ->> 'country', '') <> 'US' then
    return 0;
  end if;

  -- Only the case owner may choose or persist a filing state. Every caller
  -- (owner, staff sync and the system sweep) computes rows from the owner's
  -- saved state inside this definer, so a staff sync never adds rows for the
  -- organization's jurisdiction beside the member's chosen state (#14575
  -- review r4o2). Staff callers never write the saved
  -- state, and casework_sync_case_filing_deadlines never returns it to them.
  v_is_owner := (p_actor_user_id is not null and p_actor_user_id = v_case.user_id);

  select cfs.filing_state into v_saved_state
  from private.case_filing_states cfs
  where cfs.case_id = v_case.id
  for update;

  v_requested_state := case
    when v_is_owner then pg_catalog.upper(nullif(pg_catalog.btrim(coalesce(p_state, '')), ''))
    else null
  end;
  if v_is_owner
     and v_requested_state is not null
     and v_requested_state <> 'US'
     and exists (select 1 from private.reference_filing_windows w where w.jurisdiction = v_requested_state) then
    if v_saved_state is distinct from v_requested_state then
      insert into private.case_filing_states (case_id, user_id, filing_state, updated_at)
      values (v_case.id, v_case.user_id, v_requested_state, v_now)
      on conflict (case_id) do update
        set filing_state = excluded.filing_state,
            updated_at = excluded.updated_at;
      v_saved_state := v_requested_state;
    end if;
    v_state := v_requested_state;
  elsif v_saved_state is not null
     and v_saved_state <> 'US'
     and exists (select 1 from private.reference_filing_windows w where w.jurisdiction = v_saved_state) then
    v_state := v_saved_state;
  else
    v_state := v_state_info ->> 'state';
  end if;

  -- Retire every active state row this function generated that no longer
  -- applies, with an audit trail: rows for a state other than the effective
  -- one (an earlier saved state, or organization-jurisdiction rows a staff
  -- sync added before this repair) and rows whose reference window is no
  -- longer verified (Nebraska labor retaliation, #15420 r4o4). Steward-made
  -- filing deadlines (another creator or label) are untouched.
  for v_retired in
    update public.casework_deadlines d
       set status = 'waived',
           reminder_at = null,
           reminder_disposition = 'expired',
           reminder_sent_at = null
     where d.case_id = v_case.id
       and d.kind = 'filing'
       and d.status = 'active'
       and d.created_by is not distinct from v_case.user_id
       and d.label ~ '^[A-Z]{2} filing window: '
       -- A row whose latest decision is a person's own (a Steward set it
       -- active again; no reason key) stays as they left it (#15420 r6o1).
       and not exists (
         select 1 from (
           select a.metadata from public.casework_audit_events a
           where a.entity_type = 'deadline'
             and a.entity_id = d.id
             and a.event_type = 'deadline_decided'
           order by a.created_at desc, a.id desc
           limit 1
         ) latest_decision
         where latest_decision.metadata ->> 'reason' is null
       )
       and (
         v_state is null
         or d.label not like (v_state || ' filing window: %')
         or not exists (
           select 1 from private.reference_filing_windows w
           where w.jurisdiction = v_state
             and w.verification_status = 'verified'
             and w.period_value is not null
             and private.casework_filing_deadline_label(w.jurisdiction, w.rule_kind) = d.label
         )
       )
     returning d.id, d.organization_id, d.chapter_id, d.case_id,
       (v_state is not null and d.label like (v_state || ' filing window: %')) as window_withdrawn
  loop
    insert into public.casework_audit_events (
      organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
    ) values (
      v_retired.organization_id, v_retired.chapter_id, v_retired.case_id, p_actor_user_id,
      'deadline_decided', 'deadline', v_retired.id,
      pg_catalog.jsonb_build_object(
        'decision', 'waived',
        'reason', case when v_retired.window_withdrawn then 'reference_window_withdrawn' else 'filing_state_changed' end
      )
    );
    v_changed := v_changed + 1;
  end loop;

  v_zone := coalesce(v_case.time_zone, private.record_time_zone(v_case.organization_id, v_case.chapter_id, null));
  v_incident_on := coalesce(v_case.incident_date, private.local_day(v_zone, v_case.created_at));

  for v_win in
    select w.jurisdiction, w.rule_kind, w.period_value, w.period_unit
    from private.reference_filing_windows w
    where w.rule_kind = any(v_kinds)
      and w.verification_status = 'verified'
      and w.period_value is not null
      and w.period_unit is not null
      and (w.jurisdiction = 'US' or (v_state is not null and w.jurisdiction = v_state))
    order by
      case when w.jurisdiction = 'US' then 0 else 1 end,
      w.rule_kind
  loop
    v_deadline_date := private.casework_filing_window_deadline(v_incident_on, v_win.period_value, v_win.period_unit);
    continue when v_deadline_date is null;
    v_due_at := ((v_deadline_date::timestamp + interval '17 hours') at time zone v_zone);
    v_label := private.casework_filing_deadline_label(v_win.jurisdiction, v_win.rule_kind);

    -- Look up any existing row BEFORE the past-due check so a moved incident_date
    -- that places an active deadline into the past still updates and expires it.
    select * into v_existing
    from public.casework_deadlines d
    where d.case_id = v_case.id
      and d.kind = 'filing'
      and d.label = v_label
    order by d.created_at desc, d.id desc
    limit 1
    for update;

    if found then
      if v_existing.status = 'active' and v_existing.due_at is distinct from v_due_at then
        if v_due_at <= v_now then
          v_reminder_at := null;
          update public.casework_deadlines
            set due_at = v_due_at,
                reminder_at = null,
                reminder_disposition = 'expired',
                reminder_sent_at = null
            where id = v_existing.id;
        else
          v_reminder_at := case
            when v_due_at - interval '30 days' > v_now then v_due_at - interval '30 days'
            when v_due_at - interval '7 days' > v_now then v_due_at - interval '7 days'
            when v_due_at - interval '1 day' > v_now then v_due_at - interval '1 day'
            else v_now
          end;
          update public.casework_deadlines
            set due_at = v_due_at,
                reminder_at = v_reminder_at,
                reminder_disposition = null,
                reminder_sent_at = null
            where id = v_existing.id;
        end if;
        if p_actor_user_id is not null then
          insert into public.casework_audit_events (
            organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
          ) values (
            v_case.organization_id, v_case.chapter_id, v_case.id, p_actor_user_id,
            'reminder_changed', 'deadline', v_existing.id,
            pg_catalog.jsonb_build_object(
              'kind', 'filing',
              'dueAt', v_due_at,
              'reminderSet', v_reminder_at is not null
            )
          );
        end if;
        v_changed := v_changed + 1;
      elsif v_existing.status = 'waived'
         and v_due_at > v_now
         and v_state is not null
         and v_win.jurisdiction = v_state
         and (
           select a.metadata ->> 'reason'
           from public.casework_audit_events a
           where a.entity_type = 'deadline'
             and a.entity_id = v_existing.id
             and a.event_type = 'deadline_decided'
           order by a.created_at desc, a.id desc
           limit 1
         ) is not distinct from 'filing_state_changed' then
        -- When a state becomes effective again (the owner switches back, or the
        -- organization's jurisdiction returns), any caller, the minute sweep
        -- included, restores its rows with recomputed due_at and reminder_at
        --. Only a row this function waived for
        -- a state change comes back; a Steward's own waiver stands
        --.
        v_reminder_at := case
          when v_due_at - interval '30 days' > v_now then v_due_at - interval '30 days'
          when v_due_at - interval '7 days' > v_now then v_due_at - interval '7 days'
          when v_due_at - interval '1 day' > v_now then v_due_at - interval '1 day'
          else v_now
        end;
        update public.casework_deadlines
          set status = 'active',
              due_at = v_due_at,
              reminder_at = v_reminder_at,
              reminder_disposition = null,
              reminder_sent_at = null
          where id = v_existing.id;
        insert into public.casework_audit_events (
          organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
        ) values (
          v_case.organization_id, v_case.chapter_id, v_case.id, p_actor_user_id,
          'reminder_changed', 'deadline', v_existing.id,
          pg_catalog.jsonb_build_object(
            'kind', 'filing',
            'dueAt', v_due_at,
            'reminderSet', true
          )
        );
        v_changed := v_changed + 1;
      end if;
      continue;
    end if;

    continue when v_due_at <= v_now;

    v_reminder_at := case
      when v_due_at - interval '30 days' > v_now then v_due_at - interval '30 days'
      when v_due_at - interval '7 days' > v_now then v_due_at - interval '7 days'
      when v_due_at - interval '1 day' > v_now then v_due_at - interval '1 day'
      else v_now
    end;

    insert into public.casework_deadlines
      (case_id, organization_id, chapter_id, kind, label, due_at, reminder_at, created_by)
    values
      (v_case.id, v_case.organization_id, v_case.chapter_id, 'filing', v_label, v_due_at, v_reminder_at, v_case.user_id)
    returning * into v_inserted;

    if p_actor_user_id is not null then
      insert into public.casework_audit_events (
        organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
      ) values (
        v_inserted.organization_id, v_inserted.chapter_id, v_inserted.case_id, p_actor_user_id,
        'deadline_created', 'deadline', v_inserted.id,
        pg_catalog.jsonb_build_object(
          'kind', v_inserted.kind,
          'dueAt', v_inserted.due_at,
          'reminderSet', v_inserted.reminder_at is not null
        )
      );
    end if;

    v_changed := v_changed + 1;
  end loop;

  if v_changed > 0 and p_actor_user_id is not null then
    perform private.learning_casework_journal('casework_deadline_create', v_case.id);
  end if;

  return v_changed;
end;
$function$;
revoke all on function private.casework_upsert_wage_filing_deadlines_for_case(uuid, text, boolean, uuid) from public, anon, authenticated, service_role;

create or replace function private.casework_sync_wage_filing_deadlines_sweep(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_limit integer;
  v_total integer;
  v_case record;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  -- While the switch is held or off in every organization, return before
  -- scanning any case. The graph gate
  -- stays the first statement, as every case-graph writer's must.
  if not exists (
    select 1 from public.organizations o
    where o.country = 'US'
      and private.organization_feature_enabled(o.id, 'features.cases.wage_claim_deadlines')
  ) then
    return 0;
  end if;
  v_limit := least(greatest(coalesce(p_limit, 200), 1), 1000);
  v_total := 0;

  for v_case in
    select c.id
    from public.member_cases c
    join public.organizations o on o.id = c.organization_id and o.country = 'US'
    left join private.case_filing_states cfs on cfs.case_id = c.id
    cross join lateral (
      select
        private.casework_filing_window_kinds(c.case_type) as base_kinds,
        exists (
          select 1 from public.casework_retaliation_flags f
          where f.case_id = c.id and f.status in ('open', 'confirmed')
        ) as has_retaliation,
        coalesce(
          cfs.filing_state,
          private.member_filing_state(c.user_id, c.organization_id, false) ->> 'state'
        ) as effective_state,
        coalesce(c.time_zone, private.record_time_zone(c.organization_id, c.chapter_id, null)) as case_zone
    ) ctx
    where c.status = 'active'
      and c.learning_undone_at is null
      and c.incident_date is not null
      and private.organization_feature_enabled(c.organization_id, 'features.cases.wage_claim_deadlines')
      and (
        coalesce(pg_catalog.array_length(ctx.base_kinds, 1), 0) > 0
        or ctx.has_retaliation
      )
      and (exists (
        select 1 from public.casework_deadlines s
        where s.case_id = c.id
          and s.kind = 'filing'
          and s.status = 'active'
          and s.created_by is not distinct from c.user_id
          and s.label ~ '^[A-Z]{2} filing window: '
          and not exists (
            select 1 from (
              select a.metadata from public.casework_audit_events a
              where a.entity_type = 'deadline'
                and a.entity_id = s.id
                and a.event_type = 'deadline_decided'
              order by a.created_at desc, a.id desc
              limit 1
            ) latest_decision
            where latest_decision.metadata ->> 'reason' is null
          )
          and (
            ctx.effective_state is null
            or s.label not like (ctx.effective_state || ' filing window: %')
            or not exists (
              select 1 from private.reference_filing_windows rw
              where rw.jurisdiction = ctx.effective_state
                and rw.verification_status = 'verified'
                and rw.period_value is not null
                and private.casework_filing_deadline_label(rw.jurisdiction, rw.rule_kind) = s.label
            )
          )
      ) or exists (
        select 1
        from private.reference_filing_windows w
        cross join lateral (
          select
            (private.casework_filing_window_deadline(c.incident_date, w.period_value, w.period_unit)::timestamp + interval '17 hours')
              at time zone ctx.case_zone as expected_due_at,
            private.casework_filing_deadline_label(w.jurisdiction, w.rule_kind) as expected_label
        ) calc
        left join lateral (
          select d.id, d.status, d.due_at
          from public.casework_deadlines d
          where d.case_id = c.id
            and d.kind = 'filing'
            and d.label = calc.expected_label
          order by d.created_at desc, d.id desc
          limit 1
        ) latest on true
        where w.verification_status = 'verified'
          and w.period_value is not null
          and w.period_unit is not null
          and (
            w.rule_kind = any(ctx.base_kinds)
            or (ctx.has_retaliation and w.rule_kind in ('labor_retaliation', 'fair_employment'))
          )
          and (
            w.jurisdiction = 'US'
            or (ctx.effective_state is not null and w.jurisdiction = ctx.effective_state)
          )
          and calc.expected_due_at is not null
          and (
            (latest.id is null and calc.expected_due_at > pg_catalog.now())
            or (latest.status = 'active' and latest.due_at is distinct from calc.expected_due_at)
            or (
              latest.status = 'waived'
              and w.jurisdiction <> 'US'
              and calc.expected_due_at > pg_catalog.now()
              and (
                select a.metadata ->> 'reason'
                from public.casework_audit_events a
                where a.entity_type = 'deadline'
                  and a.entity_id = latest.id
                  and a.event_type = 'deadline_decided'
                order by a.created_at desc, a.id desc
                limit 1
              ) is not distinct from 'filing_state_changed'
            )
          )
      ))
    order by c.created_at desc, c.id
    limit v_limit
  loop
    v_total := v_total + private.casework_upsert_wage_filing_deadlines_for_case(v_case.id, null, true, null);
  end loop;

  return v_total;
end;
$function$;
revoke all on function private.casework_sync_wage_filing_deadlines_sweep(integer) from public, anon, authenticated, service_role;

do $inventory$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;

commit;
