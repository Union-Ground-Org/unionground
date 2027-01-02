-- BUG-UNIONGROUND-ADMIN-IN-NO-CHAPTER-CANNOT-OPEN-ORG-STRUCTURE-OR-ADD-CHAPTER-20261123 (#9687), unit 2
--
-- An organization administrator whose profile names no chapter (a founder,
-- or an Admin of an organization that has no chapter yet, still holding an
-- active organization membership) was refused by the organization-level
-- Admin functions: each took its organization from the profile chapter
-- (private.current_member_organization() or
-- private.mi1_require_selected_organization()), and the MFA reset functions
-- also asked public.member_has_role, which needs a selected chapter. Unit 1
-- (20261130182514, #9700) fixed the add-or-repair-a-chapter path; the two
-- leadership-claim functions ship in their own migration .
--
-- Each function below is restated from Main's installed definition with only
-- these edits:
-- * The organization comes from private.current_mobile_staff_organization(),
--   the resolver private.has_organization_role compares against. It is exactly
--   private.current_member_organization() whenever the profile names a
--   chapter, so nothing changes for anyone who has one. With no profile
--   chapter it is the caller's single active organization, and null with two
--   or more.
-- * The seven MFA reset functions keep public.member_has_role(array['admin'])
--   and also admit an organization Admin with no profile chapter, after
--   two-step sign-in, in that single organization.
-- * private.mi1_write_tenant_audit, the shared audit writer, compares the
--   audit organization with the same resolver, so the audits these functions
--   write (the analytics snapshot's) are accepted for that single organization.
-- * The private helpers these functions rely on resolve the organization the
--   same way: private.organization_coordination_is_staff,
--   private.organization_coordination_can_read and
--   private.organization_network_can_discover (coordination reads, invitations
--   and network permissions), and private.write_organization_setting (the
--   settings Save and Use default the configuration screen offers).
-- * The organization LM-2 benchmark and analytics snapshot read the
--   organization through private.mi1_require_staff_organization(), which is
--   private.mi1_require_selected_organization() on the same resolver.
-- Every role, two-step, full-session and argument check is unchanged, and
-- CREATE OR REPLACE keeps each grant.
--
-- The functions (33):
--   public.authorize_mfa_reset(uuid)
--   public.begin_mfa_reset(uuid)
--   public.civic_is_org_officer(text)
--   public.disposition_failed_login_attempt(uuid,text,text)
--   public.drain_member_mfa_reset_notice(uuid)
--   public.execute_organization_merge_plan(uuid,uuid,uuid,uuid)
--   public.get_admin_chapter_form_states(text)
--   public.get_admin_organization_configuration()
--   public.get_lm2_peer_benchmark(integer)
--   public.get_organization_analytics_snapshot()
--   public.get_organization_coordination_export_payload(uuid)
--   public.get_organization_coordination_extensions()
--   public.get_public_chapter_microsite_editor(text)
--   public.get_staff_mfa_policy()
--   public.invite_organization_coordination_participant(uuid,uuid,text,uuid)
--   public.list_failed_login_operations_inbox(text,integer)
--   public.list_organization_configuration_audit(text,integer)
--   public.notify_member_mfa_reset(uuid)
--   public.notify_member_mfa_reset_incomplete(uuid)
--   public.queue_member_mfa_reset_notice(uuid)
--   public.record_mfa_reset(uuid,integer)
--   public.record_organization_coordination_outreach(uuid,uuid,text,text,uuid)
--   public.respond_organization_coordination_participant(uuid,boolean,uuid)
--   public.review_organization_merge_match(uuid,uuid,uuid,text)
--   public.run_organization_coordination_export(uuid,text,uuid)
--   public.set_member_mfa_policy(boolean)
--   public.set_member_organization_role(uuid,text,boolean)
--   public.set_organization_network_permission(uuid,uuid,text,boolean)
--   public.set_staff_mfa_policy(boolean)
--   public.take_over_organization_coordination_page(uuid,text,uuid)
--   public.take_over_public_chapter_page(text,text,text,text,uuid)
--   public.update_organization_label(text,text)
--   public.upsert_organization_network_profile(text,text,text,text,uuid)
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

do $c683_9687_unit2_predecessors$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.authorize_mfa_reset(uuid)'::regprocedure)
    is distinct from 'd4cadd5837a0c346b116a9f20bda76f4' then
    raise exception 'unreviewed predecessor body: public.authorize_mfa_reset(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.authorize_mfa_reset(uuid)'::regprocedure)) is distinct from '621ee7c1b27f9682a764b7b17a7feafb' then
    raise exception 'unreviewed predecessor: public.authorize_mfa_reset(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.begin_mfa_reset(uuid)'::regprocedure)
    is distinct from '6d3d367a12535be9310b17fc751f03ed' then
    raise exception 'unreviewed predecessor body: public.begin_mfa_reset(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.begin_mfa_reset(uuid)'::regprocedure)) is distinct from 'e1fa90c556148b4b9f3ca8ed3878451f' then
    raise exception 'unreviewed predecessor: public.begin_mfa_reset(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.civic_is_org_officer(text)'::regprocedure)
    is distinct from '05fc8e52336b41868d5a718dacffda62' then
    raise exception 'unreviewed predecessor body: public.civic_is_org_officer(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.civic_is_org_officer(text)'::regprocedure)) is distinct from 'a0c0f726d6b0dee61d88340739751db7' then
    raise exception 'unreviewed predecessor: public.civic_is_org_officer(text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.disposition_failed_login_attempt(uuid,text,text)'::regprocedure)
    is distinct from 'aacdf96fd64bcb0e51649172f845e311' then
    raise exception 'unreviewed predecessor body: public.disposition_failed_login_attempt(uuid,text,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.disposition_failed_login_attempt(uuid,text,text)'::regprocedure)) is distinct from '75f699d19dc055cfae47b9ce70533cf5' then
    raise exception 'unreviewed predecessor: public.disposition_failed_login_attempt(uuid,text,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.drain_member_mfa_reset_notice(uuid)'::regprocedure)
    is distinct from '6bd3883e3784821a837eefaf6ec62117' then
    raise exception 'unreviewed predecessor body: public.drain_member_mfa_reset_notice(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.drain_member_mfa_reset_notice(uuid)'::regprocedure)) is distinct from '4911ba9dd68c426516143814792b5638' then
    raise exception 'unreviewed predecessor: public.drain_member_mfa_reset_notice(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.execute_organization_merge_plan(uuid,uuid,uuid,uuid)'::regprocedure)
    is distinct from 'e0d1278a73b299b9f09e174962780456' then
    raise exception 'unreviewed predecessor body: public.execute_organization_merge_plan(uuid,uuid,uuid,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.execute_organization_merge_plan(uuid,uuid,uuid,uuid)'::regprocedure)) is distinct from '5949ac8c6591dde11248953a272c2f7d' then
    raise exception 'unreviewed predecessor: public.execute_organization_merge_plan(uuid,uuid,uuid,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_admin_chapter_form_states(text)'::regprocedure)
    is distinct from 'e7804b44b2d5b41931dc5e7e6333cd6c' then
    raise exception 'unreviewed predecessor body: public.get_admin_chapter_form_states(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_admin_chapter_form_states(text)'::regprocedure)) is distinct from '1a4cb9f7d2538022685297e297f73590' then
    raise exception 'unreviewed predecessor: public.get_admin_chapter_form_states(text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_admin_organization_configuration()'::regprocedure)
    is distinct from '15e752a32481057ba2f3426a253b76f3' then
    raise exception 'unreviewed predecessor body: public.get_admin_organization_configuration()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_admin_organization_configuration()'::regprocedure)) is distinct from '22f9316f75495d916ed475e9ce6ffa7d' then
    raise exception 'unreviewed predecessor: public.get_admin_organization_configuration()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_lm2_peer_benchmark(integer)'::regprocedure)
    is distinct from '872035ecef8cc21ede743482dfed12d3' then
    raise exception 'unreviewed predecessor body: public.get_lm2_peer_benchmark(integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_lm2_peer_benchmark(integer)'::regprocedure)) is distinct from '8ad436415edc483a2eec1a8231df79dc' then
    raise exception 'unreviewed predecessor: public.get_lm2_peer_benchmark(integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_organization_analytics_snapshot()'::regprocedure)
    is distinct from 'a0d55d82e2a3ac660126b277cc3ed131' then
    raise exception 'unreviewed predecessor body: public.get_organization_analytics_snapshot()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_organization_analytics_snapshot()'::regprocedure)) is distinct from 'fad28f3165e411c62063689b4c98ac17' then
    raise exception 'unreviewed predecessor: public.get_organization_analytics_snapshot()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_organization_coordination_export_payload(uuid)'::regprocedure)
    is distinct from '89a8998d6b09877e898fdf9fb717d95d' then
    raise exception 'unreviewed predecessor body: public.get_organization_coordination_export_payload(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_organization_coordination_export_payload(uuid)'::regprocedure)) is distinct from '2d256537623995a420a32a06b8da3520' then
    raise exception 'unreviewed predecessor: public.get_organization_coordination_export_payload(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_organization_coordination_extensions()'::regprocedure)
    is distinct from 'fa769a175205ea449b55be70959fe356' then
    raise exception 'unreviewed predecessor body: public.get_organization_coordination_extensions()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_organization_coordination_extensions()'::regprocedure)) is distinct from '2f01ac615eb8b2c51e7d85150c136479' then
    raise exception 'unreviewed predecessor: public.get_organization_coordination_extensions()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_public_chapter_microsite_editor(text)'::regprocedure)
    is distinct from 'ead93ddc69000a3b7e8adfa48c173312' then
    raise exception 'unreviewed predecessor body: public.get_public_chapter_microsite_editor(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_public_chapter_microsite_editor(text)'::regprocedure)) is distinct from 'b81bea7146a990a7f7de334fada13fe3' then
    raise exception 'unreviewed predecessor: public.get_public_chapter_microsite_editor(text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_staff_mfa_policy()'::regprocedure)
    is distinct from '2ec74ca9851756be5d131ceb3b42d0da' then
    raise exception 'unreviewed predecessor body: public.get_staff_mfa_policy()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_staff_mfa_policy()'::regprocedure)) is distinct from '7a3b331989f30b76c85cd860935a076f' then
    raise exception 'unreviewed predecessor: public.get_staff_mfa_policy()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.invite_organization_coordination_participant(uuid,uuid,text,uuid)'::regprocedure)
    is distinct from '4ef517b6dfcccd1fdc497a8aa2715660' then
    raise exception 'unreviewed predecessor body: public.invite_organization_coordination_participant(uuid,uuid,text,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.invite_organization_coordination_participant(uuid,uuid,text,uuid)'::regprocedure)) is distinct from 'e9281f32c8551ed0dac7a5f1818e0f2f' then
    raise exception 'unreviewed predecessor: public.invite_organization_coordination_participant(uuid,uuid,text,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.list_failed_login_operations_inbox(text,integer)'::regprocedure)
    is distinct from '21c349e0c160810c837976bd2a2ee45f' then
    raise exception 'unreviewed predecessor body: public.list_failed_login_operations_inbox(text,integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_failed_login_operations_inbox(text,integer)'::regprocedure)) is distinct from 'ba0cdb920fce7531169ca05fc14e9eb8' then
    raise exception 'unreviewed predecessor: public.list_failed_login_operations_inbox(text,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.list_organization_configuration_audit(text,integer)'::regprocedure)
    is distinct from '2dff8aa4d3081d34ac8718ad022ea781' then
    raise exception 'unreviewed predecessor body: public.list_organization_configuration_audit(text,integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_organization_configuration_audit(text,integer)'::regprocedure)) is distinct from 'b4da3a79a8d9409e3bee3301172e8b33' then
    raise exception 'unreviewed predecessor: public.list_organization_configuration_audit(text,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.notify_member_mfa_reset(uuid)'::regprocedure)
    is distinct from '007b7bbe6bb65cfbcc4707b81b58802b' then
    raise exception 'unreviewed predecessor body: public.notify_member_mfa_reset(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.notify_member_mfa_reset(uuid)'::regprocedure)) is distinct from '922e57f82290f9b7b56939af9b2ccc05' then
    raise exception 'unreviewed predecessor: public.notify_member_mfa_reset(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.notify_member_mfa_reset_incomplete(uuid)'::regprocedure)
    is distinct from 'a58d951954c444eca35968c528e5ca3e' then
    raise exception 'unreviewed predecessor body: public.notify_member_mfa_reset_incomplete(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.notify_member_mfa_reset_incomplete(uuid)'::regprocedure)) is distinct from 'ee16a6335cdd5c85ac22a9347aee3c49' then
    raise exception 'unreviewed predecessor: public.notify_member_mfa_reset_incomplete(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.queue_member_mfa_reset_notice(uuid)'::regprocedure)
    is distinct from '2c6ede2c1e9e70b49f746762e133cb74' then
    raise exception 'unreviewed predecessor body: public.queue_member_mfa_reset_notice(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.queue_member_mfa_reset_notice(uuid)'::regprocedure)) is distinct from '109e7e42dd646c351fddcaf415f5d191' then
    raise exception 'unreviewed predecessor: public.queue_member_mfa_reset_notice(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.record_mfa_reset(uuid,integer)'::regprocedure)
    is distinct from 'da831e3d2f660ff4ae7993fcb436a6d5' then
    raise exception 'unreviewed predecessor body: public.record_mfa_reset(uuid,integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.record_mfa_reset(uuid,integer)'::regprocedure)) is distinct from 'db277b8a2050d5ec3ae52dba5d5f038b' then
    raise exception 'unreviewed predecessor: public.record_mfa_reset(uuid,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.record_organization_coordination_outreach(uuid,uuid,text,text,uuid)'::regprocedure)
    is distinct from 'a956bb9fdf44da94a01398f00825303b' then
    raise exception 'unreviewed predecessor body: public.record_organization_coordination_outreach(uuid,uuid,text,text,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.record_organization_coordination_outreach(uuid,uuid,text,text,uuid)'::regprocedure)) is distinct from 'ed08648fc48e5eee6efd4b89b5cecf11' then
    raise exception 'unreviewed predecessor: public.record_organization_coordination_outreach(uuid,uuid,text,text,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.respond_organization_coordination_participant(uuid,boolean,uuid)'::regprocedure)
    is distinct from 'ff3484c6822141342aee78449bfe7069' then
    raise exception 'unreviewed predecessor body: public.respond_organization_coordination_participant(uuid,boolean,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.respond_organization_coordination_participant(uuid,boolean,uuid)'::regprocedure)) is distinct from 'b72e5069f5db5f091364679d86e73081' then
    raise exception 'unreviewed predecessor: public.respond_organization_coordination_participant(uuid,boolean,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.review_organization_merge_match(uuid,uuid,uuid,text)'::regprocedure)
    is distinct from 'c5780eb4abbb73bf8019d26cb9e2c0c7' then
    raise exception 'unreviewed predecessor body: public.review_organization_merge_match(uuid,uuid,uuid,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.review_organization_merge_match(uuid,uuid,uuid,text)'::regprocedure)) is distinct from '36a1ff8008ffb5a15469f977b9d96180' then
    raise exception 'unreviewed predecessor: public.review_organization_merge_match(uuid,uuid,uuid,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.run_organization_coordination_export(uuid,text,uuid)'::regprocedure)
    is distinct from '7e79514db368e384de66c5040d404c20' then
    raise exception 'unreviewed predecessor body: public.run_organization_coordination_export(uuid,text,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.run_organization_coordination_export(uuid,text,uuid)'::regprocedure)) is distinct from '969f4288ab1e7f8cfb1b8ecc5053f67d' then
    raise exception 'unreviewed predecessor: public.run_organization_coordination_export(uuid,text,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.set_member_mfa_policy(boolean)'::regprocedure)
    is distinct from '696f80211399d475e5b57d7ae0594938' then
    raise exception 'unreviewed predecessor body: public.set_member_mfa_policy(boolean)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.set_member_mfa_policy(boolean)'::regprocedure)) is distinct from '0cfa58ae0f4d277e75586e23f66d25b5' then
    raise exception 'unreviewed predecessor: public.set_member_mfa_policy(boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.set_member_organization_role(uuid,text,boolean)'::regprocedure)
    is distinct from '8ca89b841c40e6ae7e039a20e1d8e5c9' then
    raise exception 'unreviewed predecessor body: public.set_member_organization_role(uuid,text,boolean)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.set_member_organization_role(uuid,text,boolean)'::regprocedure)) is distinct from 'b867a09cb1399b3c8368c74a52798f51' then
    raise exception 'unreviewed predecessor: public.set_member_organization_role(uuid,text,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.set_organization_network_permission(uuid,uuid,text,boolean)'::regprocedure)
    is distinct from '265b51cf72872cef29f8a62c0512dbad' then
    raise exception 'unreviewed predecessor body: public.set_organization_network_permission(uuid,uuid,text,boolean)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.set_organization_network_permission(uuid,uuid,text,boolean)'::regprocedure)) is distinct from 'b4fa835d5c77e90e4f55ab68802c4d10' then
    raise exception 'unreviewed predecessor: public.set_organization_network_permission(uuid,uuid,text,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.set_staff_mfa_policy(boolean)'::regprocedure)
    is distinct from 'ce6206cd074d5e8e1dcc15dfe699fe06' then
    raise exception 'unreviewed predecessor body: public.set_staff_mfa_policy(boolean)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.set_staff_mfa_policy(boolean)'::regprocedure)) is distinct from 'd892d2bdfb03284edb0690ddf29310c0' then
    raise exception 'unreviewed predecessor: public.set_staff_mfa_policy(boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.take_over_organization_coordination_page(uuid,text,uuid)'::regprocedure)
    is distinct from 'fccefce1a131d8d44765a09c62ace24b' then
    raise exception 'unreviewed predecessor body: public.take_over_organization_coordination_page(uuid,text,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.take_over_organization_coordination_page(uuid,text,uuid)'::regprocedure)) is distinct from 'c4625b556bd5761e0aa52c38498f7bb6' then
    raise exception 'unreviewed predecessor: public.take_over_organization_coordination_page(uuid,text,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.take_over_public_chapter_page(text,text,text,text,uuid)'::regprocedure)
    is distinct from '057452695a1da5d01708f637dad799b4' then
    raise exception 'unreviewed predecessor body: public.take_over_public_chapter_page(text,text,text,text,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.take_over_public_chapter_page(text,text,text,text,uuid)'::regprocedure)) is distinct from '626b17a4884297ad8c3ce667f2eecb21' then
    raise exception 'unreviewed predecessor: public.take_over_public_chapter_page(text,text,text,text,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.update_organization_label(text,text)'::regprocedure)
    is distinct from '039ff3c72f60f14dbee8329e06e36199' then
    raise exception 'unreviewed predecessor body: public.update_organization_label(text,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.update_organization_label(text,text)'::regprocedure)) is distinct from '8c7d46d11c8368542a981d96fbef1e67' then
    raise exception 'unreviewed predecessor: public.update_organization_label(text,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.upsert_organization_network_profile(text,text,text,text,uuid)'::regprocedure)
    is distinct from '82b745915c8b9532f476f7526ce0e216' then
    raise exception 'unreviewed predecessor body: public.upsert_organization_network_profile(text,text,text,text,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.upsert_organization_network_profile(text,text,text,text,uuid)'::regprocedure)) is distinct from '79d1300dee56a46c61488800f03d932b' then
    raise exception 'unreviewed predecessor: public.upsert_organization_network_profile(text,text,text,text,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.organization_coordination_is_staff(uuid)'::regprocedure)
    is distinct from '997473f90783776de40ad522a821dc90' then
    raise exception 'unreviewed predecessor body: private.organization_coordination_is_staff(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.organization_coordination_can_read(uuid)'::regprocedure)
    is distinct from '8d98bbab6297b9a76d08b19983abcfc7' then
    raise exception 'unreviewed predecessor body: private.organization_coordination_can_read(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.organization_network_can_discover(uuid)'::regprocedure)
    is distinct from '24e3245586e3a3937bf6a4bb48a8f822' then
    raise exception 'unreviewed predecessor body: private.organization_network_can_discover(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.write_organization_setting(text,jsonb,timestamp with time zone,boolean)'::regprocedure)
    is distinct from '7550a440c1a299b78c26d186a3e3312e' then
    raise exception 'unreviewed predecessor body: private.write_organization_setting(text,jsonb,timestamp with time zone,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.current_mobile_staff_organization()'::regprocedure)
    is distinct from '34858f2d59905e66aaf7c8570621635f' then
    raise exception 'unreviewed helper body: private.current_mobile_staff_organization()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.mi1_write_tenant_audit(uuid,text,jsonb)'::regprocedure)
    is distinct from 'dc4fdc6b090ac0a7c501f6ea9bcef304' then
    raise exception 'unreviewed predecessor body: private.mi1_write_tenant_audit(uuid,text,jsonb)' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.mi1_require_staff_organization()') is not null then
    raise exception 'private.mi1_require_staff_organization already exists' using errcode = '55000';
  end if;
