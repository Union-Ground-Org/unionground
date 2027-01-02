import { bargainingLimits, validBargainingLength } from "../lib/shared-core/bargaining.js";
import { prepareBusyWrite } from "../lib/busyWrite.js";
import { BusyButton } from "./BusyControls.jsx";
import { saveAndClear } from "./CaseworkWriteDisclosure.jsx";
import { KeptRegion } from "./keptForms.jsx";
import { useAccessEnd } from "../lib/accessEnd.js";
import { useFormDoubts, useKeptForm, useKeptNames } from "../lib/keptDrafts.jsx";
import { createContext, useContext, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useScopedBusyWrites } from "../lib/scopedBusyWrites.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { Pager } from "./Pager.jsx";
import { usePagedList } from "../lib/usePagedQueue.js";
import { WorkspaceCardTitle, useWorkspace, workspaceHref } from "./WorkspacePages.jsx";
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { useGroupTimeZone, useGroupTimeZones } from "../lib/groupTimeZones.js";
import { parseChapterDateTimeInput, resolveCaseworkChapterZone, zonedFieldHelp } from "../lib/caseworkClock.js";
import { bulkCaseStatusFailureText, bulkCaseStatusHoldText } from "../lib/i18n/bulkCaseStatus.js";
import { clearVisible, pruneSelection, sharedStatus } from "../lib/caseSelection.js";
import { prefersReducedMotion } from "../lib/reducedMotion.js";
import { caseTypeChoices, caseTypeLabel } from "../lib/caseTypes.js";
import { CASEWORK_PATTERN_LIMIT } from "../lib/caseworkPatternLimit.js";
import { isConflictRefusalCode } from "../lib/memberApiError.js";
import { saveMayHaveLanded } from "../lib/lostReply.js";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { rpcErrorTextStrict, sharedDemoPracticeRefusalKey } from "../lib/rpcErrorText.js";
import { bulkClosingNoticeText, closingNotToldText } from "../lib/closingNoticeText.js";
import { intakeDraftFailure } from "../lib/intakeDraftFailure.js";
import { caseworkHubAccessEnded } from "../lib/caseworkHubAccess.js";
import "../lib/i18n/features/caseIntakeStrings.js";
import "./caseworkHubPanel.css";
import "./field.css";

const COPY = {
  en: {
    lengthRange: (name, { min, max }) => `${name}: enter ${min} to ${max} characters, excluding outer spaces.`,
    retry: "Try again", refresh: "Refresh", failed: "That issue work action could not be saved.",
    bargaining: "Bargaining", bargainingHelp: "Track proposals, response clocks, the live timeline, and team pulse in one workspace.", workspaceTitle: "Workspace title", proposalTitle: "Proposal title", startsAt: "Session starts (optional)", createWorkspace: "Create workspace", sessionStatus: "Session status", update: "Update", proposal: "New proposal", side: "Side", body: "Proposal text", responseDue: "Response due (optional)", addProposal: "Add proposal", proposalStatus: "Proposal status", countdown: "Response clock", noDue: "No response clock", liveUpdate: "Live timeline update", pulse: "Team pulse", addUpdate: "Add update", noTimeline: "No live updates yet.",
    intake: "Intake draft autosave", intakeHelp: "Draft recovery uses optimistic revisions. Link an issue to carry assignment context without copying sensitive issue content.", draftTitle: "Draft title", draftNotes: "Intake notes", linkedCase: "Linked issue (optional)", saving: "Saving…", savedAt: "Saved", emptyDraft: "Start typing to create an autosaved draft.",
    patterns: "Retaliation pattern review", scan: "Scan reports", noPatterns: "No repeated pattern is currently flagged.", reports: "reports", status: "Review status", disposition: "Disposition", note: "Investigation note (optional)", saveReview: "Save review",
    overdue: "{hours}h overdue", hoursRemaining: "{hours}h remaining", daysRemaining: "{days}d remaining",
    history: "Advanced issue operations", historyHelp: "Search current and historical assigned issues, apply the full issue filters, and update a bounded selection.", chapterHistory: "Find an issue, closed or active", chapterHistoryHelp: "Every issue of this campaign that you may open. Open a closed issue to read it or reopen it.", openCase: "Open issue", openCaseNamed: (reference) => `Open issue ${reference}`, search: "Search worker's name, reference or title", moreNames: "More than 100 people match this name, so some of their issues may be missing here. Type more of the name.", caseType: "Issue type", caseStatus: "Issue status", access: "Access", all: "All", active: "Active", resolved: "Resolved", restricted: "Restricted", standard: "Standard", apply: "Apply filters", selected: "selected", nextStatus: "New status", bulkUpdate: "Update selected", noCases: "No issues match these filters.", previous: "Previous", next: "Next", firstPageReason: "You’re on the first page.", lastPageReason: "You’re on the last page.", showing: "Showing", of: "of",
    caseStatusLabel: { active: "Active", resolved: "Resolved" }, caseStatusUnknown: "Status unavailable",
    unnamedPattern: "Pattern",
    itemCount: { one: "{count} item", other: "{count} items" },
    tools: "Jump to a tool", openWorkspace: "Open workspace", hideWorkspace: "Hide workspace", workspaces: "workspaces",
    proposalCount: { one: "{count} proposal", other: "{count} proposals" }, overdueCount: "{count} overdue",
    draftConflict: "The draft was not saved because it changed or is no longer available. Check the saved draft before trying again.",
    draftBusy: "The draft was not saved because the service was busy.",
    draftUnavailable: "The draft was not saved because a related record is no longer available to you.",
    draftInvalid: "The draft was not saved because its details were rejected.",
    draftForbidden: "Your current access does not allow saving this draft.",
    draftPractice: "Practice only. The demo did not keep this.",
    draftSignIn: "Sign in again to save this draft.",
    draftTwoStep: "Sign in with two-step verification to save this draft.",
    draftUnconfirmed: "We could not confirm that your draft was saved.",
    draftTextRetained: "Your text is still here.",
    reviewChanged: "Somebody changed this first. The hub was read again; check it and try again.",
    reviewChangedNotReadAgain: "Somebody changed this first. Read the hub again before you save.",
    savedVersion: "The version saved now. Saving yours replaces it.",
    reviewAlreadySaved: "Your review was already saved.",
    checkSavedDraft: "Check your saved drafts before trying again.",
    retryDraft: "Retry draft save",
  },
  es: {
    lengthRange: (name, { min, max }) => `${name}: escribe de ${min} a ${max} caracteres, sin contar espacios al principio ni al final.`,
    retry: "Intentar de nuevo", refresh: "Actualizar", failed: "No se pudo guardar esa acción.",
    bargaining: "Negociación", bargainingHelp: "Sigue propuestas, plazos de respuesta, cronología en vivo y pulso del equipo en un espacio.", workspaceTitle: "Nombre del espacio", proposalTitle: "Título de la propuesta", startsAt: "Inicio de sesión (opcional)", createWorkspace: "Crear espacio", sessionStatus: "Estado de la sesión", update: "Actualizar", proposal: "Nueva propuesta", side: "Parte", body: "Texto de la propuesta", responseDue: "Respuesta límite (opcional)", addProposal: "Agregar propuesta", proposalStatus: "Estado de propuesta", countdown: "Reloj de respuesta", noDue: "Sin plazo de respuesta", liveUpdate: "Actualización en vivo", pulse: "Pulso del equipo", addUpdate: "Agregar actualización", noTimeline: "Aún no hay actualizaciones.",
    intake: "Autoguardado de borrador", intakeHelp: "Tu borrador se guarda mientras escribes. Puedes vincularlo a un asunto sin copiar los detalles del asunto en el borrador.", draftTitle: "Título del borrador", draftNotes: "Notas de admisión", linkedCase: "Asunto vinculado (opcional)", saving: "Guardando…", savedAt: "Guardado", emptyDraft: "Empieza a escribir para crear un borrador autoguardado.",
    patterns: "Revisión de patrones de represalias", scan: "Analizar informes", noPatterns: "No hay patrones repetidos marcados.", reports: "informes", status: "Estado de revisión", disposition: "Disposición", note: "Nota de investigación (opcional)", saveReview: "Guardar revisión",
    overdue: "hace {hours} h", hoursRemaining: "quedan {hours} h", daysRemaining: "quedan {days} d",
    history: "Operaciones avanzadas de asuntos", historyHelp: "Busca asuntos asignados actuales e históricos, aplica todos los filtros y actualiza una selección limitada.", chapterHistory: "Buscar un asunto, cerrado o activo", chapterHistoryHelp: "Todos los asuntos de esta campaña que puedes abrir. Abre un asunto cerrado para leerlo o reabrirlo.", openCase: "Abrir asunto", openCaseNamed: (reference) => `Abrir asunto ${reference}`, search: "Buscar nombre del trabajador, referencia o título", moreNames: "Más de 100 personas coinciden con este nombre, así que aquí pueden faltar asuntos. Escribe más del nombre.", caseType: "Tipo de asunto", caseStatus: "Estado del asunto", access: "Acceso", all: "Todos", active: "Activos", resolved: "Resueltos", restricted: "Restringido", standard: "Estándar", apply: "Aplicar filtros", selected: "seleccionados", nextStatus: "Nuevo estado", bulkUpdate: "Actualizar selección", noCases: "Ningún asunto coincide con los filtros.", previous: "Anterior", next: "Siguiente", firstPageReason: "Estás en la primera página.", lastPageReason: "Estás en la última página.", showing: "Mostrando", of: "de",
    caseStatusLabel: { active: "Activo", resolved: "Resuelto" }, caseStatusUnknown: "Estado no disponible",
    unnamedPattern: "Patrón",
    itemCount: { one: "{count} elemento", other: "{count} elementos" },
    tools: "Ir a una herramienta", openWorkspace: "Abrir espacio", hideWorkspace: "Ocultar espacio", workspaces: "espacios",
    proposalCount: { one: "{count} propuesta", other: "{count} propuestas" }, overdueCount: "{count} vencidas",
    draftConflict: "El borrador no se guardó porque cambió o ya no está disponible. Revisa el borrador guardado antes de volver a intentar.",
    draftBusy: "El borrador no se guardó porque el servicio estaba ocupado.",
    draftUnavailable: "El borrador no se guardó porque ya no tienes acceso a un registro relacionado.",
    draftInvalid: "El borrador no se guardó porque se rechazaron sus datos.",
    draftForbidden: "Tu acceso actual no te permite guardar este borrador.",
    draftPractice: "Solo para practicar. La demostración no guardó esto.",
    draftSignIn: "Vuelve a iniciar sesión para guardar este borrador.",
    draftTwoStep: "Inicia sesión con la verificación en dos pasos para guardar este borrador.",
    draftUnconfirmed: "No pudimos confirmar que se guardara tu borrador.",
    draftTextRetained: "Tu texto sigue aquí.",
    reviewChanged: "Alguien lo cambió antes. Se volvió a cargar el centro de asuntos; revísalo e inténtalo de nuevo.",
    reviewChangedNotReadAgain: "Alguien lo cambió antes. Vuelve a cargar el centro de asuntos antes de guardar.",
    savedVersion: "La versión guardada ahora. Si guardas la tuya, la reemplaza.",
    reviewAlreadySaved: "Tu revisión ya estaba guardada.",
    checkSavedDraft: "Revisa los borradores guardados antes de volver a intentar.",
    retryDraft: "Volver a guardar el borrador",
  },
};

