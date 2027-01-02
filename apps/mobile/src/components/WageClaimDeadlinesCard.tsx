import type { Session } from '@supabase/supabase-js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { BottomSheet } from './BottomSheet';
import { SourceLine } from './SourceLine';
import { Body, Button, Card, Heading, Notice, StatusPill } from './ui';
import { compareLabels } from '../lib/compareText';
import { typeface } from '../theme/typeface';
import { spacing } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { getSupabaseClient, type MobileSessionWriter } from '../services/supabase';
import { useMemberOrganizationSwitchRead } from '../services/memberSwitches';
import {
  filingScheduleFailure,
  filingWindowIsUnreviewed,
  filingWindowIsVerified,
  formatNativeFilingPeriod,
  matchingFilingRuleKinds,
  nativeFilingWindowDays,
  nativeFilingWindowDaysText,
  nativeFormatFilingDate,
  normalizeFilingState,
  parseCaseFilingWindowsPayload,
  planFilingScheduleState,
  WAGE_CLAIM_DEADLINES_SWITCH,
  type CaseFilingWindowsPayload,
  type FilingRuleKind,
  type FilingScheduleFailure,
  type FilingVerificationStatus,
} from '../lib/wageClaimDeadlines';

type Language = 'en' | 'es';
type StateOption = { code: string; name: string };

