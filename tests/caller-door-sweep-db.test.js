// @vitest-environment node
//
// Every function a signed-in app may call, asked by three callers who must not
// get in: a request that names nobody, a person whose two-step sign-in is
// still open, and a person whose session was ended. Each function refuses them
// at once. The few that answer are listed with the kind of answer they give;
// a new function needs no line here as long as it refuses. A function that
// refused and loses its last sign-in check, or puts it behind its input
// checks, fails. The functions that look at their input first are only seen to
// say nothing else; stranger-call-sweep-db asks them again with real numbers.
import { describe, expect, it } from "vitest";
import { live, protectionProof } from "./helpers/protection-proof.mjs";

// Looks at its input before the caller, and says only that the input is wrong.
const INPUT_FIRST = new Set(`apply_bulk_role_changes book_appointment close_chapter_handshake create_dues_checkout_reservation create_member_contact_note
  get_appointment_history get_ballot_tally get_casework_starter_procedure get_catalog_fillable_form get_member_support_workspace get_message_briefing_context
  get_organization_form_document get_union_catalog_map get_union_catalog_profile get_union_catalog_profile_by_country get_member_home_bootstrap claim_mfa_recovery_code
  list_catalog_fillable_forms list_chapter_office_documents list_coordinator_cases_in_chapter list_member_contact_notes save_chapter_workplace_issue
  search_union_catalog search_union_catalog_by_country search_union_catalog_documents send_member_resource send_reward_peer_message send_steward_message send_steward_resource
  set_member_chapter_role set_member_mfa_policy set_member_organization_role set_organization_group_role_anchor set_platform_announcement_follow
  resolve_ratification_integrity_hold set_staff_mfa_policy set_task_checkoff_list_status share_chapter_handshake_document start_officer_conversation transition_member_accommodation_request update_admin_chapter`.split(/\s+/));
// The same for everybody, signed in or not.
const PUBLIC = new Set("get_entry_screen_release_state get_union_catalog_status get_organization_public_verification".split(" "));
// A member's own standing and ids, readable while two-step sign-in is still
// open: the apps need them to say what comes next. No case, message or name.
const OWN_STANDING = new Set(`authorize_private_upload_inspection get_member_guide_context get_member_onboarding_guide get_member_referral_summary get_member_rewards_summary
  get_mfa_recovery_code_status get_mobile_dues_context get_my_chapter_memberships get_my_mfa_requirement get_staff_mfa_standing`.split(/\s+/));

// A PIN on a shared phone opens less than a full sign-in. Of the functions that stay shut for it these say so in one line of
// their own; most others say it through a shared check that the database contract holds word for word.
const NOT_WITH_PIN = `abort_member_case_file_upload add_my_case_update archive_appointment_blackout create_my_case_reminder decide_chapter_handshake_request evidence_log_filing_windows get_case_settlement_summary
  get_chapter_workplace_issue list_archived_appointment_blackouts list_chapter_budgets list_chapter_handshake_requests list_my_evidence_log_entries resolve_member_emergency_checklist restore_appointment_blackout
  restore_member_broadcast set_member_mfa_policy set_staff_mfa_policy submit_chapter_handshake_request update_my_member_case`.split(/\s+/);

// Asked without anything, these say "no", or that there is nothing, instead of refusing. Only what they
// say is looked at here; a new function of this kind needs a line, so nobody takes silence for a refusal.
const QUIET = new Set(`caller_is_accepted_cosigner can_access_form_filing can_record_case_settlement can_write_assigned_steward_case_files casework_case_history civic_is_org_member civic_is_org_officer
  civic_local_jurisdiction_own civic_my_orgs demo_request_audit form_is_owned_by_caller form_owner_in_steward_scope get_app_feedback_destination get_chapter_budget_access
  get_chapter_health_portfolio get_lm2_peer_benchmark get_member_campaign_pulse_results get_member_directory_access get_member_notice_decision_guides get_member_referral_summary get_member_rewards_summary
  get_my_lm2_summary get_my_sms_preference get_my_work_hours get_organization_start_guide get_public_chapter_microsite get_public_directory get_public_event_detail
  template_scope get_public_section_release_state get_public_site_content get_pulse_casework get_pulse_days_to_resolve get_pulse_meeting_poll get_pulse_notice_reach get_pulse_open_overdue
  get_pulse_resolution_rate get_sample_chapter_catalog get_site_guide get_staff_onboarding_guide list_case_latest_updates list_chapter_handshake_requests list_chapter_task_dependencies
  list_member_message_reactions list_notice_audience_groups list_organization_form_documents list_own_organization_chapter_union_org_bindings list_private_grievance_summaries list_verified_partner_chapters
  list_regional_notice_groups list_share_case_destinations list_shared_member_drafts member_has_role pulse_ready_chart_options record_client_error resolve_chapter_channel_push
  search_member_cases search_member_kb search_member_kb_hybrid sensitive_case_read_current sensitive_form_read_current staff_can_see_user verify_ballot_receipt`.split(/\s+/));

// Plain SQL functions that join the answer of a guarded function to a table. Reading a table without a single page costs
// nothing, so PostgreSQL looks there first, finds it empty and answers "nothing" without ever asking the guarded function,
// and so without refusing anybody. Nobody learns anything then, but the sweep would depend on what other tests left behind.
// So it brings one row for each table here: the function somebody calls, the guarded one behind it, and the joined table.
const JOINED = [
  ["get_admin_reward_queue", "get_admin_reward_queue_without_shipping_legacy", "member_reward_grants"],
  ["get_my_appointments", "get_my_appointments_without_place_legacy", "member_appointments"],
  ["list_steward_appointments", "list_steward_appointments_without_place_legacy", "member_appointments"],
];
const OUTSIDERS = ["nobody", "somebody still at two-step sign-in", "somebody whose session was ended"];