function value(form, name) { return String(new FormData(form).get(name) || "").trim(); }
function storedStatus(returned, sent) {
  const row = Array.isArray(returned) ? returned[0] : returned;
  return row && typeof row.status === "string" && row.status ? row.status : sent;
}
// The review time a save answered with, exactly as the text it sent.
function storedReviewedAt(returned, known) {
  const row = Array.isArray(returned) ? returned[0] : returned;
  return row && typeof row.reviewed_at === "string" && row.reviewed_at ? row.reviewed_at : known;
}
function stamp(value, lang, timeZone, regionalFormats) {
  return formatGroupMoment(value, lang, timeZone, regionalFormats) || "—";
}
function fill(template, vars) { return template.replace(/\{(\w+)\}/g, (match, name) => vars[name] ?? match); }
function enumLabel(labels, value, unavailable) {
  return typeof value === "string" && Object.hasOwn(labels, value) ? labels[value] : unavailable;
}
function statusOptions(labels) {
  return Object.entries(labels).map(([optionValue, text]) => <option key={optionValue} value={optionValue}>{text}</option>);
}
// Select option text is catalogue copy under casework.hub.<group>.<token>; the
// option values stay the stored tokens.
const OPTION_TOKENS = {
  workspaceStatus: ["session", ["planning", "live", "paused", "tentative_agreement", "closed"]],
  proposalStatus: ["proposal", ["draft", "proposed", "countered", "tentative", "accepted", "rejected", "withdrawn"]],
  proposalSide: ["side", ["union", "management", "joint"]],
  pulse: ["pulse", ["steady", "watch", "urgent"]],
  patternStatus: ["review", ["flagged", "investigating", "substantiated", "dismissed"]],
};
function optionLabels(t) {
  return Object.fromEntries(Object.entries(OPTION_TOKENS).map(([name, [group, tokens]]) => [
    `${name}Labels`,
    Object.fromEntries(tokens.map((token) => [token, t(`casework.hub.${group}.${token}`)])),
  ]));
}
// A timeline chip names the event in the reader's language: the team pulse
// when the update carries one, otherwise the event type. The stored codes stay
// in the chip's title for operators.
const EVENT_TYPE_TOKENS = ["note", "proposal_status", "session_status", "pulse"];
function eventTypeLabels(t) {
  return Object.fromEntries(EVENT_TYPE_TOKENS.map((token) => [token, t(`casework.hub.event.${token}`)]));
}
function eventChip(event, c) {
  const labels = event.pulse ? c.pulseLabels : c.eventTypeLabels;
  const token = event.pulse || event.event_type;
  return {
    label: Object.hasOwn(labels, token) ? labels[token] : c.eventUnknown,
    code: [event.event_type, event.pulse].filter(Boolean).join(" · "),
  };
}
function eventBodyLabel(event, c) {
  const { body, event_type: type } = event;
  if (event.pulse) return body;
  if (type === "proposal_status" && body === "Proposal created as draft") return c.proposalDraftCreated;
  const labels = type === "session_status" ? c.workspaceStatusLabels : type === "proposal_status" ? c.proposalStatusLabels : null;
  if (!labels || typeof body !== "string") return body;
  // Only translate the exact transition format saved by the app. Keep
  // staff-authored updates and any other event text as written.
  const [from, to, ...rest] = body.split(" → ");
  return rest.length === 0 && Object.hasOwn(labels, from) && Object.hasOwn(labels, to)
    ? `${labels[from]} → ${labels[to]}`
    : body;
}
function intakeDraftFields(chapterId, payload) {
  if (!payload.title.trim() && !payload.notes.trim()) return null;
  return { chapterId, caseId: payload.caseId || null, payload: { title: payload.title, notes: payload.notes } };
}
function sameIntakeDraftFields(left, right) {
  if (left === right) return true;
  if (!left || !right) return false;
  return left.chapterId === right.chapterId
    && (left.caseId || null) === (right.caseId || null)
    && left.payload.title === right.payload.title
    && left.payload.notes === right.payload.notes;
}
// The chip shows a singular label; the filter options above use the plural
// forms. An unrecognised token gets a generic label instead of the raw value.
function caseStatusLabel(status, c) {
  return Object.hasOwn(c.caseStatusLabel, status) ? c.caseStatusLabel[status] : c.caseStatusUnknown;
}
function countdown(value, c) {
  if (!value) return c.noDue;
  const hours = Math.ceil((new Date(value).getTime() - Date.now()) / 3600000);
  if (hours <= 0) return fill(c.overdue, { hours: Math.abs(hours) });
  if (hours < 48) return fill(c.hoursRemaining, { hours });
  return fill(c.daysRemaining, { days: Math.ceil(hours / 24) });
}

function intakeWriteBarrier() {
  let pending = 0;
  let waiters = [];
  return {
    start() {
      pending += 1;
      return () => {
        pending -= 1;
        if (pending === 0) {
          const ready = waiters;
          waiters = [];
          for (const resolve of ready) resolve();
        }
      };
    },
    wait() {
      return pending ? new Promise((resolve) => waiters.push(resolve)) : null;
    },
    ready() { return pending === 0; },
  };
}

// The kept words of this hub's own forms. The Product Hub's forms start with
// "hub:" too, and are not about this access.
const HUB_DRAFTS = ["hub:table:", "hub:newTable", "hub:pattern:"];

export function CaseworkHubPanel(props) {
  const { chapterId, api } = props;
  const [writesByApi] = useState(() => new WeakMap());
  let chapterWrites = writesByApi.get(api);
  if (!chapterWrites) { chapterWrites = new Map(); writesByApi.set(api, chapterWrites); }
  let intakeWrites = chapterWrites.get(chapterId);
  if (!intakeWrites) { intakeWrites = intakeWriteBarrier(); chapterWrites.set(chapterId, intakeWrites); }
  const [scope, setScope] = useState({ chapterId, api, generation: 0 });
  if (scope.chapterId !== chapterId || scope.api !== api) {
    // Reset before committing children with replacement scope props. This
    // retires A's editor/queue and its loaded rows together; a child key alone
    // could otherwise initialize B from the parent's retained A snapshot.
    setScope({ chapterId, api, generation: scope.generation + 1 });
    return null;
  }
  return <CaseworkHubScopeGate key={scope.generation} {...props} intakeWrites={intakeWrites} />;
}

