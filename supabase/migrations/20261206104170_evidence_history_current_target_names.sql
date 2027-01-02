-- BUG-UNIONGROUND-AUDIT-WEB-FACTS-THAT-CONTRADICT-20261207 (#12777, U01-121):
-- Admin > Evidence actions showed "Member name unavailable" on nearly every
-- history entry. History stores "Member <id prefix>" and the page could name a
-- member only from its 25 alphabetical action targets. Each history row now also
-- carries targetName, the target's current name under the same authorization the
-- action targets use; nothing outside that scope is returned.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_administrative_evidence_desk(integer,text)'::regprocedure))
      is distinct from '0ad4d57585ef2a266d7d45caa01afc76' then
    raise exception 'unreviewed predecessor: public.get_administrative_evidence_desk' using errcode = '55000';
  end if;
end;
$preflight$;

CREATE OR REPLACE FUNCTION public.get_administrative_evidence_desk(p_page integer DEFAULT 0, p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller_org uuid := private.require_administrative_evidence_staff();
  page_offset integer;
  -- p_query is kept so clients cached before October 3, 2026 keep resolving
  -- this signature; it is still length-bounded but no longer searches anything.
  search_query text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_query, '')));
begin
  if p_page < 0 or p_page > 10000 then raise exception 'invalid evidence page' using errcode='22023'; end if;
  if pg_catalog.char_length(search_query) > 200 then raise exception 'evidence search is too long' using errcode='22023'; end if;
  page_offset := p_page * 25;
  return pg_catalog.jsonb_build_object(
    'fieldNoteBlocks', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', b.id, 'sourceId', b.source_id, 'sourceTitle', s.title, 'sourceType', s.source_type,
      'provenance', s.provenance, 'issueKey', b.issue_key, 'body', b.body,
      'annotation', b.annotation, 'packetState', b.packet_state, 'updatedAt', b.updated_at
    ) order by b.updated_at desc, b.id desc) from (select * from public.organization_field_note_blocks where organization_id = caller_org order by updated_at desc, id desc limit 25 offset page_offset) b join public.organization_field_note_sources s on s.id = b.source_id and s.organization_id = caller_org), '[]'::jsonb),
    'packets', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', p.id, 'issueKey', p.issue_key, 'title', p.title, 'body', p.body,
      'status', p.status, 'updatedAt', p.updated_at
    ) order by p.updated_at desc, p.id desc) from (select * from public.organization_field_note_packets where organization_id = caller_org order by updated_at desc, id desc limit 25 offset page_offset) p), '[]'::jsonb),
    'actions', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('targetKind','field_note_block','actionKey','include','label','Include evidence in packet'),
      pg_catalog.jsonb_build_object('targetKind','field_note_block','actionKey','exclude','label','Exclude evidence from packet'),
      pg_catalog.jsonb_build_object('targetKind','field_note_packet','actionKey','mark_review_ready','label','Mark packet review ready'),
      pg_catalog.jsonb_build_object('targetKind','member_case','actionKey','case_record_review','label','Record case review'),
      pg_catalog.jsonb_build_object('targetKind','chapter_task','actionKey','task_record_review','label','Record task review'),
      pg_catalog.jsonb_build_object('targetKind','member_profile','actionKey','member_record_review','label','Record member review')
    ),
    'actionTargets', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'targetKind', t.target_kind, 'id', t.id, 'label', t.label
    ) order by t.target_kind, t.label, t.id) from (
      (select 'member_case'::text as target_kind, cs.id, cs.reference || ' · ' || cs.title as label
       from public.member_cases cs
       where cs.organization_id=caller_org and cs.learning_undone_at is null
       order by cs.updated_at desc, cs.id desc limit 25 offset page_offset)
      union all
      (select 'chapter_task'::text, task.id, task.title
       from public.chapter_tasks task join public.chapters chapter on chapter.id=task.chapter_id
       where chapter.organization_id=caller_org and task.deleted_at is null
         and exists (select 1 from public.member_profiles caller_profile where caller_profile.id=auth.uid() and caller_profile.chapter_id=task.chapter_id)
       order by task.updated_at desc, task.id desc limit 25 offset page_offset)
      union all
      (select 'member_profile'::text, profile.id, profile.full_name
       from public.organization_memberships membership join public.member_profiles profile on profile.id=membership.user_id
       where membership.organization_id=caller_org and membership.status='active' order by profile.full_name, profile.id limit 25 offset page_offset)
    ) t), '[]'::jsonb),
    'history', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', r.id, 'targetKind', r.target_kind, 'targetId', r.target_id,
      'targetLabel', r.target_label,
      -- #12777: the target's current name, under the same scope as actionTargets
      -- (an active member of this organization, a live task in the caller's chapter),
      -- so history names every authorized target, not only the first 25 listed.
      'targetName', case r.target_kind
        when 'member_profile' then (select nullif(pg_catalog.btrim(profile.full_name), '')
          from public.organization_memberships membership join public.member_profiles profile on profile.id=membership.user_id
          where membership.organization_id=caller_org and membership.status='active' and profile.id=r.target_id)
        when 'chapter_task' then (select nullif(pg_catalog.btrim(task.title), '')
          from public.chapter_tasks task join public.chapters chapter on chapter.id=task.chapter_id
          where task.id=r.target_id and chapter.organization_id=caller_org and task.deleted_at is null
            and exists (select 1 from public.member_profiles caller_profile where caller_profile.id=auth.uid() and caller_profile.chapter_id=task.chapter_id))
      end,
      'actionKey', r.action_key, 'note', r.note, 'previousState', r.previous_state,
      'resultingState', r.resulting_state, 'createdAt', r.created_at,
      'actorLabel', coalesce(nullif(pg_catalog.btrim(actor.full_name),''), case when r.actor_user_id is null then 'Deleted user' else 'User ' || pg_catalog.substr(r.actor_user_id::text,1,8) end)
    ) order by r.created_at desc, r.id desc)
    from (select * from public.organization_object_action_runs where organization_id = caller_org order by created_at desc, id desc limit 25 offset page_offset) r
    left join public.member_profiles actor on actor.id=r.actor_user_id), '[]'::jsonb),
    'page', p_page,
    'pageSize', 25,
    'hasNext', pg_catalog.jsonb_build_object(
      'notes', greatest((select pg_catalog.count(*) from public.organization_field_note_blocks where organization_id=caller_org), (select pg_catalog.count(*) from public.organization_field_note_packets where organization_id=caller_org)) > page_offset + 25,
      'actions', greatest(
        (select pg_catalog.count(*) from public.organization_object_action_runs where organization_id=caller_org),
        (select pg_catalog.count(*) from public.organization_field_note_blocks where organization_id=caller_org),
        (select pg_catalog.count(*) from public.organization_field_note_packets where organization_id=caller_org),
        (select pg_catalog.count(*) from public.member_cases cs where cs.organization_id=caller_org and cs.learning_undone_at is null),
        (select pg_catalog.count(*) from public.chapter_tasks task join public.chapters chapter on chapter.id=task.chapter_id
          where chapter.organization_id=caller_org and task.deleted_at is null
            and exists (select 1 from public.member_profiles caller_profile where caller_profile.id=auth.uid() and caller_profile.chapter_id=task.chapter_id)),
        (select pg_catalog.count(*) from public.organization_memberships where organization_id=caller_org and status='active')
      ) > page_offset + 25
    )
  );
end;
$function$;

commit;
