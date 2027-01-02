import { isDemoPractice, PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
import { textInLanguage } from '../../../../src/lib/bilingualContent.js';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { useBusinessOperation } from '../lib/useBusinessWriter';
import { BUSINESS_SAVED_STALE, settleBusinessWrite } from '../lib/businessWriteContinuation';
import { useBusinessRequests, useBusinessWriter, useBusinessState } from '../lib/useBusinessWriter';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { TextInput } from '../components/Text';
import { SavedWorkWaiting } from '../components/SavedWorkCheckFailed';
import { Body, Button, Card, Heading, Notice } from '../components/ui';
import { SwitchControl } from '../components/SwitchControl';
import { DisabledStateBoundary } from '../components/DisabledStateBoundary';
import { minimumTouchTarget, pairedFieldsMaxFontScale } from '../theme/tokens';
import { DateField } from '../components/DateField';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { queueAccessibilityAnnouncement } from '../lib/announce';
import { deviceCalendarDay } from '../lib/evidenceTimestamp';
import { withReadDeadline } from '../lib/readDeadline';
import { lookForSaved } from '../lib/unansweredWrite';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { readsAsNoAnswer } from '../lib/fetchNoAnswer';
import { defineRetainedSurface, useRetainedDraft, type Held, type RetainedDraft } from '../lib/retainedDraft';
import { useNativeUi } from '../lib/useNativeUi';
import { nativeChapterText, type NativeLanguage, type NativeUiKey, type NativeUiText } from '../lib/nativeUiCopy';
import { canonicalWorkloadValues, workloadValueProblems } from '../../../../src/lib/workloadValues.js';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { useNativeGroupClock } from '../lib/useNativeGroupClock';
import { businessRpcProvenance } from '../services/businessWriters';
import { useMemberChapterLabel } from '../services/memberSwitches';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { workloadChoiceText, workloadDayWorkedFirst, workloadDependentShown, workloadFieldLabel, workloadStatusText, workloadTitleText } from '../lib/workloadEntryText';
import {
  loadNativeUnitSettings, loadNativeUnitEditor, saveNativeUnitOverrides, saveNativeChapterUnitSettings, saveNativeUnitWorkload,
  loadNativeOrganizationWorkload, saveNativeOrganizationWorkload, findOwnWorkloadEntry, newestOwnWorkloadTime,
  type OrganizationWorkload, type UnitConfiguration, type UnitContext, type UnitCategory, type UnitOverrides, type UnitSettingGroup, type UnitWorkspace,
} from '../services/unitSettings';

const GROUPS: readonly UnitSettingGroup[] = ['workload', 'forms', 'templates', 'capabilities'];
const GROUP_LABELS: Record<UnitSettingGroup, string> = {
  workload: 'Workload categories', forms: 'Forms', templates: 'Task templates', capabilities: 'Officer permissions',
};
const GROUP_LABELS_ES: Record<UnitSettingGroup, string> = {
  workload: 'Categorías de carga de trabajo', forms: 'Formularios', templates: 'Plantillas de tareas', capabilities: 'Permisos de cargos',
};
const groupLabel = (group: UnitSettingGroup, language: NativeLanguage) => language === 'es' ? GROUP_LABELS_ES[group] : GROUP_LABELS[group];
// #9529: an officer permission arrives as its stored "role:permission" key.
// Match the web's access.role and access.cap labels in chapterAccess and chapterFinance;
// the access roles use their standard titles (standards 2.3; #14933 line 5).
const OFFICER_ROLES: Record<string, Record<NativeLanguage, string>> = {
  secretary: { en: 'Secretary', es: 'Secretario/a' }, records: { en: 'Records only', es: 'Solo registros' },
  treasurer: { en: 'Treasurer', es: 'Tesorero/a' }, steward: { en: 'Committee', es: 'Comité' },
  coordinator: { en: 'Campaign lead', es: 'Líder de campaña' }, advisor: { en: 'Advisor', es: 'Asesor/a' },
  admin: { en: 'Admin', es: 'Administrador/a' }, vp: { en: 'Campaign chair', es: 'Presidencia de campaña' },
};
const OFFICER_PERMISSIONS: Record<string, Record<NativeLanguage, string>> = {
  records: { en: 'Minutes and records', es: 'Actas y registros' }, documents: { en: 'Campaign documents', es: 'Documentos de la campaña' },
  notices: { en: 'Campaign notices', es: 'Avisos de la campaña' },
  finance_records: { en: 'Financial records and requests', es: 'Registros y solicitudes financieras' },
  finance_documents: { en: 'Financial documents', es: 'Documentos financieros' },
  finance_publish: { en: 'Publish financial reports and notices', es: 'Publicar informes y avisos financieros' },
  finance_roster: { en: 'Worker names for expense attribution', es: 'Nombres para atribuir gastos' },
};
function officerPermissionLabel(key: string, language: NativeLanguage, chapterTerm?: string): string {
  const [role, permission, ...rest] = key.split(':');
  if (rest.length || !role || !permission || !Object.hasOwn(OFFICER_ROLES, role) || !Object.hasOwn(OFFICER_PERMISSIONS, permission)) {
    return language === 'es' ? 'Permiso no disponible' : 'Permission unavailable';
  }
  return nativeChapterText(`${OFFICER_ROLES[role]![language]} · ${OFFICER_PERMISSIONS[permission]![language]}`, chapterTerm, language);
}
const settingOnOff = (enabled: boolean, language: NativeLanguage) => language === 'es' ? (enabled ? 'Activado' : 'Desactivado') : (enabled ? 'On' : 'Off');
const settingVisibility = (visible: boolean, language: NativeLanguage) => language === 'es' ? (visible ? 'Visible' : 'Oculta') : (visible ? 'Shown' : 'Hidden');
const settingControlLabel = (kind: 'inherit' | 'allow' | 'organization', group: UnitSettingGroup, enabled: boolean, language: NativeLanguage, chapterTerm?: string) => {
  const label = groupLabel(group, language);
  if (language === 'es') {
    if (kind === 'inherit') return `Usar la configuración de la campaña para ${label}: ${settingOnOff(!enabled, language)}`;
    if (kind === 'allow') return `Permitir que quienes son miembros del comité de unidad personalicen ${label}: ${settingOnOff(enabled, language)}`;
    return `Usar la configuración de la organización para ${label}`;
  }
  if (kind === 'inherit') return `${nativeChapterText('Use campaign settings for', chapterTerm, language)} ${label}: ${settingOnOff(!enabled, language)}`;
  if (kind === 'allow') return `Allow unit committee members to customize ${label}: ${settingOnOff(enabled, language)}`;
  return `Use organization settings for ${label}`;
};

export function useNativeUnitContext(onReadFailed?: (error: unknown) => void) {
  const { dashboard, mode, organizationID } = useApp();
  const failure = useRef(onReadFailed);
  failure.current = onReadFailed;
  const scope = `${dashboard?.member.id}:${organizationID}:${dashboard?.member.chapterID}`;
  const [selection, setSelection] = useBusinessDraftState<{ scope: string; unit: string | null }>({ scope, unit: null });
  const [revision, setRevision] = useBusinessDraftState(0);
  const [page, setPage] = useBusinessDraftState({ scope, offset: 0 });
  const offset = page.scope === scope ? page.offset : 0;
  const [state, setState] = useBusinessDraftState<{ scope: string; context: UnitContext | null; error: boolean }>({ scope, context: null, error: false });
  const generation = useRef(0);
  const selected = selection.scope === scope ? selection.unit : null;
  useEffect(() => {
    if (mode !== 'authenticated') return undefined;
    const current = ++generation.current;
    setState({ scope, context: null, error: false });
    void (offset ? loadNativeUnitSettings(selected, offset) : loadNativeUnitSettings(selected)).then((context) => {
      if (current !== generation.current) return;
      if (!context.legacy && (context.actorId !== dashboard?.member.id || context.organizationId !== organizationID || context.chapterId !== dashboard?.member.chapterID)) throw new Error('Work context changed');
      setState({ scope, context, error: false });
    }).catch((error: unknown) => { if (current === generation.current) { setState({ scope, context: null, error: true }); failure.current?.(error); } });
    return () => { generation.current += 1; };
  }, [scope, selected, offset, revision, mode, dashboard?.member.id, dashboard?.member.chapterID, organizationID, setState]);
  const select = (unit: string | null) => {
    // The same unit again changes nothing, so it starts no load and clears nothing.
    if (unit === selected) return;
    generation.current += 1; setState({ scope, context: null, error: false }); setSelection({ scope, unit });
  };
  const context = state.scope === scope ? state.context : null;
  return { context, error: state.scope === scope && state.error, select, offset, page: (next: number) => { generation.current += 1; setState({ scope, context: null, error: false }); setPage({ scope, offset: next }); },
    reload: () => { generation.current += 1; setState({ scope, context: null, error: false }); setSelection({ scope, unit: null }); setRevision((value) => value + 1); } };
}

export function NativeUnitChoice({ workflow, disabled = false, disabledReason }: { workflow: ReturnType<typeof useNativeUnitContext>; disabled?: boolean; disabledReason?: string }) {
  const { t, language } = useNativeUi();
  const { context, error } = workflow;
  const wait = disabledReason ?? t('Wait for the current action to finish.');
  const hasMultipleUnits = (context?.unitCount ?? context?.units.length ?? 0) > 1;
  const unitName = context ? context.unitName ?? context.units.find((unit) => unit.id === context.unitId)?.name : null;
  const chapterTerm = useMemberChapterLabel(language === 'en' && context !== null && !context.legacy && !error && !hasMultipleUnits && unitName == null);
  // Nothing about units shows until the server says they are released.
  if (context?.legacy || (!context && !error)) return null;
  return <Card>
    {error ? <><Body accessibilityRole="alert">{t('Unit settings could not be loaded. Retry to check your current access.')}</Body><Button label={t('Retry unit settings')} onPress={workflow.reload} /></>
      : !context ? <Body>{t('Loading unit settings…')}</Body> : <>
        {hasMultipleUnits ? <><Heading level={3}>{t('Choose the unit for this work')}</Heading>{context.units.map((unit) => <Button fitWords keepPill key={unit.id} label={unit.name} selected={context.unitId === unit.id} variant={context.unitId === unit.id ? 'primary' : 'secondary'} disabled={disabled} disabledReason={wait} onPress={() => workflow.select(unit.id)} />)}</>
          : <Body>{unitName ?? nativeChapterText(t('Campaign settings'), chapterTerm, language)}</Body>}
        {workflow.offset || context.nextUnitOffset ? <><Button label={t('Previous units')} variant="secondary" disabled={disabled || !workflow.offset} disabledReason={disabled ? wait : t('These are the first units.')} onPress={() => workflow.page(Math.max(0, workflow.offset - 30))} /><Button label={t('Next units')} variant="secondary" disabled={disabled || context.nextUnitOffset == null} disabledReason={disabled ? wait : t('There are no more units.')} onPress={() => { if (context.nextUnitOffset != null) workflow.page(context.nextUnitOffset); }} /></> : null}
      </>}
  </Card>;
}

type WorkloadForm = { version: number; definition: UnitConfiguration['definition'] };
type WorkloadValues = Record<string, string | number | boolean>;
type WorkloadDraft = Record<string, string | boolean>;
type WorkloadProblem = { key: string; rule: string; limit?: number };

// BUG-UG-NATIVE-WORKLOAD-LOG-SAVE-REFUSAL-NAMES-NO-FIELD-20261118
// (#9101): a refused save says, beside each field, what to change. The rules
// are the shared ones (src/lib/workloadValues.js) the database checks again.
const WORKLOAD_RULE_TEXT: Record<string, NativeUiKey> = {
  required: 'Required: fill this in before saving.',
  number: 'Enter a number from 0 to {limit}.',
  wholeNumber: 'Enter a whole number from 0 to {limit}.',
  dayHours: 'Enter the hours for this one day: 24 or fewer, in quarter hours, such as 7.5. Log each day on its own.',
  textLength: 'Keep this to {limit} characters or fewer.',
  date: 'Enter a date as YYYY-MM-DD, such as 2026-11-16.',
  futureDate: 'Enter today or an earlier day.',
  choice: 'Choose one of the options.',
  overtimeHoursNeeded: 'You marked overtime: enter the overtime hours, 1 or more.',
  overtimeNotMarked: 'You did not mark overtime: clear these hours, or mark overtime.',
  partTimeHoursNeeded: 'You chose part-time: enter your part-time hours.',
  leaveTimingNeeded: 'You chose a leave: choose its timing.',
};
const CROSS_FIELD_RULES: ReadonlySet<string> = new Set(['overtimeHoursNeeded', 'overtimeNotMarked', 'partTimeHoursNeeded', 'leaveTimingNeeded']);
function workloadProblemText(problem: WorkloadProblem, fieldType: string, t: NativeUiText, language: NativeLanguage): string {
  if (problem.rule === 'required' && fieldType === 'date') return t('Required: enter a date as YYYY-MM-DD.');
  return t((Object.hasOwn(WORKLOAD_RULE_TEXT, problem.rule) ? WORKLOAD_RULE_TEXT[problem.rule] : undefined) ?? 'Required: fill this in before saving.', {
    // Grouped by hand (1,000,000 or 1.000.000), not through the engine's Intl.
    limit: problem.limit === undefined ? '' : String(problem.limit).replace(/\B(?=(\d{3})+(?!\d))/g, language === 'es' ? '.' : ','),
  });
}
// A decimal typed with a comma, as the Spanish iPhone keypad types it (7,5),
// is the same number; anything else stays as typed for the rules to refuse.
function workloadNumberValue(value: string): number {
  const text = value.trim();
  return Number(/^\d+,\d{1,2}$/.test(text) ? text.replace(',', '.') : text);
}

// #9240 pull request D (design R-9240D): an unsaved workload entry waits
// through a foreground session check on the shared draft hook (memory only).
// The holder keys it to the person, every role set, the hat and the
// organization; the item names the form family (the chapter's units, or the
// organization's form) and the value names the unit it was typed for, so it
// opens again only on that unit's fresh form. Any confirmed chapter or
// organization change, sign-out, another account or MFA retires it, and so does
// an authoritative refusal of the form's own read. The form's version and
// settings revision are the basis: an entry typed against a form that changed
// meanwhile stays on screen, says so, and is never saved onto the new form.
// A save inserts a new entry and carries no key, so an answer lost on the way
// back may have landed: it is looked for in the person's own log (#16114). One
// that is there is saved and named; otherwise the entry stays locked until a
// deliberate Save again, which looks once more first, or Discard, and nothing is
// ever sent again on its own.
// `after`: when the person's newest entry before this one was logged (#16114),
// on the server's clock; null for none. It waits with the entry, so an older
// one with the same figures is never taken for it.
type WorkloadHeld = { unit: string | null; values: WorkloadDraft; status: string; after?: string | null };
const WORKLOAD_NOT_SENT: NativeUiKey = 'Your entry was not saved. Check your connection and save it again.';
const workloadSurface = defineRetainedSurface<Held<WorkloadHeld>>('workload-entry');
const WORKLOAD_RELOAD: NativeUiKey = 'Your settings or access may have changed. Reload before saving again.';
const visibleWorkloadFields = (definition: UnitConfiguration['definition']) => definition.fields.filter((field) => field.visible && !field.retired);
function workloadBlank(form: WorkloadForm | null, unit: string | null): WorkloadHeld {
  const fields = form ? visibleWorkloadFields(form.definition) : [];
  return { unit, values: Object.fromEntries(fields.filter((field) => field.type === 'boolean').map((field) => [field.key, false])), status: form?.definition.statuses[0] ?? '' };
}
const workloadBasis = (form: WorkloadForm & { settingsRevision?: string }) => JSON.stringify([form.version, form.settingsRevision ?? null]);
// Only these failures prove no entry was inserted, so only they unlock an
// ordinary Save:
// - the session writer's refusal, made before anything is sent: only the
//   WriterSessionChanged object the writer itself throws
//   (src/lib/sessionBoundWriter.js), never a response that merely carries
//   its 'writer_session_changed' marker;
// - an answer PostgREST itself made (its error shape, as businessRpc records
//   it) with a 4xx status and one of the exact codes below. PostgREST runs the
//   call in one transaction, so such an answer means it rolled back or never
//   ran.
// Everything else stays unconfirmed and locks the entry: no answer, the
// deadline, a transport failure (status 0), any 5xx or missing status (a
// gateway can answer after a committed insert, with any body and any code),
// a body without PostgREST's shape, and any other code.
const WORKLOAD_REFUSAL_CODES: ReadonlySet<string> = new Set([
  // Raised by save_unit_workload_log, save_configured_workload_log, their
  // helpers and submit_workload_log (supabase/migrations up to
  // 20261113124000_per_unit_settings.sql): access, a changed form or settings
  // revision, a refused value, the daily limit, a concurrent write. A code
  // PostgREST answers with a 5xx never passes the status check.
  '42501', 'PT409', '22023', '40001',
  // Statement errors the entry's casts and insert can hit; each aborts the
  // call's transaction, and PostgREST answers them with a 4xx.
  '22P02', '22003', '23502', '23503', '23505', '23514',
  // PostgREST's 4xx refusals before the function runs: no such function, a
  // refused token.
  'PGRST202', 'PGRST301', 'PGRST302', 'PGRST303',
]);
function workloadOutcomeUnknown(error: unknown): boolean {
  const fields = error && typeof error === 'object' ? error as { code?: unknown; details?: unknown } : null;
  if (!fields) return true;
  const provenance = businessRpcProvenance(error);
  // The writer's own refusal object, made before dispatch, never an answer.
  if (error instanceof WriterSessionChanged && provenance === null) return false;
  if (!provenance?.postgrestShape || provenance.httpStatus < 400 || provenance.httpStatus > 499) return true;
  return !(typeof fields.code === 'string' && WORKLOAD_REFUSAL_CODES.has(fields.code));
}

// Consecutive number fields pair up, two to a row; every other field stands
// alone. With large text (a font scale above 1.3) every field takes its own
// row, so a label and its number are never squeezed (#13606).
export const WORKLOAD_PAIR_MAX_FONT_SCALE = pairedFieldsMaxFontScale;
export function workloadFieldRuns<F extends { key: string; type: string }>(fields: readonly F[], fontScale = 1): F[][] {
  if (fontScale > WORKLOAD_PAIR_MAX_FONT_SCALE) return fields.map((field) => [field]);
  const runs: F[][] = [];
  for (const field of fields) {
    const last = runs[runs.length - 1];
    if (field.type === 'number' && last && last.length === 1 && last[0]!.type === 'number') last.push(field);
    else runs.push([field]);
  }
  return runs;
}

function WorkloadEntry({ form, draft, write, onSaved, reload, reloadLabel, onBusy }: {
  form: WorkloadForm; draft: RetainedDraft<WorkloadHeld>; write: (values: WorkloadValues, status: string) => Promise<void>; onSaved?: () => void;
  reload: () => void; reloadLabel: NativeUiKey; onBusy: (value: boolean) => void;
}) {
  const reveal = useKeyboardRevealBlocks()('save-workload', { dock: true });
  const { fontScale } = useWindowDimensions();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, form.version);
  const theme = useTheme();
  const { t, language, locale } = useNativeUi();
  const definition = form.definition;
  const fields = visibleWorkloadFields(definition);
  const values = draft.value.values;
  // Own answers only (#9123): an empty field keyed constructor, valueOf or
  // toString is empty, not the inherited Object.prototype function.
  const answer = (key: string): string | boolean | undefined => (Object.hasOwn(values, key) ? values[key] : undefined);
  const status = draft.value.status;
  const [busy, setBusy] = useBusinessState(false);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, false);
  const [message, setMessage] = useBusinessDraftState<NativeUiKey | null>(null, String(form.version));
  const [problems, setProblems] = useBusinessDraftState<Record<string, WorkloadProblem>>({}, String(form.version));
  const [refusal, setRefusal] = useBusinessDraftState<string[] | null>(null, String(form.version));
  // What the last look for an unanswered entry found, and the day of one that was there.
  const [looked, setLooked] = useBusinessDraftState<{ result: 'absent' | 'unread' } | null>(null, String(form.version));
  const [found, setFound] = useBusinessDraftState<{ day: string } | null>(null, String(form.version));
  const uncertain = draft.pending === 'uncertain';
  const locked = busy || draft.pending !== false;
  const entryWait = !busy && uncertain ? t('We could not confirm this entry was saved. Save workload again looks in your workload log first, so it is not saved twice.') : t('Wait for the current action to finish.');
  const foundText = (entry: { day: string }) => t('Your workload entry for {date} was saved.', { date: deviceCalendarDay(entry.day, locale) ?? entry.day });
  const refusalText = (keys: string[]) => t('Check the marked fields: {fields}.', {
    fields: keys.map((key) => fields.find((field) => field.key === key)).filter((field) => field !== undefined).map((field) => workloadFieldLabel(field, language)).join(', '),
  });
  // Own entries only: a field keyed constructor or toString has no note unless one was set.
  const problemFor = (key: string): WorkloadProblem | undefined => (Object.hasOwn(problems, key) ? problems[key] : undefined);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; onBusy(false); }; }, [onBusy]);
  const setValue = (key: string, value: string | boolean) => {
    setFound(null);
    draft.set((current) => ({ ...current, values: { ...current.values, [key]: value } })); setMessage(null); setRefusal(null);
    // A changed field drops its own note, and every note that depends on
    // another field's answer (overtime, part-time, leave timing).
    setProblems((current) => Object.fromEntries(Object.entries(current).filter(([field, problem]) => field !== key && !CROSS_FIELD_RULES.has(problem.rule))));
  };
  const setStatus = (value: string) => { draft.set({ status: value }); setMessage(null); };
  async function save() {
    await operate(true, async () => {
    if (!draft.shown || draft.pending === 'sending') return;
    const current = requests.capture().isCurrent;
    const prepare = (entry: WorkloadHeld) => {
      const own = (key: string) => (Object.hasOwn(entry.values, key) ? entry.values[key] : undefined);
      const typed: WorkloadValues = {};
      for (const field of fields) {
        const value = own(field.key);
        if (value === '' || value === undefined) continue;
        typed[field.key] = field.type === 'number' ? workloadNumberValue(String(value)) : value;
      }
      // The website's own cleaning: a "no overtime" answer is a measured zero.
      return canonicalWorkloadValues(definition, typed) as WorkloadValues;
    };
    const clean = prepare(draft.value);
    const checked = workloadValueProblems(definition, clean, status, form.version === 0) as { form: string | null; fields: WorkloadProblem[] };
    if (checked.form === 'status' || checked.form === 'unknown' || draft.stale) { setProblems({}); setRefusal(null); setMessage(WORKLOAD_RELOAD); return; }
    if (checked.form === 'size') { setProblems({}); setRefusal(null); setMessage('This entry is too long to save. Shorten the note.'); return; }
    if (checked.fields.length) {
      // What was typed stays; each refused field says what to change.
      const keys = checked.fields.map((problem) => problem.key);
      setProblems(Object.fromEntries(checked.fields.map((problem) => [problem.key, problem])));
      setMessage(null); setRefusal(keys); queueAccessibilityAnnouncement(refusalText(keys));
      return;
    }
    onBusy(true); setMessage(null); setProblems({}); setRefusal(null); setFound(null);
    const retrying = draft.pending === 'uncertain';
    // The newest entry before the first send, asked for each time: the history
    // on the page can be older than the last save. Nothing is sent when it does
    // not answer. It also holds a form saved untouched.
    if (!retrying) {
      let after: string | null;
      try { after = await withReadDeadline(newestOwnWorkloadTime(writer.userId)); }
      catch { setMessage(WORKLOAD_NOT_SENT); if (current()) queueAccessibilityAnnouncement(t(WORKLOAD_NOT_SENT)); if (mounted.current) onBusy(false); return; }
      // Retired while the newest one was read (another chapter, a sign-out):
      // setting it now would make an empty entry of it.
      if (!current()) { if (mounted.current) onBusy(false); return; }
      draft.set({ after });
    }
    // One attempt at a time, held through an unmount and settled after it.
    const attempt = draft.begin();
    if (!attempt) { if (mounted.current) onBusy(false); return; }
    const sent = { values: prepare(attempt.value), status: attempt.value.status };
    const look = async (): Promise<'found' | 'absent' | 'unread'> => {
      const result = await lookForSaved(writer, current, () => findOwnWorkloadEntry(writer.userId, sent, attempt.value.after ?? null));
      if (typeof result === 'string') { setLooked({ result }); return result; }
      attempt.settle('done');
      setLooked(null); setFound(result.entry); setMessage(null);
      if (current()) queueAccessibilityAnnouncement(foundText(result.entry));
      onSaved?.();
      return 'found';
    };
    try {
      if (retrying) {
        const earlier = await look();
        if (earlier === 'found') return;
        // Not sent while the log cannot be read: the first entry may be there.
        if (earlier === 'unread') { attempt.settle('uncertain'); return; }
      }
      // Record 15068: the save waits for its answer with no read deadline, as on
      // the website: a timer that does not stop the request locked a slow save
      // as unconfirmed while it still landed, and Save again logged it twice.
      await write(sent.values, sent.status);
      attempt.settle('done');
      { setMessage('Workload saved.'); if (current()) queueAccessibilityAnnouncement(t('Workload saved.')); await settleBusinessWrite(writer, { current, accepted: () => {}, stale: () => setMessage(BUSINESS_SAVED_STALE), refresh: () => onSaved?.() }); }
    } catch (error) {
      const unknown = workloadOutcomeUnknown(error);
      if (unknown) {
        const later = await look();
        if (later === 'found') return;
        attempt.settle('uncertain');
        // The history on the page is read again too.
        if (later === 'absent') onSaved?.();
        return;
      }
      const practice = isDemoPractice(error);
      attempt.settle({ failed: practice ? 'practice' : 'reload' });
      if (current()) setMessage(practice ? PRACTICE_ONLY : WORKLOAD_RELOAD);
    }
    finally {  if (mounted.current) onBusy(false); }

    });
  }
  function discard() { draft.discard(); setLooked(null); setMessage(null); setProblems({}); setRefusal(null); }
  // A failure line from this mount, or the one held with the entry.
  const shownMessage: NativeUiKey | null = message ?? (draft.failed === 'reload' ? WORKLOAD_RELOAD : draft.failed === 'practice' ? PRACTICE_ONLY : null);
  const uncertaintyText = !uncertain ? null
    : looked?.result === 'absent' ? t('We could not confirm this entry was saved. We read your workload log again and it is not there. Save workload again looks once more before it saves.')
      : looked?.result === 'unread' ? t('We could not confirm this entry was saved, and your workload log could not be read. When you are connected, Save workload again looks there first, so it is not saved twice.')
        : t('We could not confirm this entry was saved. Save workload again looks in your workload log first, so it is not saved twice.');
  useAlertAnnouncement(busy ? null : uncertaintyText, looked);
  // The words come in above the buttons, or a kept form gets shorter: both can end up off the screen.
  const outcomeLine = useOutcomeInView(reveal.docked ? null : uncertain ? looked : found, busy);
  const warnings = draft.stale || uncertain ? <>
    {draft.stale ? <Body accessibilityRole="alert">{t('This form changed while you were away. Your entry is kept here; discard it to use the new form.')}</Body> : null}
    {uncertaintyText ? <Body accessibilityRole="alert">{uncertaintyText}</Body> : null}
  </> : null;
  const feedback = refusal || shownMessage || found ? <>
    {found ? <Body>{foundText(found)}</Body> : null}
    {refusal ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{refusalText(refusal)}</Body> : null}
    {shownMessage ? <Body accessibilityRole="alert">{t(shownMessage)}</Body> : null}
  </> : null;
  const dockField = reveal.dockedField === null ? undefined : fields.find((field) => field.key === reveal.dockedField);
  const dockProblem = dockField && problemFor(dockField.key);
  const dockRule = dockField && dockProblem
    ? <Body style={{ color: theme.destructive }}>{workloadProblemText(dockProblem, dockField.type, t, language)}</Body> : null;
  const reloadAction = shownMessage?.startsWith('Your settings')
    ? <Button label={t(reloadLabel)} variant="secondary" onPress={reload} /> : null;
  // #12809 (ios-member-275, ios-steward-462, android-coordinator-223): an hours
  // field whose trigger is off stays out of sight until it is set or already
  // holds a value, so nothing typed is ever hidden. The day
  // worked is the first field.
  const shownFields = workloadDayWorkedFirst(fields.filter((field) => workloadDependentShown(field.key, answer)));
  const renderField = (field: (typeof fields)[number]) => <View key={field.key} style={styles.group}>
      {/* #12809 (ios-coordinator-354, android-vp-237): a yes-or-no question is
          a switch row; its label is said once, beside the switch. */}
      {field.type === 'boolean' ? <View style={styles.switchRow}>
        <View style={styles.switchLabel}><Body>{workloadFieldLabel(field, language)}{field.required ? ' *' : ''}</Body></View>
        <DisabledStateBoundary disabled={locked} accessibilityRole="switch" accessibilityLabel={workloadFieldLabel(field, language)} checked={answer(field.key) === true}>
          <SwitchControl accessibilityLabel={workloadFieldLabel(field, language)} disabled={locked} value={answer(field.key) === true} onValueChange={(on) => setValue(field.key, on)} />
        </DisabledStateBoundary>
      </View> : <Body>{workloadFieldLabel(field, language)}{field.required ? ' *' : ''}</Body>}
      {field.type === 'boolean' ? null
        // Pressing the chosen option again clears an optional answer.
        : field.type === 'select' ? field.options.map((option) => <Button fitWords keepPill key={option} label={workloadChoiceText(field, option, language)} selected={answer(field.key) === option} variant="secondary" disabled={locked} disabledReason={entryWait} onPress={() => setValue(field.key, answer(field.key) === option ? '' : option)} />)
          : field.type === 'date' ? <DateField label={workloadFieldLabel(field, language)} value={String(answer(field.key) ?? '')} onChange={(value) => setValue(field.key, value)} editable={!locked} fallback={<TextInput {...reveal.fieldFor(field.key)} accessibilityLabel={workloadFieldLabel(field, language)} value={String(answer(field.key) ?? '')} onChangeText={(value) => setValue(field.key, value)} editable={!locked}
            keyboardAppearance={theme.appearance} selectionColor={theme.primary} placeholder="YYYY-MM-DD" placeholderTextColor={theme.quietForeground}
            accessibilityHint={problemFor(field.key) ? workloadProblemText(problemFor(field.key)!, field.type, t, language) : undefined}
            maxLength={80} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: problemFor(field.key) ? theme.destructive : theme.border }]} />} />
          : <TextInput {...reveal.fieldFor(field.key)} accessibilityLabel={workloadFieldLabel(field, language)} value={String(answer(field.key) ?? '')} onChangeText={(value) => setValue(field.key, value)} editable={!locked}
            keyboardType={field.type === 'number' ? 'decimal-pad' : 'default'} keyboardAppearance={theme.appearance} selectionColor={theme.primary}
            accessibilityHint={problemFor(field.key) ? workloadProblemText(problemFor(field.key)!, field.type, t, language) : undefined}
            multiline={field.key === 'note'}
            maxLength={field.type === 'text' ? (form.version === 0 && field.key === 'note' ? 4000 : 500) : 80} style={[styles.input, field.key === 'note' ? styles.note : null, { color: theme.foreground, backgroundColor: theme.input, borderColor: problemFor(field.key) ? theme.destructive : theme.border }]} />}
      {reveal.dockedField !== field.key && problemFor(field.key) ? <Body style={{ color: theme.destructive }}>{workloadProblemText(problemFor(field.key)!, field.type, t, language)}</Body> : null}
    </View>;
  return <View {...reveal.block}><Card><Heading level={2}>{workloadTitleText(definition, language)}</Heading>
    {/* #12813: number fields sit two to a row; a narrow
        screen or large text wraps them back to one. */}
    {workloadFieldRuns(shownFields, fontScale).map((run) => run.length === 1 ? renderField(run[0]!)
      : <View key={run[0]!.key} style={styles.pairRow}>{run.map((field) => <View key={field.key} style={styles.pairCell}>{renderField(field)}</View>)}</View>)}
    {/* #12809 (android-steward-298, android-vp-240): a form with one status
        saves with it; a single-option picker read as a second Save button. */}
    {definition.statuses.length > 1 ? <><Body>{t('Status')}</Body>{definition.statuses.map((item) => <Button fitWords keepPill key={item} label={workloadStatusText(item, language)} selected={status === item} variant="secondary" disabled={locked} disabledReason={entryWait} onPress={() => setStatus(item)} />)}</> : null}
    {reveal.docked ? null : warnings}
    <ActionsWithDock reveal={reveal} notice={warnings || feedback || dockRule ? <>{warnings}{feedback}{dockRule}</> : null} style={styles.group}>
      <Button label={t(uncertain ? 'Save workload again' : 'Save workload')} busy={busy} onPress={() => { void save(); }} disabled={Boolean(busy) || draft.pending === 'sending'} disabledReason={entryWait} />
      {uncertain || draft.stale ? <Button label={t('Discard this entry')} variant="destructive" disabled={Boolean(busy)} disabledReason={t('Wait for the current action to finish.')} onPress={discard} /> : null}
      {reveal.docked ? reloadAction : null}
    </ActionsWithDock>
    {reveal.docked ? null : <>{feedback}{reloadAction}</>}
    <View ref={outcomeLine} collapsable={false} />
  </Card></View>;
}