// Null, false, zero, an empty list, or a word that says there is nothing.
const nothing = (value) => value === null || value === undefined || value === false || value === 0 || value === ""
  || (Array.isArray(value) ? value.every(nothing) : typeof value === "object" ? Object.values(value).every(nothing) : ["unavailable", "hidden", "unbound", "off"].includes(value));

(live ? describe : describe.skip)("the door of every callable database function", () => {
  let callers;
  let functions;
  const proof = protectionProof("caller-door-sweep-proof", async ({ q }) => {
    const here = await proof.organization();
    const president = await proof.person(here, { role: "vp", organizationRole: "admin" });
    callers = {
      nobody: {},
      "somebody still at two-step sign-in": proof.halfWay(president),
      "somebody whose session was ended": { ...president, session: "00000000-0000-4000-8000-000000000000" },
      insider: president,
      "somebody with a PIN": await proof.withPin(await proof.person(here, { role: "vp", organizationRole: "admin" })),
    };
    // Made-up people of the same made-up union; the two rows go with them when this file rolls back.
    const steward = await proof.person(here, { role: "steward" });
    const [member] = await proof.crowd(1, here);
    await q(`insert into public.member_appointments(user_id,steward_id,chapter_id,appointment_type,duration_minutes,starts_at,ends_at,routed_via)
      values($1,$2,$3,'office_hours',30,now() + interval '1 day',now() + interval '1 day 30 minutes','steward')`, [member, steward.id, steward.chapter]);
    await q(`insert into public.member_reward_grants(user_id,item_key,status,source,organization_id)
      select $1, key, 'granted', 'admin_grant', $2 from public.member_reward_items order by key limit 1`, [member, here.id]);
    functions = await q(`select p.proname as name, quote_ident(p.proname) as quoted, array(select format_type(type, null) from unnest(p.proargtypes) with ordinality as argument(type, place) order by place) as types
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and has_function_privilege('authenticated', p.oid, 'execute')
        and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') order by 1`);
  });
  const ask = (who, { quoted, types }) => proof.as(callers[who], `select * from public.${quoted}(${types.map((type) => `null::${type}`).join(",")})`);
  const refused = (answer) => ["42501", "28000"].includes(answer.code);

  it("stands open for somebody who belongs, so the refusals below mean something", async () => {
    expect(functions.length).toBeGreaterThan(1300);
    let open = 0;
    for (const entry of functions) if (!refused(await ask("insider", entry))) open += 1;
    expect(open).toBeGreaterThan(850);
  }, 120_000);

  // Everything of `entries` that lets this person through, with what it said.
  const passes = async (who, entries) => {
    const through = [];
    for (const entry of entries) {
      const answer = await ask(who, entry);
      if (refused(answer)) continue;
      const { name } = entry;
      if (answer.code) { if (INPUT_FIRST.has(name) && ["22023", "P0002"].includes(answer.code)) continue; }
      else if (PUBLIC.has(name) || (OWN_STANDING.has(name) && who !== "nobody") || (QUIET.has(name) && answer.rows.every((row) => nothing(Object.values(row))))) continue;
      through.push(`${name}: ${answer.code ? `${answer.code} ${answer.message}` : JSON.stringify(answer.rows).slice(0, 160)}`);
    }
    return through;
  };

  it.each(OUTSIDERS)("refuses %s", async (who) => {
    const through = await passes(who, functions);
    expect(through, through.join("\n")).toEqual([]);
  }, 120_000);

  it.each(JOINED)("%s refuses every outsider itself, and is found when the check behind it is gone", async (name, guarded, table) => {
    const [{ args, result, count }] = await proof.q(`select pg_get_function_arguments(oid) as args, pg_get_function_result(oid) as result, pronargs::int as count
      from pg_proc where pronamespace = 'public'::regnamespace and proname = $1`, [guarded]);
    // The one that passes its arguments on; another of the same name may take more and ask for itself.
    const entries = functions.filter((one) => one.name === name && one.types.length === count);
    expect(entries).toHaveLength(1);
    expect((await proof.q(`select 1 from public.${table} limit 1`))).toHaveLength(1);
    for (const who of OUTSIDERS) expect((await ask(who, entries[0])).code, who).toBe("42501");
    // The same function, with a guarded one that has forgotten to ask who is there.
    await proof.q(`create or replace function public.${guarded}(${args}) returns ${result} language plpgsql stable security definer set search_path = ''
      as $open$ begin return ${result === "jsonb" ? "'[]'::jsonb" : ""}; end $open$`);
    for (const who of OUTSIDERS) expect(await passes(who, entries), who).toEqual([expect.stringMatching(new RegExp(`^${name}: \\[`))]);
  }, 60_000);

  it("stays shut for a PIN where a full sign-in is asked for", async () => {
    const open = [];
    for (const name of NOT_WITH_PIN) for (const entry of functions.filter((one) => one.name === name)) if (!refused(await ask("somebody with a PIN", entry))) open.push(name);
    expect(open).toEqual([]);
    expect(NOT_WITH_PIN.filter((name) => !functions.some((one) => one.name === name))).toEqual([]);
  }, 60_000);

  it("keeps no exception for a function that is gone or refuses now", async () => {
    const answers = new Map();
    for (const entry of functions) {
      const all = await Promise.resolve([await ask("nobody", entry), await ask("somebody still at two-step sign-in", entry), await ask("somebody whose session was ended", entry)]);
      if (!all.every(refused)) answers.set(entry.name, true);
    }
    expect([...INPUT_FIRST, ...PUBLIC, ...OWN_STANDING, ...QUIET].filter((name) => !answers.has(name))).toEqual([]);
  }, 120_000);
});
