// Where to file (#14378) lives in agencies.json beside the library that
// scripts/build-rights-law-library.mjs writes: referral_agencies and
// referral_routes, with their source records. The builder knows nothing of
// them, so a rebuild reads them from the shipped file and carries them over
// unchanged (#15633).

/**
 * The shipped directory and the source records it cites. Refuses a shipped
 * file without a directory: a rebuild must never drop it silently.
 */
export function referralDirectoryOf(shipped) {
  const { referral_agencies: agencies, referral_routes: routes, source_records: records } = shipped ?? {};
  if (!Array.isArray(agencies) || !agencies.length || !Array.isArray(routes) || !routes.length) {
    throw new Error("the shipped agencies.json has no Where to file directory to carry over");
  }
  const wanted = new Set();
  JSON.stringify({ agencies, routes }, (key, value) => {
    if (key === "derived_from" && Array.isArray(value)) value.forEach((id) => String(id).startsWith("prov-") && wanted.add(id));
    return value;
  });
  // A court period can cite a text of its own: the route's record, an agency
  // deadline's, or a source record that has to come along.
  const own = new Set([...(shipped.agencies ?? []), ...agencies].flatMap((agency) => agency.deadlines ?? []).map((row) => row.provenance?.provenance_id));
  for (const { routes: byClaim } of routes) for (const route of Object.values(byClaim)) {
    const id = route.court_action?.provenance_id;
    if (id && id !== route.provenance?.provenance_id && !own.has(id)) wanted.add(id);
  }
  const sourceRecords = (records ?? []).filter((row) => wanted.has(row.provenance?.provenance_id));
  const found = new Set(sourceRecords.map((row) => row.provenance.provenance_id));
  const missing = [...wanted].filter((id) => !found.has(id));
  if (missing.length) throw new Error(`the shipped Where to file directory cites unknown source records: ${missing.join(", ")}`);
  return { referral_agencies: agencies, referral_routes: routes, source_records: sourceRecords };
}

/**
 * The rebuilt library with the shipped directory added; the library's own
 * records win. Refuses a court period whose own source the rebuild re-stamped
 * or dropped: its card would lose the link without a word.
 */
export function withReferralDirectory(rebuilt, directory) {
  const own = new Set(rebuilt.source_records.map((row) => row.provenance.provenance_id));
  const { source_records: _records, ...library } = rebuilt;
  const sourceRecords = [...rebuilt.source_records, ...directory.source_records.filter((row) => !own.has(row.provenance.provenance_id))];
  const deadlines = [...rebuilt.agencies, ...directory.referral_agencies].flatMap((agency) => agency.deadlines ?? []);
  const known = new Set([...sourceRecords, ...deadlines].map((row) => row.provenance?.provenance_id));
  const lost = directory.referral_routes.flatMap(({ subdivision, routes }) => Object.entries(routes)
    .filter(([, route]) => route.court_action?.provenance_id && route.court_action.provenance_id !== route.provenance?.provenance_id && !known.has(route.court_action.provenance_id))
    .map(([claim]) => `${subdivision}.${claim}`));
  if (lost.length) throw new Error(`the rebuild leaves these court periods without their source: ${lost.join(", ")}`);
  return {
    ...library,
    source_records: sourceRecords,
    referral_agencies: directory.referral_agencies,
    referral_routes: directory.referral_routes,
  };
}