function UnitWorkloadEntry({ context, draft, onSaved, reload, onBusy }: { context: UnitContext; draft: RetainedDraft<WorkloadHeld>; onSaved?: () => void; reload: () => void; onBusy: (value: boolean) => void }) {
  const writer = useBusinessWriter();
  const configuration = context.effective?.configuration;
  if (!configuration) return null;
  return <WorkloadEntry form={configuration} draft={draft} write={(values, status) => saveNativeUnitWorkload(writer, context, values, status)} onSaved={onSaved} reload={reload} reloadLabel="Reload unit settings" onBusy={onBusy} />;
}

// Nothing else on this screen waits on an organization entry's save.
const ignoreBusy = () => {};

// BUG-UG-NATIVE-IOS-WORKLOAD-LOG-HAS-NO-ENTRY-20261117: while units
// are held, the website's Workload log still takes this week's entry on the
// organization's form, so the phone offers the same form and the same write.
// #12813: on the Workload log the entry form
// opens from "Log this week". A kept draft (typed, sending, unconfirmed or
// failed) opens it by itself, so saved work is never hidden behind the button.
function workloadDraftKept(draft: RetainedDraft<WorkloadHeld>, empty: WorkloadHeld): boolean {
  return draft.shown && (draft.pending !== false || draft.failed !== null || draft.stale || JSON.stringify(draft.value) !== JSON.stringify(empty));
}

