import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatCaseReadableAudienceList, formatHourlyRateCents } from '../../../../src/features/payProofLog/payProofLog.js';
import { formatZoneInstant, groupTimeZone } from '../../../../src/lib/zoneTime.js';
import { Body, Button, Card, Heading, Notice, StatusPill } from '../components/ui';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { captureShare } from '../lib/coveredShares';
import { useNativeUi } from '../lib/useNativeUi';
import { useMemberOrganizationSwitchRead } from '../services/memberSwitches';
import { MemberFileOpeningError } from '../../../../src/lib/memberFileOpening.js';
import type { EvidenceLogEntry, EvidenceLogEntryKind, EvidenceLogFile } from '../services/payProofLog';
import { spacing } from '../theme/tokens';

const KIND_LABELS: Record<EvidenceLogEntryKind, [string, string]> = {
  hours: ['Hours worked', 'Horas trabajadas'],
  pay_offer: ['Pay offer', 'Oferta de pago'],
  pay_stub: ['Pay stub', 'Recibo de sueldo'],
  photo: ['Photo', 'Foto'],
  witness: ['Witness', 'Testigo'],
  incident: ['Incident', 'Incidente'],
  other: ['Other', 'Otro'],
};

// #15959: a shared file opens only once its entry stands in the member's access
// history. A refusal says so; an entry that could not be written offers the file again.
type FileFailure = { text: string; retry: EvidenceLogFile | null };
function fileFailure(reason: 'refused' | 'unionless' | 'unrecorded' | null, file: EvidenceLogFile, es: boolean): FileFailure {
  if (reason === 'refused') return { text: es ? 'Este archivo no se abrió porque no tienes acceso a él.' : 'This file did not open, because you do not have access to it.', retry: null };
  if (reason === 'unionless') return { text: es ? 'Este archivo no se abrió porque el asunto o formulario al que pertenece no tiene un sindicato anotado.' : 'This file did not open, because no union is recorded for the issue or form it belongs to.', retry: null };
  if (reason === 'unrecorded') {
    return {
      text: es ? 'Este archivo no se abrió porque no se pudo anotar la apertura en el historial de acceso del trabajador. Vuelve a intentarlo.'
        : 'This file did not open, because the opening could not be written to the worker’s access history. Try again.',
      retry: file,
    };
  }
  return { text: es ? 'No se pudo abrir este archivo.' : 'Could not open this file. Try again.', retry: null };
}

function SharedMobileEntryCard({
  entry,
  es,
  language,
  regionalFormats,
  busyFileId,
  onOpenFile,
}: {
  entry: EvidenceLogEntry;
  es: boolean;
  language: 'en' | 'es';
  regionalFormats: ReturnType<typeof useNativeUi>['regionalFormats'];
  busyFileId: string | null;
  onOpenFile: (file: EvidenceLogFile) => void;
}) {
  const zone: string = groupTimeZone(entry.timeZone);
  const recorded = formatZoneInstant(entry.recordedAt, language, zone, regionalFormats) ?? '';
  const shared = entry.sharedAt ? (formatZoneInstant(entry.sharedAt, language, zone, regionalFormats) ?? '') : '';
  const pickText = (pair: [string, string]) => pair[es ? 1 : 0];
  return (
    <Card>
      <View style={{ gap: spacing.xs }}>
        <View style={styles.rowBetween}>
          <StatusPill label={pickText(KIND_LABELS[entry.entryKind])} tone="neutral" />
          {entry.memberName ? (
            <StatusPill
              label={es ? `Compartido por ${entry.memberName}` : `Shared by ${entry.memberName}`}
              tone="ok"
            />
          ) : null}
        </View>
        <Heading level={3}>{entry.title}</Heading>
        <Body muted>
          {es ? `Registrado ${recorded}` : `Recorded ${recorded}`}
          {shared ? (es ? ` · Compartido ${shared}` : ` · Shared ${shared}`) : ''}
        </Body>
        {entry.entryKind === 'pay_offer' && entry.payOffer ? (
          <Body fitWords>
            {formatHourlyRateCents(entry.payOffer.rateCents, entry.payOffer.currency, language)}/hr · {entry.payOffer.role} · {entry.payOffer.facility} ({entry.payOffer.agency}) · {entry.payOffer.shiftDate}
          </Body>
        ) : null}
        {entry.entryKind === 'hours' && entry.hoursWorked ? (
          <Body>{es ? `${entry.hoursWorked} horas trabajadas` : `${entry.hoursWorked} hours worked`}{entry.workDate ? ` · ${entry.workDate}` : ''}</Body>
        ) : null}
        {entry.entryKind === 'witness' && entry.witnessName ? (
          <Body>{es ? `Testigo: ${entry.witnessName}` : `Witness: ${entry.witnessName}`}{entry.witnessContact ? ` · ${entry.witnessContact}` : ''}</Body>
        ) : null}
        {entry.notes ? <Body fitWords>{entry.notes}</Body> : null}
        {entry.attachedCase ? (
          <Body fitWords>
            {es
              ? `Vinculado al asunto ${entry.attachedCase.reference}: ${entry.attachedCase.title}`
              : `Attached to issue ${entry.attachedCase.reference}: ${entry.attachedCase.title}`}
          </Body>
        ) : null}
        {entry.files.map((file) => (
          <View key={file.id} style={styles.fileRow}>
            <Body fitWords>{file.filename} ({Math.ceil(file.sizeBytes / 1024)} KB)</Body>
            <Button
              label={es ? 'Abrir archivo' : 'Open file'}
              variant="secondary"
              busy={busyFileId === file.id}
              onPress={() => onOpenFile(file)}
            />
          </View>
        ))}
      </View>
    </Card>
  );
}

