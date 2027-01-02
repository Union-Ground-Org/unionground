import { lazy, Suspense, type ReactNode } from 'react';
import { Body, Button, Heading, Notice } from '../components/ui';
import { useNativeUi } from '../lib/useNativeUi';
import { useRetainedDraft } from '../lib/retainedDraft';
import { zonePlaceLabel } from '../../../../src/lib/groupTimeZoneModel.js';
import { formatZoneInstant, isTimeZone } from '../../../../src/lib/zoneTime.js';
import {
  CASE_REMINDER_TITLE_MAX, CASE_REMINDER_TITLE_MIN, caseTextLength,
  createFollowUpReminder, loadIdentityVisibility, loadStaffCaseTools, setCaseIdentityPrivate,
  setFollowUpReminderStatus, setStageChecklistItem,
} from '../services/staffCaseTools';
import { CASE_DRAFT_SCOPE, followUpSurface, type FollowUpDraft } from './caseRetainedDrafts';
import { CaseToolDisclosure, CaseToolInput, unlockAfterChange, useCaseTool, useStaffCaseScope, useStaffCaseWords, useWordsAfterNoAnswer, type StaffCasePanelProps } from './StaffCaseControls';

const FollowUpDateField = lazy(() => import('./FollowUpDateField'));

const EMPTY_REMINDER: FollowUpDraft = { title: '', at: null };

export function StaffCaseWorkflowTools(props: StaffCasePanelProps) {
  const scope = useStaffCaseScope(props.caseID);
  const w = useStaffCaseWords();
  return <CaseToolDisclosure key={scope} caseID={props.caseID} part="more" label={w('More issue tools', 'Más herramientas del asunto')}>
    <Workflow {...props} />
  </CaseToolDisclosure>;
}

function Workflow(props: StaffCasePanelProps) {
  const w = useStaffCaseWords();
  const tool = useCaseTool(props.caseID, loadStaffCaseTools, props.onChanged, props.onRefresh);
  const wait = w('Check the previous change first.', 'Comprueba primero el cambio anterior.');
  return <>
    {tool.data ? <>
      <CaseToolDisclosure caseID={props.caseID} part="reminders" label={w('Follow-up reminders', 'Recordatorios de seguimiento')}><Reminders caseID={props.caseID} tool={tool} /></CaseToolDisclosure>
      {tool.data.checklists.some((list) => list.items.length > 0) ? <CaseToolDisclosure caseID={props.caseID} part="checklists" label={w('Stage checklists', 'Listas de verificación por paso')}>
        {tool.data.checklists.filter((list) => list.items.length > 0).map((list) => <HeadingList key={list.id} title={list.title}>
          {list.items.map((item) => <Button key={item.id} fitWords accessibilityRole="button" variant="secondary" selected={Boolean(item.completed_at)}
            label={item.required ? w(`${item.label} (required)`, `${item.label} (obligatorio)`) : item.label}
            accessibilityValue={{ text: item.completed_at ? w('Complete', 'Completado') : w('Incomplete', 'Incompleto') }} busy={tool.busy}
            disabled={tool.uncertain || tool.unread} disabledReason={wait}
            onPress={() => {
              const complete = !item.completed_at;
              void tool.save((writer) => setStageChecklistItem(writer, item.id, complete),
                (data) => data.checklists.some((checklist) => checklist.items.some((fresh) => fresh.id === item.id && Boolean(fresh.completed_at) === complete)));
            }} />)}
        </HeadingList>)}
      </CaseToolDisclosure> : null}
    </> : null}
    {!tool.data && !tool.practice && !tool.readFailed ? <Body muted>{w('Loading issue tools…', 'Cargando las herramientas del asunto…')}</Body> : null}
    {tool.feedback()}
    {tool.uncertain ? <Button fitWords label={w('Discard pending change', 'Descartar el cambio pendiente')} variant="secondary" busy={tool.busy} onPress={tool.forget} /> : null}
    <Identity {...props} />
  </>;
}

function HeadingList({ title, children }: { title: string; children: ReactNode }) {
  return <><Heading level={3}>{title}</Heading>{children}</>;
}

type WorkflowTool = ReturnType<typeof useCaseTool<Awaited<ReturnType<typeof loadStaffCaseTools>>>>;

