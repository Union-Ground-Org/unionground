import { useEffect, useRef, useState } from 'react';
import { ChoiceRow } from './ChoiceRow';
import { regionalDateTimeFormat } from '../../../../src/lib/regionalFormats.js';
import { isTimeZone, UNKNOWN_TIME_ZONE, zoneLabel } from '../../../../src/lib/zoneTime.js';
import { closingNoticeText } from '../../../../src/lib/closingNoticeText.js';
import { Body, Button, ButtonRow, Notice } from '../components/ui';
import { withReadDeadline } from '../lib/readDeadline';
import { useBusinessRequests } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { useRetainedDraft } from '../lib/retainedDraft';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { assignmentNameKey, readCaseAssignmentCandidates, safeAssignmentName, selectableAssignees, type CaseAssignmentCandidate } from '../services/caseAssignment';
import {
  ACCESS_REASON_MAX, ACCESS_REASON_MIN, CASE_OUTCOMES, CHANGE_REASON_MAX, OUTCOME_SUMMARY_MAX,
  changeStaffCaseStatus, grantStaffCaseAccess, loadFormalCaseOutcome, loadStaffCaseAccess, loadStaffCaseGrantors, loadStaffCaseStatus,
  recordFormalCaseOutcome, restrictionContent, revokeStaffCaseAccess, setStaffCaseRestriction, validAccessReason,
} from '../services/coordinatorCaseWrites';
import { caseTextLength, StaffCaseError, type ClosingNoticeAnswer } from '../services/staffCaseTools';
import type { MobileSessionWriter } from '../services/supabase';
import {
  CASE_DRAFT_SCOPE, formalOutcomeSurface, staffGrantSurface, staffRestrictionSurface, staffStatusSurface,
  type FormalOutcomeDraft, type StaffGrantDraft, type StaffRestrictionDraft, type StaffStatusDraft,
} from './caseRetainedDrafts';
import { unlockAfterChange, CaseToolDisclosure, CaseToolInput, useCaseTool, useStaffCaseScope, useStaffCaseWords, useWordsAfterNoAnswer, type StaffCasePanelProps } from './StaffCaseControls';
import { useStaffCaseRequest } from './staffCaseRequests';

const EMPTY_OUTCOME: FormalOutcomeDraft = { outcome: null, summary: '', confirmed: false, over: null };
const EMPTY_STATUS: StaffStatusDraft = { status: null, reason: '' };
const EMPTY_RESTRICTION: StaffRestrictionDraft = { reason: '', replaces: false };
const EMPTY_GRANT: StaffGrantDraft = { reason: '', person: null };

export function CoordinatorStaffCaseTools(props: StaffCasePanelProps) {
  const w = useStaffCaseWords();
  const scope = useStaffCaseScope(props.caseID);
  return <CaseTools key={scope} {...props} labels={[
    w('Record formal outcome', 'Registrar el resultado formal'),
    w('Change issue status', 'Cambiar el estado del asunto'),
    w('Restrictions and access grants', 'Restricciones y permisos de acceso'),
  ]} />;
}

function CaseTools({ labels, ...props }: StaffCasePanelProps & { labels: string[] }) {
  return <>
    <CaseToolDisclosure caseID={props.caseID} part="outcome" label={labels[0] ?? ''}><FormalOutcome {...props} /></CaseToolDisclosure>
    <CaseToolDisclosure caseID={props.caseID} part="status" label={labels[1] ?? ''}><ChangeStatus {...props} /></CaseToolDisclosure>
    <CaseToolDisclosure caseID={props.caseID} part="access" label={labels[2] ?? ''}>{(opening) => <ManageAccess {...props} opening={opening} />}</CaseToolDisclosure>
  </>;
}

// #16618: who was told, under the saved line. `undefined`: nothing was saved here yet.
// A save that was only found again says that nobody knows it: its own answer was lost.
// A press gives up after 20 seconds and its answer can still come. It is dropped once a
// later press was sent, or once the change was found again or given up. `press` belongs
// inside the run that is sent: "Retry the change" sends the same run a second time.
// `repeat`: an earlier press got no answer. When this one finds nothing left to do, the
// earlier one did it, and only the answer to that one said who was told.
function useTold() {
  const [told, setTold] = useState<ClosingNoticeAnswer[] | null>();
  const turn = useRef(0);
  return {
    told,
    press: (repeat: boolean) => {
      const mine = ++turn.current;
      setTold(undefined);
      return (answer: ClosingNoticeAnswer[] | null) => {
        if (turn.current === mine) setTold(repeat && answer?.length === 0 ? null : answer);
      };
    },
    found: () => { turn.current += 1; setTold((known) => known === undefined ? null : known); },
    clear: () => { turn.current += 1; setTold(undefined); },
  };
}