type WorkloadFoldState = 'closed' | 'pressed' | 'restored';
type WorkloadFold = { state: WorkloadFoldState; set: (state: WorkloadFoldState) => void };

// One fold for the unit and the organization forms, owned by the entry, so a
// reload, a retry or the switch to the organization form never closes it or
// loses a press (#13606). Once open it stays open, so a save's
// confirmation is not folded away when the kept draft clears.
function WorkloadEntryFold({ fold, kept, children }: { fold: WorkloadFold | null; kept: boolean; children: ReactNode }) {
  const { t } = useNativeUi();
  const state = fold?.state;
  const set = fold?.set;
  useEffect(() => { if (set && kept && state === 'closed') set('restored'); }, [kept, set, state]);
  if (!fold) return <>{children}</>;
  if (fold.state === 'closed' && !kept) return <Button label={t('Log this week')} expanded={false} onPress={() => fold.set('pressed')} />;
  return <>{fold.state !== 'pressed' && kept ? <Notice announce={false}>{t('Draft kept. Your unsaved entry is below.')}</Notice> : null}{children}</>;
}

function OrganizationWorkloadEntry({ onSaved, fold = null }: { onSaved?: () => void; fold?: WorkloadFold | null }) {
  const writer = useBusinessWriter();
  const { dashboard, organizationID } = useApp();
  const { t } = useNativeUi();
  const scope = `${dashboard?.member.id}:${organizationID}:${dashboard?.member.chapterID}`;
  const [state, setState] = useBusinessDraftState<{ scope: string; form: OrganizationWorkload | null; error: boolean }>({ scope, form: null, error: false });
  const [revision, setRevision] = useBusinessDraftState(0);
  const generation = useRef(0);
  const loaded = state.scope === scope ? state.form : null;
  const organizationEmpty = workloadBlank(loaded, null);
  const draft = useRetainedDraft<WorkloadHeld>({
    surface: workloadSurface, item: JSON.stringify(['organization', dashboard?.member.chapterID ?? null]), empty: organizationEmpty,
    fresh: loaded !== null, scope: 'organization', basis: loaded ? workloadBasis(loaded) : undefined,
  });
  const refused = useRef(draft.refused);
  refused.current = draft.refused;
  useEffect(() => {
    const current = ++generation.current;
    setState({ scope, form: null, error: false });
    void loadNativeOrganizationWorkload().then((form) => {
      if (current !== generation.current) return;
      if (form.organizationId !== organizationID) throw new Error('Work context changed');
      setState({ scope, form, error: false });
    }).catch((error: unknown) => { if (current === generation.current) { setState({ scope, form: null, error: true }); refused.current(error); } });
    return () => { generation.current += 1; };
  }, [scope, revision, organizationID, setState]);
  const reload = () => { generation.current += 1; setState({ scope, form: null, error: false }); setRevision((value) => value + 1); };
  const kept = workloadDraftKept(draft, organizationEmpty);
  // While the form loads the fold still shows (its button, or a loading line
  // once opened), so nothing appears, vanishes and comes back.
  if (state.scope !== scope || (!state.error && !state.form)) return fold ? <WorkloadEntryFold fold={fold} kept={kept}><Card><Body>{t('Loading your entry…')}</Body></Card></WorkloadEntryFold> : null;
  if (state.error) return <WorkloadEntryFold fold={fold} kept={kept}><Card><Body accessibilityRole="alert">{t('The workload form could not be loaded.')}</Body><Button label={t('Retry workload form')} onPress={reload} /></Card></WorkloadEntryFold>;
  const form = state.form!;
  if (!draft.shown) return <WorkloadEntryFold fold={fold} kept={kept}><Card><SavedWorkWaiting failure={draft.readFailure} line={t('Loading your entry…')} /></Card></WorkloadEntryFold>;
  return <WorkloadEntryFold fold={fold} kept={kept}><WorkloadEntry key={`${scope}:${form.version}`} form={form} draft={draft} write={(values, status) => saveNativeOrganizationWorkload(writer, form, values, status)} onSaved={onSaved} reload={reload} reloadLabel="Reload workload form" onBusy={ignoreBusy} /></WorkloadEntryFold>;
}

