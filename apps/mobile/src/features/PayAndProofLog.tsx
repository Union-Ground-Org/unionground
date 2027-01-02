import { randomUUID } from 'expo-crypto';
import { useClosedSheetWords } from '../lib/closedSheetWords';
import { defineRetainedSurface } from '../lib/resumeDraftHolder';
import { useStepUpText } from '../lib/stepUpText';
import { needsStepUp } from '../lib/sessionRestriction';
import { provesNothingSaved } from '../lib/typedTextStore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { TextInput } from '../components/Text';
import {
  NO_ENTRY_REQUEST,
  PAY_PROOF_ENTRY_KINDS,
  PAY_PROOF_LIMITS,
  entryRequest,
  entryTryFailed,
  filingCategoryForEntryKind,
  formatCaseReadableAudienceList,
  formatHourlyRateCents,
  payProofCaseType,
  payProofCaseTypeChoices,
  validateEvidenceLogDraft,
} from '../../../../src/features/payProofLog/payProofLog.js';
import { SHUT_OFF_AND_LEGAL_THREAT_SWITCH } from '../../../../src/lib/caseTypes.js';
import { zonedDateTimeInputToIso } from '../../../../src/lib/localDateTime.js';
import { formatZoneInstant, groupTimeZone } from '../../../../src/lib/zoneTime.js';
import { WageClaimDeadlinesCard } from '../components/WageClaimDeadlinesCard';
import { PAY_LOG_FILING_BUTTONS, WAGE_CLAIM_DEADLINES_SWITCH } from '../lib/wageClaimDeadlines';
import { BottomSheet } from '../components/BottomSheet';
import { StatusPill } from '../components/StatusPill';
import { Body, Button, ButtonRow, Card, Heading, Notice } from '../components/ui';
import { WHERE_TO_FILE_CATEGORIES, WHERE_TO_FILE_LABELS, WHERE_TO_FILE_OPENERS, type WhereToFileCategory } from '../lib/rightsReference';
import { useNativeUi } from '../lib/useNativeUi';
import { memberCaseTypeLabel } from '../lib/caseStepLabels';
import { useOrganizationCaseTypes } from '../services/organizationCaseTypes';
import { useApp } from '../state/AppProvider';
import { paySignalCopy } from '../lib/issueIntelligence';
import { useMemberOrganizationSwitchRead } from '../services/memberSwitches';
import type {
  EvidenceLogPayOffer,
  PayBand,
  PayRanges,
  EvidenceLogCaseSummary,
  EvidenceLogEntry,
  EvidenceLogEntryKind,
  EvidenceLogFile,
} from '../services/payProofLog';
import { EvidencePackSection } from './EvidencePackSection';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { captureShare } from '../lib/coveredShares';
import { useTheme } from '../theme/ThemeProvider';
import { radii, spacing } from '../theme/tokens';

// The log sheet can be left with a different title under each entry (#15526).
// Never retain the choice to copy private notes.
type CaseDraft = { title: string; phase: 'editing' | 'sending' | 'unconfirmed' | 'checked' };
type CaseDrafts = Record<string, CaseDraft>;
const caseTitles = defineRetainedSurface<CaseDrafts>('pay-log-case-titles');

function withoutTitle(drafts: CaseDrafts | null, id: string) {
  if (!drafts?.[id]) return drafts;
  const rest = { ...drafts };
  delete rest[id];
  return Object.keys(rest).length ? rest : null;
}

type FilingTopic = 'wage' | 'retaliation';
const FILING_TOPICS: readonly FilingTopic[] = ['wage', 'retaliation'];

const KIND_LABELS: Record<EvidenceLogEntryKind, [string, string]> = {
  hours: ['Hours worked', 'Horas trabajadas'],
  pay_offer: ['Pay offer', 'Oferta de pago'],
  pay_stub: ['Pay stub', 'Recibo de sueldo'],
  photo: ['Photo', 'Foto'],
  witness: ['Witness', 'Testigo'],
  incident: ['Incident', 'Incidente'],
  other: ['Other', 'Otro'],
};

const FIELD_ERRORS: Record<string, [string, string]> = {
  invalidKind: ['Choose what kind of entry you are recording.', 'Elige qué tipo de entrada estás registrando.'],
  titleRequired: ['Enter a short summary so you can find this entry later.', 'Escribe un resumen corto para encontrar esta entrada después.'],
  titleTooLong: ['Keep the summary to 200 characters or fewer on one line.', 'Usa 200 caracteres o menos en una sola línea.'],
  notesTooLong: ['Keep details to 4,000 characters or fewer.', 'Usa 4,000 caracteres o menos en los detalles.'],
  hoursInvalid: ['Enter hours worked between 0.01 and 24.', 'Escribe horas trabajadas entre 0.01 y 24.'],
  dateInvalid: ['Enter a valid date (YYYY-MM-DD).', 'Escribe una fecha válida (AAAA-MM-DD).'],
  dateInFuture: ['Date cannot be in the future.', 'La fecha no puede ser futura.'],
  facilityRequired: ['Enter the facility or worksite for this pay offer.', 'Escribe el centro o lugar de trabajo de esta oferta.'],
  facilityTooLong: ['Keep the facility name to 200 characters or fewer.', 'Usa 200 caracteres o menos para el centro.'],
  shiftDateRequired: ['Enter the shift date (YYYY-MM-DD).', 'Escribe la fecha del turno (AAAA-MM-DD).'],
  timeInvalid: ['Enter a valid clock time (HH:MM).', 'Escribe una hora válida (HH:MM).'],
  shiftEndBeforeStart: ['Shift end time must be different from shift start time.', 'La hora de fin debe ser diferente a la hora de inicio.'],
  roleRequired: ['Enter the role or job title for this pay offer.', 'Escribe el puesto o rol de esta oferta.'],
  roleTooLong: ['Keep the role to 120 characters or fewer.', 'Usa 120 caracteres o menos para el puesto.'],
  rateInvalid: ['Enter an hourly rate above zero (for example 48.50).', 'Escribe una tarifa por hora mayor que cero (por ejemplo 48.50).'],
  currencyInvalid: ['Enter a 3-letter currency code (for example USD).', 'Escribe un código de moneda de 3 letras (por ejemplo USD).'],
  agencyRequired: ['Enter the app or agency that made this offer.', 'Escribe la aplicación o agencia que hizo esta oferta.'],
  agencyTooLong: ['Keep the app or agency name to 160 characters or fewer.', 'Usa 160 caracteres o menos para la aplicación o agencia.'],
  witnessNameTooLong: ['Keep the witness name to 160 characters or fewer.', 'Usa 160 caracteres o menos para el nombre del testigo.'],
  witnessContactTooLong: ['Keep witness contact details to 200 characters or fewer.', 'Usa 200 caracteres o menos para el contacto del testigo.'],
};

const EMPTY_DRAFT = {
  entryKind: 'pay_offer' as EvidenceLogEntryKind,
  title: '',
  notes: '',
  workDate: '',
  hoursWorked: '',
  payOfferFacility: '',
  payOfferShiftDate: '',
  payOfferShiftStartTime: '',
  payOfferShiftEndTime: '',
  payOfferRole: '',
  payOfferRate: '',
  payOfferCurrency: 'USD',
  payOfferAgency: '',
  witnessName: '',
  witnessContact: '',
  // The tries that were not confirmed, each with its key (#15633).
  ...NO_ENTRY_REQUEST,
};

type ReferralProps = { fromFilingNotice?: boolean; onDismissFilingNotice?: () => void; onOpenWhereToFile?: (category: WhereToFileCategory) => void };