function CaseworkHubScopeGate(props) {
  const { t } = useLang();
  const { intakeWrites } = props;
  const [ready, setReady] = useState(() => intakeWrites.ready());
  useEffect(() => {
    if (ready) return undefined;
    let active = true;
    // Mount the returning hub only after its retired editor confirms or
    // fails the entire first/final write sequence. Other scopes stay usable.
    void Promise.resolve(intakeWrites.wait()).then(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, [intakeWrites, ready]);
  if (!ready) return <section className="cwk-panel"><p className="cwk-empty">{t("casework.hubLoading")}</p></section>;
  return <CaseloadPath.Provider value={props.caseloadPath ?? null}><CaseworkHubScope {...props} /></CaseloadPath.Provider>;
}

function CaseworkHubScope({ chapterId, viewerId = null, caseOptions = [], api, onNotice = () => {}, onPromoteDraft, intakeWrites, onOpenCase = null, casesRevision = 0 }) {
  const busyWriteRef = useRef(new Set());
  const { lang, t } = useLang();
  // The surface name, and every string that repeats it, comes from the
  // catalogue: the panel's own table used to say "casework center" while the
  // heading right above it said "Casework hub".
  const c = useMemo(() => ({
    ...(COPY[lang] || COPY.en),
    ...optionLabels(t),
    title: t("workspace.caseworkHub"),
    loading: t("casework.hubLoading"),
    unavailable: t("casework.hubUnavailable"),
    notReadAgain: t("casework.hubNotReadAgain"),
    saved: t("casework.hubUpdated"),
    changeSaved: t("casework.hubChangeSaved"),
    noWorkspaces: t("casework.hub.bargainingEmpty"),
    patternHelp: t("casework.hub.patternHelp"),
    patternLimit: t("casework.hub.patternLimit", { limit: CASEWORK_PATTERN_LIMIT }),
    // Reused from the catalogue (both locales) instead of a panel-local key:
    // CaseBulkActions renders the same sentence for the same refusal.
    mixedStatus: t("caseBulk.mixedStatus"),
    eventTypeLabels: eventTypeLabels(t),
    eventUnknown: t("casework.hub.event.unknown"),
    proposalDraftCreated: t("casework.hub.event.proposalDraftCreated"),
    promoteDraft: t("caseIntake.promoteDraft"),
    unavailableValue: t("casework.hub.valueUnavailable"),
  }), [lang, t]);
  const scope = useMemo(() => ({ api, chapterId }), [api, chapterId]);
  const activeScope = useRef(null);
  const requestGeneration = useRef(0);
  // stale: the last read failed, so the hub on the page is the one before it.
  const [result, setState] = useState({ loading: true, error: false, data: null, stale: false });
  const state = result.scope === scope ? result : { loading: true, error: false, data: null, stale: false };
  // Try again leaves the page once the hub is read. The hub takes its focus,
  // and only when Try again still held it.
  const hubRef = useRef(null);
  const retryRef = useRef(null);
  const focusHubRef = useRef(false);
  // A refusal takes the hub away, and with it whatever held the focus there.
  // The Try again of the screen that replaces it takes that focus.
  const focusRetryRef = useRef(false);
  useLayoutEffect(() => {
    if (focusHubRef.current) hubRef.current?.focus({ preventScroll: true });
    if (focusRetryRef.current) retryRef.current?.focus({ preventScroll: true });
    focusHubRef.current = false;
    focusRetryRef.current = false;
  }, [result]);
  const [ownBusy, setBusy] = useState("");
  // The section a hub link last jumped to, marked as the current location.
  const [jumpedSection, setJumpedSection] = useState("");
  // Tooling ledger 230: a write still running for this hub record from an
  // earlier mount holds it across the remount (src/lib/scopedBusyWrites.js),
  // so the record shows pending until that write itself settles.
  const scopeId = `hub:${chapterId}`;
  const { held, acquire } = useScopedBusyWrites(api, scopeId, ({ saved, error }) => {
    if (activeScope.current !== scope) return;
    // A save started before leaving the hub can finish after coming back. It
    // saved, and the reload that follows can still fail, so the notice says
    // both, as a save made while the hub stayed open does.
    if (saved) void load().then((notReadAgain) => { if (activeScope.current === scope) onNotice(notReadAgain ? `${c.changeSaved} ${c.notReadAgain}` : c.saved); });
    else {
      setBusy("reading");
      void tellFailure(error).finally(() => { if (activeScope.current === scope) setBusy(""); });
    }
  });
  const busy = ownBusy || held;
  useLayoutEffect(() => {
    activeScope.current = scope;
    setBusy("");
    // A new scope starts with its own locks, as it starts not busy: a write
    // still running for the old scope releases only the set it acquired.
    busyWriteRef.current = new Set();
    return () => {
      activeScope.current = null;
      requestGeneration.current += 1;
    };
  }, [scope]);
  // Once a read is refused, the hub closes and the words typed in it are
  // gone, for this person too. A read already on its way was allowed before the
  // refusal, so its answer opens nothing: only a read started afterwards does.
  // The intake editor asks before it sends what still waited for an autosave.
  const allowedRead = useRef(null);
  const hasAccessEnded = useCallback(() => Boolean(allowedRead.current?.ended()), []);
  const access = useAccessEnd(`hub:${chapterId}`, HUB_DRAFTS, () => {
    // Also when the read it was shown from belongs to an earlier keeper.
    allowedRead.current = { ended: () => true };
    focusRetryRef.current = Boolean(hubRef.current?.contains(document.activeElement));
    setState({ scope, loading: false, error: true, data: null, stale: false });
  }, () => load());
  const load = useCallback(async () => {
    if (activeScope.current !== scope) return;
    const read = access.current.begin();
    const generation = ++requestGeneration.current;
    setState((current) => ({ ...(current.scope === scope ? current : {}), scope, loading: true, error: false }));
    try {
      const data = await api.loadCaseworkHub(chapterId);
      if (!read.allowed() || activeScope.current !== scope || generation !== requestGeneration.current) return;
      focusHubRef.current = Boolean(retryRef.current) && retryRef.current === document.activeElement;
      allowedRead.current = read;
      setState({ scope, loading: false, error: false, data, stale: false });
    } catch (error) {
      // A read that only failed keeps the last hub, and what is typed in it, on
      // the page. An answer that ends this person's access clears both, and it
      // does so even when a newer read is the one being waited for, or the page
      // was left: the access has ended either way. An older read that only
      // failed says nothing, nor does a refusal of a read that started before
      // one that was already answered.
      if (caseworkHubAccessEnded(error) && read.end()) return false;
      if (activeScope.current !== scope || generation !== requestGeneration.current) return;
      setState((current) => (current.data
        ? { ...current, loading: false, stale: true }
        : { scope, loading: false, error: true, data: null, stale: false }));
      return true;
    }
  }, [access, api, chapterId, scope]);
  useEffect(() => { void load(); }, [load]);
  // Only an answer from the database says that nothing was saved. After a lost one
  // the change may be stored, so the hub is read again for the person to look.
  async function tellFailure(error) {
    if (!saveMayHaveLanded(error)) { onNotice(rpcErrorTextStrict(t, error, c.failed)); return; }
    // One notice, once the read has ended: a second one would say the first again.
    const notReadAgain = await withLoadDeadline(load).catch(() => true); // swallow-ok: a read without an answer is said in the notice
    onNotice(notReadAgain ? `${t("offline.unconfirmed")} ${c.notReadAgain}` : t("offline.unconfirmed"));
  }
  async function run(key, work, form = null, onFailure) {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      if (busy || activeScope.current !== scope || !state.data) return;
      return async (releaseBusyWrite) => {
      const release = acquire(scopeId, key);
      setBusy(key);
      try {
        await work();
        if (activeScope.current !== scope) { release({ saved: true }); releaseBusyWrite(); return; }
        release();
        form?.reset();
        // The form that was saved can sit far below the hub's own notice, so
        // the confirmation says when the page does not show the change yet.
        const notReadAgain = await load();
        if (activeScope.current === scope) onNotice(notReadAgain ? `${c.changeSaved} ${c.notReadAgain}` : c.saved);
      }
      // A refused write arrives as raw database policy text; the notice must
      // stay catalogue copy in the member's own language.
      catch (error) {
        if (activeScope.current === scope) {
          if (onFailure) await onFailure(error);
          else await tellFailure(error);
        } else release({ error });
      }
      finally { release(); if (activeScope.current === scope) setBusy("");
        releaseBusyWrite();
      }
          };
    });
  }
  if (state.loading && !state.data) return <section className="cwk-panel"><p className="cwk-empty">{c.loading}</p></section>;
  if (state.error || !state.data) return <section className="cwk-panel"><p className="cwk-empty" role="alert">{c.unavailable}</p><button ref={retryRef} className="cwk-btn cwk-btn--soft" type="button" onClick={load}>{c.retry}</button></section>;
  return <section className="cwk-panel cwk-hub sg-controls role-section-target" id="casework-center" ref={hubRef} tabIndex="-1" aria-labelledby="casework-center-title">
    <div className="cwk-panel__head"><div className="cwk-panel__heading"><WorkspaceCardTitle className="cwk-panel__title" id="casework-center-title">{c.title}</WorkspaceCardTitle></div><BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)} onClick={load}>{c.refresh}</BusyButton></div>
    {/* The alert leaves while the hub is read, so a second failure is announced. */}
    {state.stale && <div className="cwk-hub-stale">
      {state.loading ? <p key="reading" role="status">{c.loading}</p> : <p key="failed" role="alert">{c.notReadAgain}</p>}
      <BusyButton ref={retryRef} className="cwk-btn cwk-btn--soft" type="button" pending={state.loading || Boolean(busy)} onClick={load}>{c.retry}</BusyButton>
    </div>}
    <CaseloadLink />
    {/* Every tool is one step from the top of the hub, however many
        bargaining tables sit above the others. */}
    <nav className="workspace-subpages cwk-hub-tools" aria-label={c.tools}>{[
      ["casework-hub-bargaining", c.bargaining],
      ["casework-hub-intake", c.intake],
      api.scanRetaliationPatterns && ["casework-hub-patterns", c.patterns],
      api.loadCaseworkHistory && ["casework-hub-history", onOpenCase ? c.chapterHistory : c.history],
    ].filter(Boolean).map(([id, label]) => <a key={id} href={`#${id}`} aria-current={jumpedSection === id ? "location" : undefined} onClick={(event) => {
      // The jump snapped in one frame and no link
      // said where the reader was. It glides to the section (at once under
      // Reduce Motion), lands it at the top, and marks its link.
      event.preventDefault();
      const target = document.getElementById(id);
      target?.scrollIntoView?.({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
      target?.focus({ preventScroll: true });
      setJumpedSection(id);
    }}>{label}</a>)}</nav>
    <div className="cwk-grid">
      <div className="cwk-col"><BargainingPanel data={state.data.workspaces} limit={state.data.bargainingWorkspaceLimit} eventLimit={state.data.bargainingEventLimit} eventsAtLimit={state.data.bargainingEventsAtLimit} copy={c} lang={lang} busy={busy} chapterId={chapterId} api={api} run={run} onNotice={onNotice} /></div>
      {/* Union Ground issues have no grievance procedure, so there are no step
          checklist templates. The retaliation-pattern scan is a coordinator
          tool: casework_scan_retaliation_patterns and casework_review_retaliation_pattern all demand a
          coordinator/advisor/admin/vp hat. A plane whose caller lacks that hat
          hands this panel an api WITHOUT those methods, so both controls stay
          off the page instead of answering the first click with a 42501 the
          sensitive-content client rewrites as "Sensitive content is
          unavailable" — an outage sentence for a permission the caller never
          had. */}
      <div className="cwk-col"><IntakeDraftPanel drafts={state.data.drafts} caseOptions={caseOptions} chapterId={chapterId} api={api} copy={c} lang={lang} onNotice={onNotice} onPromoteDraft={onPromoteDraft} intakeWrites={intakeWrites} hasAccessEnded={hasAccessEnded} />{api.scanRetaliationPatterns && <PatternPanel patterns={state.data.patterns} chapterId={chapterId} copy={c} busy={busy} api={api} run={run} reload={load} viewerId={viewerId} onFailure={tellFailure} />}</div>
    </div>
    {api.loadCaseworkHistory && <HistoryPanel api={api} chapterId={chapterId} copy={c} busy={busy} run={run} onOpenCase={onOpenCase} refreshKey={casesRevision} />}
  </section>;
}

// The hub's draft and its case search stand beside the page where the
// Steward's cases are worked, so it says so and leads there.
const CaseloadPath = createContext(null);

function CaseloadLink() {
  const { t } = useLang();
  const path = useContext(CaseloadPath);
  const workspace = useWorkspace();
  if (!path) return null;
  return <p className="cwk-hub-caseload">{t("steward.hubCaseloadNote")} <a href={workspaceHref(path)} onClick={(event) => {
    if (!workspace || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    workspace.open(path);
  }}>{t("steward.caseloadTitle")}</a></p>;
}

const WORKSPACE_PAGE_SIZE = 10;
const SETTLED_PROPOSAL = new Set(["accepted", "rejected", "withdrawn"]);

// A choice in a workspace's status forms survives collapsing that workspace or
// paging past it; the forms with written text keep it over a menu press as well
// (keptForms.jsx). The status forms stay uncontrolled: each field's value is kept by form key
// as it changes and written back when the form mounts again, and only a
// successful save drops it. The restored value is the field's value, not its
// default, so the form's reset after a save still returns to the stored row.
function useFormDrafts() {
  const drafts = useRef(new Map());
  const restorers = useRef(new Map());
  const mounted = useRef(new Map());
  const remember = useCallback((key) => (event) => {
    const { name, value: typed } = event.target;
    if (name) drafts.current.set(key, { ...drafts.current.get(key), [name]: typed });
  }, []);
  const restore = useCallback((key) => {
    if (!restorers.current.has(key)) {
      restorers.current.set(key, (form) => {
        if (!form) { mounted.current.delete(key); return; }
        mounted.current.set(key, form);
        const entry = drafts.current.get(key);
        if (!entry) return;
        for (const [name, typed] of Object.entries(entry)) {
          const field = form.elements.namedItem(name);
          if (field && field.value !== typed) field.value = typed;
        }
      });
    }
    return restorers.current.get(key);
  }, []);
  // Capture the actual draft before dispatch. A late acknowledgement must
  // not reset text typed during the write, including after a collapse.
  const captureCompletion = useCallback((key) => {
    const submitted = drafts.current.get(key);
    return () => {
      if (submitted !== drafts.current.get(key)) return;
      // The form keeps the selection just saved, not that of its first render.
      drafts.current.delete(key);
    };
  }, []);
  // A saved session or proposal status shows on the chip, and is the
  // status the next change is checked against, while the page still holds the
  // row it was saved from. Any later read brings a new row, and that one wins.
  const savedRows = useRef(new Map());
  const rememberSaved = useCallback((key, row, status) => { savedRows.current.set(key, { row, status }); }, []);
  const savedRow = useCallback((key, row) => {
    const saved = savedRows.current.get(key);
    return saved?.row === row ? { ...row, status: saved.status } : row;
  }, []);
  return { remember, restore, captureCompletion, rememberSaved, savedRow };
}

// Keep the entire paste. The same values drive counters and validation,
// including after restoring an uncontrolled form on a workspace switch.
const BargainingFeedback = createContext(null);

function BargainingText({ c, label, kind, name }) {
  const hint = useId();
  const feedback = useContext(BargainingFeedback)[name];
  const invalid = feedback?.invalid;
  const Control = kind === "title" ? "input" : "textarea";
  return <div>
    <label>{label}<Control name={name} data-bargaining={kind} aria-describedby={hint}
      aria-required="true" aria-invalid={invalid || undefined} /></label>
    <small id={hint}>
      <span role={invalid ? "alert" : undefined}>{c.lengthRange(label, bargainingLimits[kind])}</span>
      {" "}{feedback?.count ?? 0}/{bargainingLimits[kind].max}
    </small>
  </div>;
}

function fieldFeedback(field, check) {
  const kind = field.dataset.bargaining;
  return { count: Array.from(field.value.trim()).length, invalid: check && !validBargainingLength(kind, field.value) };
}

function BargainingForm({ children, onSubmit, onChange, ref, ...props }) {
  const [feedback, setFeedback] = useState({});
  const shown = useRef(null);
  const mount = useCallback(form => {
    ref?.(form);
    shown.current = form;
    if (!form) return;
    const fields = Array.from(form.querySelectorAll("[data-bargaining]"));
    setFeedback(Object.fromEntries(fields.map(field => [field.name, fieldFeedback(field, false)])));
  }, [ref]);
  function update(field, check) {
    if (field.dataset.bargaining) {
      const next = fieldFeedback(field, check);
      setFeedback(previous => ({ ...previous, [field.name]: next }));
    }
  }
  // Words that come back after a menu press, or go once they were saved, raise
  // no event of the field, so the counters look again.
  useEffect(() => {
    for (const field of shown.current?.querySelectorAll("[data-bargaining]") ?? []) {
      const known = feedback[field.name];
      if (known && fieldFeedback(field, false).count !== known.count) update(field, Boolean(known.invalid));
    }
  });
  return <form {...props} ref={mount} onReset={() => setFeedback({})}
    onBlur={event => update(event.target, true)}
    onChange={event => {
      onChange?.(event);
      update(event.target, Boolean(feedback[event.target.name]?.invalid));
    }}
    onSubmit={event => {
      event.preventDefault();
      for (const field of event.currentTarget.querySelectorAll("[data-bargaining]")) {
        if (!validBargainingLength(field.dataset.bargaining, field.value)) {
          update(field, true);
          field.focus();
          return;
        }
      }
      onSubmit(event);
    }}>
    <BargainingFeedback.Provider value={feedback}>{children}</BargainingFeedback.Provider>
  </form>;
}

function BargainingRows({ rows, navigation, renderRow }) {
  const list = usePagedList(rows, 10);
  return <>
    {list.rows.map(renderRow)}
    {list.total > list.pageSize && <Pager total={list.total} page={list.page} pageSize={list.pageSize}
      onPageChange={list.setPage} labels={{ navigation }} />}
  </>;
}

// One bargaining table open at a time, ten tables to a page. A chapter with
// a single table has nothing to choose between, so that table stays open.
function BargainingPanel({ data, limit, eventLimit, eventsAtLimit, copy: c, lang, busy, chapterId, api, run, onNotice = () => {} }) {
  const { t, regionalFormats } = useLang();
  const groupClock = useGroupTimeZones();
  const timeZone = useGroupTimeZone({ chapterId });
  const entryZone = resolveCaseworkChapterZone(groupClock, chapterId);
  const entryZoneHelp = zonedFieldHelp(entryZone, lang, t);
  const bargainingZoneId = useId();
  const [timeError, setTimeError] = useState(null);
  const clearTimeError = (formKey) => setTimeError((current) => (current?.form === formKey ? null : current));
  const parseOptional = (formKey, raw) => {
    const parsed = parseChapterDateTimeInput(raw, entryZone, { groupClock });
    if (!parsed.ok) {
      setTimeError({ form: formKey, errorKey: parsed.errorKey });
      onNotice(t(parsed.errorKey));
      return null;
    }
    clearTimeError(formKey);
    return parsed;
  };
  const { remember, restore, captureCompletion, rememberSaved, savedRow } = useFormDrafts();
  // The table whose words wait from an earlier visit is open again.
  const waiting = useKeptNames("hub:table:");
  const [expandedId, setExpandedId] = useState(() => data.find((table) => waiting.some((name) => name.startsWith(`hub:table:${table.id}:`)))?.id ?? null);
  const [page, setPage] = useState(() => Math.max(0, Math.floor(data.findIndex((table) => table.id === expandedId) / WORKSPACE_PAGE_SIZE)));
  const rangeRef = useRef(null);
  const focusRangeRef = useRef(false);
  const pageCount = Math.max(1, Math.ceil(data.length / WORKSPACE_PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);
  const shown = data.slice(current * WORKSPACE_PAGE_SIZE, (current + 1) * WORKSPACE_PAGE_SIZE);
  const single = data.length === 1;
  const paged = data.length > WORKSPACE_PAGE_SIZE;
  // After a page turn, focus lands on the range line that names the new page
  // instead of staying on a button that may have just become disabled.
  useEffect(() => {
    if (!focusRangeRef.current) return;
    focusRangeRef.current = false;
    rangeRef.current?.focus();
  }, [current]);
  function turn(delta) {
    focusRangeRef.current = true;
    setPage(Math.min(Math.max(current + delta, 0), pageCount - 1));
  }
  function save(key, work) {
    const clearSubmitted = captureCompletion(key);
    return run(key, async () => { await work(); clearSubmitted(); });
  }
  const send = (key, form, work) => run(key, () => saveAndClear(form, work));
  function draftForm(key) {
    return { ref: restore(key), onChange: remember(key) };
  }
  return <article id="casework-hub-bargaining" tabIndex={-1} className="thread-message thread-message--steward cwk-hub-section"><h3>{c.bargaining}</h3><p>{c.bargainingHelp}</p>{data.length === 0 && <p>{c.noWorkspaces}</p>}
    {data.length > 0 && limit > 0 && <p role="status">{t("casework.hub.bargainingWorkspaceLimit", { limit })}</p>}
    {paged && <p className="cwk-hub-range" ref={rangeRef} tabIndex={-1}><small>{c.showing} {current * WORKSPACE_PAGE_SIZE + 1}–{current * WORKSPACE_PAGE_SIZE + shown.length} {c.of} {data.length} {c.workspaces}</small></p>}
    {shown.map((given) => {
      const workspace = savedRow(`workspace-${given.id}`, given);
      const open = single || expandedId === workspace.id;
      const detailId = `casework-workspace-${workspace.id}`;
      const overdue = workspace.proposals.filter((proposal) => proposal.response_due_at && !SETTLED_PROPOSAL.has(proposal.status) && new Date(proposal.response_due_at).getTime() < Date.now()).length;
      return <section key={workspace.id} className="cwk-hub-workspace">
        <p><strong id={`${detailId}-title`}>{workspace.title}</strong> <span className={`cwk-chip ${workspace.status === "live" ? "cwk-chip--new" : "cwk-chip--rest"}`}>{enumLabel(c.workspaceStatusLabels, workspace.status, c.unavailableValue)}</span><br /><small>{workspace.starts_at ? stamp(workspace.starts_at, lang, timeZone, regionalFormats) : c.noDue}</small></p>
        <p className="cwk-hub-workspace__summary"><small>{fill(workspace.proposals.length === 1 ? c.proposalCount.one : c.proposalCount.other, { count: workspace.proposals.length })}{overdue > 0 && <> · {fill(c.overdueCount, { count: overdue })}</>}</small></p>
        {!single && <button className="cwk-btn cwk-btn--ghost cwk-hub-toggle" type="button" aria-expanded={open} aria-controls={detailId} aria-describedby={`${detailId}-title`} onClick={() => setExpandedId(open ? null : workspace.id)}>{open ? c.hideWorkspace : c.openWorkspace}</button>}
        <div id={detailId} hidden={!open}>{open && <>
          <form className="stack-form" {...draftForm(`workspace-${workspace.id}`)} onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const next = value(form, "status"); void save(`workspace-${workspace.id}`, async () => { const stored = await api.setBargainingStatus(workspace.id, workspace.status, next); rememberSaved(`workspace-${workspace.id}`, given, storedStatus(stored, next)); }); }}><label>{c.sessionStatus}<select name="status" defaultValue={workspace.status}>{statusOptions(c.workspaceStatusLabels)}</select></label><BusyButton className="cwk-btn cwk-btn--ghost" pending={Boolean(busy)}>{c.update}</BusyButton></form>
          <BargainingRows rows={workspace.proposals} navigation={c.proposalStatus} renderRow={(given) => { const proposal = savedRow(`proposal-${given.id}`, given); const formKey = `proposal-${proposal.id}`; const dueZoneId = `${bargainingZoneId}-${proposal.id}`; return <div key={proposal.id}><p><strong>{proposal.title}</strong> · {enumLabel(c.proposalSideLabels, proposal.side, c.unavailableValue)}<br />{proposal.body}<br /><small>{c.countdown}: {countdown(proposal.response_due_at, c)}</small></p><form className="stack-form" {...draftForm(formKey)} onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const next = value(form, "status"); const due = parseOptional(formKey, value(form, "due")); if (!due) return; void save(formKey, async () => { const stored = await api.transitionBargainingProposal(proposal.id, proposal.status, next, due.iso); rememberSaved(formKey, given, storedStatus(stored, next)); }); }}><label>{c.proposalStatus}<select name="status" defaultValue={proposal.status}>{statusOptions(c.proposalStatusLabels)}</select></label><div className="cwk-zoned-field"><label>{c.responseDue}<input name="due" type="datetime-local" aria-describedby={entryZoneHelp ? dueZoneId : undefined} onChange={() => clearTimeError(formKey)} /></label>{entryZoneHelp && <small id={dueZoneId}>{entryZoneHelp}</small>}</div>{timeError?.form === formKey && <p role="alert">{t(timeError.errorKey)}</p>}<BusyButton className="cwk-btn cwk-btn--ghost" pending={Boolean(busy)}>{c.update}</BusyButton></form></div>; }} />
          <KeptRegion name={`hub:table:${workspace.id}:proposal`} locks={false} label={t("casework.hub.leave.proposal")}><BargainingForm className="stack-form" onSubmit={(event) => { const form = event.currentTarget; const formKey = `proposal-new-${workspace.id}`; const due = parseOptional(formKey, value(form, "due")); if (!due) return; void send(formKey, form, () => api.addBargainingProposal(workspace.id, { side: value(form, "side"), title: value(form, "title"), body: value(form, "body"), responseDueAt: due.iso })); }}><h4>{c.proposal}</h4><label>{c.side}<select name="side">{statusOptions(c.proposalSideLabels)}</select></label><BargainingText c={c} label={c.proposalTitle} kind="title" name="title" /><BargainingText c={c} label={c.body} kind="proposal" name="body" /><div className="cwk-zoned-field"><label>{c.responseDue}<input name="due" type="datetime-local" aria-describedby={entryZoneHelp ? `${bargainingZoneId}-new-${workspace.id}` : undefined} onChange={() => clearTimeError(`proposal-new-${workspace.id}`)} /></label>{entryZoneHelp && <small id={`${bargainingZoneId}-new-${workspace.id}`}>{entryZoneHelp}</small>}</div>{timeError?.form === `proposal-new-${workspace.id}` && <p role="alert">{t(timeError.errorKey)}</p>}<BusyButton className="cwk-btn cwk-btn--soft" pending={Boolean(busy)}>{c.addProposal}</BusyButton></BargainingForm></KeptRegion>
          <h4>{c.liveUpdate}</h4>
          {eventLimit > 0 && <p role="status">{t("casework.hub.bargainingEventLimit", { limit: eventLimit })}</p>}
          {workspace.events.length === 0
            ? <p>{eventsAtLimit ? t("casework.hub.bargainingNoRecentEvents") : c.noTimeline}</p>
            : <BargainingRows rows={workspace.events} navigation={c.liveUpdate} renderRow={(event) => { const chip = eventChip(event, c); return <p key={event.id}><span className={`cwk-chip ${event.pulse === "urgent" ? "cwk-chip--new" : "cwk-chip--rest"}`} title={chip.code}>{chip.label}</span> {eventBodyLabel(event, c)}<br /><small>{stamp(event.created_at, lang, timeZone, regionalFormats)}</small></p>; }} />}
          <KeptRegion name={`hub:table:${workspace.id}:update`} locks={false} label={t("casework.hub.leave.update")}><BargainingForm className="stack-form" onSubmit={(event) => { const form = event.currentTarget; void send(`event-${workspace.id}`, form, () => api.addBargainingEvent(workspace.id, "pulse", value(form, "body"), value(form, "pulse"))); }}><BargainingText c={c} label={c.liveUpdate} kind="update" name="body" /><label>{c.pulse}<select name="pulse">{statusOptions(c.pulseLabels)}</select></label><BusyButton className="cwk-btn cwk-btn--soft" pending={Boolean(busy)}>{c.addUpdate}</BusyButton></BargainingForm></KeptRegion>
        </>}</div>
      </section>;
    })}
    {paged && <div className="cwk-actions cwk-hub-pager"><span className="cwk-hub-page-action"><BusyButton className="cwk-btn cwk-btn--ghost" type="button" disabled={current === 0} disabledReason={c.firstPageReason} onClick={() => turn(-1)}>{c.previous}</BusyButton></span><span className="cwk-hub-page-action"><BusyButton className="cwk-btn cwk-btn--ghost" type="button" disabled={current >= pageCount - 1} disabledReason={c.lastPageReason} onClick={() => turn(1)}>{c.next}</BusyButton></span></div>}
    <KeptRegion name="hub:newTable" locks={false} label={t("casework.hub.leave.table")}><BargainingForm className="stack-form" onSubmit={(event) => { const form = event.currentTarget; const starts = parseOptional("workspace-new", value(form, "startsAt")); if (!starts) return; void send("workspace-new", form, () => api.createBargainingWorkspace(chapterId, value(form, "title"), starts.iso)); }}><BargainingText c={c} label={c.workspaceTitle} kind="title" name="title" /><div className="cwk-zoned-field"><label>{c.startsAt}<input name="startsAt" type="datetime-local" aria-describedby={entryZoneHelp ? `${bargainingZoneId}-starts` : undefined} onChange={() => clearTimeError("workspace-new")} /></label>{entryZoneHelp && <small id={`${bargainingZoneId}-starts`}>{entryZoneHelp}</small>}</div>{timeError?.form === "workspace-new" && <p role="alert">{t(timeError.errorKey)}</p>}<BusyButton className="cwk-btn cwk-btn--soft" pending={Boolean(busy)}>{c.createWorkspace}</BusyButton></BargainingForm></KeptRegion>
  </article>;
}

