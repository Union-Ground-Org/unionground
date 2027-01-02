import { bundledLegalReleaseFiles } from "../../../../src/lib/legalReleaseBundle.js";
import {
  legalReleaseContextFromFiles,
  runLegalOperation,
  TERMS_RECEIPT_PATH,
  fetchLegalDeployment,
} from "../../../../src/lib/legalReleaseGate.js";

export type LegalOperationResult = {
  ran: boolean;
  plane: string;
  reason: string;
  result?: unknown;
};

export function runNativeLegalOperation(
  pathId: string,
  input: object,
  operation: () => unknown,
): LegalOperationResult {
  return runLegalOperation("native", pathId, input, operation);
}

type LegalReleaseFiles = {
  pendingDirectoryPresent?: boolean;
  pendingTexts?: string[] | null;
  stampText?: string | null;
  deployment?: object | null;
};

export function publishNativeTermsReceipt(
  operation: () => unknown,
  files: LegalReleaseFiles = bundledLegalReleaseFiles(),
): LegalOperationResult {
  return runNativeLegalOperation(TERMS_RECEIPT_PATH, legalReleaseContextFromFiles(files), operation);
}

export async function publishVerifiedNativeTermsReceipt(
  operation: () => unknown,
  origin: string,
  files: LegalReleaseFiles = bundledLegalReleaseFiles(),
  fetcher: typeof fetch = globalThis.fetch,
): Promise<LegalOperationResult> {
  const deployment = await fetchLegalDeployment(files, fetcher, origin);
  return publishNativeTermsReceipt(operation, { ...files, deployment });
}

// A PDF is a new temporary share file. A build predating its disclosure
// must not use a valid proof for an older, unrelated legal release.
export async function chartPdfPublished(origin: string): Promise<boolean> {
  const files = bundledLegalReleaseFiles();
  const path = 'native-pulse-chart-pdf';
  const context = legalReleaseContextFromFiles(files);
  if (context.pendingUnreadable || !context.gatedPaths.some((entry: { id: string }) => entry.id === path)) return false;
  const deployment = await fetchLegalDeployment(files, globalThis.fetch, origin);
  return runNativeLegalOperation(path, { ...context, deployment }, () => true).ran;
}