function ToldLine({ told }: { told: ClosingNoticeAnswer[] | null | undefined }) {
  const { language } = useNativeUi();
  const text = told === undefined ? '' : closingNoticeText(language, told);
  return text ? <Body>{text}</Body> : null;
}

function FormalOutcome({ caseID, onChanged, onRefresh }: StaffCasePanelProps) {
  const w = useStaffCaseWords();
  const { language, regionalFormats } = useNativeUi();
  const { viewerZone, zones } = useSessionViewerTimeZone();
  const tool = useCaseTool(caseID, loadFormalCaseOutcome, onChanged, onRefresh);
  const draft = useRetainedDraft({ surface: formalOutcomeSurface, item: caseID, fresh: tool.loaded, scope: CASE_DRAFT_SCOPE, empty: EMPTY_OUTCOME });
  const { outcome, summary } = draft.value;
  const notices = useTold();
  const found = () => { notices.found(); draft.discard(); };
  const check = draft.pending === 'uncertain';
  const locked = tool.busy || draft.pending !== false;
  const recorded = tool.data?.recorded ?? null;
  // The page reads the case again by itself, too. What was confirmed over another recorded
  // outcome is asked again; an unanswered press keeps its own until it was checked.
  const over = tool.data?.seen.outcomeAt ?? null;
  const confirmed = draft.value.confirmed && (check || draft.value.over === over);
  const caseZone = tool.data?.timeZone;
  const zone = zones.released && viewerZone && isTimeZone(viewerZone) ? viewerZone : caseZone && isTimeZone(caseZone) ? caseZone : UNKNOWN_TIME_ZONE;
  const moment = (value: string) => {
    const at = new Date(value);
    const clock = regionalDateTimeFormat(language, { timeZone: zone, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }, regionalFormats); // zone-labelled
    return `${clock.format(at).replace(/[\u202F\u00A0]/gu, ' ')} ${zoneLabel(at, zone)}`;
  };
  const recordedBy = () => {
    if (!recorded || recorded.by === 'nobody') return '';
    if (recorded.by === 'me') return w('Recorded by you', 'Registrado por ti');
    const name = safeAssignmentName(recorded.name);
    return name ? w(`Recorded by ${name}`, `Registrado por ${name}`) : w('Recorded by another campaign lead', 'Registrado por otra persona con el rol de líder de campaña');
  };
  const isStored = (fresh: NonNullable<typeof tool.data>) => fresh.resolved && fresh.recorded?.by === 'me' && fresh.recorded.outcome === outcome && fresh.recorded.summary === summary.trim();
  // #16058: another outcome is stored than the one shown. What was entered stays, and the
  // confirmation, given for the earlier one, is asked for again.
  const begin = () => unlockAfterChange(draft.begin(), { outcome, summary, confirmed: false, over: null });
  const labels = { upheld: w('Upheld', 'Aceptado'), settled: w('Settled', 'Resuelto por acuerdo'), withdrawn: w('Withdrawn', 'Retirado'), denied: w('Denied', 'Denegado'), other: w('Other', 'Otro') };
  const reason = !outcome ? w('Choose an outcome.', 'Selecciona un resultado.')
    : !caseTextLength(summary) || caseTextLength(summary) > OUTCOME_SUMMARY_MAX ? w(`Enter a summary of 1 to ${OUTCOME_SUMMARY_MAX} characters.`, `Escribe un resumen de 1 a ${OUTCOME_SUMMARY_MAX} caracteres.`)
      : !confirmed ? w('Confirm that the worker can read the outcome.', 'Confirma que la persona afiliada puede leer el resultado.') : undefined;
  return <>
    {draft.shown ? <>
      {recorded ? <>
        <Body>{`${labels[recorded.outcome] ?? labels.other}. ${[recordedBy(), moment(recorded.updatedAt)].filter(Boolean).join(', ')}.`}</Body>
        <Body>{recorded.summary}</Body>
        <Body muted>{w('This replaces the previously recorded outcome.', 'Esto reemplaza el resultado registrado anteriormente.')}</Body>
      </> : null}
      <ButtonRow accessibilityRole="radiogroup" accessibilityLabel={w('Outcome', 'Resultado')}>
        {CASE_OUTCOMES.map((value) => <Button fitWords key={value} label={labels[value]} variant="secondary" accessibilityRole="radio" selected={outcome === value}
          disabled={locked} disabledReason={locked && !tool.busy ? w('Check the previous save first.', 'Comprueba primero el intento anterior.') : undefined}
          onPress={() => draft.set({ outcome: value, confirmed: false, over: null })} />)}
      </ButtonRow>
      <CaseToolInput label={w('Outcome summary', 'Resumen del resultado')} hint={w(`Up to ${OUTCOME_SUMMARY_MAX} characters. The worker can read this summary.`, `Hasta ${OUTCOME_SUMMARY_MAX} caracteres. La persona afiliada puede leer este resumen.`)}
        value={summary} locked={locked} onChange={(value) => draft.set({ summary: value, confirmed: false, over: null })} />
      <Body>{w('Recording an outcome resolves the issue and can notify the worker.', 'Registrar un resultado resuelve el asunto y puede notificar al trabajador.')}</Body>
      <Button fitWords label={w('I confirm the worker can see the outcome and summary', 'Confirmo que la persona afiliada puede ver el resultado y el resumen')}
        variant="secondary" accessibilityRole="button" selected={confirmed} disabled={locked}
        disabledReason={locked && !tool.busy ? w('Check the previous save first.', 'Comprueba primero el intento anterior.') : undefined}
        onPress={() => draft.set(confirmed ? { confirmed: false, over: null } : { confirmed: true, over })} />
      {!tool.uncertain ? <Button fitWords label={check ? w('Retry recording outcome', 'Volver a intentar registrar el resultado') : w('Save outcome', 'Guardar resultado')}
        busy={tool.busy} disabled={!!reason || (check && !tool.checked)}
        disabledReason={check && !tool.checked ? w('Refresh and check the previous save first.', 'Actualiza y comprueba primero el intento anterior.') : reason}
        onPress={() => {
          if (!outcome || reason) return;
          if (check && tool.data && isStored(tool.data)) { tool.confirmObserved(found); return; }
          const seen = tool.data?.seen ?? null;
          // Another outcome came up while an earlier press was being checked, a colleague's or
          // one's own from another device: the confirmation was given before it was shown.
          const unseen = check && draft.value.over !== over;
          let repeat = check;
          void tool.save(async (writer) => {
            const answered = notices.press(repeat);
            repeat = true;
            if (unseen) throw new StaffCaseError('caseChanged');
            answered(await recordFormalCaseOutcome(writer, caseID, outcome, summary, confirmed, seen));
          }, isStored, begin, found, check);
        }} /> : null}
    </> : !tool.practice && !tool.loaded && !tool.readFailed ? <Loading /> : null}
    {tool.feedback(check)}
    <ToldLine told={notices.told} />
    <Discard tool={tool} draft={draft} onDiscarded={notices.clear} />
  </>;
}

