import { normalizeAutomationCapabilities } from "../features/automation/capabilities.js";
import { normalizeAutomationProposal } from "../features/automation/proposals.js";

function draftRefusalReason(status, payload) {
  const code = payload?.code;
  if (status === 401) return "session_required";
  if (status === 403) {
    if (payload?.error === "step-up-required" || code === "mfa_required") return "mfa_required";
    if (code === "unauthorized") return "unauthorized";
  }
  if (status === 429) {
    return code === "role_rate_limit" || code === "shared_rate_limit" ? code : "rate_limited";
  }
  if (code === "compass_paused" || code === "governance_unavailable") return "governance_unavailable";
  if (code === "invalid_ai_result") return code;
  // A coded gateway refusal came from Compass. A bare server failure may
  // have come from infrastructure before Compass could answer.
  return status >= 500 && !code ? "gateway_unavailable" : "request_refused";
}

function safeOpportunities(rows, capabilities) {
  if (!Array.isArray(rows) || rows.length > 8) return null;
  const safe = [];
  for (const row of rows) {
    const keys = row && typeof row === "object" && !Array.isArray(row) ? Object.keys(row).sort() : [];
    if (keys.join(":") !== "candidateCount:covered:scope:thresholdDays:triggerKind"
        || !capabilities.triggers.includes(row.triggerKind)
        || !Number.isSafeInteger(row.candidateCount) || row.candidateCount < 0 || row.candidateCount > 9999
        || !Number.isSafeInteger(row.thresholdDays) || row.thresholdDays < 0 || row.thresholdDays > capabilities.maxThresholdDays
        || !["chapter", "organization"].includes(row.scope)
        || typeof row.covered !== "boolean") return null;
    safe.push({
      triggerKind: row.triggerKind,
      candidateCount: row.candidateCount,
      thresholdDays: row.thresholdDays,
      scope: row.scope,
      covered: row.covered,
    });
  }
  return safe;
}

export async function requestAutomationDraft({
  accessToken,
  intent,
  capabilities,
  opportunities = [],
  locale = "en",
  signal,
} = {}) {
  const installed = normalizeAutomationCapabilities(capabilities);
  const safeRows = installed ? safeOpportunities(opportunities, installed) : null;
  if (!accessToken) return { ok: false, reason: "session_required" };
  if (!installed || installed.schemaVersion !== 2 || !safeRows) return { ok: false, reason: "invalid_ai_result" };

  let response;
  try {
    response = await fetch("/api/guide", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        mode: "automation_draft",
        intent,
        capabilityVersion: installed.schemaVersion,
        triggers: [...installed.triggers],
        actions: [...installed.actions],
        opportunities: safeRows,
        locale,
      }),
      signal,
    });
  } catch (error) {
    return { ok: false, reason: error?.name === "AbortError" ? "aborted" : "gateway_unavailable" };
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) return { ok: false, reason: draftRefusalReason(response.status, payload) };
  const proposal = normalizeAutomationProposal(payload?.proposal, installed);
  if (!proposal) return { ok: false, reason: "invalid_ai_result" };
  return { ok: true, proposal, meta: payload?.meta ?? null };
}
