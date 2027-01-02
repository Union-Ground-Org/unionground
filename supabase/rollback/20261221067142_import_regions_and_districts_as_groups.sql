-- Rollback for supabase/migrations/20261221067142_import_regions_and_districts_as_groups.sql (#9491, S6).
-- Restores the two import functions and removes the four helpers and the two
-- columns that remember an import. Groups and chapters an import placed stay where
-- they are: they are the organization's own. Only the memory of their keys goes, so
-- a later import knows them by name.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('private.org_structure_validate(uuid,jsonb)', '93d681b7619289082f8482a4f98ea32a'),
    ('public.import_organization_structure(text,jsonb,boolean,text)', '008167c310a813ced1e2c3c00d5be700'),
    ('private.organization_group_path(uuid,uuid)', 'a6ff28eeeb76383ea7b053e1eb4b907d'),
    ('private.org_structure_validate_groups(jsonb,jsonb)', 'b0c7a8fac0459717a2837a04493aef6c'),
    ('private.org_structure_group_plan(uuid,jsonb)', 'ac48bc8437e86555aa81b3c3255de383'),
    ('private.org_structure_write_groups(uuid,jsonb,uuid)', '8a5f13e9f0e51f1cc0c42edabb131cd2')
  ) as stored(signature, body_hash) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature))
        is distinct from reviewed.body_hash then
      raise exception 'not the definition this migration installed: %', reviewed.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
end;
$guard$;

