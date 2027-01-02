// An earlier access fix.
//
// The Coordinator desk reads (get_coordinator_kpis, get_coordinator_desk_trends)
// keep the Advisor's scope through `oversight` but, since #14655, clear a
// restriction only for Admin and VP (`restricted_oversight`). Proofs that
// compare one of those reads with an older body apply the same edit to the
// older body first, so each comparison still isolates its own change.
const OVERSIGHT = /private\.has_organization_role\(organizations\.organization_id,\s*array\['advisor','admin','vp'\]\)\s+as\s+oversight(?!,\s*private)/u;
const RESTRICTION = /or\s+organization_scope\.oversight\s+or\s+t\.id\s+in\s+\(select\s+case_id\s+from\s+active_grants\)/u;

export function withAdvisorRestrictedCountsOnly(source) {
  if (!OVERSIGHT.test(source) || !RESTRICTION.test(source)) {
    throw new Error("the desk read no longer has the oversight restriction clause #14655 splits; update this helper");
  }
  return source
    .replace(OVERSIGHT, "private.has_organization_role(organizations.organization_id, array['advisor','admin','vp']) as oversight,\n      private.has_organization_role(organizations.organization_id, array['admin','vp']) as restricted_oversight")
    .replace(RESTRICTION, "or organization_scope.restricted_oversight or t.id in (select case_id from active_grants)");
}
