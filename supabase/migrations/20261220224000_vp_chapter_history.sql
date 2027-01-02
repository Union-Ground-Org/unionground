begin;
set local lock_timeout = '5s';

-- #14680(c), project decision 15A. One category at a time, six rows and a
-- lookahead. Do not fetch the organization map (including payroll) or
-- infer terms from current roles. Only chapter-wide publications belong here.
create function public.list_vp_chapter_history(
  p_expected_organization uuid, p_expected_chapter text, p_kind text, p_offset integer
)
returns table (
  id uuid, title text, detail text, effective_on text, ended_on text, source_label text
)
language plpgsql stable security definer
set search_path = ''
as $function$
declare
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  zone text;
begin
  perform private.member_pin_require_full_session();
  if auth.uid() is null or org is null or chapter is null
     or org is distinct from p_expected_organization or chapter is distinct from p_expected_chapter
     or private.organization_is_union(org) is not true
     or public.member_has_role(array['vp']) is not true
     or private.mfa_satisfied() is not true
     or (private.staff_mfa_required(org) and not private.has_second_factor(auth.uid()))
     or private.can_read_chapter_member_record(chapter) is not true then
    raise exception 'selected chapter President required' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'invalid page' using errcode = '22023';
  end if;

  zone := private.group_time_zone(org, chapter, null);
  if p_kind in ('milestone', 'decision') then
    return query
      select r.id, r.title, r.body, private.local_day(zone, r.occurred_at)::text, null::text, null::text
      from public.chapter_records r
      where r.chapter_id = chapter and r.record_type = p_kind
        and r.lifecycle_status = 'published' and r.visibility = 'chapter'
        and r.archived_at is null and r.case_id is null
        and r.access_unit_id is null and r.access_committee_id is null
        and private.chapter_record_publication(r.record_type) = 'chapter_members'
      order by r.occurred_at desc, r.id desc offset p_offset limit 7;
  elsif p_kind = 'contract' then
    return query
      select d.id, d.title, d.summary, private.local_day(zone, d.published_at)::text, null::text, null::text
      from public.chapter_documents d
      where d.chapter_id = chapter and d.document_type = 'contract'
        and d.status = 'published' and d.visibility = 'chapter'
        and d.access_unit_id is null and d.access_committee_id is null
      order by d.published_at desc nulls last, d.id desc offset p_offset limit 7;
  elsif p_kind = 'leadership_term' then
    return query
      select e.id, e.title, e.detail, e.effective_on::text, e.ended_on::text, e.source_label
      from public.organization_timeline_events e
      where e.organization_id = org and e.chapter_id = chapter and e.event_kind = 'leadership_term'
        and (e.visibility = 'members' or private.has_organization_role(org, array['vp']))
      order by e.effective_on desc, e.id desc offset p_offset limit 7;
  else
    raise exception 'invalid history category' using errcode = '22023';
  end if;
end;
$function$;

revoke all on function public.list_vp_chapter_history(uuid, text, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.list_vp_chapter_history(uuid, text, text, integer) to authenticated;
comment on function public.list_vp_chapter_history(uuid, text, text, integer) is
  'President: selected chapter milestones, decisions, published contracts and visible leadership terms. No case, contact or payroll rows.';

commit;
