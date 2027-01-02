import { changedSaveDetail } from "../lib/versionedRpc.js";
import { prepareBusyWrite, runBusyWrite } from "../lib/busyWrite.js";
import { BusyButton } from "./BusyControls.jsx";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { WageClaimDeadlinesPanel } from "./WageClaimDeadlinesPanel.jsx";
import { caseNextDeadline, OPEN_STEP_DEADLINE_STATUSES, sourceStepDeadline } from "../lib/caseNextDeadline.js";
import { formatCalendarDay, formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { useGroupTimeZones, zoneForGroup } from "../lib/groupTimeZones.js";
import { groupTimeZone, isTimeZone } from "../lib/zoneTime.js";
import { parseChapterDateTimeInput, resolveCaseworkChapterZone, zonedFieldHelp } from "../lib/caseworkClock.js";
import { isRequestTimeoutError } from "../lib/outbox.js";
import { isServiceBusyError, rpcErrorTextStrict } from "../lib/rpcErrorText.js";
import { saveMayHaveLanded } from "../lib/lostReply.js";
import { useScopedBusyWrites } from "../lib/scopedBusyWrites.js";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { waivedByUnionGround } from "../lib/wageClaimDeadlines.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { managementBehaviorCategories, managementBehaviorWindowDays, managementCategoryMessageKey } from "../lib/configurableThresholds.js";

import { CaseHistoryTimeline } from "./CaseHistoryTimeline.jsx";
import { CaseStewardEmails } from "./CaseStewardEmails.jsx";
import { CaseworkWriteDisclosure, markSave, savedAsSent, unsavedFields, useSavingHold } from "./CaseworkWriteDisclosure.jsx";
import { useAccessEnd } from "../lib/accessEnd.js";
import { useKeptNames } from "../lib/keptDrafts.jsx";
import { KeptLeftover, saveTyped, useDropTyped } from "./keptForms.jsx";
import { reloadAccessEnded } from "../lib/reloadAccess.js";
import { ESCALATION_FLAG_COPY } from "../lib/i18n/escalationFlags.js";
import SpokenMessage from "./SpokenMessage.jsx";
import { CaseNoDeadline } from "../features/caseNoDeadline/CaseNoDeadline.jsx";
import { GrievanceIdentityControl } from "../features/chapterAccess/GrievanceIdentityControl.jsx";
import { CaseRowTopicCaseControl } from "../features/chapterAccess/CaseRowTopicControls.jsx";

const COPY = {
  en: {
    title: "Issue tools", refresh: "Refresh", loading: "Loading issue tools…", unavailable: "Issue tools are unavailable.", notReadAgain: "Issue tools could not be read again. What you see here may be out of date.", unavailableValue: "Unavailable", retry: "Try again",
    strength: "Strength check", strengthHelp: "Score preparation factors from 0 to 5. Results are saved as history, not legal advice.", score: "Save strength check",
    factors: ["Clear facts", "Documentation", "Timeliness", "Policy or law support", "Witnesses"], latest: "Latest", noScores: "No strength checks yet.",
    restriction: "Restricted access", restrict: "Restrict issue", unrestrict: "Remove restriction", reason: "Reason", restricted: "Restricted", standard: "Standard access", grants: "Explicit access", grantee: "Organization worker", grant: "Grant access", grantReason: "Reason for access", revoke: "Revoke", noGrants: "No explicit access grants.", grantsCoordinatorOnly: "Granting explicit access is a campaign lead action. Ask a campaign lead to let someone into this issue.", candidatesFailed: "The worker list could not be loaded.",
    caseTitle: "Issue title", newTitle: "New title", renameReason: "Why rename", rename: "Rename issue",
    renameReasons: { clearer_title: "Clearer title", member_request: "Worker asked", correct_error: "Fix a mistake", other: "Other" },
    progression: "Step progression", currentStep: "Current step", nextStep: "Next step", outcome: "Outcome or management response", advance: "Advance step",
    checklists: "Stage checklists", noChecklists: "No checklist has been generated for this issue stage.", complete: "Complete", reopen: "Reopen",
    deadlines: "Deadline center", deadlineLabel: "Deadline label", deadlineKind: "Deadline type", dueAt: "Due date and time", reminderAt: "Reminder (optional)", addDeadline: "Add deadline", noDeadlines: "No procedural deadlines recorded.",
    extensionDate: "Requested extension", extensionReason: "Extension reason", requestExtension: "Request extension", approve: "Approve", deny: "Deny",
    alerts: "Alerts", alertMessage: "Alert message", alertKind: "Alert type", severity: "Severity", escalation: "Escalate if unacknowledged (optional)", addAlert: "Add alert", acknowledge: "Acknowledge", noAlerts: "No active issue alerts.",
    reminders: "Follow-up reminders", reminderTitle: "Reminder", remindAt: "Remind me", recurrence: "Repeat", addReminder: "Add reminder", noReminders: "No follow-up reminders.",
    done: "Done", dismiss: "Dismiss", management: "Management behavior log", managementHelp: "Once you save an observation, it stays as written. You can add a correction or more details.", person: "Management person", personTitle: "Title (optional)", workplace: "Workplace (optional)", occurredAt: "Occurred", category: "Category", summary: "Observation", logBehavior: "Log behavior", addendum: "Add correction or context", add: "Add",
    retaliation: "Retaliation reports", noRetaliation: "No retaliation reports are attached to this issue.",
    linkTargetKinds: { case: "Issue", management_person: "Management person", retaliation_report: "Retaliation report", bargaining_workspace: "Bargaining workspace" },
    graph: "Issue graph", graphHelp: "Link another authorized issue to show the relationship in this issue's graph.", relatedCase: "Related issue", relationship: "Relationship", note: "Note (optional)", link: "Link issues", noLinks: "No related records are linked.",
    noLinkOptions: "No other loaded issues in this campaign are available to link.",
    none: "Does not repeat", daily: "Daily", weekly: "Weekly", monthly: "Monthly", saved: "Issue tools updated.", failed: "That issue work action could not be saved.",
    strengthBand: { needs_evidence: "Needs evidence", developing: "Developing", strong: "Strong" },
    reportStatus: { submitted: "Submitted", in_review: "In review", withdrawn: "Withdrawn", closed: "Closed" },
    reminderStatus: { scheduled: "Scheduled", snoozed: "Snoozed", completed: "Completed", dismissed: "Dismissed" },
    deadlineStatus: { active: "Active", met: "Met", extended: "Extended", waived: "Waived", missed: "Missed" },
    escalationFlag: ESCALATION_FLAG_COPY.en,
    extensionStatus: { requested: "Requested", approved: "Approved", denied: "Denied" },
  },
  es: {
    title: "Herramientas del asunto", refresh: "Actualizar", loading: "Cargando herramientas…", unavailable: "Las herramientas del asunto no están disponibles.", notReadAgain: "No se pudieron volver a cargar las herramientas del asunto. Lo que ves aquí puede no estar al día.", unavailableValue: "No disponible", retry: "Intentar de nuevo",
    strength: "Evaluación de fortaleza", strengthHelp: "Califica de 0 a 5. Los resultados se guardan como historial; no son asesoría legal.", score: "Guardar evaluación",
    factors: ["Hechos claros", "Documentación", "Plazos", "Respaldo en política o ley", "Testigos"], latest: "Más reciente", noScores: "Aún no hay evaluaciones.",
    restriction: "Acceso restringido", restrict: "Restringir asunto", unrestrict: "Quitar restricción", reason: "Motivo", restricted: "Restringido", standard: "Acceso estándar", grants: "Acceso explícito", grantee: "Trabajador de la organización", grant: "Conceder acceso", grantReason: "Motivo del acceso", revoke: "Revocar", noGrants: "No hay concesiones de acceso explícitas.", grantsCoordinatorOnly: "Conceder acceso explícito corresponde a quien sea líder de campaña. Pide a cualquier líder de campaña que conceda acceso a este asunto.", candidatesFailed: "No se pudo cargar la lista de trabajadores.",
    caseTitle: "Título del asunto", newTitle: "Nuevo título", renameReason: "Motivo del cambio", rename: "Cambiar título",
    renameReasons: { clearer_title: "Título más claro", member_request: "Lo pidió el trabajador", correct_error: "Corregir un error", other: "Otro" },
    progression: "Progreso del paso", currentStep: "Paso actual", nextStep: "Paso siguiente", outcome: "Resultado o respuesta de la gerencia", advance: "Avanzar paso",
    checklists: "Listas del paso", noChecklists: "No se ha generado una lista para este paso del asunto.", complete: "Completar", reopen: "Reabrir",
    deadlines: "Centro de plazos", deadlineLabel: "Nombre del plazo", deadlineKind: "Tipo de plazo", dueAt: "Fecha y hora límite", reminderAt: "Recordatorio (opcional)", addDeadline: "Agregar plazo", noDeadlines: "No hay plazos procesales registrados.",
    extensionDate: "Prórroga solicitada", extensionReason: "Motivo de la prórroga", requestExtension: "Solicitar prórroga", approve: "Aprobar", deny: "Denegar",
    alerts: "Alertas", alertMessage: "Mensaje de alerta", alertKind: "Tipo de alerta", severity: "Prioridad", escalation: "Escalar si no se confirma (opcional)", addAlert: "Agregar alerta", acknowledge: "Confirmar", noAlerts: "No hay alertas activas.",
    reminders: "Recordatorios de seguimiento", reminderTitle: "Recordatorio", remindAt: "Recordarme", recurrence: "Repetir", addReminder: "Agregar recordatorio", noReminders: "No hay recordatorios.",
    done: "Terminar", dismiss: "Descartar", management: "Registro de conducta gerencial", managementHelp: "Cuando guardas una observación, queda tal como la escribiste. Puedes agregar una corrección o más detalles.", person: "Persona de la gerencia", personTitle: "Cargo (opcional)", workplace: "Lugar de trabajo (opcional)", occurredAt: "Ocurrió", category: "Categoría", summary: "Observación", logBehavior: "Registrar conducta", addendum: "Agregar corrección o contexto", add: "Agregar",
    retaliation: "Informes de represalias", noRetaliation: "No hay informes de represalias vinculados a este asunto.",
    linkTargetKinds: { case: "Asunto", management_person: "Persona de la gerencia", retaliation_report: "Informe de represalias", bargaining_workspace: "Espacio de negociación" },
    graph: "Grafo del asunto", graphHelp: "Vincula otro asunto autorizado para mostrar la relación en el grafo.", relatedCase: "Asunto relacionado", relationship: "Relación", note: "Nota (opcional)", link: "Vincular asuntos", noLinks: "No hay registros relacionados.",
    noLinkOptions: "No hay otros asuntos cargados de esta campaña disponibles para vincular.",
    none: "No repetir", daily: "Diariamente", weekly: "Semanalmente", monthly: "Mensualmente", saved: "Herramientas del asunto actualizadas.", failed: "No se pudo guardar esa acción.",
    strengthBand: { needs_evidence: "Necesita evidencia", developing: "En desarrollo", strong: "Fuerte" },
    reportStatus: { submitted: "Enviado", in_review: "En revisión", withdrawn: "Retirado", closed: "Cerrado" },
    reminderStatus: { scheduled: "Programado", snoozed: "Pospuesto", completed: "Completado", dismissed: "Descartado" },
    deadlineStatus: { active: "Activo", met: "Cumplido", extended: "Prorrogado", waived: "Dispensado", missed: "Incumplido" },
    escalationFlag: ESCALATION_FLAG_COPY.es,
    extensionStatus: { requested: "Solicitada", approved: "Aprobada", denied: "Denegada" },
  },
};

function dateTime(value, lang, timeZone) {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return formatGroupMoment(value, lang, timeZone) || "—";
}

function formValue(form, key) {
  return String(new FormData(form).get(key) || "").trim();
}

function enumLabel(labels, value, unavailable) {
  return typeof value === "string" && Object.hasOwn(labels, value) ? labels[value] : unavailable;
}

function statusOptions(labels) {
  return Object.entries(labels).map(([optionValue, text]) => <option key={optionValue} value={optionValue}>{text}</option>);
}

// Select option text is catalogue copy; the option values stay the stored
// tokens. Deadline kinds, alert kinds and severities reuse the keys the case
// history timeline and the case macro editor already show for the same
// stored values, so one value reads the same on every casework surface.
const OPTION_KEYS = {
  deadlineKindLabels: ["caseHistory.value.kind", ["response", "follow_up"]],
  alertKindLabels: ["caseMacros.alert", ["deadline", "safety", "retaliation", "legal", "stalled", "custom"]],
  alertSeverity: ["caseMacros.severity", ["info", "warning", "critical"]],
};

// Management behavior categories are the organization's
// lists.casework.management_behavior_categories. A stored value with a catalogue entry (the original six
// tokens and the old default list) reads in the member's language; anything an
// admin typed reads as typed.
function managementCategoryLabel(t, category) {
  const key = managementCategoryMessageKey(category);
  const label = key ? t(key) : "";
  return label && label !== key ? label : String(category ?? "");
}

function optionLabels(t) {
  return Object.fromEntries(Object.entries(OPTION_KEYS).map(([name, [prefix, tokens]]) => [
    name,
    Object.fromEntries(tokens.map((token) => [token, t(`${prefix}.${token}`)])),
  ]));
}

function accessRoleLabels(t) {
  return {
    coordinator: t("casework.tools.accessRole.coordinator"),
    steward: t("casework.tools.accessRole.steward"),
    advisor: t("guideEngine.role.advisor"),
    admin: t("guideEngine.role.admin"),
    vp: t("guideEngine.role.vpOrg"),
  };
}

function reminderRecurrenceLabels(copy) {
  return { none: copy.none, daily: copy.daily, weekly: copy.weekly, monthly: copy.monthly };
}

// casework_strength_analyses.band is needs_evidence, developing, or strong.
// Own-property lookup only: a token named "__proto__" or "constructor" must
// not resolve through Object.prototype, and any other stored value uses the
// generic catalogue label instead of the English storage words.
const STRENGTH_BANDS = Object.freeze({
  needs_evidence: "casework.strengthBand.needs_evidence",
  developing: "casework.strengthBand.developing",
  strong: "casework.strengthBand.strong",
});

function strengthBandLabel(translate, band) {
  const stored = typeof band === "string" ? band : "";
  if (!Object.hasOwn(STRENGTH_BANDS, stored)) return translate("casework.strengthBand.unknown");
  const label = translate(STRENGTH_BANDS[stored]);
  return typeof label === "string" ? label : translate("casework.strengthBand.unknown");
}

// The case tools are five tabs and only the selected one is mounted (December 18, 2026; src/AGENTS.md, "Focused web workspace pages").
const TABS = ["overview", "steps", "evidence", "signals", "access"];
const FIRST_VIEW = Object.freeze({ tab: TABS[0], guard: null, focusStep: false });
// The tab of a form whose words wait from an earlier visit (keptDrafts.jsx).
const KEPT_TABS = [["settlement", "overview"], ["information", "steps"], ["incident", "signals"],
  ["tools:title", "overview"], ["tools:deadline", "steps"], ["tools:extension", "steps"], ["tools:reminder", "steps"],
  ["tools:alert", "signals"], ["tools:addendum", "signals"], ["tools:observation", "signals"], ["tools:link", "signals"],
  ["tools:restrict", "access"], ["tools:grant", "access"]];
// The words of a case tools form wait over a menu press under this name.
const keptTool = (caseId, t, form, id = "") => ({ name: `case:${caseId}:tools:${form}${id && `:${id}`}`, label: t(`casework.workspace.leave.${form}`) });
const keptTab = (caseId, names) => KEPT_TABS.find(([form]) => names.some((name) => name.startsWith(`case:${caseId}:${form}`)))?.[1];
const CASE_STATUS_KEYS = Object.freeze({ active: "cases.statusActive", resolved: "cases.statusResolved" });

// A deadline keeps the zone it was set in (docs/contracts/time-zones-per-group.md),
// so the summary states it on that clock, and on the reader's own group clock
// beside it when the two read differently. viewerZone is null while the
// reader's clock is not known: the deadline's own clock then stands alone,
// and no other clock is offered as the reader's. A row with no stored zone
// is on the reader's group clock, or the starting zone until that is known.
function deadlineMoment(deadline, lang, viewerZone, fallbackZone = null) {
  const stored = typeof deadline.time_zone === "string" && deadline.time_zone.trim() ? groupTimeZone(deadline.time_zone.trim()) : groupTimeZone(viewerZone ?? fallbackZone);
  const set = formatGroupMoment(deadline.due_at, lang, stored);
  if (!set) return "—";
  const own = !viewerZone || stored === viewerZone ? set : formatGroupMoment(deadline.due_at, lang, viewerZone);
  return own && own !== set ? `${set} (${own})` : set;
}

// The tools read scope and steps separately. Reassignment can make RLS
// return [] between those reads. Before offering a blank editor, confirm
// the holder and absence of open dates together on the current session.
async function confirmBlankDeadline(api, caseId, stewardId, data) {
  if (data?.scope?.id !== caseId || data.scope.steward_user_id !== stewardId
    || data.scope.status !== "active" || data.scope.deadline !== null || data.deadlineReadIncomplete
    || !Array.isArray(data.deadlines) || data.deadlines.some((row) => row?.status !== "met" && row?.status !== "waived")) return null;
  const current = await withLoadDeadline(() => api.readOpenedFormCase?.(caseId));
  if (!current || current.id !== caseId || !current.subjectUserId || current.subjectUserId === stewardId) return "steward.caseDeadlineUnchecked";
  if (current.status === "resolved") return "cases.statusResolved";
  if (current.stewardUserId === null) return "steward.reviewCaseNoSteward";
  if (current.stewardUserId && current.stewardUserId !== stewardId) return "steward.reviewCaseOther";
  return current.stewardUserId === stewardId && current.status === "active" && current.deadlineState === "missing"
    ? null : "steward.caseDeadlineUnchecked";
}

function deadlineEntryBlock(data, caseId, stewardId, lang) {
  const item = data?.scope;
  const unchecked = "steward.caseDeadlineUnchecked";
  if (!stewardId || item?.id !== caseId) return unchecked;
  if (item.status === "resolved") return "cases.statusResolved";
  if (item.steward_user_id === null) return "steward.reviewCaseNoSteward";
  if (!item.steward_user_id || item.status !== "active") return unchecked;
  if (item.steward_user_id !== stewardId) return "steward.reviewCaseOther";
  if (!item.chapter_id || !item.organization_id || !isTimeZone(item.time_zone)
    || (item.deadline !== null && (item.deadline?.length !== 10 || !formatCalendarDay(item.deadline, lang)))
    || data.deadlineReadIncomplete || !Array.isArray(data.deadlines)) return unchecked;
  for (const row of data.deadlines) {
    if (row?.status === "met" || row?.status === "waived") continue;
    if (!OPEN_STEP_DEADLINE_STATUSES.includes(row?.status) || !isTimeZone(row.time_zone)
      || typeof row.due_at !== "string" || !Number.isFinite(Date.parse(row.due_at))) return unchecked;
  }
  return null;
}

export function CaseworkOperationsPanel({ caseId, caseOptions = [], api, loadAccessCandidates, onNotice = () => {}, onChanged = null, onReadyChange = null, caseRefreshKey = 0, organizationConfiguration = null, historyRefreshKey = 0, deadlineStewardId = null, caseDeadline = null, canManageAccess = true }) {
  const busyWriteRef = useRef(new Set());
  const noLinkOptionsId = useId();
  const workspaceId = useId();
  const { lang, t } = useLang();
  const groupClock = useGroupTimeZones();
  const c = useMemo(() => ({ ...(COPY[lang] || COPY.en), ...optionLabels(t), accessRoleLabels: accessRoleLabels(t), workplace: t("casework.tools.worksite") }), [lang, t]);
  const managementCategories = useMemo(() => managementBehaviorCategories(organizationConfiguration), [organizationConfiguration]);
  const managementWindow = managementBehaviorWindowDays(organizationConfiguration);
  // A failed read of the counts across cases is not "no counts". A refusal for
  // role or scope (42501) shows nothing; any other failure says so, with Try
  // again. The read, its failure, its retry lock, its pending state and its
  // focus request belong to one case, set of managers and window, so nothing of
  // one shows or acts under another.
  const [managementRead, setManagementRead] = useState(null);
  const [managementRetrying, setManagementRetrying] = useState(null);
  const managementRunRef = useRef(null);
  const managementRetryRef = useRef(null);
  const managementHeadingRef = useRef(null);
  const focusManagementRef = useRef(null);
  const scope = useMemo(() => ({ api, caseId }), [api, caseId]);
  const activeScope = useRef(null);
  const requestGeneration = useRef(0);
  // stale: the last read failed, so the case tools on the page are the ones before it.
  const [result, setState] = useState({ loading: true, error: false, data: null, stale: false });
  const state = result.scope === scope ? result : { loading: true, error: false, data: null, stale: false };
  // Try again leaves the page once the case tools are read. The panel takes its
  // focus, and only when Try again still held it.
  const panelRef = useRef(null);
  const retryRef = useRef(null);
  const focusPanelRef = useRef(false);
  // The selected tab, a held tab switch and a step-editor request belong to
  // one case and sign-in: another case or session starts on Overview with
  // every form closed and nothing held.
  const [ui, setUi] = useState({ scope: null, ...FIRST_VIEW });
  const waitingTab = keptTab(caseId, useKeptNames(`case:${caseId}:`));
  const startOnDeadline = deadlineStewardId !== null;
  const firstView = startOnDeadline ? { ...FIRST_VIEW, tab: "steps" } : waitingTab ? { ...FIRST_VIEW, tab: waitingTab } : FIRST_VIEW;
  const deadlineLabel = useRef(null);
  const focusDeadline = useRef(startOnDeadline);
  useLayoutEffect(() => {
    const fromRetry = focusPanelRef.current;
    focusPanelRef.current = false;
    const focusLabel = focusDeadline.current && state.data;
    if (focusLabel) focusDeadline.current = false;
    if (fromRetry && document.activeElement !== document.body) return;
    if (focusLabel && deadlineLabel.current) deadlineLabel.current.focus();
    else if (fromRetry) panelRef.current?.focus({ preventScroll: true });
  }, [result, state.data]);
  const view = ui.scope === scope ? ui : firstView;
  const setView = (patch) => setUi((current) => ({ ...(current.scope === scope ? current : firstView), scope, ...patch }));
  const dropTyped = useDropTyped();
  const kept = (form, id) => keptTool(caseId, t, form, id);
  const tabsRef = useRef(null);
  const viewRef = useRef(null);
  const stayRef = useRef(null);
  const signalsShown = view.tab === "signals";
  const accessShown = view.tab === "access";
  const [ownBusy, setBusy] = useState("");
  const [timeError, setTimeError] = useState(null);
  const clearTimeError = (formKey = null) => setTimeError((current) => (!current || !formKey || current.form === formKey ? null : current));
  const reportTimeError = (formKey, errorKey) => {
    setTimeError({ scope, form: formKey, errorKey });
    onNotice(t(errorKey));
  };
  const formTimeError = (formKey) => (timeError?.scope === scope && timeError.form === formKey ? timeError.errorKey : null);
  const said = { t, lang, saved: c.saved };
  // A lost answer is not "could not be saved": with its key the same entry
  // is stored once, without one the person looks first. A form with its own sentence
  // for a failed save keeps it: it knows what a second press does.
  // A refusal says nothing about an earlier try that went out without its key.
  // Nor does a busy reply, which would ask for another try.
  const failureText = (error, ownKey) => {
    if (ownKey) return rpcErrorTextStrict(t, error, t(ownKey));
    // Too slow or too busy is said the same way: what counts is that nothing was sent.
    if (error?.nothingSent && (isServiceBusyError(error) || isRequestTimeoutError(error))) return t("casework.tools.notChecked");
    if (error?.nothingSent) return rpcErrorTextStrict(t, error, error.code === "P0002" ? c.failed : t("casework.tools.notChecked"));
    if (error?.keyless && isServiceBusyError(error)) return t("offline.unconfirmed");
    if (saveMayHaveLanded(error)) return t(error?.keyless === false ? "casework.tools.sendAgain" : "offline.unconfirmed");
    return rpcErrorTextStrict(t, error, error?.keyless ? t("offline.unconfirmed") : c.failed);
  };
  // Tooling ledger 230: a write still running for this operations record from an
  // earlier mount holds it across the remount (src/lib/scopedBusyWrites.js),
  // so the record shows pending until that write itself settles.
  const scopeId = `operations:${caseId}`;
  const { held, acquire } = useScopedBusyWrites(api, scopeId, ({ saved, savedText, error, failedKey }) => {
    if (activeScope.current !== scope) return;
    // Said in the language shown now, not in that of the mount that sent it.
    if (saved) { onNotice(savedText(said)); void load(); }
    else onNotice(failureText(error, failedKey));
  });
  const busy = ownBusy || held;
  const [accessCandidates, setAccessCandidates] = useState([]);
  // "loading" | "ready" | "forbidden" | "failed". The candidate read is
  // list_member_case_assignment_candidates, which refuses anyone without a
  // coordinator or admin role with 42501. Collapsing that refusal into an
  // empty list left a required picker holding only the placeholder, so a
  // refusal says the grant is a coordinator action and any other failure
  // offers a retry instead of the form.
  const [candidatesStatus, setCandidatesStatus] = useState("loading");
  const [candidatesRevision, setCandidatesRevision] = useState(0);
  // The suggestion fills
  // the uncontrolled factor selects; the steward still saves the rating.
  const strengthFormRef = useRef(null);

  useLayoutEffect(() => {
    activeScope.current = scope;
    setBusy("");
    // A new scope starts with its own locks, as it starts not busy: a write
    // still running for the old scope releases only the set it acquired.
    busyWriteRef.current = new Set();
    setAccessCandidates([]);
    setCandidatesStatus("loading");
    return () => {
      activeScope.current = null;
      requestGeneration.current += 1;
    };
  }, [scope]);

  // Every form that stands in these tools closes with them; the window's other
  // forms (the case note, a contact) are not about this read.
  const accessEnd = useAccessEnd(`tools:${caseId}`, ["tools:", "incident", "information", "settlement"].map((form) => `case:${caseId}:${form}`), () => {
    setState({ scope, loading: false, error: true, data: null, stale: false });
  }, () => load());
  const load = useCallback(async () => {
    if (activeScope.current !== scope) return;
    const read = accessEnd.current.begin();
    const generation = ++requestGeneration.current;
    // Keep Try again mounted while the confirmation runs, even without
    // cached tools. It can then hold focus or yield it to another control.
    const retryingDeadline = startOnDeadline && Boolean(retryRef.current);
    setState((current) => ({ ...(current.scope === scope ? current : {}), scope, loading: true, error: false, retryingDeadline }));
    try {
      const data = await api.loadCaseworkCase(caseId);
      const overtaken = () => activeScope.current !== scope || generation !== requestGeneration.current;
      const block = startOnDeadline && !overtaken() ? await confirmBlankDeadline(api, caseId, deadlineStewardId, data) : null;
      // Only now: that check is part of this read, and can be refused too.
      if (!read.allowed() || overtaken()) return false;
      if (block) {
        setState({ scope, loading: false, data: null, block });
        return true;
      }
      focusPanelRef.current = Boolean(retryRef.current) && retryRef.current === document.activeElement;
      if (retryingDeadline) focusDeadline.current = focusPanelRef.current;
      setState((current) => ({ scope, loading: false, error: false, data, stale: false, historyRevision: (current.historyRevision || 0) + 1 }));
      return false;
    } catch (error) {
      // A read that only failed keeps the last case tools, and what is typed in
      // them, on the page. An answer that ends this person's access clears both,
      // also when the page was left or a newer read is out.
      if (reloadAccessEnded(error) && read.end()) return false;
      if (activeScope.current !== scope || generation !== requestGeneration.current) return false;
      setState((current) => (current.scope === scope && current.data
        // The history has its own read, so it shows the change that these tools could not.
        ? { ...current, loading: false, stale: true, historyRevision: (current.historyRevision || 0) + 1 }
        : { scope, loading: false, error: true, data: null, stale: false }));
      return true;
    }
  }, [api, caseId, scope, startOnDeadline, deadlineStewardId, accessEnd]);
  useEffect(() => { void load(); }, [load]);
  // A form beside these tools has changed the case itself: Finish and the steps
  // go by its status, so it is read again, as after a save in here.
  const readFor = useRef(caseRefreshKey);
  useEffect(() => {
    if (readFor.current === caseRefreshKey) return;
    readFor.current = caseRefreshKey;
    void load();
  }, [caseRefreshKey, load]);
  const ready = Boolean(state.data) && !state.error;
  useEffect(() => { onReadyChange?.(ready); }, [onReadyChange, ready]);
  const managementPeople = useMemo(() => {
    const people = new Map();
    for (const entry of state.data?.management ?? []) {
      const person = entry.casework_management_people;
      if (person?.id && !people.has(person.id)) people.set(person.id, person.display_name || "");
    }
    return people;
  }, [state.data]);
  useEffect(() => {
    let live = true;
    const key = { scope, people: managementPeople, window: managementWindow };
    setManagementRead(null); setManagementRetrying(null);
    if (!signalsShown || typeof api.loadManagementWindow !== "function" || managementPeople.size === 0) return () => { live = false; };
    const read = (retried = false) => api.loadManagementWindow([...managementPeople.keys()], managementWindow).then((counts) => {
      if (!live || activeScope.current !== scope) return;
      // Checked before the commit that removes Try again.
      if (retried && managementRetryRef.current && managementRetryRef.current === globalThis.document?.activeElement) focusManagementRef.current = key;
      setManagementRead({ ...key, counts: counts && typeof counts === "object" ? counts : null, failed: false });
    }, (error) => {
      if (!live || activeScope.current !== scope) return;
      setManagementRead(error?.code === "42501" ? null : { ...key, counts: null, failed: true });
    });
    const run = { key, read, locks: { current: new Set() }, isLive: () => live };
    managementRunRef.current = run;
    void read();
    return () => { live = false; if (managementRunRef.current === run) managementRunRef.current = null; };
  }, [api, managementPeople, managementWindow, scope, signalsShown]);
  const isManagementKey = (key) => Boolean(key) && key.scope === scope && key.people === managementPeople && key.window === managementWindow;
  const managementShown = isManagementKey(managementRead) ? managementRead : null;
  const managementCounts = managementShown?.counts ?? null;
  const managementFailed = managementShown?.failed === true;
  const managementRetryingNow = isManagementKey(managementRetrying);
  function retryManagementCounts() {
    const run = managementRunRef.current;
    if (!run) return undefined;
    return runBusyWrite(run.locks, "retrying", async (releaseBusyWrite) => {
      setManagementRetrying(run.key);
      try { await run.read(true); } finally {
        if (run.isLive()) setManagementRetrying(null);
        releaseBusyWrite();
      }
    });
  }
  // After a successful retry the section heading takes focus only when that
  // success is the read committed for the current case, managers and window,
  // and Try again still held focus, was not left while still on the page, and
  // no other control took focus since.
  useEffect(() => {
    const requested = focusManagementRef.current;
    if (!requested) return;
    focusManagementRef.current = null;
    if (!isManagementKey(requested) || !isManagementKey(managementRead) || managementRead.failed !== false) return;
    const active = globalThis.document?.activeElement;
    if (!active || active === globalThis.document.body || active === managementRetryRef.current) managementHeadingRef.current?.focus();
  });
  useEffect(() => {
    let live = true;
    if (!accessShown || (!loadAccessCandidates && !api.loadAccessCandidates)) return () => { live = false; };
    setCandidatesStatus("loading");
    const request = loadAccessCandidates ? loadAccessCandidates(caseId) : api.loadAccessCandidates(caseId);
    request.then((rows) => {
      if (!live || activeScope.current !== scope) return;
      setAccessCandidates(Array.isArray(rows) ? rows : []);
      setCandidatesStatus("ready");
    }).catch((error) => {
      if (!live || activeScope.current !== scope) return;
      setAccessCandidates([]);
      setCandidatesStatus(error?.code === "42501" ? "forbidden" : "failed");
    });
    return () => { live = false; };
  }, [accessShown, api, loadAccessCandidates, caseId, candidatesRevision, scope]);

  // The configured name of the current step, for the summary and for the
  // caller's handoff text. The step control reports it while Steps is shown;
  // on any other tab this reads it once per case and step. Refresh, here or in
  // the history, reads it again on every tab: the names on screen stay
  // meanwhile, and also when that read fails.
  // A tab switch that would drop unsaved input is held until the person
  // answers, and one while that input is being saved until the save is
  // answered.
  const tabHold = useSavingHold(viewRef);
  function requestTab(tab, focusStep = false) {
    if (tab !== view.tab && tabHold.hold()) { setView({ guard: null }); return; }
    if (tab !== view.tab && unsavedFields(viewRef.current).length) { setView({ guard: { tab, focusStep } }); return; }
    setView({ tab, guard: null, focusStep });
  }
  useEffect(() => {
    if (!view.focusStep || view.tab !== "steps") return;
    const editor = globalThis.document?.getElementById(`casework-step-${caseId}`);
    if (!editor) return;
    editor.scrollIntoView?.({ block: "start" });
    editor.focus();
    setView({ focusStep: false });
  });
  const heldTab = view.guard?.tab;
  useEffect(() => { if (heldTab) stayRef.current?.focus(); }, [heldTab]);
  function moveTabFocus(event) {
    const tabs = [...(tabsRef.current?.querySelectorAll('[role="tab"]') ?? [])];
    const current = tabs.indexOf(event.target);
    const offset = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const index = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : offset && current >= 0 ? (current + offset + tabs.length) % tabs.length : -1;
    if (index < 0) return;
    event.preventDefault();
    tabs[index].focus();
  }

  // `failedKey(error)` names the form's own sentence for a failed save, and
  // `savedText(answer, said)` says what was saved with the words of `said`.
  async function run(key, work, form = null, failedKey = null, savedText = (_answer, words) => words.saved) {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      if (busy || activeScope.current !== scope || !state.data) return;
      return async (releaseBusyWrite) => {
        const release = acquire(scopeId, key);
        setBusy(key);
        markSave(form, "sending");
        try {
          const answer = await saveTyped(form, work);
          const savedAs = savedText(answer, said);
          markSave(form, "saved");
          // Tooling ledger 335: the write has committed for its own case (and
          // recorded its own access-history entry), so the desk's
          // after-write reread still runs after the coordinator opened another
          // case. onChanged is this render's, the write's own case; only what
          // shows on screen (form, notice, reload) stays with the case shown.
          if (activeScope.current !== scope) { release({ saved: true, savedText: (words) => savedText(answer, words) }); await onChanged?.(); return; }
          release();
          // The write has already committed with its access-history entry. The save is confirmed before the reload, so a reload that
          // never settles does not hold the confirmation back, and the desk's
          // access record still runs through onChanged. The form clears only
          // once that read shows the change: a failed read keeps what was typed.
          // The confirmation is said once: the second notice replaces the first
          // when the page does not show the change yet.
          const confirm = (text) => { if (activeScope.current === scope) onNotice(text); };
          confirm(savedAs);
          try {
            await onChanged?.();
          } finally {
            const notReadAgain = await load();
            if (!notReadAgain && savedAsSent(form)) form.reset();
            if (notReadAgain) confirm(`${savedAs} ${c.notReadAgain}`);
          }
        } catch (error) {
          // A refused write arrives as raw database policy text; the notice must
          // stay catalogue copy in the member's own language.
          // What is newer is read first, so it stands beside the message.
          // Whoever may no longer open the case is told only that, not that it changed.
          let gone = false, unread = false;
          if ((changedSaveDetail(error) || (error?.nothingSent && error.code === "P0002")) && activeScope.current === scope) {
            const access = accessEnd.current.begin();
            unread = await load();
            gone = access.ended();
          }
          if (activeScope.current === scope) onNotice(gone ? t("casework.tools.caseGone") : [failureText(error, failedKey?.(error)), unread && c.notReadAgain].filter(Boolean).join(" "));
          else release({ error, failedKey: failedKey?.(error) });
        } finally {
          markSave(form, null);
          release();
          if (activeScope.current === scope) setBusy("");
          releaseBusyWrite();
        }
      };
    });
  }

  if (state.loading && !state.data && !state.retryingDeadline) return <section className="cwk-panel"><p className="cwk-empty" id={`casework-step-status-${caseId}`} role="status">{c.loading}</p></section>;
  if (startOnDeadline) {
    const block = state.error || state.stale ? "steward.caseDeadlineUnchecked"
      : state.block || deadlineEntryBlock(state.data, caseId, deadlineStewardId, lang);
    if (block) return (
      <section className="cwk-panel">
        <SpokenMessage>{t(block)}{state.loading && ` ${c.loading}`}</SpokenMessage>
        <BusyButton ref={retryRef} className="cwk-btn cwk-btn--soft" type="button" pending={state.loading} onClick={load}>{t("app.tryAgain")}</BusyButton>
      </section>
    );
  }
  if (state.error || !state.data) return <section className="cwk-panel"><p className="cwk-empty" id={`casework-step-status-${caseId}`} role="status">{c.unavailable}</p><button className="cwk-btn cwk-btn--soft" type="button" onClick={load}>{c.retry}</button></section>;
  const data = state.data;
  const latestScore = data.strength[0];
  const { chapter_id: chapterId, organization_id: organizationId } = data.scope;
  const linkOptions = caseOptions.filter((item) => {
    const otherChapter = item.chapterId || item.chapter_id;
    const otherOrganization = item.organizationId || item.organization_id;
    return item.id !== caseId
      && (!chapterId || otherChapter === chapterId)
      && (!organizationId || !otherOrganization || otherOrganization === organizationId);
  });
  const tabLabel = (tab) => t(`casework.workspace.tab.${tab}`);
  const tabId = (tab) => `${workspaceId}-tab-${tab}`;
  const viewId = `${workspaceId}-view`;
  const resolved = data.scope.status === "resolved";
  // An open deadline or the issue's own date, whichever comes first. A closed
  // issue keeps its dates in the record, but none of them is due any more.
  const openDeadlines = resolved
    ? []
    : data.deadlines;
  const ownDeadline = startOnDeadline ? data.scope.deadline : caseDeadline;
  const nextDeadline = caseNextDeadline(resolved ? null : ownDeadline, openDeadlines, { caseTimeZone: data.scope.time_zone });
  const nextStepDeadline = sourceStepDeadline(nextDeadline, openDeadlines);
  // The reader's clock is their delivered one in the case's chapter (a unit's,
  // when they have one there), else that chapter's. It is known once the
  // group zones are delivered, or once the read has answered that the
  // group-zone switch is held ({ released: false }: every group reads Eastern,
  // which zoneForGroup answers). Before that answer, after a failed read and
  // with no group clock at all, it is not known.
  const groupZones = groupClock?.zones;
  const memberClock = groupZones?.memberClock;
  const readerClockKnown = groupZones?.released === true || (Boolean(groupClock) && groupClock.ready !== false && groupClock.readFailed !== true);
  let viewerZone = null;
  if (readerClockKnown) viewerZone = memberClock && memberClock.chapterId === chapterId ? groupTimeZone(memberClock.timeZone) : zoneForGroup(groupZones, { chapterId });
  const chapterZone = resolveCaseworkChapterZone(groupClock, chapterId, data.scope.time_zone);
  const chapterZoneHelp = zonedFieldHelp(chapterZone, lang, t);
  const displayZone = viewerZone ?? chapterZone;
  const activeGrants = (data.accessGrants || []).filter((grant) => !grant.revoked_at);

  const overview = () => <>
    {api.renameCase && <div className="thread-list">
      <article className="thread-message thread-message--steward">
        <h3>{c.caseTitle}</h3>
        <p><strong>{data.scope.title}</strong></p>
        <CaseworkWriteDisclosure label={t("casework.workspace.open.rename")} kept={kept("title")}>
          <form className="stack-form" onSubmit={(event) => {
            event.preventDefault(); const form = event.currentTarget;
            void run("rename", () => api.renameCase(caseId, formValue(form, "title").trim(), formValue(form, "reason")), form);
          }}>
            <label>{c.newTitle}<input name="title" minLength={1} maxLength={200} required /></label>
            <label>{c.renameReason}<select name="reason" defaultValue="clearer_title">{Object.entries(c.renameReasons).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
            <BusyButton className="cwk-btn cwk-btn--soft" type="submit" pending={Boolean(busy)}>{c.rename}</BusyButton>
          </form>
        </CaseworkWriteDisclosure>
      </article>
    </div>}
    {api.loadCaseHistory && <CaseHistoryTimeline caseId={caseId} api={api} refreshKey={`${state.historyRevision}:${historyRefreshKey}`} />}
    {!api.renameCase && !api.loadCaseHistory && <p className="cwk-empty">{t("casework.workspace.tabEmpty")}</p>}
  </>;

  const steps = () => <div className="thread-list">
    {/* Union Ground issues have no grievance procedure: no step progression and
        no stage checklists. */}
    <article className="thread-message thread-message--steward">
      <h3>{c.deadlines}</h3>
      {data.deadlines.length === 0 && <p>{c.noDeadlines}</p>}
      {api.getNoDeadline && api.setNoDeadline && data.scope.status === "active" && !data.scope.deadline && !data.deadlineReadIncomplete && !data.deadlines.some((deadline) => ["active", "extended", "missed"].includes(deadline.status))
        && <CaseNoDeadline key={`no-deadline:${caseId}`} caseId={caseId} revision={state.historyRevision} api={api} pending={Boolean(busy)} run={(work) => run("no-deadline", work)} />}
      {data.deadlines.map((deadline) => <DeadlineItem key={deadline.id} deadline={deadline} kept={kept("extension", deadline.id)} api={api} run={run} busy={busy} copy={c} lang={lang} t={t} groupClock={groupClock} viewerZone={viewerZone} chapterZone={chapterZone} chapterZoneHelp={chapterZoneHelp} displayZone={displayZone} timeError={formTimeError(`extension-${deadline.id}`)} onTimeError={(errorKey) => reportTimeError(`extension-${deadline.id}`, errorKey)} onClearTimeError={() => clearTimeError(`extension-${deadline.id}`)} />)}
      {startOnDeadline && nextDeadline
        ? <KeptLeftover {...kept("deadline")} why={t("steward.caseDeadlineRecorded")} shown={["label", "dueAt", "reminderAt"]} />
        : <CaseworkWriteDisclosure label={t("casework.workspace.open.deadline")} kept={kept("deadline")} startOpen={focusDeadline.current}>
        <form className={startOnDeadline ? "stack-form cwk-receipt-deadline" : "stack-form"} onChange={() => clearTimeError("deadline")} onSubmit={(event) => {
          event.preventDefault(); const form = event.currentTarget;
          if (startOnDeadline && state.loading) return;
          const due = parseChapterDateTimeInput(formValue(form, "dueAt"), chapterZone, { required: true, groupClock });
          if (!due.ok) { reportTimeError("deadline", due.errorKey); return; }
          const reminder = parseChapterDateTimeInput(formValue(form, "reminderAt"), chapterZone, { groupClock });
          if (!reminder.ok) { reportTimeError("deadline", reminder.errorKey); return; }
          clearTimeError("deadline");
          void run("deadline", () => api.createCaseDeadline(data.scope, {
            kind: formValue(form, "kind"), label: formValue(form, "label"),
            dueAt: due.iso,
            reminderAt: reminder.iso,
          }), form);
        }}>
          <label>{c.deadlineLabel}<input ref={deadlineLabel} name="label" minLength={3} maxLength={200} required /></label>
          <label>{c.deadlineKind}<select name="kind">{statusOptions(c.deadlineKindLabels)}</select></label>
          <div className="cwk-zoned-field"><label>{c.dueAt}<input name="dueAt" type="datetime-local" required aria-describedby={chapterZoneHelp ? `${workspaceId}-due-zone` : undefined} /></label>{chapterZoneHelp && <small id={`${workspaceId}-due-zone`}>{chapterZoneHelp}</small>}</div>
          <div className="cwk-zoned-field"><label>{c.reminderAt}<input name="reminderAt" type="datetime-local" aria-describedby={chapterZoneHelp ? `${workspaceId}-deadline-reminder-zone` : undefined} /></label>{chapterZoneHelp && <small id={`${workspaceId}-deadline-reminder-zone`}>{chapterZoneHelp}</small>}</div>
          {formTimeError("deadline") && <p role="alert">{t(formTimeError("deadline"))}</p>}
          <BusyButton className="cwk-btn cwk-btn--soft" type="submit" pending={Boolean(busy) || (startOnDeadline && state.loading)}>{c.addDeadline}</BusyButton>
        </form>
      </CaseworkWriteDisclosure>}
    </article>


    {api.loadCaseFilingWindows && <WageClaimDeadlinesPanel caseId={caseId} caseType={data.scope?.case_type ?? null} retaliationFlagged={Boolean(data.retaliation?.some((report) => report.status === "submitted" || report.status === "in_review"))} refreshKey={state.historyRevision ?? 0} api={api} staff onChanged={onChanged} />}

    <article className="thread-message thread-message--steward">
      <h3>{c.reminders}</h3>
      {data.reminders.length === 0 && <p>{c.noReminders}</p>}
      {data.reminders.map((item) => <div key={item.id}><p><strong>{item.title}</strong><br /><small>{dateTime(item.remind_at, lang, displayZone)} · {enumLabel(reminderRecurrenceLabels(c), item.recurrence, c.unavailableValue)} · {enumLabel(c.reminderStatus, item.status, c.unavailableValue)}</small></p>{!['completed', 'dismissed'].includes(item.status) && <p><BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)} onClick={() => void run(`reminder-done-${item.id}`, () => api.setReminderStatus(item.id, "completed"))}>{c.done}</BusyButton><BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)} onClick={() => void run(`reminder-dismiss-${item.id}`, () => api.setReminderStatus(item.id, "dismissed"))}>{c.dismiss}</BusyButton></p>}</div>)}
      <CaseworkWriteDisclosure label={t("casework.workspace.open.reminder")} kept={kept("reminder")}>
        <form className="stack-form" onChange={() => clearTimeError("reminder")} onSubmit={(event) => {
          event.preventDefault(); const form = event.currentTarget;
          const remind = parseChapterDateTimeInput(formValue(form, "remindAt"), chapterZone, { required: true, groupClock });
          if (!remind.ok) { reportTimeError("reminder", remind.errorKey); return; }
          clearTimeError("reminder");
          void run("reminder", () => api.createCaseReminder(data.scope, { title: formValue(form, "title"), remindAt: remind.iso, recurrence: formValue(form, "recurrence") }), form);
        }}>
          <label>{c.reminderTitle}<input name="title" minLength={3} maxLength={200} required /></label>
          <div className="cwk-zoned-field"><label>{c.remindAt}<input name="remindAt" type="datetime-local" required aria-describedby={chapterZoneHelp ? `${workspaceId}-remind-zone` : undefined} /></label>{chapterZoneHelp && <small id={`${workspaceId}-remind-zone`}>{chapterZoneHelp}</small>}</div>
          <label>{c.recurrence}<select name="recurrence"><option value="none">{c.none}</option><option value="daily">{c.daily}</option><option value="weekly">{c.weekly}</option><option value="monthly">{c.monthly}</option></select></label>
          {formTimeError("reminder") && <p role="alert">{t(formTimeError("reminder"))}</p>}
          <BusyButton className="cwk-btn cwk-btn--soft" type="submit" pending={Boolean(busy)}>{c.addReminder}</BusyButton>
        </form>
      </CaseworkWriteDisclosure>
    </article>
  </div>;

  const evidence = () => api.loadCaseStewardEmails
    ? <><p className="cwk-panel__note">{t("casework.workspace.emailsOnly", { documents: t("cases.documents") })}</p><CaseStewardEmails caseId={caseId} api={api} emptyNote={t("casework.workspace.emailsNone")} /></>
    : <p className="cwk-empty">{t("casework.workspace.tabEmpty")}</p>;

  const signals = () => <div className="thread-list">
    <article className="thread-message thread-message--steward">
      <h3>{c.strength}</h3>
      <p>{c.strengthHelp}</p>
      {latestScore ? <p><strong>{c.latest}: {latestScore.score}/100 · {strengthBandLabel(t, latestScore.band)}</strong></p> : <p>{c.noScores}</p>}
      <CaseworkWriteDisclosure label={t("casework.workspace.open.score")}>
        <form className="stack-form" ref={strengthFormRef} onSubmit={(event) => {
          event.preventDefault(); const form = event.currentTarget;
          const inputs = Object.fromEntries(c.factors.map((_, index) => [
            ["facts", "documentation", "timeliness", "contract_support", "witnesses"][index],
            Number(formValue(form, `factor-${index}`)),
          ]));
          void run("score", () => api.scoreCase(caseId, inputs), form);
        }}>
          {c.factors.map((label, index) => <label key={label}>{label}<select name={`factor-${index}`} defaultValue="3">{[0, 1, 2, 3, 4, 5].map((value) => <option value={value} key={value}>{value}</option>)}</select></label>)}
          <BusyButton className="cwk-btn cwk-btn--soft" type="submit" pending={Boolean(busy)}>{c.score}</BusyButton>
        </form>
      </CaseworkWriteDisclosure>
    </article>

    <article className="thread-message thread-message--steward">
      <h3>{c.alerts}</h3>
      {data.alerts.length === 0 && <p>{c.noAlerts}</p>}
      {data.alerts.map((alert) => <div key={alert.id}><p><span className={`cwk-chip ${alert.severity === "critical" ? "cwk-chip--new" : "cwk-chip--rest"}`}>{enumLabel(c.alertSeverity, alert.severity, c.unavailableValue)}</span> {alert.message}</p>{alert.status === "open" && <BusyButton className="cwk-btn cwk-btn--ghost" pending={Boolean(busy)} type="button" onClick={() => void run(`alert-${alert.id}`, () => api.acknowledgeCaseAlert(alert.id))}>{c.acknowledge}</BusyButton>}</div>)}
      <CaseworkWriteDisclosure label={t("casework.workspace.open.alert")} kept={kept("alert")}>
        <form className="stack-form" onChange={() => clearTimeError("alert")} onSubmit={(event) => {
          event.preventDefault(); const form = event.currentTarget;
          const escalation = parseChapterDateTimeInput(formValue(form, "escalation"), chapterZone, { groupClock });
          if (!escalation.ok) { reportTimeError("alert", escalation.errorKey); return; }
          clearTimeError("alert");
          void run("alert", () => api.createCaseAlert(data.scope, {
            kind: formValue(form, "kind"), severity: formValue(form, "severity"), message: formValue(form, "message"),
            escalationDueAt: escalation.iso,
          }), form);
        }}>
          <label>{c.alertMessage}<textarea name="message" minLength={3} maxLength={1000} required /></label>
          <label>{c.alertKind}<select name="kind">{statusOptions(c.alertKindLabels)}</select></label>
          <label>{c.severity}<select name="severity">{statusOptions(c.alertSeverity)}</select></label>
          <div className="cwk-zoned-field"><label>{c.escalation}<input name="escalation" type="datetime-local" aria-describedby={chapterZoneHelp ? `${workspaceId}-escalation-zone` : undefined} /></label>{chapterZoneHelp && <small id={`${workspaceId}-escalation-zone`}>{chapterZoneHelp}</small>}</div>
          {formTimeError("alert") && <p role="alert">{t(formTimeError("alert"))}</p>}
          <BusyButton className="cwk-btn cwk-btn--soft" type="submit" pending={Boolean(busy)}>{c.addAlert}</BusyButton>
        </form>
      </CaseworkWriteDisclosure>
    </article>

    <article className="thread-message thread-message--steward">
      <h3 ref={managementHeadingRef} tabIndex={-1}>{c.management}</h3>
      <p>{c.managementHelp}</p>
      {managementCounts && managementPeople.size > 0 && <ul className="cwk-management-window">
        {[...managementPeople.entries()].map(([personId, name]) => <li key={personId}>{t("casework.tools.managementWindow", { name, count: managementCounts[personId] ?? 0, days: managementWindow })}</li>)}
      </ul>}
      {/* While a retry runs a loading line replaces the alert, so a second failure inserts the alert again and is announced. */}
      {managementFailed && <>
        {managementRetryingNow
          ? <p key="management-loading" role="status">{t("casework.tools.managementWindowLoading")}</p>
          : <p key="management-failed" role="alert">{t("casework.tools.managementWindowError")}</p>}
        <BusyButton ref={managementRetryRef} type="button" className="cwk-btn cwk-btn--ghost" pending={managementRetryingNow} onClick={() => void retryManagementCounts()} onBlur={(event) => { if (event.currentTarget.isConnected) focusManagementRef.current = null; }}>{c.retry}</BusyButton>
      </>}
      {data.management.map((entry) => <section key={entry.id}>
        <p><strong>{entry.casework_management_people?.display_name}</strong> · {managementCategoryLabel(t, entry.category)}<br /><small>{dateTime(entry.occurred_at, lang, displayZone)}</small><br />{entry.summary}</p>
        {entry.casework_management_addenda?.map((item) => <p key={item.id}><small>{dateTime(item.created_at, lang, displayZone)}</small><br />↳ {item.body}</p>)}
        <CaseworkWriteDisclosure label={t("casework.workspace.open.addendum")} subject={entry.casework_management_people?.display_name || ""} kept={kept("addendum", entry.id)}>
          <form className="stack-form" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; void run(`addendum-${entry.id}`, () => api.addManagementAddendum(entry.id, formValue(form, "addendum")), form); }}>
            <label>{c.addendum}<input name="addendum" minLength={3} maxLength={4000} required /></label>
            <BusyButton className="cwk-btn cwk-btn--ghost" pending={Boolean(busy)}>{c.add}</BusyButton>
          </form>
        </CaseworkWriteDisclosure>
      </section>)}
      <CaseworkWriteDisclosure label={t("casework.workspace.open.observation")} kept={kept("observation")}>
        <form className="stack-form" onChange={() => clearTimeError("management")} onSubmit={(event) => {
          event.preventDefault(); const form = event.currentTarget;
          const occurred = parseChapterDateTimeInput(formValue(form, "occurredAt"), chapterZone, { required: true, groupClock });
          if (!occurred.ok) { reportTimeError("management", occurred.errorKey); return; }
          clearTimeError("management");
          void run("management", () => api.logManagementBehavior(caseId, { displayName: formValue(form, "person"), title: formValue(form, "personTitle"), workplace: formValue(form, "workplace"), occurredAt: occurred.iso, category: formValue(form, "category"), summary: formValue(form, "summary") }), form);
        }}>
          <label>{c.person}<input name="person" minLength={2} maxLength={200} required /></label>
          <label>{c.personTitle}<input name="personTitle" maxLength={200} /></label>
          <label>{c.workplace}<input name="workplace" maxLength={200} /></label>
          <div className="cwk-zoned-field"><label>{c.occurredAt}<input name="occurredAt" type="datetime-local" required aria-describedby={chapterZoneHelp ? `${workspaceId}-occurred-zone` : undefined} /></label>{chapterZoneHelp && <small id={`${workspaceId}-occurred-zone`}>{chapterZoneHelp}</small>}</div>
          <label>{c.category}<select name="category">{managementCategories.map((category) => <option key={category} value={category}>{managementCategoryLabel(t, category)}</option>)}</select></label>
          <label>{c.summary}<textarea name="summary" minLength={8} maxLength={4000} required /></label>
          {formTimeError("management") && <p role="alert">{t(formTimeError("management"))}</p>}
          <BusyButton className="cwk-btn cwk-btn--soft" pending={Boolean(busy)}>{c.logBehavior}</BusyButton>
        </form>
      </CaseworkWriteDisclosure>
    </article>

    <article className="thread-message thread-message--steward">
      <h3>{c.retaliation}</h3>
      {data.retaliation.length === 0 ? <p>{c.noRetaliation}</p> : data.retaliation.map((report) => <p key={report.id}><span className={`cwk-chip ${report.status === "submitted" ? "cwk-chip--new" : "cwk-chip--rest"}`}>{enumLabel(c.reportStatus, report.status, c.unavailableValue)}</span> <strong>{report.management_person}</strong><br /><small>{dateTime(report.incident_at, lang, displayZone)}</small><br />{report.protected_activity}<br />{report.adverse_action}</p>)}
    </article>


    <article className="thread-message thread-message--steward">
      <h3>{c.graph}</h3>
      <p>{c.graphHelp}</p>
      {data.links.length === 0 ? <p>{c.noLinks}</p> : <ul>{data.links.map((item) => <li key={item.id}><strong>{item.relationship}</strong> → {caseOptions.find((entry) => entry.id === item.target_case_id)?.reference || enumLabel(c.linkTargetKinds, item.target_kind, c.unavailableValue)}<br />{item.note}</li>)}</ul>}
      <CaseworkWriteDisclosure label={t("casework.workspace.open.link")} kept={kept("link")}>
        <form className="stack-form" onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const targetCaseId = formValue(form, "targetCaseId");
          if (linkOptions.some((item) => item.id === targetCaseId)) void run("case-link", () => api.linkCases(caseId, targetCaseId, formValue(form, "relationship"), formValue(form, "note")), form);
        }}>
          <label>{c.relatedCase}<select name="targetCaseId" required defaultValue=""><option value="" disabled>—</option>{linkOptions.map((item) => <option value={item.id} key={item.id}>{item.reference} · {item.title}</option>)}</select></label>
          <label>{c.relationship}<input name="relationship" minLength={3} maxLength={200} required /></label>
          <label>{c.note}<textarea name="note" minLength={3} maxLength={2000} /></label>
          {linkOptions.length === 0 && <p id={noLinkOptionsId} role="status">{c.noLinkOptions}</p>}
          {/* blocked-control: the linked message above explains when there are no cases to link */}
          <BusyButton className="cwk-btn cwk-btn--soft" type="submit" pending={Boolean(busy)} disabled={linkOptions.length === 0}
            aria-describedby={linkOptions.length === 0 ? noLinkOptionsId : undefined}>{c.link}</BusyButton>
        </form>
      </CaseworkWriteDisclosure>
    </article>
  </div>;

  // The access state, each grant's Revoke and the reasons a grant cannot be
  // made stay on screen; only the two forms that take typed input open from a
  // button. Removing a restriction takes no input, so its button stays too.
  // restricting, lifting
  // a restriction, granting and revoking access are grievance coordinator
  // actions. The steward's case dialog shows those controls disabled with that
  // reason; the database refuses a steward with the same sentence. The reason
  // is said once per control, by BusyButton under it (2.17: a blocked control
  // has its reason under it), with no separate note repeating it.
  const accessLocked = canManageAccess ? null : t("rpcError.casework_access_coordinator_only");
  const lockedAccessButton = (label) => <BusyButton className="cwk-btn cwk-btn--soft" type="button" disabled disabledReason={accessLocked}>{label}</BusyButton>;
  const restrictionForm = () => <form className="stack-form" onSubmit={(event) => {
    event.preventDefault(); const form = event.currentTarget;
    void run("restriction", () => api.setCaseRestriction(caseId, !data.scope.is_restricted, formValue(form, "reason"), data.scope), form);
  }}>
    {!data.scope.is_restricted && <label>{c.reason}<textarea name="reason" minLength={8} maxLength={500} required /></label>}
    <BusyButton className={`cwk-btn cwk-btn--soft${data.scope.is_restricted ? " cwk-btn--destructive" : ""}`} type="submit" pending={Boolean(busy)}>{data.scope.is_restricted ? c.unrestrict : c.restrict}</BusyButton>
  </form>;
  const access = () => <div className="thread-list">
    <article className="thread-message thread-message--steward">
      <h3>{c.restriction}</h3>
      <GrievanceIdentityControl api={api} caseId={caseId} />
      <CaseRowTopicCaseControl api={api} caseId={caseId} />
      <p><span className={`cwk-chip ${data.scope.is_restricted ? "cwk-chip--new" : "cwk-chip--rest"}`}>{data.scope.is_restricted ? c.restricted : c.standard}</span></p>
      {data.scope.restriction_reason && <p>{data.scope.restriction_reason}</p>}
      {accessLocked ? lockedAccessButton(data.scope.is_restricted ? c.unrestrict : t("casework.workspace.open.restrict"))
        : data.scope.is_restricted ? restrictionForm() : <CaseworkWriteDisclosure label={t("casework.workspace.open.restrict")} kept={kept("restrict")}>{restrictionForm()}</CaseworkWriteDisclosure>}
      {/* Somebody else changed the access while a reason was being written. */}
      {!accessLocked && (data.scope.is_restricted ? <KeptLeftover key="restrict" {...kept("restrict")} why={t("casework.workspace.leave.accessChanged")} shown={["reason"]} pending={Boolean(busy)} use={{ label: t("casework.workspace.leave.replaceReason"),
        fits: (fields) => String(fields.reason ?? "").trim().length >= 8,
        run: (fields, done) => void run("restriction", async () => { const saved = await api.setCaseRestriction(caseId, true, String(fields.reason ?? ""), data.scope); done(); return saved; }) }} />
        : <KeptLeftover key="grant" {...kept("grant")} why={t("casework.workspace.leave.accessChanged")} shown={["grantReason"]} pending={Boolean(busy)} />)}
      {data.scope.is_restricted && api.grantCaseAccess && <>
        <h4>{c.grants}</h4>
        {activeGrants.length === 0 && <p>{c.noGrants}</p>}
        {activeGrants.map((grant) => <p key={grant.id}>{accessCandidates.find((person) => person.userId === grant.grantee_user_id)?.fullName || c.unavailableValue}<BusyButton className="cwk-btn cwk-btn--ghost cwk-btn--destructive" type="button" pending={Boolean(busy)} disabled={Boolean(accessLocked)} disabledReason={accessLocked} onClick={() => void run(`revoke-${grant.id}`, () => api.revokeCaseAccess(grant.id))}>{c.revoke}</BusyButton></p>)}
        {accessLocked && lockedAccessButton(t("casework.workspace.open.grant"))}
        {!accessLocked && candidatesStatus === "forbidden" && <p>{c.grantsCoordinatorOnly}</p>}
        {!accessLocked && candidatesStatus === "failed" && <p>{c.candidatesFailed} <button className="cwk-btn cwk-btn--ghost" type="button" onClick={() => setCandidatesRevision((value) => value + 1)}>{c.retry}</button></p>}
        {!accessLocked && (candidatesStatus === "ready" || !api.loadAccessCandidates) && <CaseworkWriteDisclosure label={t("casework.workspace.open.grant")} kept={kept("grant")}>
          <form className="stack-form" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; void run("grant-access", () => api.grantCaseAccess(caseId, formValue(form, "grantee"), formValue(form, "grantReason")), form); }}>
            <label>{c.grantee}<select name="grantee" required defaultValue=""><option value="" disabled>—</option>{accessCandidates.map((person) => <option key={person.userId} value={person.userId}>{person.fullName} · {(person.roles || []).map((role) => enumLabel(c.accessRoleLabels, role, c.unavailableValue)).join(", ")}</option>)}</select></label>
            <label>{c.grantReason}<textarea name="grantReason" minLength={8} maxLength={500} required /></label>
            <BusyButton className="cwk-btn cwk-btn--ghost" pending={Boolean(busy)}>{c.grant}</BusyButton>
          </form>
        </CaseworkWriteDisclosure>}
      </>}
    </article>
  </div>;

  return (
    <section className="cwk-panel" ref={panelRef} tabIndex={-1} aria-label={c.title} aria-labelledby="casework-operations-title">
      <div className="cwk-panel__head">
        <h2 className="cwk-panel__title" id="casework-operations-title">{c.title}</h2>
        <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy) || state.loading} onClick={load}>{c.refresh}</BusyButton>
      </div>
      {/* The alert leaves while the case tools are read, so a second failure is announced. */}
      {state.stale && <div className="cwk-reload-stale">
        {state.loading ? <p key="reading" role="status">{c.loading}</p> : <p key="failed" role="alert">{c.notReadAgain}</p>}
        <BusyButton ref={retryRef} className="cwk-btn cwk-btn--soft" type="button" pending={state.loading || Boolean(busy)} onClick={load}>{c.retry}</BusyButton>
      </div>}

      {/* Always on screen, whichever tab is open. */}
      <div className="cwk-workspace__summary" role="group" aria-label={t("casework.workspace.summary")}>
        <dl>
          <div><dt>{t("casework.workspace.status")}</dt><dd>{Object.hasOwn(CASE_STATUS_KEYS, data.scope.status) ? t(CASE_STATUS_KEYS[data.scope.status]) : c.unavailableValue}</dd></div>
          <div><dt>{t("casework.workspace.nextDeadline")}</dt><dd>{nextStepDeadline ? <>{nextStepDeadline.label} · {deadlineMoment(nextStepDeadline, lang, viewerZone, displayZone)}{nextStepDeadline.status === "missed" && ` · ${c.deadlineStatus.missed}`}<EscalationBadge escalation={nextStepDeadline.escalation} copy={c} /></>
            : nextDeadline ? <>{t("coordinator.clockCase")} · {formatCalendarDay(nextDeadline.dueOn, lang)}</> : t("casework.workspace.noOpenDeadline")}</dd></div>
          <div><dt>{t("casework.workspace.accessLevel")}</dt><dd>{data.scope.is_restricted ? c.restricted : c.standard}</dd></div>
        </dl>
      </div>

      <div ref={tabsRef} className="cwk-tabs" role="tablist" aria-label={t("casework.workspace.tabs")} onKeyDown={moveTabFocus}>
        {TABS.map((tab) => <button key={tab} type="button" className="cwk-tab" role="tab" id={tabId(tab)} aria-controls={viewId}
          aria-selected={view.tab === tab} tabIndex={view.tab === tab ? 0 : -1} onClick={() => requestTab(tab)}>{tabLabel(tab)}</button>)}
      </div>
      {tabHold.held && <SpokenMessage className="cwk-workspace__guard">{t("casework.workspace.stillSaving")}</SpokenMessage>}
      {view.guard && <div className="cwk-workspace__guard" role="alert">
        <p>{t("casework.workspace.unsavedTab", { from: tabLabel(view.tab), to: tabLabel(view.guard.tab) })}</p>
        <p className="cwk-workspace__guard-actions">
          <button ref={stayRef} type="button" className="cwk-btn cwk-btn--soft" onClick={() => {
            setView({ guard: null });
            // A save that landed while the question was open leaves no unsaved
            // field: the open tab takes focus, never the page.
            const field = unsavedFields(viewRef.current)[0];
            field?.focus();
            if (globalThis.document?.activeElement !== field) globalThis.document?.getElementById(tabId(view.tab))?.focus();
          }}>{t("casework.workspace.keepEditing")}</button>
          <button type="button" className="cwk-btn cwk-btn--ghost cwk-btn--destructive" onClick={() => {
            const { tab, focusStep } = view.guard;
            if (tabHold.hold()) {
              setView({ guard: null });
              globalThis.document?.getElementById(tabId(view.tab))?.focus();
              return;
            }
            dropTyped(viewRef.current);
            setView({ tab, guard: null, focusStep });
            if (!focusStep) globalThis.document?.getElementById(tabId(tab))?.focus();
          }}>{t("casework.workspace.discardAndSwitch", { to: tabLabel(view.guard.tab) })}</button>
        </p>
      </div>}
      <div key={view.tab} ref={viewRef} className="cwk-workspace__view" id={viewId} role="tabpanel" aria-labelledby={tabId(view.tab)} tabIndex={0}>
        {view.tab === "overview" && overview()}
        {view.tab === "steps" && steps()}
        {view.tab === "evidence" && evidence()}
        {view.tab === "signals" && signals()}
        {view.tab === "access" && access()}
      </div>
    </section>
  );
}