function Reminders({ caseID, tool }: { caseID: string; tool: WorkflowTool }) {
  const { language, regionalFormats } = useNativeUi();
  const w = useStaffCaseWords();
  const draft = useRetainedDraft({ surface: followUpSurface, item: caseID, empty: EMPTY_REMINDER, fresh: tool.loaded, scope: CASE_DRAFT_SCOPE });
  const { title, at } = draft.value;
  const reminders = tool.data?.reminders ?? [];
  const rawZone = tool.data?.zone;
  const zone = typeof rawZone === 'string' && isTimeZone(rawZone) ? rawZone : null;
  const place: string = zonePlaceLabel(zone, language);
  const check = draft.pending === 'uncertain';
  const locked = tool.busy || tool.uncertain || draft.pending !== false;
  const wait = w('Check the previous change first.', 'Comprueba primero el cambio anterior.');
  const hint = w(`Use ${CASE_REMINDER_TITLE_MIN} to ${CASE_REMINDER_TITLE_MAX} characters.`, `Usa de ${CASE_REMINDER_TITLE_MIN} a ${CASE_REMINDER_TITLE_MAX} caracteres.`);
  const active = reminders.filter((reminder) => ['scheduled', 'snoozed', 'fired'].includes(reminder.status));
  const sameReminder = (value: typeof reminders[number]) => value.title === title.trim() && new Date(value.remind_at).getTime() === at?.getTime();
  // A reminder this refresh already read back is confirmed, not sent again, so its time may have passed.
  const observed = check && tool.checked && reminders.some(sameReminder);
  const problem = observed ? undefined
    : !zone ? w('The issue’s group time zone is unavailable. Refresh before setting a reminder.', 'La zona horaria del grupo del asunto no está disponible. Actualiza antes de programar un recordatorio.')
      : caseTextLength(title) < CASE_REMINDER_TITLE_MIN || caseTextLength(title) > CASE_REMINDER_TITLE_MAX ? hint
        : !at || at.getTime() <= Date.now() ? w('Choose a future date and time.', 'Selecciona una fecha y hora futuras.') : undefined;
  return <>
    {zone ? <Body muted>{w(`Group time zone: ${place}`, `Zona horaria del grupo: ${place}`)}</Body> : null}
    {active.length === 0 ? <Body muted>{w('No pending reminders of yours for this issue.', 'No tienes recordatorios pendientes para este asunto.')}</Body> : null}
    {active.map((reminder) => <HeadingList key={reminder.id} title={reminder.title}>
      <Body>{zone ? formatZoneInstant(reminder.remind_at, language, zone, regionalFormats) : w('Group time zone unavailable', 'Zona horaria del grupo no disponible')}</Body>
      {(['completed', 'dismissed'] as const).map((action) => <Button key={action} fitWords variant="secondary"
        label={action === 'completed' ? w('Complete reminder', 'Completar recordatorio') : w('Dismiss reminder', 'Descartar recordatorio')}
        accessibilityLabel={action === 'completed' ? w(`Complete reminder: ${reminder.title}`, `Completar recordatorio: ${reminder.title}`) : w(`Dismiss reminder: ${reminder.title}`, `Descartar recordatorio: ${reminder.title}`)}
        busy={tool.busy} disabled={tool.uncertain || tool.unread || check} disabledReason={wait}
        onPress={() => { void tool.save((writer) => setFollowUpReminderStatus(writer, reminder.id, action),
          (data) => data.reminders.some((fresh) => fresh.id === reminder.id && fresh.status === action)); }} />)}
    </HeadingList>)}
    {check ? <Body>{w('If the first save is still on its way, retrying can create a second reminder.', 'Si el primer intento aún está en curso, volver a intentarlo puede crear otro recordatorio.')}</Body> : null}
    {draft.shown ? <>
      <CaseToolInput label={w('Reminder title', 'Título del recordatorio')} hint={hint} value={title} locked={locked}
        onChange={(value) => draft.set({ title: value })} />
      {zone ? <Suspense fallback={<Body muted>{w('Loading date picker…', 'Cargando el selector de fecha…')}</Body>}>
        <FollowUpDateField label={w('Remind me on', 'Recordarme el')} timeZone={zone} value={at} disabled={locked}
          onChange={(value) => draft.set({ at: value })} />
      </Suspense> : null}
      {!tool.uncertain ? <Button fitWords label={check ? w('Retry creating reminder', 'Volver a intentar crear el recordatorio') : w('Create reminder', 'Crear recordatorio')}
        busy={tool.busy} disabled={!!problem || tool.unread || (check && !tool.checked)} disabledReason={tool.unread || (check && !tool.checked) ? wait : problem}
        onPress={() => {
          if (observed) { tool.confirmObserved(draft.discard); return; }
          if (!at || problem) return;
          const before = new Set(reminders.map((r) => r.id));
          void tool.save((writer) => createFollowUpReminder(writer, caseID, title, at),
            (data) => data.reminders.some((r) => !before.has(r.id) && sameReminder(r)), draft.begin, draft.discard, check);
        }} /> : null}
      {check && !tool.uncertain ? <>
        {tool.feedback(true)}
        <Button fitWords label={w('Discard pending reminder', 'Descartar el recordatorio pendiente')} variant="secondary" busy={tool.busy} onPress={draft.discard} />
      </> : null}
    </> : null}
    {!zone ? <Button fitWords label={w('Check group time zone', 'Comprobar la zona horaria del grupo')} variant="secondary" busy={tool.busy}
      onPress={() => { void tool.refresh(); }} /> : null}
  </>;
}

function Identity({ caseID, onChanged, onRefresh }: StaffCasePanelProps) {
  const w = useStaffCaseWords();
  const tool = useCaseTool(caseID, loadIdentityVisibility, onChanged, onRefresh);
  const discard = tool.uncertain ? <Button fitWords label={w('Discard pending change', 'Descartar el cambio pendiente')}
    variant="secondary" busy={tool.busy} onPress={tool.forget} /> : null;
  if (!tool.data?.canChange) return tool.practice ? null : <>{tool.feedback(false, undefined, false)}{discard}</>;
  const hidden = tool.data.private;
  return <CaseToolDisclosure caseID={caseID} part="identity" label={w('Issue identity', 'Identidad del asunto')}>
    <Body>{hidden ? w('The worker’s identity is hidden from other committee members.', 'La identidad de la persona trabajadora está oculta para el resto del comité.')
      : w('Committee members with coverage can see the worker’s identity.', 'Quienes integran el comité con cobertura pueden ver la identidad de la persona trabajadora.')}</Body>
    {!tool.uncertain ? <Button fitWords label={hidden ? w('Restore standard identity visibility', 'Restaurar la visibilidad estándar de la identidad')
      : w('Hide identity from other committee members', 'Ocultar la identidad al resto del comité')} variant="secondary" busy={tool.busy}
      onPress={() => {
        void tool.save((writer) => setCaseIdentityPrivate(writer, caseID, !hidden),
          (fresh) => fresh?.canChange === true && fresh.private === !hidden);
      }} /> : null}
    {tool.feedback()}
    {discard}
  </CaseToolDisclosure>;
}
