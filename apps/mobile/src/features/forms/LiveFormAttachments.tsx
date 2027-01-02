import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { uploadExpiryStatus } from '../../../../../src/lib/privateUploadExpiry.js';

import { Body, Button, Heading } from '../../components/ui';
import { useAccessibilityAnnouncementQueue } from '../../lib/announce';
import { captureShare } from '../../lib/coveredShares';
import { ATTACHMENT_FILENAME_LIMIT, ATTACHMENT_UPLOAD_CEILING_BYTES, STAGED_FORMAT_EXTENSIONS } from '../../lib/attachmentStaging';
import { DEMO_ATTACHMENT_PRACTICE } from '../../lib/demoAttachmentPractice';
import { useNativeUi } from '../../lib/useNativeUi';
import type { NativeUiKey } from '../../lib/nativeUiCopy';
import { FormFileError, addFormFile, deleteArchivedFormFile, finishFormFile, listArchivedFormFiles, listFormFiles, openFormFile, recheckFormFile, removeFormFile, restoreFormFile, waitForFormOpen, type ArchivedFormFile, type ArchivedFormFileCursor, type FormFile, type FormFilePhase, type FormFileTarget } from '../../services/formFiles';
import { haptics } from '../../services/haptics';
import { useApp } from '../../state/AppProvider';
import { spacing } from '../../theme/tokens';

// REQ-UG-NATIVE-FORMS-FULL-PARITY-WITH-THE-WEBSITE-20261113 (#8699,
// part 2): the form's attachments in its filing step, as on the website. The
// member sees every file the signature will cover before drawing it; adding or
// removing one makes the server clear the signature, and an upload whose
// check did not finish stays "Upload pending" until Retry finishes it.
const FAILURE_TEXT: Record<Exclude<FormFileError['reason'], 'expired' | 'failed'>, NativeUiKey> = {
  rejected: 'This file was rejected by the safety check and was not attached.',
  pending: 'The file was uploaded, but its safety check did not finish. Tap Retry to finish it.',
  stale: 'This file needs a fresh safety check before it can open.',
  'step-up': 'Verify it is you, then try again.',
  'session-changed': 'You were signed out or switched accounts, so this form was not saved.',
  unavailable: 'The attachments could not be loaded. Check your connection and try again.',
  'archived-limit': 'Attachment limit reached (max 60 including archived files). Open Archived files below and delete one for good to add another.',
  'deletion-pending': 'Deleting the file started but did not finish, so it can no longer be restored. Press Delete for good again to finish it.',
};

const PHASE_TEXT: Record<FormFilePhase, NativeUiKey> = {
  uploading: 'Uploading…',
  checking: 'Running the safety check…',
  confirming: 'Attaching…',
};