function IntakeDraftPanel({ drafts, caseOptions, chapterId, api, copy: c, lang, onNotice, onPromoteDraft, intakeWrites, hasAccessEnded }) {
  const { regionalFormats } = useLang();
  const timeZone = useGroupTimeZone({ chapterId });
  const initial = drafts[0] || null;
  const [payload, setPayload] = useState(() => ({ title: initial?.payload?.title || "", notes: initial?.payload?.notes || "", caseId: initial?.case_id || "" }));
  const [saveState, setSaveState] = useState({ saving: false, savedAt: initial?.updated_at || null });
  const rowRef = useRef(initial ? { id: initial.id, revision: initial.revision } : { id: null, revision: 0 });
  const pendingRef = useRef(null);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const confirmedFieldsRef = useRef(intakeDraftFields(chapterId, payload));
  const latestFieldsRef = useRef(confirmedFieldsRef.current);
  const retiredFieldsRef = useRef(null);
  const unstartedDebounceRef = useRef(false);
  const debounceTimerRef = useRef(null);
  const saveOnUnmountRef = useRef(() => {});
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const fields = latestFieldsRef.current;
      const inFlight = savingRef.current;
      // Retire the mounted queue, retaining the latest snapshot until an
      // in-flight write confirms the identity/revision for one final save.
      // A write that already ran and failed must not be retried here: the
      // identity/revision is still unconfirmed, and a null-ID create could
      // already have inserted a row.
      pendingRef.current = null;
      // A refusal took the hub away: what was not sent yet is not sent.
      if (hasAccessEnded()) return;
      if (inFlight) {
        retiredFieldsRef.current = fields;
        return;
      }
      if (
        !unstartedDebounceRef.current
        || !fields
        || sameIntakeDraftFields(fields, confirmedFieldsRef.current)
      ) return;
      saveOnUnmountRef.current(fields);
    };
  }, [hasAccessEnded]);
  const savePending = useCallback(async () => {
    if (savingRef.current || !mountedRef.current) return;
    const finishWrite = intakeWrites.start();
    savingRef.current = true;
    try {
      while (mountedRef.current && pendingRef.current) {
        const fields = pendingRef.current;
        pendingRef.current = null;
        setSaveState((current) => ({ ...current, saving: true }));
        try {
          // Read identity only after the preceding write has confirmed it.
          const row = await api.saveIntakeDraft({ ...rowRef.current, ...fields });
          rowRef.current = { id: row.id, revision: row.revision };
          confirmedFieldsRef.current = fields;
          if (!mountedRef.current) {
            const retired = retiredFieldsRef.current;
            retiredFieldsRef.current = null;
            if (retired && !hasAccessEnded() && !sameIntakeDraftFields(retired, fields)) {
              // Use this loop's original API and the just-confirmed row.
              // A rejected/uncertain first write never reaches this branch.
              const finalRow = await api.saveIntakeDraft({ ...rowRef.current, ...retired });
              rowRef.current = { id: finalRow.id, revision: finalRow.revision };
              confirmedFieldsRef.current = retired;
            }
          }
          if (mountedRef.current) setSaveState({ saving: Boolean(pendingRef.current), savedAt: row.updated_at });
        } catch (error) {
          const failure = intakeDraftFailure(error);
          if (mountedRef.current) {
            setSaveState((current) => ({ ...current, saving: false, failure }));
          }
          // The parent notice surface can outlive this panel: a started write
          // must still report failure after navigation retires its queue. The
          // text is catalogue copy, never the raw refusal the server raised.
          onNotice(c[failure]);
          // No automatic retry with the same unconfirmed identity/revision.
          break;
        }
      }
    } finally { savingRef.current = false; retiredFieldsRef.current = null; finishWrite(); }
  }, [api, c, onNotice, intakeWrites, hasAccessEnded]);
  const savePendingRef = useRef(savePending);
  useLayoutEffect(() => { savePendingRef.current = savePending; }, [savePending]);
  saveOnUnmountRef.current = (fields) => {
    // savePending bails once mountedRef is false, so the last write is a
    // single direct call that never re-enters the queue loop.
    const finishWrite = intakeWrites.start();
    savingRef.current = true;
    void api.saveIntakeDraft({ ...rowRef.current, ...fields }).then((row) => {
      rowRef.current = { id: row.id, revision: row.revision };
      confirmedFieldsRef.current = fields;
    }, (error) => {
      // Same contract as the queued path: catalogue copy, never the raw refusal.
      onNotice(c[intakeDraftFailure(error)]);
    }).finally(() => { savingRef.current = false; finishWrite(); });
  };
  useEffect(() => {
    const fields = intakeDraftFields(chapterId, payload);
    latestFieldsRef.current = fields;
    // An untouched draft already matches its confirmed fields, even when
    // React replays the mount effect. While a write is in flight, returning
    // to those fields is an edit because the write may confirm other text.
    if (!fields || (!savingRef.current && sameIntakeDraftFields(fields, confirmedFieldsRef.current))) {
      unstartedDebounceRef.current = false;
      return undefined;
    }
    unstartedDebounceRef.current = true;
    debounceTimerRef.current = setTimeout(() => {
      unstartedDebounceRef.current = false;
      pendingRef.current = fields;
      // Presentation-only callback changes must neither retry an uncertain
      // create nor postpone an actual edit's existing debounce deadline.
      void savePendingRef.current();
    }, 650);
    return () => { clearTimeout(debounceTimerRef.current); pendingRef.current = null; };
  }, [chapterId, payload]);

  const retryFields = saveState.failure === "draftBusy" ? intakeDraftFields(chapterId, payload) : null;
  function retryDraft() {
    if (savingRef.current || !retryFields) return;
    clearTimeout(debounceTimerRef.current);
    unstartedDebounceRef.current = false;
    pendingRef.current = retryFields;
    void savePending();
  }

  const savedDraft = confirmedFieldsRef.current;
  const canPromote = typeof onPromoteDraft === "function" && rowRef.current.id && savedDraft && !savedDraft.caseId
    && !saveState.saving && !saveState.failure && sameIntakeDraftFields(savedDraft, intakeDraftFields(chapterId, payload));
  const failureText = saveState.failure && [
    c[saveState.failure], c.draftTextRetained,
    saveState.failure === "draftUnconfirmed" ? c.checkSavedDraft : null,
  ].filter(Boolean).join(" ");
  const status = saveState.saving ? c.saving : failureText
    || (saveState.savedAt ? `${c.savedAt} ${stamp(saveState.savedAt, lang, timeZone, regionalFormats)}` : c.emptyDraft);
  return <article id="casework-hub-intake" tabIndex={-1} className="thread-message thread-message--steward cwk-hub-section">
    <h3>{c.intake}</h3>
    <p>{c.intakeHelp}</p>
    <form className="stack-form" onSubmit={(event) => event.preventDefault()}>
      <label>{c.draftTitle}<input value={payload.title} maxLength={200} onChange={(event) => setPayload((current) => ({ ...current, title: event.target.value }))} /></label>
      <label>{c.draftNotes}<textarea value={payload.notes} maxLength={20000} onChange={(event) => setPayload((current) => ({ ...current, notes: event.target.value }))} /></label>
      <label>{c.linkedCase}<select value={payload.caseId} onChange={(event) => setPayload((current) => ({ ...current, caseId: event.target.value }))}><option value="">—</option>{caseOptions.map((item) => <option key={item.id} value={item.id}>{item.reference} · {item.title}</option>)}</select></label>
      <p role="status"><small>{status}</small></p>
      {canPromote && <button className="cwk-btn cwk-btn--ghost" type="button" onClick={() => {
        if (!savingRef.current) onPromoteDraft({ ...savedDraft.payload, draftId: rowRef.current.id });
      }}>{c.promoteDraft}</button>}
      {retryFields && <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={saveState.saving} onClick={retryDraft}>{c.retryDraft}</BusyButton>}
    </form>
  </article>;
}


