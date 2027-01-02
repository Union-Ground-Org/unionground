import { supabaseRpc } from "./http.js";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SCOPE_LEVELS = new Set(["local", "agency", "unit", "chapter"]);

// Context and its tenant label are read in one database transaction as the
// member, under the same identity lock used by reservation/dispatch.
export async function readCompassContext(url, key, token, kind, args = {}) {
  const envelope = await supabaseRpc(url, key, token, "get_compass_ai_context", { p_kind: kind, p_args: args });
  if (!envelope || !Object.hasOwn(envelope, "data") || !Object.hasOwn(envelope, "organization_id")
    || envelope.organization_id !== null && !UUID.test(envelope.organization_id)) {
    throw new Error("context scope unavailable");
  }
  if (Object.hasOwn(envelope, "scope")) {
    const scope = envelope.scope;
    if (!scope || Array.isArray(scope) || scope.version !== "compass-scope-v1"
      || scope.organization_id !== envelope.organization_id || typeof scope.local_fallback !== "boolean"
      || !Array.isArray(scope.matching_organization_ids) || scope.matching_organization_ids.length > 10
      || new Set(scope.matching_organization_ids).size !== scope.matching_organization_ids.length
      || scope.matching_organization_ids.some((id) => typeof id !== "string" || !UUID.test(id) || id === envelope.organization_id)) {
      throw new Error("context scope unavailable");
    }
    if (["lexical", "hybrid"].includes(kind) && (!Array.isArray(envelope.data)
      || envelope.data.some((source) => String(source?.source_id || "").startsWith("kb:")
        && (!UUID.test(source.organization_id || "") || source.organization_id !== envelope.organization_id || !SCOPE_LEVELS.has(source.scope_level))))) {
      throw new Error("context scope unavailable");
    }
    if (["lexical", "hybrid"].includes(kind)) {
      const knowledge = envelope.data.filter((source) => String(source?.source_id || "").startsWith("kb:"));
      if (scope.local_fallback !== (knowledge.length > 0 && knowledge.every((source) => source.scope_level === "local"))) {
        throw new Error("context scope unavailable");
      }
    }
  }
  // Legacy chapter-scoped envelopes remain usable during the owner rollout.
  // Any supplied source tenant must agree even before the new scope version.
  if (["lexical", "hybrid"].includes(kind) && Array.isArray(envelope.data)
    && envelope.data.some((source) => source && Object.hasOwn(source, "organization_id")
      && source.organization_id !== envelope.organization_id)) throw new Error("context scope unavailable");
  return envelope;
}

export function compassScopeNotices(envelope) {
  const scope = envelope?.scope;
  if (!scope) return [];
  return [
    scope.local_fallback ? "local_fallback" : null,
    scope.matching_organization_ids.length ? "other_organization" : null,
  ].filter(Boolean);
}

export function compassContextMatches(envelope, dispatch) {
  return Boolean(envelope && Object.hasOwn(dispatch || {}, "organization_id")
    && envelope.organization_id === dispatch.organization_id);
}

// The rights: namespace is the bundled US lesson table. A kb: article can
// cover rights too, but has already passed the organization's own scope checks.
function bundledRightsSource(source) {
  return source.source_id.startsWith("rights:");
}

// formatsReads, when given, is one request's Map of organization id to its
// regional-formats read, so several retrievals of one request (the suggestion
// check) read an organization's country once. Each envelope still uses the
// country of its own organization.
export async function compassJurisdictionSources(url, key, token, organizationId, sources, formatsReads = null) {
  if (!sources.some(bundledRightsSource)) return sources;
  if (organizationId) {
    // Use the tenant from the matched retrieval envelope and the same
    // membership-checked read the app uses. No country hint comes from the request.
    let formatsRead = formatsReads?.get(organizationId);
    if (!formatsRead) {
      formatsRead = supabaseRpc(url, key, token, "get_organization_regional_formats", {
        p_organization_id: organizationId,
      }).catch(() => {
        // swallow-ok: An unreadable country withholds only the US lessons;
        // independently verified chapter sources still ground the answer.
        return null;
      });
      formatsReads?.set(organizationId, formatsRead);
    }
    const formats = await formatsRead;
    if (formats?.country === "US") return sources;
  }
  return sources.filter((source) => !bundledRightsSource(source));
}

// A retrieval row /api/guide accepts. One malformed row makes the whole
// retrieval a failure there, never an empty result.
export function validRetrievalRow(row) {
  return row && !Array.isArray(row) && typeof row === "object"
    && ["source_id", "kind", "title", "ref", "snippet"]
      .every((key) => typeof row[key] === "string" && row[key].trim().length > 0);
}

// The organization's sources an answer is grounded on: the rows of a
// retrieval envelope left after the jurisdiction rule, never a case row,
// each with an id, a title, a reference and a snippet. /api/guide answers
// from these and the starter check (compassSuggestionCheck.js) asks the same
// question, so the two cannot disagree (#14106).
export async function compassGroundingSources(url, key, token, envelope, formatsReads = null) {
  const countryScoped = await compassJurisdictionSources(url, key, token, envelope.organization_id, envelope.data, formatsReads);
  return countryScoped
    .filter((item) => item?.kind !== "case" && !String(item?.source_id || "").startsWith("case:")
      && String(item?.source_id || "").trim()
      && String(item?.title || "").trim()
      && String(item?.ref || "").trim()
      && String(item?.snippet || "").trim())
    .slice(0, 6);
}
