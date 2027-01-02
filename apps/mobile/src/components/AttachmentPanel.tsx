import { loadTaskFileArchive, restoreTaskFile, type ArchivedTaskFile } from '../services/taskArchive';
import { canWriteAssignedStewardCaseFiles, loadCaseFileArchive, restoreCaseFile } from '../services/caseFileArchive';
import { taskEditFailure } from '../services/taskEditing';
import { useApp } from '../state/AppProvider';
import { captureSessionWriter } from '../services/supabase';
import { accessDoubted } from '../lib/accessDoubt';
import { useNativeUi } from '../lib/useNativeUi';
import { useNativeGroupClock } from '../lib/useNativeGroupClock';
import { withReadDeadline } from '../lib/readDeadline';
import { nativeCatalogLabel, type NativeUiKey } from '../lib/nativeUiCopy';
import { useBusinessOperation } from '../lib/useBusinessWriter';
import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Image, Linking, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './Text';

import type { TaskAttachmentFailure, TaskAttachmentProducerPhase } from '../lib/taskDocumentHandoff';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { DEMO_ATTACHMENT_PRACTICE } from '../lib/demoAttachmentPractice';
import {
  ATTACHMENT_UPLOAD_FAILED_MESSAGE,
  discardedMessage,
  preparePhaseMessage,
  releasedMessage,
  runAttachmentSelection,
  selectionFeedback,
  uploadStageMessage,
  uploadStartingMessage,
  uploadedMessage,
  type AttachmentPickKind,
} from '../lib/attachmentPickLifecycle';
import {
  ATTACHMENT_FILENAME_LIMIT,
  ATTACHMENT_LIMIT_NOTICE,
  STAGED_CLEANUP_PENDING_MESSAGE,
  STAGED_CONVERTED_NOTE,
  STAGED_DOCUMENT_PREVIEW_NOTE,
  STAGED_TEXT_PREVIEW_TRUNCATED_NOTE,
  STAGED_TEXT_PREVIEW_UNAVAILABLE_NOTE,
  formatAttachmentBytes,
  splitStagedFilename,
  stagedFilename,
  stagedNameProblem,
  stagedPreviewKind,
  stagedSummary,
  type StagedTextPreview,
} from '../lib/attachmentStaging';
import {
  AttachmentError,
  AttachmentSelectionLifecycle,
  captureAuthorizedScan,
  cleanupAttachmentCandidate,
  copyStagedAttachmentCandidate,
  listAuthorizedAttachments,
  openAuthorizedAttachment,
  pickAuthorizedDocument,
  readStagedTextPreview,
  reconcileAuthorizedAttachmentUpload,
  recheckAuthorizedAttachment,
  removeAuthorizedAttachment,
  uploadAuthorizedAttachment,
  type AttachmentCandidate,
  type AttachmentTarget,
  type AttachmentUploadPhase,
  type AuthorizedAttachment,
} from '../services/attachments';
import { haptics } from '../services/haptics';
import { recordLifecycleEvent } from '../services/lifecycleDiagnostics';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { Body, Button, ButtonRow, Card, Heading, StateMessage } from './ui';

import { typeface } from '../theme/typeface';
/**
 * A file the member has chosen and can still see, name, and change their mind
 * about. Its bytes sit in the app-private attachment cache under an opaque
 * name; nothing has been sent anywhere yet.
 */
export type StagedSelection = {
  /** The record this file was chosen for. A different record never inherits it. */
  targetKey: string;
  kind: AttachmentPickKind;
  candidate: AttachmentCandidate;
  /** The file's actual extension, preserved verbatim through a rename. */
  extension: string;
  /** True when the producer re-encoded the bytes on this device. */
  converted: boolean;
  preview: StagedTextPreview | null;
  pendingUploadID?: string;
};

/** A staged file and the name typed for it, as a route-level owner keeps them (#13716). */
export type HeldStagedSelection = { selection: StagedSelection; stem: string };

export type DocumentPickerHandoff = {
  picking: boolean;
  kind?: AttachmentPickKind;
  scan?(): void;
  producerPhase?: TaskAttachmentProducerPhase | null;
  failure?: TaskAttachmentFailure | null;
  candidate: AttachmentCandidate | null;
  converted: boolean;
  choose(): void;
  take(candidate: AttachmentCandidate): boolean;
  discard(): void;
  /**
   * #13716: a route-level owner that keeps a staged file and its typed
   * name while this panel goes away for a session check. It answers false (and
   * the panel releases the file, as before) unless the same person's access to
   * this record is confirmed or being checked; it releases the file itself on
   * a real denial, a change of person, organization, chapter or role set,
   * leaving the route, or closing the attachments.
   */
  holdStaged?(held: HeldStagedSelection): boolean;
  /** Takes a held file back, once, when this record is authorized again. */
  restoreStaged?(): HeldStagedSelection | null;
  /** The owner holds a file for this record that may be taken back now. */
  heldStaged?: boolean;
};

export type AttachmentChoice = Pick<AuthorizedAttachment, 'id' | 'filename'>;
type AttachmentPanelProps = {
  target: AttachmentTarget;
  canWrite: boolean;
  ownCaseUploadsOnly?: boolean;
  /** The reader's own case: opening its files needs no entry in anybody's access history (#15959). */
  ownCase?: boolean;
  documentHandoff?: DocumentPickerHandoff;
  /** Called once after this panel attaches or removes a file (#9120). */
  onChanged?: () => void;
  onDocuments?: (documents: AttachmentChoice[] | null) => void;
};

export function AttachmentPanel(props: AttachmentPanelProps) {
  const { session, sharedDemoVisit } = useApp();
  const writeScope = props.ownCaseUploadsOnly ? 'own' : 'record';
  return <OwnedAttachmentPanel key={`${session?.user.id ?? 'signed-out'}:${sharedDemoVisit?.key ?? 'ordinary'}:${props.target.kind}:${props.target.id}:${writeScope}`} practice={Boolean(sharedDemoVisit)} {...props} />;
}

