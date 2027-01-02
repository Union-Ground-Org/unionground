import { decideLegalPath, fetchLegalDeployment, legalReleaseContextFromFiles } from "./legalReleaseGate.js";
import { loadBundledLegalReleaseFiles } from "./legalReleaseLoader.js";

/**
 * True when the site may show a control whose collection is a gated legal
 * path: the release that publishes its privacy text is the one running on
 * this deployment and its legal pack is verified in the deployment's
 * database. Anything unproven is closed. The path's own server route decides
 * for itself; this read only keeps the site from showing what it would refuse.
 */
export async function legalPathOpen(pathId, files, fetcher = globalThis.fetch) {
  // The build's own files load on first use, not with the page.
  files ??= await loadBundledLegalReleaseFiles();
  const context = legalReleaseContextFromFiles(files);
  const early = decideLegalPath(pathId, context);
  if (early.enabled) return true;
  if (early.reason !== "release-not-live") return false;
  const deployment = await fetchLegalDeployment(files, fetcher);
  return decideLegalPath(pathId, { ...context, deployment }).enabled;
}