export function NativeUnitWorkloadEntry({ onSaved, folded = false }: { onSaved?: () => void; folded?: boolean }) {
  const { dashboard } = useApp();
  const refused = useRef<(error: unknown) => void>(() => {});
  const { t } = useNativeUi();
  const workflow = useNativeUnitContext((error) => refused.current(error));
  const [busy, setBusy] = useBusinessState(false);
  const [foldState, setFoldState] = useState<WorkloadFoldState>('closed');
  const fold: WorkloadFold | null = folded ? { state: foldState, set: setFoldState } : null;
  const context = workflow.context;
  const configuration = context && !context.legacy && !context.needsChoice ? context.effective?.configuration ?? null : null;
  const unitEmpty = workloadBlank(configuration, configuration ? context?.unitId ?? null : null);
  const draft = useRetainedDraft<WorkloadHeld>({
    surface: workloadSurface, item: JSON.stringify(['unit', dashboard?.member.chapterID ?? null]),
    empty: unitEmpty,
    fresh: context !== null && !context.legacy, scope: 'organization', basis: configuration ? workloadBasis(configuration) : undefined,
  });
  refused.current = draft.refused;
  // The unit an entry was typed for opens again; the server decides whether
  // this person may still log for it. A unit it no longer answers for retires
  // the entry, and choosing another unit drops it, as leaving the form did.
  const heldUnit = draft.shown ? draft.value.unit : null;
  const restoring = useRef<string | null>(null);
  const discard = useRef(draft.discard);
  discard.current = draft.discard;
  useEffect(() => {
    if (!context || context.legacy || !heldUnit || context.unitId === heldUnit) return;
    if (restoring.current === heldUnit) { if (draft.pending === false) discard.current(); return; }
    restoring.current = heldUnit;
    workflow.select(heldUnit);
  }, [context, draft.pending, heldUnit, workflow]);
  if (context?.legacy) return <OrganizationWorkloadEntry onSaved={onSaved} fold={fold} />;
  const choose = { ...workflow, select: (unit: string | null) => { if (heldUnit && heldUnit !== unit && draft.pending === false) draft.discard(); restoring.current = null; workflow.select(unit); } };
  const heldElsewhere = heldUnit !== null && heldUnit !== context?.unitId;
  return <WorkloadEntryFold fold={fold} kept={workloadDraftKept(draft, unitEmpty)}><NativeUnitChoice workflow={choose} disabled={busy || draft.pending !== false} disabledReason={!busy && draft.pending === 'uncertain' ? t('We could not confirm this entry was saved. Check your workload log before saving it again.') : undefined} />{context?.effective && !context.needsChoice && draft.shown && !heldElsewhere
    ? <UnitWorkloadEntry key={`${context.actorId}:${context.chapterId}:${context.unitId}:${context.effective.configuration?.settingsRevision}`} context={context} draft={draft} onSaved={onSaved} reload={workflow.reload} onBusy={setBusy} /> : context?.effective && !context.needsChoice && !draft.shown ? <Card><SavedWorkWaiting failure={draft.readFailure} line={t('Loading your entry…')} /></Card> : null}</WorkloadEntryFold>;
}