end
$c683_9687_unit2_predecessors$;

-- private.mi1_require_selected_organization() on the staff resolver.
create function private.mi1_require_staff_organization()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.current_mobile_staff_organization();
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if org is null then
    raise exception 'active organization membership required' using errcode = '42501';
  end if;
  return org;
end;
$function$;
comment on function private.mi1_require_staff_organization() is
  'BUG-UNIONGROUND-ADMIN-IN-NO-CHAPTER-CANNOT-OPEN-ORG-STRUCTURE-OR-ADD-CHAPTER-20261123 (#9687): private.mi1_require_selected_organization() on private.current_mobile_staff_organization(), so an organization Admin with no profile chapter reaches their single organization.';
revoke all on function private.mi1_require_staff_organization() from public, anon, authenticated, service_role;

create or replace function private.organization_coordination_is_staff(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select p_organization_id is not null
    and p_organization_id = (select private.current_mobile_staff_organization())
    and private.has_organization_role(
      p_organization_id,
      array['steward','coordinator','advisor','admin','vp']
    );
$function$;

create or replace function private.organization_coordination_can_read(p_record_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.organization_coordination_records record
    where record.id = p_record_id
      and (
        record.organization_id = (select private.current_mobile_staff_organization())
        or exists (
          select 1
          from public.organization_coordination_organization_participants participant
          where participant.record_id = record.id
            and participant.organization_id = (select private.current_mobile_staff_organization())
            and participant.status = 'active'
        )
      )
      and (
        record.visibility in ('members', 'public')
        or private.organization_coordination_is_staff(
          (select private.current_mobile_staff_organization())
        )
        or (
          record.visibility = 'participants'
          and exists (
            select 1
            from public.organization_coordination_user_participants participant
            where participant.record_id = record.id
              and participant.organization_id = (select private.current_mobile_staff_organization())
              and participant.user_id = (select auth.uid())
              and participant.status in ('active', 'completed')
          )
        )
      )
  );
$function$;

create or replace function private.organization_network_can_discover(p_subject_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select private.organization_is_union(p_subject_organization_id)
    and private.organization_is_union(private.current_mobile_staff_organization())
    and private.current_mobile_staff_organization() is not null
    and (
      p_subject_organization_id = (select private.current_mobile_staff_organization())
      or (
        private.organization_clears_signup_boundary((select private.current_mobile_staff_organization()))
        and private.organization_visible_in_directory(p_subject_organization_id)
        and (
          exists (
            select 1
            from public.organization_network_directory_profiles p
            where p.organization_id = p_subject_organization_id
              and p.visibility = 'directory'
          )
          or private.organization_network_has_permission(
            (select private.current_mobile_staff_organization()),
            p_subject_organization_id,
            'directory_contact'
          )
        )
      )
    );
$function$;

create or replace function private.write_organization_setting(
  p_key text,
  p_value jsonb,
  p_expected_updated_at timestamptz,
  p_check_version boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  org_id uuid;
  caller uuid;
  definition public.platform_setting_definitions%rowtype;
  stored public.organization_setting_values%rowtype;
  written public.organization_setting_values%rowtype;
  had_override boolean;
  setting_key_text text;
  before_state jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  org_id := private.current_mobile_staff_organization();
  caller := (select auth.uid());
  if org_id is null or not private.has_organization_role(org_id, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select * into definition from public.platform_setting_definitions
  where key = p_key and (release_at is null or release_at <= pg_catalog.now());
  if found and not definition.organization_editable then
    raise exception 'setting is set for the whole platform' using errcode = '42501';
  end if;
  if not found or (p_value is not null and not private.setting_value_valid(
    definition.value_kind, p_value, definition.minimum, definition.maximum, definition.allowed_values
  )) then
    raise exception 'invalid setting value' using errcode = '22023';
  end if;

  select * into stored
  from public.organization_setting_values
  where organization_id = org_id and setting_key = p_key
  for update;
  had_override := found;
  setting_key_text := org_id::text || ':' || p_key;
  before_state := private.learning_membership_state('public.organization_setting_values', setting_key_text);
  if p_check_version and (case when had_override then stored.updated_at else null end) is distinct from p_expected_updated_at then
    raise exception 'setting changed' using errcode = 'PT409';
  end if;

  -- clock_timestamp(), not the transaction start: two changes in one
  -- transaction keep distinct, ordered version tokens and audit times.
  if p_value is null then
    delete from public.organization_setting_values
    where organization_id = org_id and setting_key = p_key;
    insert into public.organization_configuration_audit
      (organization_id, actor_user_id, action, item_key, previous_value, new_value, created_at)
    values (org_id, caller, 'setting_reset', p_key,
      case when had_override then stored.value else definition.default_value end,
      definition.default_value, pg_catalog.clock_timestamp());
    if not private.learning_setting_excluded(p_key) then
      perform private.learning_membership_journal('organization_setting_reset', 'public.organization_setting_values', setting_key_text, before_state);
    end if;
    return pg_catalog.jsonb_build_object('key', p_key, 'value', definition.default_value,
      'overridden', false, 'updatedAt', null, 'updated', true);
  end if;

  insert into public.organization_setting_values (organization_id, setting_key, value, updated_by, updated_at)
  values (org_id, p_key, p_value, caller, pg_catalog.clock_timestamp())
  on conflict (organization_id, setting_key) do update
    set value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  returning * into written;
  insert into public.organization_configuration_audit
    (organization_id, actor_user_id, action, item_key, previous_value, new_value, created_at)
  values (org_id, caller, 'setting_updated', p_key,
    case when had_override then stored.value else definition.default_value end,
    p_value, pg_catalog.clock_timestamp());
  if not private.learning_setting_excluded(p_key) then
    perform private.learning_membership_journal('organization_setting_change', 'public.organization_setting_values', setting_key_text, before_state);
  end if;
  return pg_catalog.jsonb_build_object('key', p_key, 'value', p_value,
    'overridden', true, 'updatedAt', written.updated_at, 'updated', true);
end;
$function$;

CREATE OR REPLACE FUNCTION private.mi1_write_tenant_audit(p_organization_id uuid, p_event_type text, p_metadata jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.lifecycle_read_admitted() then
    perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  end if;

declare
  request_role text := coalesce((select auth.jwt() ->> 'role'), '');
  audit_actor uuid := (select auth.uid());
  audit_actor_text text;
begin
  if p_organization_id is null or not exists (
    select 1
    from public.organizations organization
    where organization.id = p_organization_id
  ) then
    raise exception 'audit organization unavailable' using errcode = '42501';
  end if;
  if request_role <> 'service_role'
     and p_organization_id is distinct from private.current_mobile_staff_organization() then
    raise exception 'audit organization is derived from the session' using errcode = '42501';
  end if;
  if request_role = 'service_role' then
    audit_actor_text := coalesce(
      nullif(p_metadata ->> 'requestedBy', ''),
      nullif(p_metadata ->> 'userId', '')
    );
    if audit_actor_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      audit_actor := audit_actor_text::uuid;
    elsif p_event_type = 'dues_checkout_attention_resolved'
       and coalesce(p_metadata ->> 'reservationId', '')
         ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select reservation.requested_by into audit_actor
      from public.dues_checkout_reservations reservation
      where reservation.organization_id = p_organization_id
        and reservation.id = (p_metadata ->> 'reservationId')::uuid;
    end if;
    if audit_actor is null or not exists (
      select 1
      from public.organization_memberships membership
      where membership.organization_id = p_organization_id
        and membership.user_id = audit_actor
    ) then
      raise exception 'service audit actor unavailable' using errcode = '42501';
    end if;
  end if;
  insert into public.organization_audit_events (
    organization_id, event_type, actor_user_id, idempotency_key, metadata
  ) values (
    p_organization_id,
    p_event_type,
    audit_actor,
    extensions.gen_random_uuid(),
    coalesce(p_metadata, '{}'::jsonb)
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.authorize_mfa_reset(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not (public.member_has_role(array['admin'])
      or (private.current_member_chapter() is null and private.mfa_satisfied()
          and private.has_organization_role(private.current_mobile_staff_organization(), array['admin']))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'target required' using errcode = '22023';
  end if;
  if p_user_id = caller then
    raise exception 'an admin cannot reset their own second factor' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.member_profiles p
    where p.id = p_user_id
      and exists (
        select 1
        from public.chapters pc
        where pc.id = p.chapter_id
          and pc.organization_id = private.current_mobile_staff_organization()
      )
      and exists (
        select 1
        from public.member_chapter_memberships m
        join public.chapters c on c.id = m.chapter_id
        where m.user_id = p.id
          and m.status = 'active'
          and c.organization_id = private.current_mobile_staff_organization()
          and (
            private.has_organization_role(c.organization_id, array['admin'])
            or private.member_has_chapter_role(m.chapter_id, array['admin'])
          )
      )
  ) then
    raise exception 'unknown member' using errcode = '22023';
  end if;
  -- Admin rank (20261125120100): an administrator never resets the second
  -- factor of an administrator of equal or higher rank in this organization.
  if not private.admin_rank_permits(caller, p_user_id, private.current_member_organization()) then
    raise exception 'admin rank insufficient' using errcode = '42501';
  end if;
  return pg_catalog.jsonb_build_object('userId', p_user_id, 'authorized', true, 'adminRank', 'checked');
end;
$function$;

CREATE OR REPLACE FUNCTION public.begin_mfa_reset(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  boundary_at timestamptz;
  abandoned_claims integer := 0;
  recovery_locks_released integer := 0;
  web_push_removed integer := 0;
  native_push_removed integer := 0;
begin
  if caller is null or not (public.member_has_role(array['admin'])
      or (private.current_member_chapter() is null and private.mfa_satisfied()
          and private.has_organization_role(private.current_mobile_staff_organization(), array['admin']))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'target required' using errcode = '22023';
  end if;
  if p_user_id = caller then
    raise exception 'an admin cannot reset their own second factor' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('member-sessions:' || p_user_id::text));
  perform 1
  from public.member_profiles p
  where p.id = p_user_id
    and exists (
      select 1
      from public.chapters pc
      where pc.id = p.chapter_id
        and pc.organization_id = private.current_mobile_staff_organization()
    )
    and exists (
      select 1
      from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id
      where m.user_id = p.id
        and m.status = 'active'
        and c.organization_id = private.current_mobile_staff_organization()
        and (
          private.has_organization_role(c.organization_id, array['admin'])
          or private.member_has_chapter_role(m.chapter_id, array['admin'])
        )
    )
  for key share of p;
  if not found then
    raise exception 'unknown member' using errcode = '42501';
  end if;

  -- Admin rank (20261125120100): same rule as public.authorize_mfa_reset.
  if not private.admin_rank_permits(caller, p_user_id, private.current_member_organization()) then
    raise exception 'admin rank insufficient' using errcode = '42501';
  end if;

  boundary_at := pg_catalog.clock_timestamp();
  insert into private.member_mfa_reset_boundaries
    (user_id, invalid_before, reset_by)
  values (p_user_id, boundary_at, caller)
  on conflict (user_id) do update
    set invalid_before = greatest(
          private.member_mfa_reset_boundaries.invalid_before,
          excluded.invalid_before
        ),
        reset_by = excluded.reset_by,
        created_at = pg_catalog.clock_timestamp();

  update public.mfa_recovery_codes
  set claimed_at = null,
      claim_expires_at = null,
      claim_token_hash = null,
      claim_session_handle = null
  where user_id = p_user_id
    and used_at is null
    and claim_token_hash is not null;
  get diagnostics abandoned_claims = row_count;

  delete from private.member_mfa_recovery_locks
  where user_id = p_user_id;
  get diagnostics recovery_locks_released = row_count;

  insert into private.member_session_closing_barriers
    (user_id, session_handle, scope)
  select p_user_id, private.member_session_handle(s.id), 'global'
  from auth.sessions s
  where s.user_id = p_user_id
  on conflict (user_id, session_handle) do update
    set scope = 'global',
        closed_at = pg_catalog.now();

  delete from public.member_push_subscriptions
  where user_id = p_user_id;
  get diagnostics web_push_removed = row_count;
  delete from public.member_native_push_installations
  where user_id = p_user_id;
  get diagnostics native_push_removed = row_count;

  return pg_catalog.jsonb_build_object(
    'userId', p_user_id,
    'authorized', true,
    'staleSessionsBlocked', true,
    'adminRank', 'checked',
    'abandonedClaimsInvalidated', abandoned_claims,
    'recoveryLockReleased', recovery_locks_released = 1,
    'pushSubscriptionsRemoved', web_push_removed + native_push_removed,
    'nativePushInstallationsRemoved', native_push_removed,
    'serverCleanupComplete', true);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.civic_is_org_officer(p_org text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null
    and p_org is not null
    and (select private.mfa_satisfied())
    -- The host tenant rule (private.current_member_organization): a chapter
    -- counts only while its organization is active and the caller's
    -- organization membership is active. A suspended or archived organization
    -- takes its chapters' civic access with it.
    and exists (
      select 1
      from public.chapters chapter
      join public.organizations organization
        on organization.id = chapter.organization_id
       and organization.status = 'active'
      join public.organization_memberships organization_membership
        on organization_membership.organization_id = organization.id
       and organization_membership.user_id = (select auth.uid())
       and organization_membership.status = 'active'
      where chapter.id = p_org
    )
    and exists (
      select 1
      from public.chapters target_chapter
      where target_chapter.id = p_org
        and (
          (
            target_chapter.organization_id is not null
            and target_chapter.organization_id = (select private.current_mobile_staff_organization())
            and private.has_organization_role(target_chapter.organization_id,
              array['steward', 'coordinator', 'vp', 'admin']::text[])
          )
          or private.member_has_chapter_staff_grant(target_chapter.id,
            array['steward', 'coordinator', 'vp', 'admin']::text[])
        )
    );
$function$;

CREATE OR REPLACE FUNCTION public.disposition_failed_login_attempt(p_attempt_id uuid, p_status text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare org_id uuid := private.current_mobile_staff_organization(); caller uuid := (select auth.uid()); clean_note text := pg_catalog.btrim(coalesce(p_note, '')); changed integer;
begin
  if org_id is null or not private.has_organization_role(org_id, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_status not in ('reviewed', 'dismissed') or pg_catalog.char_length(clean_note) not between 2 and 240 or clean_note ~ '[[:cntrl:]]' then
    raise exception 'invalid disposition' using errcode = '22023';
  end if;
  update public.organization_failed_login_attempts set
    status = p_status, disposition_note = clean_note, reviewed_by = caller, reviewed_at = pg_catalog.now()
  where id = p_attempt_id and organization_id = org_id and status = 'open';
  get diagnostics changed = row_count;
  if changed <> 1 then raise exception 'attempt not found' using errcode = 'P0002'; end if;
  return pg_catalog.jsonb_build_object('id', p_attempt_id, 'status', p_status, 'updated', true);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.drain_member_mfa_reset_notice(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  owed_at timestamptz;
  sent_at timestamptz;
  member_lang text;
  notice_title text;
  notice_body text;
  inserted integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or not (public.member_has_role(array['admin'])
      or (private.current_member_chapter() is null and private.mfa_satisfied()
          and private.has_organization_role(private.current_mobile_staff_organization(), array['admin']))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_user_id = caller then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  select coalesce(p.language, 'en') into member_lang
  from public.member_profiles p
  where p.id = p_user_id
    and exists (
      select 1
      from public.chapters pc
      where pc.id = p.chapter_id
        and pc.organization_id = private.current_mobile_staff_organization()
    )
    and exists (
      select 1
      from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id
      where m.user_id = p.id
        and m.status = 'active'
        and c.organization_id = private.current_mobile_staff_organization()
        and (
          private.has_organization_role(c.organization_id, array['admin'])
          or private.member_has_chapter_role(m.chapter_id, array['admin'])
        )
    );
  if member_lang is null then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  select b.notice_owed_at, b.notice_sent_at into owed_at, sent_at
  from private.member_mfa_reset_boundaries b
  where b.user_id = p_user_id
  for update;
  if not found or owed_at is null or (sent_at is not null and sent_at >= owed_at) then
    return pg_catalog.jsonb_build_object(
      'userId', p_user_id, 'drained', false, 'notified', false, 'pending', false);
  end if;

  if member_lang = 'es' then
    notice_title := 'Un administrador restableció la verificación en dos pasos';
    notice_body := 'Un administrador quitó el autenticador de tu cuenta y cerró tus sesiones abiertas. Vuelve a configurar la verificación en dos pasos desde Ajustes. Si no lo pediste, contacta a tu oficina local de inmediato.';
  else
    notice_title := 'Two-step sign-in was reset by an administrator';
    notice_body := 'An administrator removed the authenticator from your account and signed out your open sessions. Set up two-step sign-in again from Settings. If you did not ask for this, contact your local office immediately.';
  end if;

  if exists (
    select 1 from public.member_notifications n
    where n.user_id = p_user_id
      and n.created_at >= owed_at
      and n.title in ('Two-step sign-in was reset by an administrator',
                      'Un administrador restableció la verificación en dos pasos')
  ) then
    update private.member_mfa_reset_boundaries
    set notice_sent_at = pg_catalog.clock_timestamp()
    where user_id = p_user_id;
    return pg_catalog.jsonb_build_object(
      'userId', p_user_id, 'drained', true, 'notified', false,
      'duplicate', true, 'pending', false);
  end if;

  insert into public.member_notifications (user_id, title, body, kind)
  values (p_user_id, notice_title, notice_body, 'general');
  get diagnostics inserted = row_count;

  update private.member_mfa_reset_boundaries
  set notice_sent_at = pg_catalog.clock_timestamp()
  where user_id = p_user_id;

  return pg_catalog.jsonb_build_object(
    'userId', p_user_id, 'drained', true, 'notified', inserted = 1, 'pending', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.execute_organization_merge_plan(p_plan_id uuid, p_expected_source_organization_id uuid, p_expected_target_organization_id uuid, p_idempotency_key uuid DEFAULT extensions.gen_random_uuid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  plan public.organization_coordination_records%rowtype;
  job public.organization_merge_jobs%rowtype;
  approved_count integer;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.has_organization_role(organization, array['admin','vp']) then
    raise exception 'organization merger role required' using errcode = '42501';
  end if;
  select * into plan from public.organization_coordination_records r
  where r.id = p_plan_id and r.kind = 'merger_plan'
    and r.status = 'active' for update;
  if not found or plan.organization_id <> p_expected_source_organization_id
    or plan.partner_organization_id <> p_expected_target_organization_id
    or organization <> plan.partner_organization_id then
    raise exception 'organization merger plan changed' using errcode = 'PT409';
  end if;
  select pg_catalog.count(*)::integer into approved_count
  from public.organization_merge_match_reviews review
  where review.plan_id = plan.id and review.decision = 'approved';
  if approved_count = 0 then
    raise exception 'approved organization matches required' using errcode = '22023';
  end if;
  insert into public.organization_merge_jobs (
    plan_id, source_organization_id, target_organization_id, status,
    requested_by, executed_by, approved_match_count, started_at, completed_at
  ) values (
    plan.id, plan.organization_id, plan.partner_organization_id, 'completed',
    caller, caller, approved_count, pg_catalog.clock_timestamp(),
    pg_catalog.clock_timestamp()
  ) on conflict (plan_id) do update set plan_id = excluded.plan_id
  returning * into job;
  if job.target_organization_id <> organization then
    raise exception 'organization merger job unavailable' using errcode = '42501';
  end if;
  insert into public.organization_merge_remap_events (
    plan_id, source_organization_id, target_organization_id, object_type,
    source_object_id, target_object_id, executed_by
  )
  select plan.id, plan.organization_id, plan.partner_organization_id,
    'member_identity', review.source_user_id::text, review.target_user_id::text,
    caller
  from public.organization_merge_match_reviews review
  where review.plan_id = plan.id and review.decision = 'approved'
    and not exists (
      select 1 from public.organization_merge_remap_events remap
      where remap.plan_id = plan.id and remap.object_type = 'member_identity'
        and remap.source_object_id = review.source_user_id::text
        and remap.target_object_id = review.target_user_id::text
    );
  update public.organization_coordination_records
  set status = 'executed', updated_at = pg_catalog.clock_timestamp()
  where id = plan.id;
  insert into public.organization_coordination_events (
    record_id, organization_id, actor_user_id, event_type, from_status,
    to_status, metadata, idempotency_key
  ) values (
    plan.id, organization, caller, 'merge_mapping_executed', plan.status,
    'executed', pg_catalog.jsonb_build_object(
      'jobId', job.id, 'approvedMatchCount', approved_count
    ), p_idempotency_key
  ) on conflict (idempotency_key) do nothing;
  return pg_catalog.jsonb_build_object(
    'jobId', job.id, 'status', job.status,
    'approvedMatchCount', approved_count
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_admin_chapter_form_states(p_chapter_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  chapter_org uuid;
  privacy_floor integer;
  small_state boolean;
  states jsonb;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select c.organization_id into chapter_org from public.chapters c where c.id = p_chapter_id;
  -- One refusal for a chapter that does not exist, sits in another or the
  -- platform organization, or that the caller does not administer.
  if chapter_org is null
     or chapter_org is distinct from private.current_mobile_staff_organization()
     or not private.organization_is_union(chapter_org)
     or (private.staff_mfa_required(chapter_org) and not private.has_second_factor(caller))
     or not (private.has_organization_role(chapter_org, array['admin'])
       or private.member_has_chapter_role(p_chapter_id, array['admin'])) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  privacy_floor := private.organization_limit(chapter_org, 'limits.analytics.anonymity_floor');
  with latest as (
    select f.status, f.user_id
    from public.member_forms f
    join public.member_profiles p on p.id = f.user_id
    where p.chapter_id = p_chapter_id
    order by f.updated_at desc, f.id
    limit 100
  ), grouped as (
    select l.status, pg_catalog.count(*)::integer as forms, pg_catalog.count(distinct l.user_id)::integer as people
    from latest l
    group by l.status
  )
  select coalesce(pg_catalog.bool_or(g.people < privacy_floor), false),
    coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('status', g.status, 'count', g.forms) order by g.status), '[]'::jsonb)
  into small_state, states
  from grouped g;
  if small_state or privacy_floor is null then
    return pg_catalog.jsonb_build_object('withheld', true, 'states', null, 'privacyFloor', privacy_floor);
  end if;
  -- The floor this count was checked against, so the phone can confirm it is
  -- the floor its own scope reads reported (ledger 367).
  return pg_catalog.jsonb_build_object('withheld', false, 'states', states, 'privacyFloor', privacy_floor);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_admin_organization_configuration()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org_id uuid := private.current_mobile_staff_organization();
  settings jsonb;
  labels jsonb;
begin
  if org_id is null or not private.has_organization_role(org_id, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'key', d.key,
    'kind', d.value_kind,
    'label', d.label,
    'description', d.description,
    'category', d.category,
    'memberVisible', d.member_visible,
    'organizationEditable', d.organization_editable,
    'value', coalesce(v.value, d.default_value),
    'defaultValue', d.default_value,
    'minimum', d.minimum,
    'maximum', d.maximum,
    'allowedValues', d.allowed_values,
    'overridden', v.setting_key is not null,
    'updatedAt', v.updated_at,
    'lastChange', (
      select pg_catalog.jsonb_build_object(
        'action', a.action,
        'at', a.created_at,
        'actorName', case when a.actor_user_id is null then null
          else coalesce(p.full_name, 'Former member') end
      )
      from public.organization_configuration_audit a
      left join public.member_profiles p on p.id = a.actor_user_id
      where a.organization_id = org_id and a.item_key = d.key
        and a.action in ('setting_updated', 'setting_reset')
      order by a.created_at desc, a.id desc
      limit 1
    )
  ) order by d.category, d.sort_order, d.key), '[]'::jsonb)
  into settings
  from public.platform_setting_definitions d
  left join public.organization_setting_values v
    on d.organization_editable and v.organization_id = org_id and v.setting_key = d.key
  where d.release_at is null or d.release_at <= pg_catalog.now();

  select coalesce(pg_catalog.jsonb_object_agg(o.label_key, o.label_value), '{}'::jsonb)
  into labels
  from public.organization_label_overrides o
  where o.organization_id = org_id;

  return pg_catalog.jsonb_build_object(
    'organizationId', org_id,
    'settings', settings,
    'categories', pg_catalog.to_jsonb(array[
      'general', 'security', 'engagement_voice', 'guidance_onboarding', 'home',
      'casework', 'intelligence', 'automation', 'messaging', 'governance',
      'integrations', 'ai_assistant', 'notifications', 'data_retention',
      'analytics', 'labels'
    ]::text[]),
    'labelOverrides', labels,
    'labelKeys', pg_catalog.to_jsonb(array[
      'nav.home', 'nav.myCases', 'nav.messages', 'nav.inbox', 'nav.knowRights',
      'nav.myChapter', 'nav.settings', 'staff.chapterWork', 'nav.casework',
      'admin.title', 'coordinator.title', 'advisor.title', 'vp.title'
    ]::text[])
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_lm2_peer_benchmark(p_year integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid;
  filer record;
  own private.catalog_lm2_summaries;
  bench private.catalog_lm2_peer_benchmarks;
begin
  perform private.member_pin_require_full_session();
  -- Without a selected organization there is no chapter-bound filer to read.
  if private.current_mobile_staff_organization() is null then
    return pg_catalog.jsonb_build_object('status', 'unbound');
  end if;
  org := private.mi1_require_staff_organization();
  if not private.has_organization_role(org, array['coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into filer from private.lm2_caller_filer();
  if filer.olms_file_number is null then
    return pg_catalog.jsonb_build_object('status', 'unbound');
  end if;
  select s.* into own
    from private.catalog_lm2_summaries s
   where s.olms_file_number = filer.olms_file_number
     and s.retired_release_label is null
     and (p_year is null or s.year_covered = p_year)
   order by s.year_covered desc
   limit 1;
  if own.olms_file_number is null then
    return pg_catalog.jsonb_build_object('status', 'no_filing');
  end if;
  select b.* into bench
    from private.catalog_lm2_peer_benchmarks b
   where b.year_covered = own.year_covered
     and b.aff_abbr = own.aff_abbr
     and b.size_band = own.size_band
     and b.retired_release_label is null;
  return pg_catalog.jsonb_build_object(
    'status', case when bench.year_covered is null then 'no_peer_group' else 'ok' end,
    'filer', pg_catalog.jsonb_build_object(
      'olmsFileNumber', filer.olms_file_number, 'name', filer.union_name, 'affiliation', filer.affiliation
    ),
    'own', private.lm2_summary_json(own),
    'benchmark', case when bench.year_covered is null then null else pg_catalog.jsonb_build_object(
      'yearCovered', bench.year_covered,
      'affAbbr', bench.aff_abbr,
      'sizeBand', bench.size_band,
      'peers', bench.peers,
      'stats', bench.stats,
      'provenance', bench.provenance,
      'sourceRecords', coalesce((
        select pg_catalog.jsonb_agg(src.provenance order by src.provenance_id)
          from private.catalog_lm2_sources src
         where src.provenance_id in (select pg_catalog.jsonb_array_elements_text(bench.provenance -> 'derived_from'))
      ), '[]'::jsonb)
    ) end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_organization_analytics_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
  if not private.organization_is_union(private.mi1_require_staff_organization()) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
declare
  org uuid := private.mi1_require_staff_organization();
  generated timestamptz := pg_catalog.now();
  period_end timestamptz := pg_catalog.date_trunc('month', generated);
  period_start timestamptz := pg_catalog.date_trunc('month', generated) - interval '6 months';
  privacy_threshold integer := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  attendance_start timestamptz := generated - interval '180 days';
  result jsonb;
  snapshot_id uuid := extensions.gen_random_uuid();
  published_rows integer;
  withheld_rows integer;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- The caller's readable cases in the window, read once (#9556). The four
  -- case reads below keep their own filters over this set.
  with readable as materialized (
    select r.* from private.organization_analytics_readable_cases(org, period_start, period_end) r
  )
  select pg_catalog.jsonb_build_object(
    'organizationId', org,
    'generatedAt', generated,
    'privacyThreshold', privacy_threshold,
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', c.id, 'label', c.name,
        'memberCount', case when member_totals.value >= privacy_threshold
          then (pg_catalog.floor(member_totals.value / 5.0) * 5)::integer else null end,
        'memberCountSuppressed', member_totals.value < privacy_threshold,
        -- #10095: stewards are named officers whom members and staff
        -- already read on rosters, so their count carries no floor of its own
        -- and is exact. The other active members stay behind the floor, judged
        -- on the member total rounded down to 5 (the figure memberCount
        -- publishes), never the exact one: the count is published only when
        -- that rounded total less the stewards is at least privacy_threshold.
        -- So every member total in the published bucket leaves at least the
        -- floor of other members, and one member joining or leaving inside a
        -- bucket never changes whether the count shows.
        'stewardCount', case when (pg_catalog.floor(member_totals.value / 5.0) * 5)::integer - steward_totals.value >= privacy_threshold
          then steward_totals.value::integer else null end,
        'stewardCountSuppressed', (pg_catalog.floor(member_totals.value / 5.0) * 5)::integer - steward_totals.value < privacy_threshold
      ) order by c.name, c.id)
      from public.chapters c
      cross join lateral (
        select pg_catalog.count(*) as value from public.member_chapter_memberships m
        where m.chapter_id = c.id and m.status = 'active'
      ) member_totals
      cross join lateral (
        select pg_catalog.count(distinct rc.user_id) as value
        from public.member_role_chapters rc
        join public.member_chapter_memberships m
          on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id and m.status = 'active'
        where rc.chapter_id = c.id and rc.role = 'steward'
      ) steward_totals
      where c.organization_id = org
    ), '[]'::jsonb),
    'cases', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'chapterId', counted.chapter_id, 'status', counted.status,
        'step', counted.step_bucket, 'workplaceKey', counted.case_type,
        'count', (pg_catalog.floor(counted.person_count / 5.0) * 5)::integer
      ) order by counted.chapter_id, counted.status, counted.case_type, counted.step_bucket)
      from (
        select cs.chapter_id, cs.status,
          case when cs.step in ('Intake', 'intake') then 0 else 2 end as step_bucket,
          cs.case_type, pg_catalog.count(distinct cs.user_id) as person_count
        from readable cs
        where cs.organization_id = org and cs.chapter_id is not null
          and cs.created_at >= period_start and cs.created_at < period_end
        group by cs.chapter_id, cs.status, step_bucket, cs.case_type
        having pg_catalog.count(distinct cs.user_id) >= privacy_threshold
      ) counted
    ), '[]'::jsonb),
    -- OPS-UG-ANALYTICS-READ-SIDE-SHIPPED-BUT-NOTHING-IN-PRODUCTION-WRITES-ORGANIZATION-ENGAGEMENT-EVENTS-20260921
    -- (owner ruling 2026-09-25, AUTHENTICATED PAGE-VIEW PRODUCER):
    -- public.record_workspace_page_view fills organization_page_views and
    -- writes one page_view engagement event per (person, path, minute). A
    -- (path, hat, day) total is published, rounded down to 5, only when it is
    -- itself at least privacy_threshold and at least privacy_threshold
    -- distinct people viewed that path that day (the page_view events carry
    -- the path before '|'), so a request total never stands in for a small
    -- person cohort.
    'usageViews', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'path', v.path, 'hat', v.hat, 'day', v.day,
        'count', (pg_catalog.floor(v.view_count / 5.0) * 5)::integer
      ) order by v.day, v.path, v.hat)
      from public.organization_page_views v
      where v.organization_id = org
        and v.day > ((generated - interval '30 days') at time zone 'UTC')::date
        and v.day <= (generated at time zone 'UTC')::date
        and v.view_count >= privacy_threshold
        and (
          select pg_catalog.count(distinct e.user_id)
          from public.organization_engagement_events e
          where e.organization_id = org and e.event_type = 'page_view'
            and e.occurred_at >= (v.day::timestamp at time zone 'UTC')
            and e.occurred_at < ((v.day + 1)::timestamp at time zone 'UTC')
            and pg_catalog.split_part(e.source_id, '|', 1) = v.path
        ) >= privacy_threshold
    ), '[]'::jsonb),
    'usageWindows', (
      select pg_catalog.jsonb_build_object(
        'organizationId', org,
        -- Distinct people with any engagement event (page views included) in
        -- the last day / 7 days / 30 days, rounded down to 5. Nested windows
        -- permit complement differencing, so an outer window is published only
        -- when the people it adds over the nearest published inner window also
        -- clear the floor.
        'dau', case when windows.dau_ok then (pg_catalog.floor(windows.dau / 5.0) * 5)::integer else null end,
        'wau', case when windows.wau_ok then (pg_catalog.floor(windows.wau / 5.0) * 5)::integer else null end,
        'mau', case when windows.mau_ok then (pg_catalog.floor(windows.mau / 5.0) * 5)::integer else null end,
        'suppressed', pg_catalog.jsonb_build_object(
          'dau', not windows.dau_ok,
          'wau', not windows.wau_ok,
          'mau', not windows.mau_ok
        )
      ) from (
        select gated.dau, gated.wau, gated.mau, gated.dau_ok, gated.wau_ok,
          gated.mau >= privacy_threshold
            and case
              when gated.wau_ok then gated.mau - gated.wau >= privacy_threshold
              when gated.dau_ok then gated.mau - gated.dau >= privacy_threshold
              else true
            end as mau_ok
        from (
          select counted.dau, counted.wau, counted.mau,
            counted.dau >= privacy_threshold as dau_ok,
            counted.wau >= privacy_threshold
              and (counted.dau < privacy_threshold or counted.wau - counted.dau >= privacy_threshold) as wau_ok
          from (
            select
              pg_catalog.count(distinct user_id) filter (where occurred_at >= generated - interval '1 day') as dau,
              pg_catalog.count(distinct user_id) filter (where occurred_at >= generated - interval '7 days') as wau,
              pg_catalog.count(distinct user_id) filter (where occurred_at >= generated - interval '30 days') as mau
            from public.organization_engagement_events where organization_id = org
          ) counted
        ) gated
      ) windows
    ),
    'series', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'chapterId', c.id,
        'openCases', case when case_totals.value >= privacy_threshold and case_totals.minimum_cell >= privacy_threshold
          then (pg_catalog.floor(case_totals.value / 5.0) * 5)::integer else null end,
        'openCasesSuppressed', case_totals.value < privacy_threshold or case_totals.minimum_cell < privacy_threshold,
        -- Share of recorded roster slots marked present over 180 days; guests
        -- are not on the roster. Published only when both the attending and
        -- the non-attending cohorts clear the person floor, so the rate cannot
        -- disclose a small absent cohort by complement.
        'attendanceRate', case when attendance_totals.present_people >= privacy_threshold
          and attendance_totals.missed_people >= privacy_threshold
          and attendance_totals.roster_rows > 0
          then pg_catalog.round(100.0 * attendance_totals.present_rows / attendance_totals.roster_rows, 0)
          else null end,
        -- Mean per-member engagement score (the client taxonomy's caps and
        -- weights, 180 days) over the chapter's active members.
        'engagementMean', case when engagement_totals.members >= privacy_threshold
          then pg_catalog.round(engagement_totals.mean_score, 1) else null end,
        -- Page-view totals are not person-level, so chapter portal use is the
        -- rounded 30-day distinct-person cohort of active members seen online.
        'usageViews', case when usage_totals.value >= privacy_threshold
          then (pg_catalog.floor(usage_totals.value / 5.0) * 5)::integer else null end
      ) order by c.id)
      from public.chapters c
      cross join lateral (
        select totals.value, minima.minimum_cell
        from (
          select pg_catalog.count(distinct cs.user_id) as value
          from readable cs
          where cs.organization_id = org and cs.chapter_id = c.id and cs.status = 'active'
            and cs.created_at >= period_start and cs.created_at < period_end
        ) totals
        cross join (
          select coalesce(pg_catalog.min(cell.cell_people), 0) as minimum_cell
          from (
            select pg_catalog.count(distinct cs.user_id) as cell_people
            from readable cs
            where cs.organization_id = org and cs.chapter_id = c.id and cs.status = 'active'
              and cs.created_at >= period_start and cs.created_at < period_end
            group by cs.case_type, case when cs.step in ('Intake', 'intake') then 0 else 2 end
          ) cell
        ) minima
      ) case_totals
      cross join lateral (
        select
          pg_catalog.count(distinct ma.user_id) filter (where ma.attendance_status = 'present') as present_people,
          pg_catalog.count(distinct ma.user_id) filter (where ma.attendance_status <> 'present') as missed_people,
          pg_catalog.count(*) as roster_rows,
          pg_catalog.count(*) filter (where ma.attendance_status = 'present') as present_rows
        from public.meeting_attendance ma
        join public.chapter_records r on r.id = ma.record_id and r.chapter_id = ma.chapter_id
        where ma.chapter_id = c.id
          and ma.attendance_status in ('present', 'absent', 'excused')
          and r.lifecycle_status <> 'archived'
          and r.occurred_at >= attendance_start and r.occurred_at <= generated
      ) attendance_totals
      cross join lateral (
        select pg_catalog.count(*) as members,
          coalesce(pg_catalog.avg(coalesce(scored.score, 0)), 0) as mean_score
        from public.member_chapter_memberships m
        left join (
          select per_type.user_id,
            least(100, pg_catalog.sum(least(per_type.event_count::numeric / weights.cap, 1) * weights.weight)) as score
          from (
            select e.user_id, e.event_type, pg_catalog.count(*) as event_count
            from public.organization_engagement_events e
            where e.organization_id = org and e.chapter_id = c.id
              and e.occurred_at >= generated - interval '180 days'
            group by e.user_id, e.event_type
          ) per_type
          join (values
            ('meeting_check_in', 10, 30),
            ('qa_contribution', 15, 25),
            ('poll_vote', 5, 10),
            ('survey_response', 3, 10),
            ('event_rsvp', 8, 15),
            ('authorized_contact', 5, 10)
          ) as weights(event_type, cap, weight) on weights.event_type = per_type.event_type
          group by per_type.user_id
        ) scored on scored.user_id = m.user_id
        where m.chapter_id = c.id and m.status = 'active'
      ) engagement_totals
      cross join lateral (
        select pg_catalog.count(distinct p.user_id) as value
        from public.member_presence p
        join public.member_chapter_memberships m
          on m.user_id = p.user_id and m.chapter_id = c.id and m.status = 'active'
        where p.organization_id = org and p.last_seen_at >= generated - interval '30 days'
      ) usage_totals
      where c.organization_id = org
    ), '[]'::jsonb),
    'heatmapPoints', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'kind', 'grievance', 'rowKey', counted.chapter_id,
        'colKey', counted.case_type,
        'count', (pg_catalog.floor(counted.person_count / 5.0) * 5)::integer
      ) order by counted.chapter_id, counted.case_type)
      from (
        with scoped as (
          select cs.user_id, cs.chapter_id, cs.case_type, cs.status,
            case when cs.step in ('Intake', 'intake') then 0 else 2 end as step_bucket
          from readable cs
          where cs.organization_id = org and cs.chapter_id is not null
            and cs.created_at >= period_start and cs.created_at < period_end
        ), totals as (
          select scoped.chapter_id, scoped.case_type,
            pg_catalog.count(distinct scoped.user_id) as person_count
          from scoped group by scoped.chapter_id, scoped.case_type
        ), minima as (
          select cells.chapter_id, cells.case_type, pg_catalog.min(cells.cell_people) as minimum_cell
          from (
            select scoped.chapter_id, scoped.case_type, scoped.status, scoped.step_bucket,
              pg_catalog.count(distinct scoped.user_id) as cell_people
            from scoped
            group by scoped.chapter_id, scoped.case_type, scoped.status, scoped.step_bucket
          ) cells
          group by cells.chapter_id, cells.case_type
        )
        select totals.chapter_id, totals.case_type, totals.person_count
        from totals join minima using (chapter_id, case_type)
        where totals.person_count >= privacy_threshold and minima.minimum_cell >= privacy_threshold
      ) counted
    ), '[]'::jsonb),
    'engagementCounts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'chapterId', counted.chapter_id,
        'eventType', counted.event_type,
        'count', (pg_catalog.floor(counted.person_count / 5.0) * 5)::integer
      ) order by counted.chapter_id, counted.event_type)
      from (
        select e.chapter_id, e.event_type, pg_catalog.count(distinct e.user_id) as person_count
        from public.organization_engagement_events e
        where e.organization_id = org
          and e.event_type <> 'page_view'
          and e.occurred_at >= generated - interval '180 days'
        group by e.chapter_id, e.event_type
        having pg_catalog.count(distinct e.user_id) >= privacy_threshold
      ) counted
    ), '[]'::jsonb),
    'engagementHistogram', pg_catalog.jsonb_build_object(
      'organizationId', org, 'privacyThreshold', privacy_threshold
    ),
    -- One row per recorded meeting in the last 180 days (newest 200). Counts
    -- are distinct people (one attendance row per record and member), rounded
    -- down to 5 and withheld below the person floor. The roster (rsvpGoing) is
    -- published only when the non-attending cohort also clears the floor, so
    -- rsvpGoing minus checkIns cannot disclose a small absent cohort.
    'attendanceEvents', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'id', counted.record_id, 'chapterId', counted.chapter_id,
        'startsAt', counted.occurred_at,
        'checkIns', case when counted.present_people >= privacy_threshold
          then (pg_catalog.floor(counted.present_people / 5.0) * 5)::integer else null end,
        'rsvpGoing', case when counted.present_people >= privacy_threshold
          and counted.roster_people - counted.present_people >= privacy_threshold
          then (pg_catalog.floor(counted.roster_people / 5.0) * 5)::integer else null end
      ) order by counted.occurred_at desc, counted.record_id)
      from (
        select r.id as record_id, r.chapter_id, r.occurred_at,
          pg_catalog.count(*) filter (where ma.attendance_status = 'present') as present_people,
          pg_catalog.count(*) filter (where ma.attendance_status in ('present', 'absent', 'excused')) as roster_people
        from public.chapter_records r
        join public.chapters c on c.id = r.chapter_id and c.organization_id = org
        join public.meeting_attendance ma on ma.record_id = r.id and ma.chapter_id = r.chapter_id
        where r.lifecycle_status <> 'archived'
          and r.occurred_at >= attendance_start and r.occurred_at <= generated
        group by r.id, r.chapter_id, r.occurred_at
        order by r.occurred_at desc, r.id
        limit 200
      ) counted
    ), '[]'::jsonb),
    'attendanceCohorts', pg_catalog.jsonb_build_object(
      'organizationId', org, 'firstTime', null, 'repeat', null, 'suppressed', true
    )
  ) into result;
  -- Server-derived export counts for this issued snapshot: every published
  -- row, and the rows that carry at least one withheld (null) measure.
  select pg_catalog.count(*)::integer,
    (pg_catalog.count(*) filter (where exists (
      select 1 from pg_catalog.jsonb_each(published.value) field
      where field.value = 'null'::jsonb
    )))::integer
  into published_rows, withheld_rows
  from pg_catalog.jsonb_array_elements(
    (result -> 'chapters') || (result -> 'cases') || (result -> 'series')
      || (result -> 'heatmapPoints') || (result -> 'engagementCounts')
      || (result -> 'attendanceEvents')
  ) published;
  result := result || pg_catalog.jsonb_build_object('snapshotId', snapshot_id);
  perform private.mi1_write_tenant_audit(org, 'analytics_snapshot_read', pg_catalog.jsonb_build_object(
    'organizationId', org, 'surface', 'organization_analytics_snapshot',
    'entityId', snapshot_id, 'rowCount', published_rows, 'suppressedCount', withheld_rows
  ));
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_organization_coordination_export_payload(p_run_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();
declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  export_run public.organization_coordination_export_runs%rowtype;
  content text;
  dataset_table jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.has_organization_role(organization, array['coordinator','admin','vp']) then
    raise exception 'organization export role required' using errcode = '42501';
  end if;
  if not private.organization_is_union(organization) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  select * into export_run
  from public.organization_coordination_export_runs run
  where run.id = p_run_id and run.organization_id = organization
    and (
      (run.delivery_mode = 'internal_download' and run.status = 'ready')
      or (run.delivery_mode in ('email_unset', 'sftp_unset') and run.status in ('delivered', 'not_configured'))
    )
    and run.expires_at > pg_catalog.now();
  if not found then
    raise exception 'ready organization export unavailable' using errcode = '22023';
  end if;
  if not private.has_organization_role(organization, private.organization_export_dataset_roles(export_run.dataset)) then
    raise exception 'organization export role required' using errcode = '42501';
  end if;
  if private.organization_export_restored_dataset(export_run.dataset)
     and not private.organization_feature_enabled(organization, 'features.automation.scheduled_dataset_exports') then
    raise exception 'scheduled dataset exports are turned off for this organization' using errcode = '42501';
  end if;

  dataset_table := private.organization_export_dataset(organization, export_run.dataset);

  if export_run.dataset = 'coordination_records' and export_run.format = 'json' then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', record.id,
      'kind', record.kind,
      'title', record.title,
      'status', record.status,
      'visibility', record.visibility,
      'updatedAt', record.updated_at
    ) order by record.updated_at desc, record.id desc), '[]'::jsonb)::text
    into content
    from public.organization_coordination_records record
    where private.organization_is_union(record.organization_id)
      and (record.organization_id = organization
      or exists (
        select 1
        from public.organization_coordination_organization_participants participant
        where participant.record_id = record.id
          and participant.organization_id = organization
          and participant.status = 'active'
      ));
  elsif export_run.dataset = 'coordination_records' then
    select 'id,kind,title,status,visibility,updated_at' || pg_catalog.chr(10)
      || coalesce(pg_catalog.string_agg(
        private.organization_coordination_csv_cell(record.id::text) || ','
        || private.organization_coordination_csv_cell(record.kind) || ','
        || private.organization_coordination_csv_cell(record.title) || ','
        || private.organization_coordination_csv_cell(record.status) || ','
        || private.organization_coordination_csv_cell(record.visibility) || ','
        || private.organization_coordination_csv_cell(record.updated_at::text),
        pg_catalog.chr(10) order by record.updated_at desc, record.id desc
      ), '')
    into content
    from public.organization_coordination_records record
    where private.organization_is_union(record.organization_id)
      and (record.organization_id = organization
      or exists (
        select 1
        from public.organization_coordination_organization_participants participant
        where participant.record_id = record.id
          and participant.organization_id = organization
          and participant.status = 'active'
      ));
  elsif export_run.format = 'json' then
    select coalesce(pg_catalog.jsonb_agg((
      select pg_catalog.jsonb_object_agg(col.name, row_value.value -> (col.position::integer - 1))
      from pg_catalog.jsonb_array_elements_text(dataset_table -> 'columns') with ordinality as col(name, position)
    ) order by row_value.ordinality), '[]'::jsonb)::text
    into content
    from pg_catalog.jsonb_array_elements(dataset_table -> 'rows') with ordinality as row_value(value, ordinality);
  else
    select (
      select pg_catalog.string_agg(private.organization_coordination_csv_cell(col.name), ',' order by col.position)
      from pg_catalog.jsonb_array_elements_text(dataset_table -> 'columns') with ordinality as col(name, position)
    ) || pg_catalog.chr(10) || coalesce((
      select pg_catalog.string_agg((
        select pg_catalog.string_agg(private.organization_coordination_csv_cell(cell.value), ',' order by cell.position)
        from pg_catalog.jsonb_array_elements_text(row_value.value) with ordinality as cell(value, position)
      ), pg_catalog.chr(10) order by row_value.ordinality)
      from pg_catalog.jsonb_array_elements(dataset_table -> 'rows') with ordinality as row_value(value, ordinality)
    ), '')
    into content;
  end if;

  return pg_catalog.jsonb_build_object(
    'runId', export_run.id,
    'dataset', export_run.dataset,
    'filename', case when export_run.dataset = 'coordination_records'
        then 'coordination-export-' else pg_catalog.replace(export_run.dataset, '_', '-') || '-export-' end
      || pg_catalog.to_char(export_run.created_at at time zone 'UTC', 'YYYYMMDDHH24MISS')
      || '.' || export_run.format,
    'mimeType', case when export_run.format = 'json'
      then 'application/json' else 'text/csv' end,
    'content', content,
    'rowCount', export_run.row_count,
    'table', dataset_table
  );