function OwnedAttachmentPanel(props: AttachmentPanelProps & { practice: boolean }) {
  const { target, ownCaseUploadsOnly = false, ownCase = false, documentHandoff, onChanged, practice } = props;
  const eligibleToWrite = props.canWrite;
  const { session } = useApp();
  const { t, language, catalogLabel } = useNativeUi();
  const [writeAccess, setWriteAccess] = useState<'loading' | 'allowed' | 'denied' | 'failed'>('loading');
  const [writeAccessRetry, setWriteAccessRetry] = useState(0);
  const writeSession = useRef(session);
  writeSession.current = session;
  const needsWriteAccess = eligibleToWrite && ownCaseUploadsOnly && !practice;
  useEffect(() => {
    if (!needsWriteAccess) return;
    let current = true;
    void withReadDeadline(canWriteAssignedStewardCaseFiles(captureSessionWriter(writeSession.current), target.id))
      .then((allowed) => { if (current) setWriteAccess(allowed ? 'allowed' : 'denied'); })
      .catch(() => { if (current) setWriteAccess('failed'); });
    return () => { current = false; };
  }, [needsWriteAccess, writeAccessRetry, target.id]);
  const canWrite = eligibleToWrite && (!needsWriteAccess || writeAccess === 'allowed');
  const canArchive = canWrite && (!ownCaseUploadsOnly || !practice);
  const currentUserID = session?.user.id;
  const canRemoveFile = (row: AuthorizedAttachment) => canArchive
    && (!ownCaseUploadsOnly || Boolean(currentUserID && row.uploadedBy === currentUserID));
  const theme = useTheme();
  const speak = useAccessibilityAnnouncementQueue(`attachment:${target.kind}:${target.id}`);
  // #15531: this panel's words arrive as plain English sentences from the
  // attachment service and its message constants. They are looked up here and
  // where they are drawn; words already in Spanish pass through unchanged.
  // The language is read from a ref, so a language change never repeats a
  // failure that was already reported.
  const spokenLanguage = useRef(language);
  spokenLanguage.current = language;
  const queueAnnouncement = useCallback((message: string) => speak(nativeCatalogLabel(spokenLanguage.current, message)), [speak]);
  const mounted = useRef(true);
  const selectionLifecycleRef = useRef<AttachmentSelectionLifecycle | null>(null);
  if (!selectionLifecycleRef.current) selectionLifecycleRef.current = new AttachmentSelectionLifecycle();
  const selectionLifecycle = selectionLifecycleRef.current;
  selectionLifecycle.updateTarget(target);
  const targetKey = `${target.kind}:${target.id}`;
  const [attachments, setAttachments] = useState<AuthorizedAttachment[] | null>(null);
  const { formatMoment } = useNativeGroupClock(!practice && Boolean(attachments?.length));
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archivedFiles, setArchivedFiles] = useState<ArchivedTaskFile[] | null>(null);
  const [archiveCursor, setArchiveCursor] = useState<ArchivedTaskFile | null>(null);
  const [archiveError, setArchiveError] = useState(false);
  // Ledger 1215 (#12737): a case file is archived only by a database
  // with 20261206094920; an older one still deletes it. Until the server shows
  // the archive (a read of the case's archived files, or a removal that
  // answered archived), a case file keeps the removal wording, never a promise
  // that it can be restored. Task files are always archived (#11212).
  const [caseArchiveShown, setCaseArchiveShown] = useState(false);
  const archiveWording = target.kind === 'task' || caseArchiveShown || (ownCaseUploadsOnly && canArchive);
  const [busy, setBusy] = useState<'pick' | 'camera' | 'upload' | 'discard' | `check:${string}` | string | null>(null);
  const [runOperation] = useBusinessOperation<string | null>(setBusy, null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const listGeneration = useRef(0);
  // The sign-in with which the case's list could not be read. Once it is renewed the list is read again (#16929).
  const [unreadWith, setUnreadWith] = useState<string | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const { onDocuments } = props;
  useEffect(() => {
    if (!onDocuments) return;
    onDocuments(needsRefresh || !attachments ? null : attachments.map(({ id, filename }) => ({ id, filename })));
    return () => onDocuments(null);
  }, [attachments, needsRefresh, onDocuments]);
  const acceptedRemovals = useRef(new Set<string>());
  const acceptedSelections = useRef(new WeakSet<StagedSelection>());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // A distinct in-progress line shown from the moment a selection resolves
  // until the upload settles. Without it the empty-list copy stays on screen
  // through the whole upload, which is exactly the silent surface the G6 drill
  // captured (BUG-UG-MOBILE-ATTACHMENT-UPLOAD-SILENT-FAILURE-20260905).
  const [progress, setProgress] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  // A permanent refusal of these exact bytes: no retry is offered, because
  // repeating the same upload can only reach the same verdict.
  const [rejected, setRejected] = useState(false);
  // The opposite: a verdict that lapsed. One re-check can recover it, and the
  // attachment it applies to is remembered so exactly one inspection is issued.
  const [staleAttachmentID, setStaleAttachmentID] = useState<string | null>(null);
  const [openAgainID, setOpenAgainID] = useState<string | null>(null);
  const [cameraCanAskAgain, setCameraCanAskAgain] = useState(true);
  // The staged file, its member-edited name stem, and why that stem cannot be
  // used yet. The ref carries the same selection for the cleanup paths that run
  // after this component can no longer set state.
  const [staged, setStaged] = useState<StagedSelection | null>(null);
  const [stagedStem, setStagedStem] = useState('');
  const [nameProblem, setNameProblem] = useState<string | null>(null);
  const stagedRef = useRef<StagedSelection | null>(null);
  // The latest owner, typed name and operation, for the cleanup paths below
  // that hand a staged file to the owner instead of releasing it.
  const handoffRef = useRef<DocumentPickerHandoff | undefined>(documentHandoff);
  if (documentHandoff) handoffRef.current = documentHandoff;
  const stemRef = useRef('');
  stemRef.current = stagedStem;
  // A selection belongs to the record it was chosen for. Deriving it keeps a
  // target change from ever rendering a name whose bytes are already released.
  const activeStaged = canWrite && staged && staged.targetKey === targetKey ? staged : null;

  function isCurrentRequest(token: number) {
    return mounted.current && selectionLifecycle.capture() === token;
  }

  function beginAction() {
    setError(null);
    setNotice(null);
    setProgress(null);
    setChecking(false);
    setRejected(false);
    setStaleAttachmentID(null);
    setOpenAgainID(null);
  }

  // `attachmentID`: it was about that file on the list, not about the one waiting to be sent.
  function reportFailure(nextError: unknown, fallback: string, attachmentID?: string) {
    // The case page renews a sign-in that ran out, so the file, its name and the list wait for the next press (#16929).
    const ranOut = target.kind === 'case' && nextError instanceof AttachmentError && 'signInRanOut' in nextError;
    if (!ranOut) clearIfAuthorizationChanged(nextError, attachmentID === undefined);
    const errorMessage = ranOut ? 'Your session expired. Try again.' : safeAttachmentMessage(nextError, fallback);
    const registrationFailure = nextError instanceof AttachmentError && !ranOut ? nextError.registrationFailure : undefined;
    const message = registrationFailure && registrationFailure !== errorMessage
      ? `${catalogLabel(registrationFailure)} ${catalogLabel(errorMessage)}`
      : catalogLabel(errorMessage);
    if (mounted.current) {
      setError(message);
      if (nextError instanceof AttachmentError) {
        setRejected(nextError.rejected);
        setStaleAttachmentID(nextError.recheckable && attachmentID ? attachmentID : null);
        setOpenAgainID(nextError.openAgain && attachmentID ? attachmentID : null);
      }
    }
    // Announcements stay generic: no filename, no object name, no scanner
    // detail ever reaches the accessibility channel.
    queueAnnouncement(message);
    void haptics.warning();
  }

  function uploadPhase(phase: AttachmentUploadPhase) {
    if (!mounted.current) return;
    setChecking(phase === 'checking');
    // The safety check keeps its own dedicated line below, so the stage line
    // never repeats it.
    setProgress(phase === 'checking' ? null : uploadStageMessage(phase, staged?.kind ?? 'document'));
  }

  /**
   * Delete a staged file's bytes from the app-private cache.
   *
   * The service keeps an unverified path queued for its next foreground pass,
   * so a false return means "not yet proven gone", not "lost". The ref is
   * cleared first: a double release is harmless, an unreleased one is not.
   */
  async function releaseStagedSelection(selection: StagedSelection): Promise<boolean> {
    if (stagedRef.current === selection) stagedRef.current = null;
    try {
      await cleanupAttachmentCandidate(selection.candidate);
      return true;
    } catch (error) {
      recordLifecycleEvent({
        scope: 'attachment-cache',
        step: 'cache-purge-failed',
        outcome: 'retained-cache-cleanup',
        error,
      });
      return false;
    }
  }

  function applyStagedSelection(selection: StagedSelection) {
    stagedRef.current = selection;
    setStaged(selection);
    setStagedStem(splitStagedFilename(selection.candidate.filename).stem);
    setNameProblem(null);
  }

  function forgetStagedSelection() {
    setStaged(null);
    setStagedStem('');
    setNameProblem(null);
  }

  // Hands a staged file to the route-level owner (#13716) rather than
  // releasing it. Never during an upload (its own outcome settles the bytes),
  // never one already accepted, never another record's.
  function holdStagedSelection(selection: StagedSelection): boolean {
    const owner = handoffRef.current;
    if (!owner?.holdStaged || busyRef.current === 'upload' || acceptedSelections.current.has(selection) || selection.targetKey !== targetKey) return false;
    return owner.holdStaged({ selection, stem: stemRef.current });
  }
  // Read through a ref by the effects below, so they keep their dependencies.
  const holdRef = useRef(holdStagedSelection);
  holdRef.current = holdStagedSelection;

  // A SAF selection that ends back on the empty-list copy leaves no trace of
  // where it stopped: a remount, a discarded disposition, or a cancelled
  // picker all look identical in a hierarchy dump. Record the lifecycle so the
  // next drill can locate the exit point. Only generation counters, busy
  // states, and enumerated dispositions are recorded — never the filename, the
  // content URI, the preview, or the picker payload. Groundwork for
  // BUG-UG-MOBILE-ATTACHMENT-UPLOAD-SILENT-FAILURE-20260905; the rendering
  // this panel already does is unchanged.
  useEffect(() => {
    mounted.current = true;
    recordLifecycleEvent({ scope: 'attachment-selection', step: 'panel-mounted' });
    return () => {
      mounted.current = false;
      selectionLifecycle.invalidate();
      recordLifecycleEvent({ scope: 'attachment-selection', step: 'panel-unmounted' });
    };
  }, []);

  // One quiet read per case shows whether the server keeps removed files. It
  // reads the session through a ref, so a refreshed session object does not
  // restart it. A failed read is tried again after the next successful list
  // read (ledger 1228), so a moment offline does not hide Archived files
  // until the panel is reopened.
  const archiveProbeSession = useRef(session);
  archiveProbeSession.current = session;
  const caseArchiveProbe = useRef<{ key: string; state: 'reading' | 'shown' | 'failed' } | null>(null);
  const [archiveProbeRetry, setArchiveProbeRetry] = useState(0);
  useEffect(() => {
    const key = `${target.kind}:${target.id}:${canWrite}`;
    if (caseArchiveProbe.current?.key !== key) {
      caseArchiveProbe.current = null;
      setCaseArchiveShown(false);
    }
    if (target.kind !== 'case' || !canWrite || ownCaseUploadsOnly) return;
    if (caseArchiveProbe.current && caseArchiveProbe.current.state !== 'failed') return;
    // A read already in flight for this key is kept, and its answer still
    // counts after an effect re-run (React's development replay included); a
    // read for a key that has since changed is ignored.
    const probe: { key: string; state: 'reading' | 'shown' | 'failed' } = { key, state: 'reading' };
    caseArchiveProbe.current = probe;
    void (async () => {
      try {
        await loadCaseFileArchive(captureSessionWriter(archiveProbeSession.current), target.id, null);
        if (caseArchiveProbe.current !== probe || !mounted.current) return;
        probe.state = 'shown';
        setCaseArchiveShown(true);
      } catch {
        // Not shown yet: the removal wording stays until a later read succeeds.
        // A removal that answered archived meanwhile has already shown it.
        if (probe.state === 'reading') probe.state = 'failed';
      }
    })();
  }, [target.kind, target.id, canWrite, ownCaseUploadsOnly, archiveProbeRetry]);

  // Unmount and a target change end the same way: the staged bytes belong to
  // the record they were chosen for, so the private cache is cleaned before the
  // panel can show a different record. A late picker result is already covered
  // by the generation guard, which discards and cleans it instead of staging it.
  useEffect(() => {
    forgetStagedSelection();
    setNotice(null);
    setProgress(null);
    setChecking(false);
    setRejected(false);
    return () => {
      const selection = stagedRef.current;
      stagedRef.current = null;
      if (!selection) return;
      if (holdRef.current(selection)) return;
      recordLifecycleEvent({
        scope: 'attachment-selection',
        step: 'consume',
        outcome: 'discarded',
        detail: { generation: selectionLifecycle.capture(), mounted: mounted.current },
      });
      void cleanupAttachmentCandidate(selection.candidate).catch((error: unknown) => {
        recordLifecycleEvent({
          scope: 'attachment-cache',
          step: 'cache-purge-failed',
          outcome: 'retained-cache-cleanup',
          error,
        });
      });
    };
  }, [targetKey]);

  useEffect(() => {
    if (canWrite) return;
    selectionLifecycle.invalidate();
    const selection = stagedRef.current;
    if (selection && holdRef.current(selection)) stagedRef.current = null;
    else if (selection) void releaseStagedSelection(selection);
    forgetStagedSelection();
    setProgress(null);
    setChecking(false);
  }, [canWrite]);

  const loadAttachments = useCallback(async (writer: ReturnType<typeof captureSessionWriter>) => {
    const generation = ++listGeneration.current;
    const current = () => mounted.current && generation === listGeneration.current;
    const readWith = writeSession.current?.access_token ?? null;
    setUnreadWith(null);
    try {
      if (await writer.check() !== 'current') throw new AttachmentError('load', 'Attachments could not be refreshed.');
      if (!current()) return;
      const rows = await listAuthorizedAttachments(target);
      const proof = await writer.check();
      if (!current()) return;
      if (proof !== 'current') throw new AttachmentError('load', 'Attachments could not be refreshed.');
      setAttachments(rows.filter(row => !acceptedRemovals.current.has(row.id)));
      setNeedsRefresh(false);
      setError(null);
      if (caseArchiveProbe.current?.state === 'failed') setArchiveProbeRetry(turn => turn + 1);
    } catch (nextError) {
      if (current()) {
        documentHandoff?.discard();
        setNeedsRefresh(true);
        setUnreadWith(target.kind === 'case' ? readWith : null);
        setError(safeAttachmentMessage(nextError, 'Attachments could not be refreshed.'));
      }
    }
  }, [target.id, target.kind]);
  // An empty list proves nothing: it is also what a person sees who may no longer open the record.
  const refreshAsked = () => { accessDoubted(); void refresh(); };
  const refresh = useCallback(async () => {
    await runOperation('refresh', async () => loadAttachments(captureSessionWriter(session)));
  }, [loadAttachments, runOperation, session]);
  useEffect(() => {
    void refresh();
    return () => { listGeneration.current += 1; };
  }, [target.id, target.kind]);

  const signedInWith = session?.access_token;
  useEffect(() => {
    if (unreadWith && signedInWith && signedInWith !== unreadWith && !busy) void refresh();
  }, [unreadWith, signedInWith, busy, refresh]);

  // A task picker is owned above the protected subtree. Its result is offered
  // only after fresh staff scope, and is claimed only after this exact target's
  // attachment read succeeds. From here the usual generation/cleanup owns it.
  const returnedDocument = documentHandoff?.candidate ?? null;
  useEffect(() => {
    if (!returnedDocument || !documentHandoff || !canWrite || attachments === null || busy || activeStaged) return;
    const converted = documentHandoff.converted;
    const kind = documentHandoff.kind ?? 'document';
    if (!documentHandoff.take(returnedDocument)) return;
    const requestGeneration = selectionLifecycle.capture();
    const staging: { selection: StagedSelection | null } = { selection: null };
    void runOperation(kind === 'scan' ? 'camera' : 'pick', async () => {
    beginAction();
    try {
    const result = await runAttachmentSelection({
      kind, outcome: 'staged', isMounted: () => mounted.current,
      pick: async () => returnedDocument,
      consume: (candidate) => selectionLifecycle.consume(requestGeneration, candidate, async () => {
        staging.selection = await stageCandidate(kind, candidate, converted);
        return staging.selection;
      }),
      setProgress: (message) => { if (isCurrentRequest(requestGeneration)) setProgress(message); },
    });
    await finishSelection(kind, requestGeneration, result, staging.selection);
    } finally {
        if (isCurrentRequest(requestGeneration)) {
          setChecking(false);
          setProgress(null);
        }
    }
    });
  }, [returnedDocument, canWrite, attachments, busy, activeStaged, documentHandoff, selectionLifecycle]);

  // #13716: a file the owner kept through a session check comes back,
  // with the name typed for it, once this record is writable again.
  const heldHere = documentHandoff?.heldStaged === true;
  useEffect(() => {
    if (!heldHere || !canWrite || !documentHandoff?.restoreStaged || stagedRef.current || busy) return;
    const held = documentHandoff.restoreStaged();
    if (!held) return;
    if (held.selection.targetKey !== targetKey) { void releaseStagedSelection(held.selection); return; }
    applyStagedSelection(held.selection);
    setStagedStem(held.stem);
  }, [heldHere, canWrite, busy, documentHandoff, targetKey]);

  const handoffFailure = documentHandoff?.failure;
  useEffect(() => {
    if (!handoffFailure) return;
    const reason = handoffFailure.reason;
    const message = reason === 'camera-denied-retry'
      ? 'Camera access was not granted. Choose Scan document to ask again.'
      : reason === 'camera-denied-settings'
        ? 'Camera access is off. Open system settings to allow document scanning.'
        : reason === 'scan' ? 'The scan could not be prepared. Choose Scan document again.'
          : 'That document could not be prepared. Choose the document again.';
    setCameraCanAskAgain(reason !== 'camera-denied-settings');
    setError(message);
    queueAnnouncement(message);
    void haptics.warning();
  }, [handoffFailure, queueAnnouncement]);

  const handoffPicking = documentHandoff?.picking === true;
  useEffect(() => { if (handoffPicking) { beginAction(); setCameraCanAskAgain(true); } }, [handoffPicking]);

  function clearIfAuthorizationChanged(nextError: unknown, forStaged: boolean) {
    if (nextError instanceof AttachmentError && nextError.code === 'authorization') {
      // A file of the list may be gone while the record is still theirs: the page
      // asks, and a picked file waits. A refused upload can never succeed later,
      // so its bytes are released.
      if (!forStaged) accessDoubted();
      const selection = forStaged ? stagedRef.current : null;
      if (selection) void releaseStagedSelection(selection);
      if (mounted.current) {
        setAttachments([]);
        if (selection) forgetStagedSelection();
      }
    }
  }

  /**
   * Turn a resolved candidate into a staged selection.
   *
   * The bounded text window is read here, while the generation guard still
   * holds. Nothing else about the file is read, and a failure to build the
   * selection releases the candidate instead of orphaning it in the cache.
   */
  async function stageCandidate(
    kind: AttachmentPickKind,
    candidate: AttachmentCandidate,
    converted: boolean,
  ): Promise<StagedSelection> {
    try {
      return {
        targetKey,
        kind,
        candidate,
        extension: splitStagedFilename(candidate.filename).extension,
        converted,
        preview: await readStagedTextPreview(candidate),
      };
    } catch (error) {
      await cleanupAttachmentCandidate(candidate).catch(() => undefined);
      throw error;
    }
  }

  async function finishSelection(
    kind: AttachmentPickKind,
    requestGeneration: number,
    result: Awaited<ReturnType<typeof runAttachmentSelection>>,
    selection: StagedSelection | null,
  ) {
    if (result.status === 'cancelled') return;
    if (result.status === 'failed') {
      if (!isCurrentRequest(requestGeneration)) return;
      if (kind === 'document') {
        recordLifecycleEvent({
          scope: 'attachment-selection',
          step: 'failed',
          detail: { generation: requestGeneration, mounted: mounted.current },
          error: result.error,
        });
        reportFailure(result.error, ATTACHMENT_UPLOAD_FAILED_MESSAGE);
      } else {
        reportFailure(result.error, 'The scan was not uploaded. Nothing was saved.');
      }
      return;
    }
    const stillCurrent = isCurrentRequest(requestGeneration);
    // A selection this panel can no longer own must not survive as cache bytes.
    if (!stillCurrent && selection) await releaseStagedSelection(selection);
    const feedback = selectionFeedback(result, stillCurrent);
    if (feedback.notice) setNotice(feedback.notice);
    if (feedback.announcement) queueAnnouncement(feedback.announcement);
    if (stillCurrent && selection) {
      if (kind === 'scan') setCameraCanAskAgain(true);
      applyStagedSelection(selection);
      void haptics.success();
    }
  }

  async function chooseDocument() {
    if (!mounted.current) return;
    await runOperation('pick', async () => {
    if (!canWrite || busy || activeStaged) return;
    const requestGeneration = selectionLifecycle.capture();
    recordLifecycleEvent({
      scope: 'attachment-selection',
      step: 'capture',
      detail: { generation: requestGeneration },
    });

    recordLifecycleEvent({ scope: 'attachment-selection', step: 'busy-set', outcome: 'pick' });
    beginAction();
    setCameraCanAskAgain(true);
    const producer = { converted: false };
    const staging: { selection: StagedSelection | null } = { selection: null };
    try {
      const result = await runAttachmentSelection({
        kind: 'document',
        outcome: 'staged',
        isMounted: () => mounted.current,
        pick: async (onPreparing) => {
          const candidate = await pickAuthorizedDocument({
            onPhase: (phase) => {
              if (phase === 'converting') producer.converted = true;
              onPreparing(phase);
            },
          });
          recordLifecycleEvent({
            scope: 'attachment-selection',
            step: 'picker-result',
            outcome: candidate ? 'selected' : 'cancelled',
            detail: { generation: requestGeneration, mounted: mounted.current },
          });
          return candidate;
        },
        consume: async (candidate) => {
          const disposition = await selectionLifecycle.consume(
            requestGeneration,
            candidate,
            async () => {
              staging.selection = await stageCandidate('document', candidate, producer.converted);
              return staging.selection;
            },
          );
          recordLifecycleEvent({
            scope: 'attachment-selection',
            step: 'consume',
            outcome: disposition.status === 'discarded' ? 'discarded' : 'selected',
            detail: {
              generation: requestGeneration,
              currentGeneration: selectionLifecycle.capture(),
              mounted: mounted.current,
            },
          });
          return disposition;
        },
        setProgress: (message) => { if (isCurrentRequest(requestGeneration)) setProgress(message); },
      });
      await finishSelection('document', requestGeneration, result, staging.selection);
    } finally {
      if (isCurrentRequest(requestGeneration)) {

        setChecking(false);
        setProgress(null);
        recordLifecycleEvent({
          scope: 'attachment-selection',
          step: 'busy-cleared',
          detail: { generation: requestGeneration },
        });
      }
    }

    });
  }

  async function scanDocument() {
    if (!mounted.current) return;
    await runOperation('camera', async () => {
    if (!canWrite || busy || activeStaged) return;
    const requestGeneration = selectionLifecycle.capture();

    beginAction();
    const producer = { converted: false };
    const staging: { selection: StagedSelection | null } = { selection: null };
    try {
      const captured = await captureAuthorizedScan({
        onPhase: (phase) => {
          if (phase === 'converting') producer.converted = true;
          if (isCurrentRequest(requestGeneration)) setProgress(preparePhaseMessage('scan', phase));
        },
      });
      if (captured.status === 'cancelled') return;
      if (captured.status === 'permission-denied') {
        if (!isCurrentRequest(requestGeneration)) return;
        const message = captured.canAskAgain
          ? 'Camera access was not granted. Choose Scan document to ask again.'
          : 'Camera access is off. Open system settings to allow document scanning.';
        if (mounted.current) {
          setCameraCanAskAgain(captured.canAskAgain);
          setError(message);
        }
        queueAnnouncement(message);
        void haptics.warning();
        return;
      }
      const result = await runAttachmentSelection({
        kind: 'scan',
        outcome: 'staged',
        isMounted: () => mounted.current,
        pick: async () => captured.candidate,
        consume: (candidate) => selectionLifecycle.consume(
          requestGeneration,
          candidate,
          async () => {
            staging.selection = await stageCandidate('scan', candidate, producer.converted);
            return staging.selection;
          },
        ),
        setProgress: (message) => { if (isCurrentRequest(requestGeneration)) setProgress(message); },
      });
      await finishSelection('scan', requestGeneration, result, staging.selection);
    } catch (nextError) {
      if (isCurrentRequest(requestGeneration)) reportFailure(nextError, 'The scan was not uploaded. Nothing was saved.');
    } finally {
      if (isCurrentRequest(requestGeneration)) {

        setChecking(false);
        setProgress(null);
      }
    }

    });
  }

  function changeStagedStem(next: string) {
    const safe = next.normalize('NFC').replace(/\p{C}/gu, '');
    setStagedStem(safe);
    setNameProblem(activeStaged ? stagedNameProblem(safe, activeStaged.extension) : null);
  }

  /**
   * Upload the staged file under the name the member chose.
   *
   * The upload receives a per-attempt duplicate, because
   * `uploadAuthorizedAttachment` deletes the copy it is given before the safety
   * verdict lands — the ordering that lets a refusal roll a pending row back.
   * The staged original therefore survives a recoverable failure and can be
   * uploaded again without another picker round trip. A permanent refusal
   * releases it: retrying the same bytes can only reach the same verdict.
   */
  async function uploadStaged() {
    if (!mounted.current) return;
    await runOperation('upload', async () => {
    const selection = activeStaged;
    if (!canWrite || !selection || busy || acceptedSelections.current.has(selection)) return;
    const problem = stagedNameProblem(stagedStem, selection.extension);
    if (problem) {
      setNameProblem(problem);
      queueAnnouncement(catalogLabel(problem));
      void haptics.warning();
      return;
    }
    const requestGeneration = selectionLifecycle.capture();

    beginAction();
    if (practice) {
      // The same confirmation takes picked, scanned and handed-off files.
      // Never create an upload copy, reconcile a remote attempt or change evidence.
      acceptedSelections.current.add(selection);
      const released = await releaseStagedSelection(selection);
      if (!isCurrentRequest(requestGeneration)) return;
      forgetStagedSelection();
      const copy = DEMO_ATTACHMENT_PRACTICE[language];
      if (released) setNotice(copy.complete);
      else setError(copy.cleanup);
      queueAnnouncement(released ? copy.complete : copy.cleanup);
      if (released) void haptics.success();
      return;
    }

    const writer = captureSessionWriter(session);
    setProgress(uploadStartingMessage(selection.kind));
    let accepted = false;
    try {
      if (selection.pendingUploadID) {
        setProgress('Checking the previous upload. No new copy is being uploaded.');
        setChecking(true);
        const result = await reconcileAuthorizedAttachmentUpload(target, selection.pendingUploadID, {
          writer,
          onPhase: (phase) => { if (isCurrentRequest(requestGeneration)) uploadPhase(phase); },
        });
        // The record changed even when the member has since left it, so the
        // change is reported from this attempt's own render before any
        // staleness check (#9120).
        if (result.status === 'confirmed') {
          accepted = true;
          acceptedSelections.current.add(selection);
          forgetStagedSelection();
          await onChanged?.();
          const released = await releaseStagedSelection(selection);
          const proof = await writer.check();
          if (!isCurrentRequest(requestGeneration)) return;
          if (proof === 'changed') return;
          setNotice(uploadedMessage(selection.kind));
          if (proof === 'unavailable') { setNeedsRefresh(true); setError(t('Refresh your account when your connection returns.')); return; }
          await loadAttachments(writer);
          if (!released) setError(t(STAGED_CLEANUP_PENDING_MESSAGE));
          return;
        }
        if (!isCurrentRequest(requestGeneration)) return;
        if (result.status === 'aborted') {
          const ready = { ...selection, pendingUploadID: undefined };
          stagedRef.current = ready;
          setStaged(ready);
          setNotice('The previous attempt was removed. Your file and name are ready to upload again.');
          return;
        }
        if (result.status === 'cleanup-queued') {
          const ready = { ...selection, pendingUploadID: undefined };
          stagedRef.current = ready;
          setStaged(ready);
          setNotice('The previous attempt was not attached, and its temporary upload is being removed. Your file and name are ready to upload again.');
          return;
        }
        if (result.status === 'rejected') {
          throw new AttachmentError('upload', 'This file was rejected by the safety check and was not attached.', { rejected: true });
        }
        throw new AttachmentError('cleanup', result.status === 'reauth-required'
          ? 'Verify it is you, then check the previous upload again.'
          : 'The previous upload still needs confirmation. Check its status again later.',
        { pendingUploadID: selection.pendingUploadID, reauthRequired: result.status === 'reauth-required' });
      }
      const uploadCandidate = await copyStagedAttachmentCandidate(
        selection.candidate,
        stagedFilename(stagedStem, selection.extension),
      );
      const disposition = await selectionLifecycle.consume(
        requestGeneration,
        uploadCandidate,
        () => uploadAuthorizedAttachment(target, uploadCandidate, {
          writer,
          onPhase: (phase) => { if (isCurrentRequest(requestGeneration)) uploadPhase(phase); },
        }),
      );
      recordLifecycleEvent({
        scope: 'attachment-selection',
        step: 'consume',
        outcome: disposition.status === 'discarded' ? 'discarded' : 'uploaded',
        detail: {
          generation: requestGeneration,
          currentGeneration: selectionLifecycle.capture(),
          mounted: mounted.current,
        },
      });
      accepted = disposition.status !== 'discarded';
      acceptedSelections.current.add(selection);
      forgetStagedSelection();
      if (accepted) await onChanged?.();
      const released = await releaseStagedSelection(selection);
      const proof = await writer.check();
      if (!isCurrentRequest(requestGeneration)) return;
      if (proof === 'changed') return;
      const message = disposition.status === 'discarded'
        ? discardedMessage(selection.kind)
        : uploadedMessage(selection.kind);
      if (mounted.current) {
        setNotice(message);
        if (proof === 'unavailable') { setNeedsRefresh(true); setError(t('Refresh your account when your connection returns.')); return; }
        if (disposition.status !== 'discarded') await loadAttachments(writer);
        if (!released) setError(t(STAGED_CLEANUP_PENDING_MESSAGE));
      }
      queueAnnouncement(message);
      if (disposition.status !== 'discarded') void haptics.success();
    } catch (nextError) {
      if (!isCurrentRequest(requestGeneration)) return;
      if (accepted) {
        await releaseStagedSelection(selection);
        setNeedsRefresh(true);
        setNotice(uploadedMessage(selection.kind));
        setError(t('The attachment was uploaded, but its list could not be refreshed. Refresh the record when your connection returns.'));
        return;
      }
      reportFailure(nextError, ATTACHMENT_UPLOAD_FAILED_MESSAGE);
      if (nextError instanceof AttachmentError && nextError.pendingUploadID) {
        const pending = { ...selection, pendingUploadID: nextError.pendingUploadID };
        stagedRef.current = pending;
        setStaged(pending);
      }
      if (nextError instanceof AttachmentError && (nextError.rejected || nextError.code === 'validation')) {
        await releaseStagedSelection(selection);
        if (mounted.current) forgetStagedSelection();
      }
    } finally {
      if (isCurrentRequest(requestGeneration)) {

        setChecking(false);
        setProgress(null);
      }
    }

    });
  }

  async function discardStaged() {
    if (!mounted.current) return;
    await runOperation('discard', async () => {
    const selection = activeStaged;
    if (!selection || busy) return;
    const requestGeneration = selectionLifecycle.capture();

    beginAction();
    const released = await releaseStagedSelection(selection);
    if (!isCurrentRequest(requestGeneration)) return;
    const message = released ? releasedMessage(selection.kind) : t(STAGED_CLEANUP_PENDING_MESSAGE);
    if (mounted.current) {
      if (released) {
        forgetStagedSelection();
        setNotice(message);
      } else {
        // Not proven gone, so the selection stays on screen and Discard can be
        // tried again; the service also retries it on the next foreground pass.
        stagedRef.current = selection;
        setError(message);
      }

    }
    queueAnnouncement(message);
    if (released) void haptics.success();
    else void haptics.warning();

    });
  }

  async function openFile(row: AuthorizedAttachment) {
    if (!mounted.current) return;
    await runOperation(`open:${row.id}`, async () => {
    const writer = captureSessionWriter(session);
    if (busy) return;

    beginAction();
    setCameraCanAskAgain(true);
    try {
      await openAuthorizedAttachment(target, row.id, writer, t('Open authorized attachment'), ownCase);
    } catch (nextError) {
      // A lapsed verdict is recoverable, so the list must survive it; only an
      // authorization change clears the rows (reportFailure).
      reportFailure(nextError, 'The attachment could not be opened securely.', row.id);
    }

    });
  }

  async function recheckFile(attachmentID: string) {
    if (!mounted.current) return;
    await runOperation(`check:${attachmentID}`, async () => {
    const writer = captureSessionWriter(session);
    if (busy) return;

    setNotice(null);
    setChecking(true);
    // The error and its stale marker deliberately stay on screen while the
    // re-check runs, so the button that started it keeps its place and its busy
    // state instead of vanishing under the member's finger.
    try {
      await recheckAuthorizedAttachment(target, attachmentID, writer);
      setStaleAttachmentID(null);
      const ownership = await writer.check();
      if (!mounted.current || ownership === 'changed') return;
      if (ownership === 'unavailable') {
        setNeedsRefresh(true);
        reportFailure(new AttachmentError('load', t('The safety check finished, but authorization could not be verified. Refresh the record when your connection returns.')), 'Refresh the attachment list.');
        return;
      }
      const message = 'This file passed its safety check. Open it again.';
      if (mounted.current) {
        setError(null);
        setStaleAttachmentID(null);
        setNotice(message);
      }
      queueAnnouncement(message);
      void haptics.success();
    } catch (nextError) {
      reportFailure(nextError, 'The safety check could not be completed.', attachmentID);
    } finally {
      if (mounted.current) {

        setChecking(false);
      }
    }

    });
  }

  async function removeFile(row: AuthorizedAttachment) {
    if (!mounted.current || !canRemoveFile(row) || acceptedRemovals.current.has(row.id)) return;
    await runOperation(`remove:${row.id}`, async () => {
    const writer = captureSessionWriter(session);
    if (busy) return;

    beginAction();
    setCameraCanAskAgain(true);
    let accepted = false;
    let archived = archiveWording;
    try {
      const removal = await removeAuthorizedAttachment(target, row.id, writer);
      archived = removal.archived;
      if (archived && target.kind === 'case') {
        if (caseArchiveProbe.current) caseArchiveProbe.current.state = 'shown';
        setCaseArchiveShown(true);
      }
      accepted = true;
      acceptedRemovals.current.add(row.id);
      setAttachments(previous => previous?.filter(item => item.id !== row.id) ?? null);
      await onChanged?.();
      const ownership = await writer.check();
      if (!mounted.current || ownership === 'changed') return;
      if (ownership === 'unavailable') {
        setNeedsRefresh(true);
        reportFailure(new AttachmentError('load', t(archived
          ? 'The file was archived, but its list could not be refreshed. Refresh the record when your connection returns.'
          : 'The attachment was removed, but its list could not be refreshed. Refresh the record when your connection returns.')), 'Refresh the attachment list.');
        return;
      }
      // Task files (#11212) are archived; a case file is archived when the
      // server says so (#12411), and an older database still deletes it.
      const message = t(archived ? 'File archived.' : 'Attachment removed.');
      setArchiveOpen(false);
      setArchivedFiles(null);
      if (mounted.current) {
        setNotice(message);
        await loadAttachments(writer);
      }
      queueAnnouncement(message);
      void haptics.success();
    } catch (nextError) {
      if (accepted) {
        setNeedsRefresh(true);
        reportFailure(new AttachmentError('load', t(archived
          ? 'The file was archived, but its list could not be refreshed. Refresh the record when your connection returns.'
          : 'The attachment was removed, but its list could not be refreshed. Refresh the record when your connection returns.')), 'Refresh the attachment list.');
        return;
      }
      reportFailure(nextError, t(archiveWording ? 'Could not confirm the file was archived. Try again.' : 'The attachment could not be removed securely.'), row.id);
    }

    });
  }

  function confirmRemoval(row: AuthorizedAttachment) {
    Alert.alert(
      t(archiveWording ? 'Archive file?' : 'Remove attachment?'),
      t(archiveWording ? 'You can restore it from Archived files.' : 'This deletes the file from the private record. This action cannot be undone.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t(archiveWording ? 'Archive' : 'Remove'), style: archiveWording ? 'default' : 'destructive', onPress: () => { void removeFile(row); } },
      ],
    );
  }

  function loadArchivedFiles(cursor: ArchivedTaskFile | null) {
    void runOperation('archive-read', async () => {
      const writer = captureSessionWriter(session);
      setArchiveError(false);
      try {
        const page = target.kind === 'case'
          ? await loadCaseFileArchive(writer, target.id, cursor)
          : await loadTaskFileArchive(writer, target.id, cursor);
        if (!mounted.current || !(await writer.isCurrent())) return;
        setArchivedFiles((previous) => {
          if (!cursor || !previous) return page.files;
          const seen = new Set(previous.map((row) => row.id));
          return [...previous, ...page.files.filter((row) => !seen.has(row.id))];
        });
        setArchiveCursor(page.nextCursor);
      } catch (cause) {
        if (!mounted.current || !(await writer.isCurrent())) return;
        if (taskEditFailure(cause) === 'not_allowed') setArchivedFiles(null);
        setArchiveError(true);
      }
    });
  }

  function restoreArchivedFile(id: string) {
    void runOperation(`restore:${id}`, async () => {
      const writer = captureSessionWriter(session);
      beginAction();
      try {
        if (target.kind === 'case') await restoreCaseFile(writer, id);
        else await restoreTaskFile(writer, target.id, id);
        if (!mounted.current || !(await writer.isCurrent())) return;
        acceptedRemovals.current.delete(id);
        setArchivedFiles((current) => current?.filter((file) => file.id !== id) ?? null);
        setNotice(t('File restored.'));
      } catch (cause) {
        if (!mounted.current || !(await writer.isCurrent())) return;
        setError(t(taskEditFailure(cause) === 'not_allowed'
          ? 'You no longer have permission to restore files.'
          : 'Could not restore the file. It may no longer be available.'));
        return;
      }
      await loadAttachments(writer);
      await onChanged?.();
    });
  }

  async function openCameraSettings() {
    try {
      await Linking.openSettings();
    } catch {
      const message = t('System settings could not be opened. Enable camera access from this device’s app settings.');
      if (mounted.current) setError(message);
      queueAnnouncement(message);
    }
  }

  const visibleProgress = progress ?? (documentHandoff?.picking && documentHandoff.producerPhase
    ? preparePhaseMessage(documentHandoff.kind ?? 'document', documentHandoff.producerPhase) : null);
  const stagedKind = activeStaged ? stagedPreviewKind(activeStaged.candidate.mimeType) : null;
  const attachmentWait = t('Wait for the current attachment action to finish.');
  const openAgainRow = attachments?.find((row) => row.id === openAgainID) ?? null;
  const removalBlocked = needsRefresh ? t('Refresh attachments before removing or archiving a file.') : attachmentWait;

  return (
    <Card>
      <View style={styles.header}>
        <View style={styles.headingCopy}>
          {/* Tooling ledger 1540: at the largest text size the heading grows only while its one word fits the line, so it never breaks as "Attach / ments". */}
          <Heading level={3} fitWords>{t('Attachments')}</Heading>
          <Body muted>{t('Only people who can open this record can open its files. Camera scans are converted to a standard image before upload.')}</Body>
        </View>
        <View style={[styles.lock, { backgroundColor: theme.secondary }]}>
          <Ionicons name="lock-closed" size={16} color={theme.secondaryForeground} accessibilityElementsHidden />
        </View>
      </View>

      {needsWriteAccess && writeAccess === 'loading' ? (
        <Text style={[styles.messageText, { color: theme.mutedForeground }]} accessibilityLiveRegion="polite">{t('Checking who can add issue files…')}</Text>
      ) : needsWriteAccess && writeAccess === 'failed' ? (
        <>
          <Body accessibilityRole="alert">{t('Could not check who can add issue files. Try again.')}</Body>
          <Button label={t('Try again')} variant="secondary" onPress={() => {
            setWriteAccess('loading');
            setWriteAccessRetry((attempt) => attempt + 1);
          }} />
        </>
      ) : canWrite ? (
        <>
          {/* The ceiling and the format list are stated before the picker opens,
              not discovered from a refusal after a file has been chosen. */}
          <Body muted>{t(ATTACHMENT_LIMIT_NOTICE as NativeUiKey)}</Body>
          {ownCaseUploadsOnly && !practice ? <Body muted>{t('You can add issue files and archive or restore only the files you uploaded.')}</Body> : null}
          {activeStaged ? null : (
            <ButtonRow>
              <Button
                label={t('Choose document')}
                variant="secondary"
                busy={busy === 'pick' || (documentHandoff?.picking === true && documentHandoff.kind !== 'scan')}
                disabled={(busy !== null && busy !== 'pick') || (documentHandoff?.picking === true && documentHandoff.kind === 'scan')} disabledReason={attachmentWait}
                icon={<Ionicons name="document-attach-outline" size={18} color={theme.secondaryForeground} accessibilityElementsHidden />}
                onPress={() => { if (documentHandoff) documentHandoff.choose(); else void chooseDocument(); }}
              />
              <Button
                label={t('Scan document')}
                variant="secondary"
                busy={busy === 'camera' || (documentHandoff?.picking === true && documentHandoff.kind === 'scan')}
                disabled={(busy !== null && busy !== 'camera') || documentHandoff?.picking === true} disabledReason={attachmentWait}
                icon={<Ionicons name="camera-outline" size={18} color={theme.secondaryForeground} accessibilityElementsHidden />}
                onPress={() => { if (documentHandoff?.scan) documentHandoff.scan(); else void scanDocument(); }}
              />
            </ButtonRow>
          )}
        </>
      ) : (
        <Body muted>{t(archiveWording ? 'You can open these files, but your current role cannot add or archive them.' : 'You can open these files, but your current role cannot add or remove them.')}</Body>
      )}

      {visibleProgress ? (
        <Text style={[styles.messageText, { color: theme.primary }]} accessibilityLiveRegion="polite">
          {catalogLabel(visibleProgress)}
        </Text>
      ) : null}

      {checking ? (
        <Text style={[styles.messageText, { color: theme.mutedForeground }]} accessibilityLiveRegion="polite">
          {t('Checking this file for safety…')}
        </Text>
      ) : null}

      {error ? (
        <View style={[styles.message, { borderColor: theme.destructive }]} accessibilityLiveRegion="assertive">
          <Text style={[styles.messageText, { color: theme.destructive }]}>{catalogLabel(error)}</Text>
          {!cameraCanAskAgain ? <Button label={t('Open camera settings')} variant="secondary" onPress={() => { void openCameraSettings(); }} /> : null}
          {staleAttachmentID ? (
            <Button
              label={t('Re-check this file')}
              variant="secondary"
              busy={busy === `check:${staleAttachmentID}`}
              disabled={busy !== null && busy !== `check:${staleAttachmentID}`} disabledReason={attachmentWait}
              onPress={() => { void recheckFile(staleAttachmentID); }}
            />
          ) : null}
          {openAgainRow ? (
            <Button label={t('Try again')} accessibilityLabel={`${t('Try again')}: ${openAgainRow.filename}`} variant="secondary" disabled={busy !== null} disabledReason={attachmentWait} onPress={() => { void openFile(openAgainRow); }} />
          ) : null}
        </View>
      ) : null}
      {notice ? <Text style={[styles.messageText, { color: theme.primary }]} accessibilityLiveRegion="polite">{catalogLabel(notice)}</Text> : null}
      <Button label={busy === 'refresh' ? t('Refreshing attachments…') : t('Refresh attachments')} variant="quiet" busy={busy === 'refresh'} disabled={busy !== null} disabledReason={attachmentWait} onPress={refreshAsked} />

      {activeStaged ? (
        <View style={[styles.staged, { borderColor: theme.border, backgroundColor: theme.muted }]}>
          <Heading level={3}>{t('Ready to upload')}</Heading>
          {activeStaged.pendingUploadID ? <Body muted>{t("A previous upload still needs confirmation. Checking its status sends no new copy. Discard removes only this device's selection; it does not cancel that upload.")}</Body> : null}
          {/* The preview reads the app-private cache copy on this device. No
              remote URL, no preview service, and no upload has happened yet. */}
          {stagedKind === 'image' ? (
            <Image
              source={{ uri: activeStaged.candidate.uri }}
              style={[styles.preview, { borderColor: theme.border, backgroundColor: theme.card }]}
              resizeMode="contain"
              accessible
              accessibilityLabel={t('Preview of the file you selected')}
              accessibilityIgnoresInvertColors
            />
          ) : null}
          {stagedKind === 'text' ? (
            activeStaged.preview ? (
              <View style={[styles.textPreview, { borderColor: theme.border, backgroundColor: theme.card }]}>
                <Text
                  style={[styles.textPreviewBody, { color: theme.foreground }]}
                  accessibilityLabel={t('Beginning of the file you selected')}
                >
                  {activeStaged.preview.text}
                </Text>
                {activeStaged.preview.truncated ? (
                  <Text style={[styles.metadata, { color: theme.mutedForeground }]}>{t(STAGED_TEXT_PREVIEW_TRUNCATED_NOTE)}</Text>
                ) : null}
              </View>
            ) : <Body muted>{t(STAGED_TEXT_PREVIEW_UNAVAILABLE_NOTE)}</Body>
          ) : null}
          {stagedKind === 'document' ? <Body muted>{t(STAGED_DOCUMENT_PREVIEW_NOTE)}</Body> : null}
          <Text style={[styles.metadata, { color: theme.mutedForeground }]}>
            {stagedSummary(activeStaged.candidate.mimeType, activeStaged.candidate.sizeBytes, language)}
          </Text>
          {activeStaged.converted ? (
            <Text style={[styles.metadata, { color: theme.mutedForeground }]}>{t(STAGED_CONVERTED_NOTE)}</Text>
          ) : null}

          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('File name')}</Text>
          <View style={styles.nameRow}>
            <TextInput
              accessibilityLabel={t('File name, without its extension')}
              keyboardAppearance={theme.appearance}
              maxLength={ATTACHMENT_FILENAME_LIMIT}
              value={stagedStem}
              onChangeText={changeStagedStem}
              editable={busy === null && !activeStaged.pendingUploadID}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.nameInput, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]}
            />
            {/* The real extension is shown and kept; only the stem is editable,
                so a rename can never change what kind of file this is. */}
            <Text
              style={[styles.extension, { color: theme.mutedForeground }]}
              accessibilityLabel={t('File extension, kept as it is')}
            >
              {extensionLabel(activeStaged.extension)}
            </Text>
          </View>
          {nameProblem ? (
            <Text style={[styles.messageText, { color: theme.destructive }]} accessibilityLiveRegion="polite">{catalogLabel(nameProblem)}</Text>
          ) : null}

          <View style={styles.actions}>
            <Button
              label={t(activeStaged.pendingUploadID ? 'Check upload status' : 'Upload attachment')}
              busy={busy === 'upload'}
              disabled={nameProblem !== null || (busy !== null && busy !== 'upload')}
              disabledReason={nameProblem !== null ? t('Fix the file name above to upload it.') : attachmentWait}
              onPress={() => { void uploadStaged(); }}
            />
            <Button
              label={t('Discard selection')}
              variant="destructive"
              busy={busy === 'discard'}
              disabled={busy !== null && busy !== 'discard'}
              disabledReason={attachmentWait}
              onPress={() => { void discardStaged(); }}
            />
          </View>
        </View>
      ) : null}

      {attachments === null && !error ? (
        <StateMessage title={t('Loading attachments')} body={t('Rechecking this record and its private file list.')} />
      ) : attachments?.length === 0 ? (
        // While a resolved selection is uploading, the empty-list copy would
        // read as "nothing happened" — the exact silent failure this panel must
        // not reproduce — so only the progress line renders.
        visibleProgress || checking ? null : <Body muted>{t('No attachments yet.')}</Body>
      ) : attachments?.map((row) => {
        const mayRemove = canRemoveFile(row);
        const removing = busy === `remove:${row.id}`;
        const removalDisabled = needsRefresh || (busy !== null && !removing);
        return (
          <View key={row.id} style={[styles.file, { borderColor: theme.border, backgroundColor: theme.muted }]}>
            <View style={styles.fileCopy}>
              <Text style={[styles.filename, { color: theme.foreground }]}>{row.filename}</Text>
              <Text style={[styles.metadata, { color: theme.mutedForeground }]}>{formatAttachmentBytes(row.sizeBytes)} · {formatMoment(row.createdAt) ?? t('Time unavailable')}</Text>
            </View>
            <View style={styles.actions}>
              <Button
                label={t('Open securely')}
                accessibilityLabel={t('Open securely: {filename}', { filename: row.filename })}
                variant="secondary"
                busy={busy === `open:${row.id}`}
                disabled={needsRefresh || busy !== null && busy !== `open:${row.id}`}
                disabledReason={needsRefresh ? t('Refresh attachments before opening a file.') : attachmentWait}
                onPress={() => { void openFile(row); }}
              />
              {mayRemove ? (
                <Button
                  label={t(archiveWording ? 'Archive file' : 'Remove file')}
                  accessibilityLabel={t(archiveWording ? 'Archive file: {filename}' : 'Remove file: {filename}', { filename: row.filename })}
                  variant={archiveWording ? 'secondary' : 'danger'}
                  busy={removing}
                  disabled={removalDisabled}
                  disabledReason={removalBlocked}
                  disabledReasonInline={false}
                  onPress={() => confirmRemoval(row)}
                />
              ) : null}
            </View>
            {mayRemove && removalDisabled && !removing ? <Body muted>{removalBlocked}</Body> : null}
          </View>
        );
      })}
      {canArchive && archiveWording ? (
        <>
          <Button label={t(archiveOpen ? 'Close archive' : 'Archived files')} variant="secondary" disabled={busy !== null}
            disabledReason={attachmentWait}
            onPress={() => {
              setArchiveOpen(!archiveOpen);
              if (!archiveOpen) {
                setArchivedFiles(null);
                setArchiveCursor(null);
                loadArchivedFiles(null);
              }
            }} />
          {archiveOpen ? (
            <>
              <Heading level={3}>{t('Archived files')}</Heading>
              {busy === 'archive-read' ? <Body>{t('Loading archived files…')}</Body> : null}
              {archiveError ? <Body>{t('Could not load archived files. Try again.')}</Body> : null}
              {!archiveError && archivedFiles?.length === 0 ? <Body>{t('No archived files.')}</Body> : null}
              {archivedFiles?.map((file) => (
                <View key={file.id} style={styles.actions}>
                  <Body>{file.label}</Body>
                  <Button label={t('Restore')} accessibilityLabel={t('Restore {title}', { title: file.label })}
                    variant="secondary" busy={busy === `restore:${file.id}`} disabled={busy !== null} disabledReason={attachmentWait}
                    onPress={() => restoreArchivedFile(file.id)} />
                </View>
              ))}
              {archiveError || archiveCursor ? <Button label={t(archiveError ? 'Try again' : 'Load more archived files')}
                variant="secondary" disabled={busy !== null} disabledReason={attachmentWait}
                onPress={() => loadArchivedFiles(archiveCursor)} /> : null}
            </>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

function safeAttachmentMessage(error: unknown, fallback: string): string {
  return error instanceof AttachmentError && error.code !== 'remove' ? error.message : fallback;
}

function extensionLabel(extension: string): string {
  return extension ? stagedFilename('', extension) : '';
}


const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  headingCopy: { flex: 1, gap: spacing.xs },
  lock: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  message: { gap: spacing.sm, borderLeftWidth: 3, paddingLeft: spacing.md },
  messageText: { fontSize: 14, lineHeight: 20, ...typeface.controlStrong },
  file: { gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, padding: spacing.md },
  fileCopy: { gap: spacing.xs },
  filename: { fontSize: 15, lineHeight: 21, ...typeface.controlStrong },
  metadata: { fontSize: 12, lineHeight: 17, ...typeface.control },
  staged: { gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, padding: spacing.md },
  preview: { width: '100%', height: 180, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth },
  textPreview: { gap: spacing.xs, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, padding: spacing.sm },
  textPreviewBody: { fontSize: 13, lineHeight: 19, ...typeface.bodyMedium },
  fieldLabel: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  nameInput: {
    flex: 1,
    minHeight: minimumTouchTarget,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    fontSize: 16,
  },
  extension: { fontSize: 15, lineHeight: 21, ...typeface.controlStrong },
});
