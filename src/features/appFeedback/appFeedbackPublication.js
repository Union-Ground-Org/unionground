import { decideLegalPath, fetchLegalDeployment, legalReleaseContextFromFiles } from "../../lib/legalReleaseGate.js";

// Feedback may open while its four notices are scheduled.
// The release switch and the current deployment proof are still required.
const FEEDBACK_RECORD = "REQ-UNIONGROUND-APP-FEEDBACK-TO-DEVELOPERS-20261210";
const PATHS = {
  "app-feedback": "collection", "app-feedback-review": "use",
  "app-feedback-reply": "sharing", "app-feedback-retention": "retention",
};

function noticesScheduled(context) {
  if (context.pendingUnreadable || !context.releaseId
    || context.gatedPaths.some(({ id }) => Object.hasOwn(PATHS, id))) return false;
  const records = context.pending.filter((file) => file.paths?.some(({ id }) => Object.hasOwn(PATHS, id)));
  const [record] = records;
  return records.length === 1 && record.recordId === FEEDBACK_RECORD && record.release === "next"
    && record.paths.length === 4 && Object.entries(PATHS).every(([id, kind]) =>
      record.paths.some((path) => path.id === id && path.kind === kind && path.release === "next"));
}

export function feedbackPackMatches(context, deployment) {
  if (noticesScheduled(context)) {
    return deployment?.stampJson === context.stampJson
      && Array.isArray(deployment.liveReleaseIds) && deployment.liveReleaseIds.includes(context.releaseId)
      && Array.isArray(deployment.verifiedPackReleaseIds) && deployment.verifiedPackReleaseIds.includes(context.releaseId);
  }
  const gates = context.gatedPaths.filter((path) => Object.hasOwn(PATHS, path.id));
  return !context.pendingUnreadable && gates.length === 4 && new Set(gates.map((path) => path.id)).size === 4
    && gates.every(({ id, kind }) => PATHS[id] === kind && decideLegalPath(id, { ...context, deployment }).enabled);
}

export async function appFeedbackPublished(files, origin = "", fetcher = globalThis.fetch) {
  const context = legalReleaseContextFromFiles(files);
  if (context.pendingUnreadable) return false;
  if (!noticesScheduled(context) && !Object.keys(PATHS).every((id) =>
    context.gatedPaths.some((path) => path.id === id)
    && decideLegalPath(id, context).reason === "release-not-live")) return false;
  const deployment = await fetchLegalDeployment(files, fetcher, origin);
  return feedbackPackMatches(context, deployment);
}