// BUG-UG-ONE-CATCH-ALL-LINE-FOR-EVERY-REFUSAL-20261122 (#9464, M1-9):
// the limits are stated before the picker opens, and a file the phone refuses
// says why instead of "try again". The copy is local to this screen (the shared
// phone catalogue is at its byte budget); the numbers are the staging
// constants, which attachments.test.ts pins against the service's own limits.
type Words = { en: string; es: string };
const EXPIRED_UPLOAD: Words = {
  en: 'This upload expired; upload the file again.',
  es: 'Esta carga caducó; vuelve a subir el archivo.',
};
const REMOVE_EXPIRED_UPLOAD: Words = {
  en: 'Remove the expired attachment before filing.',
  es: 'Elimina el archivo adjunto caducado antes de presentar el formulario.',
};
const UPLOAD_DEADLINE = {
  en: (time: string) => `This upload expires on ${time}.`,
  es: (time: string) => `Esta carga caduca el ${time}.`,
};
// Ledger 728: a failed add can follow a saved form, and a lost reply may still
// have registered the file, so the line never says nothing was saved; the
// list the screen reads again shows whether the file is there.
const NOT_CONFIRMED_ATTACHED: Words = {
  en: 'The file may not have been attached. If it is not in the list, try again.',
  es: 'Puede que el archivo no se haya adjuntado. Si no aparece en la lista, inténtalo de nuevo.',
};
const CEILING_MIB = ATTACHMENT_UPLOAD_CEILING_BYTES / (1024 * 1024);
// The exact formats the check accepts, as the staging notice lists them.
const formats = (or: string) => `${STAGED_FORMAT_EXTENSIONS.slice(0, -1).join(', ')} ${or} ${STAGED_FORMAT_EXTENSIONS.at(-1) ?? ''}`;
const LIMIT_LINE: Words = {
  en: `Attach a ${formats('or')} file of up to ${CEILING_MIB} MiB; HEIC photos are converted to JPG first. Every file must pass a safety check.`,
  es: `Adjunta un archivo ${formats('o')} de hasta ${CEILING_MIB} MiB; las fotos HEIC se convierten a JPG antes. Cada archivo debe pasar un control de seguridad.`,
};
// Keyed by the exact sentence services/attachments.ts throws; any other
// refusal keeps the neutral line.
const REFUSED_FILE = new Map<string, Words>([
  ['Choose a PDF, image, text, CSV, Word, or Excel file.', {
    en: `This type of file is not accepted, so it was not attached. Choose a ${formats('or')} file.`,
    es: `Este tipo de archivo no se acepta, así que no se adjuntó. Elige un archivo ${formats('o')}.`,
  }],
  ['Choose a file up to 10 MB that is not empty.', {
    en: `This file is empty or larger than ${CEILING_MIB} MiB, so it was not attached. Choose a file that has content and is ${CEILING_MIB} MiB or smaller.`,
    es: `Este archivo está vacío o pesa más de ${CEILING_MIB} MiB, así que no se adjuntó. Elige un archivo que tenga contenido y pese ${CEILING_MIB} MiB o menos.`,
  }],
  ['The file name must be 1–160 characters without folders or control characters.', {
    en: `The file name is longer than ${ATTACHMENT_FILENAME_LIMIT} characters or has characters that are not allowed, so it was not attached. Rename the file, then choose it again.`,
    es: `El nombre del archivo tiene más de ${ATTACHMENT_FILENAME_LIMIT} caracteres o caracteres no permitidos, así que no se adjuntó. Cámbiale el nombre y elígelo de nuevo.`,
  }],
  ['This photo could not be converted for upload. Choose a JPEG or PNG instead.', {
    en: 'This photo could not be converted for upload, so it was not attached. Choose a JPEG or PNG instead.',
    es: 'Esta foto no se pudo convertir para subirla, así que no se adjuntó. Elige un JPEG o PNG.',
  }],
  ['The selected file changed before upload. Choose it again.', {
    en: 'The file changed before it was uploaded, so it was not attached. Choose it again.',
    es: 'El archivo cambió antes de subirse, así que no se adjuntó. Elígelo de nuevo.',
  }],
]);

function refusedFile(error: unknown): Words | null {
  if (!(error instanceof Error) || error.name !== 'AttachmentError' || (error as { code?: unknown }).code !== 'validation') return null;
  return REFUSED_FILE.get(error.message) ?? null;
}

type Failure = Exclude<FormFileError['reason'], 'expired'> | 'not-removed' | 'practice-cleanup' | Words;

// An add, open, re-check or remove keeps running when a return to the
// foreground mounts the form again (#8724): the picker
// and the share sheet leave the app, and the re-check of the session on the
// way back unmounts this list. The list mounted next for the same member and
// form shows that work's progress, waits for it, then shows its outcome and
// reads the server's list.
type Flight = {
  label: string;
  practice: boolean;
  phase: FormFilePhase | null;
  watchers: Set<(phase: FormFilePhase | null) => void>;
  settled: Promise<Failure | null>;
};
const flights = new Map<string, Flight>();

// The newest list read per member and form, across every list mounted for it:
// an older reply, perhaps from a list that has since unmounted, never replaces
// a newer one.
const listReads = new Map<string, number>();