/**
 * Native steward-desk view of member-shared Pay and proof entries.
 * Opens files through /api/sensitive-case-files with the caller's own
 * bearer token so quarantine/scan verdict is re-checked on every read.
 */
export function MobileStewardSharedPayProofSection() {
  const enabled = useMemberOrganizationSwitchRead('features.rights.pay_and_proof_log', false) === true;
  if (!enabled) return null;
  return <MobileStewardSharedPayProofContent />;
}

function MobileStewardSharedPayProofContent() {
  const { language, regionalFormats } = useNativeUi();
  const es = language === 'es';
  const writer = useBusinessWriter();
  const [serverEnabled, setServerEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [entries, setEntries] = useState<EvidenceLogEntry[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<{ before: string; beforeId: string | null } | null>(null);
  const [totalCount, setTotalCount] = useState(0);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [fileError, setFileError] = useState<FileFailure | null>(null);
  const loadGen = useRef(0);

  const loadShared = useCallback(async (opts?: {
    append?: boolean;
    cursor?: { before: string; beforeId: string | null } | null;
  }) => {
    const append = opts?.append === true;
    const cursor = opts?.cursor ?? null;
    const gen = ++loadGen.current;
    if (append) setLoadingOlder(true);
    else setLoading(true);
    setLoadError(null);
    try {
      const { loadMobileSharedEvidenceLogForSteward } = await import('../services/payProofLog');
      const payload = await loadMobileSharedEvidenceLogForSteward({
        limit: 50,
        before: cursor?.before ?? null,
        beforeId: cursor?.beforeId ?? null,
      });
      if (loadGen.current !== gen) return;
      if (!payload.enabled) {
        setServerEnabled(false);
        setEntries([]);
        setHasMore(false);
        setNextCursor(null);
        setTotalCount(0);
      } else {
        setServerEnabled(true);
        setEntries((current) => {
          if (!append) return payload.entries;
          const seen = new Set(current.map((item) => item.id));
          return [...current, ...payload.entries.filter((item) => !seen.has(item.id))];
        });
        setHasMore(payload.hasMore === true);
        setNextCursor(payload.hasMore === true && payload.nextBefore
          ? { before: payload.nextBefore, beforeId: payload.nextBeforeId }
          : null);
        setTotalCount(payload.totalCount);
      }
    } catch {
      if (loadGen.current !== gen) return;
      setLoadError(es
        ? 'No se pudieron cargar las entradas de pago y pruebas compartidas.'
        : 'Could not load shared pay and proof entries.');
    } finally {
      if (loadGen.current === gen) {
        setLoading(false);
        setLoadingOlder(false);
      }
    }
  }, [es]);

  useEffect(() => {
    void loadShared({ append: false, cursor: null });
  }, [loadShared]);

  async function handleOpenFile(file: EvidenceLogFile) {
    setBusyFileId(file.id);
    setFileError(null);
    try {
      const present = captureShare();
      const { openSharedMobileEvidenceLogFile } = await import('../services/payProofLog');
      await openSharedMobileEvidenceLogFile(writer, file, present, entries.find((entry) => entry.files.some((item) => item.id === file.id))?.userId ?? null);
    } catch (error) {
      setFileError(fileFailure(error instanceof MemberFileOpeningError ? error.reason : null, file, es));
    } finally {
      setBusyFileId(null);
    }
  }

  if (!serverEnabled) return null;

  return (
    <View style={{ gap: spacing.sm }} testID="steward-shared-pay-proof">
      <Heading level={2}>{es ? 'Entradas de pago y pruebas compartidas' : 'Shared pay and proof entries'}</Heading>
      <Body muted fitWords>
        {es
          ? 'Entradas que los trabajadores a los que cubres decidieron compartir contigo. Las entradas no compartidas siguen siendo privadas para el trabajador.'
          : 'Entries workers you cover chose to share with you. Unshared entries stay private to the worker.'}
      </Body>
      {loading ? <Body>{es ? 'Cargando…' : 'Loading…'}</Body> : null}
      {!loading && loadError ? (
        <Card>
          <Notice>{loadError}</Notice>
          <Button label={es ? 'Intentar de nuevo' : 'Try again'} variant="secondary" onPress={() => { void loadShared({ append: false, cursor: null }); }} />
        </Card>
      ) : null}
      {fileError ? <Notice>{fileError.text}</Notice> : null}
      {fileError?.retry ? <Button label={es ? 'Intentar de nuevo' : 'Try again'} accessibilityLabel={`${es ? 'Intentar de nuevo' : 'Try again'}: ${fileError.retry.filename}`} variant="secondary" busy={busyFileId === fileError.retry.id} onPress={() => { if (fileError.retry) void handleOpenFile(fileError.retry); }} /> : null}
      {!loading && !loadError && entries.length === 0 ? (
        <Body muted>
          {es
            ? 'Ningún trabajador al que cubres ha compartido entradas de pago y pruebas todavía.'
            : 'No workers you cover have shared pay and proof entries yet.'}
        </Body>
      ) : null}
      {entries.map((entry) => (
        <SharedMobileEntryCard
          key={entry.id}
          entry={entry}
          es={es}
          language={language}
          regionalFormats={regionalFormats}
          busyFileId={busyFileId}
          onOpenFile={(file) => { void handleOpenFile(file); }}
        />
      ))}
      {!loading && entries.length > 0 ? (
        <View style={{ gap: spacing.xs }}>
          <Body muted>
            {es
              ? `Mostrando ${entries.length} de ${Math.max(totalCount, entries.length)} entradas`
              : `Showing ${entries.length} of ${Math.max(totalCount, entries.length)} entries`}
          </Body>
          {hasMore && nextCursor ? (
            <Button
              label={loadingOlder ? (es ? 'Cargando entradas anteriores…' : 'Loading older entries…') : (es ? 'Mostrar entradas anteriores' : 'Show older entries')}
              variant="secondary"
              busy={loadingOlder}
              onPress={() => { void loadShared({ append: true, cursor: nextCursor }); }}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/**
 * Native case-detail view of Pay and proof entries attached to this case,
 * visible to everyone who can read the case. Hidden while the switch is held.
 */
export function MobileCaseAttachedPayProofSection({ caseID }: { caseID: string }) {
  const enabled = useMemberOrganizationSwitchRead('features.rights.pay_and_proof_log', false) === true;
  if (!enabled || !caseID) return null;
  return <MobileCaseAttachedPayProofContent caseID={caseID} />;
}

function MobileCaseAttachedPayProofContent({ caseID }: { caseID: string }) {
  const { language, regionalFormats } = useNativeUi();
  const es = language === 'es';
  const caseAudience: string = formatCaseReadableAudienceList(language);
  const writer = useBusinessWriter();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [entries, setEntries] = useState<EvidenceLogEntry[]>([]);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [fileError, setFileError] = useState<FileFailure | null>(null);
  const loadGen = useRef(0);

  const loadAttached = useCallback(async () => {
    const gen = ++loadGen.current;
    setLoading(true);
    setLoadError(null);
    try {
      const { loadMobileCaseAttachedEvidenceLog } = await import('../services/payProofLog');
      const rows = await loadMobileCaseAttachedEvidenceLog(caseID);
      if (loadGen.current !== gen) return;
      setEntries(rows);
    } catch {
      if (loadGen.current !== gen) return;
      setLoadError(es
        ? 'No se pudieron cargar las entradas vinculadas a este asunto.'
        : 'Could not load attached pay and proof entries.');
    } finally {
      if (loadGen.current === gen) setLoading(false);
    }
  }, [caseID, es]);

  useEffect(() => {
    void loadAttached();
  }, [loadAttached]);

  async function handleOpenFile(file: EvidenceLogFile) {
    setBusyFileId(file.id);
    setFileError(null);
    try {
      const present = captureShare();
      const { openSharedMobileEvidenceLogFile } = await import('../services/payProofLog');
      await openSharedMobileEvidenceLogFile(writer, file, present, entries.find((entry) => entry.files.some((item) => item.id === file.id))?.userId ?? null);
    } catch (error) {
      setFileError(fileFailure(error instanceof MemberFileOpeningError ? error.reason : null, file, es));
    } finally {
      setBusyFileId(null);
    }
  }

  if (!loading && !loadError && entries.length === 0) return null;

  return (
    <View style={{ gap: spacing.sm }} testID="case-attached-pay-proof">
      <Heading level={2}>{es ? 'Entradas de pago y pruebas vinculadas' : 'Attached pay and proof entries'}</Heading>
      <Body muted fitWords>
        {es
          ? `Pruebas con marca de tiempo vinculadas a este asunto. Visibles para ${caseAudience}. Las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización pueden ver los datos y el historial del asunto, aunque esté restringido (con el rol de Asesor/a, solo mientras no esté restringido), pero no sus notas, documentos ni entradas vinculadas. Si la organización permite que la Guía lea las notas de los asuntos, también pueden ver las tres notas más recientes del asunto, con el mismo límite para el rol de Asesor/a. Si cualquier líder de campaña restringe el asunto, quienes te cubren como miembros del comité pierden el acceso. Quien sea líder de campaña y te cubra solo lo conserva si es líder de campaña del asunto, si tiene el rol de Administrador/a o presidencia de campaña o si recibió acceso a este asunto.`
          : `Timestamped worker proof attached to this issue. Visible to ${caseAudience}. People with the Advisor, Admin or campaign chair role in the organization can see the issue's details and history, even when it is restricted (the Advisor role only while it is not restricted), but not its notes, documents or attached entries. If the organization lets Guide read issue notes, they can also see the issue's three latest notes, with the same limit for the Advisor role. If a campaign lead restricts the issue, those committee members lose access. A campaign lead who covers you keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue.`}
      </Body>
      {loading ? <Body>{es ? 'Cargando…' : 'Loading…'}</Body> : null}
      {!loading && loadError ? (
        <Card>
          <Notice>{loadError}</Notice>
          <Button label={es ? 'Intentar de nuevo' : 'Try again'} variant="secondary" onPress={() => { void loadAttached(); }} />
        </Card>
      ) : null}
      {fileError ? <Notice>{fileError.text}</Notice> : null}
      {fileError?.retry ? <Button label={es ? 'Intentar de nuevo' : 'Try again'} accessibilityLabel={`${es ? 'Intentar de nuevo' : 'Try again'}: ${fileError.retry.filename}`} variant="secondary" busy={busyFileId === fileError.retry.id} onPress={() => { if (fileError.retry) void handleOpenFile(fileError.retry); }} /> : null}
      {entries.map((entry) => (
        <SharedMobileEntryCard
          key={entry.id}
          entry={entry}
          es={es}
          language={language}
          regionalFormats={regionalFormats}
          busyFileId={busyFileId}
          onOpenFile={(file) => { void handleOpenFile(file); }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  fileRow: {
    gap: spacing.xs,
  },
});