function ChangeStatus({ caseID, onChanged, onRefresh }: StaffCasePanelProps) {
  const w = useStaffCaseWords();
  const unanswered = w('We couldn’t confirm that the status was saved. Your reason is still here. Check the issue before trying again.',
    'No pudimos confirmar si se guardó el estado. Tu motivo sigue aquí. Revisa el asunto antes de volver a intentarlo.');
  const tool = useCaseTool(caseID, loadStaffCaseStatus, onChanged, onRefresh, {
    refused: w('This issue has changed since you opened it, so the status was not saved. Your reason is still here. Check the issue as it is now, then save again.',
      'Este asunto cambió después de que lo abriste, así que no se guardó el estado. Tu motivo sigue aquí. Revisa cómo está el asunto ahora y luego guarda de nuevo.'),
    unanswered,
  });
  const now = tool.data?.status;
  const caseVersion = (read: typeof tool.data | null) => JSON.stringify([read?.status ?? null, read?.version ?? null]);
  const draft = useRetainedDraft({ surface: staffStatusSurface, item: caseID, fresh: tool.readable, scope: CASE_DRAFT_SCOPE, empty: EMPTY_STATUS,
    basis: tool.data ? caseVersion(tool.data) : undefined });
  const { status, reason } = draft.value;
  const notices = useTold();
  const check = draft.pending === 'uncertain';
  // An earlier press had no answer: when a later one finds nobody left to tell, nobody knows whom that one told.
  const lost = draft.unanswered;
  useWordsAfterNoAnswer(draft, { status, reason }, tool, () => caseVersion(tool.latest()));
  // #15869: chosen before the page was left or drawn anew, and the case has changed since. Nobody
  // said so yet, so the first press saves nothing and says it. Words of a save without an answer
  // already stand under "Check the case before trying again". While the page stays open the save
  // itself compares with what is on screen.
  const [unseen, setUnseen] = useState<boolean | null>(null);
  if (unseen === null && tool.loaded && draft.shown) setUnseen(draft.stale && !check && !lost);
  const locked = tool.busy || tool.unread || draft.pending !== false;
  const labels = { active: w('Active', 'Activo'), resolved: w('Resolved', 'Resuelto') };
  const problem = !status || status === now ? w('Choose a different status.', 'Selecciona un estado distinto.')
    : !caseTextLength(reason) || caseTextLength(reason) > CHANGE_REASON_MAX ? w(`Enter a reason of 1 to ${CHANGE_REASON_MAX} characters.`, `Escribe un motivo de 1 a ${CHANGE_REASON_MAX} caracteres.`) : undefined;
  return <>
    {draft.shown && (tool.loaded || check || lost) ? <>
      {tool.loaded ? <Body>{w('Current status:', 'Estado actual:')} {now === 'active' || now === 'resolved' ? labels[now] : w('Other', 'Otro')}</Body> : null}
      <ChoiceRow label={w('New status', 'Nuevo estado')} words={[labels.active, labels.resolved]}>
        {(check) => (['active', 'resolved'] as const).map((value) => <Button key={value} fitWords label={labels[value]} selected={(status ?? now) === value} variant="secondary"
          icon={(status ?? now) === value ? check(labels[value], locked) : undefined}
          accessibilityRole="radio" disabled={locked} disabledReason={locked && !tool.busy ? w('Check the previous save first.', 'Comprueba primero el intento anterior.') : undefined}
          onPress={() => draft.set({ status: value })} />)}
      </ChoiceRow>
      <CaseToolInput label={w('Reason for change', 'Motivo del cambio')} hint={w(`1 to ${CHANGE_REASON_MAX} characters.`, `De 1 a ${CHANGE_REASON_MAX} caracteres.`)}
        value={reason} locked={locked} onChange={(value) => draft.set({ reason: value })} />
      {lost && !tool.warns ? <Notice accessibilityRole="alert">{unanswered}</Notice> : null}
      {!tool.uncertain ? <Button fitWords label={w('Save status', 'Guardar estado')} busy={tool.busy}
        disabled={!!problem || check || tool.unread} disabledReason={check || tool.unread ? w('Refresh and check the previous save first.', 'Actualiza y comprueba primero el intento anterior.') : problem}
        onPress={() => {
          if (!status || problem) return;
          const shown = tool.data;
          const changed = unseen === true && draft.stale;
          void tool.save(async (writer) => {
            if (changed) { setUnseen(false); throw new StaffCaseError('caseChanged'); }
            const answered = notices.press(lost);
            answered(await changeStaffCaseStatus(writer, caseID, status, reason, shown ? { value: shown.status, version: shown.version, ownSave: tool.ownSave() } : null));
          }, () => false, () => unlockAfterChange(draft.begin(), { status, reason }, () => caseVersion(tool.latest())), draft.discard, lost, 'reread',
          // Stored now, by whomever: who was told is not known.
          (fresh) => { if (fresh.status === status) notices.found(); });
        }} /> : null}
    </> : !tool.practice && !tool.loaded && !tool.readFailed ? <Loading /> : null}
    {tool.feedback(check)}
    <ToldLine told={notices.told} />
    <Discard tool={tool} draft={draft} onDiscarded={notices.clear} />
  </>;
}