// `stored` is the review this form last saved or read. A read that
// brings the same one back leaves the fields alone, with anything typed since.
// A read that brings another one shows it. What was typed stays, and then the
// stored review shows below the fields, as after a refusal.
// A save names that review by its reviewed_at, the text exactly as it
// was read, and the database refuses it when another one is stored. `refused`
// is the reviewed_at of such a save. From then on what was typed stays, the
// hub is read again, and the stored review shows below the fields; the next
// save names that one and replaces it. When a save went through but its answer
// was lost, the stored review is the person's own, with what is still typed:
// then the form says it was already saved.
// What was typed waits over a menu press. When somebody else's review was
// stored meanwhile, the form says so and shows it, as after such a refusal.
function ownReview(pattern, viewerId, typed) {
  const note = typed.note.trim();
  return Boolean(viewerId) && pattern.reviewed_by === viewerId && pattern.status === typed.status
    && (pattern.disposition || "") === typed.disposition.trim()
    && (!note || (pattern.casework_retaliation_pattern_notes ?? []).some((item) => item.body === note));
}
// `sent` is a save that has no answer yet, or lost it. It outlives a menu
// press. A newer stored review is that save when it holds what was sent, also when
// the person typed on since: only what was sent leaves the fields then.
function recognised(form, pattern, viewerId) {
  const own = [form.sent, form].find((typed) => typed && ownReview(pattern, viewerId, typed));
  if (!own) return null;
  const kept = (name, stored) => (form[name] === own[name] ? stored : form[name]);
  return { status: kept("status", pattern.status), disposition: kept("disposition", pattern.disposition || ""), note: kept("note", ""),
    refused: null, sent: null, alreadySaved: true };
}
function PatternReviewForm({ pattern, copy: c, busy, api, run, reload, viewerId, onFailure }) {
  const { t } = useLang();
  const unanswered = useFormDoubts(`hub:pattern:${pattern.id}`);
  const read = { status: pattern.status, disposition: pattern.disposition || "" };
  const readAt = pattern.reviewed_at ?? null;
  const [form, setForm] = useState(() => ({ row: pattern, stored: read, reviewedAt: readAt, refused: null, sent: unanswered.current, alreadySaved: false, ...read, note: "" }));
  if (form.row !== pattern) {
    const unchanged = read.status === form.stored.status && read.disposition === form.stored.disposition;
    const next = { ...form, row: pattern, reviewedAt: readAt };
    if (!unchanged) next.stored = read;
    const typedOver = form.status !== form.stored.status || form.disposition !== form.stored.disposition;
    const asked = form.refused ?? (form.sent || (typedOver && !unchanged) ? { reviewedAt: form.reviewedAt } : null);
    const newerStored = asked && readAt !== asked.reviewedAt;
    const own = newerStored && recognised(form, pattern, viewerId);
    setForm(own ? { ...next, ...own }
      : newerStored ? { ...next, refused: asked, sent: null }
        : unchanged || asked ? next : { ...next, ...read });
  }
  useLayoutEffect(() => { unanswered.current = form.sent; }, [unanswered, form.sent]);
  const kept = useKeptForm(`hub:pattern:${pattern.id}`, {
    read: () => (form.note || form.disposition !== form.stored.disposition || form.status !== form.stored.status
      ? { status: form.status, disposition: form.disposition, note: form.note } : null),
    restore: (typed) => setForm((current) => ({ ...current, ...typed })),
    label: () => t("casework.hub.leave.review", { name: pattern.subject_label || c.unnamedPattern }),
    reset: () => setForm((current) => ({ ...current, ...current.stored, note: "", refused: null, sent: null })),
    over: form.reviewedAt,
    changed: (before) => setForm((current) => ({ ...current,
      ...(recognised(current, pattern, viewerId) ?? { refused: { reviewedAt: before ?? null }, sent: null }) })),
  });
  const newer = form.refused && form.reviewedAt !== form.refused.reviewedAt ? form.stored : null;
  function edit(event) {
    const { name, value: typed } = event.target;
    setForm((current) => ({ ...current, alreadySaved: false, [name]: typed }));
  }
  function save(event) {
    event.preventDefault();
    const sent = { status: form.status, disposition: form.disposition, note: form.note, reviewedAt: form.reviewedAt };
    const disposition = sent.disposition.trim();
    void run(`pattern-${pattern.id}`, async () => {
      setForm((current) => ({ ...current, sent, alreadySaved: false }));
      let reply;
      try {
        reply = await kept.save(() => api.reviewRetaliationPattern(pattern.id, sent.status, disposition, sent.note.trim(), sent.reviewedAt));
      } catch (error) {
        // Refused: nothing of it can be stored, also for somebody who left the hub.
        if (!isConflictRefusalCode(error?.code) && !saveMayHaveLanded(error)) answered();
        throw error;
      }
      answered();
      const stored = { status: storedStatus(reply, sent.status), disposition };
      setForm((current) => {
        // Typing that went on during the save stays.
        const settled = (name) => current[name] === sent[name];
        return {
          ...current, stored, refused: null, alreadySaved: false, reviewedAt: storedReviewedAt(reply, current.reviewedAt),
          status: settled("status") ? stored.status : current.status,
          disposition: settled("disposition") ? stored.disposition : current.disposition,
          note: settled("note") ? "" : current.note,
        };
      });
      kept.forget((typed) => ["status", "disposition", "note"].every((name) => typed[name] === sent[name]));
    }, null, async (error) => {
      const conflict = isConflictRefusalCode(error?.code);
      // A read during the save can already have shown that it is stored.
      if (conflict) setForm((current) => (current.alreadySaved ? current : { ...current, refused: { reviewedAt: sent.reviewedAt } }));
      await (conflict ? reload() : onFailure(error));
    });
    function answered() {
      unanswered.current = null;
      setForm((current) => ({ ...current, sent: null }));
    }
  }
  return <form className="stack-form" onSubmit={save}>
    <p><strong>{pattern.subject_label || c.unnamedPattern} · {pattern.report_count} {c.reports}</strong><br />{enumLabel(c.patternStatusLabels, form.stored.status, c.unavailableValue)}</p>
    {pattern.casework_retaliation_pattern_notes?.map((item) => <p key={item.id}><small>{item.body}</small></p>)}
    <label>{c.status}<select name="status" value={form.status} onChange={edit}>{statusOptions(c.patternStatusLabels)}</select></label>
    <label>{c.disposition}<input name="disposition" value={form.disposition} onChange={edit} maxLength={2000} /></label>
    <label>{c.note}<textarea name="note" value={form.note} onChange={edit} maxLength={4000} /></label>
    {form.refused && <p key={form.reviewedAt ?? "none"} className="cwk-empty cwk-empty--inset" role="alert">{newer ? c.reviewChanged : c.reviewChangedNotReadAgain} {c.draftTextRetained}</p>}
    {form.alreadySaved && <p role="status">{c.reviewAlreadySaved}</p>}
    {newer && <p>{c.savedVersion}<br />{enumLabel(c.patternStatusLabels, newer.status, c.unavailableValue)}{newer.disposition && <><br />{newer.disposition}</>}</p>}
    <BusyButton className="cwk-btn cwk-btn--ghost" pending={Boolean(busy) || kept.saving}>{c.saveReview}</BusyButton>
  </form>;
}