const COPY: Record<Language, {
  logConsent: string;
  logSchedule: string;
  logSaved: string;
  logNone: string;
  logUnavailable: string;
  title: string;
  disclaimer: string;
  pendingCounselReview: string;
  unavailable: string;
  retry: string;
  federal: string;
  statePrompt: string;
  stateSourceOrganization: string;
  stateSourceHome: string;
  stateSourceCaseSaved: string;
  stateSourceSelected: string;
  addressScheduleConsent: string;
  addressNotSavedHint: string;
  chooseState: string;
  changeState: string;
  useDefault: string;
  stateSheetTitle: string;
  estimatedBy: string;
  willful: string;
  deferralAgency: string;
  checkWithAgency: string;
  noStateAgency: string;
  noStatutoryLimit: string;
  notVerified: string;
  scheduleRemindersWithState: string;
  scheduleRemindersFederalOnly: string;
  remindersScheduledWithState: string;
  remindersScheduledFederalOnly: string;
  remindersAlreadyWithState: string;
  remindersAlreadyFederalOnly: string;
  remindersFailed: string;
  remindersOff: string;
  remindersCaseGone: string;
  clearSavedHint: string;
  clearSavedSameHint: string;
  rules: Record<FilingRuleKind, string>;
}> = {
  en: {
    logConsent: 'Only you receive reminders. Saving replaces the topic and work state for this entry. It does not share the entry or open an issue.',
    logSchedule: 'Schedule private reminders',
    logSaved: 'Only you will receive these reminders for upcoming verified deadlines.',
    logNone: 'No upcoming verified deadlines need a reminder.',
    logUnavailable: 'Filing windows are available only for U.S. organizations.',
    title: 'Federal and state filing windows',
    disclaimer: 'General information, not legal advice. Filing deadlines depend on the facts. Rules and deadlines can differ for state and local government employees, and for workers under a union contract. Talk with the committee before a deadline passes.',
    pendingCounselReview: 'Research pending counsel review — confirm the exact deadline with the agency or the committee.',
    unavailable: 'Filing windows could not be loaded.',
    retry: 'Try again',
    federal: 'Federal',
    statePrompt: 'Union Ground does not have your work state on file. Federal windows are shown below; pick your work state to see state windows too.',
    stateSourceOrganization: 'Showing state windows for {state} (from your organization). Work in a different state? Choose your work state below.',
    stateSourceHome: 'Showing state windows for {state} (from your home address — private to you). Work in a different state? Choose your work state below.',
    stateSourceCaseSaved: 'Showing state windows for {state} (saved on this issue). Work in a different state? Choose your work state below.',
    stateSourceSelected: 'Showing state windows for {state} (chosen).',
    addressScheduleConsent: 'Scheduling reminders for {state} saves {state} on your issue so reminders stay up to date. Your saved state stays private to you, but the issue deadlines created with it are labelled with {state} (for example, "{code} filing window"). You, the committee member assigned to your issue and campaign leads who cover you can see those issue deadlines. Unless campaign leadership turns off committee access to issues, so can committee members who cover you: committee members who cover your whole campaign, committee members of your unit or campaign committee, and committee members in other campaigns of your organization whose campaign lets them see issues across the organization. People with the Advisor, Admin or campaign chair role in the organization can see the issue\'s details, deadlines and history, even when it is restricted (the Advisor role only while it is not restricted). If a campaign lead restricts the issue, those committee members lose access. A campaign lead who covers you keeps it only as the issue\'s campaign lead, with the Admin or campaign chair role, or with access given to this issue.',
    addressNotSavedHint: 'Your home address state ({state}) stays private and is not saved while the work-state picker is empty — only federal reminders will be scheduled. To save state reminders too, pick your work state above.',
    chooseState: 'Choose work state',
    changeState: 'Change work state ({state})',
    useDefault: 'Use default (federal only if unknown)',
    stateSheetTitle: 'Choose your work state',
    estimatedBy: 'Counted from {incident}, the window may close around {date}.',
    willful: 'Up to {period} if willful (around {date}).',
    deferralAgency: 'Up to {period} if a state or local agency enforces a similar law (around {date}).',
    checkWithAgency: 'Check with the agency',
    noStateAgency: 'No general state agency for this claim — check the federal window or consult an attorney.',
    noStatutoryLimit: 'No separate state agency cutoff stated — check with the agency.',
    notVerified: 'Period not yet verified from the primary source — check with the agency.',
    scheduleRemindersWithState: 'Schedule federal and {state} reminders',
    scheduleRemindersFederalOnly: 'Schedule federal deadline reminders only',
    remindersScheduledWithState: 'Generic federal and {state} deadline reminders are scheduled on this issue.',
    remindersScheduledFederalOnly: 'Only federal deadline reminders are scheduled on this issue. Choose your work state above to add state reminders.',
    remindersAlreadyWithState: 'Generic federal and {state} deadline reminders are already up to date for this issue.',
    remindersAlreadyFederalOnly: 'Federal deadline reminders are already up to date for this issue. Choose your work state above to add state reminders.',
    remindersFailed: 'Could not schedule deadline reminders. Try again.',
    remindersOff: 'Filing deadline tracking is turned off for your organization, so no deadline was changed.',
    remindersCaseGone: 'This issue is no longer available to you, so no deadline was changed.',
    clearSavedHint: 'Scheduling now clears the work state saved on this issue ({state}). Its reminders stop.',
    clearSavedSameHint: 'Scheduling now clears the work state saved on this issue ({state}). It is also your organization\'s state, so its reminders stay.',
    rules: {
      wage_agency: 'Unpaid wages (agency complaint)',
      wage_court: 'Unpaid wages (court claim)',
      labor_retaliation: 'Labor and wage retaliation',
      fair_employment: 'Fair employment and discrimination',
    },
  },
  es: {
    logConsent: 'Solo tú recibes recordatorios. Al guardar se reemplazan el tema de esta entrada y el estado donde trabajas. No se comparte la entrada ni se abre un asunto.',
    logSchedule: 'Programar recordatorios privados',
    logSaved: 'Solo tú recibirás estos recordatorios de los próximos plazos verificados.',
    logNone: 'No hay próximos plazos verificados que necesiten un recordatorio.',
    logUnavailable: 'Los plazos solo están disponibles para organizaciones de EE. UU.',
    title: 'Plazos federales y estatales para presentar',
    disclaimer: 'Información general, no asesoría legal. Los plazos dependen de los hechos. Las reglas y los plazos pueden ser distintos para quienes trabajan en el gobierno estatal o local, y para quienes tienen un contrato sindical. Habla con el comité antes de que venza un plazo.',
    pendingCounselReview: 'Investigación pendiente de revisión legal — confirma el plazo exacto con la agencia o con el comité.',
    unavailable: 'No se pudieron cargar los plazos de presentación.',
    retry: 'Intentar de nuevo',
    federal: 'Federal',
    statePrompt: 'Union Ground no tiene registrado el estado donde trabajas. Abajo se muestran los plazos federales; elige el estado donde trabajas para ver también los estatales.',
    stateSourceOrganization: 'Mostrando plazos estatales para {state} (según tu organización). ¿Trabajas en otro estado? Elige el estado donde trabajas abajo.',
    stateSourceHome: 'Mostrando plazos estatales para {state} (según tu domicilio — privado para ti). ¿Trabajas en otro estado? Elige el estado donde trabajas abajo.',
    stateSourceCaseSaved: 'Mostrando plazos estatales para {state} (guardado en este asunto). ¿Trabajas en otro estado? Elige abajo el estado donde trabajas.',
    stateSourceSelected: 'Mostrando plazos estatales para {state} (elegido).',
    addressScheduleConsent: 'Al programar recordatorios para {state}, se guarda {state} en tu asunto para mantener los recordatorios al día. Tu estado guardado sigue siendo privado para ti, pero los plazos del asunto creados con él llevan la etiqueta de {state} (por ejemplo, "{code} filing window"). Tú, quien sea miembro del comité de tu asunto y quienes son líderes de campaña y te cubren pueden ver esos plazos del asunto. Salvo que la dirección de la campaña desactive el acceso de miembros del comité a los asuntos, también pueden hacerlo los miembros del comité que te cubren: quienes cubren toda tu campaña, quienes cubren tu unidad o tu comité de campaña y quienes están en otras campañas de tu organización que les permiten ver los asuntos de toda la organización. Las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización pueden ver los datos, los plazos y el historial del asunto, aunque esté restringido (con el rol de Asesor/a, solo mientras no esté restringido). Si cualquier líder de campaña restringe el asunto, quienes te cubren como miembros del comité pierden el acceso. Quien sea líder de campaña y te cubra solo lo conserva si es líder de campaña del asunto, si tiene el rol de Administrador/a o presidencia de campaña o si recibió acceso a este asunto.',
    addressNotSavedHint: 'El estado de tu domicilio ({state}) sigue siendo privado y no se guarda mientras el selector del estado donde trabajas esté vacío — solo se programarán recordatorios federales. Para guardar también recordatorios estatales, elige el estado donde trabajas arriba.',
    chooseState: 'Elegir el estado donde trabajas',
    changeState: 'Cambiar el estado donde trabajas ({state})',
    useDefault: 'Usar predeterminado (solo federal si no consta)',
    stateSheetTitle: 'Elige el estado donde trabajas',
    estimatedBy: 'Desde el {incident}, el plazo podría vencer alrededor del {date}.',
    willful: 'Hasta {period} si fue intencional (alrededor del {date}).',
    deferralAgency: 'Hasta {period} si una agencia estatal o local aplica una ley similar (alrededor del {date}).',
    checkWithAgency: 'Consulta con la agencia',
    noStateAgency: 'No existe una agencia estatal general para este reclamo — consulta el plazo federal o con un abogado.',
    noStatutoryLimit: 'La norma no fija un plazo administrativo estatal aparte — consulta con la agencia.',
    notVerified: 'Plazo aún no verificado en la fuente primaria — consulta con la agencia.',
    scheduleRemindersWithState: 'Programar recordatorios federales y de {state}',
    scheduleRemindersFederalOnly: 'Programar solo recordatorios federales',
    remindersScheduledWithState: 'Los recordatorios genéricos federales y de {state} quedaron programados en este asunto.',
    remindersScheduledFederalOnly: 'Solo se programaron recordatorios federales en este asunto. Elige arriba el estado donde trabajas para agregar recordatorios estatales.',
    remindersAlreadyWithState: 'Los recordatorios genéricos federales y de {state} ya están al día para este asunto.',
    remindersAlreadyFederalOnly: 'Los recordatorios federales ya están al día para este asunto. Elige arriba el estado donde trabajas para agregar recordatorios estatales.',
    remindersFailed: 'No se pudieron programar los recordatorios de plazo. Intenta de nuevo.',
    remindersOff: 'El seguimiento de plazos de presentación está desactivado en tu organización, así que no se cambió ningún plazo.',
    remindersCaseGone: 'Este asunto ya no está disponible para ti, así que no se cambió ningún plazo.',
    clearSavedHint: 'Al programar ahora se borra el estado donde trabajas que está guardado en este asunto ({state}). Sus recordatorios se detienen.',
    clearSavedSameHint: 'Al programar ahora se borra el estado donde trabajas que está guardado en este asunto ({state}). También es el estado de tu organización, así que sus recordatorios siguen.',
    rules: {
      wage_agency: 'Salarios impagos (denuncia ante agencia)',
      wage_court: 'Salarios impagos (demanda judicial)',
      labor_retaliation: 'Represalias laborales y salariales',
      fair_employment: 'Empleo justo y discriminación',
    },
  },
};