// #9240 pull request D (design R-9240D): unsaved unit configuration changes
// wait through a foreground session check on the shared draft hook (memory
// only), one draft per chapter and unit, with the unit last chosen (an id,
// never a row) so the editor returns to it. The holder keys both to the
// person, every role set, the hat and the organization, and the item names the
// chapter; any confirmed chapter or organization change, sign-out, another
// account or MFA retires them, and so does an authoritative refusal of the
// editor's own read. The version the change was typed against travels with
// it: settings that changed meanwhile keep the change on screen, say so, and
// the save carries the old version, so the server refuses it instead of
// writing over the new settings. The expected version also prevents the same
// edit from being applied twice when a reply is lost.
type UnitSettingsHeld = { values: UnitOverrides; allowed: UnitWorkspace['allowed']; version: number };
type UnitChoiceHeld = { unit: string | null };
type UnitSaveFailure = 'practice' | 'reload' | 'retry' | 'invalid' | 'connection';
const unitSettingsSurface = defineRetainedSurface<Held<UnitSettingsHeld>>('unit-settings');
const unitChoiceSurface = defineRetainedSurface<Held<UnitChoiceHeld>>('unit-settings-choice');
const NO_UNIT_SETTINGS: UnitSettingsHeld = { values: {}, allowed: {}, version: 0 };
const NO_UNIT_CHOICE: UnitChoiceHeld = { unit: null };
function editableUnitOverrides(next: UnitWorkspace, unit: string | null): UnitOverrides {
  if (!unit) return next.chapterOverrides;
  const editable: UnitOverrides = {};
  if (next.allowed.workload && next.overrides.workload) editable.workload = next.overrides.workload;
  if (next.allowed.forms && next.overrides.forms) editable.forms = next.overrides.forms;
  if (next.allowed.templates && next.overrides.templates) editable.templates = next.overrides.templates;
  if (next.allowed.capabilities && next.overrides.capabilities) editable.capabilities = next.overrides.capabilities;
  return editable;
}
const unitSettingsVersion = (next: UnitWorkspace, unit: string | null) => (unit ? next.unitVersion : next.chapterVersion);