type StaffAccess = Awaited<ReturnType<typeof loadStaffCaseAccess>>;

function useGrantDetails(caseID: string, data: StaffAccess | undefined, writer: MobileSessionWriter, opening: number) {
  const scope = useStaffCaseScope(caseID);
  const requests = useBusinessRequests(writer, scope);
  const captureRequest = useStaffCaseRequest(writer);
  const [attempt, setAttempt] = useState(0);
  const [candidates, setCandidates] = useState<{ data: StaffAccess; opening: number; attempt: number; value: CaseAssignmentCandidate[] | null }>();
  const [grantors, setGrantors] = useState<{ data: StaffAccess; value: Map<string, string> }>();
  useEffect(() => {
    if (!data?.restricted) return;
    const ticket = requests.capture();
    let live = true;
    const request = captureRequest(() => live && ticket.isCurrent());
    // These are optional details. Neither read can delay the grant list or
    // the reread that checks whether a revocation was saved.
    async function publish<T>(load: (writer: MobileSessionWriter) => Promise<T>, set: (value: T) => void) {
      const value = await withReadDeadline(load(request.writer));
      if (!request.isCurrent()) return;
      await withReadDeadline(request.writer.session());
      if (request.isCurrent()) set(value);
    }
    void publish(async (bound) => readCaseAssignmentCandidates(await bound.client(), caseID),
      (value) => setCandidates({ data, opening, attempt, value })).catch(() => {
      if (request.isCurrent()) setCandidates({ data, opening, attempt, value: null });
    });
    const ids = [...new Set(data.grants.map((grant) => grant.granted_by).filter(Boolean))];
    void publish((bound) => loadStaffCaseGrantors(bound, ids), (value) => setGrantors({ data, value })).catch(() => {
      // swallow-ok: the name is optional; the grant's reason and date still identify it.
    });
    return () => { live = false; };
  }, [captureRequest, caseID, data, requests, opening, attempt]);
  return {
    candidates: candidates?.data === data && candidates?.opening === opening && candidates.attempt === attempt ? candidates.value : undefined,
    grantors: grantors?.data === data ? grantors?.value : undefined,
    retry: () => setAttempt((value) => value + 1),
  };
}

