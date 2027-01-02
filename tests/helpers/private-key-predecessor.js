// #9276: exact reviewed receipt/ID edits, folded back ONLY so older guard
// tests still compare the complete prior body. No generic SQL normalization.
import assert from "node:assert/strict";
export const PRIVATE_KEY_MIGRATION = "20261203094230_connected_send_scoped_receipts.sql";
const edits = {
  "public.create_my_organization": {
    "block": "  -- Unknown and foreign keys use the same scope-qualified operation mapping.\n  -- A legacy key is retained only after proving that this scope owns it.\n  if not exists (select 1 from public.organization_audit_ledger used\n    where used.idempotency_key = p_idempotency_key and used.actor_user_id = caller) then\n    p_idempotency_key := private.scoped_operation_key('organization-self-create', caller::text, p_idempotency_key, null, caller);\n  end if;\n\n",
    "scoped": "where l.idempotency_key = p_idempotency_key and l.actor_user_id = caller;",
    "prior": "where l.idempotency_key = p_idempotency_key;"
  },
  "public.set_organization_catalog_placement": {
    "block": "  -- Unknown and foreign keys use the same scope-qualified operation mapping.\n  -- A legacy key is retained only after proving that this scope owns it.\n  if not exists (select 1 from public.organization_audit_ledger used\n    where used.idempotency_key = p_idempotency_key and used.organization_id = org) then\n    p_idempotency_key := private.scoped_operation_key('catalog-placement', org::text, p_idempotency_key, org, null);\n  end if;\n\n",
    "scoped": "where l.idempotency_key = p_idempotency_key and l.organization_id = org;",
    "prior": "where l.idempotency_key = p_idempotency_key;"
  },
  "public.save_organization_analytics_layout": {
    "block": "  if p_layout_id is not null and not exists (\n    select 1 from public.organization_analytics_layouts l where l.id = p_layout_id and l.organization_id = org\n  ) then\n    target_id := private.scoped_operation_key('analytics-layout', org::text, p_layout_id, org, null);\n  end if;\n\n",
    "scoped": "select * into existing from public.organization_analytics_layouts l where l.id = target_id and l.organization_id = org for update;",
    "prior": "select * into existing from public.organization_analytics_layouts l where l.id = p_layout_id for update;"
  },
  "public.alert_member_emergency_steward": {
    "block": "  -- Unknown and foreign keys use the same scope-qualified operation mapping.\n  -- A legacy key is retained only after proving that this scope owns it.\n  if not exists (select 1 from public.member_support_events used\n    where used.id = p_idempotency_key and used.organization_id = org and used.member_user_id = caller) then\n    p_idempotency_key := private.scoped_operation_key('emergency-steward-alert', org::text || ':' || caller::text, p_idempotency_key, org, caller);\n  end if;\n\n"
  }
};
export function beforePrivateKeyScope(name, source) {
  const edit = edits[name];
  assert(edit, `no reviewed private-key edit for ${name}`);
  assert.equal(source.split(edit.block).length, 2, `${name}: reviewed scope block missing or duplicated`);
  let prior = source.replace(edit.block, "");
  if (edit.scoped) {
    assert.equal(prior.split(edit.scoped).length, 2, `${name}: reviewed scoped lookup missing or duplicated`);
    prior = prior.replace(edit.scoped, edit.prior);
  }
  if (name === "public.alert_member_emergency_steward") {
    for (const [current, original] of [["  request_key uuid := p_idempotency_key;\n  steward_request_id uuid;\n", ""], ["  if exists (select 1 from public.member_support_events used\n    where used.id=request_key and used.organization_id=org and used.member_user_id=caller) then\n    -- Authorized legacy receipts used the request ID for both identities.\n    steward_request_id := request_key;\n  else\n    steward_request_id := private.scoped_operation_key('emergency-steward-request', org::text || ':' || caller::text, request_key, org, caller);\n  end if;\n\n", ""], ["    insert into public.member_steward_requests (id, user_id, lesson_id)\n    values (steward_request_id, caller, null)\n    on conflict (id) do nothing;\n", "    if exists (\n      select 1\n      from public.member_steward_requests request\n      where request.id = p_idempotency_key\n    ) and not exists (\n      select 1\n      from public.member_support_events own\n      where own.id = p_idempotency_key\n    ) then\n      raise exception 'emergency steward alert key already used' using errcode = '22023';\n    end if;\n\n    insert into public.member_steward_requests (id, user_id, lesson_id)\n    values (p_idempotency_key, caller, null)\n    on conflict (id) do nothing;\n"]]) {
      assert.equal(prior.split(current).length, 2, `${name}: reviewed identity repair missing or duplicated`);
      prior = prior.replace(current, original);
    }
  }
  return prior;
}