function unitSaveFailure(cause: unknown): UnitSaveFailure {
  if (cause instanceof WriterSessionChanged) return 'reload';
  if (isDemoPractice(cause)) return 'practice';
  const provenance = businessRpcProvenance(cause);
  if (!provenance) {
    // A fetch that threw: Expo's (the apps' fetch) throws a plain Error with
    // its "fetch failed: …" words, not a TypeError (#13635).
    if (cause instanceof Error && !(cause as { code?: unknown }).code && readsAsNoAnswer(cause.message)) return 'connection';
    return 'retry';
  }
  if (cause && typeof cause === 'object' && 'code' in cause) {
    if (provenance.httpStatus === 0 && cause.code === '') return 'connection';
    if (provenance.postgrestShape && provenance.httpStatus >= 400 && provenance.httpStatus < 500) {
      if (cause.code === 'PT409' || cause.code === '42501') return 'reload';
      if (cause.code === '22023') return 'invalid';
    }
  }
  return 'retry';
}

export function NativeUnitSettingsEditor({ chapterId }: { chapterId?: string | null }) {
  const reveal = useKeyboardRevealBlocks()('save-unit-settings', { dock: true });
  const writer = useBusinessWriter();
  const { t, language } = useNativeUi();
  const { dashboard, mode, chosenStaffRole, organizationID } = useApp();
  const theme = useTheme();
  const chapter = chapterId ?? dashboard?.member.chapterID ?? null;
  const enabled = mode === 'authenticated' && ['steward', 'admin', 'vp'].includes(chosenStaffRole ?? '');
  // The reader's own group clock (#9446), read only for the staff who see Recent changes.
  const { viewerZone } = useNativeGroupClock(enabled);
  const scope = `${dashboard?.member.id}:${organizationID}:${chapter}`;
  const [selection, setSelection] = useBusinessDraftState<{ scope: string; unit: string | null }>({ scope, unit: null }, scope);
  const unit = selection.scope === scope ? selection.unit : null;
  const [workspace, setWorkspace] = useBusinessDraftState<UnitWorkspace | null>(null, JSON.stringify([scope, unit]));
  const [stateScope, setStateScope] = useBusinessDraftState(scope, JSON.stringify([scope, unit]));
  const [revision, setRevision] = useBusinessDraftState(0, JSON.stringify([scope, unit]));
  const [page, setPage] = useBusinessDraftState({ scope, offset: 0 }, JSON.stringify([scope, unit]));
  const offset = page.scope === scope ? page.offset : 0;
  const [busy, setBusy] = useBusinessState(false);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, false);
  const [error, setError] = useBusinessDraftState(false, JSON.stringify([scope, unit]));
  const [saveFailure, setSaveFailure] = useBusinessDraftState<UnitSaveFailure | null>(null, JSON.stringify([scope, unit]));
  const [hidden, setHidden] = useBusinessDraftState(false, JSON.stringify([scope, unit]));
  const [saved, setSaved] = useBusinessDraftState(false, JSON.stringify([scope, unit]));
  // Nothing shows before the first answer: held, the server refuses the editor.
  const [shown, setShown] = useBusinessDraftState(false, JSON.stringify([scope, unit]));
  const chapterTerm = useMemberChapterLabel(language === 'en' && enabled && Boolean(chapter) && shown && !hidden);
  const generation = useRef(0);
  const hydrate = (next: UnitWorkspace) => {
    setShown(true);
    setWorkspace(next); setStateScope(scope);
  };
  const current = stateScope === scope ? workspace : null;
  const choice = useRetainedDraft<UnitChoiceHeld>({
    surface: unitChoiceSurface, item: JSON.stringify([chapter]), empty: NO_UNIT_CHOICE, fresh: current !== null, scope: 'organization',
  });
  const held = useRetainedDraft<UnitSettingsHeld>({
    surface: unitSettingsSurface, item: JSON.stringify([chapter, unit]),
    empty: current ? { values: editableUnitOverrides(current, unit), allowed: current.allowed, version: unitSettingsVersion(current, unit) } : NO_UNIT_SETTINGS,
    fresh: current !== null, scope: 'organization', basis: current ? String(unitSettingsVersion(current, unit)) : undefined,
  });
  const values = held.value.values;
  const allowed = held.value.allowed;
  const locked = busy || held.pending !== false;
  // #13874 area 14: as in WorkloadEntry, only a write in flight is named.
  const lockWait = busy || held.pending === 'sending' ? t('Wait for the current action to finish.') : undefined;
  const refused = useRef((cause: unknown) => { held.refused(cause); choice.refused(cause); });
  refused.current = (cause: unknown) => { held.refused(cause); choice.refused(cause); };
  const restored = useRef(false);
  useEffect(() => {
    if (!enabled || !chapter) return undefined;
    const current = ++generation.current;
    setWorkspace(null); setStateScope(scope); setSaved(false); setError(false); setSaveFailure(null); setHidden(false);
    void (offset ? loadNativeUnitEditor(chapter, unit, offset) : loadNativeUnitEditor(chapter, unit)).then((next) => {
      if (current !== generation.current) return;
      if (next.actorId !== dashboard?.member.id) throw new Error('Account changed');
      if (!next.canSetChapter && !unit && (next.unitCount ?? next.units.length) === 1 && next.units[0]) { setSelection({ scope, unit: next.units[0].id }); return; }
      hydrate(next);
    }).catch((cause: unknown) => {
      if (current !== generation.current) return;
      if (cause instanceof Error && 'code' in cause && (cause.code === '42501' || cause.code === 'PGRST202')) { setHidden(true); refused.current(cause); }
      else setError(true);
    });
    return () => { generation.current += 1; };
    // hydrate uses the unit captured by this request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, chapter, scope, unit, offset, revision, dashboard?.member.id, setWorkspace, setStateScope, setBusy, setSaved, setError, setSaveFailure, setHidden, setSelection]);
  const choose = (value: string | null) => { generation.current += 1; setWorkspace(null); setSelection({ scope, unit: value }); setRevision((n) => n + 1); if (choice.shown) choice.set({ unit: value }); };
  // The unit last chosen opens again once this mount's first answer is back;
  // its own read then decides whether this person may still change it.
  const restore = useRef(choose);
  restore.current = choose;
  useEffect(() => {
    if (restored.current || !choice.shown) return;
    restored.current = true;
    if (choice.value.unit && choice.value.unit !== unit) restore.current(choice.value.unit);
  }, [choice.shown, choice.value.unit, unit]);
  if (!enabled || !chapter || hidden || (!shown && !error)) return null;
  const setValues = (next: UnitOverrides) => held.set({ values: next });
  const setAllowed = (next: UnitWorkspace['allowed']) => held.set({ allowed: next });
  function inherit(group: UnitSettingGroup, enabled: boolean) {
    if (!current) return;
    if (enabled) { const next = { ...values }; delete next[group]; setValues(next); return; }
    switch (group) {
      case 'workload': setValues({ ...values, workload: current.defaults.workload }); break;
      case 'forms': setValues({ ...values, forms: current.defaults.forms }); break;
      case 'templates': setValues({ ...values, templates: current.defaults.templates }); break;
      case 'capabilities': setValues({ ...values, capabilities: current.defaults.capabilities }); break;
    }
  }
  async function save() {
    await operate(true, async () => {
      if (!current || !held.shown || held.pending !== false) return;
      // One attempt at a time, held through an unmount and settled after it.
      // Unchanged settings have nothing held and send as they are.
      const attempt = held.begin();
      const sent = attempt ? attempt.value : held.value;
      const request = generation.current;
      setSaveFailure(null);
      setSaved(false);
      try {
        // The version the change was typed against goes with it. Record 15068:
        // no read deadline, as on the website: a slow save that landed showed
        // a failure, and saving again was refused as changed settings.
        const next = await (unit ? saveNativeUnitOverrides(writer, { ...current, unitVersion: sent.version }, sent.values)
          : saveNativeChapterUnitSettings(writer, { ...current, chapterVersion: sent.version }, sent.values, sent.allowed));
        attempt?.settle('done');
        hydrate(next); setSaved(true); if (await writer.isCurrent() && request === generation.current) queueAccessibilityAnnouncement(t('Settings saved.'));
      } catch (cause: unknown) {
        const failure = unitSaveFailure(cause);
        if (attempt) attempt.settle({ failed: failure });
        else if (request === generation.current) setSaveFailure(failure);
      }
    });
  }
  // Reload takes the current settings, as it always did: the held change goes.
  const reload = () => void operate(true, async () => { if (await writer.check() === 'current') { held.discard(); choose(null); } });
  const failed = held.failed ?? saveFailure;
  const parent = unit ? current?.defaults : current?.organizationDefaults;
  const reloadNeeded = error || failed === 'reload';
  const reloadMessage = reloadNeeded ? t('Your settings or access may have changed. Reload before saving again.') : null;
  const saveMessage = failed === 'connection' ? t('Unit settings could not be confirmed. Check your connection and save again. Your changes are still here.')
    : failed === 'practice' ? t(PRACTICE_ONLY) : failed === 'retry' ? t('Unit settings could not be confirmed. Your changes are still here. Try saving again.')
      : failed === 'invalid' ? t('Some unit settings were refused. Review your changes and save again.') : null;
  const staleMessage = held.stale ? <Body accessibilityRole="alert">{t('These settings changed while you were away. Your changes are kept here, but they cannot be saved over the new settings.')}</Body> : null;
  const notice = reloadMessage || saveMessage || staleMessage || saved ? <>
    {reloadMessage ? <Body accessibilityRole="alert">{reloadMessage}</Body> : null}
    {staleMessage}
    {saveMessage ? <Body accessibilityRole="alert">{saveMessage}</Body> : null}
    {saved ? <Body>{t('Settings saved.')}</Body> : null}
  </> : null;
  const reloadAction = reloadNeeded ? <Button label={t('Reload unit settings')} variant="secondary" disabled={locked} disabledReason={lockWait} onPress={reload} /> : null;
  const chapterCopy = (key: NativeUiKey) => nativeChapterText(t(key), chapterTerm, language);
  const controlLabel = (kind: 'inherit' | 'allow' | 'organization', group: UnitSettingGroup, enabled: boolean, locale: NativeLanguage) =>
    settingControlLabel(kind, group, enabled, locale, chapterTerm);
  return <Card><Heading level={2}>{t('Unit settings')}</Heading><Body muted>{chapterCopy('Units inherit campaign settings. Campaign leadership decides what unit committee members may customize.')}</Body>
    {!reveal.docked && reloadMessage ? <><Body accessibilityRole="alert">{reloadMessage}</Body>{reloadAction}</> : null}
    {!reveal.docked && saved ? <Body>{t('Settings saved.')}</Body> : null}
    {(!current || !held.shown) && !error ? <SavedWorkWaiting failure={held.readFailure} line={t('Loading unit settings…')} /> : null}
    {current && parent && held.shown ? <View {...reveal.block} style={styles.group}>
      <Heading level={3}>{t('Settings for')}</Heading>
      {current.canSetChapter ? <Button fitWords keepPill label={chapterCopy('Campaign settings')} variant={unit ? 'secondary' : 'primary'} selected={!unit} disabled={locked} disabledReason={lockWait} onPress={() => void operate(true, async () => { if (await writer.check() === 'current') choose(null); })} /> : null}
      {current.units.map((item) => <Button fitWords keepPill key={item.id} label={item.name} selected={unit === item.id} variant={unit === item.id ? 'primary' : 'secondary'} disabled={locked} disabledReason={lockWait} onPress={() => choose(item.id)} />)}
      {offset || current.nextUnitOffset ? <><Button label={t('Previous units')} variant="secondary" disabled={locked || !offset} disabledReason={locked ? lockWait : t('These are the first units.')} onPress={() => setPage({ scope, offset: Math.max(0, offset - 30) })} /><Button label={t('Next units')} variant="secondary" disabled={locked || current.nextUnitOffset == null} disabledReason={locked ? lockWait : t('There are no more units.')} onPress={() => { if (current.nextUnitOffset != null) setPage({ scope, offset: current.nextUnitOffset }); }} /></> : null}
      {unit || current.canSetChapter ? <>
        {GROUPS.map((group) => {
          const active = Object.hasOwn(values, group), editable = !unit || current.allowed[group] === true;
          const groupWait = locked ? lockWait : !editable ? chapterCopy('Campaign leadership has not let unit committee members customize this.') : undefined;
          const settingWait = groupWait ?? (unit && !active ? chapterCopy('This unit uses the campaign settings here. Turn that off to change it.') : undefined);
          return <View key={group} style={styles.group}><Heading level={3}>{groupLabel(group, language)}</Heading>
            {unit ? <Button fitWords keepPill label={controlLabel('inherit', group, active, language)} selected={!active} variant="secondary" disabled={locked || !editable} disabledReason={groupWait} onPress={() => inherit(group, active)} />
              : <Button fitWords keepPill label={controlLabel('allow', group, allowed[group] === true, language)} selected={allowed[group]} variant="secondary" disabled={locked} disabledReason={lockWait} onPress={() => setAllowed({ ...allowed, [group]: !allowed[group] })} />}
            {!unit && active && group !== 'capabilities' ? <Button label={controlLabel('organization', group, true, language)} variant="secondary" disabled={locked} disabledReason={lockWait} onPress={() => inherit(group, true)} /> : null}
            {unit && !editable ? <Body muted>{chapterCopy('Your campaign keeps these settings the same across units.')}</Body> : null}
            {group === 'workload' ? (values.workload ?? parent.workload).map((category, index, rows) => {
              const change = (patch: Partial<UnitCategory>) => setValues({ ...values, workload: rows.map((item) => item.key === category.key ? { ...item, ...patch } : item) });
              const label = workloadFieldLabel(category);
              return <View key={category.key} style={styles.group}><Body>{label}</Body>
                <TextInput {...reveal.fieldFor(category.key)} accessibilityLabel={`${label} category name`} value={label} maxLength={80} editable={!locked && editable && (!unit || active)} onChangeText={(text) => change({ label: text })}
                  keyboardAppearance={theme.appearance} selectionColor={theme.primary} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
                <Button fitWords keepPill label={`${label} ${language === 'es' ? 'visible' : 'shown'}: ${settingVisibility(category.visible, language)}`} selected={category.visible} variant="secondary" disabled={locked || !editable || Boolean(unit && !active)} disabledReason={settingWait} onPress={() => change({ visible: !category.visible })} />
                <Button label={language === 'es' ? `Subir ${label}` : `Move ${label} up`} variant="secondary" disabled={locked || !editable || Boolean(unit && !active) || index === 0} disabledReason={settingWait ?? t('This is already first.')} onPress={() => {
                  const previous = rows[index - 1];
                  if (!previous) return;
                  const next = [...rows]; next[index - 1] = category; next[index] = previous; setValues({ ...values, workload: next });
                }} />
              </View>;
            }) : null}
            {group === 'forms' || group === 'templates' ? parent[group].map((key) => {
              const selected = (values[group] ?? parent[group]).includes(key);
              const choice = (group === 'forms' ? current.formChoices : current.templateChoices).find((item) => item.key === key);
              // Missing Spanish uses this choice's current English name; only a
              // missing choice uses the group's translated catalog word.
              const label = (textInLanguage(language, choice?.labelEn, { es: choice?.labelEs }) as string | undefined) ?? groupLabel(group, language);
              return <Button fitWords keepPill key={key} label={`${label}: ${settingVisibility(selected, language)}`} selected={selected} variant="secondary" disabled={locked || !editable || Boolean(unit && !active)} disabledReason={settingWait} onPress={() => {
                const next = selected ? (values[group] ?? parent[group]).filter((value) => value !== key) : [...(values[group] ?? parent[group]), key];
                setValues({ ...values, [group]: next });
              }} />;
            }) : null}
            {group === 'capabilities' && unit ? Object.entries(parent.capabilities).map(([key, enabled]) => {
              const selected = (values.capabilities ?? parent.capabilities)[key] ?? enabled;
              const disabledReason = !editable ? chapterCopy('Your campaign keeps these settings the same across units.')
                : !enabled ? chapterCopy("Unit overrides can only reduce the campaign's officer permissions.")
                  : !active ? nativeChapterText(language === 'es'
                    ? 'Desactiva «Usar la configuración de la campaña» para cambiar los permisos de esta unidad.'
                    : 'Turn off “Use campaign settings” to change permissions for this unit.', chapterTerm, language)
                    : undefined;
              return <Button fitWords keepPill key={key} label={`${officerPermissionLabel(key, language, chapterTerm)}: ${t(selected ? 'On' : 'Off')}`} selected={selected} variant="secondary" disabled={locked || !editable || !active || !enabled} disabledReason={locked ? lockWait : disabledReason} onPress={() => setValues({ ...values, capabilities: { ...(values.capabilities ?? parent.capabilities), [key]: !selected } })} />;
            }) : null}
            {group === 'capabilities' && !unit ? <Body muted>{chapterCopy("Unit overrides can only reduce the campaign's officer permissions.")}</Body> : null}
          </View>;
        })}
        {reveal.docked ? null : staleMessage}
        <ActionsWithDock reveal={reveal} notice={notice} style={styles.group}>
          {reveal.docked ? reloadAction : null}
          {held.stale ? <Button label={t('Discard my changes')} variant="destructive" disabled={locked} disabledReason={lockWait} onPress={() => { held.discard(); setError(false); }} /> : null}
          <Button label={t('Save unit settings')} busy={busy} onPress={() => { void save(); }} disabled={locked} disabledReason={lockWait} />
        </ActionsWithDock>
        {!reveal.docked && saveMessage ? <Body accessibilityRole="alert">{saveMessage}</Body> : null}
      </> : null}

    </View> : null}
    {current && parent && held.shown ? <><Heading level={3}>{t('Recent changes')}</Heading>{current.audit.map((entry) => <Body key={entry.id}>{entry.unitName ?? chapterCopy('Campaign settings')} · {formatZoneInstant(entry.createdAt, language, viewerZone) ?? t('time unavailable')} · {t('Settings saved')}</Body>)}</> : null}
  </Card>;
}

// #12809 (ios-steward-459, android-steward-296): 6pt from a label to its field,
// and the Card's own gap between one field and the next label.
const styles = StyleSheet.create({
  group: { gap: 6 },
  pairRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  pairCell: { flexGrow: 1, flexBasis: 140 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, fontSize: 16 },
  note: { minHeight: 96, paddingTop: 12, textAlignVertical: 'top' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: minimumTouchTarget },
  switchLabel: { flex: 1 },
});
