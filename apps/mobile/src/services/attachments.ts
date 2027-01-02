import { accessDoubted } from '../lib/accessDoubt';
import { signInRanOut } from '../lib/readRefusal';
import { isDemoPractice, PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
import { releaseTaskAttachmentHandoffs } from '../lib/taskDocumentHandoff';
import { assertStillOpening, captureShare, discardShares, sharingFile } from '../lib/coveredShares';
import { PULSE_CHART_EXPORT_CACHE_KEY } from '../lib/savedPulseCharts';
import { authRequestFailureKind } from './authFetch';
import type { RecoveryRequestObserver } from './signOutFailure';
import { recordLifecycleEvent, type LifecycleOutcome } from './lifecycleDiagnostics';
import { MemberFileOpeningError, recordMemberFileOpening } from '../../../../src/lib/memberFileOpening.js';
import { uploadSensitiveCaseFile, downloadSensitiveCaseBytes } from '../../../../src/lib/sensitiveContentApi.js';
import { mobileConfig } from '../lib/config';
import { attachmentImageSize, stripAttachmentJpegMetadata } from '../lib/attachmentJpeg';
import {
  boundedTextPreview,
  stagedPreviewKind,
  STAGED_TEXT_PREVIEW_BYTES,
  type StagedTextPreview,
} from '../lib/attachmentStaging';
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  PrivateFileError,
  downloadPrivateObjectToFile,
  requestPrivateFileInspection,
} from './privateFileAccess';
import { getSupabaseClient, verifyCapturedMobileSession, type MobileSessionWriter } from './supabase';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { attachmentHttpClient, attachmentWriteClient } from './attachmentSession';
import { duringSessionRead } from './authFetch';
import { CROPPED_PHOTO_MB, PHOTO_EDGE, PICKED_PHOTO_MB, PhotoError } from './profilePhoto';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

// image/heic is deliberately absent (DECISIONS.md E2): the private buckets no
// longer allow it and the server-side inspector refuses it permanently, so
// uploading HEIC bytes could only mint an unreachable quarantined object that
// burns inspection quota on every retry. HEIC is re-encoded to JPEG on this
// device before it is ever validated — see convertibleCandidate below.
export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;

// The picker still offers HEIC/HEIF so an iPhone's default capture format can
// be chosen and converted. Nothing in this list is ever uploaded as-is.
const PICKER_MIME_TYPES = [
  ...ALLOWED_ATTACHMENT_MIME_TYPES,
  'text/comma-separated-values',
  'image/heic',
  'image/heif',
] as const;
const CONVERTIBLE_MIME_TYPES = new Set(['image/heic', 'image/heif']);
const CONVERTIBLE_EXTENSIONS = new Set(['heic', 'heif']);

export type AllowedAttachmentMimeType = typeof ALLOWED_ATTACHMENT_MIME_TYPES[number];
export type AttachmentTarget = { kind: 'case' | 'task'; id: string };

export type AuthorizedAttachment = {
  id: string;
  targetID: string;
  bucketID: 'case-files' | 'chapter-task-files';
  objectName: string;
  filename: string;
  mimeType: AllowedAttachmentMimeType;
  sizeBytes: number;
  createdAt: string;
  uploadedBy?: string;
};

export type AttachmentCandidate = {
  uri: string;
  filename: string;
  mimeType: AllowedAttachmentMimeType;
  sizeBytes: number;
  cacheOwned: true;
};

export type CameraCaptureResult =
  | { status: 'cancelled' }
  | { status: 'permission-denied'; canAskAgain: boolean }
  | { status: 'selected'; candidate: AttachmentCandidate };

export const FILE_OPENING_REFUSED = 'This file did not open, because you do not have access to it.';
export const FILE_OPENING_UNIONLESS = 'This file did not open, because no union is recorded for the issue or form it belongs to.';
export const FILE_OPENING_UNRECORDED = 'This file did not open, because the opening could not be written to the worker’s access history. Try again.';

export class AttachmentError extends Error {
  // `rejected` marks a permanent safety-check refusal of these exact bytes:
  // there is nothing for the member to retry. `recheckable` marks the opposite,
  // a verdict that expired or was superseded and can be re-established with one
  // fresh inspection. `reauthRequired` marks the safety check refusing the
  // CALLER rather than the file: authorize_private_upload_inspection requires a
  // satisfied MFA session for every kind (DECISIONS E4, no per-kind carve-out),
  // so a stale session fails every retry identically until the member verifies
  // again. All three are advisory presentation flags; the `code` keeps its
  // existing meaning so every caller's rollback behaviour is unchanged.
  readonly rejected: boolean;
  readonly recheckable: boolean;
  readonly reauthRequired: boolean;
  // The opening could not be written to the member's access history, so the
  // file was not fetched; opening it again may work (#15959).
  readonly openAgain: boolean;
  // Sign-out only: a file that was chosen is not sent yet, or is being sent (#16924).
  readonly unsentFile: boolean;
  // Sign-out only: a file window is open, or the phone still prepares or reads what was chosen (#16989).
  readonly fileBusy: boolean;
  readonly deletionFailed: boolean;
  readonly pendingUploadID?: string;
  readonly registrationFailure?: string;

  constructor(
    readonly code: 'validation' | 'authorization' | 'load' | 'upload' | 'open' | 'remove' | 'camera' | 'cleanup',
    message: string,
    details: { rejected?: boolean; recheckable?: boolean; reauthRequired?: boolean; openAgain?: boolean; unsentFile?: boolean; fileBusy?: boolean; deletionFailed?: boolean; pendingUploadID?: string; registrationFailure?: string } = {},
  ) {
    super(message);
    this.name = 'AttachmentError';
    this.rejected = details.rejected === true;
    this.recheckable = details.recheckable === true;
    this.reauthRequired = details.reauthRequired === true;
    this.openAgain = details.openAgain === true;
    this.unsentFile = details.unsentFile === true;
    this.fileBusy = details.fileBusy === true;
    this.deletionFailed = details.deletionFailed === true;
    this.pendingUploadID = details.pendingUploadID;
    this.registrationFailure = details.registrationFailure;
  }
}

/** The server did not take the sign-in. Nothing was said about the record or the file (#16929). */
export class AttachmentSignInError extends AttachmentError {
  readonly signInRanOut = true;
}

const MIME_BY_EXTENSION: Record<string, AllowedAttachmentMimeType> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  txt: 'text/plain',
  csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

const ALLOWED_MIME_SET = new Set<string>(ALLOWED_ATTACHMENT_MIME_TYPES);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ATTACHMENT_CACHE_DIRECTORY = 'ug-attachment-cache-v1';
const NATIVE_ATTACHMENT_CACHE_DIRECTORIES = ['DocumentPicker', 'ImageManipulator', 'ImagePicker'] as const;
const pendingCacheCleanupURIs = new Map<string, 'file' | 'directory'>();
const activeAttachmentCacheURIs = new Set<string>();
// The active ones that are only being opened (#16924). Sign-out deletes them; the
// others hold something the person has not sent yet, and are never taken away.
const openedAttachmentCacheURIs = new Set<string>();
// The active ones a picker, a conversion or a CSV read is still working on (#16989).
// Nobody can send or discard them yet; a finished choice leaves this set.
const preparingAttachmentCacheURIs = new Set<string>();
const protectedExportCleanups = new Set<() => Promise<void>>();
let nativeAttachmentProducerCount = 0;

function requiredString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function expectedBucket(target: AttachmentTarget): AuthorizedAttachment['bucketID'] {
  return target.kind === 'case' ? 'case-files' : 'chapter-task-files';
}

function extensionFor(filename: string): string {
  const index = filename.lastIndexOf('.');
  return index > 0 ? filename.slice(index + 1).toLowerCase() : '';
}

function safeCacheExtension(filename: string): string {
  const extension = extensionFor(filename);
  // Convertible staging copies keep their real extension so the image
  // re-encoder can identify the container; they never become an upload.
  return Object.hasOwn(MIME_BY_EXTENSION, extension) || CONVERTIBLE_EXTENSIONS.has(extension)
    ? extension
    : 'bin';
}

// Shared with the form attachments (services/formFiles.ts), so their opened
// copies live in the same cache the sign-out purge empties. `opening`: the stop
// signal of a file that is only fetched to be opened (captureShare).
export function createOpaqueAttachmentCacheFile(filename: string, opening?: AbortSignal) {
  return createOpaqueCacheFile(safeCacheExtension(filename), opening);
}

// A server-generated Admin export may be JSON. It is never an attachment
// candidate, so the upload allowlist and ordinary cache stay unchanged.
export function createAdminExportCacheFile(format: 'csv' | 'json' | 'xlsx', opening?: AbortSignal) {
  return createOpaqueCacheFile(format === 'json' ? 'json' : safeCacheExtension(`export.${format}`), opening);
}

async function createOpaqueCacheFile(extension: string, opening?: AbortSignal) {
  const [{ Directory, File, Paths }, Crypto] = await Promise.all([
    import('expo-file-system'),
    import('expo-crypto'),
  ]);
  const opaqueID = Crypto.randomUUID();
  if (!UUID_PATTERN.test(opaqueID)) {
    throw new AttachmentError('cleanup', 'Protected attachment storage could not be initialized. Try again.');
  }
  const directory = new Directory(Paths.cache, ATTACHMENT_CACHE_DIRECTORY);
  if (!directory.exists) directory.create({ idempotent: true, intermediates: true });
  if (!directory.exists) {
    throw new AttachmentError('cleanup', 'Protected attachment storage could not be initialized. Try again.');
  }
  const destination = new File(directory, `${opaqueID}.${extension}`);
  // No wait between the look and the entry: a sign-out finds either none or this one.
  assertStillOpening(opening);
  activeAttachmentCacheURIs.add(destination.uri);
  if (opening) openedAttachmentCacheURIs.add(destination.uri);
  return destination;
}

