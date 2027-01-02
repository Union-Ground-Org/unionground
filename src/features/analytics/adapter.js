import { ANALYTICS_REQUESTED_RPCS, ANALYTICS_REQUESTED_TABLES } from "./contract.js";
import { composeAnalyticsCore } from "./dashboard.js";
import { buildAnalyticsExport } from "./export.js";
import { normalizeAnalyticsViewer } from "./authorization.js";
import { withLoadDeadline } from "../../lib/loadDeadline.js";

function readFailure(error, failed) {
  return error?.name === "TimeoutError" ? "timed_out" : failed;
}

// The server's refusals for a layout archive or restore, by SQLSTATE
// and exact message, so the panel can say why in place.
const LAYOUT_REFUSALS = Object.freeze([
  ["54000", /50 per person per organization/, "layout_limit_person"],
  ["54000", /500 per organization/, "layout_limit_organization"],
  ["42501", /^organization sharing requires leadership role$/, "layout_sharing_role"],
  ["42501", /^chapter is outside selected organization$/, "layout_chapter_unavailable"],
  ["22023", /^(?:analytics dataset is unavailable|chapter layout dataset does not match chapter)$/, "layout_dataset_unavailable"],
  ["22023", /^invalid analytics layout$/, "layout_invalid"],
  ["42501", /^not authorized$/, "layout_not_authorized"],
]);

export function analyticsLayoutRefusal(error, fallback) {
  const message = typeof error?.message === "string" ? error.message : "";
  const match = LAYOUT_REFUSALS.find(([code, pattern]) => error?.code === code && pattern.test(message));
  return match ? match[2] : fallback;
}

export function createAnalyticsCoreAdapter({
  fetchSnapshot = null,
  fetchWorkspace = null,
  saveLayout = null,
  deleteLayout = null,
  listArchivedLayouts = null,
  restoreLayout = null,
  requestExport = null,
} = {}) {
  return {
    requestedRpcs: ANALYTICS_REQUESTED_RPCS,
    requestedTables: ANALYTICS_REQUESTED_TABLES,
    // Each read has its own deadline and its own failure
    // (BUG-UG-WEB-ANALYTICS-HOSTED-DEMO-NEVER-SHOWS-A-FIGURE-20261002):
    // the role-scaled workspace read can time out without discarding a
    // snapshot that answered, and the desk names which part timed out.
    async loadDesk({ viewer, now = new Date(), deadlineMs = null } = {}) {
      const normalized = normalizeAnalyticsViewer(viewer);
      if (!fetchSnapshot) {
        return composeAnalyticsCore({ snapshot: null, workspace: null, viewer: normalized, now });
      }
      // Loaders that retry a dropped read skip a retry past this deadline.
      const deadlineAt = Number.isFinite(deadlineMs) && deadlineMs > 0 ? Date.now() + deadlineMs : null;
      const [snapshot, workspace] = await Promise.all([
        withLoadDeadline(async () => fetchSnapshot(normalized, { deadlineAt }), deadlineMs).catch((error) => ({
          organizationId: normalized.organizationId,
          error: readFailure(error, "snapshot_failed"),
        })),
        fetchWorkspace
          ? withLoadDeadline(async () => fetchWorkspace(normalized, { deadlineAt }), deadlineMs).catch((error) => ({
            error: readFailure(error, "workspace_failed"),
          }))
          : null,
      ]);
      return composeAnalyticsCore({ snapshot, workspace, viewer: normalized, now });
    },
    async saveLayout(input) {
      if (!saveLayout) return { ok: false, reason: "layout_unwired" };
      try {
        return { ok: true, layout: await saveLayout(input) };
      } catch {
        return { ok: false, reason: "layout_save_failed" };
      }
    },
    async deleteLayout(input) {
      if (!deleteLayout) return { ok: false, reason: "layout_unwired" };
      try {
        return { ok: true, layout: await deleteLayout(input) };
      } catch (error) {
        return { ok: false, reason: analyticsLayoutRefusal(error, "layout_delete_failed") };
      }
    },
    // The archive list and restore. A failed list is reported as a
    // failure, never as an empty archive.
    async listArchivedLayouts(input) {
      if (!listArchivedLayouts) return { ok: false, reason: "layout_unwired" };
      try {
        return { ok: true, page: await listArchivedLayouts(input) };
      } catch (error) {
        return { ok: false, reason: analyticsLayoutRefusal(error, "layout_archive_list_failed") };
      }
    },
    async restoreLayout(input) {
      if (!restoreLayout) return { ok: false, reason: "layout_unwired" };
      try {
        return { ok: true, layout: await restoreLayout(input) };
      } catch (error) {
        return { ok: false, reason: analyticsLayoutRefusal(error, "layout_restore_failed") };
      }
    },
    async exportDesk(model, viewer, options) {
      const result = buildAnalyticsExport(model, normalizeAnalyticsViewer(viewer), options);
      if (!result.ok || !requestExport) return result;
      try {
        const receipt = await requestExport({
          format: result.payload.format,
          snapshotId: model?.snapshotId || null,
          rowCount: result.payload.rowCount,
          suppressedCount: result.payload.suppressedCount,
        });
        return { ...result, receipt };
      } catch {
        return {
          ok: false,
          state: "error",
          reason: "export_failed",
          payload: null,
          audit: null,
        };
      }
    },
  };
}
