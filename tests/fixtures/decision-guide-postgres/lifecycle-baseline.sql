-- Make the changed RPCs reachable to the real inventory without executing
-- them against the fixture's intentionally incomplete parent schema.
create table private.fixture_lifecycle_parent (id uuid);
create function private.fixture_lifecycle_references() returns trigger
language plpgsql as $$
begin
  perform public.save_organization_survey_draft(null);
  perform private.mi1_w2_project_survey(new.id);
  perform private.engagement_member_snapshot_scoped();
  perform public.get_staff_engagement_snapshot();
  perform public.save_organization_live_poll(null);
  perform public.publish_organization_survey_with_operations(null, null);
  return new;
end;
$$;
create trigger fixture_lifecycle_refs before update on private.fixture_lifecycle_parent
for each row execute function private.fixture_lifecycle_references();
insert into private.account_lifecycle_trigger_review
select * from private.account_lifecycle_trigger_surface();