end;

end;
$function$;

CREATE OR REPLACE FUNCTION public.get_organization_coordination_extensions()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  staff boolean;
  merger_staff boolean;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if organization is null then
    return pg_catalog.jsonb_build_object(
      'state', 'empty', 'organizationId', null,
      'directory', '[]'::jsonb, 'permissions', '[]'::jsonb,
      'invitations', '[]'::jsonb, 'badges', '[]'::jsonb,
      'recentActivity', '[]'::jsonb, 'organizationParticipants', '[]'::jsonb,
      'userParticipants', '[]'::jsonb, 'mergeMatches', '[]'::jsonb,
      'mergeJobs', '[]'::jsonb, 'pageAttachments', '[]'::jsonb,
      'mobilizationProgress', '[]'::jsonb
    );
  end if;
  if not private.is_organization_member(organization) then
    raise exception 'organization membership required' using errcode = '42501';
  end if;
  staff := private.organization_coordination_is_staff(organization);
  merger_staff := private.has_organization_role(organization, array['admin','vp']);

  insert into public.organization_network_access_events (
    actor_organization_id, subject_organization_id, actor_user_id,
    action, outcome
  )
  select organization, profile.organization_id, caller,
    'directory_viewed', 'allowed'
  from public.organization_network_directory_profiles profile
  where profile.organization_id <> organization
    and private.organization_network_can_discover(profile.organization_id)
  order by profile.organization_id
  limit 100;

  return pg_catalog.jsonb_build_object(
    'state', 'ready', 'organizationId', organization,
    'directory', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', profile.organization_id,
        'displayName', profile.display_name,
        'summary', profile.summary,
        'visibility', profile.visibility,
        'contactMode', profile.contact_mode,
        'parentOrganizationId', profile.parent_organization_id,
        'updatedAt', profile.updated_at
      ) order by profile.display_name, profile.organization_id)
      from public.organization_network_directory_profiles profile
      where private.organization_network_can_discover(profile.organization_id)
    ), '[]'::jsonb),
    'permissions', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', permission.id,
        'networkRecordId', permission.network_record_id,
        'grantorOrganizationId', permission.grantor_organization_id,
        'granteeOrganizationId', permission.grantee_organization_id,
        'capability', permission.capability,
        'status', permission.status,
        'updatedAt', coalesce(permission.revoked_at, permission.granted_at)
      ) order by permission.capability, permission.granted_at desc)
      from public.organization_network_permission_grants permission
      where permission.grantor_organization_id = organization
        or permission.grantee_organization_id = organization
    ), '[]'::jsonb) else '[]'::jsonb end,
    'invitations', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'recordId', participant.record_id,
        'title', item.title,
        'kind', item.kind,
        'role', participant.role,
        'invitedAt', participant.created_at
      ) order by participant.created_at desc, participant.id desc)
      from public.organization_coordination_organization_participants participant
      join public.organization_coordination_records item
        on item.id = participant.record_id
      where participant.organization_id = organization
        and participant.status = 'invited'
    ), '[]'::jsonb) else '[]'::jsonb end,
    'badges', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'missionId', badge.mission_id,
        'alias', badge.privacy_alias,
        'badge', badge.badge_key,
        'awardedAt', badge.awarded_at
      ) order by badge.awarded_at desc, badge.badge_key)
      from public.organization_mission_badges badge
      where private.organization_coordination_can_read(badge.mission_id)
    ), '[]'::jsonb),
    'recentActivity', coalesce((
      select pg_catalog.jsonb_agg(activity.item order by activity.created_at desc)
      from (
        select event.created_at,
          pg_catalog.jsonb_build_object(
            'recordId', event.record_id,
            'type', event.event_type,
            'fromStatus', event.from_status,
            'toStatus', event.to_status,
            'pointsDelta', event.points_delta,
            'createdAt', event.created_at
          ) as item
        from public.organization_coordination_events event
        where private.organization_coordination_can_read(event.record_id)
        order by event.created_at desc, event.id desc limit 100
      ) activity
    ), '[]'::jsonb),
    'organizationParticipants', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'recordId', participant.record_id,
        'organizationId', participant.organization_id,
        'role', participant.role,
        'status', participant.status,
        'updatedAt', participant.updated_at
      ) order by participant.updated_at desc, participant.id desc)
      from public.organization_coordination_organization_participants participant
      where private.organization_coordination_can_read(participant.record_id)
    ), '[]'::jsonb) else '[]'::jsonb end,
    'userParticipants', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'recordId', participant.record_id,
        'alias', participant.privacy_alias,
        'role', participant.role,
        'status', participant.status,
        'points', participant.points,
        'self', participant.user_id = caller
      ) order by participant.updated_at desc, participant.id desc)
      from public.organization_coordination_user_participants participant
      where private.organization_coordination_can_read(participant.record_id)
        and (staff or participant.user_id = caller)
    ), '[]'::jsonb),
    'mergeMatches', case when merger_staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', review.id, 'planId', review.plan_id,
        'sourceUserId', review.source_user_id,
        'targetUserId', review.target_user_id,
        'decision', review.decision, 'reviewedAt', review.reviewed_at
      ) order by review.created_at, review.id)
      from public.organization_merge_match_reviews review
      where private.organization_coordination_can_read(review.plan_id)
    ), '[]'::jsonb) else '[]'::jsonb end,
    'mergeJobs', case when merger_staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', job.id, 'planId', job.plan_id,
        'sourceOrganizationId', job.source_organization_id,
        'targetOrganizationId', job.target_organization_id,
        'status', job.status,
        'approvedMatchCount', job.approved_match_count,
        'requestedAt', job.requested_at,
        'completedAt', job.completed_at
      ) order by job.requested_at desc, job.id desc)
      from public.organization_merge_jobs job
      where job.source_organization_id = organization
        or job.target_organization_id = organization
    ), '[]'::jsonb) else '[]'::jsonb end,
    'pageAttachments', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', attachment.id, 'pageId', attachment.page_id,
        'documentId', attachment.chapter_document_id,
        'label', attachment.label, 'attachedAt', attachment.attached_at
      ) order by attachment.attached_at, attachment.id)
      from public.organization_coordination_page_attachments attachment
      where private.organization_coordination_can_read(attachment.page_id)
    ), '[]'::jsonb),
    'mobilizationProgress', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'campaignId', campaign.id,
        'title', campaign.title,
        'totalOutreach', campaign.total_outreach,
        'reached', campaign.reached,
        'committed', campaign.committed,
        'attended', campaign.attended
      ) order by campaign.title, campaign.id)
      from (
        select record.id, record.title,
          pg_catalog.count(outreach.id)::integer as total_outreach,
          pg_catalog.count(outreach.id) filter (where outreach.disposition = 'reached')::integer as reached,
          pg_catalog.count(outreach.id) filter (where outreach.disposition = 'committed')::integer as committed,
          pg_catalog.count(outreach.id) filter (where outreach.disposition = 'attended')::integer as attended
        from public.organization_coordination_records record
        left join public.organization_coordination_outreach_events outreach
          on outreach.campaign_id = record.id
        where record.organization_id = organization
          and record.kind = 'mobilization_campaign'
        group by record.id, record.title
      ) campaign
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_public_chapter_microsite_editor(p_chapter_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  profile_row public.public_site_records%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.organization_coordination_is_staff(organization) then
    raise exception 'chapter publishing role required' using errcode = '42501';
  end if;
  select * into profile_row from public.public_site_records chapter
  where chapter.organization_id = organization
    and chapter.id = p_chapter_code and chapter.kind = 'chapter';
  if not found then
    return pg_catalog.jsonb_build_object(
      'state', 'missing', 'chapterCode', p_chapter_code,
      'sections', '[]'::jsonb, 'pages', '[]'::jsonb,
      'attachments', '[]'::jsonb, 'takeovers', '[]'::jsonb
    );
  end if;
  return pg_catalog.jsonb_build_object(
    'state', 'ready', 'chapterCode', p_chapter_code,
    'profile', pg_catalog.jsonb_build_object(
      'titleEn', profile_row.title_en, 'titleEs', profile_row.title_es,
      'bodyEn', profile_row.body_en, 'bodyEs', profile_row.body_es,
      'published', profile_row.is_published, 'updatedAt', profile_row.updated_at
    ),
    'sections', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'slug', section.slug,
        'titleEn', section.title_en, 'titleEs', section.title_es,
        'bodyEn', section.body_en, 'bodyEs', section.body_es,
        'sortOrder', section.sort_order,
        'published', section.is_published,
        'updatedAt', section.updated_at
      ) order by section.sort_order, section.slug)
      from public.public_chapter_sections section
      where section.organization_id = organization
        and section.chapter_code = p_chapter_code
    ), '[]'::jsonb),
    'pages', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'sectionSlug', page.section_slug, 'slug', page.slug,
        'titleEn', page.title_en, 'titleEs', page.title_es,
        'bodyEn', page.body_en, 'bodyEs', page.body_es,
        'sortOrder', page.sort_order, 'published', page.is_published,
        'updatedAt', page.updated_at
      ) order by page.section_slug, page.sort_order, page.slug)
      from public.public_chapter_pages page
      where page.organization_id = organization
        and page.chapter_code = p_chapter_code
    ), '[]'::jsonb),
    'attachments', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', attachment.id, 'sectionSlug', attachment.section_slug,
        'pageSlug', attachment.page_slug,
        'documentId', attachment.chapter_document_id,
        'label', attachment.label, 'attachedAt', attachment.attached_at
      ) order by attachment.section_slug, attachment.page_slug,
        attachment.attached_at, attachment.id)
      from public.public_chapter_page_attachments attachment
      where attachment.organization_id = organization
        and attachment.chapter_code = p_chapter_code
    ), '[]'::jsonb),
    'takeovers', case when private.has_organization_role(
      organization, array['coordinator','admin','vp']
    ) then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', takeover.id, 'sectionSlug', takeover.section_slug,
        'pageSlug', takeover.page_slug, 'reason', takeover.reason,
        'takenOverAt', takeover.taken_over_at
      ) order by takeover.taken_over_at desc, takeover.id desc)
      from public.public_chapter_page_takeovers takeover
      where takeover.organization_id = organization
        and takeover.chapter_code = p_chapter_code
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_staff_mfa_policy()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  policy_org uuid := private.current_mobile_staff_organization();
  staff_total integer;
  staff_enrolled integer;