// #14375: Pay and proof lives inside Rights and stays
// completely invisible while features.rights.pay_and_proof_log is held or off.
export function PayAndProofLogSection(props: ReferralProps) {
  const enabled = useMemberOrganizationSwitchRead('features.rights.pay_and_proof_log', false) === true;
  if (!enabled) return null;
  return <PayAndProofLogContent {...props} />;
}

function OfferComparison({ entryId, offer }: { entryId: string; offer: EvidenceLogPayOffer }) {
  const { language } = useNativeUi();
  const es = language === 'es';
  const writer = useBusinessWriter();
  const [result, setResult] = useState<PayRanges | null>(null);
  const [retry, setRetry] = useState<{ include: boolean | null } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(true);
  const busy = useRef(false);
  const writerRef = useRef(writer);
  useEffect(() => { writerRef.current = writer; }, [writer]);

  const compare = useCallback(async (include: boolean | null) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setRetry(null);
    setConfirmed(false);
    try {
      const { mobilePayOfferRanges } = await import('../services/payProofLog');
      setResult(await mobilePayOfferRanges(writerRef.current, entryId, include));
      setConfirmed(include !== null);
    } catch {
      setResult(null);
      setRetry({ include });
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, [entryId]);
  useEffect(() => { void compare(null); }, [compare]);

  function band(value: PayBand | null) {
    if (!value) return es
      ? 'Oculto por privacidad hasta que participen al menos 5 personas.'
      : 'Hidden to protect privacy until at least 5 workers opt in.';
    const money = new Intl.NumberFormat(language, {
      style: 'currency', currency: offer.currency, maximumFractionDigits: 0,
    });
    const label = value.middle ? (es ? 'Banda central' : 'Middle band') : (es ? 'Rango redondeado' : 'Rounded range');
    return `${label}: ${money.format(value.lowCents / 100)}–${money.format(value.highCents / 100)}`;
  }

  if (pending) return <Body>{es ? 'Consultando los rangos de pago…' : 'Checking pay ranges…'}</Body>;
  if (retry) return <>
    <Notice>{es ? 'El servidor no confirmó los rangos de pago ni tu elección. Tu entrada sigue aquí.'
      : 'The server did not confirm the pay ranges or your choice. Your entry is still here.'}</Notice>
    <Button label={es ? 'Volver a intentar' : 'Try again'} onPress={() => { void compare(retry.include); }} />
  </>;
  if (!result) return null;
  return <>
    <Body>{es ? 'Este turno' : 'This shift'}: {offer.shiftStart && offer.shiftEnd ? band(result.shift)
      : (es ? 'Oculto porque falta la hora de inicio o fin del turno.' : 'Hidden because this offer lacks a shift start or end time.')}</Body>
    <Body>{es ? 'Este centro, de lunes a domingo' : 'This facility, Monday to Sunday'}: {band(result.week)}</Body>
    <Body>{es
      ? 'Los trabajadores de tu organización con una oferta similar ven el pago por hora redondeado para el mismo centro, puesto y aplicación o agencia. No se muestran nombres ni ofertas individuales. Puedes retirar tu oferta y conservar la entrada.'
      : 'Workers of your organization with a matching offer see rounded hourly pay for the same facility, role and app or agency. No names or individual offers. You can withdraw and keep your entry.'}</Body>
    <Button label={result.included
      ? (es ? 'Retirar de los rangos de pago anónimos' : 'Withdraw from anonymous pay ranges')
      : (es ? 'Añadir a los rangos de pago anónimos' : 'Add to anonymous pay ranges')}
      variant="secondary" selected={result.included} onPress={() => { void compare(!result.included); }} />
    {confirmed ? <View accessibilityLiveRegion="polite"><Body>{result.included
      ? (es ? 'Se incluyó esta oferta.' : 'This offer is included.')
      : (es ? 'Oferta retirada. Tu entrada sigue aquí.' : 'Offer withdrawn. Your entry is still here.')}</Body></View> : null}
  </>;
}

function PayAndProofLogContent({ fromFilingNotice = false, onDismissFilingNotice, onOpenWhereToFile }: ReferralProps) {
  const packEnabled = useMemberOrganizationSwitchRead('features.rights.evidence_pack', false) === true;
  const patternsEnabled = useMemberOrganizationSwitchRead('features.intelligence.pay_practice_signals', false) === true;
  const signalsEnabled = useMemberOrganizationSwitchRead('features.intelligence.issue_signals', false) === true;
  const rangesEnabled = useMemberOrganizationSwitchRead('features.rights.pay_offer_ranges', false) === true;
  const [comparisonId, setComparisonId] = useState<string | null>(null);
  const { language, regionalFormats, catalogLabel } = useNativeUi();
  const es = language === 'es';
  const theme = useTheme();
  const writer = useBusinessWriter();
  // The organization's active case types; Account shut off and Legal threat
  // stay hidden while their held switch is off (#14575).
  const app = useApp();
  const caseTypeCatalog = useOrganizationCaseTypes(app);
  const shutOffEnabled = useMemberOrganizationSwitchRead(SHUT_OFF_AND_LEGAL_THREAT_SWITCH, false) === true;
  const caseTypeOptions: string[] = useMemo((): string[] => payProofCaseTypeChoices(caseTypeCatalog, shutOffEnabled), [caseTypeCatalog, shutOffEnabled]);
  const filingEnabled = useMemberOrganizationSwitchRead(WAGE_CLAIM_DEADLINES_SWITCH, false) === true;
  const [filing, setFiling] = useState<{ id: string; topic: FilingTopic } | null>(null);

  // The switches can resolve after mount. An explicit close takes precedence.
  const [sheetChoice, setSheetOpen] = useState<boolean | null>(null);
  const sheetOpen = sheetChoice ?? (fromFilingNotice && filingEnabled);
  const [serverEnabled, setServerEnabled] = useState(true);
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [entries, setEntries] = useState<EvidenceLogEntry[]>([]);
  const [cases, setCases] = useState<EvidenceLogCaseSummary[]>([]);
  const [timeZone, setTimeZone] = useState<string | null>(null);
  const [filterKind, setFilterKind] = useState<'all' | EvidenceLogEntryKind>('all');
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<{ before: string; beforeId: string | null } | null>(null);
  const [totalCount, setTotalCount] = useState(0);
  const [countsByKind, setCountsByKind] = useState<Record<string, number>>({});

  const [draft, setDraft] = useState({ ...EMPTY_DRAFT });
  const draftNow = useRef(draft);
  draftNow.current = draft;
  // Back in the open log, where it was typed (#15526).
  const typedSend = useStepUpText<typeof draft>('pay-log-entry',
    () => (Object.entries(draft).some(([key, value]) => key !== 'entryKind' && key !== 'payOfferCurrency' && !(key in NO_ENTRY_REQUEST) && value !== '') ? draft : null),
    (kept) => { setDraft(kept); setSheetOpen(true); });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveConfirm, setSaveConfirm] = useState<string | null>(null);

  const [busyEntryId, setBusyEntryId] = useState<string | null>(null);
  const [entryFeedback, setEntryFeedback] = useState<Record<string, { error: boolean; text: string }>>({});
  // Consent belongs only to the open form for this entry, never to its next case.
  const [caseOptions, setCaseOptions] = useState<{ entryId: string; includeNotes: boolean } | null>(null);
  const [titles, changeTitles] = useClosedSheetWords(caseTitles, app.sharedDemoVisit?.key ?? 'log', 'member-chapter');
  const titlesNow = useRef(titles);
  titlesNow.current = titles;
  const attaching = useRef(new Set<string>());
  const [newCaseType, setNewCaseType] = useState('Pay');
  const [archiveConfirmFor, setArchiveConfirmFor] = useState<string | null>(null);

  const openButtonRef = useRef<View>(null);
  const [choosingFor, setChoosingFor] = useState<string | null>(null);
  const pendingReferral = useRef<WhereToFileCategory | null>(null);
  useEffect(() => { if (sheetOpen) pendingReferral.current = null; }, [sheetOpen]);

  function closeLog() {
    setSheetOpen(false);
    setCaseOptions(null);
    if (fromFilingNotice) onDismissFilingNotice?.();
  }

  function openReferral(category: WhereToFileCategory) {
    // Wait for the log modal to leave before presenting the directory.
    pendingReferral.current = category;
    closeLog();
  }
  const loadGen = useRef(0);
  const loadLog = useCallback(async (opts?: {
    kind?: 'all' | EvidenceLogEntryKind;
    append?: boolean;
    cursor?: { before: string; beforeId: string | null } | null;
  }) => {
    const kind = opts?.kind ?? filterKind;
    const append = opts?.append === true;
    const cursor = opts?.cursor ?? null;
    const gen = ++loadGen.current;
    const beforeRead = titlesNow.current;
    if (append) setLoadingOlder(true);
    else setLoading(true);
    setLoadError(null);
    try {
      const { loadMobileEvidenceLog } = await import('../services/payProofLog');
      const payload = await loadMobileEvidenceLog({
        kind: kind === 'all' ? null : kind,
        limit: 50,
        before: cursor?.before ?? null,
        beforeId: cursor?.beforeId ?? null,
      });
      if (loadGen.current !== gen) return;
      if (!payload.enabled) {
        setServerEnabled(false);
        setEntries([]);
        setCases([]);
        setHasMore(false);
        setNextCursor(null);
        setTotalCount(0);
        setCountsByKind({});
      } else {
        setServerEnabled(true);
        setCaseOptions((open) => open && payload.entries.some((entry) => entry.id === open.entryId && entry.attachedCaseId)
          ? null : open);
        // Only a read begun after the lost answer, containing this very entry,
        // can release its retry. A failed read or another page settles nothing.
        if (beforeRead) changeTitles((current) => {
          if (!current) return current;
          let next: CaseDrafts | null = current;
          for (const entry of payload.entries) {
            const prior = beforeRead[entry.id];
            if (!prior || current[entry.id] !== prior) continue;
            // The link can appear after an earlier check found nothing.
            if (entry.attachedCaseId && (prior.phase === 'unconfirmed' || prior.phase === 'checked')) {
              next = withoutTitle(next, entry.id);
            } else if (!entry.attachedCaseId && prior.phase === 'unconfirmed') {
              next = { ...next, [entry.id]: { ...prior, phase: 'checked' } };
            }
          }
          return next;
        });
        setEntries((current) => {
          if (!append) return payload.entries;
          const seen = new Set(current.map((item) => item.id));
          return [...current, ...payload.entries.filter((item) => !seen.has(item.id))];
        });
        if (!append) setCases(payload.cases);
        setTimeZone(payload.timeZone);
        setHasMore(payload.hasMore === true);
        setNextCursor(payload.hasMore === true && payload.nextBefore
          ? { before: payload.nextBefore, beforeId: payload.nextBeforeId }
          : null);
        setTotalCount(typeof payload.totalCount === 'number' ? payload.totalCount : payload.entries.length);
        if (payload.countsByKind && Object.keys(payload.countsByKind).length > 0) {
          setCountsByKind(payload.countsByKind);
        } else if (!append && kind === 'all') {
          const derived: Record<string, number> = {};
          for (const item of payload.entries) derived[item.entryKind] = (derived[item.entryKind] || 0) + 1;
          setCountsByKind(derived);
        }
      }
    } catch {
      if (loadGen.current !== gen) return;
      setLoadError(es
        ? 'No se pudo cargar tu registro de pago y pruebas. Revisa tu conexión e inténtalo de nuevo.'
        : 'Could not load your pay and proof log. Check your connection and try again.');
    } finally {
      if (loadGen.current === gen) {
        setLoading(false);
        setLoadingOlder(false);
      }
    }
  }, [es, filterKind, changeTitles]);

  useEffect(() => {
    if (sheetOpen) void loadLog({ kind: filterKind, append: false, cursor: null });
  }, [sheetOpen, filterKind, loadLog]);

  if (!serverEnabled) return null;

  const activeZone: string = groupTimeZone(timeZone);
  const caseAudience: string = formatCaseReadableAudienceList(language);
  const pickText = (pair: [string, string]) => pair[es ? 1 : 0];
  const errText = (token?: string) => (token && FIELD_ERRORS[token] ? pickText(FIELD_ERRORS[token]) : null);
  const renderFieldError = (token?: string) => {
    const message = errText(token);
    return message ? <Notice>{message}</Notice> : null;
  };

  const inputStyle = [
    styles.input,
    { borderColor: theme.border, color: theme.foreground, backgroundColor: theme.card },
  ];

  function updateField<K extends keyof typeof EMPTY_DRAFT>(key: K, value: (typeof EMPTY_DRAFT)[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
    if (saveError) setSaveError(null);
  }

  function noteEntry(entryId: string, error: boolean, text: string) {
    setEntryFeedback((current) => ({ ...current, [entryId]: { error, text } }));
  }

  async function handleSave() {
    setSaveConfirm(null);
    setSaveError(null);
    const validated = validateEvidenceLogDraft(draft, {
      resolveZonedDateTime: (localValue: string) => zonedDateTimeInputToIso(localValue, activeZone),
      timeZone: activeZone,
    });
    if (!validated.ok || !validated.payload) {
      setFieldErrors(validated.errors as Record<string, string>);
      setSaveError(es ? 'Corrige los campos marcados antes de guardar.' : 'Fix the highlighted fields before saving.');
      return;
    }
    setSaving(true);
    setFieldErrors({});
    const { payload } = validated;
    const { again, words, requestKey, requests } = entryRequest(draft, payload, randomUUID);
    const sent: typeof draft = { ...draft, requests };
    setDraft((current) => ({ ...current, requests }));
    try {
      const created = await typedSend((typed) => Object.entries(sent).every(([key, value]) => key in NO_ENTRY_REQUEST || typed[key as keyof typeof draft] === value), async () => {
        const { createMobileEvidenceLogEntry } = await import('../services/payProofLog');
        return createMobileEvidenceLogEntry(writer, payload, requestKey);
      });
      if (filterKind === 'all' || filterKind === created.entryKind) {
        setEntries((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      }
      // An entry sent again may be counted already: the list says.
      if (again) void loadLog();
      else {
        setTotalCount((count) => count + 1);
        setCountsByKind((counts) => ({
          ...counts,
          [created.entryKind]: (counts[created.entryKind] || 0) + 1,
        }));
      }
      // What was typed while this entry saved stays, as the start of the next one,
      // and the confirmation says that it is not in the saved entry.
      const typedSince = Object.entries(draftNow.current).some(([key, value]) => key !== 'entryKind' && value !== sent[key as keyof typeof draft]);
      setDraft((current) => Object.fromEntries(Object.entries(current).map(([key, value]) => [
        key, key === 'entryKind' || value !== sent[key as keyof typeof draft] ? value : EMPTY_DRAFT[key as keyof typeof EMPTY_DRAFT],
      ])) as typeof draft);
      const stamped = formatZoneInstant(created.recordedAt, language, groupTimeZone(created.timeZone || activeZone), regionalFormats) ?? '';
      setSaveConfirm((es
        ? `Entrada guardada con hora del servidor: ${stamped}.`
        : `Entry saved with server timestamp ${stamped}.`)
        + (!typedSince ? '' : es ? ' Lo que escribiste después no está en la entrada guardada.' : ' What you typed since then is not in the saved entry.'));
    } catch (error) {
      // Without an answer the entry may be saved: the list shows it, and the
      // kept key makes the next press safe, unless a try of these words had to
      // go without one.
      const refused = needsStepUp(error) || provesNothingSaved(error);
      const failed = entryTryFailed(sent, words, error);
      setDraft((current) => ({ ...current, requests: failed.requests }));
      if (refused) {
        setSaveError((es
          ? 'No se pudo guardar tu entrada. Tu texto sigue aquí — inténtalo de nuevo.'
          : 'Could not save your entry. Your text is still here — try again.')
          + (!failed.check ? '' : es ? ' Revisa antes tus entradas: es posible que un intento anterior se haya guardado.' : ' Check your entries first: an earlier try may have been saved.'));
        return;
      }
      setSaveError((es ? 'No pudimos confirmar que se guardara. Tu texto sigue aquí. ' : 'We couldn’t confirm this was saved. Your text is still here. ')
        + (failed.safe
          ? (es ? 'Si la guardas otra vez sin cambios, no se creará otra entrada.' : 'Saving it again without changes won’t make a second entry.')
          : (es ? 'Revisa tus entradas antes de intentarlo de nuevo.' : 'Check your entries before you try again.')));
      void loadLog();
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleShare(entry: EvidenceLogEntry) {
    const nextShared = !entry.sharedWithSteward;
    if (!nextShared && entry.attachedCaseId) {
      noteEntry(entry.id, true, es
        ? 'Desvincula esta entrada de su asunto antes de volver a hacerla privada.'
        : 'Detach this entry from its issue before making it private again.');
      return;
    }
    setBusyEntryId(entry.id);
    try {
      const { setMobileEvidenceLogShare } = await import('../services/payProofLog');
      const updated = await setMobileEvidenceLogShare(writer, entry.id, nextShared);
      setEntries((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      noteEntry(entry.id, false, nextShared
        ? (es ? 'Compartido con los miembros del comité que te cubren.' : 'Shared with the committee members who cover you.')
        : (es ? 'Esta entrada vuelve a ser solo para ti.' : 'This entry is private to you again.'));
    } catch {
      noteEntry(entry.id, true, es ? 'No se pudo actualizar el permiso de compartir.' : 'Could not update sharing. Try again.');
    } finally {
      setBusyEntryId(null);
    }
  }

  async function handleAttachCase(entry: EvidenceLogEntry, caseId: string | null) {
    const previous = titles?.[entry.id];
    const title = previous?.title ?? entry.title;
    if (attaching.current.has(entry.id) || previous?.phase === 'sending' || previous?.phase === 'unconfirmed'
      || (!caseId && !title.trim())) return;
    attaching.current.add(entry.id);
    setEntryFeedback((current) => {
      const next = { ...current };
      delete next[entry.id];
      return next;
    });
    const sent: CaseDraft = { title, phase: 'sending' };
    if (!caseId) changeTitles((now) => ({ ...now, [entry.id]: sent }));
    setBusyEntryId(entry.id);
    try {
      const { attachMobileEvidenceLogToCase } = await import('../services/payProofLog');
      const updated = await attachMobileEvidenceLogToCase(writer, {
        entryId: entry.id,
        caseId,
        newCaseTitle: caseId ? null : title.trim(),
        newCaseType: payProofCaseType(caseTypeOptions, newCaseType),
        includeNotes: !caseId && caseOptions?.entryId === entry.id && caseOptions.includeNotes,
      });
      if (updated.id !== entry.id || !updated.attachedCaseId) throw new Error('Missing issue link');
      changeTitles((now) => now?.[entry.id] === (caseId ? previous : sent) ? withoutTitle(now, entry.id) : now);
      setEntries((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      if (updated.attachedCase) {
        setCases((current) => [updated.attachedCase!, ...current.filter((c) => c.id !== updated.attachedCase!.id)]);
      }
      setCaseOptions((open) => open?.entryId === entry.id ? null : open);
      noteEntry(entry.id, false, updated.alreadyAttached
        ? es ? 'Esta entrada ya tiene un asunto, así que no se abrió otro. Revisa ese asunto para ver si tiene lo que escribiste.' : 'This entry already has an issue, so no second one was opened. Check that issue to see if it has what you typed.'
        : es ? 'Entrada vinculada a tu asunto.' : 'Entry attached to your issue.');
    } catch (error) {
      if (!caseId) {
        const refused = needsStepUp(error) || provesNothingSaved(error);
        const phase = refused ? previous?.phase ?? 'editing' : 'unconfirmed';
        changeTitles((now) => now?.[entry.id] === sent ? { ...now, [entry.id]: { title, phase } } : now);
        if (!refused) return;
      }
      noteEntry(entry.id, true, es ? 'No se pudo vincular esta entrada a un asunto. Inténtalo de nuevo.' : 'Could not attach this entry to an issue. Try again.');
    } finally {
      attaching.current.delete(entry.id);
      setBusyEntryId((current) => current === entry.id ? null : current);
    }
  }

  async function handleDetachCase(entry: EvidenceLogEntry) {
    setBusyEntryId(entry.id);
    try {
      const { detachMobileEvidenceLogFromCase } = await import('../services/payProofLog');
      const updated = await detachMobileEvidenceLogFromCase(writer, entry.id);
      setEntries((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      noteEntry(entry.id, false, es ? 'Desvinculada del asunto.' : 'Detached from the issue.');
    } catch {
      noteEntry(entry.id, true, es ? 'No se pudo desvincular del asunto. Inténtalo de nuevo.' : 'Could not detach from the issue. Try again.');
    } finally {
      setBusyEntryId(null);
    }
  }

  async function handleAttachFile(entry: EvidenceLogEntry) {
    setBusyEntryId(entry.id);
    try {
      const [{ pickAuthorizedDocument }, { uploadMobileEvidenceLogFile }] = await Promise.all([
        import('../services/attachments'),
        import('../services/payProofLog'),
      ]);
      const candidate = await pickAuthorizedDocument();
      if (!candidate) return;
      const confirmed = await uploadMobileEvidenceLogFile(writer, entry.id, candidate);
      setEntries((current) => current.map((item) => (
        item.id === entry.id
          ? { ...item, files: [...item.files.filter((f) => f.id !== confirmed.id), confirmed] }
          : item
      )));
      noteEntry(entry.id, false, es ? 'Archivo cifrado, verificado y adjuntado.' : 'File encrypted, scanned and attached.');
    } catch {
      noteEntry(entry.id, true, es ? 'No se pudo adjuntar el archivo. Inténtalo de nuevo.' : 'Could not attach this file. Try again.');
    } finally {
      setBusyEntryId(null);
    }
  }

  async function handleOpenFile(entryId: string, file: EvidenceLogFile) {
    setBusyEntryId(entryId);
    try {
      const present = captureShare();
      const { openMobileEvidenceLogFile } = await import('../services/payProofLog');
      await openMobileEvidenceLogFile(writer, file, present);
    } catch {
      noteEntry(entryId, true, es ? 'No se pudo abrir este archivo.' : 'Could not open this file. Try again.');
    } finally {
      setBusyEntryId(null);
    }
  }

  async function handleRemoveFile(entryId: string, fileId: string) {
    setBusyEntryId(entryId);
    try {
      const { removeMobileEvidenceLogFile } = await import('../services/payProofLog');
      await removeMobileEvidenceLogFile(writer, fileId);
      setEntries((current) => current.map((item) => (
        item.id === entryId ? { ...item, files: item.files.filter((f) => f.id !== fileId) } : item
      )));
      noteEntry(entryId, false, es ? 'Archivo quitado.' : 'File removed.');
    } catch {
      noteEntry(entryId, true, es ? 'No se pudo quitar este archivo.' : 'Could not remove this file.');
    } finally {
      setBusyEntryId(null);
    }
  }

  async function handleArchive(entry: EvidenceLogEntry) {
    setBusyEntryId(entry.id);
    try {
      const { archiveMobileEvidenceLogEntry } = await import('../services/payProofLog');
      await archiveMobileEvidenceLogEntry(writer, entry.id);
      changeTitles((now) => withoutTitle(now, entry.id));
      setComparisonId(null);
      setEntries((current) => current.filter((item) => item.id !== entry.id));
      setTotalCount((count) => Math.max(0, count - 1));
      setCountsByKind((counts) => ({
        ...counts,
        [entry.entryKind]: Math.max(0, (counts[entry.entryKind] || 0) - 1),
      }));
      setArchiveConfirmFor(null);
      setSaveConfirm(es ? 'Entrada y archivos eliminados.' : 'Entry and its files deleted.');
    } catch {
      noteEntry(entry.id, true, es ? 'No se pudo eliminar esta entrada.' : 'Could not delete this entry.');
    } finally {
      setBusyEntryId(null);
    }
  }

  const sectionTitle = es ? 'Pago y pruebas' : 'Pay and proof';

  return (
    <View style={{ gap: spacing.sm }} testID="pay-and-proof-section">
      <Heading level={2}>{sectionTitle}</Heading>
      <Body muted fitWords>
        {es
          ? 'Registra horas, ofertas de pago, recibos, fotos, testigos e incidentes en privado con marca de tiempo del servidor.'
          : 'Record hours, pay offers, pay stubs, photos, witnesses and incidents privately with a server timestamp.'}
      </Body>
      <Button
        focusRef={openButtonRef}
        testID="pay-and-proof-open"
        label={es ? 'Abrir registro de pago y pruebas' : 'Open Pay and proof log'}
        variant="secondary"
        onPress={() => setSheetOpen(true)}
      />

      <BottomSheet
        open={sheetOpen}
        title={sectionTitle}
        onClose={closeLog}
        onClosed={() => {
          const category = pendingReferral.current;
          pendingReferral.current = null;
          setChoosingFor(null);
          if (category) onOpenWhereToFile?.(category);
        }}
        returnFocusRef={openButtonRef}
        testID="pay-and-proof-sheet"
      >
        <View style={{ gap: spacing.md }}>
          <Body muted fitWords>
            {es
              ? 'Privado por defecto: nadie más en Union Ground ni tu empleador puede ver tus entradas hasta que decidas compartir una.'
              : 'Private by default: nobody else in Union Ground or your employer can see your entries until you choose to share one.'}
          </Body>

          <Card>
            <View style={{ gap: spacing.sm }}>
              <Heading level={3}>{es ? 'Registrar una entrada nueva' : 'Record a new entry'}</Heading>
              <Body muted>{es ? '¿Qué estás registrando?' : 'What are you recording?'}</Body>
              <ButtonRow accessibilityRole="radiogroup" accessibilityLabel={es ? 'Tipo de entrada' : 'Entry kind'}>
                {(PAY_PROOF_ENTRY_KINDS as readonly EvidenceLogEntryKind[]).map((kind) => (
                  <Button
                    key={kind}
                    label={pickText(KIND_LABELS[kind])}
                    variant="secondary"
                    selected={draft.entryKind === kind}
                    onPress={() => updateField('entryKind', kind)}
                  />
                ))}
              </ButtonRow>

              <Body>{es ? 'Resumen corto (1–200 caracteres)' : 'Short summary (1–200 characters)'}</Body>
              <TextInput
                keyboardAppearance={theme.appearance}
                testID="pay-proof-title-input"
                accessibilityLabel={es ? 'Resumen corto' : 'Short summary'}
                value={draft.title}
                onChangeText={(value) => updateField('title', value)}
                placeholder={es ? 'Ej.: Oferta de turno nocturno' : 'For example: Night shift offer'}
                placeholderTextColor={theme.mutedForeground}
                style={inputStyle}
              />
              {renderFieldError(fieldErrors.title)}

              {draft.entryKind === 'hours' ? (
                <>
                  <Body>{es ? 'Fecha de trabajo (AAAA-MM-DD, opcional)' : 'Work date (YYYY-MM-DD, optional)'}</Body>
                  <TextInput
                    keyboardAppearance={theme.appearance}
                    accessibilityLabel={es ? 'Fecha de trabajo' : 'Work date'}
                    value={draft.workDate}
                    onChangeText={(value) => updateField('workDate', value)}
                    placeholder="2026-12-14"
                    placeholderTextColor={theme.mutedForeground}
                    style={inputStyle}
                  />
                  {renderFieldError(fieldErrors.workDate)}
                  <Body>{es ? 'Horas trabajadas (0.01–24, opcional)' : 'Hours worked (0.01–24, optional)'}</Body>
                  <TextInput
                    keyboardAppearance={theme.appearance}
                    accessibilityLabel={es ? 'Horas trabajadas' : 'Hours worked'}
                    keyboardType="decimal-pad"
                    value={draft.hoursWorked}
                    onChangeText={(value) => updateField('hoursWorked', value)}
                    placeholder="8.5"
                    placeholderTextColor={theme.mutedForeground}
                    style={inputStyle}
                  />
                  {renderFieldError(fieldErrors.hoursWorked)}
                </>
              ) : null}

              {draft.entryKind === 'pay_offer' ? (
                <>
                  <Body>{es ? 'Centro o lugar de trabajo (obligatorio, máx. 200)' : 'Facility or worksite (required, max 200)'}</Body>
                  <TextInput
                    keyboardAppearance={theme.appearance}
                    testID="pay-proof-facility-input"
                    accessibilityLabel={es ? 'Centro o lugar de trabajo' : 'Facility or worksite'}
                    value={draft.payOfferFacility}
                    onChangeText={(value) => updateField('payOfferFacility', value)}
                    placeholderTextColor={theme.mutedForeground}
                    style={inputStyle}
                  />
                  {renderFieldError(fieldErrors.payOfferFacility)}

                  <Body>{es ? 'Aplicación o agencia (obligatorio, máx. 160)' : 'App or agency (required, max 160)'}</Body>
                  <TextInput
                    keyboardAppearance={theme.appearance}
                    testID="pay-proof-agency-input"
                    accessibilityLabel={es ? 'Aplicación o agencia' : 'App or agency'}
                    value={draft.payOfferAgency}
                    onChangeText={(value) => updateField('payOfferAgency', value)}
                    placeholderTextColor={theme.mutedForeground}
                    style={inputStyle}
                  />
                  {renderFieldError(fieldErrors.payOfferAgency)}

                  <Body>{es ? 'Puesto o rol (obligatorio, máx. 120)' : 'Role or job title (required, max 120)'}</Body>
                  <TextInput
                    keyboardAppearance={theme.appearance}
                    testID="pay-proof-role-input"
                    accessibilityLabel={es ? 'Puesto o rol' : 'Role or job title'}
                    value={draft.payOfferRole}
                    onChangeText={(value) => updateField('payOfferRole', value)}
                    placeholderTextColor={theme.mutedForeground}
                    style={inputStyle}
                  />
                  {renderFieldError(fieldErrors.payOfferRole)}

                  <Body>{es ? 'Tarifa por hora ofrecida (ej.: 48.50)' : 'Offered hourly rate (for example 48.50)'}</Body>
                  <TextInput
                    keyboardAppearance={theme.appearance}
                    testID="pay-proof-rate-input"
                    accessibilityLabel={es ? 'Tarifa por hora ofrecida' : 'Offered hourly rate'}
                    keyboardType="decimal-pad"
                    value={draft.payOfferRate}
                    onChangeText={(value) => updateField('payOfferRate', value)}
                    placeholder="48.50"
                    placeholderTextColor={theme.mutedForeground}
                    style={inputStyle}
                  />
                  {renderFieldError(fieldErrors.payOfferRate)}

                  <Body>{es ? 'Fecha del turno (AAAA-MM-DD, obligatorio)' : 'Shift date (YYYY-MM-DD, required)'}</Body>
                  <TextInput
                    keyboardAppearance={theme.appearance}
                    testID="pay-proof-shift-date-input"
                    accessibilityLabel={es ? 'Fecha del turno' : 'Shift date'}
                    value={draft.payOfferShiftDate}
                    onChangeText={(value) => updateField('payOfferShiftDate', value)}
                    placeholder="2026-12-14"
                    placeholderTextColor={theme.mutedForeground}
                    style={inputStyle}
                  />
                  {renderFieldError(fieldErrors.payOfferShiftDate)}

                  <Body>{es ? 'Hora de inicio (HH:MM, opcional)' : 'Shift start time (HH:MM, optional)'}</Body>
                  <TextInput
                    keyboardAppearance={theme.appearance}
                    accessibilityLabel={es ? 'Hora de inicio del turno' : 'Shift start time'}
                    value={draft.payOfferShiftStartTime}
                    onChangeText={(value) => updateField('payOfferShiftStartTime', value)}
                    placeholder="19:00"
                    placeholderTextColor={theme.mutedForeground}
                    style={inputStyle}
                  />
                  {renderFieldError(fieldErrors.payOfferShiftStartTime)}

                  <Body>{es ? 'Hora de fin (HH:MM, opcional)' : 'Shift end time (HH:MM, optional)'}</Body>
                  <Body muted>
                    {es
                      ? 'Los turnos nocturnos (por ejemplo 19:00 a 07:00) terminan a la mañana siguiente.'
                      : 'Overnight shifts (for example 19:00 to 07:00) end the next morning.'}
                  </Body>
                  <TextInput
                    keyboardAppearance={theme.appearance}
                    accessibilityLabel={es ? 'Hora de fin del turno' : 'Shift end time'}
                    value={draft.payOfferShiftEndTime}
                    onChangeText={(value) => updateField('payOfferShiftEndTime', value)}
                    placeholder="07:00"
                    placeholderTextColor={theme.mutedForeground}
                    style={inputStyle}
                  />
                  {renderFieldError(fieldErrors.payOfferShiftEndTime)}
                </>
              ) : null}

              {draft.entryKind === 'witness' ? (
                <>
                  <Body>{es ? 'Nombre del testigo (opcional, máx. 160)' : 'Witness name (optional, max 160)'}</Body>
                  <TextInput
                    keyboardAppearance={theme.appearance}
                    accessibilityLabel={es ? 'Nombre del testigo' : 'Witness name'}
                    value={draft.witnessName}
                    onChangeText={(value) => updateField('witnessName', value)}
                    placeholderTextColor={theme.mutedForeground}
                    style={inputStyle}
                  />
                  <Body>{es ? 'Cómo contactarlo (opcional, máx. 200)' : 'How to reach them (optional, max 200)'}</Body>
                  <TextInput
                    keyboardAppearance={theme.appearance}
                    accessibilityLabel={es ? 'Contacto del testigo' : 'Witness contact'}
                    value={draft.witnessContact}
                    onChangeText={(value) => updateField('witnessContact', value)}
                    placeholderTextColor={theme.mutedForeground}
                    style={inputStyle}
                  />
                </>
              ) : null}

              <Body>{es ? 'Detalles (opcional, hasta 4,000 caracteres)' : 'Details (optional, up to 4,000 characters)'}</Body>
              <TextInput
                keyboardAppearance={theme.appearance}
                accessibilityLabel={es ? 'Detalles' : 'Details'}
                multiline
                value={draft.notes}
                onChangeText={(value) => updateField('notes', value)}
                placeholderTextColor={theme.mutedForeground}
                style={[...inputStyle, { minHeight: 80, textAlignVertical: 'top' }]}
              />
              {renderFieldError(fieldErrors.notes)}

              <Button
                testID="pay-proof-save"
                label={saving ? (es ? 'Guardando…' : 'Saving…') : (es ? 'Guardar entrada' : 'Save entry')}
                busy={saving}
                onPress={() => { void handleSave(); }}
              />
              {saveError ? (
                <>
                  <Notice>{saveError}</Notice>
                  <Button label={es ? 'Intentar de nuevo' : 'Try again'} variant="secondary" busy={saving} onPress={() => { void handleSave(); }} />
                </>
              ) : null}
              {saveConfirm ? <Body fitWords>{saveConfirm}</Body> : null}
            </View>
          </Card>

          <ButtonRow accessibilityRole="radiogroup" accessibilityLabel={es ? 'Filtrar por tipo' : 'Filter by kind'}>
            <Button
              label={`${es ? 'Todos los tipos' : 'All kinds'} (${totalCount})`}
              variant="secondary"
              selected={filterKind === 'all'}
              onPress={() => setFilterKind('all')}
            />
            {(PAY_PROOF_ENTRY_KINDS as readonly EvidenceLogEntryKind[]).map((kind) => (
              <Button
                key={kind}
                label={`${pickText(KIND_LABELS[kind])} (${countsByKind[kind] || 0})`}
                variant="secondary"
                selected={filterKind === kind}
                onPress={() => setFilterKind(kind)}
              />
            ))}
          </ButtonRow>

          {loading ? <Body>{es ? 'Cargando tu registro…' : 'Loading your log…'}</Body> : null}
          {!loading && loadError ? (
            <Card>
              <Notice>{loadError}</Notice>
              <Button label={es ? 'Intentar de nuevo' : 'Try again'} onPress={() => { void loadLog({ kind: filterKind, append: false, cursor: null }); }} />
            </Card>
          ) : null}
          {!loading && !loadError && entries.length === 0 ? (
            <Body muted>
              {totalCount > 0
                ? (es ? 'Ninguna entrada coincide con ese tipo.' : 'No entries match that kind.')
                : (es ? 'Todavía no hay entradas registradas.' : 'No entries recorded yet.')}
            </Body>
          ) : null}

          {sheetOpen && packEnabled && !loading && !loadError && entries.length > 0 ? (
            <EvidencePackSection key={filterKind} entries={entries} writer={writer} />
          ) : null}
          {entries.map((entry) => {
            const zone: string = groupTimeZone(entry.timeZone || activeZone);
            const recorded = formatZoneInstant(entry.recordedAt, language, zone, regionalFormats) ?? '';
            const caseDraft = titles?.[entry.id];
            const options = caseOptions?.entryId === entry.id ? caseOptions : null;
            const newCaseTitle = caseDraft?.title ?? entry.title;
            const busy = busyEntryId === entry.id || caseDraft?.phase === 'sending';
            const fb = entryFeedback[entry.id];
            const category = filingCategoryForEntryKind(entry.entryKind);
            return (
              <Card key={entry.id}>
                <View style={{ gap: spacing.xs }}>
                  <View style={styles.rowBetween}>
                    <StatusPill label={pickText(KIND_LABELS[entry.entryKind])} tone="neutral" />
                    <StatusPill
                      label={entry.sharedWithSteward
                        ? (es ? 'Compartido con el comité' : 'Shared with the committee')
                        : (es ? 'Privado — solo tú' : 'Private — only you')}
                      tone={entry.sharedWithSteward ? 'ok' : 'neutral'}
                    />
                  </View>
                  <Heading level={3}>{entry.title}</Heading>
                  {PAY_LOG_FILING_BUTTONS && filingEnabled && !entry.attachedCaseId ? <>
                    {FILING_TOPICS.map((topic) => {
                      const open = filing?.id === entry.id && filing.topic === topic;
                      return <Button key={topic} variant="secondary" expanded={open}
                        label={topic === 'wage'
                          ? (es ? 'Plazos para reclamar salarios' : 'Wage filing deadlines')
                          : (es ? 'Plazos para denunciar represalias' : 'Retaliation filing deadlines')}
                        onPress={() => setFiling(open ? null : { id: entry.id, topic })} />;
                    })}
                    {filing?.id === entry.id ? (
                      <WageClaimDeadlinesCard key={filing.topic} entryID={entry.id} caseType={filing.topic}
                        writer={writer} language={language} />
                    ) : null}
                  </> : null}
                  {onOpenWhereToFile ? <>
                    <Button
                      label={WHERE_TO_FILE_OPENERS.fromCard[language]}
                      variant="secondary"
                      expanded={category ? undefined : choosingFor === entry.id}
                      onPress={() => category
                        ? openReferral(category)
                        : setChoosingFor(choosingFor === entry.id ? null : entry.id)}
                    />
                    {choosingFor === entry.id ? WHERE_TO_FILE_CATEGORIES.map((topic) => (
                      <Button
                        key={topic}
                        label={WHERE_TO_FILE_LABELS[topic][language]}
                        variant="secondary"
                        onPress={() => openReferral(topic)}
                      />
                    )) : null}
                  </> : null}
                  <Body muted>{es ? `Registrado ${recorded}` : `Recorded ${recorded}`}</Body>

                  {entry.entryKind === 'pay_offer' && entry.payOffer ? (
                    <Body fitWords>
                      {formatHourlyRateCents(entry.payOffer.rateCents, entry.payOffer.currency, language)}/hr · {entry.payOffer.role} · {entry.payOffer.facility} ({entry.payOffer.agency}) · {entry.payOffer.shiftDate}
                    </Body>
                  ) : null}
                  {rangesEnabled && entry.entryKind === 'pay_offer' && entry.payOffer ? <>
                    {patternsEnabled && signalsEnabled && <Body muted>{paySignalCopy[language].consent}</Body>}
                    <Button
                      variant="secondary"
                      label={es ? 'Comparar el pago por hora' : 'Compare hourly pay'}
                      expanded={comparisonId === entry.id}
                      onPress={() => setComparisonId(comparisonId === entry.id ? null : entry.id)}
                    />
                    {comparisonId === entry.id && sheetOpen
                      ? <OfferComparison entryId={entry.id} offer={entry.payOffer} /> : null}
                  </> : null}
                  {entry.entryKind === 'hours' && entry.hoursWorked ? (
                    <Body>{es ? `${entry.hoursWorked} horas trabajadas` : `${entry.hoursWorked} hours worked`}{entry.workDate ? ` · ${entry.workDate}` : ''}</Body>
                  ) : null}
                  {entry.entryKind === 'witness' && entry.witnessName ? (
                    <Body>{es ? `Testigo: ${entry.witnessName}` : `Witness: ${entry.witnessName}`}{entry.witnessContact ? ` · ${entry.witnessContact}` : ''}</Body>
                  ) : null}
                  {entry.notes ? <Body fitWords>{entry.notes}</Body> : null}

                  <Body muted>
                    {es
                      ? `Archivos (${entry.files.length} de ${PAY_PROOF_LIMITS.maxFilesPerEntry}, máx. 10 MiB cada uno)`
                      : `Files (${entry.files.length} of ${PAY_PROOF_LIMITS.maxFilesPerEntry}, max 10 MiB each)`}
                  </Body>
                  {entry.files.map((file) => (
                    <View key={file.id} style={styles.fileRow}>
                      <Body fitWords>{file.filename} ({Math.ceil(file.sizeBytes / 1024)} KB)</Body>
                      <ButtonRow>
                        <Button label={es ? 'Abrir' : 'Open'} variant="secondary" busy={busy} onPress={() => { void handleOpenFile(entry.id, file); }} />
                        <Button label={es ? 'Quitar' : 'Remove'} variant="secondary" busy={busy} onPress={() => { void handleRemoveFile(entry.id, file.id); }} />
                      </ButtonRow>
                    </View>
                  ))}
                  {entry.files.length < PAY_PROOF_LIMITS.maxFilesPerEntry ? (
                    <Button
                      label={es ? 'Adjuntar un archivo' : 'Attach a file'}
                      variant="secondary"
                      busy={busy}
                      onPress={() => { void handleAttachFile(entry); }}
                    />
                  ) : null}

                  <Body muted fitWords>
                    {es
                      ? 'Solo los miembros del comité que te cubren pueden ver esta entrada si la compartes. Nadie más en tu campaña ni tu empleador puede verla.'
                      : 'Only the committee members who cover you can see this entry if you share it. Nobody else in your campaign or your employer can see it.'}
                  </Body>
                  <Button
                    label={entry.sharedWithSteward
                      ? (es ? 'Volver a hacer privado' : 'Make private again')
                      : (es ? 'Compartir con los miembros del comité que te cubren' : 'Share with the committee members who cover you')}
                    variant={entry.sharedWithSteward ? 'secondary' : 'primary'}
                    busy={busy}
                    disabled={Boolean(entry.sharedWithSteward && entry.attachedCaseId)}
                    disabledReason={entry.sharedWithSteward && entry.attachedCaseId
                      ? (es ? 'Desvincula esta entrada de su asunto antes de volver a hacerla privada.' : 'Detach this entry from its issue before making it private again.')
                      : undefined}
                    onPress={() => { void handleToggleShare(entry); }}
                  />

                  {entry.attachedCaseId ? (
                    <View style={{ gap: spacing.xs }}>
                      <Body fitWords>
                        {entry.attachedCase
                          ? (es
                            ? `Vinculado al asunto ${entry.attachedCase.reference}: ${entry.attachedCase.title}`
                            : `Attached to issue ${entry.attachedCase.reference}: ${entry.attachedCase.title}`)
                          : (es ? 'Vinculado a un asunto (ya no está activo)' : 'Attached to an issue (no longer active)')}
                      </Body>
                      <Button
                        label={es ? 'Desvincular del asunto' : 'Detach from issue'}
                        variant="secondary"
                        busy={busy}
                        onPress={() => { void handleDetachCase(entry); }}
                      />
                    </View>
                  ) : !entry.sharedWithSteward ? (
                    <Body muted fitWords>
                      {es
                        ? 'Comparte esta entrada con el comité primero para vincularla a un asunto.'
                        : 'Share this entry with the committee first to attach it to an issue.'}
                    </Body>
                  ) : (
                    <View style={{ gap: spacing.xs }}>
                      <Button
                        label={options
                          ? (es ? 'Ocultar las opciones del asunto' : 'Hide issue options')
                          : (es ? 'Vincular a un asunto' : 'Attach to an issue')}
                        variant="secondary"
                        onPress={() => {
                          setNewCaseType(payProofCaseType(caseTypeOptions));
                          setCaseOptions((open) => open?.entryId === entry.id ? null : { entryId: entry.id, includeNotes: false });
                        }}
                      />
                      {options ? (
                        <View style={{ gap: spacing.xs }}>
                          <Body muted fitWords>
                            {es
                              ? `Al vincular esta entrada a un asunto, la entrada y sus archivos serán visibles para quienes leen el asunto (${caseAudience}), no solo para quienes te cubren como miembros del comité. Las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización pueden ver los datos y el historial del asunto, aunque esté restringido (con el rol de Asesor/a, solo mientras no esté restringido), pero no sus notas, documentos ni entradas vinculadas. Si la organización permite que la Guía lea las notas de los asuntos, también pueden ver las tres notas más recientes del asunto, con el mismo límite para el rol de Asesor/a. Si cualquier líder de campaña restringe el asunto, quienes te cubren como miembros del comité pierden el acceso. Quien sea líder de campaña y te cubra solo lo conserva si es líder de campaña del asunto, si tiene el rol de Administrador/a o presidencia de campaña o si recibió acceso a este asunto.`
                              : `Attaching this entry to an issue makes it and its files visible to the issue's readers (${caseAudience}), not only the committee members who cover you. People with the Advisor, Admin or campaign chair role in the organization can see the issue's details and history, even when it is restricted (the Advisor role only while it is not restricted), but not its notes, documents or attached entries. If the organization lets Guide read issue notes, they can also see the issue's three latest notes, with the same limit for the Advisor role. If a campaign lead restricts the issue, those committee members lose access. A campaign lead who covers you keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue.`}
                          </Body>
                          {caseDraft?.phase !== 'unconfirmed' && cases.map((c) => (
                            <Button
                              key={c.id}
                              label={`${c.reference} — ${c.title}`}
                              variant="secondary"
                              busy={busy}
                              onPress={() => { void handleAttachCase(entry, c.id); }}
                            />
                          ))}
                          <Body>{es ? 'O crear un asunto nuevo' : 'Or open a new issue'}</Body>
                          <TextInput
                            keyboardAppearance={theme.appearance}
                            accessibilityLabel={es ? 'Título del asunto nuevo' : 'New issue title'}
                            value={newCaseTitle}
                            editable={!busy}
                            onChangeText={(title) => changeTitles((now) => now?.[entry.id]?.phase === 'sending' ? now : {
                              ...now, [entry.id]: { title, phase: now?.[entry.id]?.phase ?? 'editing' },
                            })}
                            style={inputStyle}
                          />
                          <ButtonRow accessibilityRole="radiogroup" accessibilityLabel={es ? 'Tipo de asunto' : 'Issue type'}>
                            {caseTypeOptions.map((ct) => (
                              <Button
                                key={ct}
                                label={memberCaseTypeLabel(ct, catalogLabel, { language, catalog: caseTypeCatalog })}
                                variant="secondary"
                                selected={payProofCaseType(caseTypeOptions, newCaseType) === ct}
                                onPress={() => setNewCaseType(ct)}
                              />
                            ))}
                          </ButtonRow>
                          {entry.notes ? (
                            <Button
                              label={options.includeNotes
                                ? (es
                                  ? `Sí: copiar detalles en la descripción del asunto nuevo (visible para ${caseAudience}; las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización también pueden ver los datos y el historial del asunto, aunque esté restringido; con el rol de Asesor/a, solo mientras no lo esté)`
                                  : `Yes: copy details into the new issue description (visible to ${caseAudience}; people with the Advisor, Admin or campaign chair role in the organization can also see the issue's details and history, even when it is restricted, the Advisor role only while it is not)`)
                                : (es
                                  ? `No copiar detalles en la descripción del asunto nuevo (tocar para incluir; visible para ${caseAudience}; las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización también pueden ver los datos y el historial del asunto, aunque esté restringido; con el rol de Asesor/a, solo mientras no lo esté)`
                                  : `Do not copy details into the new issue description (tap to include; visible to ${caseAudience}; people with the Advisor, Admin or campaign chair role in the organization can also see the issue's details and history, even when it is restricted, the Advisor role only while it is not)`)}
                              variant="secondary"
                              selected={options.includeNotes}
                              onPress={() => setCaseOptions((open) => open?.entryId === entry.id
                                ? { ...open, includeNotes: !open.includeNotes } : open)}
                            />
                          ) : null}
                          {caseDraft?.phase === 'unconfirmed' ? (
                            <Button label={es ? 'Volver a consultar la entrada' : 'Check entry again'}
                              busy={loading || loadingOlder} onPress={() => { void loadLog(); }} />
                          ) : <Button
                            label={es ? 'Crear asunto y vincular' : 'Create issue and attach'}
                            busy={busy}
                            disabled={!newCaseTitle.trim()}
                            disabledReason={!newCaseTitle.trim() ? (es ? 'Escribe primero un título para el asunto nuevo.' : 'Enter a title for the new issue first.') : undefined}
                            onPress={() => { void handleAttachCase(entry, null); }}
                          />}
                        </View>
                      ) : null}
                    </View>
                  )}

                  {archiveConfirmFor === entry.id ? (
                    <View style={{ gap: spacing.xs }}>
                      <Notice>
                        {es
                          ? '¿Eliminar esta entrada de forma permanente? Sus notas y cualquier archivo adjunto se eliminarán de tu registro.'
                          : 'Delete this entry permanently? Its notes and any attached files will be deleted and removed from your log.'}
                      </Notice>
                      <ButtonRow>
                        <Button label={es ? 'Sí, eliminar entrada' : 'Yes, delete entry'} variant="destructive" busy={busy} onPress={() => { void handleArchive(entry); }} />
                        <Button label={es ? 'Cancelar' : 'Cancel'} variant="secondary" onPress={() => setArchiveConfirmFor(null)} />
                      </ButtonRow>
                    </View>
                  ) : (
                    <Button
                      label={es ? 'Eliminar entrada' : 'Delete entry'}
                      variant="secondary"
                      onPress={() => setArchiveConfirmFor(entry.id)}
                    />
                  )}

                  {!entry.attachedCaseId && (caseDraft?.phase === 'unconfirmed' || caseDraft?.phase === 'checked') ? (
                    <Notice accessibilityRole="alert">{es
                      ? 'No se pudo confirmar si se abrió el asunto. Revisa la entrada y Mis asuntos antes de volver a intentarlo.'
                      : 'Could not confirm whether the issue opened. Check the entry and My issues before trying again.'}</Notice>
                  ) : null}
                  {fb ? (fb.error ? <Notice>{fb.text}</Notice> : <Body fitWords>{fb.text}</Body>) : null}
                </View>
              </Card>
            );
          })}

          {!loading && entries.length > 0 ? (
            <View style={{ gap: spacing.xs }}>
              <Body muted>
                {es
                  ? `Mostrando ${entries.length} de ${Math.max(filterKind === 'all' ? totalCount : (countsByKind[filterKind] || 0), entries.length)} entradas`
                  : `Showing ${entries.length} of ${Math.max(filterKind === 'all' ? totalCount : (countsByKind[filterKind] || 0), entries.length)} entries`}
              </Body>
              {hasMore && nextCursor ? (
                <Button
                  label={loadingOlder ? (es ? 'Cargando entradas anteriores…' : 'Loading older entries…') : (es ? 'Mostrar entradas anteriores' : 'Show older entries')}
                  variant="secondary"
                  busy={loadingOlder}
                  onPress={() => { void loadLog({ kind: filterKind, append: true, cursor: nextCursor }); }}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  input: {
    borderWidth: 1,
    borderRadius: radii.md,
    minHeight: 48,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    fontSize: 16,
  },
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