function ManageAccess({ caseID, onChanged, onRefresh, opening }: StaffCasePanelProps & { opening: number }) {
  const w = useStaffCaseWords();
  const { language, regionalFormats } = useNativeUi();
  const { viewerZone, zones } = useSessionViewerTimeZone();
  // #16618: what is said when the restriction is another one by now. Typed words ask to
  // restrict the case or to replace its reason; without any, the press was to lift it.
  type Access = Awaited<ReturnType<typeof loadStaffCaseAccess>>;
  const newer = (unsure: boolean, now: Access | null): string => {
    const typed = !!restriction.value.reason.trim();
    const saved = now?.reason ? w(`Saved reason: ${now.reason}`, `Motivo guardado: ${now.reason}`) : '';
    const happened = unsure ? w('We couldn’t confirm that your change to the restriction was saved.', 'No pudimos confirmar si se guardó tu cambio de la restricción.')
      : !now ? w('The restriction was changed after you opened this page. Nothing of yours was saved. Refresh to see it.', 'La restricción cambió después de que abriste esta página. No se guardó nada de lo tuyo. Actualiza para verla.')
        : !typed ? w('The restriction was changed after you opened this page, so it was not removed.', 'La restricción cambió después de que abriste esta página, así que no se quitó.')
          : now.restricted ? w('This issue is already restricted, so your reason was not saved.', 'Este asunto ya está restringido, así que no se guardó tu motivo.')
            : w('The restriction was removed after you opened this page, so your reason was not saved.', 'La restricción se quitó después de que abriste esta página, así que no se guardó tu motivo.');
    const next = !now ? '' : !now.restricted ? w('The issue has standard access now.', 'Ahora el asunto tiene acceso estándar.')
      : typed ? w('Your reason is still here. Press again to replace the saved one.', 'Tu motivo sigue aquí. Vuelve a pulsar para reemplazar el guardado.')
        : w('Press again to remove it.', 'Vuelve a pulsar para quitarla.');
    return [happened, saved, next].filter(Boolean).join(' ');
  };
  const tool = useCaseTool(caseID, loadStaffCaseAccess, onChanged, onRefresh, { refused: (now) => newer(false, now), unanswered: (now) => newer(true, now) });
  const contentOf = (access: Access | null) => restrictionContent(access?.restricted ?? false, access?.reason ?? null);
  const restriction = useRetainedDraft({ surface: staffRestrictionSurface, item: caseID, fresh: tool.loaded, scope: CASE_DRAFT_SCOPE, empty: EMPTY_RESTRICTION,
    basis: tool.data ? contentOf(tool.data) : undefined });
  const grantDraft = useRetainedDraft({ surface: staffGrantSurface, item: caseID, fresh: tool.loaded, scope: CASE_DRAFT_SCOPE, empty: EMPTY_GRANT });
  const [revoke, setRevoke] = useState<string | null>(null);
  const restrictionReason = restriction.value.reason;
  const { reason: grantReason, person } = grantDraft.value;
  const checkRestriction = restriction.pending === 'uncertain';
  const checkGrant = grantDraft.pending === 'uncertain';
  const check = checkRestriction || checkGrant;
  const locked = tool.busy || tool.uncertain || check;
  const data = tool.data;
  const details = useGrantDetails(caseID, data, tool.writer, opening);
  const restrictionMatches = (fresh: NonNullable<typeof data>) =>
    fresh.caseID === caseID && fresh.restricted && fresh.reason?.trim() === restrictionReason.trim();
  const candidates = details.candidates?.filter((p) => p.roles.includes('coordinator')) ?? [];
  const names = new Map(selectableAssignees(candidates).map((p) => [p.userId, safeAssignmentName(p.fullName)!]));
  const eligible = candidates.filter((p) => names.has(p.userId) && p.userId !== tool.writer.userId && !data?.grants.some((g) => g.grantee_user_id === p.userId));
  const people = new Map(details.candidates?.map((p) => [p.userId, p]));
  const grantNames = new Map(selectableAssignees(details.candidates ?? []).map((p) => [p.userId, safeAssignmentName(p.fullName)!]));
  const caseZone = data?.timeZone;
  const groupZone = caseZone && isTimeZone(caseZone) ? caseZone : UNKNOWN_TIME_ZONE;
  const displayZone = zones.released && viewerZone && isTimeZone(viewerZone) ? viewerZone : groupZone;
  const clocks = [...new Set([displayZone, groupZone])].map((zone) => {
    const clock = regionalDateTimeFormat(language, {
      timeZone: zone, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', // zone-labelled
    }, regionalFormats);
    return (at: Date) => `${clock.format(at).replace(/[\u202F\u00A0]/gu, ' ')} ${zoneLabel(at, zone)}`;
  });
  const grants = data?.grants.map((grant) => {
    const name = grantNames.get(grant.grantee_user_id) ?? w('Worker', 'Persona afiliada');
    const grantor = safeAssignmentName(details.grantors?.get(grant.granted_by) ?? null) ?? grantNames.get(grant.granted_by);
    const reason = safeAssignmentName(grant.reason?.replace(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi, w('[ID hidden]', '[ID oculto]')) ?? null);
    const roles = people.get(grant.grantee_user_id)?.roles ?? [];
    const roleLabel = [roles.includes('coordinator') && w('Campaign lead', 'líder de campaña'), roles.includes('steward') && w('Committee', 'miembro del comité')].filter(Boolean).join(', ');
    const at = new Date(grant.granted_at);
    const date = Number.isFinite(at.getTime()) ? clocks.map((format) => format(at)).join(' / ') : null;
    const label = [name, roleLabel, date, grantor && w(`Granted by: ${grantor}`, `Otorgado por: ${grantor}`),
      reason && w(`Reason: ${reason}`, `Motivo: ${reason}`)].filter(Boolean).join(' · ');
    return { grant, label, key: assignmentNameKey(label), mine: grant.grantee_user_id === tool.writer.userId };
  }) ?? [];
  // Include the current person's grant: even though they cannot revoke it,
  // another grant with the same identifying text is unsafe to select.
  const counts = new Map<string, number>();
  for (const { key } of grants) counts.set(key, (counts.get(key) ?? 0) + 1);
  const selected = grants.find(({ grant, mine }) => grant.id === revoke && !mine);
  const ambiguous = (key: string) => (counts.get(key) ?? 0) > 1;
  const cannotDistinguish = w('Grants with the same details cannot be safely distinguished on mobile.', 'No se pueden distinguir de forma segura en el móvil los permisos con los mismos datos.');
  const bounds = w(`Use ${ACCESS_REASON_MIN} to ${ACCESS_REASON_MAX} characters.`, `Usa de ${ACCESS_REASON_MIN} a ${ACCESS_REASON_MAX} caracteres.`);
  const wait = w('Check or discard the previous save first.', 'Comprueba o descarta primero el intento anterior.');
  // A colleague restricted the case while a reason was typed here: the words stay, and the
  // button replaces the saved reason. It never turns into "Remove restriction" under them.
  const replaces = !!data?.restricted && !checkRestriction && (restriction.value.replaces || !!restrictionReason.trim());
  const restricts = checkRestriction || replaces || !data?.restricted;
  const restrictionLabel = replaces ? w('Replace the saved reason', 'Reemplazar el motivo guardado') : checkRestriction
    ? data?.restricted ? w('Save pending restriction reason', 'Guardar el motivo pendiente de la restricción') : w('Retry restriction', 'Volver a intentar restringir')
    : data?.restricted ? w('Remove restriction', 'Quitar restricción') : w('Restrict issue', 'Restringir asunto');
  return <>
    {data && restriction.shown && grantDraft.shown ? <>
      <Body>{data.restricted ? w('Restricted access', 'Acceso restringido') : w('Standard access', 'Acceso estándar')}</Body>
      {data.reason ? <Body>{w('Saved reason:', 'Motivo guardado:')} {data.reason}</Body> : null}
      {restricts
        ? <CaseToolInput label={w('Reason for restriction', 'Motivo de la restricción')} hint={bounds} value={restrictionReason} locked={locked}
          onChange={(value) => restriction.set({ reason: value, replaces: data.restricted })} />
        : <Body muted>{w('Removing the restriction restores standard issue access.', 'Quitar la restricción restaura el acceso estándar al asunto.')}</Body>}
      {checkRestriction && data.restricted && !restrictionMatches(data) ? <Body muted>{w('The saved restriction has a different reason. You can save your pending reason or discard it.', 'La restricción guardada tiene otro motivo. Puedes guardar tu motivo pendiente o descartarlo.')}</Body> : null}
      {!tool.uncertain && !checkGrant ? <Button fitWords label={restrictionLabel}
        busy={tool.busy} disabled={(checkRestriction && !tool.checked) || (restricts && !validAccessReason(restrictionReason))}
        disabledReason={checkRestriction && !tool.checked ? wait : bounds}
        onPress={() => {
          const next = restricts;
          // Another restriction came up since these words were typed: the first press shows it.
          const unseen = next && restriction.stale && !checkRestriction;
          void tool.save(async (writer) => {
            if (unseen) throw new StaffCaseError('caseChanged');
            await setStaffCaseRestriction(writer, caseID, next, restrictionReason, contentOf(data));
          }, (fresh) => next ? restrictionMatches(fresh) : fresh.caseID === caseID && !fresh.restricted,
            next ? () => unlockAfterChange(restriction.begin(), { reason: restrictionReason, replaces: true }, () => contentOf(tool.latest())) : undefined, restriction.discard, checkRestriction);
        }} /> : null}
      {replaces && !tool.uncertain ? <Button fitWords label={w('Discard my reason', 'Descartar mi motivo')} variant="secondary" busy={tool.busy}
        onPress={() => { restriction.discard(); tool.forget(); }} /> : null}
      {data.restricted ? <>
        <Body>{w('Explicit issue access', 'Acceso explícito al asunto')}</Body>
        <Body muted>{w('Only eligible campaign leads who already cover the worker can receive explicit access.', 'Solo los líderes de campaña autorizados que ya atienden al trabajador pueden recibir acceso explícito.')}</Body>
        {data.grants.length === 0 ? <Body muted>{w('No active grants.', 'No hay permisos activos.')}</Body> : null}
        {grants.some(({ key, mine }) => !mine && ambiguous(key)) ? <Body muted>{cannotDistinguish}</Body> : null}
        {grants.map(({ grant, label, mine }) => {
          const unavailable = mine ? w('Ask another issue manager to remove your grant.', 'Pide a otra persona responsable del asunto que retire tu permiso.') : undefined;
          return <Button fitWords key={grant.id} label={w(`Revoke access: ${label}`, `Retirar acceso: ${label}`)}
            variant="secondary" expanded={revoke === grant.id} busy={tool.busy} disabled={mine || locked}
            disabledReason={unavailable ?? wait} onPress={() => setRevoke(revoke === grant.id ? null : grant.id)} />;
        })}
        {selected && !tool.uncertain ? <Button fitWords label={w(`Confirm removal of access: ${selected.label}`, `Confirmar la retirada de acceso: ${selected.label}`)} variant="destructive"
          busy={tool.busy} disabled={locked || ambiguous(selected.key)} disabledReason={ambiguous(selected.key) ? cannotDistinguish : wait} onPress={() => {
            if (locked || ambiguous(selected.key)) return;
            void tool.save((writer) => revokeStaffCaseAccess(writer, selected.grant),
              (fresh) => fresh.restricted && !fresh.grants.some((g) => g.id === selected.grant.id), undefined, () => setRevoke(null), false, 'reselect');
          }} /> : null}
        {names.size < candidates.length ? <Body muted>{w('People without distinguishable names cannot be selected.', 'No se puede seleccionar a personas cuyos nombres no se distinguen.')}</Body> : null}
        {details.candidates === undefined ? <Body muted>{w('Loading campaign leads for new grants…', 'Cargando la lista de líderes de campaña para nuevos permisos…')}</Body>
          : details.candidates === null ? <>
            <Notice accessibilityRole="alert">{w('Could not load campaign leads for new grants.', 'No se pudo cargar la lista de líderes de campaña para nuevos permisos.')}</Notice>
            <Button fitWords label={w('Retry loading campaign leads', 'Volver a cargar la lista de líderes de campaña')} variant="secondary" onPress={details.retry} />
          </>
          : eligible.length === 0 ? <Body muted>{w('No other named campaign leads are available to grant access.', 'No hay más líderes de campaña identificables a quienes dar acceso.')}</Body> : null}
        {eligible.length > 0 ? <>
          <ButtonRow accessibilityRole="radiogroup" accessibilityLabel={w('Campaign lead to grant access', 'Líder de campaña que recibirá acceso')}>
            {eligible.map((candidate) => <Button fitWords key={candidate.userId} label={names.get(candidate.userId)!} variant="secondary" accessibilityRole="radio"
              selected={candidate.userId === person} busy={tool.busy} disabled={locked} disabledReason={wait} onPress={() => grantDraft.set({ person: candidate.userId })} />)}
          </ButtonRow>
          <CaseToolInput label={w('Reason for granting access', 'Motivo para dar acceso')} hint={bounds} value={grantReason} locked={locked}
            onChange={(value) => grantDraft.set({ reason: value })} />
          {!tool.uncertain && !checkRestriction && !checkGrant ? <Button fitWords label={w('Grant access', 'Dar acceso')} busy={tool.busy}
            disabled={!eligible.some((candidate) => candidate.userId === person) || !validAccessReason(grantReason)}
            disabledReason={!eligible.some((candidate) => candidate.userId === person) ? w('Choose a campaign lead.', 'Selecciona un líder de campaña.') : bounds}
            onPress={() => {
              if (person) void tool.save((writer) => grantStaffCaseAccess(writer, caseID, person, grantReason),
                (fresh) => fresh.grants.some((g) => g.grantee_user_id === person), grantDraft.begin, grantDraft.discard);
            }} /> : null}
        </> : null}
        {checkGrant && !tool.uncertain ? <Button fitWords label={w('Retry access grant', 'Volver a intentar dar acceso')} busy={tool.busy}
          disabled={!tool.checked || (!eligible.some((candidate) => candidate.userId === person) && !data.grants.some((g) => g.grantee_user_id === person))}
          disabledReason={!tool.checked ? wait : w('That campaign lead can no longer be selected.', 'Ya no se puede seleccionar a quien elegiste como líder de campaña.')}
          onPress={() => {
            if (!person) return;
            if (data.grants.some((g) => g.grantee_user_id === person)) { tool.confirmObserved(grantDraft.discard); return; }
            void tool.save((writer) => grantStaffCaseAccess(writer, caseID, person, grantReason),
              (fresh) => fresh.grants.some((g) => g.grantee_user_id === person), grantDraft.begin, grantDraft.discard, true);
          }} /> : null}
      </> : null}
    </> : !tool.practice && !tool.loaded && !tool.readFailed ? <Loading /> : null}
    {tool.feedback(check, (fresh) => {
      if (!checkRestriction || !restrictionMatches(fresh)) return false;
      restriction.discard();
      return true;
    })}
    <Discard tool={tool} draft={checkGrant ? grantDraft : restriction} />
  </>;
}

function Loading() {
  const w = useStaffCaseWords();
  return <Body muted>{w('Loading issue tools…', 'Cargando las herramientas del asunto…')}</Body>;
}

function Discard({ tool, draft, onDiscarded }: { tool: { busy: boolean; uncertain: boolean; forget: () => void }; draft: { pending: unknown; unanswered: boolean; discard: () => void }; onDiscarded?: () => void }) {
  const w = useStaffCaseWords();
  if (!tool.uncertain && draft.pending !== 'uncertain' && !draft.unanswered) return null;
  return <Button fitWords label={w('Discard pending change', 'Descartar el cambio pendiente')} variant="secondary" busy={tool.busy}
    // Given up, not found again: whether it was stored is unknown, so nothing is said about who was told.
    onPress={() => { draft.discard(); tool.forget(); onDiscarded?.(); }} />;
}