begin
  if caller is null
     or policy_org is null
     or not private.mfa_satisfied()
     or not private.has_organization_role(policy_org, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  select pg_catalog.count(*)::integer,
         pg_catalog.count(*) filter (
           where private.has_second_factor(scoped_staff.user_id)
         )::integer
    into staff_total, staff_enrolled
  from (
    select g.user_id
    from public.organization_role_grants g
    join public.organization_memberships om
      on om.organization_id = g.organization_id
     and om.user_id = g.user_id
     and om.status = 'active'
    where g.organization_id = policy_org
    union
    select rc.user_id
    from public.member_role_chapters rc
    join public.chapters c
      on c.id = rc.chapter_id
     and c.organization_id = policy_org
    join public.member_chapter_memberships cm
      on cm.user_id = rc.user_id
     and cm.chapter_id = rc.chapter_id
     and cm.status = 'active'
    join public.organization_memberships om
      on om.organization_id = c.organization_id
     and om.user_id = rc.user_id
     and om.status = 'active'
  ) scoped_staff;

  return pg_catalog.jsonb_build_object(
    'requireStaffMfa', private.staff_mfa_required(policy_org),
    'requireMemberMfa', coalesce((select p.require_member_mfa from public.org_security_policy p where p.organization_id = policy_org), false),
    'staffTotal', coalesce(staff_total, 0),
    'staffEnrolled', coalesce(staff_enrolled, 0),
    'callerEnrolled', private.has_second_factor(caller),
    'updatedAt', (
      select p.updated_at
      from public.org_security_policy p
      where p.organization_id = policy_org
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.invite_organization_coordination_participant(p_record_id uuid, p_organization_id uuid, p_role text DEFAULT 'member'::text, p_idempotency_key uuid DEFAULT extensions.gen_random_uuid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  item public.organization_coordination_records%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.has_organization_role(organization, array['coordinator','admin','vp']) then
    raise exception 'organization invitation role required' using errcode = '42501';
  end if;
  select * into item from public.organization_coordination_records r
  where r.id = p_record_id and r.kind in ('coalition', 'coalition_campaign')
    and r.status = 'active';
  if not found or not private.organization_coordination_can_read(item.id)
    or p_organization_id = organization
    or p_role not in ('member', 'observer', 'approver')
    or not exists (
      select 1 from public.organizations o
      where o.id = p_organization_id and o.status = 'active'
    ) then
    raise exception 'coalition participant unavailable' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.organization_coordination_organization_participants p
    where p.record_id = item.id and p.organization_id = organization
      and p.status = 'active' and p.role in ('owner', 'approver')
  ) then
    raise exception 'coalition invitation authority required' using errcode = '42501';
  end if;
  insert into public.organization_coordination_organization_participants (
    record_id, organization_id, role, status, invited_by
  ) values (item.id, p_organization_id, p_role, 'invited', caller)
  on conflict (record_id, organization_id) do update
    set role = excluded.role, status = 'invited', invited_by = caller,
        responded_by = null, updated_at = pg_catalog.clock_timestamp();
  insert into public.organization_coordination_events (
    record_id, organization_id, actor_user_id, event_type, to_status,
    metadata, idempotency_key
  ) values (
    item.id, organization, caller, 'organization_invited', 'invited',
    pg_catalog.jsonb_build_object(
      'organizationId', p_organization_id, 'role', p_role
    ), p_idempotency_key
  ) on conflict (idempotency_key) do nothing;
  return pg_catalog.jsonb_build_object(
    'invited', true, 'recordId', item.id,
    'organizationId', p_organization_id
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_failed_login_operations_inbox(p_status text DEFAULT NULL::text, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org_id uuid := private.current_mobile_staff_organization(); threshold integer := 5; result jsonb;
begin
  if org_id is null or not private.has_organization_role(org_id, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('open', 'reviewed', 'dismissed') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  if p_limit not between 1 and 100 then raise exception 'invalid limit' using errcode = '22023'; end if;
  select coalesce((v.value #>> '{}')::integer, (d.default_value #>> '{}')::integer)
  into threshold
  from public.platform_setting_definitions d
  left join public.organization_setting_values v on v.organization_id = org_id and v.setting_key = d.key
  where d.key = 'security.failed_login_alert_threshold';

  select pg_catalog.jsonb_build_object(
    'openLast24Hours', (select count(*) from public.organization_failed_login_attempts a
      where a.organization_id = org_id and a.status = 'open' and a.occurred_at >= pg_catalog.now() - interval '24 hours'),
    -- Every open report, uncapped: the admin overview's attention count must
    -- not depend on the bounded page below
    -- (REQ-UNIONGROUND-ADMIN-OVERVIEW-GOALS-AND-ACTIVITY-LOG-20261030).
    'openCount', (select count(*) from public.organization_failed_login_attempts a
      where a.organization_id = org_id and a.status = 'open'),
    'attentionThreshold', threshold,
    'items', coalesce((select pg_catalog.jsonb_agg(row_data order by occurred_at desc) from (
      select a.occurred_at, pg_catalog.jsonb_build_object(
        'id', a.id,
        'memberName', coalesce(p.full_name, 'Former member'),
        'memberReference', pg_catalog.upper(pg_catalog.right(a.identity_hash, 6)),
        'method', a.method,
        'source', a.source,
        'userAgent', a.user_agent,
        'status', a.status,
        'dispositionNote', a.disposition_note,
        'occurredAt', a.occurred_at,
        'reviewedAt', a.reviewed_at
      ) as row_data
      from public.organization_failed_login_attempts a
      left join public.member_profiles p on p.id = a.member_user_id
      where a.organization_id = org_id and (p_status is null or a.status = p_status)
      order by a.occurred_at desc limit p_limit
    ) bounded), '[]'::jsonb)
  ) into result;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_organization_configuration_audit(p_setting_key text, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org_id uuid := private.current_mobile_staff_organization();
  result jsonb;
begin
  if org_id is null or not private.has_organization_role(org_id, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'invalid limit' using errcode = '22023'; end if;
  if p_setting_key is not null and p_setting_key !~ '^[a-z][a-zA-Z0-9_.-]{1,79}$' then
    raise exception 'invalid setting key' using errcode = '22023';
  end if;

  select pg_catalog.jsonb_build_object('items', coalesce(pg_catalog.jsonb_agg(row_data order by created_at desc, id desc), '[]'::jsonb))
  into result
  from (
    select a.created_at, a.id, pg_catalog.jsonb_build_object(
      'id', a.id,
      'action', a.action,
      'key', a.item_key,
      'previousValue', a.previous_value,
      'newValue', a.new_value,
      'actorName', case when a.actor_user_id is null then null else coalesce(p.full_name, 'Former member') end,
      'createdAt', a.created_at
    ) as row_data
    from public.organization_configuration_audit a
    left join public.member_profiles p on p.id = a.actor_user_id
    where a.organization_id = org_id
      and (p_setting_key is null or a.item_key = p_setting_key)
    order by a.created_at desc, a.id desc
    limit p_limit
  ) bounded;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_member_mfa_reset(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  recorded_at timestamptz;
  member_lang text;
  notice_title text;
  notice_body text;
  inserted integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or not (public.member_has_role(array['admin'])
      or (private.current_member_chapter() is null and private.mfa_satisfied()
          and private.has_organization_role(private.current_mobile_staff_organization(), array['admin']))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_user_id = caller then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  select max(a.created_at) into recorded_at
  from public.member_admin_audit a
  where a.actor = caller
    and a.target_user = p_user_id
    and a.action = 'reset_mfa'
    and a.created_at > pg_catalog.now() - interval '15 minutes';
  if recorded_at is null then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  select coalesce(p.language, 'en') into member_lang
  from public.member_profiles p
  where p.id = p_user_id
    and exists (
      select 1
      from public.chapters pc
      where pc.id = p.chapter_id
        and pc.organization_id = private.current_mobile_staff_organization()
    )
    and exists (
      select 1
      from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id
      where m.user_id = p.id
        and m.status = 'active'
        and c.organization_id = private.current_mobile_staff_organization()
        and (
          private.has_organization_role(c.organization_id, array['admin'])
          or private.member_has_chapter_role(m.chapter_id, array['admin'])
        )
    );
  if member_lang is null then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  if member_lang = 'es' then
    notice_title := 'Un administrador restableció la verificación en dos pasos';
    notice_body := 'Un administrador quitó el autenticador de tu cuenta y cerró tus sesiones abiertas. Vuelve a configurar la verificación en dos pasos desde Ajustes. Si no lo pediste, contacta a tu oficina local de inmediato.';
  else
    notice_title := 'Two-step sign-in was reset by an administrator';
    notice_body := 'An administrator removed the authenticator from your account and signed out your open sessions. Set up two-step sign-in again from Settings. If you did not ask for this, contact your local office immediately.';
  end if;

  if exists (
    select 1 from public.member_notifications n
    where n.user_id = p_user_id
      and n.created_at >= recorded_at
      and n.title in ('Two-step sign-in was reset by an administrator',
                      'Un administrador restableció la verificación en dos pasos')
  ) then
    return pg_catalog.jsonb_build_object('userId', p_user_id, 'notified', false, 'duplicate', true);
  end if;

  insert into public.member_notifications (user_id, title, body, kind)
  values (p_user_id, notice_title, notice_body, 'general');
  get diagnostics inserted = row_count;

  return pg_catalog.jsonb_build_object('userId', p_user_id, 'notified', inserted = 1);
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_member_mfa_reset_incomplete(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  reset_at timestamptz;
  member_lang text;
  notice_title text;
  notice_body text;
  inserted integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or not (public.member_has_role(array['admin'])
      or (private.current_member_chapter() is null and private.mfa_satisfied()
          and private.has_organization_role(private.current_mobile_staff_organization(), array['admin']))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_user_id = caller then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  -- Same target scope as the sibling MFA-reset authorities (20260924100000):
  -- the tenant check plus the chapter-scope predicate on an active membership.
  select coalesce(p.language, 'en') into member_lang
  from public.member_profiles p
  where p.id = p_user_id
    and exists (
      select 1
      from public.chapters pc
      where pc.id = p.chapter_id
        and pc.organization_id = private.current_mobile_staff_organization()
    )
    and exists (
      select 1
      from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id
      where m.user_id = p.id
        and m.status = 'active'
        and c.organization_id = private.current_mobile_staff_organization()
        and (
          private.has_organization_role(c.organization_id, array['admin'])
          or private.member_has_chapter_role(m.chapter_id, array['admin'])
        )
    );
  if member_lang is null then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  -- Bound to a reset this caller just began: begin_mfa_reset wrote the
  -- boundary and named itself in reset_by.
  select b.invalid_before into reset_at
  from private.member_mfa_reset_boundaries b
  where b.user_id = p_user_id
    and b.reset_by = caller
    and b.invalid_before >= pg_catalog.clock_timestamp() - interval '15 minutes'
  for update;
  if not found then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.member_notifications n
    where n.user_id = p_user_id
      and n.created_at >= reset_at
      and n.title in ('Two-step sign-in was reset by an administrator',
                      'Un administrador restableció la verificación en dos pasos',
                      'Two-step sign-in reset did not finish',
                      'El restablecimiento de la verificación en dos pasos no terminó')
  ) then
    return pg_catalog.jsonb_build_object(
      'userId', p_user_id, 'notified', false, 'duplicate', true);
  end if;

  if member_lang = 'es' then
    notice_title := 'El restablecimiento de la verificación en dos pasos no terminó';
    notice_body := 'Un administrador empezó a restablecer la verificación en dos pasos de tu cuenta y cerró tus sesiones abiertas, pero el restablecimiento no terminó. Tu autenticador no se quitó y sigue funcionando: vuelve a iniciar sesión con el código de tu aplicación de autenticación. Si no lo pediste, contacta a tu oficina local de inmediato.';
  else
    notice_title := 'Two-step sign-in reset did not finish';
    notice_body := 'An administrator started resetting two-step sign-in on your account and signed out your open sessions, but the reset did not finish. Your authenticator was not removed and still works: sign in again with the code from your authenticator app. If you did not ask for this, contact your local office immediately.';
  end if;

  insert into public.member_notifications (user_id, title, body, kind)
  values (p_user_id, notice_title, notice_body, 'general');
  get diagnostics inserted = row_count;

  return pg_catalog.jsonb_build_object(
    'userId', p_user_id, 'notified', inserted = 1, 'duplicate', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.queue_member_mfa_reset_notice(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  owed_at timestamptz;
  sent_at timestamptz;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or not (public.member_has_role(array['admin'])
      or (private.current_member_chapter() is null and private.mfa_satisfied()
          and private.has_organization_role(private.current_mobile_staff_organization(), array['admin']))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_user_id = caller then
    raise exception 'invalid target' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.member_profiles p
    where p.id = p_user_id
      and exists (
        select 1
        from public.chapters pc
        where pc.id = p.chapter_id
          and pc.organization_id = private.current_mobile_staff_organization()
      )
      and exists (
        select 1
        from public.member_chapter_memberships m
        join public.chapters c on c.id = m.chapter_id
        where m.user_id = p.id
          and m.status = 'active'
          and c.organization_id = private.current_mobile_staff_organization()
          and (
            private.has_organization_role(c.organization_id, array['admin'])
            or private.member_has_chapter_role(m.chapter_id, array['admin'])
          )
      )
  ) then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  select b.invalid_before, b.notice_sent_at into owed_at, sent_at
  from private.member_mfa_reset_boundaries b
  where b.user_id = p_user_id
    and b.reset_by = caller
  for update;
  if not found then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  update private.member_mfa_reset_boundaries
  set notice_owed_at = owed_at
  where user_id = p_user_id;

  return pg_catalog.jsonb_build_object(
    'userId', p_user_id,
    'resetAt', owed_at,
    'pending', sent_at is null or sent_at < owed_at);
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_mfa_reset(p_user_id uuid, p_factors integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not (public.member_has_role(array['admin'])
      or (private.current_member_chapter() is null and private.mfa_satisfied()
          and private.has_organization_role(private.current_mobile_staff_organization(), array['admin']))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_user_id = caller then
    raise exception 'invalid target' using errcode = '42501';
  end if;
  perform 1
  from public.member_profiles p
  where p.id = p_user_id
    and exists (
      select 1
      from public.chapters pc
      where pc.id = p.chapter_id
        and pc.organization_id = private.current_mobile_staff_organization()
    )
    and exists (
      select 1
      from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id
      where m.user_id = p.id
        and m.status = 'active'
        and c.organization_id = private.current_mobile_staff_organization()
        and (
          private.has_organization_role(c.organization_id, array['admin'])
          or private.member_has_chapter_role(m.chapter_id, array['admin'])
        )
    )
  for key share of p;
  if not found then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  insert into public.member_admin_audit (actor, action, target_user, detail)
  values (caller, 'reset_mfa', p_user_id,
          -- greatest/coalesce are grammar constructs, NOT pg_catalog functions:
          -- qualifying them raises 42883 even though every neighbouring call
          -- here is correctly qualified for search_path = ''.
          pg_catalog.jsonb_build_object('factorsRemoved', greatest(coalesce(p_factors, 0), 0)));

  return pg_catalog.jsonb_build_object('userId', p_user_id, 'recorded', true);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_organization_coordination_outreach(p_campaign_id uuid, p_target_user_id uuid, p_disposition text, p_note text DEFAULT ''::text, p_idempotency_key uuid DEFAULT extensions.gen_random_uuid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  event_id uuid;
  prior public.organization_coordination_outreach_events%rowtype;
  request_payload jsonb;
  result jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
     or not private.has_organization_role(organization, array['steward','coordinator','admin','vp']) then
    raise exception 'organization outreach role required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.organization_coordination_records r
    where r.id = p_campaign_id and r.organization_id = organization
      and r.kind = 'mobilization_campaign' and r.status in ('active', 'paused')
  ) then
    raise exception 'mobilization campaign unavailable' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.organization_memberships m
    where m.organization_id = organization and m.user_id = p_target_user_id
      and m.status = 'active'
  ) then
    raise exception 'member unavailable' using errcode = '22023';
  end if;
  request_payload := pg_catalog.jsonb_build_object('actor', caller, 'requestHash',
    pg_catalog.encode(extensions.digest(pg_catalog.convert_to((pg_catalog.jsonb_build_object('actor', caller, 'campaign', p_campaign_id, 'member', p_target_user_id, 'disposition', p_disposition, 'note', coalesce(p_note, '')))::text, 'UTF8'), 'sha256'), 'hex'));
  result := private.member_operations_replay(organization, 'record_organization_coordination_outreach', p_idempotency_key, request_payload);
  if result is not null then return result; end if;

  select * into prior from public.organization_coordination_outreach_events r
  where r.organization_id = organization and r.actor_user_id = caller
    and r.idempotency_key = p_idempotency_key;
  if found then
    if prior.actor_user_id is distinct from caller
       or prior.campaign_id is distinct from p_campaign_id
       or prior.target_user_id is distinct from p_target_user_id
       or prior.disposition is distinct from p_disposition
       or prior.note is distinct from coalesce(p_note, '') then
      raise exception 'idempotency key reused for a different request' using errcode = '22023';
    end if;
    event_id := prior.id;
  else
  insert into public.organization_coordination_outreach_events (
    campaign_id, organization_id, target_user_id, actor_user_id,
    disposition, note, idempotency_key
  ) values (
    p_campaign_id, organization, p_target_user_id, caller,
    p_disposition, coalesce(p_note, ''), p_idempotency_key
  )
  returning id into event_id;
  end if;
  result := pg_catalog.jsonb_build_object('recorded', true, 'eventId', event_id);
  perform private.member_operations_store_receipt(organization, 'record_organization_coordination_outreach', p_idempotency_key, request_payload, result);
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.respond_organization_coordination_participant(p_record_id uuid, p_accept boolean, p_idempotency_key uuid DEFAULT extensions.gen_random_uuid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  participant public.organization_coordination_organization_participants%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.has_organization_role(organization, array['coordinator','admin','vp']) then
    raise exception 'organization invitation role required' using errcode = '42501';
  end if;
  select * into participant
  from public.organization_coordination_organization_participants p
  where p.record_id = p_record_id and p.organization_id = organization
    and p.status = 'invited' for update;
  if not found then
    raise exception 'coordination invitation unavailable' using errcode = '22023';
  end if;
  update public.organization_coordination_organization_participants
  set status = case when p_accept then 'active' else 'declined' end,
      responded_by = caller, updated_at = pg_catalog.clock_timestamp()
  where id = participant.id;
  insert into public.organization_coordination_events (
    record_id, organization_id, actor_user_id, event_type, to_status,
    metadata, idempotency_key
  ) values (
    p_record_id, organization, caller,
    case when p_accept then 'organization_joined' else 'organization_declined' end,
    case when p_accept then 'active' else 'declined' end,
    pg_catalog.jsonb_build_object('role', participant.role), p_idempotency_key
  ) on conflict (idempotency_key) do nothing;
  return pg_catalog.jsonb_build_object(
    'accepted', p_accept, 'recordId', p_record_id
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.review_organization_merge_match(p_plan_id uuid, p_source_user_id uuid, p_target_user_id uuid, p_decision text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  plan public.organization_coordination_records%rowtype;
  review_id uuid;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.has_organization_role(organization, array['admin','vp']) then
    raise exception 'organization merger role required' using errcode = '42501';
  end if;
  select * into plan from public.organization_coordination_records r
  where r.id = p_plan_id and r.kind = 'merger_plan'
    and r.status = 'active' and r.partner_organization_id = organization;
  if not found or p_decision not in ('approved', 'rejected')
    or not exists (
      select 1 from public.organization_memberships m
      where m.organization_id = plan.organization_id
        and m.user_id = p_source_user_id and m.status = 'active'
    )
    or not exists (
      select 1 from public.organization_memberships m
      where m.organization_id = plan.partner_organization_id
        and m.user_id = p_target_user_id and m.status = 'active'
    ) then
    raise exception 'organization merger match unavailable' using errcode = '22023';
  end if;
  insert into public.organization_merge_match_reviews (
    plan_id, source_user_id, target_user_id, decision, reviewed_by, reviewed_at
  ) values (
    plan.id, p_source_user_id, p_target_user_id, p_decision, caller,
    pg_catalog.clock_timestamp()
  ) on conflict (plan_id, source_user_id, target_user_id) do update
    set decision = excluded.decision, reviewed_by = caller,
        reviewed_at = pg_catalog.clock_timestamp()
  returning id into review_id;
  return pg_catalog.jsonb_build_object(
    'reviewId', review_id, 'decision', p_decision
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.run_organization_coordination_export(p_schedule_id uuid, p_format text DEFAULT 'csv'::text, p_idempotency_key uuid DEFAULT extensions.gen_random_uuid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  run_id uuid;
  prior public.organization_coordination_export_runs%rowtype;
  request_payload jsonb;
  result jsonb;
  rows_ready integer;
  chosen text;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.has_organization_role(organization, array['coordinator','admin','vp']) then
    raise exception 'organization export role required' using errcode = '42501';
  end if;
  if not private.organization_is_union(organization) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if p_format not in ('csv', 'json') then
    raise exception 'export format unavailable' using errcode = '22023';
  end if;
  select coalesce(record.config ->> 'dataset', 'coordination_records') into chosen
  from public.organization_coordination_records record
  where record.id = p_schedule_id and record.organization_id = organization
    and record.kind = 'network_export_schedule' and record.status = 'active';
  if not found then
    raise exception 'export schedule unavailable' using errcode = '22023';
  end if;
  if not private.has_organization_role(organization, private.organization_export_dataset_roles(chosen)) then
    raise exception 'organization export role required' using errcode = '42501';
  end if;
  if private.organization_export_restored_dataset(chosen)
     and not private.organization_feature_enabled(organization, 'features.automation.scheduled_dataset_exports') then
    raise exception 'scheduled dataset exports are turned off for this organization' using errcode = '42501';
  end if;
  request_payload := pg_catalog.jsonb_build_object('actor', caller, 'requestHash',
    pg_catalog.encode(extensions.digest(pg_catalog.convert_to((pg_catalog.jsonb_build_object('actor', caller, 'schedule', p_schedule_id, 'format', p_format))::text, 'UTF8'), 'sha256'), 'hex'));
  result := private.member_operations_replay(organization, 'run_organization_coordination_export', p_idempotency_key, request_payload);
  if result is not null then
    -- A schedule may now choose another dataset. Authorize the stored
    -- response's dataset too, before exposing its metadata.
    if not private.has_organization_role(organization, private.organization_export_dataset_roles(result ->> 'dataset')) then
      raise exception 'organization export role required' using errcode = '42501';
    end if;
    if private.organization_export_restored_dataset(result ->> 'dataset')
       and not private.organization_feature_enabled(organization, 'features.automation.scheduled_dataset_exports') then
      raise exception 'scheduled dataset exports are turned off for this organization' using errcode = '42501';
    end if;
    return result;
  end if;

  if chosen = 'coordination_records' then
    select pg_catalog.count(*)::integer into rows_ready
    from public.organization_coordination_records record
    where private.organization_is_union(record.organization_id)
      and (record.organization_id = organization
      or exists (
        select 1
        from public.organization_coordination_organization_participants participant
        where participant.record_id = record.id
          and participant.organization_id = organization
          and participant.status = 'active'
      ));
  else
    rows_ready := pg_catalog.jsonb_array_length(private.organization_export_dataset(organization, chosen) -> 'rows');
  end if;
  select * into prior from public.organization_coordination_export_runs r
  where r.organization_id = organization and r.requested_by = caller
    and r.idempotency_key = p_idempotency_key;
  if found then
    if prior.requested_by is distinct from caller
       or prior.schedule_id is distinct from p_schedule_id
       or prior.format is distinct from p_format then
      raise exception 'idempotency key reused for a different request' using errcode = '22023';
    end if;
    run_id := prior.id;
    rows_ready := prior.row_count;
    chosen := prior.dataset;
    -- Legacy runs have no receipt yet, but their stored dataset has the
    -- same live role and feature requirements as a receipt-backed run.
    if not private.has_organization_role(organization, private.organization_export_dataset_roles(chosen)) then
      raise exception 'organization export role required' using errcode = '42501';
    end if;
    if private.organization_export_restored_dataset(chosen)
       and not private.organization_feature_enabled(organization, 'features.automation.scheduled_dataset_exports') then
      raise exception 'scheduled dataset exports are turned off for this organization' using errcode = '42501';
    end if;
  else
  insert into public.organization_coordination_export_runs (
    schedule_id, organization_id, requested_by, format, delivery_mode,
    status, row_count, idempotency_key, dataset
  ) values (
    p_schedule_id, organization, caller, p_format, 'internal_download',
    'ready', rows_ready, p_idempotency_key, chosen
  )
  returning id into run_id;
  end if;
  result := pg_catalog.jsonb_build_object(
    'runId', run_id, 'status', 'ready', 'rowCount', rows_ready,
    'deliveryMode', 'internal_download', 'dataset', chosen
  );
  perform private.member_operations_store_receipt(organization, 'run_organization_coordination_export', p_idempotency_key, request_payload, result);
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_member_mfa_policy(p_required boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  policy_org uuid;
  current_value boolean;
begin
  -- Policy and audit writes enter the same lifecycle gate as account deletion.
  -- Resolve the organization only after admission, never in an initializer.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  policy_org := private.current_mobile_staff_organization();
  perform private.member_pin_require_full_session();
  if p_required is null then
    raise exception 'required flag missing' using errcode = '22023';
  end if;
  if caller is null or policy_org is null or not private.mfa_satisfied()
     or not private.has_second_factor(caller)
     or not private.has_organization_role(policy_org, array['admin']) then
    raise exception 'admin with two-step required' using errcode = '42501';
  end if;
  insert into public.org_security_policy(id, organization_id, require_staff_mfa)
    values (true, policy_org, true)
    on conflict (organization_id) where organization_id is not null do nothing;
  select p.require_member_mfa into current_value from public.org_security_policy p
    where p.organization_id = policy_org for update;
  if policy_org is distinct from private.current_mobile_staff_organization()
     or not private.mfa_satisfied() or not private.has_second_factor(caller)
     or not private.has_organization_role(policy_org, array['admin']) then
    raise exception 'admin with two-step required' using errcode = '42501';
  end if;
  if current_value is distinct from p_required then
    update public.org_security_policy set require_member_mfa = p_required,
      require_staff_mfa = true, updated_at = pg_catalog.now(), updated_by = caller
      where organization_id = policy_org;
    insert into public.organization_audit_events
      (organization_id, event_type, actor_user_id, idempotency_key, metadata)
      values (policy_org, 'staff_mfa_policy_changed', caller, extensions.gen_random_uuid(),
        pg_catalog.jsonb_build_object('organizationId', policy_org::text,
          'requireStaffMfa', true, 'requireMemberMfa', p_required));
  end if;
  return pg_catalog.jsonb_build_object('requireMemberMfa', p_required,
    'changed', current_value is distinct from p_required);
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_member_organization_role(p_user_id uuid, p_role text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid()), p_user_id], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  locked_org uuid := private.current_mobile_staff_organization();
  target_org uuid;
  changed integer := 0;
  role_key text;
  before_state jsonb;
begin
  if caller is null or locked_org is null then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('steward', 'coordinator', 'advisor', 'admin', 'vp') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  if not private.has_organization_role(locked_org, array['admin']) then
    raise exception 'organization admin required' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || locked_org::text, 509));

  -- Re-derive and reauthorize under the lock. In particular, a self-regrant
  -- queued behind revocation cannot reuse its pre-lock admin authority.
  target_org := private.current_mobile_staff_organization();
  if target_org is distinct from locked_org
     or not private.has_organization_role(locked_org, array['admin']) then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.organization_memberships om
    where om.organization_id = locked_org
      and om.user_id = p_user_id
      and om.status = 'active'
  ) then
    raise exception 'active organization membership required' using errcode = '22023';
  end if;

  if p_role='steward' and coalesce(p_enabled,false) then
    raise exception 'steward access requires a chapter and unit' using errcode='22023';
  end if;
  target_org := locked_org;
  role_key := target_org::text || ':' || p_user_id::text || ':' || p_role;
  before_state := private.learning_membership_state('public.organization_role_grants', role_key);

  if coalesce(p_enabled, false) then
    insert into public.organization_role_grants
      (organization_id, user_id, role, granted_by)
    values (target_org, p_user_id, p_role, caller)
    on conflict (organization_id, user_id, role) do nothing;
    get diagnostics changed = row_count;
  else
    if p_role = 'admin'
       and exists (
         select 1 from public.organization_role_grants g
         where g.organization_id = target_org
           and g.user_id = p_user_id
           and g.role = 'admin'
       )
       and (
         select pg_catalog.count(*)
         from public.organization_role_grants g
         where g.organization_id = target_org and g.role = 'admin'
       ) <= 1 then
      raise exception 'cannot remove the last organization admin' using errcode = '22023';
    end if;

    delete from public.organization_role_grants g
    where g.organization_id = target_org
      and g.user_id = p_user_id
      and g.role = p_role;
    get diagnostics changed = row_count;
    -- #8589 round 1: a chapter steward grant (with its unit) is removed where
    -- it was given; never report "no change" while that access remains.
    if p_role = 'steward' and changed = 0 and exists (
      select 1 from public.member_role_chapters grant_row
      join public.chapters chapter on chapter.id = grant_row.chapter_id and chapter.organization_id = target_org
      where grant_row.user_id = p_user_id and grant_row.role = 'steward') then
      raise exception 'steward access is granted per chapter: remove it under Roles, units and committees' using errcode = '22023';
    end if;
  end if;

  if changed > 0 then
    insert into public.organization_audit_events (
      organization_id, event_type, actor_user_id, idempotency_key, metadata
    ) values (
      target_org,
      case when coalesce(p_enabled, false)
        then 'organization_role_granted'
        else 'organization_role_revoked'
      end,
      caller,
      extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object(
        'organizationId', target_org::text,
        'userId', p_user_id::text,
        'role', p_role
      )
    );
    if coalesce(p_enabled, false) then
      perform private.learning_membership_journal('organization_role_grant', 'public.organization_role_grants', role_key, before_state);
    else
      perform private.learning_membership_journal('organization_role_revoke', 'public.organization_role_grants', role_key, before_state);
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'organizationId', target_org,
    'userId', p_user_id,
    'role', p_role,
    'enabled', coalesce(p_enabled, false),
    'changed', changed > 0
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_organization_network_permission(p_network_record_id uuid, p_grantee_organization_id uuid, p_capability text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  network_item public.organization_coordination_records%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.has_organization_role(organization, array['coordinator','admin','vp']) then
    raise exception 'organization network role required' using errcode = '42501';
  end if;
  select * into network_item
  from public.organization_coordination_records r
  where r.id = p_network_record_id and r.kind = 'network_link'
    and r.status = 'active';
  if not found or not private.organization_coordination_can_read(network_item.id)
    or p_grantee_organization_id = organization
    or not exists (
      select 1
      from public.organization_coordination_organization_participants p
      where p.record_id = network_item.id
        and p.organization_id = organization and p.status = 'active'
    )
    or not exists (
      select 1
      from public.organization_coordination_organization_participants p
      where p.record_id = network_item.id
        and p.organization_id = p_grantee_organization_id and p.status = 'active'
    ) then
    raise exception 'active organization network unavailable' using errcode = '22023';
  end if;
  insert into public.organization_network_permission_grants (
    network_record_id, grantor_organization_id, grantee_organization_id,
    capability, status, granted_by, revoked_at
  ) values (
    network_item.id, organization, p_grantee_organization_id, p_capability,
    case when p_enabled then 'active' else 'revoked' end, caller,
    case when p_enabled then null else pg_catalog.clock_timestamp() end
  ) on conflict (
    network_record_id, grantor_organization_id, grantee_organization_id, capability
  ) do update set
    status = excluded.status,
    granted_by = caller,
    granted_at = pg_catalog.clock_timestamp(),
    revoked_at = excluded.revoked_at;
  insert into public.organization_network_access_events (
    actor_organization_id, subject_organization_id, actor_user_id,
    action, outcome, metadata
  ) values (
    organization, p_grantee_organization_id, caller, 'permission_changed',
    'allowed', pg_catalog.jsonb_build_object(
      'capability', p_capability, 'enabled', p_enabled,
      'networkRecordId', p_network_record_id
    )
  );
  return pg_catalog.jsonb_build_object(
    'saved', true, 'capability', p_capability, 'enabled', p_enabled
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_staff_mfa_policy(p_required boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  policy_org uuid;
  current_value boolean;
begin
  -- Admit the policy write before evaluating its organization initializer.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  policy_org := private.current_mobile_staff_organization();
  perform private.member_pin_require_full_session();
  if p_required is false then
    raise exception 'staff two-step cannot be disabled' using errcode = '22023';
  end if;
  if p_required is null then
    raise exception 'required flag missing' using errcode = '22023';
  end if;
  if caller is null
     or policy_org is null
     or not private.mfa_satisfied()
     or not private.has_organization_role(policy_org, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  insert into public.org_security_policy (
    id, organization_id, require_staff_mfa
  ) values (
    true, policy_org, true
  )
  on conflict (organization_id) where organization_id is not null do nothing;

  select p.require_staff_mfa
    into current_value
    from public.org_security_policy p
   where p.organization_id = policy_org
   for update;

  if caller is null
     or policy_org is distinct from private.current_mobile_staff_organization()
     or not private.mfa_satisfied()
     or not private.has_organization_role(policy_org, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_required and not private.has_second_factor(caller) then
    raise exception 'turn on your own two-step sign-in before requiring it of staff'
      using errcode = '42501';
  end if;

  if current_value is distinct from p_required then
    update public.org_security_policy
       set require_staff_mfa = p_required,
           updated_at = pg_catalog.now(),
           updated_by = caller
     where organization_id = policy_org;

    insert into public.organization_audit_events (
      organization_id, event_type, actor_user_id, idempotency_key, metadata
    ) values (
      policy_org,
      'staff_mfa_policy_changed',
      caller,
      extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object(
        'organizationId', policy_org::text,
        'requireStaffMfa', p_required
      )
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'requireStaffMfa', p_required,
    'changed', current_value is distinct from p_required
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.take_over_organization_coordination_page(p_page_id uuid, p_reason text, p_idempotency_key uuid DEFAULT extensions.gen_random_uuid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  page public.organization_coordination_records%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.has_organization_role(organization, array['admin','vp']) then
    raise exception 'chapter takeover role required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_reason, ''))) not between 4 and 500 then
    raise exception 'takeover reason required' using errcode = '22023';
  end if;
  select * into page from public.organization_coordination_records r
  where r.id = p_page_id and r.kind = 'microsite_page'
    and r.organization_id = organization for update;
  if not found then
    raise exception 'chapter page unavailable' using errcode = '22023';
  end if;
  update public.organization_coordination_records
  set created_by = caller,
      config = config || pg_catalog.jsonb_build_object(
        'takeoverReason', pg_catalog.btrim(p_reason),
        'takenOverAt', pg_catalog.clock_timestamp()
      ),
      updated_at = pg_catalog.clock_timestamp()
  where id = page.id;
  insert into public.organization_coordination_events (
    record_id, organization_id, actor_user_id, event_type,
    metadata, idempotency_key
  ) values (
    page.id, organization, caller, 'page_taken_over',
    pg_catalog.jsonb_build_object(
      'previousOwnerId', page.created_by,
      'reason', pg_catalog.btrim(p_reason)
    ), p_idempotency_key
  ) on conflict (idempotency_key) do nothing;
  return pg_catalog.jsonb_build_object(
    'takenOver', true, 'pageId', page.id, 'ownerId', caller
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.take_over_public_chapter_page(p_chapter_code text, p_section_slug text, p_page_slug text, p_reason text, p_idempotency_key uuid DEFAULT extensions.gen_random_uuid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  page public.public_chapter_pages%rowtype;
  takeover_id uuid;
  prior public.public_chapter_page_takeovers%rowtype;
  request_payload jsonb;
  result jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.has_organization_role(organization, array['admin','vp']) then
    raise exception 'chapter takeover role required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_reason, ''))) not between 4 and 500 then
    raise exception 'takeover reason required' using errcode = '22023';
  end if;
  select * into page from public.public_chapter_pages record
  where record.organization_id = organization
    and record.chapter_code = p_chapter_code
    and record.section_slug = p_section_slug
    and record.slug = p_page_slug for update;
  if not found then
    raise exception 'public chapter page unavailable' using errcode = '22023';
  end if;
  request_payload := pg_catalog.jsonb_build_object('actor', caller, 'requestHash',
    pg_catalog.encode(extensions.digest(pg_catalog.convert_to((pg_catalog.jsonb_build_object('actor', caller, 'chapter', p_chapter_code, 'section', p_section_slug, 'page', p_page_slug, 'reason', pg_catalog.btrim(p_reason)))::text, 'UTF8'), 'sha256'), 'hex'));
  result := private.member_operations_replay(organization, 'take_over_public_chapter_page', p_idempotency_key, request_payload);
  if result is not null then return result; end if;

  select * into prior from public.public_chapter_page_takeovers r
  where r.organization_id = organization and r.new_owner_id = caller
    and r.idempotency_key = p_idempotency_key;
  if found then
    if prior.new_owner_id is distinct from caller
       or prior.chapter_code is distinct from p_chapter_code
       or prior.section_slug is distinct from p_section_slug
       or prior.page_slug is distinct from p_page_slug
       or prior.reason is distinct from pg_catalog.btrim(p_reason) then
      raise exception 'idempotency key reused for a different request' using errcode = '22023';
    end if;
    takeover_id := prior.id;
  else
  insert into public.public_chapter_page_takeovers (
    organization_id, chapter_code, section_slug, page_slug,
    previous_owner_id, new_owner_id, reason, idempotency_key
  ) values (
    organization, p_chapter_code, p_section_slug, p_page_slug,
    page.created_by, caller, pg_catalog.btrim(p_reason), p_idempotency_key
  )
  returning id into takeover_id;
  end if;
  if prior.id is null then
  update public.public_chapter_pages
  set created_by = caller, updated_at = pg_catalog.clock_timestamp()
  where organization_id = organization
    and chapter_code = p_chapter_code
    and section_slug = p_section_slug and slug = p_page_slug;
  end if;
  result := pg_catalog.jsonb_build_object(
    'takenOver', true, 'takeoverId', takeover_id,
    'chapterCode', p_chapter_code, 'pageSlug', p_page_slug,
    'ownerId', caller
  );
  perform private.member_operations_store_receipt(organization, 'take_over_public_chapter_page', p_idempotency_key, request_payload, result);
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_organization_label(p_key text, p_value text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- The case-graph entry gate the base migrations installed, kept ahead of
  -- the declarations that read the caller's organization.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  org_id uuid := private.current_mobile_staff_organization();
  caller uuid := (select auth.uid());
  clean text := pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_value, '')), '[[:space:]]+', ' ', 'g');
  valid_keys constant text[] := array[
    'nav.home', 'nav.myCases', 'nav.messages', 'nav.inbox', 'nav.knowRights',
    'nav.myChapter', 'nav.settings', 'staff.chapterWork', 'nav.casework',
    'admin.title', 'coordinator.title', 'advisor.title', 'vp.title',
    'term.chapter', 'term.chapters', 'term.worksite', 'term.worksites',
    'workload.cat.priority', 'workload.cat.pending', 'workload.cat.unread_docs', 'workload.cat.todos',
    'workload.cat.referrals', 'workload.cat.ce_activities', 'workload.cat.assistance_requests', 'workload.cat.aged_cases'
  ]::text[];
begin
  if org_id is null or not private.has_organization_role(org_id, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if not (p_key = any(valid_keys)) then raise exception 'invalid label key' using errcode = '22023'; end if;
  if clean = '' then
    delete from public.organization_label_overrides where organization_id = org_id and label_key = p_key;
    insert into public.organization_configuration_audit (organization_id, actor_user_id, action, item_key)
    values (org_id, caller, 'label_removed', p_key);
    return pg_catalog.jsonb_build_object('key', p_key, 'value', null, 'removed', true);
  end if;
  -- A term is one or a few words that sit inside sentences.
  if pg_catalog.char_length(clean) > 40 or clean ~ '[<>[:cntrl:]]'
     or (p_key like 'term.%' and (pg_catalog.char_length(clean) > 30 or clean !~ '^[[:alpha:]][[:alpha:] ''&-]*$')) then
    raise exception 'invalid label value' using errcode = '22023';
  end if;
  insert into public.organization_label_overrides (organization_id, label_key, label_value, updated_by)
  values (org_id, p_key, clean, caller)
  on conflict (organization_id, label_key) do update
    set label_value = excluded.label_value, updated_by = excluded.updated_by, updated_at = pg_catalog.now();
  insert into public.organization_configuration_audit (organization_id, actor_user_id, action, item_key)
  values (org_id, caller, 'label_updated', p_key);
  return pg_catalog.jsonb_build_object('key', p_key, 'value', clean, 'updated', true);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.upsert_organization_network_profile(p_display_name text, p_summary text DEFAULT ''::text, p_visibility text DEFAULT 'private'::text, p_contact_mode text DEFAULT 'disabled'::text, p_parent_organization_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  before_state jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.has_organization_role(organization, array['coordinator','admin','vp']) then
    raise exception 'organization directory role required' using errcode = '42501';
  end if;
  if p_parent_organization_id is not null and not exists (
    select 1
    from public.organization_network_permission_grants permission
    join public.organization_coordination_records network
      on network.id = permission.network_record_id
    join public.organization_coordination_organization_participants parent_participant
      on parent_participant.record_id = network.id
      and parent_participant.organization_id = p_parent_organization_id
      and parent_participant.status = 'active'
    join public.organization_coordination_organization_participants child_participant
      on child_participant.record_id = network.id
      and child_participant.organization_id = organization
      and child_participant.status = 'active'
    where permission.grantor_organization_id = p_parent_organization_id
      and permission.grantee_organization_id = organization
      and permission.capability = 'oversight'
      and permission.status = 'active'
      and network.kind = 'network_link' and network.status = 'active'
  ) then
    raise exception 'accepted parent oversight grant required' using errcode = '42501';
  end if;
  before_state := private.learning_membership_state('public.organization_network_directory_profiles', organization::text);
  insert into public.organization_network_directory_profiles (
    organization_id, display_name, summary, visibility, contact_mode,
    parent_organization_id, updated_by
  ) values (
    organization, pg_catalog.btrim(p_display_name), coalesce(p_summary, ''),
    p_visibility, p_contact_mode, p_parent_organization_id, caller
  ) on conflict (organization_id) do update
    set display_name = excluded.display_name,
        summary = excluded.summary,
        visibility = excluded.visibility,
        contact_mode = excluded.contact_mode,
        parent_organization_id = excluded.parent_organization_id,
        updated_by = caller,
        updated_at = pg_catalog.clock_timestamp();
  perform private.learning_membership_journal('network_profile_change', 'public.organization_network_directory_profiles', organization::text, before_state);
  return pg_catalog.jsonb_build_object(
    'saved', true, 'organizationId', organization,
    'visibility', p_visibility, 'contactMode', p_contact_mode,
    'parentOrganizationId', p_parent_organization_id
  );
end;
end;
$function$;

-- The account-lifecycle trigger review follows every changed or new function
-- a lifecycle trigger reaches.
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where pg_catalog.split_part(surface.object_name, '(', 1) in ('mi1_require_staff_organization', 'mi1_write_tenant_audit', 'organization_coordination_is_staff', 'organization_coordination_can_read', 'organization_network_can_discover', 'write_organization_setting', 'authorize_mfa_reset', 'begin_mfa_reset', 'civic_is_org_officer', 'disposition_failed_login_attempt', 'drain_member_mfa_reset_notice', 'execute_organization_merge_plan', 'get_admin_chapter_form_states', 'get_admin_organization_configuration', 'get_lm2_peer_benchmark', 'get_organization_analytics_snapshot', 'get_organization_coordination_export_payload', 'get_organization_coordination_extensions', 'get_public_chapter_microsite_editor', 'get_staff_mfa_policy', 'invite_organization_coordination_participant', 'list_failed_login_operations_inbox', 'list_organization_configuration_audit', 'notify_member_mfa_reset', 'notify_member_mfa_reset_incomplete', 'queue_member_mfa_reset_notice', 'record_mfa_reset', 'record_organization_coordination_outreach', 'respond_organization_coordination_participant', 'review_organization_merge_match', 'run_organization_coordination_export', 'set_member_mfa_policy', 'set_member_organization_role', 'set_organization_network_permission', 'set_staff_mfa_policy', 'take_over_organization_coordination_page', 'take_over_public_chapter_page', 'update_organization_label', 'upsert_organization_network_profile')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;