function PatternPanel({ patterns, chapterId, copy: c, busy, api, run, reload, viewerId, onFailure }) {
  return <article id="casework-hub-patterns" tabIndex={-1} className="thread-message thread-message--steward cwk-hub-section"><h3>{c.patterns}</h3><p>{c.patternHelp}</p><p>{c.patternLimit}</p><BusyButton className="cwk-btn cwk-btn--soft" type="button" pending={Boolean(busy)} onClick={() => void run("pattern-scan", () => api.scanRetaliationPatterns(chapterId))}>{c.scan}</BusyButton>{patterns.length === 0 ? <p>{c.noPatterns}</p> : patterns.map((pattern) => <PatternReviewForm key={pattern.id} pattern={pattern} copy={c} busy={busy} api={api} run={run} reload={reload} viewerId={viewerId} onFailure={onFailure} />)}</article>;
}


const HISTORY_FILTER_KEYS = ["search", "status", "caseType", "restricted", "page"];
function sameHistoryFilters(a, b) {
  return Boolean(a && b) && HISTORY_FILTER_KEYS.every((key) => a[key] === b[key]);
}

// `onOpenCase` (the grievance coordinator's hub): the rows are the
// chapter's cases, closed ones first, and each only opens its case. `refreshKey`
// changes when a case was written elsewhere, so the list is read again.
function HistoryPanel({ api, chapterId = null, copy: c, busy, run, onOpenCase = null, refreshKey = 0 }) {
  const { lang, t, caseTypes, shutOffAndLegalThreatEnabled = false } = useLang();
  const caseTypesId = useId();
  const [filters, setFilters] = useState({ search: "", status: onOpenCase ? "resolved" : "all", caseType: "", restricted: "all", page: 0 });
  const [result, setResult] = useState({ loading: true, error: false, rows: [], total: 0, page: 0, pageSize: 50 });
  const [selected, setSelected] = useState(() => new Set());
  // Step is deliberately absent. casework_bulk_update_cases writes
  // member_cases.step with no casework_step_transitions row, which lane 5.1's
  // private.casework_guard_procedure_step refuses with 42501 on any
  // organization that has a procedure. Step moves belong to
  // public.casework_advance_step, which this panel does not drive; offering a
  // step box here would either bypass the audit trail or silently do nothing.
  const [bulkStatus, setBulkStatus] = useState("");
  const [bulkFailure, setBulkFailure] = useState(null);
  // Who was told of the last status change here, as the server answered.
  const [bulkTold, setBulkTold] = useState(null);
  // Filters applied while a read is out wait for it and then
  // run, the newest choice winning, instead of being dropped unseen. A choice
  // equal to the filters being read needs no read of its own, and a queued
  // choice dies with the panel (an unmount, or a new chapter remounting it).
  const readsOut = useRef(0);
  const readingFilters = useRef(null);
  // Only the newest reading is shown, whichever answers last: an older one is for
  // filters that are gone and would take a tick made since.
  const newestRead = useRef(0);
  const queuedFilters = useRef(null);
  // A save that ends reads the page that is shown by then, not the one it was sent from.
  const shownFilters = useRef(filters);
  useLayoutEffect(() => { shownFilters.current = filters; }, [filters]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; queuedFilters.current = null; };
  }, []);
  const load = useCallback(async (next = filters) => {
    readsOut.current += 1;
    readingFilters.current = next;
    const mine = ++newestRead.current;
    setResult((current) => ({ ...current, loading: true, error: false }));
    try {
      const answer = await api.loadCaseworkHistory(onOpenCase ? { ...next, chapterId } : next);
      if (mine === newestRead.current) {
        setResult({ loading: false, error: false, ...answer });
        // A tick whose case is no longer listed could not be seen or sent.
        setSelected((current) => new Set(pruneSelection([...current], answer?.rows?.map((row) => row.id))));
        // A list that became shorter answers with its last page; Previous and Next go on from there.
        if (Number.isInteger(answer?.page) && answer.page !== next.page) setFilters((current) => (current === next ? { ...next, page: answer.page } : current));
      }
    }
    catch { if (mine === newestRead.current) setResult((current) => ({ ...current, loading: false, error: true })); }
    finally { readsOut.current -= 1; }
    const waiting = queuedFilters.current;
    if (waiting && mounted.current && readsOut.current === 0) { queuedFilters.current = null; void load(waiting); }
  }, [api, chapterId, filters, onOpenCase]);
  useEffect(() => { void load(filters); }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
  function toggle(id) { setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; }); }
  async function applyBulk(event) {
    event.preventDefault();
    const form = event.currentTarget; const status = value(form, "nextStatus");
    if (!status) return;
    const rows = result.rows.filter((row) => selected.has(row.id));
    // casework_bulk_update_cases takes ONE p_expected_status and refuses the
    // whole batch on drift, so the batch is refused before the request rather
    // than grouped into per-status requests that can half-apply.
    const expectedStatus = sharedStatus(rows);
    if (!expectedStatus) return;
    await run("history-bulk", async () => {
      setBulkFailure(null); setBulkTold(null);
      const versions = Object.fromEntries(rows.filter((row) => row.updated_at).map((row) => [row.id, row.updated_at]));
      try {
        const answer = await api.bulkUpdateCases(rows.map((row) => row.id), expectedStatus, Object.keys(versions).length ? { status, versions } : { status });
        const told = answer && typeof answer === "object" ? answer.told : null;
        // The demo desk answers without `told` and sends no notices.
        if (told !== undefined) setBulkTold({ line: bulkClosingNoticeText(lang, told), references: rows.map((row) => row.reference),
          cases: rows.map((row) => ({ id: row.id, reference: row.reference, text: closingNotToldText(lang, told?.find((notice) => notice.caseId === row.id)) })).filter((row) => row.text) });
      } finally {
        // The batch can commit even if its reply is lost. Reload the rows and
        // untick the cases that were sent, so a retry uses the current expected
        // status. A case ticked meanwhile was not sent and stays ticked.
        setSelected((current) => new Set(clearVisible([...current], rows.map((row) => row.id))));
        await load(shownFilters.current);
      }
    }, form, (error) => setBulkFailure({ error, references: rows.map((row) => row.reference) }));
  }
  function submitFilters(event) {
    event.preventDefault(); const form = event.currentTarget;
    const next = { search: value(form, "search"), status: value(form, "status"), caseType: value(form, "caseType"), restricted: value(form, "restricted"), page: 0 };
    setFilters(next); setSelected(new Set());
    if (readsOut.current > 0) { queuedFilters.current = sameHistoryFilters(next, readingFilters.current) ? null : next; return; }
    void load(next);
  }
  function page(delta) { const next = { ...filters, page: Math.max(0, filters.page + delta) }; setFilters(next); setSelected(new Set()); void load(next); }
  const first = result.total === 0 ? 0 : (result.page * result.pageSize) + 1;
  const last = Math.min(result.total, (result.page * result.pageSize) + result.rows.length);
  const selectionStatus = sharedStatus(result.rows.filter((row) => selected.has(row.id)));
  // The held button names what is missing (a case, one shared status,
  // a new status) beside itself instead of a bare grey button.
  const bulkHold = bulkCaseStatusHoldText(lang, { selectedCount: selected.size, nextStatus: bulkStatus, mixedStatusText: selectionStatus ? null : c.mixedStatus });
  // Beside other ticked cases, what came of the last change names its own.
  const about = ({ references }) => selected.size > 0 && <><b>{references.join(", ")}</b>: </>;
  const rowText = (row) => <span className="cwk-row__main"><span className="cwk-row__top"><span className="cwk-name">{row.member?.full_name || row.reference}</span><span className={`cwk-chip ${row.is_restricted ? "cwk-chip--new" : "cwk-chip--rest"}`}>{row.is_restricted ? c.restricted : caseStatusLabel(row.status, c)}</span></span><span className="cwk-sub">{row.reference} · {row.title}</span><span className="cwk-meta">{caseTypeLabel(row.case_type, t)}</span></span>;
  return <article id="casework-hub-history" tabIndex={-1} className="thread-message thread-message--steward cwk-hub-section"><h3>{onOpenCase ? c.chapterHistory : c.history}</h3><p>{onOpenCase ? c.chapterHistoryHelp : c.historyHelp}</p><form className="stack-form stack-form--grid" onSubmit={submitFilters}><label>{c.search}<input name="search" type="search" defaultValue={filters.search} /></label><label>{c.caseStatus}<select name="status" defaultValue={filters.status}><option value="all">{c.all}</option><option value="active">{c.active}</option><option value="resolved">{c.resolved}</option></select></label>
      <label>{c.caseType}<input name="caseType" list={caseTypesId} defaultValue={filters.caseType} /></label>
      <datalist id={caseTypesId}>
        {caseTypeChoices(caseTypes, { includeInactive: true, shutOffAndLegalThreatEnabled }).map((type) => <option key={type} value={type} label={caseTypeLabel(type, t)} />)}
      </datalist>
      <label>{c.access}<select name="restricted" defaultValue={filters.restricted}><option value="all">{c.all}</option><option value="restricted">{c.restricted}</option><option value="standard">{c.standard}</option></select></label>{/* Busy while a read is out, but still pressable; a press then is applied when the read lands. */}<BusyButton className="cwk-btn cwk-btn--ghost" aria-busy={result.loading || undefined}>{c.apply}</BusyButton></form>{result.moreNames && !result.error && !result.loading && <p role="status">{c.moreNames}</p>}{result.error ? <p role="alert">{c.unavailable}</p> : result.loading && result.rows.length === 0 ? <p>{c.loading}</p> : result.rows.length === 0 ? <p>{c.noCases}</p> : <>{result.rows.map((row) => onOpenCase
      ? <div className="cwk-hub-case" key={row.id}><div className="cwk-row">{rowText(row)}</div><button className="cwk-btn cwk-btn--soft" type="button" aria-label={c.openCaseNamed(row.reference)} onClick={() => onOpenCase(row.id)}>{c.openCase}</button></div>
      : <label className="cwk-row" key={row.id}><input type="checkbox" checked={selected.has(row.id)} onChange={() => toggle(row.id)} />{rowText(row)}</label>)}<p><small>{c.showing} {first}–{last} {c.of} {result.total}</small></p><div className="cwk-actions"><span className="cwk-hub-page-action"><BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={result.loading} disabled={result.page === 0} disabledReason={c.firstPageReason} onClick={() => page(-1)}>{c.previous}</BusyButton></span><span className="cwk-hub-page-action"><BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={result.loading} disabled={last >= result.total} disabledReason={c.lastPageReason} onClick={() => page(1)}>{c.next}</BusyButton></span></div></>}
    {/* The bulk write asks for no reason. A coordinator closes and reopens a
        case with one, inside the case, so their list only opens cases. */}
    {!onOpenCase && <form className="stack-form stack-form--grid" onSubmit={applyBulk}><p><strong>{selected.size} {c.selected}</strong></p><label>{c.nextStatus}<select name="nextStatus" value={bulkStatus} onChange={(event) => setBulkStatus(event.target.value)}><option value="">—</option><option value="active">{c.active}</option><option value="resolved">{c.resolved}</option></select></label><BusyButton className="cwk-btn cwk-btn--soft" pending={Boolean(busy)} disabled={Boolean(bulkHold)} disabledReason={bulkHold}>{c.bulkUpdate}</BusyButton>
      {bulkFailure && <p className="cwk-empty cwk-empty--inset" role="alert">{about(bulkFailure)}{sharedDemoPracticeRefusalKey(bulkFailure.error) ? t("rpcError.sharedDemoPracticeOnly") : bulkCaseStatusFailureText(lang, bulkFailure.error)}</p>}
      {bulkTold && <div role="status">{bulkTold.line && <p>{about(bulkTold)}{bulkTold.line}</p>}{bulkTold.cases.length > 0 && <ul>{bulkTold.cases.map((row) => <li key={row.id}><b>{row.reference}</b>: {row.text}</li>)}</ul>}</div>}
    </form>}
  </article>;
}