// Put the opaque ID in the parent directory, not in the share sheet's name.
// The existing protected cache sweep also removes the directory after a crash.
export async function createCasePacketCacheFile(isCurrent: () => boolean, name: 'case-packet.zip' | 'evidence.zip' | 'pruebas.zip' = 'case-packet.zip') {
  const [{ Directory, File, Paths }, Crypto] = await Promise.all([
    import('expo-file-system'), import('expo-crypto'),
  ]);
  const id = Crypto.randomUUID();
  if (!isCurrent() || !UUID_PATTERN.test(id)) throw new AttachmentError('cleanup', 'Issue packet storage is unavailable.');
  const directory = new Directory(Paths.cache, ATTACHMENT_CACHE_DIRECTORY, id);
  const file = new File(directory, name);
  const cleanup = () => cleanupLocalURI(directory.uri, () => true, 'directory');
  activeAttachmentCacheURIs.add(directory.uri);
  try {
    directory.create({ intermediates: true });
    return { file, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

export function registerProtectedExportCleanup(cleanup: () => Promise<void>) {
  protectedExportCleanups.add(cleanup);
  return () => { protectedExportCleanups.delete(cleanup); };
}

async function releaseProtectedExports(isCurrent: () => boolean, stopped: ReturnType<typeof discardShares> = []) {
  if (!isCurrent()) return;
  // A file waiting for Unlock cannot wait for sign-out to finish: sign-out
  // itself needs its cache entry released. The ordinary finally is idempotent.
  // Neither can one that is still loading: its download may never end (#16924).
  for (const uri of new Set([...stopped, ...discardShares(), ...openedAttachmentCacheURIs])) {
    if (uri && isCurrent()) await cleanupLocalURI(uri, isCurrent);
  }
  for (const cleanup of [...protectedExportCleanups]) {
    if (!isCurrent()) return;
    await cleanup();
  }
}

async function relocateToAttachmentCache(uri: string, filename: string): Promise<string> {
  const destination = await createOpaqueAttachmentCacheFile(filename);
  preparingAttachmentCacheURIs.add(destination.uri);
  try {
    const { File } = await import('expo-file-system');
    const source = new File(uri);
    if (!source.exists) throw new Error('temporary source missing');
    await source.move(destination);
    if (!destination.exists) throw new Error('temporary destination missing');
    pendingCacheCleanupURIs.delete(uri);
    return destination.uri;
  } catch (error) {
    let cleanupFailed = false;
    for (const possibleURI of [destination.uri, uri]) {
      try {
        await cleanupLocalURI(possibleURI);
      } catch {
        cleanupFailed = true;
      }
    }
    if (cleanupFailed) {
      throw new AttachmentError(
        'cleanup',
        'Temporary attachment cleanup could not be confirmed. Keep this session open and try again.',
      );
    }
    if (error instanceof AttachmentError) throw error;
    throw new AttachmentError('cleanup', 'The selected file could not be moved into protected app storage.');
  }
}

function normalizedMime(filename: string, declaredMimeType: string | null | undefined): AllowedAttachmentMimeType {
  const extensionMime = MIME_BY_EXTENSION[extensionFor(filename)];
  const inputMime = declaredMimeType?.trim().toLowerCase() ?? '';
  // Android's document provider uses this exact alias for .csv files.
  const declared = inputMime === 'text/comma-separated-values' ? 'text/csv' : inputMime;
  const generic = declared === '' || declared === 'application/octet-stream' || declared === 'binary/octet-stream';
  if (!extensionMime || (!generic && declared !== extensionMime)) {
    throw new AttachmentError('validation', 'Choose a PDF, image, text, CSV, Word, or Excel file.');
  }
  return extensionMime;
}

export function validateAttachmentCandidate(input: {
  uri: string;
  filename: string;
  mimeType?: string | null;
  sizeBytes?: number | null;
}): AttachmentCandidate {
  const uri = requiredString(input.uri);
  const filename = requiredString(input.filename);
  const sizeBytes = Number(input.sizeBytes);
  if (!uri.startsWith('file://')) {
    throw new AttachmentError('validation', 'The selected file could not be copied into protected app storage.');
  }
  if (filename.length < 1 || filename.length > 160 || /[/\\\p{C}]/u.test(filename)) {
    throw new AttachmentError('validation', 'The file name must be 1–160 characters without folders or control characters.');
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentError('validation', 'Choose a file up to 10 MB that is not empty.');
  }
  return {
    uri,
    filename,
    mimeType: normalizedMime(filename, input.mimeType),
    sizeBytes,
    cacheOwned: true,
  };
}

export async function cleanupLocalURI(uri: string, isCurrent: () => boolean = () => true, kind: 'file' | 'directory' = 'file'): Promise<void> {
  if (!isCurrent()) {
    throw new AttachmentError('authorization', 'The secure session changed before temporary attachment cleanup.');
  }
  let deleting = false;
  try {
    const { Directory, File } = await import('expo-file-system');
    if (!isCurrent()) {
      throw new AttachmentError('authorization', 'The secure session changed before temporary attachment cleanup.');
    }
    const file = kind === 'directory' ? new Directory(uri) : new File(uri);
    if (file.exists) {
      deleting = true;
      file.delete();
    }
    if (file.exists) throw new Error('temporary file still exists');
    activeAttachmentCacheURIs.delete(uri);
    openedAttachmentCacheURIs.delete(uri);
    preparingAttachmentCacheURIs.delete(uri);
    pendingCacheCleanupURIs.delete(uri);
  } catch (error) {
    if (error instanceof AttachmentError && error.code === 'authorization') throw error;
    recordLifecycleEvent({
      scope: 'attachment-cache', step: 'cache-purge-failed', outcome: 'cache-entry-delete', error,
    });
    activeAttachmentCacheURIs.delete(uri);
    openedAttachmentCacheURIs.delete(uri);
    preparingAttachmentCacheURIs.delete(uri);
    // Every app-owned protected-cache path gets the same durable in-process
    // retry treatment. Callers can lose their last reference after a picker,
    // failed upload, camera sanitization, or viewer close, so foreground
    // cleanup must retain it until absence is verified.
    pendingCacheCleanupURIs.set(uri, kind);
    // Never include the URI in this error: provider paths can contain
    // member-created filenames. Callers must fail closed instead of claiming
    // cleanup succeeded while protected cache bytes may remain.
    throw new AttachmentError(
      'cleanup',
      'Temporary attachment cleanup could not be confirmed. Keep this session open and try again.',
      { deletionFailed: deleting },
    );
  }
}

export async function cleanupAttachmentCandidate(candidate: AttachmentCandidate | null, stillHeld?: () => boolean): Promise<void> {
  if (!candidate?.cacheOwned) return;
  try {
    await cleanupLocalURI(candidate.uri, stillHeld);
  } catch (error) {
    // A failed confirmed removal still belongs to the panel. Do not let the
    // next unattended cache sweep retry it behind the person's back.
    if (stillHeld?.()) {
      pendingCacheCleanupURIs.delete(candidate.uri);
      activeAttachmentCacheURIs.add(candidate.uri);
    }
    throw error;
  }
}

/**
 * Duplicate a staged candidate under the member's chosen filename.
 *
 * `uploadAuthorizedAttachment` owns the candidate it is given: it deletes the
 * local copy after the bytes land and before the safety verdict, precisely so a
 * refusal can still roll back a pending row that has no app-owned copy behind
 * it. Handing it a per-attempt duplicate keeps that ordering exactly as it is
 * while leaving the staged original on disk, so a recoverable failure — a
 * lapsed MFA session above all — can be retried without sending the member back
 * through the picker for bytes that were already validated.
 *
 * Only the name's stem may differ. The extension, MIME type and size come from
 * the staged candidate and are validated again here, so a rename can never turn
 * a checked file into a different kind of upload.
 */
export async function copyStagedAttachmentCandidate(
  candidate: AttachmentCandidate,
  filename: string,
): Promise<AttachmentCandidate> {
  // Re-derived, not trusted: the renamed filename has to agree with the staged
  // MIME type, so a stem that swapped the extension is refused here rather than
  // becoming a differently typed upload.
  const requested = validateAttachmentCandidate({
    uri: candidate.uri,
    filename,
    mimeType: candidate.mimeType,
    sizeBytes: candidate.sizeBytes,
  });
  const destination = await createOpaqueAttachmentCacheFile(requested.filename);
  try {
    const { File } = await import('expo-file-system');
    const source = new File(candidate.uri);
    if (!source.exists || source.size !== candidate.sizeBytes) {
      throw new AttachmentError('validation', 'The selected file changed before upload. Choose it again.');
    }
    await source.copy(destination);
    if (!destination.exists || destination.size !== candidate.sizeBytes) {
      throw new Error('staged attachment copy is incomplete');
    }
    return { ...requested, uri: destination.uri };
  } catch (error) {
    let cleanupFailed = false;
    try {
      await cleanupLocalURI(destination.uri);
    } catch {
      cleanupFailed = true;
    }
    if (cleanupFailed) {
      throw new AttachmentError(
        'cleanup',
        'Temporary attachment cleanup could not be confirmed. Keep this session open and try again.',
      );
    }
    if (error instanceof AttachmentError) throw error;
    throw new AttachmentError('upload', 'The attachment upload could not be initialized securely. Try again.');
  }
}

export async function consumeAttachmentCandidateIfCurrent<T>(
  candidate: AttachmentCandidate,
  isCurrent: () => boolean,
  startUpload: () => Promise<T>,
): Promise<{ status: 'discarded' } | { status: 'uploaded'; value: T }> {
  if (!isCurrent()) {
    await cleanupAttachmentCandidate(candidate);
    return { status: 'discarded' };
  }
  // Once started, uploadAuthorizedAttachment owns the complete local/remote
  // lifecycle. A later screen generation must not interrupt its rollback or
  // delete-verified local cleanup.
  return { status: 'uploaded', value: await startUpload() };
}

export class AttachmentSelectionLifecycle {
  private generation = 0;
  private targetKey: string | null = null;

  updateTarget(target: AttachmentTarget): void {
    const nextKey = `${target.kind}\0${target.id}`;
    if (this.targetKey === null) {
      this.targetKey = nextKey;
    } else if (this.targetKey !== nextKey) {
      this.targetKey = nextKey;
      this.invalidate();
    }
  }

  capture(): number {
    return this.generation;
  }

  invalidate(): void {
    this.generation += 1;
  }

  consume<T>(
    token: number,
    candidate: AttachmentCandidate,
    startUpload: () => Promise<T>,
  ): Promise<{ status: 'discarded' } | { status: 'uploaded'; value: T }> {
    return consumeAttachmentCandidateIfCurrent(
      candidate,
      () => token === this.generation,
      startUpload,
    );
  }
}

// Either declared signal is enough on its own: a picker that reports
// `image/jpeg` for `IMG_0042.HEIC`, and one that reports `image/heic` for a
// name with no extension at all, both describe a photo this build must
// re-encode. Neither claim is trusted to overrule the other.
function needsOnDeviceConversion(filename: string, mimeType: string | null | undefined): boolean {
  return CONVERTIBLE_EXTENSIONS.has(extensionFor(requiredString(filename)))
    || CONVERTIBLE_MIME_TYPES.has(requiredString(mimeType).toLowerCase());
}

// ISO base media containers announce themselves at bytes 4..8 with `ftyp`, and
// the brand that follows says which flavour. These are the HEIF/HEIC brands the
// server inspector permanently refuses; `avif`/`avis` are deliberately absent,
// because an AVIF is not something this converter should silently re-encode.
const HEIC_FTYP_BRANDS = new Set([
  'heic', 'heix', 'heim', 'heis',
  'hevc', 'hevx', 'hevm', 'hevs',
  'mif1', 'msf1',
]);

// The third signal, for the file that lies in both of the others: `IMG_0042.jpg`
// reported as `image/jpeg` and holding HEIC bytes. Uploading those bytes mints
// an object the inspector rejects permanently and burns inspection quota on
// every retry, so the container is read rather than believed. A file that
// cannot be read here simply keeps its declared type; the server still refuses
// the bytes, so this can only ever turn a permanent rejection into a working
// conversion.
//
// TWELVE BYTES, NOT THE WHOLE FILE. This probe runs for every locally picked
// attachment that name and MIME did not already classify, and attachments are
// capped at 10 MiB — reading the whole file to look at its header would cost a
// full extra read and a 10 MiB allocation on a mid-range device before the
// upload even starts. `File.open()` gives a read handle whose `readBytes` is
// bounded, so the cost is the header alone. The handle is closed on every path,
// including the throwing one. (The web twin does the same with
// `file.slice(0, 12).arrayBuffer()` in src/lib/heicNormalization.js.)
const HEIC_MAGIC_BYTES = 12;

async function localFileHasHeicMagic(uri: string): Promise<boolean> {
  try {
    const { File, FileMode } = await import('expo-file-system');
    const file = new File(uri);
    if (!file.exists) return false;
    // Read-only: a SAF `content://` URI cannot be opened read-write at all, and
    // nothing here has any business writing to a member's chosen file.
    const handle = file.open(FileMode.ReadOnly);
    let head: Uint8Array;
    try {
      head = handle.readBytes(HEIC_MAGIC_BYTES);
    } finally {
      handle.close();
    }
    if (head.length < HEIC_MAGIC_BYTES) return false;
    let ascii = '';
    for (const byte of head.subarray(4, HEIC_MAGIC_BYTES)) ascii += String.fromCharCode(byte);
    return ascii.startsWith('ftyp') && HEIC_FTYP_BRANDS.has(ascii.slice(4, 8).toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Read the staged text preview window from the app-private copy.
 *
 * The same bounded read handle the HEIC probe uses: at most
 * STAGED_TEXT_PREVIEW_BYTES leave the file, never the whole 10 MiB, and the
 * handle is closed on every path. The bytes are decoded and shown on this
 * device only — no preview text is logged, announced, or sent anywhere — and any
 * failure simply means no preview, because the summary alone is already honest.
 */
export async function readStagedTextPreview(
  candidate: AttachmentCandidate,
): Promise<StagedTextPreview | null> {
  if (stagedPreviewKind(candidate.mimeType) !== 'text') return null;
  try {
    const { File, FileMode } = await import('expo-file-system');
    const file = new File(candidate.uri);
    if (!file.exists) return null;
    const handle = file.open(FileMode.ReadOnly);
    let head: Uint8Array;
    try {
      head = handle.readBytes(STAGED_TEXT_PREVIEW_BYTES);
    } finally {
      handle.close();
    }
    return boundedTextPreview(head, candidate.sizeBytes);
  } catch {
    return null;
  }
}

function jpegFilename(filename: string): string {
  const trimmed = requiredString(filename);
  const index = trimmed.lastIndexOf('.');
  const base = (index > 0 ? trimmed.slice(0, index) : trimmed).slice(0, 150);
  return `${base || 'photo'}.jpg`;
}

// One re-encoder for both the camera and the gallery/document path: the pixels
// are re-rendered and bounded, then native encoder metadata is removed before
// the JPEG can leave protected temporary storage.
async function jpegFromProtectedURI(protectedURI: string, outputName: string): Promise<string> {
  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const context = ImageManipulator.manipulate(protectedURI);
  let rendered = await context.renderAsync();
  const size = attachmentImageSize(rendered.width, rendered.height);
  if (size.width !== rendered.width || size.height !== rendered.height) {
    context.resize(size);
    rendered = await context.renderAsync();
  }
  const saved = await rendered.saveAsync({ compress: 0.82, format: SaveFormat.JPEG, base64: false });
  const protectedOutput = await relocateToAttachmentCache(saved.uri, outputName);
  let bytes: Uint8Array | undefined;
  let normalized: Uint8Array | undefined;
  try {
    const { File } = await import('expo-file-system');
    const file = new File(protectedOutput);
    if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_ATTACHMENT_BYTES) {
      throw new Error('attachment-image-size');
    }
    bytes = new Uint8Array(await file.arrayBuffer());
    normalized = stripAttachmentJpegMetadata(bytes);
    file.write(normalized);
    return protectedOutput;
  } catch (error) {
    await cleanupLocalURI(protectedOutput);
    throw error;
  } finally {
    bytes?.fill(0);
    normalized?.fill(0);
  }
}

// HEIC/HEIF chosen from the gallery or the document picker is converted here
// rather than uploaded: the buckets refuse image/heic and the inspector rejects
// it permanently. The declared size is recomputed from the re-encoded bytes and
// the candidate is re-validated, so nothing about the original survives.
async function convertibleCandidate(input: {
  uri: string;
  filename: string;
}): Promise<AttachmentCandidate> {
  let convertedURI: string | null = null;
  let protectedRawURI: string | null = null;
  try {
    protectedRawURI = await relocateToAttachmentCache(input.uri, `photo-source.${extensionFor(input.filename) || 'heic'}`);
    convertedURI = await jpegFromProtectedURI(protectedRawURI, 'photo-output.jpg');
    const { File } = await import('expo-file-system');
    const file = new File(convertedURI);
    return validateAttachmentCandidate({
      uri: convertedURI,
      filename: jpegFilename(input.filename),
      mimeType: 'image/jpeg',
      sizeBytes: file.size,
    });
  } catch (error) {
    if (convertedURI) await cleanupLocalURI(convertedURI);
    if (error instanceof AttachmentError) throw error;
    throw new AttachmentError('validation', 'This photo could not be converted for upload. Choose a JPEG or PNG instead.');
  } finally {
    const rawURI = protectedRawURI ?? input.uri;
    if (convertedURI !== rawURI) {
      try {
        await cleanupLocalURI(rawURI);
      } catch (cleanupError) {
        if (convertedURI) await cleanupLocalURI(convertedURI).catch(() => undefined);
        throw cleanupError;
      }
    }
  }
}

async function candidateFromLocalFile(input: {
  uri: string;
  filename: string;
  mimeType?: string | null;
  sizeBytes?: number | null;
  onPhase?: (phase: AttachmentProducerPhase) => void;
}): Promise<AttachmentCandidate> {
  if (needsOnDeviceConversion(input.filename, input.mimeType)
    || await localFileHasHeicMagic(requiredString(input.uri))) {
    // The re-encode is the slow stage on a mid-range device, so the member is
    // told it is happening rather than watching a generic spinner.
    notifyProducerPhase(input.onPhase, 'converting');
    return convertibleCandidate({ uri: requiredString(input.uri), filename: input.filename });
  }
  try {
    const { File } = await import('expo-file-system');
    const file = new File(input.uri);
    const candidate = validateAttachmentCandidate({ ...input, sizeBytes: input.sizeBytes ?? file.size });
    const protectedURI = await relocateToAttachmentCache(candidate.uri, candidate.filename);
    return { ...candidate, uri: protectedURI };
  } catch (error) {
    await cleanupLocalURI(input.uri);
    if (error instanceof AttachmentError) throw error;
    throw new AttachmentError('validation', 'The selected file could not be read from protected app storage.');
  }
}

export type AttachmentProducerPhase = 'preparing' | 'converting';

// A presentation listener must never be able to change what the producer
// returns, exactly as on the upload path.
function notifyProducerPhase(
  onPhase: ((phase: AttachmentProducerPhase) => void) | undefined,
  phase: AttachmentProducerPhase,
): void {
  try {
    onPhase?.(phase);
  } catch {
    // ignored on purpose
  }
}

/** From here on the file is the person's to send or to discard. */
function chosen(candidate: AttachmentCandidate): AttachmentCandidate {
  preparingAttachmentCacheURIs.delete(candidate.uri);
  return candidate;
}

export async function pickAuthorizedDocument(options?: {
  onPhase?: (phase: AttachmentProducerPhase) => void;
}): Promise<AttachmentCandidate | null> {
  nativeAttachmentProducerCount += 1;
  try {
    const DocumentPicker = await import('expo-document-picker');
    const result = await DocumentPicker.getDocumentAsync({
      type: [...PICKER_MIME_TYPES],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled) return null;
    const asset = result.assets[0];
    if (!asset) return null;
    notifyProducerPhase(options?.onPhase, 'preparing');
    return chosen(await candidateFromLocalFile({
      uri: asset.uri,
      filename: asset.name,
      mimeType: asset.mimeType,
      sizeBytes: asset.size,
      onPhase: options?.onPhase,
    }));
  } finally {
    nativeAttachmentProducerCount -= 1;
  }
}

// A member import is read once, on this phone, and its copy is deleted at once:
// it holds other people's details and is never an attachment. Android's file
// apps name a CSV in several ways; a spreadsheet program names it Excel.
export async function pickImportCsv(maxBytes: number): Promise<{ filename: string; text: string } | null> {
  nativeAttachmentProducerCount += 1;
  try {
    const [DocumentPicker, { Platform }] = await Promise.all([import('expo-document-picker'), import('react-native')]);
    const result = await DocumentPicker.getDocumentAsync({
      type: ['text/csv', 'text/comma-separated-values', 'text/plain', ...(Platform.OS === 'android' ? ['application/csv', 'application/vnd.ms-excel'] : [])],
      copyToCacheDirectory: true,
      multiple: false,
    });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return null;
    const uri = await relocateToAttachmentCache(asset.uri, 'import.csv');
    try {
      const { File } = await import('expo-file-system');
      const file = new File(uri);
      if (file.size > maxBytes) throw Object.assign(new Error('CSV is too large'), { reason: 'csvSizeLimit', limit: maxBytes / (1024 * 1024) });
      try {
        return { filename: asset.name, text: await file.text() };
      } catch (cause) { // The iPhone reads no text in another encoding than UTF-8.
        throw Object.assign(new Error('CSV text could not be read', { cause }), { reason: 'csvEncoding' });
      }
    } finally {
      await cleanupLocalURI(uri);
    }
  } finally {
    nativeAttachmentProducerCount -= 1;
  }
}

function scanFilename(now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `scanned-document-${stamp}.jpg`;
}

async function sanitizedCameraCandidate(uri: string): Promise<AttachmentCandidate> {
  let sanitizedURI: string | null = null;
  let protectedRawURI: string | null = null;
  try {
    protectedRawURI = await relocateToAttachmentCache(uri, 'camera-source.jpg');
    sanitizedURI = await jpegFromProtectedURI(protectedRawURI, 'camera-output.jpg');
    const { File } = await import('expo-file-system');
    const file = new File(sanitizedURI);
    return validateAttachmentCandidate({
      uri: sanitizedURI,
      filename: scanFilename(),
      mimeType: 'image/jpeg',
      sizeBytes: file.size,
    });
  } catch (error) {
    if (sanitizedURI) await cleanupLocalURI(sanitizedURI);
    if (error instanceof AttachmentError) throw error;
    throw new AttachmentError('camera', 'The scan could not be prepared securely. Try the camera again.');
  } finally {
    const rawURI = protectedRawURI ?? uri;
    if (sanitizedURI !== rawURI) {
      try {
        await cleanupLocalURI(rawURI);
      } catch (cleanupError) {
        if (sanitizedURI) await cleanupLocalURI(sanitizedURI).catch(() => undefined);
        throw cleanupError;
      }
    }
  }
}

export async function captureAuthorizedScan(options?: {
  onPhase?: (phase: AttachmentProducerPhase) => void;
}): Promise<CameraCaptureResult> {
  nativeAttachmentProducerCount += 1;
  try {
    const ImagePicker = await import('expo-image-picker');
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { status: 'permission-denied', canAskAgain: permission.canAskAgain };
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      cameraType: ImagePicker.CameraType.back,
      allowsEditing: false,
      allowsMultipleSelection: false,
      base64: false,
      exif: false,
      quality: 1,
    });
    if (result.canceled) return { status: 'cancelled' };
    const asset = result.assets[0];
    if (!asset?.uri) return { status: 'cancelled' };
    notifyProducerPhase(options?.onPhase, 'preparing');
    // Every scan is re-encoded and stripped before it can leave protected
    // storage, so the conversion stage is reported unconditionally here.
    notifyProducerPhase(options?.onPhase, 'converting');
    return { status: 'selected', candidate: chosen(await sanitizedCameraCandidate(asset.uri)) };
  } finally {
    nativeAttachmentProducerCount -= 1;
  }
}

// The same ImagePicker and ImageManipulator directories are swept on resume
// and sign-out. Keep this producer live until BOTH temporary files are gone.
export async function pickProfilePhoto(): Promise<string | null> {
  nativeAttachmentProducerCount += 1;
  try {
    const picker = await import('expo-image-picker');
    const picked = await picker.launchImageLibraryAsync({
      mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1, exif: false,
    }).catch((cause: unknown) => {
      if (cause instanceof Error && /permission|denied/iu.test(cause.message)) throw new PhotoError('permission');
      throw new PhotoError('picker');
    });
    if (picked.canceled) return null;
    const uri = picked.assets[0]?.uri;
    if (!uri?.startsWith('file://')) throw new PhotoError('invalid-image');
    try {
      const { File } = await import('expo-file-system');
      const input = new File(uri);
      if (input.size > PICKED_PHOTO_MB * 1024 * 1024) throw new PhotoError('too-large');
      const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
      const context = ImageManipulator.manipulate(uri);
      const rendered = await context.resize({ width: PHOTO_EDGE, height: PHOTO_EDGE }).renderAsync();
      const saved = await rendered.saveAsync({ compress: 0.82, format: SaveFormat.JPEG });
      try {
        const output = new File(saved.uri);
        if (output.size > CROPPED_PHOTO_MB * 1024 * 1024) throw new PhotoError('too-large');
        const bytes = new Uint8Array(await output.arrayBuffer());
        const stripped = stripAttachmentJpegMetadata(bytes);
        try {
          output.write(stripped);
          return await output.base64();
        } finally {
          bytes.fill(0);
          stripped.fill(0);
        }
      } finally {
        await cleanupLocalURI(saved.uri);
      }
    } finally {
      await cleanupLocalURI(uri);
    }
  } finally {
    nativeAttachmentProducerCount -= 1;
  }
}

type AttachmentCachePurgeResult = { clean: boolean; found: boolean; deletionFailed?: boolean };

let attachmentCachePurgeTail: Promise<void> = Promise.resolve();

async function purgeAttachmentCachePass(
  isCurrent: () => boolean = () => true,
  consumeInterruptedCameraResult = false,
): Promise<AttachmentCachePurgeResult> {
  let deletionFailed = false;
  let found = pendingCacheCleanupURIs.size > 0 || activeAttachmentCacheURIs.size > 0;
  let clean = activeAttachmentCacheURIs.size === 0 && nativeAttachmentProducerCount === 0;
  let step: LifecycleOutcome = 'retained-cache-cleanup';
  const recordFailure = (error: unknown) => recordLifecycleEvent({
    scope: 'attachment-cache', step: 'cache-purge-failed', outcome: step, error,
  });
  try {
    // Retry every retained protected-cache URI before Android consumes its
    // one-shot pending camera result. Any path whose deletion cannot be
    // verified remains queued for the next serialized foreground pass.
    step = 'retained-cache-cleanup';
    for (const [uri, kind] of [...pendingCacheCleanupURIs]) {
      if (!isCurrent()) throw new AttachmentError('authorization', 'The secure session changed during temporary attachment cleanup.');
      if (activeAttachmentCacheURIs.has(uri)) {
        clean = false;
        continue;
      }
      try {
        await cleanupLocalURI(uri, isCurrent, kind);
      } catch (error) {
        if (error instanceof AttachmentError && error.code === 'authorization') throw error;
        // cleanupLocalURI already recorded the original native exception.
        return { clean: false, found: true, deletionFailed: error instanceof AttachmentError && error.deletionFailed };
      }
    }

    step = 'cache-directory-list';
    const { Directory, Paths } = await import('expo-file-system');
    if (!isCurrent()) throw new AttachmentError('authorization', 'The secure session changed during temporary attachment cleanup.');
    const directoryNames = [ATTACHMENT_CACHE_DIRECTORY, PULSE_CHART_EXPORT_CACHE_KEY, ...NATIVE_ATTACHMENT_CACHE_DIRECTORIES];
    for (const directoryName of directoryNames) {
      if (directoryName !== ATTACHMENT_CACHE_DIRECTORY && nativeAttachmentProducerCount > 0) {
        clean = false;
        continue;
      }
      step = 'cache-directory-list';
      const directory = new Directory(Paths.cache, directoryName);
      if (!directory.exists) continue;
      for (const entry of directory.list()) {
        if (!isCurrent()) throw new AttachmentError('authorization', 'The secure session changed during temporary attachment cleanup.');
        found = true;
        if (activeAttachmentCacheURIs.has(entry.uri) || sharingFile(entry.uri)) {
          clean = false;
          continue;
        }
        step = 'cache-entry-delete';
        let deleting = false;
        try {
          if (entry.exists) {
            deleting = true;
            entry.delete();
          }
          if (entry.exists) throw new Error('temporary cache entry still exists');
          pendingCacheCleanupURIs.delete(entry.uri);
        } catch (error) {
          deletionFailed ||= deleting;
          recordFailure(error);
          pendingCacheCleanupURIs.set(entry.uri, entry instanceof Directory ? 'directory' : 'file');
          clean = false;
        }
      }
    }

    // Do not consume Android's one-shot result while an earlier known path is
    // still undeleted or while a native picker/manipulator owns its cache.
    if (pendingCacheCleanupURIs.size > 0 || nativeAttachmentProducerCount > 0) {
      return { clean: false, found, deletionFailed };
    }

    if (!consumeInterruptedCameraResult) {
      return {
        clean: clean && activeAttachmentCacheURIs.size === 0,
        found,
      };
    }
    step = 'pending-camera-result';
    const ImagePicker = await import('expo-image-picker');
    if (!isCurrent()) throw new AttachmentError('authorization', 'The secure session changed during temporary attachment cleanup.');
    const pending = await ImagePicker.getPendingResultAsync();
    if (!isCurrent()) throw new AttachmentError('authorization', 'The secure session changed during temporary attachment cleanup.');
    if (!pending || 'code' in pending || pending.canceled) {
      return {
        clean: clean && activeAttachmentCacheURIs.size === 0,
        found,
      };
    }
    for (const asset of pending.assets) {
      const uri = requiredString(asset.uri);
      if (!uri) return { clean: false, found: true };
      pendingCacheCleanupURIs.set(uri, 'file');
      found = true;
    }
    step = 'retained-cache-cleanup';
    for (const [uri, kind] of [...pendingCacheCleanupURIs]) {
      if (!isCurrent()) throw new AttachmentError('authorization', 'The secure session changed during temporary attachment cleanup.');
      try {
        await cleanupLocalURI(uri, isCurrent, kind);
      } catch (error) {
        if (error instanceof AttachmentError && error.code === 'authorization') throw error;
        // cleanupLocalURI already recorded the original native exception.
        deletionFailed ||= error instanceof AttachmentError && error.deletionFailed;
        // The URI remains in the module-level queue for the next active pass.
        clean = false;
      }
    }
    return {
      deletionFailed,
      clean: clean && pendingCacheCleanupURIs.size === 0 && activeAttachmentCacheURIs.size === 0,
      found,
    };
  } catch (error) {
    if (error instanceof AttachmentError && error.code === 'authorization') throw error;
    recordFailure(error);
    return { clean: false, found, deletionFailed };
  }
}

function attachmentCachePurgePass(
  isCurrent: () => boolean = () => true,
  consumeInterruptedCameraResult = false,
): Promise<AttachmentCachePurgeResult> {
  // Each caller keeps its own ownership guard. Reusing an older in-flight
  // promise would also reuse its account epoch and could let that pass clean a
  // newer session's files. The tail serializes deletion without coalescing the
  // guards.
  const pass = attachmentCachePurgeTail.then(
    () => purgeAttachmentCachePass(isCurrent, consumeInterruptedCameraResult),
    () => purgeAttachmentCachePass(isCurrent, consumeInterruptedCameraResult),
  );
  attachmentCachePurgeTail = pass.then(() => undefined, () => undefined);
  return pass;
}

export async function purgeAttachmentCache(
  isCurrent: () => boolean = () => true,
): Promise<boolean> {
  return (await attachmentCachePurgePass(isCurrent, true)).clean;
}

// What keeps the phone signed in: a file that is chosen and not sent, which only
// the person may give up, or work that ends by itself and has no Send or Discard.
function whatHoldsSignOut(): { unsentFile: boolean; fileBusy: boolean } {
  const unsentFile = [...activeAttachmentCacheURIs].some((uri) => !preparingAttachmentCacheURIs.has(uri));
  return { unsentFile, fileBusy: !unsentFile && (nativeAttachmentProducerCount > 0 || activeAttachmentCacheURIs.size > 0) };
}

export async function purgeAttachmentCacheForSignOut(
  isCurrent: () => boolean = () => true,
): Promise<void> {
  if (!isCurrent()) {
    throw new AttachmentError('authorization', 'The secure session changed before temporary attachment cleanup.');
  }
  // Stop unsent exports before task cleanup can yield to an SDK token lookup.
  // Keep these URIs for the sweep, along with any handoffs added during it.
  const stopped = discardShares();
  await releaseTaskAttachmentHandoffs(isCurrent);
  await releaseProtectedExports(isCurrent, stopped);
  if (!isCurrent()) throw new AttachmentError('authorization', 'The secure session changed during temporary attachment cleanup.');
  if (nativeAttachmentProducerCount > 0 || activeAttachmentCacheURIs.size > 0) {
    throw new AttachmentError(
      'cleanup',
      'An attachment operation is still active. Keep this session open and try again.',
      whatHoldsSignOut(),
    );
  }
  const result = await attachmentCachePurgePass(isCurrent, true);
  if (!isCurrent()) {
    throw new AttachmentError('authorization', 'The secure session changed during temporary attachment cleanup.');
  }
  if (!result.clean || nativeAttachmentProducerCount > 0 || activeAttachmentCacheURIs.size > 0) {
    throw new AttachmentError(
      'cleanup',
      'Temporary attachment cleanup could not be confirmed. Keep this session open and try again.',
      { ...whatHoldsSignOut(), deletionFailed: result.deletionFailed },
    );
  }
}

export async function purgeAttachmentCacheForSessionLoss(isCurrent: () => boolean): Promise<boolean> {
  await releaseTaskAttachmentHandoffs(isCurrent, 'session-loss');
  await releaseProtectedExports(isCurrent);
  if (!isCurrent()) return false;
  return purgeAttachmentCache(isCurrent);
}

export async function discardInterruptedCameraCapture(): Promise<boolean> {
  const result = await attachmentCachePurgePass(() => true, true);
  return result.found && result.clean;
}

function requireClient(): SupabaseClient {
  const client = getSupabaseClient();
  if (!client) throw new AttachmentError('authorization', 'The secure mobile backend is not configured.');
  return client;
}

async function requireCurrentSession(client: SupabaseClient, kind: AttachmentTarget['kind'], writer?: MobileSessionWriter, onRequest?: RecoveryRequestObserver): Promise<void> {
  const session = await duringSessionRead(onRequest, async () => writer?.session());
  onRequest?.('waiting');
  const { data, error } = writer
    ? await verifyCapturedMobileSession(session!)
    : await client.auth.getUser();
  onRequest?.(authRequestFailureKind(error) === 'no-answer' ? 'no-answer' : 'local');
  if (error && error.status !== 401 && error.status !== 403) {
    throw new AttachmentError('load', 'Your authorization could not be checked. Try again when connected.');
  }
  if (error || !data.user) {
    // The case page asks for its case then, and renews the sign-in when that is refused too.
    if (kind === 'case') accessDoubted();
    throw new AttachmentSignInError('authorization', 'Your authorization changed. Sign in again before working with attachments.');
  }
}

function attachmentFromRow(
  target: AttachmentTarget,
  value: unknown,
  expectedID?: string,
): AuthorizedAttachment {
  const row = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const id = requiredString(row.id);
  const targetID = requiredString(target.kind === 'case'
    ? row.case_id ?? row.caseId
    : row.task_id ?? row.taskId);
  const bucketID = requiredString(row.bucket_id ?? row.bucketId);
  const objectName = requiredString(row.object_name ?? row.objectName);
  const filename = requiredString(row.filename);
  const mimeType = requiredString(row.mime_type ?? row.mimeType).toLowerCase();
  const sizeBytes = Number(row.size_bytes ?? row.sizeBytes);
  const createdAt = requiredString(row.created_at ?? row.createdAt);
  if (!UUID_PATTERN.test(id) || (expectedID && id !== expectedID)
    || targetID !== target.id || bucketID !== expectedBucket(target)
    || !objectName || !createdAt || !ALLOWED_MIME_SET.has(mimeType)) {
    throw new AttachmentError('load', 'Attachment metadata did not match the authorized record.');
  }
  const validated = validateAttachmentCandidate({
    uri: 'file://metadata-only',
    filename,
    mimeType,
    sizeBytes,
  });
  return {
    id,
    targetID,
    bucketID: bucketID as AuthorizedAttachment['bucketID'],
    objectName,
    filename: validated.filename,
    mimeType: validated.mimeType,
    sizeBytes: validated.sizeBytes,
    createdAt,
    uploadedBy: requiredString(row.uploaded_by ?? row.uploadedBy) || undefined,
  };
}

function tableFor(target: AttachmentTarget): 'member_case_files' | 'chapter_task_files' {
  return target.kind === 'case' ? 'member_case_files' : 'chapter_task_files';
}

function targetColumn(target: AttachmentTarget): 'case_id' | 'task_id' {
  return target.kind === 'case' ? 'case_id' : 'task_id';
}

const ATTACHMENT_COLUMNS = 'id,case_id,task_id,bucket_id,object_name,filename,mime_type,size_bytes,created_at,uploaded_by';

export async function listAuthorizedAttachments(target: AttachmentTarget, exportRead?: { client: SupabaseClient; signal: AbortSignal }): Promise<AuthorizedAttachment[]> {
  const client = exportRead?.client ?? requireClient();
  if (!exportRead) await requireCurrentSession(client, target.kind);
  const columns = target.kind === 'case'
    ? ATTACHMENT_COLUMNS.replace('task_id,', '')
    : ATTACHMENT_COLUMNS.replace('case_id,', '');
  if (exportRead) {
    return (await exportAttachmentRows(exportRead, target, columns)).map((row) => attachmentFromRow(target, row));
  }
  const { data, error } = await client.from(tableFor(target))
    .select(columns)
    .eq(targetColumn(target), target.id)
    .order('created_at', { ascending: false })
    .order('id', { ascending: true });
  if (error) throw new AttachmentError('load', 'Attachments could not be refreshed through your current authorization.');
  return (data ?? []).map((row) => attachmentFromRow(target, row));
}

const EXPORT_ATTACHMENT_PAGE = 500;

// The API caps the rows of every reply, so an export reads keyset pages. Each
// page's exact count must be what the first count leaves, and a closing count
// must still equal the first, or a row came or went while the pages were read.
async function exportAttachmentRows(
  read: { client: SupabaseClient; signal: AbortSignal }, target: AttachmentTarget, columns: string,
): Promise<unknown[]> {
  const unverified = () => new AttachmentError('load', 'The full attachment list could not be verified.');
  const scoped = (selection: string, head: boolean) => read.client.from(tableFor(target))
    .select(selection, { count: 'exact', head })
    .eq(targetColumn(target), target.id);
  const rows: unknown[] = [];
  const seen = new Set<string>();
  let total: number | undefined;
  let after: { id: string; at: string } | undefined;
  do {
    if (read.signal.aborted) throw unverified();
    let query = scoped(columns, false);
    if (after) {
      const at = JSON.stringify(after.at);
      query = query.or(`created_at.lt.${at},and(created_at.eq.${at},id.gt.${JSON.stringify(after.id)})`);
    }
    const { data, error, count } = await query
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .limit(EXPORT_ATTACHMENT_PAGE)
      .abortSignal(read.signal);
    if (error) throw new AttachmentError('load', 'Attachments could not be refreshed through your current authorization.');
    if (!Array.isArray(data) || count === null || !Number.isSafeInteger(count) || count < 0
      || (total !== undefined && count !== total - rows.length)
      || data.length !== Math.min(EXPORT_ATTACHMENT_PAGE, count)) throw unverified();
    total ??= count;
    for (const row of data as unknown[]) {
      const { id, created_at: at } = (row && typeof row === 'object' ? row : {}) as { id?: unknown; created_at?: unknown };
      if (typeof id !== 'string' || typeof at !== 'string' || !id || !at || seen.has(id)) throw unverified();
      seen.add(id);
      after = { id, at };
      rows.push(row);
    }
  } while (rows.length < total);
  if (total > EXPORT_ATTACHMENT_PAGE) {
    if (read.signal.aborted) throw unverified();
    const { error, count } = await scoped('id', true).abortSignal(read.signal);
    if (error || count !== total) throw unverified();
  }
  return rows;
}

async function currentAttachment(client: SupabaseClient, target: AttachmentTarget, attachmentID: string, writer?: MobileSessionWriter): Promise<AuthorizedAttachment> {
  await requireCurrentSession(client, target.kind, writer);
  const columns = target.kind === 'case'
    ? ATTACHMENT_COLUMNS.replace('task_id,', '')
    : ATTACHMENT_COLUMNS.replace('case_id,', '');
  const { data, error } = await client.from(tableFor(target))
    .select(columns)
    .eq('id', attachmentID)
    .eq(targetColumn(target), target.id)
    .maybeSingle();
  if (error && !['42501', 'PGRST301', 'PGRST302', 'PGRST303'].includes(error.code)) {
    throw new AttachmentError('load', 'The attachment could not be refreshed securely. Try again.');
  }
  if (error || !data) {
    const Refused = signInRanOut(error) ? AttachmentSignInError : AttachmentError;
    throw new Refused('authorization', 'That attachment is no longer available through your current authorization.');
  }
  return attachmentFromRow(target, data);
}

function attachmentRegistrationWasRefused(status: number, code: string): boolean {
  // A 401 can come from the gateway without a PostgREST code. The SQL
  // refusals also establish rollback. A lost reply or 5xx can hide a commit.
  return status === 401
    || (status === 403 && code === '42501')
    || (status === 400 && code === '22023');
}

function attachmentRegistrationFailure(status: number, error: { code: string; message: string }): {
  code: 'upload' | 'authorization'; message: string;
} {
  if (status === 0) {
    return { code: 'upload', message: 'The connection was lost before the attachment could upload. Try again.' };
  }
  if (status === 401) {
    return { code: 'upload', message: 'Sign in again before uploading this attachment.' };
  }
  if (status === 429) {
    return { code: 'upload', message: 'Too many attachment upload requests. Wait a moment and try again.' };
  }
  if (status >= 500) {
    return { code: 'upload', message: 'The service couldn’t start the attachment upload. Try again in a moment.' };
  }
  if (isDemoPractice(error)) return { code: 'upload', message: PRACTICE_ONLY };
  if (status === 403 && error.code === '42501') {
    if (error.message === 'authentication required' || error.message === 'step-up required') {
      return { code: 'upload', message: 'Verify your sign-in before uploading this attachment.' };
    }
    return { code: 'authorization', message: 'Access to upload attachments was refused.' };
  }
  if (status === 400 && error.code === '22023') {
    switch (error.message) {
      case 'case unavailable':
      case 'task unavailable':
        return { code: 'authorization', message: 'This record is unavailable for attachments.' };
      case 'file name must be 1-160 characters without path separators':
        return { code: 'upload', message: 'Use a file name of 1 to 160 characters with no folders or control characters.' };
      case 'file must be between 1 byte and 10 MB':
        return { code: 'upload', message: 'Choose a file up to 10 MB that is not empty.' };
      case 'file type is not accepted':
        return { code: 'upload', message: 'The service did not accept this file type. Choose another file.' };
    }
  }
  return { code: 'upload', message: 'The attachment upload couldn’t start. Try again.' };
}

function uploadContract(target: AttachmentTarget, candidate: AttachmentCandidate, fileID: string) {
  return target.kind === 'case'
    ? {
      begin: 'begin_member_case_file_upload',
      confirm: 'confirm_member_case_file_upload',
      abort: 'abort_member_case_file_upload',
      args: { p_file_id: fileID, p_case_id: target.id, p_filename: candidate.filename, p_mime_type: candidate.mimeType, p_size_bytes: candidate.sizeBytes },
    }
    : {
      begin: 'begin_chapter_task_file_upload',
      confirm: 'confirm_chapter_task_file_upload',
      abort: 'abort_chapter_task_file_upload',
      args: { p_file_id: fileID, p_task_id: target.id, p_filename: candidate.filename, p_mime_type: candidate.mimeType, p_size_bytes: candidate.sizeBytes },
    };
}

function removalContract(target: AttachmentTarget, attachmentID: string, removalID: string) {
  return target.kind === 'case'
    ? {
      request: 'request_member_case_file_removal',
      args: { p_file_id: attachmentID, p_removal_id: removalID },
    }
    : {
      request: 'request_chapter_task_file_removal',
      args: { p_file_id: attachmentID, p_removal_id: removalID },
    };
}

function exactRemovalReceipt(value: unknown, attachmentID: string, removalID: string): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const receipt = value as Record<string, unknown>;
  return requiredString(receipt.id) === attachmentID
    && requiredString(receipt.removal_id ?? receipt.removalId) === removalID
    && (receipt.deleted === true || receipt.absent === true);
}

function requestedRemovalFromRow(
  target: AttachmentTarget,
  value: unknown,
  attachmentID: string,
  removalID: string,
): AuthorizedAttachment {
  const attachment = attachmentFromRow(target, value, attachmentID);
  const row = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const returnedRemovalID = requiredString(row.removal_id ?? row.removalId);
  const requestedAt = requiredString(row.removal_requested_at ?? row.removalRequestedAt);
  if (returnedRemovalID !== removalID || !requestedAt || !Number.isFinite(Date.parse(requestedAt))) {
    throw new AttachmentError('cleanup', 'The attachment removal checkpoint could not be verified.');
  }
  return attachment;
}

function responseConfirmedAt(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  return requiredString((value as Record<string, unknown>).confirmed_at
    ?? (value as Record<string, unknown>).confirmedAt);
}

// A local session check is not a network wait. Keep only a content-free
// observation when the RPC's outcome is reduced to an uncertain recovery.
async function recoveryRpc(writer: MobileSessionWriter | undefined, name: string, fileID: string, onRequest?: RecoveryRequestObserver) {
  const client = await duringSessionRead(onRequest, () => attachmentWriteClient(writer));
  onRequest?.('waiting');
  const result = await client.rpc(name, { p_file_id: fileID });
  onRequest?.(result.status === 0 ? 'no-answer' : 'local');
  return result;
}

// The case file endpoint refused a file. Only the case row says whether the case
// is still theirs, so the page asks it, before this becomes a word about the file.
function noteFileRefusal(error: unknown): void {
  if (error instanceof Error && 'notAuthorized' in error && error.notAuthorized === true) accessDoubted();
}

async function abortPendingUpload(
  client: SupabaseClient,
  abortRPC: string,
  fileID: string,
  writer?: MobileSessionWriter,
  onRequest?: RecoveryRequestObserver,
): Promise<'absent' | 'queued' | 'uncertain'> {
  try {
    // Pending rows are deliberately unreadable, and Supabase Storage DELETE
    // also requires SELECT. The authenticated client therefore commits only
    // an exact cleanup checkpoint; the service-role reconciler owns bytes.
    //
    // This is also the ONLY thing on the client that can tell "the row is gone"
    // from "your session is stale": the abort RPC is authorized by the caller's
    // own scope, so it answers about a row it will only ever touch if that row
    // is the caller's own pending upload. `absent` and `deleted` are exact
    // receipts; `queued` and every ambiguity stay unresolved on purpose.
    const aborted = await recoveryRpc(writer, abortRPC, fileID, onRequest);
    if (aborted.error) return 'uncertain';
    const answer = aborted.data && typeof aborted.data === 'object' && !Array.isArray(aborted.data)
      ? aborted.data as Record<string, unknown>
      : null;
    if (requiredString(answer?.id) !== fileID) return 'uncertain';
    if (answer?.deleted === true || answer?.absent === true) return 'absent';
    const cleanupRequestedAt = requiredString(answer?.cleanup_requested_at ?? answer?.cleanupRequestedAt);
    return answer?.cleanupQueued === true
      && Number.isFinite(Date.parse(cleanupRequestedAt))
      ? 'queued'
      : 'uncertain';
  } catch {
    return 'uncertain';
  }
}

export type AttachmentUploadReconciliation =
  | { status: 'confirmed'; attachment: AuthorizedAttachment }
  | { status: 'aborted' }
  | { status: 'rejected' }
  // The safety check refused the caller's session. Fail-closed exactly like
  // 'uncertain' — nothing is confirmed and nothing is aborted — but named
  // separately so the caller can prompt re-auth instead of retrying forever.
  | { status: 'reauth-required' }
  // The caller's own abort answered with a queued cleanup: the row is hidden
  // and the service reconciler owns its bytes. The abort requires a satisfied
  // MFA session, so this proves the session is fine; nothing was attached, and
  // no reauthentication could change the answer.
  | { status: 'cleanup-queued' }
  | { status: 'uncertain' };

// A refused file is rolled back through the pending-upload abort RPC, never
// through a client-side storage.remove(): the authenticated client only ever
// commits an exact checkpoint and the service reconciler owns the bytes (G5).
async function abortRefusedUpload(
  client: SupabaseClient,
  abortRPC: string,
  fileID: string,
  writer?: MobileSessionWriter,
  onRequest?: RecoveryRequestObserver,
): Promise<AttachmentUploadReconciliation> {
  try {
    const aborted = await recoveryRpc(writer, abortRPC, fileID, onRequest);
    if (aborted.error || !aborted.data || typeof aborted.data !== 'object' || Array.isArray(aborted.data)) {
      return { status: 'uncertain' };
    }
    const receipt = aborted.data as Record<string, unknown>;
    if (requiredString(receipt.id) !== fileID
      || (receipt.deleted !== true && receipt.absent !== true)) {
      return { status: 'uncertain' };
    }
    return { status: 'rejected' };
  } catch {
    return { status: 'uncertain' };
  }
}

export async function reconcileAuthorizedAttachmentUpload(
  target: AttachmentTarget,
  fileID: string,
  options: { writer?: MobileSessionWriter; onPhase?: (phase: AttachmentUploadPhase) => void; onRequest?: RecoveryRequestObserver } = {},
): Promise<AttachmentUploadReconciliation> {
  if (!UUID_PATTERN.test(fileID)) return { status: 'uncertain' };
  let client: SupabaseClient;
  try {
    client = await duringSessionRead(options.onRequest, () => attachmentWriteClient(options.writer));
    await requireCurrentSession(client, target.kind, options.writer, options.onRequest);
  } catch {
    return { status: 'uncertain' };
  }

  const confirmRPC = target.kind === 'case'
    ? 'confirm_member_case_file_upload'
    : 'confirm_chapter_task_file_upload';
  const abortRPC = target.kind === 'case'
    ? 'abort_member_case_file_upload'
    : 'abort_chapter_task_file_upload';

  // The interrupted attempt may never have been inspected. Confirming first
  // would make an unscanned upload visible, so the verdict is re-established
  // here — the server short-circuits on an already-current clean verdict.
  notifyPhase(options.onPhase, 'checking');
  try {
    await requestPrivateFileInspection(client, target.kind, fileID, { writer: options.writer, onRequest: options.onRequest });
  } catch (error) {
    if (error instanceof PrivateFileError
      && (error.code === 'not-authorized' || error.code === 'reauth-required')) {
      // Two very different things reach this branch, and the endpoint will not
      // say which: a stale MFA session, and a row that is simply gone. The
      // second one is real and routine — a rejected upload still has bytes, so
      // its abort answers `cleanupQueued`, and the service reconciler removes
      // the object and the row afterwards. Treating that as a session problem
      // left the member reauthenticating forever while share intake stayed
      // blocked, because the marker is deliberately retained for 'reauth'.
      //
      // The idempotent abort/status transition resolves it without guessing.
      // It requires a satisfied MFA session of its own, so a genuinely stale
      // session cannot answer it at all and lands on 'uncertain' — the marker
      // is kept, exactly as before. Only an EXACT absent/deleted receipt for
      // this file id clears it. A queued cleanup is the third, routine answer
      // (a refused upload whose bytes still await the service reconciler): the
      // abort itself proved the session, so it is never reported as reauth.
      const settled = await abortPendingUpload(client, abortRPC, fileID, options.writer, options.onRequest);
      if (settled === 'absent') return { status: 'aborted' };
      if (settled === 'queued') return { status: 'cleanup-queued' };
      return { status: 'reauth-required' };
    }
    if (!(error instanceof PrivateFileError) || error.code !== 'rejected') {
      return { status: 'uncertain' };
    }
    return abortRefusedUpload(client, abortRPC, fileID, options.writer, options.onRequest);
  }

  let confirmation: Awaited<ReturnType<SupabaseClient['rpc']>>;
  notifyPhase(options.onPhase, 'confirming');
  try {
    confirmation = await recoveryRpc(options.writer, confirmRPC, fileID, options.onRequest);
  } catch {
    return { status: 'uncertain' };
  }

  if (!confirmation.error) {
    try {
      const attachment = attachmentFromRow(target, confirmation.data, fileID);
      if (!responseConfirmedAt(confirmation.data)) return { status: 'uncertain' };
      return { status: 'confirmed', attachment };
    } catch {
      return { status: 'uncertain' };
    }
  }

  const status = Number((confirmation as { status?: unknown }).status);
  const code = requiredString((confirmation.error as { code?: unknown }).code);
  const message = requiredString(confirmation.error.message).toLowerCase();
  const definitivelyUnavailable = status === 400 && code === '22023'
    && (message.includes('uploaded file was not found') || message.includes('file unavailable'));
  if (!definitivelyUnavailable) return { status: 'uncertain' };

  try {
    const aborted = await recoveryRpc(options.writer, abortRPC, fileID, options.onRequest);
    if (aborted.error || !aborted.data || typeof aborted.data !== 'object' || Array.isArray(aborted.data)) {
      return { status: 'uncertain' };
    }
    const receipt = aborted.data as Record<string, unknown>;
    if (requiredString(receipt.id) !== fileID
      || (receipt.deleted !== true && receipt.absent !== true)) {
      return { status: 'uncertain' };
    }
    return { status: 'aborted' };
  } catch {
    return { status: 'uncertain' };
  }
}

export type AttachmentUploadPhase = 'uploading' | 'checking' | 'confirming';

function notifyPhase(
  onPhase: ((phase: AttachmentUploadPhase) => void) | undefined,
  phase: AttachmentUploadPhase,
): void {
  // A presentation listener must never be able to change the upload's outcome.
  try {
    onPhase?.(phase);
  } catch {
    // ignored on purpose
  }
}

export async function uploadAuthorizedAttachment(
  target: AttachmentTarget,
  candidate: AttachmentCandidate,
  options: {
    writer?: MobileSessionWriter;
    cleanupCandidate?: boolean;
    onPhase?: (phase: AttachmentUploadPhase) => void;
    onRequest?: RecoveryRequestObserver;
  } & ({ fileID?: string; newFileID?: never } | { fileID?: never; newFileID: string }) = {},
): Promise<AuthorizedAttachment> {
  const writeClient = () => duringSessionRead(options.onRequest, () => attachmentWriteClient(options.writer));
  // A sign-out may be waiting for this upload: it is told when the wait is for the server (#16989).
  const answered = async <T,>(request: () => PromiseLike<T>): Promise<T> => {
    options.onRequest?.('waiting');
    try { return await request(); } finally { options.onRequest?.('local'); }
  };
  let client: SupabaseClient | null = null;
  let fileID = '';
  let contract: ReturnType<typeof uploadContract> | null = null;
  let beginMayExist = false;
  let registrationFailure: string | undefined;
  let registered: AuthorizedAttachment | null = null;
  let confirmationAttempted = false;
  // Set only when the safety check answered with something other than an
  // explicit verdict. The upload is then owned by the durable reconciler: this
  // path must neither abort it nor confirm it.
  let inspectionUnresolved = false;
  try {
    try { client = await writeClient(); }
    catch (cause) {
      // The phone could not read or renew its sign-in (no connection, say). Nobody said no, so the picked file stays.
      if (cause instanceof WriterSessionChanged && !cause.confirmed) throw new AttachmentError('load', 'Your authorization could not be checked. Try again when connected.');
      throw new AttachmentError('authorization', 'Your authorization changed. Sign in again before working with attachments.');
    }
    const providedFileID = options.fileID ?? options.newFileID;
    if (providedFileID === undefined) {
      const Crypto = await import('expo-crypto');
      fileID = Crypto.randomUUID();
    } else {
      fileID = providedFileID;
    }
    if (!UUID_PATTERN.test(fileID)) {
      throw new AttachmentError('upload', 'The attachment upload could not be initialized securely. Try again.');
    }
    contract = uploadContract(target, candidate, fileID);
    await requireCurrentSession(client, target.kind, options.writer, options.onRequest);
    beginMayExist = true;
    const begin = contract, beginClient = await writeClient();
    const result = await answered(() => beginClient.rpc(begin.begin, begin.args));
    if (result.error) {
      // A fresh ID was generated here or reserved by the share pipeline.
      // An ID supplied for recovery may already have a pending row.
      if (options.fileID === undefined && attachmentRegistrationWasRefused(result.status, result.error.code)) {
        beginMayExist = false;
      }
      const failure = attachmentRegistrationFailure(result.status, result.error);
      registrationFailure = failure.message;
      const Refused = result.status === 401 ? AttachmentSignInError : AttachmentError;
      throw new Refused(failure.code, failure.message, { registrationFailure });
    }
    registered = attachmentFromRow(target, result.data, fileID);

    const { File } = await import('expo-file-system');
    const localFile = new File(candidate.uri);
    if (!localFile.exists || localFile.size !== candidate.sizeBytes) {
      throw new AttachmentError('validation', 'The selected file changed before upload. Choose it again.');
    }
    const bytes = await localFile.arrayBuffer();
    if (bytes.byteLength !== candidate.sizeBytes) {
      throw new AttachmentError('validation', 'The selected file changed before upload. Choose it again.');
    }
    notifyPhase(options.onPhase, 'uploading');
    const row = registered, storageClient = target.kind === 'case' ? null : await writeClient();
    const upload = await answered<{ error: unknown }>(() => storageClient
      ? storageClient.storage.from(row.bucketID).upload(row.objectName, bytes, { contentType: row.mimeType, upsert: false })
      : uploadSensitiveCaseFile(attachmentHttpClient(options.writer), fileID, { size: bytes.byteLength, arrayBuffer: async () => bytes }, mobileConfig.portalBaseUrl));
    if (upload.error) throw new AttachmentError('upload', 'The attachment was not uploaded. Nothing was saved; try again.');
    // Keep metadata pending until the app-owned local copy is gone. If local
    // cleanup fails, the exact Storage object can still be removed and the
    // pending row aborted without an ambiguous visible attachment.
    if (options.cleanupCandidate ?? true) await cleanupAttachmentCandidate(candidate);

    // The safety verdict sits strictly before confirmation. Once
    // confirmationAttempted is true nothing may abort (G5), so this is the last
    // moment at which a refusal can still be rolled back. Only an explicit clean
    // verdict for this exact file lets the confirm RPC run; the request carries
    // nothing but {kind, fileId}.
    notifyPhase(options.onPhase, 'checking');
    try {
      await requestPrivateFileInspection(client, target.kind, fileID, { writer: options.writer, onRequest: options.onRequest });
    } catch (inspectionError) {
      if (inspectionError instanceof PrivateFileError && inspectionError.code === 'rejected') {
        throw new AttachmentError(
          'upload',
          'This file was rejected by the safety check and was not attached.',
          { rejected: true },
        );
      }
      // The safety check refused this SESSION, not this file. Every retry —
      // including the durable reconciler's — fails identically until the member
      // verifies again, so it is surfaced distinctly instead of as a generic
      // interruption. The row is still left pending: neither aborted nor
      // confirmed, exactly like any other unresolved verdict.
      inspectionUnresolved = true;
      if (inspectionError instanceof PrivateFileError
        && (inspectionError.code === 'reauth-required' || inspectionError.code === 'not-authorized')) {
        throw new AttachmentError(
          'cleanup',
          'Verify it is you before this file can be checked. Nothing was attached yet.',
          { reauthRequired: true },
        );
      }
      throw new AttachmentError(
        'cleanup',
        'The upload may have completed, but confirmation was interrupted. Refresh this record before trying again.',
      );
    }

    // The verdict is in and the row is about to become visible. This is the
    // last stage the member waits through, and it is the one that can only be
    // recovered by the idempotent confirm RPC, so it is named.
    notifyPhase(options.onPhase, 'confirming');
    confirmationAttempted = true;
    let confirmation: Awaited<ReturnType<SupabaseClient['rpc']>> | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const confirm = contract.confirm, confirmClient = await writeClient();
      confirmation = await answered(() => confirmClient.rpc(confirm, { p_file_id: fileID }));
      if (!confirmation.error) break;
    }
    if (!confirmation || confirmation.error) {
      throw new AttachmentError(
        'cleanup',
        'The upload may have completed, but confirmation was interrupted. Refresh this record before trying again.',
      );
    }
    const confirmed = attachmentFromRow(target, confirmation.data, fileID);
    if (!responseConfirmedAt(confirmation.data)) {
      throw new AttachmentError(
        'cleanup',
        'The upload may have completed, but confirmation was interrupted. Refresh this record before trying again.',
      );
    }
    return confirmed;
  } catch (error) {
    noteFileRefusal(error);
    // Once confirmation has been attempted its response is ambiguous: the
    // database may already have made the attachment visible. Never delete in
    // that state. The idempotent confirm RPC and the durable reconciler are
    // the recovery paths.
    const abortState = !beginMayExist
      ? 'absent'
      : confirmationAttempted || inspectionUnresolved || !client || !contract
        ? 'uncertain'
        : await abortPendingUpload(client, contract.abort, fileID, options.writer, options.onRequest);
    // A queued checkpoint is safely hidden and service-owned, but its final
    // absence is not yet proven. Keep crash-recovery callers blocked until a
    // later exact abort receipt confirms the row and byte are gone.
    const remoteCleanupConfirmed = abortState === 'absent';
    let localCleanupConfirmed = true;
    if (options.cleanupCandidate ?? true) {
      try {
        await cleanupAttachmentCandidate(candidate);
      } catch {
        localCleanupConfirmed = false;
      }
    }
    if (abortState === 'queued' && localCleanupConfirmed
      && error instanceof AttachmentError && error.rejected) {
      // Preserve the known verdict without claiming byte deletion. The cleanup
      // code keeps durable share recovery blocked until an exact absent receipt.
      throw new AttachmentError(
        'cleanup',
        'This file was rejected by the safety check and was not attached. Its temporary upload is queued for cleanup.',
        { rejected: true },
      );
    }
    if (!remoteCleanupConfirmed || !localCleanupConfirmed) {
      // An unresolved safety verdict is not a failed cleanup: the row is
      // deliberately left pending for the reconciler, and saying so keeps the
      // member from being told bytes may have leaked.
      if (inspectionUnresolved && localCleanupConfirmed && error instanceof AttachmentError) {
        throw new AttachmentError(error.code, error.message, {
          reauthRequired: error.reauthRequired, pendingUploadID: fileID,
        });
      }
      throw new AttachmentError(
        'cleanup',
        'The upload did not complete and cleanup could not be confirmed. Refresh this record before trying again.',
        {
          pendingUploadID: remoteCleanupConfirmed ? undefined : fileID,
          registrationFailure,
        },
      );
    }
    if (error instanceof AttachmentError) throw error;
    throw new AttachmentError('upload', 'The attachment was not uploaded. Nothing was saved; try again.');
  }
}

// Ledger 1215 (#12737): the removal says whether the server archived
// the file. Task files are always archived (#11212); a case file is archived
// only by a database with 20261206094920, whose receipt carries archived: true.
// The tombstone path of an older database deletes it.
export async function removeAuthorizedAttachment(target: AttachmentTarget, attachmentID: string, writer?: MobileSessionWriter): Promise<{ archived: boolean }> {
  const client = await attachmentWriteClient(writer);
  const fresh = await currentAttachment(client, target, attachmentID, writer);

  let removalID = '';
  try {
    const Crypto = await import('expo-crypto');
    removalID = Crypto.randomUUID();
  } catch {
    throw new AttachmentError('remove', 'The attachment removal could not be initialized securely. Try again.');
  }
  if (!UUID_PATTERN.test(removalID)) {
    throw new AttachmentError('remove', 'The attachment removal could not be initialized securely. Try again.');
  }
  const contract = removalContract(target, fresh.id, removalID);

  // The same caller-minted key makes a lost request response replay-safe. The
  // tombstone immediately hides both row and bytes; only the bounded trusted
  // reconciler performs physical Storage deletion and metadata retirement.
  let requested: AuthorizedAttachment | null = null;
  for (let attempt = 0; attempt < 2 && !requested; attempt += 1) {
    try {
      const result = await (await attachmentWriteClient(writer)).rpc(contract.request, contract.args);
      const reply: unknown = result.data;
      if (!result.error && exactRemovalReceipt(reply, fresh.id, removalID)) {
        return { archived: target.kind === 'task' || (reply as { archived?: unknown }).archived === true };
      }
      if (!result.error) requested = requestedRemovalFromRow(target, reply, fresh.id, removalID);
    } catch {
      // The response may have been lost after the tombstone committed. Replay
      // once under the same operation ID before declaring cleanup uncertain.
    }
  }
  if (!requested
    || requested.bucketID !== fresh.bucketID
    || requested.objectName !== fresh.objectName) {
    throw new AttachmentError(
      'cleanup',
      'Attachment removal may still be pending. Refresh the record before trying again.',
    );
  }
  return { archived: target.kind === 'task' };
}

// No signed URL is minted for these buckets, by design: a signed URL is decided
// once and honoured until it expires, which is exactly what a later quarantine
// has to be able to revoke. The bytes are read with the member's own token so
// Storage re-evaluates the restrictive quarantine policy on every request.
export async function readAuthorizedCaseAttachmentBytes(fileID: string, writer?: MobileSessionWriter, signal?: AbortSignal,
  exportGuard?: { maxBytes: number; assertCurrent: () => void }): Promise<ArrayBuffer> {
  const nativeTransport: { fetch: typeof globalThis.fetch } = await import('expo/fetch');
  const reading: Promise<ArrayBuffer> = downloadSensitiveCaseBytes(attachmentHttpClient(writer), fileID, mobileConfig.portalBaseUrl,
    (input, init) => {
      exportGuard?.assertCurrent();
      if (signal?.aborted) throw new Error('The attachment read was cancelled.');
      return nativeTransport.fetch(input, signal ? { ...init, signal } : init);
    }, undefined, { maxBytes: exportGuard?.maxBytes, recheckSession: Boolean(exportGuard) });
  // One place for both readers, the opening of a file and the packet of the whole case.
  return reading.catch((error: unknown) => { noteFileRefusal(error); throw error; });
}

export async function openAuthorizedAttachment(target: AttachmentTarget, attachmentID: string, writer: MobileSessionWriter | undefined, chooserTitle: string, own = false): Promise<void> {
  const present = captureShare();
  const client = await attachmentWriteClient(writer);
  const fresh = await currentAttachment(client, target, attachmentID, writer);

  let downloadedURI: string | null = null;
  try {
    const Sharing = await import('expo-sharing');
    if (!(await Sharing.isAvailableAsync())) {
      throw new AttachmentError('open', 'No secure file viewer is available on this device.');
    }
    const destination = await createOpaqueAttachmentCacheFile(fresh.filename, present.signal);
    downloadedURI = destination.uri;
    if (target.kind === 'case') {
      // Somebody else's case: the member's access history gets its entry first,
      // and without it nothing is fetched. One's own case (`own`) needs none.
      if (!own) await recordMemberFileOpening(client, 'case_file', fresh.id);
      const bytes = await readAuthorizedCaseAttachmentBytes(fresh.id, writer, present.signal);
      const { File } = await import('expo-file-system');
      assertStillOpening(present.signal);
      new File(destination.uri).write(new Uint8Array(bytes));
    } else {
      await downloadPrivateObjectToFile(client, { bucketID: fresh.bucketID, objectName: fresh.objectName }, destination.uri, writer, present.signal);
    }
    await present(() => Sharing.shareAsync(destination.uri, {
      // Android prints this on its file chooser, so the screen passes its own words (#15549).
      dialogTitle: chooserTitle,
      mimeType: fresh.mimeType,
    }), async () => {
      const ownership = writer ? await writer.check() : 'changed';
      if (ownership === 'changed') throw new AttachmentError('authorization', 'Your authorization changed.');
      if (ownership === 'unavailable') throw new AttachmentError('open', 'The attachment could not be opened securely. Try again.');
      return true;
    }, destination.uri);
  } catch (error) {
    if (error instanceof AttachmentError) throw error;
    if (error instanceof MemberFileOpeningError) {
      if (error.reason === 'unionless') throw new AttachmentError('open', FILE_OPENING_UNIONLESS);
      throw error.reason === 'refused'
        ? new AttachmentError('open', FILE_OPENING_REFUSED)
        : new AttachmentError('open', FILE_OPENING_UNRECORDED, { openAgain: true });
    }
    // A refusal from Storage for an otherwise authorized member is the
    // quarantine policy answering: the clean verdict expired or was superseded.
    // One fresh inspection can recover it, so say so instead of "try again".
    if (error instanceof Error && 'staleVerdict' in error && error.staleVerdict === true) {
      throw new AttachmentError(
        'open',
        'This file needs a fresh safety check before it can be opened.',
        { recheckable: true },
      );
    }
    throw new AttachmentError('open', 'The attachment could not be opened securely. Try again.');
  } finally {
    if (downloadedURI) await cleanupLocalURI(downloadedURI);
  }
}

/**
 * Re-establish a lapsed safety verdict for an already-confirmed attachment.
 *
 * Nothing about the object is named by the caller: the file id is re-read
 * through the member's own authorization and only {kind, fileId} is sent.
 */
export async function recheckAuthorizedAttachment(
  target: AttachmentTarget,
  attachmentID: string,
  writer?: MobileSessionWriter,
): Promise<void> {
  const client = await attachmentWriteClient(writer);
  const fresh = await currentAttachment(client, target, attachmentID, writer);
  try {
    await requestPrivateFileInspection(client, target.kind, fresh.id, { writer, retryUnavailable: false });
  } catch (error) {
    if (error instanceof PrivateFileError && error.code === 'rejected') {
      throw new AttachmentError(
        'open',
        'This file was rejected by the safety check and cannot be opened.',
        { rejected: true },
      );
    }
    // Not a verdict, so the member may try once more.
    throw new AttachmentError(
      'open',
      'The safety check could not be completed. Try again.',
      { recheckable: true },
    );
  }
}
