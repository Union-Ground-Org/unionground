-- REQ-UNIONGROUND-STEWARD-MEMBER-CONTACT-LOG-20261218 (#14668; project decision,
-- project decision). A steward logs a
-- contact with a member they represent in the chapter Contact Log that already
-- exists (public.chapter_contact_log through public.save_chapter_contact_log,
-- contact kind 'member'), which keeps every version and an audit row. Its
-- writers and readers are the staff private.chapter_contact_entry_allowed
-- admits: a staff role in the chapter and reach over that member (a unit or
-- committee steward only for members they cover), and a linked case only when
-- the caller can read it. The member is not one of them.
--
-- What was missing is the member's own history on the steward's screens: the
-- Contact Log reads a whole chapter at a time. This adds that read, one member
-- across the caller's current organization, under the same per-row rule. It
-- writes nothing. The member's own call reads an empty history, even holding a
-- staff role (project decision: any member view needs a new owner-approved step).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function public.list_member_contact_log(p_member_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  caller uuid := auth.uid();
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
begin
  perform private.member_pin_require_full_session();
  if caller is null or org is null or not coalesce(private.mfa_satisfied(), false) then
    raise exception 'contact access required' using errcode = '42501';
  end if;
  -- The member's own history reads empty: they are never one of its readers.
  if p_member_id is null or p_member_id = caller then
    return pg_catalog.jsonb_build_object('canLog', false, 'contacts', '[]'::jsonb);
  end if;
  return pg_catalog.jsonb_build_object(
    -- Whether a new entry for this member may be saved in the caller's current
    -- chapter, as public.save_chapter_contact_log would decide it.
    'canLog', chapter is not null
      and coalesce(private.chapter_contact_entry_allowed(chapter, p_member_id, null), false)
      and exists (select 1 from public.member_chapter_memberships cm
        where cm.chapter_id = chapter and cm.user_id = p_member_id and cm.status = 'active'),
    'contacts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', l.id, 'chapterId', l.chapter_id, 'occurredAt', l.occurred_at, 'channel', l.channel,
        'purpose', l.purpose, 'summary', l.summary, 'outcome', l.outcome, 'followUpAt', l.follow_up_at,
        'caseId', l.case_id, 'caseReference', c.reference,
        'byYou', l.created_by = caller, 'authorName', a.full_name
      ) order by l.occurred_at desc, l.id)
      from public.chapter_contact_log l
      left join public.member_profiles a on a.id = l.created_by
      left join public.member_cases c on c.id = l.case_id
      where l.subject_user_id = p_member_id
        and l.organization_id = org
        and l.archived_at is null
        and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
    ), '[]'::jsonb));
end;
$function$;
revoke all on function public.list_member_contact_log(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_member_contact_log(uuid) to authenticated;

commit;