const fileListKey = (target: FormFileTarget) => `${target.ownerID}\0${target.formID}`;

// Starts a list read of one member's form, as the newest. The returned check
// is true while no later read of that form has started, here or in the Forms
// editor's own reads (attachmentsAsShown and the read after a signature), so
// an older reply never replaces a newer list (ledger 223).
function startListRead(key: string): () => boolean {
  const read = (listReads.get(key) ?? 0) + 1;
  listReads.set(key, read);
  return () => listReads.get(key) === read;
}

export function startFormFileRead(target: FormFileTarget): () => boolean {
  return startListRead(fileListKey(target));
}

function sizeText(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function LiveFormAttachments({ target, files, busy, onFiles }: {
  // Null until the form has been saved once and has an id.
  target: FormFileTarget | null;
  // The files as last read or changed here; null until the first read.
  files: FormFile[] | null;
  busy: boolean;
  onFiles: (files: FormFile[]) => void;
}) {
  const { t, language } = useNativeUi();
  const { sharedDemoVisit } = useApp();
  const practiceCopy = DEMO_ATTACHMENT_PRACTICE[language];
  const [working, setWorking] = useState<string | null>(null);
  const [phase, setPhase] = useState<FormFilePhase | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  // A confirmed file whose open found its safety verdict lapsed; it and any
  // file the list reports as no longer current offer Re-check, as on the
  // website.
  const [staleID, setStaleID] = useState<string | null>(null);
  const formKey = target ? fileListKey(target) : '';
  const practiceKey = target ? `attachment:form:${formKey}` : null;
  const operationKey = JSON.stringify([sharedDemoVisit?.key ?? null, formKey]);
  const queueAnnouncement = useAccessibilityAnnouncementQueue(`form-attachment:${operationKey}`);
  const current = useRef(operationKey);
  current.current = operationKey;

  async function refresh(key = operationKey, opening?: AbortSignal) {
    if (!target || opening?.aborted) return;
    const newestRead = startListRead(formKey);
    const newest = () => !opening?.aborted && current.current === key && newestRead();
    try {
      const read = listFormFiles(target);
      const next = await (opening ? waitForFormOpen(opening, read) : read);
      if (newest()) onFiles(next);
    } catch (error) {
      if (newest()) setFailure(error instanceof FormFileError && error.reason !== 'expired' ? error.reason : 'unavailable');
    }
  }

  useEffect(() => {
    setFailure(null);
    void refresh(operationKey);
    const flight = flights.get(operationKey);
    if (!flight) {
      setWorking(null);
      setPhase(null);
      return undefined;
    }
    const key = operationKey;
    setWorking(flight.label);
    setPhase(flight.phase);
    const watch = (next: FormFilePhase | null) => { if (current.current === key) setPhase(next); };
    flight.watchers.add(watch);
    void flight.settled.then((outcome) => {
      if (current.current !== key) return;
      setWorking(null);
      setPhase(null);
      setFailure(outcome);
      if (!flight.practice) void refresh(key);
    });
    return () => { flight.watchers.delete(watch); };
    // A new form or member reads its own list; the callbacks are the latest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [operationKey]);

  // Progress of this list's own work, which a list mounted later also shows.
  const reportPhase = (next: FormFilePhase) => {
    setPhase(next);
    const flight = flights.get(operationKey);
    if (!flight) return;
    flight.phase = next;
    for (const watch of flight.watchers) watch(next);
  };

  // removal: a failed Remove is worded as one, not as a file not attached.
  async function run(label: string, action: () => Promise<unknown>,
    { removal = false, practice = false, opening }: { removal?: boolean; practice?: boolean; opening?: AbortSignal } = {}) {
    if (!target || working || busy || flights.has(operationKey)) return;
    const key = operationKey;
    let settle: (outcome: Failure | null) => void = () => {};
    const flight: Flight = { label, practice, phase: null, watchers: new Set(), settled: new Promise((resolve) => { settle = resolve; }) };
    flights.set(key, flight);
    let outcome: Failure | null = null;
    setWorking(label);
    setFailure(null);
    try {
      if (await action() === false && practice) {
        outcome = 'practice-cleanup';
        if (current.current === key) {
          setFailure(outcome);
          queueAnnouncement(practiceCopy.cleanup);
        }
        return;
      }
      if (opening?.aborted) return;
      void haptics.success();
      if (current.current === key && label === staleID) setStaleID(null);
    } catch (error) {
      if (opening?.aborted) return;
      const reason = error instanceof FormFileError ? error.reason : 'failed';
      outcome = reason === 'expired' ? EXPIRED_UPLOAD
        : refusedFile(error) ?? (removal && reason === 'failed' ? 'not-removed' : reason);
      if (current.current === key) {
        setFailure(outcome);
        if (reason === 'stale') setStaleID(label);
      }
    } finally {
      // The server's list is the truth after every change, success or not.
      if (!practice) await refresh(key, opening);
      if (flights.get(key) === flight) flights.delete(key);
      settle(outcome);
      if (current.current === key) {
        setWorking(null);
        setPhase(null);
      }
    }
  }

  function open(file: FormFile) {
    if (!target) return;
    const present = captureShare();
    void run(file.id, () => openFormFile(target, file, present), { opening: present.signal });
  }

  const disabled = !target || busy || working !== null;
  const practiceNotice = sharedDemoVisit && failure === 'practice-cleanup' ? practiceCopy.cleanup
    : practiceKey && sharedDemoVisit?.practised.includes(practiceKey) ? practiceCopy.complete : null;
  return (
    <View style={styles.section}>
      <Heading level={2}>{t('Attachments')}</Heading>
      <Body muted>{LIMIT_LINE[language]}</Body>
      {files && files.length === 0 ? <Body muted>{t('No files attached.')}</Body> : null}
      {(files ?? []).map((file) => {
        const expiry = file.confirmed ? null : uploadExpiryStatus(file.uploadExpiresAt, file.uploadTimeZone, language);
        const fileStatus = expiry?.expired ? EXPIRED_UPLOAD[language]
          : expiry?.deadline ? UPLOAD_DEADLINE[language](expiry.deadline)
          : !file.confirmed ? t('Upload pending')
          : file.scanCurrent && staleID !== file.id ? t('Checked') : t('Needs a fresh safety check');
        return (
          <View key={file.id} style={styles.file}>
            <View accessibilityLiveRegion={expiry ? 'polite' : undefined}>
              <Body>{`${file.filename} · ${sizeText(file.sizeBytes)} · ${fileStatus}`}</Body>
            </View>
            {expiry?.expired ? <Body muted>{REMOVE_EXPIRED_UPLOAD[language]}</Body> : null}
            <View style={styles.actions}>
              {file.confirmed
                ? <Button label={t('Open {name}', { name: file.filename })} variant="secondary" disabled={disabled} disabledReason={!target ? t('Save the form before changing its files.') : t('Wait for the current action to finish.')} onPress={() => open(file)} />
                : expiry?.expired ? null
                : sharedDemoVisit ? <Body muted>{practiceCopy.pending}</Body>
                : <Button label={t('Retry {name}', { name: file.filename })} variant="secondary" disabled={disabled} disabledReason={!target ? t('Save the form before changing its files.') : t('Wait for the current action to finish.')} onPress={() => { void run(file.id, () => finishFormFile(target as FormFileTarget, file.id, reportPhase)); }} />}
              {file.confirmed && (!file.scanCurrent || staleID === file.id) ? (
                <Button
                  label={working === file.id && phase === 'checking' ? t('Re-checking…') : t('Re-check {name}', { name: file.filename })}
                  variant="secondary"
                  disabled={disabled} disabledReason={!target ? t('Save the form before changing its files.') : t('Wait for the current action to finish.')}
                  onPress={() => { void run(file.id, () => { reportPhase('checking'); return recheckFormFile(target as FormFileTarget, file.id); }); }}
                />
              ) : null}
              <Button label={t('Remove {name}', { name: file.filename })} variant="destructive" disabled={disabled} disabledReason={!target ? t('Save the form before changing its files.') : t('Wait for the current action to finish.')} onPress={() => { void run(file.id, () => removeFormFile(target as FormFileTarget, file.id), { removal: true }); }} />
            </View>
          </View>
        );
      })}
      <Button
        label={working === 'add' && phase ? t(PHASE_TEXT[phase]) : t('Add a file')}
        variant="secondary"
        busy={working === 'add'}
        disabled={disabled}
        // System B: the reason sits under the button it blocks.
        disabledReason={!target ? t('Save the form before adding files.') : t('Wait for the current action to finish.')}
        onPress={() => {
          void run('add', async () => {
            // Loaded on use: the picker module reads the build configuration.
            const attachments = await import('../../services/attachments');
            const candidate = await attachments.pickAuthorizedDocument();
            if (!candidate || !target) return;
            if (sharedDemoVisit && practiceKey) {
              try {
                await attachments.cleanupAttachmentCandidate(candidate);
              } catch {
                // The protected cache retries this deletion in the foreground.
                return false;
              }
              sharedDemoVisit.practise(practiceKey);
              if (current.current === operationKey) queueAnnouncement(practiceCopy.complete);
              return;
            }
            await addFormFile(target, candidate, reportPhase);
          }, { practice: Boolean(sharedDemoVisit) });
        }}
      />
      {target && !sharedDemoVisit ? (
        <ArchivedFormFiles key={formKey} target={target} disabled={disabled} onRestored={() => refresh(operationKey)}
          onDeleted={() => { if (failure === 'archived-limit') setFailure(null); }} onStepUp={() => setFailure('step-up')} />
      ) : null}
      {practiceNotice ? <View accessibilityLiveRegion="polite"><Body>{practiceNotice}</Body></View> : null}
      {failure && failure !== 'practice-cleanup' ? (
        <View accessibilityLiveRegion="polite" accessibilityRole="alert">
          <Body>{typeof failure === 'object' ? failure[language] : failure === 'failed' ? NOT_CONFIRMED_ATTACHED[language] : t(failure === 'not-removed' ? 'The file was not removed. Nothing changed; try again.' : FAILURE_TEXT[failure])}</Body>
        </View>
      ) : null}
    </View>
  );
}

// #12411: the form's archived files, closed until asked for. A list that could
// not be read says so with Try again and is never shown as empty; a refused
// restore says so and keeps the list.
// #13116: each file also offers Delete for good, behind the platform's
// destructive confirmation, which says it cannot be restored. A deleted file
// leaves the list at once and frees its place among the form's 60; a refused
// or failed deletion keeps the file listed, says it is still archived, and
// can be tried again.
function ArchivedFormFiles({ target, disabled, onRestored, onDeleted, onStepUp }: { target: FormFileTarget; disabled: boolean; onRestored: () => Promise<void>; onDeleted: () => void; onStepUp: () => void }) {
  const { t } = useNativeUi();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ArchivedFormFile[] | null>(null);
  const [cursor, setCursor] = useState<ArchivedFormFileCursor | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  // Ledger 1475: files whose deletion was recorded but did not finish; their
  // Restore is held, since the server can no longer restore them. Ledger
  // 1633: the server timestamp keeps that hold after a reload or remount.
  const [deletionStarted, setDeletionStarted] = useState<ReadonlySet<string>>(() => new Set());
  const [message, setMessage] = useState<NativeUiKey | null>(null);
  const wait = t('Wait for the current attachment action to finish.');
  const blocked = disabled || loading || restoring !== null || deleting !== null;

  async function load(from: ArchivedFormFileCursor | null) {
    setLoading(true);
    setLoadFailed(false);
    try {
      const page = await listArchivedFormFiles(target, from);
      setRows((previous) => {
        if (!from || !previous) return page.files;
        const seen = new Set(previous.map((file) => file.id));
        return [...previous, ...page.files.filter((file) => !seen.has(file.id))];
      });
      setCursor(page.nextCursor);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  async function restore(file: ArchivedFormFile) {
    setRestoring(file.id);
    setMessage(null);
    try {
      await restoreFormFile(target, file.id);
      setRows((previous) => previous?.filter((entry) => entry.id !== file.id) ?? null);
      setMessage('File restored.');
      void haptics.success();
      await onRestored();
    } catch {
      setMessage('Could not restore the file. It may no longer be available.');
    } finally {
      setRestoring(null);
    }
  }

  function confirmDelete(file: ArchivedFormFile) {
    setMessage(null);
    Alert.alert(t('Delete {title} for good?', { title: file.filename }), t('It cannot be restored afterwards.'), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Delete for good'), style: 'destructive', onPress: () => { void deleteForGood(file); } },
    ], { cancelable: true });
  }

  async function deleteForGood(file: ArchivedFormFile) {
    setDeleting(file.id);
    setMessage(null);
    try {
      await deleteArchivedFormFile(target, file.id);
      setRows((previous) => previous?.filter((entry) => entry.id !== file.id) ?? null);
      setMessage('File deleted for good.');
      void haptics.success();
      onDeleted();
    } catch (error) {
      // Ledger 1475: a restricted session is asked to verify again, as for the
      // other attachment actions, instead of being told the deletion failed.
      if (error instanceof FormFileError && error.reason === 'step-up') {
        onStepUp();
      } else if (error instanceof FormFileError && error.reason === 'deletion-pending') {
        setDeletionStarted((previous) => new Set(previous).add(file.id));
        setMessage('Deleting the file started but did not finish, so it can no longer be restored. Press Delete for good again to finish it.');
      } else {
        setMessage('Could not delete the file. It is still archived. Try again.');
      }
    } finally {
      setDeleting(null);
    }
  }

  return (
    <View style={styles.section}>
      <Button label={t(open ? 'Close archive' : 'Archived files')} variant="secondary" disabled={blocked} disabledReason={wait}
        onPress={() => {
          const next = !open;
          setOpen(next);
          setMessage(null);
          if (next) {
            setRows(null);
            setCursor(null);
            void load(null);
          }
        }} />
      {open ? (
        <>
          <Heading level={3}>{t('Archived files')}</Heading>
          {loading ? <Body>{t('Loading archived files…')}</Body> : null}
          {loadFailed ? <View accessibilityRole="alert"><Body>{t('Could not load archived files. Try again.')}</Body></View> : null}
          {!loadFailed && !loading && rows?.length === 0 ? <Body>{t('No archived files.')}</Body> : null}
          {message ? <View accessibilityLiveRegion="polite"><Body>{t(message)}</Body></View> : null}
          {rows?.map((file) => (
            <View key={file.id} style={styles.actions}>
              <Body>{`${file.filename} · ${sizeText(file.sizeBytes)}`}</Body>
              <Button label={t('Restore')} accessibilityLabel={t('Restore {title}', { title: file.filename })} variant="secondary"
                busy={restoring === file.id} disabled={blocked || Boolean(file.deletionRequestedAt) || deletionStarted.has(file.id)}
                disabledReason={!blocked && (file.deletionRequestedAt || deletionStarted.has(file.id)) ? t('A deletion was started for this file, so it cannot be restored. Press Delete for good to finish it.') : wait}
                onPress={() => { void restore(file); }} />
              <Button label={t('Delete for good')} accessibilityLabel={t('Delete {title} for good', { title: file.filename })} variant="destructive"
                busy={deleting === file.id} disabled={blocked} disabledReason={wait} onPress={() => { confirmDelete(file); }} />
            </View>
          ))}
          {!loading && (loadFailed || cursor) ? (
            <Button label={t(loadFailed ? 'Try again' : 'Load more archived files')} variant="secondary" disabled={blocked} disabledReason={wait}
              onPress={() => { void load(loadFailed && !rows?.length ? null : cursor); }} />
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  file: { gap: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