// The reminder
// line says whether the minute sweep has sent it, and staff can record the
// outcome the sweep cannot know (met, waived) or reopen a deadline.
function DeadlineStatusControls({ deadline, api, run, busy, t }) {
  if (!api.setDeadlineStatus) return null;
  const open = ["active", "extended", "missed"].includes(deadline.status);
  const settled = ["met", "waived", "missed"].includes(deadline.status);
  const set = (status) => void run(`deadline-status-${deadline.id}-${status}`, () => api.setDeadlineStatus(deadline.id, status, deadline));
  return <p>
    {open && <BusyButton className="cwk-btn cwk-btn--soft" type="button" pending={Boolean(busy)} onClick={() => set("met")}>{t("caseworkDeadlines.markMet")}</BusyButton>}
    {open && <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)} onClick={() => set("waived")}>{t("caseworkDeadlines.waive")}</BusyButton>}
    {settled && <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)} onClick={() => set("active")}>{t("caseworkDeadlines.reopen")}</BusyButton>}
    {/* A statutory window Union Ground waived by itself comes back
        when it applies again, unless staff say it stays waived. */}
    {waivedByUnionGround(deadline) && <>
      <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)} onClick={() => set("waived")}>{t("caseworkDeadlines.keepWaived")}</BusyButton>
      <br /><small>{t("caseworkDeadlines.keepWaivedHint")}</small>
    </>}
  </p>;
}

