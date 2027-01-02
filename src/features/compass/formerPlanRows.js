import { formatZoneInstant, zoneLabel } from "../../lib/zoneTime.js";

/** @typedef {{id:string,title:string,updatedAt:string}} FormerPlan */

// Rows for "From other chapters".
// Standards, time (Binding, gap G4): in a list where every row shares one zone,
// the zone is named once in the header; a row in another zone (here, the other
// side of a daylight-saving change) carries its own label. A missing timestamp
// stays blank rather than becoming an invented date.
/**
 * @param {FormerPlan[]} plans
 * @param {string} lang
 * @param {string} zone
 * @param {unknown} [regionalFormats]
 * @param {(value: unknown) => unknown} [parse]
 * @returns {{ zone: string | null, rows: { id: string, title: string, saved: string }[] }}
 */
export function formerPlanRows(plans, lang, zone, regionalFormats = null, parse = value => value) {
  /** @type {string | null} */
  const header = plans.length ? zoneLabel(parse(plans[0].updatedAt), zone) : null;
  const rows = plans.map(plan => {
    const at = parse(plan.updatedAt);
    const text = formatZoneInstant(at, lang, zone, regionalFormats) ?? "";
    /** @type {string | null} */
    const own = zoneLabel(at, zone);
    const saved = own && own === header && text.endsWith(" " + own) ? text.slice(0, -(own.length + 1)) : text;
    return { id: plan.id, title: plan.title, saved };
  });
  return { zone: header, rows };
}