let cachedStateOptions: Promise<StateOption[]> | null = null;
function loadStateOptions(): Promise<StateOption[]> {
  if (!cachedStateOptions) {
    cachedStateOptions = import('../../../../data/reference/labor-rights/filing-jurisdictions.json')
      .then((file) => file.default.jurisdictions
        .filter((row): row is typeof row & { subdivision: string } => row.country === 'US' && typeof row.subdivision === 'string')
        .map((row) => ({ code: row.subdivision, name: row.name }))
        .sort((a, b) => compareLabels(a.name, b.name, 'en')));
  }
  return cachedStateOptions;
}

function statusNote(status: FilingVerificationStatus, copy: typeof COPY['en']): string {
  if (status === 'no_state_agency') return copy.noStateAgency;
  if (status === 'no_statutory_limit') return copy.noStatutoryLimit;
  return copy.notVerified;
}

const previewKey = (caseID?: string | null, entryID?: string | null, state?: string | null) => JSON.stringify([caseID ?? null, entryID ?? null, state ?? null]);

export function WageClaimDeadlinesCard({
  caseID,
  entryID,
  writer,
  caseType,
  retaliationFlagged = false,
  session,
  language,
  onChanged,
}: {
  retaliationFlagged?: boolean;
  language: Language;
  onChanged?: () => void;
} & (
  | { caseID: string; caseType: string | null | undefined; session: Session; entryID?: never; writer?: never }
  | { entryID: string; caseType: 'wage' | 'retaliation'; writer: MobileSessionWriter; caseID?: never; session?: never }
)) {
  const theme = useTheme();
  const copy = COPY[language];
  const switchEnabled = useMemberOrganizationSwitchRead(WAGE_CLAIM_DEADLINES_SWITCH, false) === true;
  const candidateKinds = useMemo(
    () => matchingFilingRuleKinds(caseType, { retaliationFlagged, shared: true }),
    [caseType, retaliationFlagged],
  );
  const ownWriter = useBusinessWriter();
  const shouldLoad = switchEnabled && Boolean(writer || session?.user?.id) && candidateKinds.length > 0;

  // null recalls the saved choice; '' is Use default, which clears it.
  const [selectedState, setSelectedState] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerOpener = useRef<View>(null);
  const [states, setStates] = useState<StateOption[]>([]);
  // The selection the payload on screen answers. Until it is the one picked,
  // the schedule button would name one state and act on another.
  const [payloadKey, setPayloadKey] = useState<string | null>(null);
  const [payload, setPayload] = useState<CaseFilingWindowsPayload | null>(null);
  const [confirmedEnabled, setConfirmedEnabled] = useState(false);
  const [failed, setFailed] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncResult, setSyncResult] = useState<'scheduled' | 'already' | 'failed' | 'private' | 'none' | null>(null);
  const [scheduleFailure, setScheduleFailure] = useState<FilingScheduleFailure>('failed');
  const [savedScheduleState, setSavedScheduleState] = useState<string | null>(null);
  const requestSeq = useRef(0);

  const load = useCallback(async (overrideState: string | null) => {
    if (!shouldLoad) {
      setPayload(null);
      setFailed(false);
      return;
    }
    const seq = ++requestSeq.current;
    setFailed(false);
    if (writer) setPayload(null);
    try {
      const client = writer ? await writer.client() : getSupabaseClient();
      if (seq !== requestSeq.current) return;
      if (!client) {
        setFailed(Boolean(writer));
        setPayload(null);
        return;
      }
      const response: { data: unknown; error: unknown } = writer
        ? await client.rpc('evidence_log_filing_windows', {
          p_entry_id: entryID, p_topic: caseType, p_state: overrideState === '' ? '' : normalizeFilingState(overrideState), p_schedule: false,
        })
        : await client.rpc('get_case_filing_windows', {
          p_case_id: caseID,
          p_state: overrideState === '' ? '' : normalizeFilingState(overrideState),
        });
      if (seq !== requestSeq.current) return;
      if (response.error) {
        setFailed(true);
        setPayload(null);
        return;
      }
      const parsed = parseCaseFilingWindowsPayload(response.data);
      if (parsed.enabled) setConfirmedEnabled(true);
      setPayload(parsed);
      setPayloadKey(previewKey(caseID, entryID, overrideState));
    } catch {
      if (seq !== requestSeq.current) return;
      setFailed(true);
      setPayload(null);
    }
  }, [caseID, caseType, entryID, writer, shouldLoad]);

  useEffect(() => {
    setSelectedState(null);
    setSyncResult(null);
    setSavedScheduleState(null);
  }, [caseID, entryID]);

  useEffect(() => {
    void load(selectedState);
  }, [load, selectedState]);

  const applicable = Boolean(payload?.enabled && payload.applicable !== false);
  useEffect(() => {
    if (!applicable) return undefined;
    let active = true;
    void loadStateOptions().then((list) => { if (active) setStates(list); }).catch(() => { /* swallow-ok: static local state list import; falls back to two-letter codes */ });
    return () => { active = false; };
  }, [applicable]);

  const stateNames = useMemo(() => new Map(states.map((opt) => [opt.code, opt.name])), [states]);

  if (!shouldLoad) return null;
  if (failed) {
    if (!confirmedEnabled && !writer) return null;
    return (
      <Card>
        <Heading level={3}>{copy.title}</Heading>
        <Notice accessibilityRole="alert">{copy.unavailable}</Notice>
        <Button label={copy.retry} variant="secondary" onPress={() => { void load(selectedState); }} />
      </Card>
    );
  }
  if (writer && payload?.enabled && payload.applicable === false) return <Body>{copy.logUnavailable}</Body>;
  if (!payload || !payload.enabled || payload.applicable === false || payload.windows.length === 0) return null;

  const formattedIncident = payload.incidentOn ? nativeFormatFilingDate(payload.incidentOn, language) : '';
  const hasDatedWindow = payload.windows.some((win) => filingWindowIsVerified(win) && Boolean(win.deadline));
  const hasUnreviewed = payload.windows.some((win) => filingWindowIsUnreviewed(win));
  const activeStateName = payload.state ? (stateNames.get(payload.state) ?? payload.state) : '';
  const schedulePlan = planFilingScheduleState(selectedState, payload.state, payload.stateSource);
  const effectiveScheduleStateName = schedulePlan.effectiveState
    ? (stateNames.get(schedulePlan.effectiveState) ?? schedulePlan.effectiveState)
    : '';
  const savedStateLabel = savedScheduleState
    ? (stateNames.get(savedScheduleState) ?? savedScheduleState)
    : '';
  const previewing = payloadKey !== previewKey(caseID, entryID, selectedState);
  const savedCode = normalizeFilingState(payload.savedFilingState);
  const clearsSaved = Boolean(!writer && selectedState === '' && savedCode && payload.stateSource !== 'case_selected'
    && syncResult !== 'scheduled' && syncResult !== 'already');
  const sourceBanner = !activeStateName
    ? copy.statePrompt
    : payload.stateSource === 'case_selected'
      ? copy.stateSourceCaseSaved.replace('{state}', activeStateName)
      : payload.stateSource === 'organization_jurisdiction'
        ? copy.stateSourceOrganization.replace('{state}', activeStateName)
        : payload.stateSource === 'member_address'
          ? copy.stateSourceHome.replace('{state}', activeStateName)
          : payload.stateSource === 'selected'
            ? copy.stateSourceSelected.replace('{state}', activeStateName)
            : copy.statePrompt;

  const scheduleReminders = async (): Promise<void> => {
    if (syncBusy || previewing) return;
    setSyncBusy(true);
    setSyncResult(null);
    setScheduleFailure('failed');
    setSavedScheduleState(null);
    try {
      // A save goes out with the sign-in of the person who pressed, as every other one of the case page.
      const client = await (writer ?? ownWriter).client();
      if (writer) {
        const { data, error }: { data: { pending?: number; applicable?: boolean } | null; error: unknown } =
          await client.rpc('evidence_log_filing_windows', {
            p_entry_id: entryID, p_topic: caseType, p_state: schedulePlan.stateToSend, p_schedule: true,
          });
        const saved = parseCaseFilingWindowsPayload(data);
        if (error || !saved.enabled || data?.applicable !== true || !saved.windows.length
          || typeof data.pending !== 'number' || !Number.isInteger(data.pending) || data.pending < 0) {
          setSyncResult('failed');
          return;
        }
        setPayload(saved);
        setSyncResult(data.pending > 0 ? 'private' : 'none');
        return;
      }
      const response: { data: unknown; error: unknown } = await client.rpc('casework_sync_case_filing_deadlines', {
        p_case_id: caseID,
        p_state: schedulePlan.stateToSend,
      });
      if (response.error) {
        setScheduleFailure(filingScheduleFailure(response.error));
        setSyncResult('failed');
      } else {
        const resObj = typeof response.data === 'object' && response.data !== null
          ? response.data as { created?: unknown; state?: unknown; federalOnly?: unknown }
          : null;
        const created = resObj ? Number(resObj.created) : 0;
        const serverState = typeof resObj?.state === 'string' ? normalizeFilingState(resObj.state) : null;
        const savedState = serverState ?? (resObj?.federalOnly === true ? null : schedulePlan.effectiveState);
        setSavedScheduleState(savedState);
        setSyncResult(created > 0 ? 'scheduled' : 'already');
        onChanged?.();
        if (schedulePlan.stateToSend !== null) {
          void load(selectedState);
        }
      }
    } catch {
      setSyncResult('failed');
    } finally {
      setSyncBusy(false);
    }
  };

  return (
    <Card accent={theme.statusDue}>
      <View style={{ gap: spacing.sm }}>
        <Heading level={3}>{copy.title}</Heading>
        <Body muted>{copy.disclaimer}</Body>
        {hasUnreviewed ? <Body muted>{copy.pendingCounselReview}</Body> : null}

        <View style={{ gap: spacing.xs }}>
          <Body>{sourceBanner}</Body>
          <Button
            label={activeStateName ? copy.changeState.replace('{state}', activeStateName) : copy.chooseState}
            variant="secondary"
            disabled={syncBusy}
            disabledReason={language === 'es' ? 'Guardando recordatorios…' : 'Saving reminders…'}
            focusRef={pickerOpener}
            onPress={() => setPickerOpen(true)}
          />
        </View>

        {payload.windows.map((win) => {
          const verified = filingWindowIsVerified(win);
          const jurisdictionLabel = win.jurisdiction === 'US'
            ? copy.federal
            : (stateNames.get(win.jurisdiction) ?? win.jurisdiction);
          const periodLabel = verified && win.periodValue !== null && win.periodUnit
            ? formatNativeFilingPeriod(win.periodValue, win.periodUnit, language)
            : null;
          const extendedLabel = verified && win.extendedPeriodValue !== null && win.extendedPeriodUnit
            ? formatNativeFilingPeriod(win.extendedPeriodValue, win.extendedPeriodUnit, language)
            : null;
          const days = verified && win.deadline ? nativeFilingWindowDays(win.deadline, payload.timeZone) : null;

          return (
            <View key={`${win.jurisdiction}-${win.ruleKind}`} style={{ gap: spacing.xs }}>
              <Body style={typeface.control}>{`${jurisdictionLabel} · ${copy.rules[win.ruleKind]}`}</Body>
              {win.agencyName ? <Body muted>{win.agencyName}</Body> : null}
              {periodLabel ? (
                <>
                  <Body>{win.statute ? `${periodLabel} · ${win.statute}` : periodLabel}</Body>
                  {win.deadline ? (
                    <>
                      <Body>
                        {formattedIncident
                          ? copy.estimatedBy
                              .replace('{incident}', formattedIncident)
                              .replace('{date}', nativeFormatFilingDate(win.deadline, language))
                          : nativeFormatFilingDate(win.deadline, language)}
                      </Body>
                      <StatusPill
                        label={nativeFilingWindowDaysText(days, language)}
                        tone={days !== null && days < 0 ? 'danger' : 'due'}
                      />
                    </>
                  ) : null}
                  {extendedLabel && win.extendedDeadline ? (
                    <Body muted>
                      {(win.extendedPeriodKind === 'deferral_agency' ? copy.deferralAgency : copy.willful)
                        .replace('{period}', extendedLabel)
                        .replace('{date}', nativeFormatFilingDate(win.extendedDeadline, language))}
                    </Body>
                  ) : null}
                </>
              ) : (
                <>
                  <Body>{copy.checkWithAgency}</Body>
                  <Body muted>{statusNote(win.verificationStatus, copy)}</Body>
                </>
              )}
              {win.provenance ? <SourceLine provenance={win.provenance} language={language} /> : null}
            </View>
          );
        })}

        {hasDatedWindow ? (
          <View style={{ gap: spacing.xs }}>
            {schedulePlan.addressNotSavedHint ? (
              <Body muted>{copy.addressNotSavedHint.replace(/\{state\}/g, activeStateName)}</Body>
            ) : null}
            {clearsSaved && savedCode ? (
              <Body muted>{(savedCode === schedulePlan.effectiveState ? copy.clearSavedSameHint : copy.clearSavedHint).replace('{state}', stateNames.get(savedCode) ?? savedCode)}</Body>
            ) : null}
            {writer ? <Body muted>{copy.logConsent}</Body> : null}
            {!writer && schedulePlan.explicitPickConsent ? (
              <Body muted>
                {copy.addressScheduleConsent
                  .replace(/\{state\}/g, effectiveScheduleStateName)
                  .replace(/\{code\}/g, schedulePlan.effectiveState ?? '')}
              </Body>
            ) : null}
            <Button
              label={writer ? (syncResult === 'failed' ? copy.retry : copy.logSchedule) : effectiveScheduleStateName
                ? copy.scheduleRemindersWithState.replace('{state}', effectiveScheduleStateName)
                : copy.scheduleRemindersFederalOnly}
              variant="secondary"
              busy={syncBusy || previewing}
              disabled={syncBusy || previewing}
              onPress={() => { void scheduleReminders(); }}
            />
            {syncResult === 'private' ? <Body>{copy.logSaved}</Body> : null}
            {syncResult === 'none' ? <Body>{copy.logNone}</Body> : null}
            {syncResult === 'scheduled' ? (
              <Body muted>
                {savedStateLabel
                  ? copy.remindersScheduledWithState.replace('{state}', savedStateLabel)
                  : copy.remindersScheduledFederalOnly}
              </Body>
            ) : null}
            {syncResult === 'already' ? (
              <Body muted>
                {savedStateLabel
                  ? copy.remindersAlreadyWithState.replace('{state}', savedStateLabel)
                  : copy.remindersAlreadyFederalOnly}
              </Body>
            ) : null}
            {syncResult === 'failed' ? <Notice accessibilityRole="alert">{scheduleFailure === 'off' ? copy.remindersOff : scheduleFailure === 'caseGone' ? copy.remindersCaseGone : copy.remindersFailed}</Notice> : null}
          </View>
        ) : null}
      </View>

      <BottomSheet open={pickerOpen} title={copy.stateSheetTitle} onClose={() => setPickerOpen(false)} returnFocusRef={pickerOpener} testID="filing-state-sheet">
        <Button
          label={copy.useDefault}
          variant="secondary"
          onPress={() => {
            setSelectedState('');
            setSyncResult(null);
            setSavedScheduleState(null);
            setPickerOpen(false);
          }}
        />
        {states.map((opt) => (
          <Button
            key={opt.code}
            label={opt.name}
            variant="secondary"
            onPress={() => {
              setSelectedState(opt.code);
              setSyncResult(null);
              setSavedScheduleState(null);
              setPickerOpen(false);
            }}
          />
        ))}
      </BottomSheet>
    </Card>
  );
}