// The reminder line tells staff what the sweep actually did: sent (with the
// send time), not sent and why, or still scheduled.
const REMINDER_NOT_SENT = ["expired", "suppressed", "no_recipient"];
function deadlineReminderText(deadline, t, lang, timeZone) {
  if (deadline.reminder_disposition === "sent" && deadline.reminder_sent_at) {
    return t("caseworkDeadlines.reminderSent", { date: dateTime(deadline.reminder_sent_at, lang, timeZone) });
  }
  if (REMINDER_NOT_SENT.includes(deadline.reminder_disposition)) {
    return t(`caseworkDeadlines.reminderNotSent.${deadline.reminder_disposition}`, { date: dateTime(deadline.reminder_at, lang, timeZone) });
  }
  return t("caseworkDeadlines.reminderScheduled", { date: dateTime(deadline.reminder_at, lang, timeZone) });
}

// stays in view beside it, because the buttons below change that one.
function DeadlineItem({ deadline, kept, api, run, busy, copy, lang, t, groupClock, viewerZone, chapterZone, chapterZoneHelp, displayZone, timeError, onTimeError, onClearTimeError }) {
  const extensionZoneId = useId();
  const deadlineZone = typeof deadline.time_zone === "string" && deadline.time_zone.trim() ? groupTimeZone(deadline.time_zone.trim()) : displayZone;
  return <div><p><strong>{deadline.label}</strong><br /><small>{deadlineMoment(deadline, lang, viewerZone, displayZone)} · {enumLabel(copy.deadlineStatus, deadline.status, copy.unavailableValue)}</small>{deadline.reminder_at && <><br /><small>{deadlineReminderText(deadline, t, lang, deadlineZone)}</small></>}<EscalationBadge escalation={deadline.escalation} copy={copy} /></p><DeadlineStatusControls deadline={deadline} api={api} run={run} busy={busy} t={t} />{deadline.extensions.map((extension) => <p key={extension.id}><small>{enumLabel(copy.extensionStatus, extension.status, copy.unavailableValue)}: {dateTime(extension.requested_due_at, lang, deadlineZone)}</small>{extension.status === "requested" && <><BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)} onClick={() => void run(`approve-${extension.id}`, () => api.decideDeadlineExtension(extension.id, "approved"))}>{copy.approve}</BusyButton><BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)} onClick={() => void run(`deny-${extension.id}`, () => api.decideDeadlineExtension(extension.id, "denied"))}>{copy.deny}</BusyButton></>}</p>)}<CaseworkWriteDisclosure label={t("casework.workspace.open.extension")} subject={deadline.label || ""} kept={kept}><form className="stack-form" onChange={onClearTimeError} onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const parsed = parseChapterDateTimeInput(formValue(form, "extensionDate"), chapterZone, { required: true, groupClock }); if (!parsed.ok) { onTimeError(parsed.errorKey); return; } onClearTimeError(); void run(`extension-${deadline.id}`, () => api.requestDeadlineExtension(deadline.id, parsed.iso, formValue(form, "extensionReason")), form, undefined, (extension, words) => (extension?.status === "approved" ? words.t("casework.tools.extensionAlreadyApproved") : words.saved)); }}><div className="cwk-zoned-field"><label>{copy.extensionDate}<input name="extensionDate" type="datetime-local" required aria-describedby={chapterZoneHelp ? extensionZoneId : undefined} /></label>{chapterZoneHelp && <small id={extensionZoneId}>{chapterZoneHelp}</small>}</div><label>{copy.extensionReason}<input name="extensionReason" minLength={8} maxLength={2000} required /></label>{timeError && <p role="alert">{t(timeError)}</p>}<BusyButton className="cwk-btn cwk-btn--ghost" type="submit" pending={Boolean(busy)}>{copy.requestExtension}</BusyButton></form></CaseworkWriteDisclosure></div>;
}

// The coordinator badge the server's
// escalation flag carries (old gc-tasks-panel reason badge).
function EscalationBadge({ escalation, copy }) {
  if (!escalation || !copy.escalationFlag?.[escalation.reason]) return null;
  return <><br /><small className="cwk-chip cwk-chip--new" role="status">{copy.escalationFlag[escalation.reason].replace("{hours}", String(escalation.dueHours))}</small></>;
}