create or replace function private.org_structure_validate(p_organization_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  errors jsonb;
  warnings jsonb;
  counts jsonb;
  keys jsonb;
  identities jsonb;
  chapter_keys jsonb;
  section_keys jsonb;
  event_keys jsonb;
  consent text;
  attestation jsonb;
  entry jsonb;
  node jsonb;
  child jsonb;
  blocks jsonb;
  extra text[];
  kind text;
  base text;
  node_path text;
  child_path text;
  key_text text;
  parent_text text;
  address text;
  hops integer;
  chapter_rows integer;
  node_rows integer;
  contact_rows integer;
  note_rows integer;
  metric_rows integer;
  xref_rows integer;
  section_rows integer;
  block_rows integer;
  event_rows integer;
  bound integer;
  unresolved integer;
begin
  errors := '[]'::jsonb;
  warnings := '[]'::jsonb;
  keys := pg_catalog.jsonb_build_object('union', '{}'::jsonb, 'agency', '{}'::jsonb);
  identities := pg_catalog.jsonb_build_object('union', '{}'::jsonb, 'agency', '{}'::jsonb);
  chapter_keys := '{}'::jsonb;
  section_keys := '{}'::jsonb;
  event_keys := '{}'::jsonb;
  chapter_rows := 0; node_rows := 0; contact_rows := 0; note_rows := 0;
  metric_rows := 0; xref_rows := 0; section_rows := 0; block_rows := 0; event_rows := 0;
  bound := 0; unresolved := 0;
  consent := 'not_obtained';

  if p_payload is null or pg_catalog.jsonb_typeof(p_payload) <> 'object' then
    errors := private.org_structure_note(errors, '', 'payload_not_object', 'the payload must be a JSON object');
    return pg_catalog.jsonb_build_object('errors', errors, 'warnings', warnings,
      'counts', '{}'::jsonb, 'identity', pg_catalog.jsonb_build_object('bound', 0, 'unresolved', 0));
  end if;
  if pg_catalog.octet_length(p_payload::text) > 4194304 then
    errors := private.org_structure_note(errors, '', 'payload_too_large', 'the payload is larger than 4 MB');
    return pg_catalog.jsonb_build_object('errors', errors, 'warnings', warnings,
      'counts', '{}'::jsonb, 'identity', pg_catalog.jsonb_build_object('bound', 0, 'unresolved', 0));
  end if;

  extra := private.org_structure_extra_keys(p_payload, array[
    'schemaVersion', 'selectedHat', 'dryRun', 'attestation', 'sources',
    'chapters', 'charts', 'referenceSections', 'timelineEvents', 'topicSeeds']);
  if pg_catalog.array_length(extra, 1) is not null then
    errors := private.org_structure_note(errors, '', 'unknown_property', 'unknown top-level property');
  end if;
  if (p_payload ->> 'schemaVersion') is distinct from 'org-structure/1' then
    errors := private.org_structure_note(errors, 'schemaVersion', 'schema_version', 'schemaVersion must be org-structure/1');
  end if;
  if p_payload ? 'dryRun' and pg_catalog.jsonb_typeof(p_payload -> 'dryRun') <> 'boolean' then
    errors := private.org_structure_note(errors, 'dryRun', 'not_boolean', 'dryRun must be a boolean');
  end if;

  -- Attestation: who supplied this content, when, under what authority, and
  -- whether the named people agreed to be published to members.
  attestation := p_payload -> 'attestation';
  if attestation is null or pg_catalog.jsonb_typeof(attestation) <> 'object' then
    errors := private.org_structure_note(errors, 'attestation', 'attestation_required',
      'an import must name who supplied the content and under what authority');
  else
    extra := private.org_structure_extra_keys(attestation, array[
      'suppliedBy', 'suppliedOn', 'authority', 'personalContactConsent', 'consentNote']);
    if pg_catalog.array_length(extra, 1) is not null then
      errors := private.org_structure_note(errors, 'attestation', 'unknown_property', 'unknown attestation property');
    end if;
    if not private.org_structure_text_ok(attestation -> 'suppliedBy', 1, 160) then
      errors := private.org_structure_note(errors, 'attestation.suppliedBy', 'invalid_text', 'suppliedBy must be 1-160 characters');
    end if;
    if not private.org_structure_date_ok(attestation -> 'suppliedOn') then
      errors := private.org_structure_note(errors, 'attestation.suppliedOn', 'invalid_date', 'suppliedOn must be a date');
    end if;
    if not private.org_structure_text_ok(attestation -> 'authority', 1, 240) then
      errors := private.org_structure_note(errors, 'attestation.authority', 'invalid_text', 'authority must be 1-240 characters');
    end if;
    if (attestation ->> 'personalContactConsent') is null
       or (attestation ->> 'personalContactConsent') not in ('obtained', 'not_obtained', 'mixed') then
      errors := private.org_structure_note(errors, 'attestation.personalContactConsent', 'invalid_enum',
        'personalContactConsent must be obtained, not_obtained or mixed');
    else
      consent := attestation ->> 'personalContactConsent';
    end if;
    if attestation ? 'consentNote' and not private.org_structure_text_ok(attestation -> 'consentNote', 1, 500) then
      errors := private.org_structure_note(errors, 'attestation.consentNote', 'invalid_text', 'consentNote must be 1-500 characters');
    end if;
  end if;

  -- Sources
  if p_payload ? 'sources' then
    if pg_catalog.jsonb_typeof(p_payload -> 'sources') <> 'array' then
      errors := private.org_structure_note(errors, 'sources', 'not_array', 'sources must be an array');
    else
      for idx in 0 .. pg_catalog.jsonb_array_length(p_payload -> 'sources') - 1 loop
        entry := (p_payload -> 'sources') -> idx;
        base := 'sources[' || idx || ']';
        if pg_catalog.jsonb_typeof(entry) <> 'object' then
          errors := private.org_structure_note(errors, base, 'not_object', 'a source must be an object');
          continue;
        end if;
        extra := private.org_structure_extra_keys(entry, array['sourceLabel', 'sourceAsOf']);
        if pg_catalog.array_length(extra, 1) is not null then
          errors := private.org_structure_note(errors, base, 'unknown_property', 'unknown source property');
        end if;
        if not private.org_structure_text_ok(entry -> 'sourceLabel', 1, 180) then
          errors := private.org_structure_note(errors, base || '.sourceLabel', 'invalid_text', 'sourceLabel must be 1-180 characters');
        end if;
        if not private.org_structure_date_ok(entry -> 'sourceAsOf') then
          errors := private.org_structure_note(errors, base || '.sourceAsOf', 'invalid_date', 'sourceAsOf must be a date');
        end if;
      end loop;
    end if;
  end if;

  -- Chapters. public.chapters.id is a repository-wide identifier while slug is
  -- unique per organization, so a key another organization already owns is a
  -- refusal, never a silent bind to someone else's chapter.
  if p_payload ? 'chapters' then
    if pg_catalog.jsonb_typeof(p_payload -> 'chapters') <> 'array' then
      errors := private.org_structure_note(errors, 'chapters', 'not_array', 'chapters must be an array');
    else
      for idx in 0 .. pg_catalog.jsonb_array_length(p_payload -> 'chapters') - 1 loop
        entry := (p_payload -> 'chapters') -> idx;
        base := 'chapters[' || idx || ']';
        if pg_catalog.jsonb_typeof(entry) <> 'object' then
          errors := private.org_structure_note(errors, base, 'not_object', 'a chapter must be an object');
          continue;
        end if;
        extra := private.org_structure_extra_keys(entry, array[
          'chapterKey', 'name', 'region', 'chapterClass', 'orderIndex']);
        if pg_catalog.array_length(extra, 1) is not null then
          errors := private.org_structure_note(errors, base, 'unknown_property', 'unknown chapter property');
        end if;
        key_text := entry ->> 'chapterKey';
        if key_text is null or key_text !~ '^[a-z0-9][a-z0-9-]{0,39}$' then
          errors := private.org_structure_note(errors, base || '.chapterKey', 'invalid_key', 'chapterKey must be a lowercase slug');
          continue;
        end if;
        if chapter_keys ? key_text then
          errors := private.org_structure_note(errors, base || '.chapterKey', 'duplicate_key', 'chapterKey is used twice');
        end if;
        chapter_keys := pg_catalog.jsonb_set(chapter_keys, array[key_text], 'true'::jsonb, true);
        if not private.org_structure_text_ok(entry -> 'name', 1, 120) then
          errors := private.org_structure_note(errors, base || '.name', 'invalid_text', 'name must be 1-120 characters');
        end if;
        if entry ? 'region' and not private.org_structure_text_ok(entry -> 'region', 1, 120) then
          errors := private.org_structure_note(errors, base || '.region', 'invalid_text', 'region must be 1-120 characters');
        end if;
        if entry ? 'chapterClass' and (entry ->> 'chapterClass') not in ('public', 'other') then
          errors := private.org_structure_note(errors, base || '.chapterClass', 'invalid_enum', 'chapterClass must be public or other');
        end if;
        if not private.org_structure_int_ok(entry -> 'orderIndex', 1, 10000) then
          errors := private.org_structure_note(errors, base || '.orderIndex', 'invalid_integer', 'orderIndex must be 1-10000');
        end if;
        if exists (
          select 1 from public.chapters c
          where c.id = key_text and c.organization_id is distinct from p_organization_id
        ) then
          errors := private.org_structure_note(errors, base || '.chapterKey', 'chapter_key_taken',
            'this chapter key already identifies a chapter outside this organization');
        end if;
        chapter_rows := chapter_rows + 1;
      end loop;
    end if;
  end if;

  -- Charts. Pass one validates each node on its own and records its key and
  -- its parent's key; pass two resolves the tree and the cross-chart tags.
  if p_payload ? 'charts' then
    if pg_catalog.jsonb_typeof(p_payload -> 'charts') <> 'object' then
      errors := private.org_structure_note(errors, 'charts', 'not_object', 'charts must be an object');
    else
      extra := private.org_structure_extra_keys(p_payload -> 'charts', array['union', 'agency']);
      if pg_catalog.array_length(extra, 1) is not null then
        errors := private.org_structure_note(errors, 'charts', 'unknown_property', 'a chart kind must be union or agency');
      end if;
      foreach kind in array array['union', 'agency'] loop
        if not (coalesce(p_payload -> 'charts', '{}'::jsonb) ? kind) then continue; end if;
        if pg_catalog.jsonb_typeof((p_payload -> 'charts') -> kind) <> 'object'
           or pg_catalog.jsonb_typeof(((p_payload -> 'charts') -> kind) -> 'nodes') <> 'array' then
          errors := private.org_structure_note(errors, 'charts.' || kind, 'not_object', 'a chart must carry a nodes array');
          continue;
        end if;
        extra := private.org_structure_extra_keys((p_payload -> 'charts') -> kind, array['nodes']);
        if pg_catalog.array_length(extra, 1) is not null then
          errors := private.org_structure_note(errors, 'charts.' || kind, 'unknown_property',
            'a chart carries nodes only; masthead text is the root node label, subtitle and source');
        end if;
        if pg_catalog.jsonb_array_length(((p_payload -> 'charts') -> kind) -> 'nodes') > 5000 then
          errors := private.org_structure_note(errors, 'charts.' || kind || '.nodes', 'too_many_nodes', 'a chart carries at most 5000 nodes');
          continue;
        end if;
        for idx in 0 .. pg_catalog.jsonb_array_length(((p_payload -> 'charts') -> kind) -> 'nodes') - 1 loop
          node := (((p_payload -> 'charts') -> kind) -> 'nodes') -> idx;
          node_path := 'charts.' || kind || '.nodes[' || idx || ']';
          if pg_catalog.jsonb_typeof(node) <> 'object' then
            errors := private.org_structure_note(errors, node_path, 'not_object', 'a node must be an object');
            continue;
          end if;
          extra := private.org_structure_extra_keys(node, array[
            'nodeKey', 'parentKey', 'nodeKind', 'chapterKey', 'label', 'subtitle', 'badge',
            'roleClass', 'vacant', 'collapsedByDefault', 'reportsToLabel', 'chipLabel',
            'sortOrder', 'memberUserId', 'sourceLabel', 'sourceAsOf',
            'notes', 'metrics', 'contacts', 'crossReferences']);
          if pg_catalog.array_length(extra, 1) is not null then
            errors := private.org_structure_note(errors, node_path, 'unknown_property', 'unknown node property');
          end if;
          key_text := node ->> 'nodeKey';
          if key_text is null or key_text !~ '^[a-z0-9][a-z0-9_.-]{0,79}$' then
            errors := private.org_structure_note(errors, node_path || '.nodeKey', 'invalid_key', 'nodeKey must be a lowercase key');
            continue;
          end if;
          if (keys -> kind) ? key_text then
            errors := private.org_structure_note(errors, node_path || '.nodeKey', 'duplicate_key', 'nodeKey is used twice in this chart');
          end if;
          keys := pg_catalog.jsonb_set(keys, array[kind, key_text],
            pg_catalog.to_jsonb(coalesce(node ->> 'parentKey', '')), true);
          node_rows := node_rows + 1;

          if (node ->> 'nodeKind') is null or (node ->> 'nodeKind') not in
             ('organization', 'division', 'chapter', 'team', 'role', 'person') then
            errors := private.org_structure_note(errors, node_path || '.nodeKind', 'invalid_enum', 'unknown node kind');
          end if;
          if not private.org_structure_text_ok(node -> 'label', 1, 160) then
            errors := private.org_structure_note(errors, node_path || '.label', 'invalid_text', 'label must be 1-160 characters');
          end if;
          if node ? 'subtitle' and pg_catalog.jsonb_typeof(node -> 'subtitle') <> 'null'
             and not private.org_structure_text_ok(node -> 'subtitle', 1, 240) then
            errors := private.org_structure_note(errors, node_path || '.subtitle', 'invalid_text', 'subtitle must be 1-240 characters');
          end if;
          if node ? 'badge' and pg_catalog.jsonb_typeof(node -> 'badge') <> 'null'
             and not private.org_structure_text_ok(node -> 'badge', 1, 80) then
            errors := private.org_structure_note(errors, node_path || '.badge', 'invalid_text', 'badge must be 1-80 characters');
          end if;
          if node ? 'reportsToLabel' and pg_catalog.jsonb_typeof(node -> 'reportsToLabel') <> 'null'
             and not private.org_structure_text_ok(node -> 'reportsToLabel', 1, 160) then
            errors := private.org_structure_note(errors, node_path || '.reportsToLabel', 'invalid_text', 'reportsToLabel must be 1-160 characters');
          end if;
          if node ? 'chipLabel' and pg_catalog.jsonb_typeof(node -> 'chipLabel') <> 'null'
             and not private.org_structure_text_ok(node -> 'chipLabel', 1, 120) then
            errors := private.org_structure_note(errors, node_path || '.chipLabel', 'invalid_text', 'chipLabel must be 1-120 characters');
          end if;
          if node ? 'sourceLabel' and pg_catalog.jsonb_typeof(node -> 'sourceLabel') <> 'null'
             and not private.org_structure_text_ok(node -> 'sourceLabel', 1, 180) then
            errors := private.org_structure_note(errors, node_path || '.sourceLabel', 'invalid_text', 'sourceLabel must be 1-180 characters');
          end if;
          if node ? 'sourceAsOf' and pg_catalog.jsonb_typeof(node -> 'sourceAsOf') <> 'null'
             and not private.org_structure_date_ok(node -> 'sourceAsOf') then
            errors := private.org_structure_note(errors, node_path || '.sourceAsOf', 'invalid_date', 'sourceAsOf must be a date');
          end if;
          if node ? 'roleClass' and pg_catalog.jsonb_typeof(node -> 'roleClass') <> 'null'
             and (node ->> 'roleClass') not in ('regional', 'support', 'director', 'functional', 'vacant') then
            errors := private.org_structure_note(errors, node_path || '.roleClass', 'invalid_enum', 'unknown role class');
          end if;
          if node ? 'vacant' and pg_catalog.jsonb_typeof(node -> 'vacant') <> 'boolean' then
            errors := private.org_structure_note(errors, node_path || '.vacant', 'not_boolean', 'vacant must be a boolean');
          end if;
          if node ? 'collapsedByDefault' and pg_catalog.jsonb_typeof(node -> 'collapsedByDefault') <> 'boolean' then
            errors := private.org_structure_note(errors, node_path || '.collapsedByDefault', 'not_boolean', 'collapsedByDefault must be a boolean');
          end if;
          if node ? 'sortOrder' and not private.org_structure_int_ok(node -> 'sortOrder', -100000, 100000) then
            errors := private.org_structure_note(errors, node_path || '.sortOrder', 'sort_order', 'sortOrder is out of range');
          end if;

          -- Chapter reference: either a chapter this payload creates, or one the
          -- organization already owns.
          if node ? 'chapterKey' and pg_catalog.jsonb_typeof(node -> 'chapterKey') <> 'null' then
            key_text := node ->> 'chapterKey';
            if not (chapter_keys ? key_text) and not exists (
              select 1 from public.chapters c
              where c.organization_id = p_organization_id and (c.slug = key_text or c.id = key_text)
            ) then
              errors := private.org_structure_note(errors, node_path || '.chapterKey', 'unknown_chapter',
                'chapterKey names no chapter of this organization and none this payload creates');
            end if;
          end if;

          -- Identity. Explicit, verified, and person-only; anything else stays
          -- unresolved rather than guessed.
          if node ? 'memberUserId' and pg_catalog.jsonb_typeof(node -> 'memberUserId') <> 'null' then
            if not private.org_structure_uuid_ok(node -> 'memberUserId') then
              errors := private.org_structure_note(errors, node_path || '.memberUserId', 'invalid_uuid', 'memberUserId must be a uuid');
            elsif (node ->> 'nodeKind') is distinct from 'person' then
              errors := private.org_structure_note(errors, node_path || '.memberUserId', 'identity_not_person',
                'only a person node can carry a member identity');
            elsif not exists (
              select 1 from public.organization_memberships m
              where m.organization_id = p_organization_id
                and m.user_id = (node ->> 'memberUserId')::uuid
                and m.status = 'active'
            ) then
              errors := private.org_structure_note(errors, node_path || '.memberUserId', 'unknown_member',
                'memberUserId is not an active member of this organization');
            elsif (identities -> kind) ? (node ->> 'memberUserId') then
              errors := private.org_structure_note(errors, node_path || '.memberUserId', 'duplicate_identity',
                'this member is already bound to another node of this chart');
            else
              identities := pg_catalog.jsonb_set(identities, array[kind, node ->> 'memberUserId'], 'true'::jsonb, true);
              bound := bound + 1;
            end if;
          elsif (node ->> 'nodeKind') = 'person' then
            unresolved := unresolved + 1;
          end if;

          -- Contacts
          if node ? 'contacts' then
            if pg_catalog.jsonb_typeof(node -> 'contacts') <> 'array' then
              errors := private.org_structure_note(errors, node_path || '.contacts', 'not_array', 'contacts must be an array');
            elsif pg_catalog.jsonb_array_length(node -> 'contacts') > 20 then
              errors := private.org_structure_note(errors, node_path || '.contacts', 'too_many', 'a node carries at most 20 contacts');
            else
              for jdx in 0 .. pg_catalog.jsonb_array_length(node -> 'contacts') - 1 loop
                child := (node -> 'contacts') -> jdx;
                child_path := node_path || '.contacts[' || jdx || ']';
                if pg_catalog.jsonb_typeof(child) <> 'object' then
                  errors := private.org_structure_note(errors, child_path, 'not_object', 'a contact must be an object');
                  continue;
                end if;
                if child ? 'sortOrder' and not private.org_structure_int_ok(child -> 'sortOrder', -100000, 100000) then
                  errors := private.org_structure_note(errors, child_path || '.sortOrder', 'sort_order', 'sortOrder is out of range');
                end if;
                extra := private.org_structure_extra_keys(child, array[
                  'contactKind', 'contactValue', 'dialHref', 'confirmationState',
                  'contactVisibility', 'isPersonalAddress', 'consentSource', 'sortOrder']);
                if pg_catalog.array_length(extra, 1) is not null then
                  errors := private.org_structure_note(errors, child_path, 'unknown_property', 'unknown contact property');
                end if;
                if (child ->> 'contactKind') not in ('email', 'phone') or (child ->> 'contactKind') is null then
                  errors := private.org_structure_note(errors, child_path || '.contactKind', 'invalid_enum', 'contactKind must be email or phone');
                end if;
                if not private.org_structure_text_ok(child -> 'contactValue', 3, 254) then
                  errors := private.org_structure_note(errors, child_path || '.contactValue', 'invalid_text', 'contactValue must be 3-254 characters');
                elsif (child ->> 'contactKind') = 'email'
                      and (child ->> 'contactValue') !~* '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$' then
                  errors := private.org_structure_note(errors, child_path || '.contactValue', 'invalid_email', 'contactValue is not an email address');
                end if;
                if child ? 'dialHref' and (child ->> 'dialHref') !~ '^[+0-9][0-9 ().-]{2,39}$' then
                  errors := private.org_structure_note(errors, child_path || '.dialHref', 'invalid_dial', 'dialHref must be a dialable number');
                end if;
                if child ? 'confirmationState'
                   and (child ->> 'confirmationState') not in ('confirmed', 'unconfirmed', 'not_listed') then
                  errors := private.org_structure_note(errors, child_path || '.confirmationState', 'invalid_enum', 'unknown confirmation state');
                end if;
                if child ? 'contactVisibility' and (
                   (child ->> 'contactVisibility') is null
                   or (child ->> 'contactVisibility') not in ('members', 'staff', 'private')) then
                  errors := private.org_structure_note(errors, child_path || '.contactVisibility', 'invalid_enum',
                    'contactVisibility must be members, staff or private');
                end if;
                if child ? 'isPersonalAddress' and pg_catalog.jsonb_typeof(child -> 'isPersonalAddress') <> 'boolean' then
                  errors := private.org_structure_note(errors, child_path || '.isPersonalAddress', 'not_boolean', 'isPersonalAddress must be a boolean');
                end if;
                if child ? 'consentSource' and not private.org_structure_text_ok(child -> 'consentSource', 1, 240) then
                  errors := private.org_structure_note(errors, child_path || '.consentSource', 'invalid_text', 'consentSource must be 1-240 characters');
                end if;
                -- A personal address may not be published to members unless the
                -- attestation records that the named people agreed to it.
                if (child ->> 'contactVisibility') = 'members'
                   and (child -> 'isPersonalAddress') = 'true'::jsonb
                   and consent <> 'obtained' then
                  errors := private.org_structure_note(errors, child_path, 'personal_contact_without_consent',
                    'a personal address cannot be published to members without recorded consent');
                end if;
                -- Publishing an employer mailbox as a union contact channel is a
                -- decision about the member's employer relationship, so the
                -- report says so instead of letting it pass silently.
                address := pg_catalog.lower(coalesce(child ->> 'contactValue', ''));
                if (child ->> 'contactKind') = 'email' and (child ->> 'contactVisibility') = 'members'
                   and address ~ '@([a-z0-9-]+\.)*(gov|mil)$' then
                  warnings := private.org_structure_note(warnings, child_path, 'employer_domain_contact',
                    'this member-visible address is an employer or government mailbox');
                end if;
                contact_rows := contact_rows + 1;
              end loop;
            end if;
          end if;

          -- Notes
          if node ? 'notes' then
            if pg_catalog.jsonb_typeof(node -> 'notes') <> 'array' then
              errors := private.org_structure_note(errors, node_path || '.notes', 'not_array', 'notes must be an array');
            elsif pg_catalog.jsonb_array_length(node -> 'notes') > 40 then
              errors := private.org_structure_note(errors, node_path || '.notes', 'too_many', 'a node carries at most 40 notes');
            else
              for jdx in 0 .. pg_catalog.jsonb_array_length(node -> 'notes') - 1 loop
                child := (node -> 'notes') -> jdx;
                child_path := node_path || '.notes[' || jdx || ']';
                if pg_catalog.jsonb_typeof(child) <> 'object' then
                  errors := private.org_structure_note(errors, child_path, 'not_object', 'a note must be an object');
                  continue;
                end if;
                if child ? 'sortOrder' and not private.org_structure_int_ok(child -> 'sortOrder', -100000, 100000) then
                  errors := private.org_structure_note(errors, child_path || '.sortOrder', 'sort_order', 'sortOrder is out of range');
                end if;
                extra := private.org_structure_extra_keys(child, array['noteKind', 'body', 'sortOrder']);
                if pg_catalog.array_length(extra, 1) is not null then
                  errors := private.org_structure_note(errors, child_path, 'unknown_property', 'unknown note property');
                end if;
                if child ? 'noteKind' and (child ->> 'noteKind') not in ('note', 'address', 'prose_line') then
                  errors := private.org_structure_note(errors, child_path || '.noteKind', 'invalid_enum', 'unknown note kind');
                end if;
                if not private.org_structure_text_ok(child -> 'body', 1, 500) then
                  errors := private.org_structure_note(errors, child_path || '.body', 'invalid_text', 'body must be 1-500 characters');
                end if;
                note_rows := note_rows + 1;
              end loop;
            end if;
          end if;

          -- Metrics
          if node ? 'metrics' then
            if pg_catalog.jsonb_typeof(node -> 'metrics') <> 'array' then
              errors := private.org_structure_note(errors, node_path || '.metrics', 'not_array', 'metrics must be an array');
            elsif pg_catalog.jsonb_array_length(node -> 'metrics') > 20 then
              errors := private.org_structure_note(errors, node_path || '.metrics', 'too_many', 'a node carries at most 20 metrics');
            else
              for jdx in 0 .. pg_catalog.jsonb_array_length(node -> 'metrics') - 1 loop
                child := (node -> 'metrics') -> jdx;
                child_path := node_path || '.metrics[' || jdx || ']';
                if pg_catalog.jsonb_typeof(child) <> 'object' then
                  errors := private.org_structure_note(errors, child_path, 'not_object', 'a metric must be an object');
                  continue;
                end if;
                if child ? 'sortOrder' and not private.org_structure_int_ok(child -> 'sortOrder', -100000, 100000) then
                  errors := private.org_structure_note(errors, child_path || '.sortOrder', 'sort_order', 'sortOrder is out of range');
                end if;
                extra := private.org_structure_extra_keys(child, array[
                  'metricKey', 'metricLabel', 'metricValue', 'metricUnit', 'sortOrder']);
                if pg_catalog.array_length(extra, 1) is not null then
                  errors := private.org_structure_note(errors, child_path, 'unknown_property', 'unknown metric property');
                end if;
                if (child ->> 'metricKey') is null or (child ->> 'metricKey') !~ '^[a-z0-9][a-z0-9_]{0,39}$' then
                  errors := private.org_structure_note(errors, child_path || '.metricKey', 'invalid_key', 'metricKey must be a lowercase key');
                end if;
                if pg_catalog.jsonb_typeof(child -> 'metricValue') <> 'number' then
                  errors := private.org_structure_note(errors, child_path || '.metricValue', 'not_number', 'metricValue must be a number');
                end if;
                if child ? 'metricUnit' and pg_catalog.jsonb_typeof(child -> 'metricUnit') <> 'null'
                   and (child ->> 'metricUnit') not in ('count', 'percent', 'currency_cents') then
                  errors := private.org_structure_note(errors, child_path || '.metricUnit', 'invalid_enum', 'unknown metric unit');
                end if;
                metric_rows := metric_rows + 1;
              end loop;
            end if;
          end if;
        end loop;
      end loop;

      -- Pass two: parents, depth and the context-only cross-reference tags.
      foreach kind in array array['union', 'agency'] loop
        if not ((p_payload -> 'charts') ? kind)
           or pg_catalog.jsonb_typeof(((p_payload -> 'charts') -> kind) -> 'nodes') <> 'array' then
          continue;
        end if;
        for idx in 0 .. pg_catalog.jsonb_array_length(((p_payload -> 'charts') -> kind) -> 'nodes') - 1 loop
          node := (((p_payload -> 'charts') -> kind) -> 'nodes') -> idx;
          node_path := 'charts.' || kind || '.nodes[' || idx || ']';
          if pg_catalog.jsonb_typeof(node) <> 'object' then continue; end if;
          key_text := node ->> 'nodeKey';
          parent_text := node ->> 'parentKey';
          if parent_text is not null then
            if parent_text = key_text then
              errors := private.org_structure_note(errors, node_path || '.parentKey', 'self_parent', 'a node cannot be its own parent');
            elsif not ((keys -> kind) ? parent_text) then
              errors := private.org_structure_note(errors, node_path || '.parentKey', 'unknown_parent',
                'parentKey names no node of this chart');
            else
              -- Walk up. A chain that does not end within 32 hops is either a
              -- cycle or deeper than any chart this import supports.
              hops := 0;
              while parent_text is not null and parent_text <> '' and hops < 32 loop
                if parent_text = key_text then
                  errors := private.org_structure_note(errors, node_path || '.parentKey', 'cycle', 'this parent chain is a cycle');
                  exit;
                end if;
                parent_text := (keys -> kind) ->> parent_text;
                hops := hops + 1;
              end loop;
              if hops >= 32 then
                errors := private.org_structure_note(errors, node_path || '.parentKey', 'chain_too_deep',
                  'a parent chain is bounded at 32 levels');
              end if;
            end if;
          end if;
          if node ? 'crossReferences' then
            if pg_catalog.jsonb_typeof(node -> 'crossReferences') <> 'array' then
              errors := private.org_structure_note(errors, node_path || '.crossReferences', 'not_array', 'crossReferences must be an array');
            elsif pg_catalog.jsonb_array_length(node -> 'crossReferences') > 10 then
              errors := private.org_structure_note(errors, node_path || '.crossReferences', 'too_many', 'a node carries at most 10 cross-references');
            else
              for jdx in 0 .. pg_catalog.jsonb_array_length(node -> 'crossReferences') - 1 loop
                child := (node -> 'crossReferences') -> jdx;
                child_path := node_path || '.crossReferences[' || jdx || ']';
                if pg_catalog.jsonb_typeof(child) <> 'object' then
                  errors := private.org_structure_note(errors, child_path, 'not_object', 'a cross-reference must be an object');
                  continue;
                end if;
                if child ? 'sortOrder' and not private.org_structure_int_ok(child -> 'sortOrder', -100000, 100000) then
                  errors := private.org_structure_note(errors, child_path || '.sortOrder', 'sort_order', 'sortOrder is out of range');
                end if;
                extra := private.org_structure_extra_keys(child, array[
                  'referenceKind', 'label', 'targetNodeKey', 'sortOrder']);
                if pg_catalog.array_length(extra, 1) is not null then
                  errors := private.org_structure_note(errors, child_path, 'unknown_property', 'unknown cross-reference property');
                end if;
                if (child ->> 'referenceKind') is null
                   or (child ->> 'referenceKind') not in ('bargaining_unit', 'context_note') then
                  errors := private.org_structure_note(errors, child_path || '.referenceKind', 'invalid_enum', 'unknown cross-reference kind');
                end if;
                if not private.org_structure_text_ok(child -> 'label', 1, 120) then
                  errors := private.org_structure_note(errors, child_path || '.label', 'invalid_text', 'label must be 1-120 characters');
                end if;
                -- A tag points at the other structure or at nothing. It is
                -- context only and confers no authority or representation.
                if child ? 'targetNodeKey' and pg_catalog.jsonb_typeof(child -> 'targetNodeKey') <> 'null' then
                  if not ((keys -> (case when kind = 'union' then 'agency' else 'union' end)) ? (child ->> 'targetNodeKey')) then
                    errors := private.org_structure_note(errors, child_path || '.targetNodeKey', 'unknown_cross_reference_target',
                      'targetNodeKey must name a node of the other chart in this payload');
                  end if;
                end if;
                xref_rows := xref_rows + 1;
              end loop;
            end if;
          end if;
        end loop;
      end loop;
    end if;
  end if;

  -- Reference sections and their block trees
  if p_payload ? 'referenceSections' then
    if pg_catalog.jsonb_typeof(p_payload -> 'referenceSections') <> 'array' then
      errors := private.org_structure_note(errors, 'referenceSections', 'not_array', 'referenceSections must be an array');
    elsif pg_catalog.jsonb_array_length(p_payload -> 'referenceSections') > 40 then
      errors := private.org_structure_note(errors, 'referenceSections', 'too_many', 'an import carries at most 40 reference sections');
    else
      for idx in 0 .. pg_catalog.jsonb_array_length(p_payload -> 'referenceSections') - 1 loop
        entry := (p_payload -> 'referenceSections') -> idx;
        base := 'referenceSections[' || idx || ']';
        if pg_catalog.jsonb_typeof(entry) <> 'object' then
          errors := private.org_structure_note(errors, base, 'not_object', 'a reference section must be an object');
          continue;
        end if;
        extra := private.org_structure_extra_keys(entry, array[
          'chartKind', 'sectionKey', 'tabLabel', 'panelTitle', 'sortOrder',
          'sourceLabel', 'sourceAsOf', 'blocks']);
        if pg_catalog.array_length(extra, 1) is not null then
          errors := private.org_structure_note(errors, base, 'unknown_property', 'unknown reference section property');
        end if;
        if (entry ->> 'chartKind') is null or (entry ->> 'chartKind') not in ('union', 'agency') then
          errors := private.org_structure_note(errors, base || '.chartKind', 'invalid_enum', 'chartKind must be union or agency');
        end if;
        key_text := entry ->> 'sectionKey';
        if key_text is null or key_text !~ '^[a-z0-9][a-z0-9_-]{0,39}$' then
          errors := private.org_structure_note(errors, base || '.sectionKey', 'invalid_key', 'sectionKey must be a lowercase key');
        else
          key_text := coalesce(entry ->> 'chartKind', '?') || '/' || key_text;
          if section_keys ? key_text then
            errors := private.org_structure_note(errors, base || '.sectionKey', 'duplicate_key', 'this chart already carries that sectionKey');
          end if;
          section_keys := pg_catalog.jsonb_set(section_keys, array[key_text], 'true'::jsonb, true);
        end if;
        if not private.org_structure_text_ok(entry -> 'tabLabel', 1, 80) then
          errors := private.org_structure_note(errors, base || '.tabLabel', 'invalid_text', 'tabLabel must be 1-80 characters');
        end if;
        if entry ? 'panelTitle' and not private.org_structure_text_ok(entry -> 'panelTitle', 1, 180) then
          errors := private.org_structure_note(errors, base || '.panelTitle', 'invalid_text', 'panelTitle must be 1-180 characters');
        end if;
        if entry ? 'sourceLabel' and not private.org_structure_text_ok(entry -> 'sourceLabel', 1, 180) then
          errors := private.org_structure_note(errors, base || '.sourceLabel', 'invalid_text', 'sourceLabel must be 1-180 characters');
        end if;
        if entry ? 'sourceAsOf' and not private.org_structure_date_ok(entry -> 'sourceAsOf') then
          errors := private.org_structure_note(errors, base || '.sourceAsOf', 'invalid_date', 'sourceAsOf must be a date');
        end if;
        if entry ? 'sortOrder' and not private.org_structure_int_ok(entry -> 'sortOrder', -100000, 100000) then
          errors := private.org_structure_note(errors, base || '.sortOrder', 'sort_order', 'sortOrder is out of range');
        end if;
        blocks := private.org_structure_validate_blocks(coalesce(entry -> 'blocks', '[]'::jsonb), base || '.blocks', 0, errors);
        errors := blocks -> 'errors';
        block_rows := block_rows + (blocks ->> 'count')::integer;
        section_rows := section_rows + 1;
      end loop;
    end if;
  end if;

  -- Timeline events, including the organization-attributed payroll rows
  if p_payload ? 'timelineEvents' then
    if pg_catalog.jsonb_typeof(p_payload -> 'timelineEvents') <> 'array' then
      errors := private.org_structure_note(errors, 'timelineEvents', 'not_array', 'timelineEvents must be an array');
    elsif pg_catalog.jsonb_array_length(p_payload -> 'timelineEvents') > 5000 then
      errors := private.org_structure_note(errors, 'timelineEvents', 'too_many', 'an import carries at most 5000 timeline events');
    else
      for idx in 0 .. pg_catalog.jsonb_array_length(p_payload -> 'timelineEvents') - 1 loop
        entry := (p_payload -> 'timelineEvents') -> idx;
        base := 'timelineEvents[' || idx || ']';
        if pg_catalog.jsonb_typeof(entry) <> 'object' then
          errors := private.org_structure_note(errors, base, 'not_object', 'a timeline event must be an object');
          continue;
        end if;
        extra := private.org_structure_extra_keys(entry, array[
          'eventKind', 'importKey', 'chartKind', 'nodeKey', 'chapterKey', 'title', 'detail',
          'effectiveOn', 'endedOn', 'amountCents', 'amountBasis', 'secondaryAmountCents',
          'partialPeriod', 'sourceLabel', 'sourceAsOf', 'visibility']);
        if pg_catalog.array_length(extra, 1) is not null then
          errors := private.org_structure_note(errors, base, 'unknown_property', 'unknown timeline event property');
        end if;
        if (entry ->> 'eventKind') is null or (entry ->> 'eventKind') not in ('leadership_term', 'payroll_snapshot') then
          errors := private.org_structure_note(errors, base || '.eventKind', 'invalid_enum', 'eventKind must be leadership_term or payroll_snapshot');
        end if;
        key_text := entry ->> 'importKey';
        if key_text is null or key_text !~ '^[a-z0-9][a-z0-9_.-]{0,79}$' then
          errors := private.org_structure_note(errors, base || '.importKey', 'invalid_key',
            'importKey is required so a re-import updates rather than duplicates');
        elsif event_keys ? key_text then
          errors := private.org_structure_note(errors, base || '.importKey', 'duplicate_key', 'importKey is used twice');
        else
          event_keys := pg_catalog.jsonb_set(event_keys, array[key_text], 'true'::jsonb, true);
        end if;
        if not private.org_structure_text_ok(entry -> 'title', 1, 180) then
          errors := private.org_structure_note(errors, base || '.title', 'invalid_text', 'title must be 1-180 characters');
        end if;
        if entry ? 'detail' and not private.org_structure_text_ok(entry -> 'detail', 1, 2000) then
          errors := private.org_structure_note(errors, base || '.detail', 'invalid_text', 'detail must be 1-2000 characters');
        end if;
        if not private.org_structure_date_ok(entry -> 'effectiveOn') then
          errors := private.org_structure_note(errors, base || '.effectiveOn', 'invalid_date', 'effectiveOn must be a date');
        end if;
        if entry ? 'endedOn' then
          if not private.org_structure_date_ok(entry -> 'endedOn') then
            errors := private.org_structure_note(errors, base || '.endedOn', 'invalid_date', 'endedOn must be a date');
          elsif private.org_structure_date_ok(entry -> 'effectiveOn')
                and (entry ->> 'endedOn')::date < (entry ->> 'effectiveOn')::date then
            errors := private.org_structure_note(errors, base || '.endedOn', 'date_order', 'endedOn is before effectiveOn');
          end if;
        end if;
        if entry ? 'nodeKey' and pg_catalog.jsonb_typeof(entry -> 'nodeKey') <> 'null' then
          if (entry ->> 'chartKind') is null or (entry ->> 'chartKind') not in ('union', 'agency') then
            errors := private.org_structure_note(errors, base || '.chartKind', 'chart_kind_required',
              'an event bound to a node names the chart that node belongs to');
          elsif not ((keys -> (entry ->> 'chartKind')) ? (entry ->> 'nodeKey')) then
            errors := private.org_structure_note(errors, base || '.nodeKey', 'unknown_node', 'nodeKey names no node of that chart');
          end if;
        end if;
        if entry ? 'chapterKey' and pg_catalog.jsonb_typeof(entry -> 'chapterKey') <> 'null' then
          key_text := entry ->> 'chapterKey';
          if not (chapter_keys ? key_text) and not exists (
            select 1 from public.chapters c
            where c.organization_id = p_organization_id and (c.slug = key_text or c.id = key_text)
          ) then
            errors := private.org_structure_note(errors, base || '.chapterKey', 'unknown_chapter',
              'chapterKey names no chapter of this organization');
          end if;
        end if;
        if entry ? 'amountCents' and not private.org_structure_int_ok(entry -> 'amountCents', 0, 1000000000000000) then
          errors := private.org_structure_note(errors, base || '.amountCents', 'invalid_integer', 'amountCents is out of range');
        end if;
        if entry ? 'secondaryAmountCents'
           and not private.org_structure_int_ok(entry -> 'secondaryAmountCents', 0, 1000000000000000) then
          errors := private.org_structure_note(errors, base || '.secondaryAmountCents', 'invalid_integer', 'secondaryAmountCents is out of range');
        end if;
        if entry ? 'amountBasis' and not private.org_structure_text_ok(entry -> 'amountBasis', 1, 80) then
          errors := private.org_structure_note(errors, base || '.amountBasis', 'invalid_text', 'amountBasis must be 1-80 characters');
        end if;
        if entry ? 'partialPeriod' and pg_catalog.jsonb_typeof(entry -> 'partialPeriod') <> 'boolean' then
          errors := private.org_structure_note(errors, base || '.partialPeriod', 'not_boolean', 'partialPeriod must be a boolean');
        end if;
        if entry ? 'sourceLabel' and not private.org_structure_text_ok(entry -> 'sourceLabel', 1, 180) then
          errors := private.org_structure_note(errors, base || '.sourceLabel', 'invalid_text', 'sourceLabel must be 1-180 characters');
        end if;
        if entry ? 'sourceAsOf' and not private.org_structure_date_ok(entry -> 'sourceAsOf') then
          errors := private.org_structure_note(errors, base || '.sourceAsOf', 'invalid_date', 'sourceAsOf must be a date');
        end if;
        if entry ? 'visibility' and (entry ->> 'visibility') not in ('members', 'staff') then
          errors := private.org_structure_note(errors, base || '.visibility', 'invalid_enum', 'visibility must be members or staff');
        end if;
        if (entry ->> 'eventKind') = 'payroll_snapshot' then
          -- A named person's public pay figure enters as this organization's
          -- attributed row, with its source, and stays staff-visible.
          if not private.org_structure_int_ok(entry -> 'amountCents', 0, 1000000000000000)
             or not private.org_structure_text_ok(entry -> 'amountBasis', 1, 80)
             or not private.org_structure_text_ok(entry -> 'sourceLabel', 1, 180)
             or not private.org_structure_date_ok(entry -> 'sourceAsOf') then
            errors := private.org_structure_note(errors, base, 'payroll_incomplete',
              'a payroll snapshot needs amountCents, amountBasis, sourceLabel and sourceAsOf');
          end if;
          if (entry ->> 'visibility') = 'members' then
            errors := private.org_structure_note(errors, base || '.visibility', 'payroll_member_visibility',
              'payroll snapshots are staff-visible only until the owner decides otherwise');
          end if;
        end if;
        event_rows := event_rows + 1;
      end loop;
    end if;
  end if;

  -- Topic seeds are vocabulary only. The import never writes a member's
  -- progress, so these are validated and counted, not stored.
  if p_payload ? 'topicSeeds' then
    if pg_catalog.jsonb_typeof(p_payload -> 'topicSeeds') <> 'array' then
      errors := private.org_structure_note(errors, 'topicSeeds', 'not_array', 'topicSeeds must be an array');
    elsif pg_catalog.jsonb_array_length(p_payload -> 'topicSeeds') > 100 then
      errors := private.org_structure_note(errors, 'topicSeeds', 'too_many', 'an import carries at most 100 topic seeds');
    else
      for idx in 0 .. pg_catalog.jsonb_array_length(p_payload -> 'topicSeeds') - 1 loop
        entry := (p_payload -> 'topicSeeds') -> idx;
        base := 'topicSeeds[' || idx || ']';
        if pg_catalog.jsonb_typeof(entry) <> 'object' then
          errors := private.org_structure_note(errors, base, 'not_object', 'a topic seed must be an object');
          continue;
        end if;
        if (entry ->> 'topicKey') is null or (entry ->> 'topicKey') !~ '^[a-z0-9][a-z0-9_-]{0,79}$' then
          errors := private.org_structure_note(errors, base || '.topicKey', 'invalid_key', 'topicKey must be a lowercase key');
        end if;
        if not private.org_structure_text_ok(entry -> 'topicLabel', 1, 160) then
          errors := private.org_structure_note(errors, base || '.topicLabel', 'invalid_text', 'topicLabel must be 1-160 characters');
        end if;
      end loop;
    end if;
  end if;

  counts := pg_catalog.jsonb_build_object(
    'chapter', chapter_rows,
    'chart_node', node_rows,
    'chart_node_contact', contact_rows,
    'chart_node_note', note_rows,
    'chart_node_metric', metric_rows,
    'chart_cross_reference', xref_rows,
    'reference_section', section_rows,
    'reference_block', block_rows,
    'timeline_event', event_rows
  );
  return pg_catalog.jsonb_build_object(
    'errors', errors,
    'warnings', warnings,
    'counts', counts,
    'identity', pg_catalog.jsonb_build_object('bound', bound, 'unresolved', unresolved)
  );
end;
$function$;

create or replace function public.import_organization_structure(p_selected_hat text, p_payload jsonb, p_dry_run boolean DEFAULT true, p_currency text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid;
  caller uuid;
  report jsonb;
  v_counts jsonb;
  keys jsonb;
  import_id uuid;
  audit_events integer;
  committed boolean;
  dry boolean;
  kind text;
  entity text;
  entry jsonb;
  node jsonb;
  child jsonb;
  v_node_id uuid;
  target_id uuid;
  v_section_id uuid;
  chapter_key text;
  chapter_row text;
  key_text text;
  attestation jsonb;
  preserved_root_id uuid;
  payload_nodes jsonb;
  walk_id uuid;
  walk_key text;
  root_path text;
  hops integer;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  org := private.mi1_require_selected_organization();
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if p_selected_hat is null or p_selected_hat not in ('advisor', 'admin', 'vp')
     or not private.has_organization_role(org, array[p_selected_hat]) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- #11327: timeline amounts in the payload were written in this currency
  -- (a structure without amounts needs none).
  if pg_catalog.jsonb_path_exists(p_payload, '$.timelineEvents[*] ? (@.amountCents != null || @.secondaryAmountCents != null)') then
    perform private.money_currency_require(org, p_currency);
  end if;

  dry := coalesce(p_dry_run, true);
  report := private.org_structure_validate(org, p_payload);
  if pg_catalog.jsonb_typeof(p_payload) = 'object' then
    if p_payload ? 'selectedHat' and (p_payload ->> 'selectedHat') is distinct from p_selected_hat then
      report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
        report -> 'errors', 'selectedHat', 'hat_disagreement',
        'the payload names a different hat than the call'));
    end if;
    -- A payload that asks for a dry run may not be committed by the argument.
    if (p_payload -> 'dryRun') = 'true'::jsonb and not dry then
      report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
        report -> 'errors', 'dryRun', 'dry_run_disagreement',
        'the payload asks for a dry run, so this call cannot commit'));
    end if;
  end if;

  v_counts := report -> 'counts';
  -- cat.root is the setup wizard's shared anchor, not a replacement record.
  -- Keep it in the key map so newly added units still resolve their parent.
  -- Validation and authorization above apply even to a preserved root.
  if pg_catalog.jsonb_array_length(report -> 'errors') = 0 then
    select item into node
    from pg_catalog.jsonb_array_elements(coalesce(p_payload #> '{charts,union,nodes}', '[]'::jsonb)) item
    where item ->> 'nodeKey' = 'cat.root';
    if node is not null then
      select n.id into preserved_root_id
      from public.organization_chart_nodes n
      where n.organization_id = org and n.chart_kind = 'union' and n.import_key = 'cat.root';
      if preserved_root_id is not null then
        -- Report only rows this import will write, in dry runs and commits.
        v_counts := v_counts || pg_catalog.jsonb_build_object(
          'chart_node', (v_counts ->> 'chart_node')::integer - 1,
          'chart_node_contact', (v_counts ->> 'chart_node_contact')::integer - pg_catalog.jsonb_array_length(coalesce(node -> 'contacts', '[]'::jsonb)),
          'chart_node_note', (v_counts ->> 'chart_node_note')::integer - pg_catalog.jsonb_array_length(coalesce(node -> 'notes', '[]'::jsonb)),
          'chart_node_metric', (v_counts ->> 'chart_node_metric')::integer - pg_catalog.jsonb_array_length(coalesce(node -> 'metrics', '[]'::jsonb)),
          'chart_cross_reference', (v_counts ->> 'chart_cross_reference')::integer - pg_catalog.jsonb_array_length(coalesce(node -> 'crossReferences', '[]'::jsonb))
        );
      end if;
    end if;

    -- Validate the chart this import leaves behind, not only the payload. The
    -- kept anchor keeps its saved parent and member, and rows the payload does
    -- not name keep theirs, so a dry run must refuse whatever the write would
    -- turn into a cycle or a unique-identity failure.
    payload_nodes := pg_catalog.jsonb_build_object('union', '{}'::jsonb, 'agency', '{}'::jsonb);
    foreach kind in array array['union', 'agency'] loop
      if not (coalesce(p_payload -> 'charts', '{}'::jsonb) ? kind) then continue; end if;
      for idx in 0 .. pg_catalog.jsonb_array_length(((p_payload -> 'charts') -> kind) -> 'nodes') - 1 loop
        node := (((p_payload -> 'charts') -> kind) -> 'nodes') -> idx;
        payload_nodes := pg_catalog.jsonb_set(payload_nodes, array[kind, node ->> 'nodeKey'],
          pg_catalog.jsonb_build_object('parentKey', node -> 'parentKey', 'index', idx), true);
      end loop;
    end loop;

    -- Payload parents only name payload nodes, so a new cycle has to pass
    -- through the anchor's saved parent. Walk up from it: saved rows keep their
    -- saved parent until the walk meets a payload node, after which the
    -- payload decides every remaining parent.
    if preserved_root_id is not null then
      root_path := 'charts.union.nodes[' || (((payload_nodes -> 'union') -> 'cat.root') ->> 'index') || ']';
      select n.parent_id into walk_id from public.organization_chart_nodes n where n.id = preserved_root_id;
      walk_key := null;
      hops := 0;
      while walk_id is not null and hops < 64 loop
        if walk_id = preserved_root_id then
          report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
            report -> 'errors', root_path, 'cycle', 'the saved chart already loops through cat.root'));
          exit;
        end if;
        select n.import_key into walk_key
        from public.organization_chart_nodes n
        where n.id = walk_id and n.organization_id = org and n.chart_kind = 'union';
        exit when walk_key is not null and (payload_nodes -> 'union') ? walk_key;
        walk_key := null;
        select n.parent_id into walk_id from public.organization_chart_nodes n where n.id = walk_id;
        hops := hops + 1;
      end loop;
      while walk_key is not null and hops < 64 loop
        node := (payload_nodes -> 'union') -> walk_key;
        if (node ->> 'parentKey') = 'cat.root' then
          report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
            report -> 'errors', 'charts.union.nodes[' || (node ->> 'index') || '].parentKey', 'cycle',
            'cat.root is kept with its saved parent, so this parent would close a cycle'));
          exit;
        end if;
        walk_key := node ->> 'parentKey';
        hops := hops + 1;
      end loop;
      if hops >= 64 then
        report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
          report -> 'errors', root_path, 'chain_too_deep', 'the saved parent chain above cat.root does not end'));
      end if;
    end if;

    -- A member stays bound to a kept row: report the clash instead of letting
    -- the write fail on the one-node-per-identity index.
    foreach kind in array array['union', 'agency'] loop
      if not (coalesce(p_payload -> 'charts', '{}'::jsonb) ? kind) then continue; end if;
      for idx in 0 .. pg_catalog.jsonb_array_length(((p_payload -> 'charts') -> kind) -> 'nodes') - 1 loop
        node := (((p_payload -> 'charts') -> kind) -> 'nodes') -> idx;
        if pg_catalog.jsonb_typeof(node -> 'memberUserId') is distinct from 'string' then continue; end if;
        if kind = 'union' and (node ->> 'nodeKey') = 'cat.root' and preserved_root_id is not null then continue; end if;
        if exists (
          select 1 from public.organization_chart_nodes n
          where n.organization_id = org and n.chart_kind = kind
            and n.user_id = (node ->> 'memberUserId')::uuid
            and (n.id = preserved_root_id or n.import_key is null
                 or not ((payload_nodes -> kind) ? n.import_key))
        ) then
          report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
            report -> 'errors', 'charts.' || kind || '.nodes[' || idx || '].memberUserId', 'identity_in_use',
            'this member already holds a position this import keeps'));
        end if;
      end loop;
    end loop;
  end if;
  committed := false;
  audit_events := 0;
  import_id := null;

  if pg_catalog.jsonb_array_length(report -> 'errors') = 0 and not dry then
    begin
      attestation := p_payload -> 'attestation';
      keys := pg_catalog.jsonb_build_object('union', '{}'::jsonb, 'agency', '{}'::jsonb);

      -- Chapters first: a chapter node cannot reference a chapter row that does
      -- not exist yet.
      if p_payload ? 'chapters' then
        for idx in 0 .. pg_catalog.jsonb_array_length(p_payload -> 'chapters') - 1 loop
          entry := (p_payload -> 'chapters') -> idx;
          chapter_key := entry ->> 'chapterKey';
          chapter_row := null;
          select c.id into chapter_row
          from public.chapters c
          where c.organization_id = org and (c.slug = chapter_key or c.id = chapter_key)
          limit 1;
          if chapter_row is null then
            insert into public.chapters (
              id, name, region, is_default, order_index, organization_id, slug
            ) values (
              chapter_key, pg_catalog.btrim(entry ->> 'name'),
              nullif(pg_catalog.btrim(coalesce(entry ->> 'region', '')), ''),
              false, (entry ->> 'orderIndex')::integer, org, chapter_key
            );
          else
            update public.chapters set
              name = pg_catalog.btrim(entry ->> 'name'),
              region = nullif(pg_catalog.btrim(coalesce(entry ->> 'region', '')), ''),
              order_index = (entry ->> 'orderIndex')::integer
            where id = chapter_row and organization_id = org;
          end if;
        end loop;
      end if;

      -- Nodes, parents unset: a parent may appear after its child in the payload.
      foreach kind in array array['union', 'agency'] loop
        if not (coalesce(p_payload -> 'charts', '{}'::jsonb) ? kind) then continue; end if;
        for idx in 0 .. pg_catalog.jsonb_array_length(((p_payload -> 'charts') -> kind) -> 'nodes') - 1 loop
          node := (((p_payload -> 'charts') -> kind) -> 'nodes') -> idx;
          key_text := node ->> 'nodeKey';
          if kind = 'union' and key_text = 'cat.root' and preserved_root_id is not null then
            keys := pg_catalog.jsonb_set(keys, array[kind, key_text], pg_catalog.to_jsonb(preserved_root_id::text), true);
            continue;
          end if;
          chapter_row := null;
          if node ? 'chapterKey' and pg_catalog.jsonb_typeof(node -> 'chapterKey') <> 'null' then
            select c.id into chapter_row
            from public.chapters c
            where c.organization_id = org
              and (c.slug = (node ->> 'chapterKey') or c.id = (node ->> 'chapterKey'))
            limit 1;
          end if;
          v_node_id := null;
          select n.id into v_node_id
          from public.organization_chart_nodes n
          where n.organization_id = org and n.chart_kind = kind and n.import_key = key_text;
          if v_node_id is null then
            v_node_id := extensions.gen_random_uuid();
            insert into public.organization_chart_nodes (
              id, organization_id, chapter_id, chart_kind, node_kind, parent_id, label, subtitle,
              position_x, position_y, sort_order, created_by, updated_by, user_id, import_key,
              badge, role_class, vacant, collapsed_by_default, reports_to_label, chip_label,
              source_label, source_as_of
            ) values (
              v_node_id, org, chapter_row, kind, node ->> 'nodeKind', null,
              pg_catalog.btrim(node ->> 'label'),
              nullif(pg_catalog.btrim(coalesce(node ->> 'subtitle', '')), ''),
              0, 0, coalesce((node ->> 'sortOrder')::integer, idx), caller, caller,
              (node ->> 'memberUserId')::uuid, key_text,
              nullif(pg_catalog.btrim(coalesce(node ->> 'badge', '')), ''),
              node ->> 'roleClass',
              coalesce((node ->> 'vacant')::boolean, false),
              coalesce((node ->> 'collapsedByDefault')::boolean, false),
              nullif(pg_catalog.btrim(coalesce(node ->> 'reportsToLabel', '')), ''),
              nullif(pg_catalog.btrim(coalesce(node ->> 'chipLabel', '')), ''),
              nullif(pg_catalog.btrim(coalesce(node ->> 'sourceLabel', '')), ''),
              (node ->> 'sourceAsOf')::date
            );
          else
            update public.organization_chart_nodes set
              chapter_id = chapter_row,
              node_kind = node ->> 'nodeKind',
              label = pg_catalog.btrim(node ->> 'label'),
              subtitle = nullif(pg_catalog.btrim(coalesce(node ->> 'subtitle', '')), ''),
              sort_order = coalesce((node ->> 'sortOrder')::integer, idx),
              user_id = (node ->> 'memberUserId')::uuid,
              badge = nullif(pg_catalog.btrim(coalesce(node ->> 'badge', '')), ''),
              role_class = node ->> 'roleClass',
              vacant = coalesce((node ->> 'vacant')::boolean, false),
              collapsed_by_default = coalesce((node ->> 'collapsedByDefault')::boolean, false),
              reports_to_label = nullif(pg_catalog.btrim(coalesce(node ->> 'reportsToLabel', '')), ''),
              chip_label = nullif(pg_catalog.btrim(coalesce(node ->> 'chipLabel', '')), ''),
              source_label = nullif(pg_catalog.btrim(coalesce(node ->> 'sourceLabel', '')), ''),
              source_as_of = (node ->> 'sourceAsOf')::date,
              updated_by = caller,
              updated_at = pg_catalog.now()
            where id = v_node_id and organization_id = org;
          end if;
          keys := pg_catalog.jsonb_set(keys, array[kind, key_text], pg_catalog.to_jsonb(v_node_id::text), true);
        end loop;
      end loop;

      -- Parents, then the rows that belong to a node. A node's contacts, notes
      -- and metrics are replaced wholesale: the payload is the record of what
      -- the organization publishes, so withdrawing a contact is an import away.
      foreach kind in array array['union', 'agency'] loop
        if not (coalesce(p_payload -> 'charts', '{}'::jsonb) ? kind) then continue; end if;
        for idx in 0 .. pg_catalog.jsonb_array_length(((p_payload -> 'charts') -> kind) -> 'nodes') - 1 loop
          node := (((p_payload -> 'charts') -> kind) -> 'nodes') -> idx;
          v_node_id := ((keys -> kind) ->> (node ->> 'nodeKey'))::uuid;
          -- Do not detach the anchor or replace its contacts, notes or metrics.
          if kind = 'union' and v_node_id = preserved_root_id then continue; end if;
          if node ? 'parentKey' and pg_catalog.jsonb_typeof(node -> 'parentKey') <> 'null' then
            update public.organization_chart_nodes
            set parent_id = ((keys -> kind) ->> (node ->> 'parentKey'))::uuid,
                updated_by = caller,
                updated_at = pg_catalog.now()
            where id = v_node_id and organization_id = org;
          else
            update public.organization_chart_nodes
            set parent_id = null, updated_by = caller, updated_at = pg_catalog.now()
            where id = v_node_id and organization_id = org;
          end if;

          delete from public.organization_chart_node_contacts where organization_id = org and node_id = v_node_id;
          delete from public.organization_chart_node_notes where organization_id = org and node_id = v_node_id;
          delete from public.organization_chart_node_metrics where organization_id = org and node_id = v_node_id;

          if node ? 'contacts' then
            for jdx in 0 .. pg_catalog.jsonb_array_length(node -> 'contacts') - 1 loop
              child := (node -> 'contacts') -> jdx;
              insert into public.organization_chart_node_contacts (
                organization_id, node_id, contact_kind, contact_value, dial_href,
                confirmation_state, contact_visibility, is_personal_address, consent_source, sort_order
              ) values (
                org, v_node_id, child ->> 'contactKind', pg_catalog.btrim(child ->> 'contactValue'),
                nullif(pg_catalog.btrim(coalesce(child ->> 'dialHref', '')), ''),
                coalesce(child ->> 'confirmationState', 'unconfirmed'),
                coalesce(child ->> 'contactVisibility', 'staff'),
                coalesce((child ->> 'isPersonalAddress')::boolean, false),
                nullif(pg_catalog.btrim(coalesce(child ->> 'consentSource', '')), ''),
                coalesce((child ->> 'sortOrder')::integer, jdx)
              );
            end loop;
          end if;
          if node ? 'notes' then
            for jdx in 0 .. pg_catalog.jsonb_array_length(node -> 'notes') - 1 loop
              child := (node -> 'notes') -> jdx;
              insert into public.organization_chart_node_notes (
                organization_id, node_id, note_kind, body, sort_order
              ) values (
                org, v_node_id, coalesce(child ->> 'noteKind', 'note'),
                pg_catalog.btrim(child ->> 'body'),
                coalesce((child ->> 'sortOrder')::integer, jdx)
              );
            end loop;
          end if;
          if node ? 'metrics' then
            for jdx in 0 .. pg_catalog.jsonb_array_length(node -> 'metrics') - 1 loop
              child := (node -> 'metrics') -> jdx;
              insert into public.organization_chart_node_metrics (
                organization_id, node_id, metric_key, metric_label, metric_value, metric_unit, sort_order
              ) values (
                org, v_node_id, child ->> 'metricKey',
                nullif(pg_catalog.btrim(coalesce(child ->> 'metricLabel', '')), ''),
                (child ->> 'metricValue')::numeric,
                child ->> 'metricUnit',
                coalesce((child ->> 'sortOrder')::integer, jdx)
              );
            end loop;
          end if;
        end loop;
      end loop;

      -- Cross-references last among the node rows: a tag may point at a node of
      -- the other chart, which only exists once both charts are written.
      foreach kind in array array['union', 'agency'] loop
        if not (coalesce(p_payload -> 'charts', '{}'::jsonb) ? kind) then continue; end if;
        for idx in 0 .. pg_catalog.jsonb_array_length(((p_payload -> 'charts') -> kind) -> 'nodes') - 1 loop
          node := (((p_payload -> 'charts') -> kind) -> 'nodes') -> idx;
          v_node_id := ((keys -> kind) ->> (node ->> 'nodeKey'))::uuid;
          if kind = 'union' and v_node_id = preserved_root_id then continue; end if;
          delete from public.organization_chart_cross_references
          where organization_id = org and node_id = v_node_id;
          if node ? 'crossReferences' then
            for jdx in 0 .. pg_catalog.jsonb_array_length(node -> 'crossReferences') - 1 loop
              child := (node -> 'crossReferences') -> jdx;
              target_id := null;
              if child ? 'targetNodeKey' and pg_catalog.jsonb_typeof(child -> 'targetNodeKey') <> 'null' then
                target_id := ((keys -> (case when kind = 'union' then 'agency' else 'union' end))
                  ->> (child ->> 'targetNodeKey'))::uuid;
              end if;
              insert into public.organization_chart_cross_references (
                organization_id, node_id, target_node_id, reference_kind, label, sort_order
              ) values (
                org, v_node_id, target_id, child ->> 'referenceKind',
                pg_catalog.btrim(child ->> 'label'),
                coalesce((child ->> 'sortOrder')::integer, jdx)
              );
            end loop;
          end if;
        end loop;
      end loop;

      -- Reference tabs. A section's block tree is replaced wholesale.
      if p_payload ? 'referenceSections' then
        for idx in 0 .. pg_catalog.jsonb_array_length(p_payload -> 'referenceSections') - 1 loop
          entry := (p_payload -> 'referenceSections') -> idx;
          v_section_id := null;
          select s.id into v_section_id
          from public.organization_reference_sections s
          where s.organization_id = org
            and s.chart_kind = (entry ->> 'chartKind')
            and s.section_key = (entry ->> 'sectionKey');
          if v_section_id is null then
            v_section_id := extensions.gen_random_uuid();
            insert into public.organization_reference_sections (
              id, organization_id, chart_kind, section_key, tab_label, panel_title,
              sort_order, source_label, source_as_of
            ) values (
              v_section_id, org, entry ->> 'chartKind', entry ->> 'sectionKey',
              pg_catalog.btrim(entry ->> 'tabLabel'),
              nullif(pg_catalog.btrim(coalesce(entry ->> 'panelTitle', '')), ''),
              coalesce((entry ->> 'sortOrder')::integer, idx),
              nullif(pg_catalog.btrim(coalesce(entry ->> 'sourceLabel', '')), ''),
              (entry ->> 'sourceAsOf')::date
            );
          else
            update public.organization_reference_sections set
              tab_label = pg_catalog.btrim(entry ->> 'tabLabel'),
              panel_title = nullif(pg_catalog.btrim(coalesce(entry ->> 'panelTitle', '')), ''),
              sort_order = coalesce((entry ->> 'sortOrder')::integer, idx),
              source_label = nullif(pg_catalog.btrim(coalesce(entry ->> 'sourceLabel', '')), ''),
              source_as_of = (entry ->> 'sourceAsOf')::date,
              updated_at = pg_catalog.now()
            where id = v_section_id and organization_id = org;
            delete from public.organization_reference_blocks
            where organization_id = org and section_id = v_section_id;
          end if;
          perform private.org_structure_write_blocks(
            org, v_section_id, null, coalesce(entry -> 'blocks', '[]'::jsonb), 0);
        end loop;
      end if;

      -- Timeline events, including the organization's attributed payroll rows.
      if p_payload ? 'timelineEvents' then
        for idx in 0 .. pg_catalog.jsonb_array_length(p_payload -> 'timelineEvents') - 1 loop
          entry := (p_payload -> 'timelineEvents') -> idx;
          v_node_id := null;
          if entry ? 'nodeKey' and pg_catalog.jsonb_typeof(entry -> 'nodeKey') <> 'null' then
            v_node_id := ((keys -> (entry ->> 'chartKind')) ->> (entry ->> 'nodeKey'))::uuid;
          end if;
          chapter_row := null;
          if entry ? 'chapterKey' and pg_catalog.jsonb_typeof(entry -> 'chapterKey') <> 'null' then
            select c.id into chapter_row
            from public.chapters c
            where c.organization_id = org
              and (c.slug = (entry ->> 'chapterKey') or c.id = (entry ->> 'chapterKey'))
            limit 1;
          end if;
          delete from public.organization_timeline_events
          where organization_id = org and import_key = (entry ->> 'importKey');
          insert into public.organization_timeline_events (
            organization_id, chapter_id, node_id, import_key, event_kind, title, detail,
            effective_on, ended_on, amount_cents, amount_basis, secondary_amount_cents,
            partial_period, visibility, source_label, source_as_of, created_by, updated_by
          ) values (
            org, chapter_row, v_node_id, entry ->> 'importKey', entry ->> 'eventKind',
            pg_catalog.btrim(entry ->> 'title'),
            nullif(pg_catalog.btrim(coalesce(entry ->> 'detail', '')), ''),
            (entry ->> 'effectiveOn')::date, (entry ->> 'endedOn')::date,
            (entry ->> 'amountCents')::bigint,
            nullif(pg_catalog.btrim(coalesce(entry ->> 'amountBasis', '')), ''),
            (entry ->> 'secondaryAmountCents')::bigint,
            coalesce((entry ->> 'partialPeriod')::boolean, false),
            coalesce(entry ->> 'visibility', 'staff'),
            nullif(pg_catalog.btrim(coalesce(entry ->> 'sourceLabel', '')), ''),
            (entry ->> 'sourceAsOf')::date, caller, caller
          );
        end loop;
      end if;

      -- The ledger row is the attestation: who supplied this content, when, and
      -- under what authority the organization publishes it.
      import_id := extensions.gen_random_uuid();
      insert into public.organization_structure_imports (
        id, organization_id, schema_version, selected_hat, supplied_by, supplied_on,
        authority, personal_contact_consent, consent_note, sources, counts, actor_user_id
      ) values (
        import_id, org, p_payload ->> 'schemaVersion', p_selected_hat,
        pg_catalog.btrim(attestation ->> 'suppliedBy'),
        (attestation ->> 'suppliedOn')::date,
        pg_catalog.btrim(attestation ->> 'authority'),
        attestation ->> 'personalContactConsent',
        nullif(pg_catalog.btrim(coalesce(attestation ->> 'consentNote', '')), ''),
        coalesce(p_payload -> 'sources', '[]'::jsonb), v_counts, caller
      );

      -- One counted audit event per entity kind this run wrote.
      foreach entity in array array[
        'chapter', 'chart_node', 'chart_node_contact', 'chart_node_note',
        'chart_node_metric', 'chart_cross_reference', 'reference_section',
        'reference_block', 'timeline_event'
      ] loop
        if coalesce((v_counts ->> entity)::integer, 0) > 0 then
          perform private.write_organization_intelligence_audit(
            org, 'structure_imported', entity, import_id::text,
            pg_catalog.jsonb_build_object('rowCount', (v_counts ->> entity)::integer, 'importId', import_id::text)
          );
          audit_events := audit_events + 1;
        end if;
      end loop;
      committed := true;
    exception when others then
      -- Nothing above survives: the block is one subtransaction, so a late
      -- constraint failure takes every row of this run with it.
      committed := false;
      import_id := null;
      audit_events := 0;
      report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
        report -> 'errors', '', 'write_refused',
        'the import was refused while writing and nothing was written (' || sqlstate || ')'));
    end;
  end if;

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 'org-structure/1',
    'organizationId', org,
    'importId', import_id,
    'dryRun', dry,
    'committed', committed,
    'generatedAt', pg_catalog.now(),
    'counts', v_counts,
    'identity', report -> 'identity',
    'errors', report -> 'errors',
    'warnings', report -> 'warnings',
    'auditEvents', audit_events
  );
end;
end;
$function$;

drop function private.org_structure_write_groups(uuid, jsonb, uuid);
drop function private.org_structure_group_plan(uuid, jsonb);
drop function private.org_structure_validate_groups(jsonb, jsonb);
drop function private.organization_group_path(uuid, uuid);
alter table private.organization_groups drop column import_parent_id, drop column import_keys;

delete from private.account_lifecycle_trigger_review
 where kind = 'function' and table_name = '' and schema_name = 'private'
   and pg_catalog.split_part(object_name, '(', 1) in ('organization_group_path', 'org_structure_validate_groups', 'org_structure_group_plan', 'org_structure_write_groups');
-- Keep the account-lifecycle review current for the replaced functions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = any (array['private.org_structure_validate(uuid,jsonb)', 'public.import_organization_structure(text,jsonb,boolean,text)']::regprocedure[]::oid[])
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

do $lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete' using errcode = '55000';
  end if;
end;
$lifecycle$;

notify pgrst, 'reload schema';
commit;
