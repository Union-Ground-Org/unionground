import { useCallback, useContext, useEffect, useMemo, useRef, useState, useId } from "react";
import {
  DIGITAL_ACTION_KINDS,
  DIGITAL_ACTION_EXPORT_ROW_LIMIT,
  DIGITAL_ACTION_PAGE_SIZE,
  DIGITAL_ACTION_PARTICIPATION_KINDS,
  DIGITAL_ACTION_STATUSES,
  digitalActionParticipationKind,
} from "../features/organizationIntelligence/contract.js";
import { buildDigitalActionParticipantCsv } from "../features/organizationIntelligence/export.js";
import {
  createWiredOrganizationIntelligenceAdapter,
  useOrganizationIntelligenceActor,
} from "../lib/organizationIntelligenceWiring.js";
import { createOrganizationIntelligenceAdapter } from "../features/organizationIntelligence/adapter.js";
import { COLLECTIVE_ACTIONS_PREVIEW_SNAPSHOT } from "../features/organizationIntelligence/preview.js";
import { groupEntryZone, useGroupTimeZones, viewerTimeZone } from "../lib/groupTimeZones.js";
import { GroupClockNote, GroupInstantInput } from "../components/GroupTimeInput.jsx";
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { formatReaderMoment } from "../lib/i18n/readerMoment.js";
import { StaffAuthoringContext, StaffAuthoringHint } from "../components/StaffAuthoringHint.jsx";
import { CampaignPage, FernActionFigures } from "../alt/takepart/CampaignPage.jsx";
import { GoalBreakdown } from "../features/organizationIntelligence/GoalBreakdown.jsx";
import { canViewCollectiveActionGoalBreakdown } from "../features/organizationIntelligence/authorization.js";
import "../features/organizationIntelligence/organization-intelligence.css";
import { BusyButton } from "../components/BusyControls.jsx";
import { KeptClashes } from "../components/KeptClashes.jsx";
import { runBusyWrite, useBusyScope } from "../lib/busyWrite.js";
import { useOrganizationTranslator } from "../lib/LanguageContext.jsx";
import { useKeptAgain, useKeptEdit } from "../lib/keptDrafts.jsx";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import "./fern-campaign-workspaces.css";
import "./campaignButtons.css";
import { Chip } from "../components/Chip.jsx";
import SpokenMessage from "../components/SpokenMessage.jsx";

const COPY = { en: {
  workspaceLabel: "Collective actions workspace",
  sub: "Join petitions, rallies, pickets, meetings, and volunteer actions in your organization.",
  loading: "Loading actions…", retry: "Try again", emptyOrg: "No organization is selected yet.",
  unavailable: "Collective actions are unavailable right now.", unwired: "Collective actions are ready when the database migration is available.",
  noActions: "No active actions yet.", joined: "You joined this action.", join: "Join action", withdraw: "Withdraw",
  actionUnread: "This action could not be read again, so it cannot be saved yet. Choose “Load more actions” above.",
  actionGone: "This action is no longer on the list, so it cannot be saved. Copy what you still need, then start a new one.",
  windowOpens: "Opens {date}", windowEnded: "Participation closed", windowRefused: "This action isn’t accepting participation right now.",
  strength: "people joined", withheld: "participation withheld", target: "goal", create: "Create action", edit: "Edit", editAction: "Edit action", titleLabel: "Title", summary: "Summary",
  type: "Type", status: "Status", targetCount: "Participation goal", starts: "Starts", ends: "Ends", save: "Save action",
  saving: "Saving…", saved: "Saved.", error: "The change could not be saved.", export: "Export participant list",
  loadMore: "Load more actions", loadingMore: "Loading more…", loadMoreFailed: "More actions could not be loaded. Try again.",
  exporting: "Preparing export…", exportReady: "Protected export downloaded.", exportDenied: "Campaign lead, Admin or campaign chair access with two-step sign-in is required to export names.",
  exportAll: "All participants", exportEmpty: "Nobody has joined this action yet.",
  exportHint: "Includes signatures, attendees and volunteers. Up to {limit} people per participation list.",
  exportFailed: "The participant list could not be prepared. Nothing was downloaded. Try again.",
  exportTooLarge: "A participation list exceeds the {limit}-person export limit. Contact an Admin of your organization.",
  exportOrganizationOnly: "Exporting names needs an organization-wide campaign lead, Admin or campaign chair role.",
  // The apps' sentence (OrganizationIntelligenceScreens.tsx), word for word.
  exportReaders: "Your organization’s campaign leads, Admins and campaign chair can export the list of who joined an action.",
  participation: "Participation", draft: "Draft", published: "Published", closed: "Closed", cancelled: "Cancelled",
  kinds: { petition: "Petition", rally: "Rally", picket: "Picket", meeting: "Meeting", other: "Other" },
  participationKinds: { signature: "Signature", attendee: "Attendee", volunteer: "Volunteer" },
}, es: {
  workspaceLabel: "Espacio de acciones colectivas",
  sub: "Únase a peticiones, concentraciones, piquetes, reuniones y acciones voluntarias de su organización.",
  loading: "Cargando acciones…", retry: "Intentar de nuevo", emptyOrg: "Todavía no hay una organización seleccionada.",
  unavailable: "Las acciones colectivas no están disponibles ahora.", unwired: "Las acciones estarán listas cuando esté disponible la migración de base de datos.",
  noActions: "Todavía no hay acciones activas.", joined: "Se unió a esta acción.", join: "Unirse", withdraw: "Retirarse",
  actionUnread: "No se pudo volver a leer esta acción, así que todavía no se puede guardar. Elige “Cargar más acciones” arriba.",
  actionGone: "Esta acción ya no está en la lista, así que no se puede guardar. Copia lo que todavía necesites y luego empieza una nueva.",
  windowOpens: "Abre el {date}", windowEnded: "La participación cerró", windowRefused: "Esta acción no acepta participación en este momento.",
  strength: "personas participan", withheld: "participación reservada", target: "meta", create: "Crear acción", edit: "Editar", editAction: "Editar acción", titleLabel: "Título", summary: "Resumen",
  type: "Tipo", status: "Estado", targetCount: "Meta de participación", starts: "Comienza", ends: "Termina", save: "Guardar acción",
  saving: "Guardando…", saved: "Guardado.", error: "No se pudo guardar el cambio.", export: "Exportar participantes",
  loadMore: "Cargar más acciones", loadingMore: "Cargando más…", loadMoreFailed: "No se pudieron cargar más acciones. Inténtelo de nuevo.",
  exporting: "Preparando exportación…", exportReady: "Se descargó la exportación protegida.", exportDenied: "Se requiere acceso de líder de campaña, Administrador/a o presidencia de campaña con inicio de sesión en dos pasos para exportar nombres.",
  exportAll: "Todos los participantes", exportEmpty: "Todavía nadie se ha unido a esta acción.",
  exportHint: "Incluye firmas, asistentes y voluntarios. Hasta {limit} personas por lista de participación.",
  exportFailed: "No se pudo preparar la lista de participantes. No se descargó nada. Inténtelo de nuevo.",
  exportTooLarge: "Una lista de participación supera el límite de {limit} personas por exportación. Contacte con quien sea Administrador/a de su organización.",
  exportOrganizationOnly: "Para exportar nombres se necesita un rol de líder de campaña, Administrador/a o presidencia de campaña en toda la organización.",
  exportReaders: "Quienes son líderes de campaña, Administradores/as o tienen la presidencia de campaña de tu organización pueden exportar la lista de quienes se unieron a una acción.",
  participation: "Participación", draft: "Borrador", published: "Publicada", closed: "Cerrada", cancelled: "Cancelada",
  kinds: { petition: "Petición", rally: "Concentración", picket: "Piquete", meeting: "Reunión", other: "Otra acción" },
  participationKinds: { signature: "Firma", attendee: "Asistencia", volunteer: "Voluntariado" },
} };

// UX-UG-COLLECTIVE-ACTION-JOIN-OFFERED-OUTSIDE-PARTICIPATION-WINDOW-20260921:
// toggle_digital_action_participation refuses join and withdraw with 55000
// unless the action is published and now falls inside [starts_at, ends_at],
// so the control follows the same window instead of offering a refused tap.
export function participationWindow(action, now = Date.now()) {
  const starts = action.startsAt ? Date.parse(action.startsAt) : NaN;
  const ends = action.endsAt ? Date.parse(action.endsAt) : NaN;
  if (Number.isFinite(starts) && starts > now) return "upcoming";
  if (Number.isFinite(ends) && ends < now) return "ended";
  return "open";
}

const ACTION_LABELS = { title: "titleLabel", summary: "summary", kind: "type", status: "status", targetCount: "targetCount", startsAt: "starts", endsAt: "ends" };
const actionForm = (action) => ({ ...action, startsAt: action.startsAt || "", endsAt: action.endsAt || "" });
const initialAction = { id: "", chapterId: "", kind: "petition", title: "", summary: "", status: "draft", targetCount: 100, startsAt: "", endsAt: "" };

export function downloadExport(payload, lang) {
  if (typeof document === "undefined" || typeof Blob === "undefined" || !payload?.rows) return false;
  const body = buildDigitalActionParticipantCsv(payload, lang);
  const href = URL.createObjectURL(new Blob([body], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = `collective-action-${payload.actionId}-${payload.participationKind}.csv`;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(href), 0);
  return true;
}

export async function exportCollectiveActionParticipants(adapter, actor, actionId, participationKind, lang, isCurrent = () => true) {
  // An action can change type without losing its earlier signers,
  // attendees or volunteers. Each list still uses the same audited server
  // export, with its existing role, MFA and row-limit checks. Download only
  // after every requested list succeeds; never save a partial participant list.
  const kinds = participationKind ? [participationKind] : DIGITAL_ACTION_PARTICIPATION_KINDS;
  const payloads = [];
  for (const kind of kinds) {
    if (!isCurrent()) return 0;
    const payload = await adapter.exportParticipants({ actor, actionId, participationKind: kind });
    if (!Array.isArray(payload?.rows)) throw new Error("export unavailable");
    payloads.push(payload);
  }
  if (!isCurrent()) return 0;
  const rows = payloads.flatMap((payload) => payload.rows);
  if (!rows.length && !participationKind) return 0;
  const combined = { ...payloads[0], participationKind: participationKind || "participants", rowCount: rows.length, rows };
  if (!downloadExport(combined, lang)) throw new Error("export unavailable");
  return rows.length;
}

export function CollectiveActionsView({ alt = false, onOpenHome = null, onOpenRetaliationGuide = null, actor, client, lang = "en", preview = false }) {
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const clockNoteId = useId();
  const copy = useMemo(() => {
    const value = COPY[lang] || COPY.en;
    const limit = new Intl.NumberFormat(lang).format(DIGITAL_ACTION_EXPORT_ROW_LIMIT);
    return { ...value, exportHint: value.exportHint.replace("{limit}", limit), exportTooLarge: value.exportTooLarge.replace("{limit}", limit) };
  }, [lang]);
  const t = useOrganizationTranslator(lang);
  const chapterOnlyJoin = t("collectiveActions.chapterOnlyJoin");
  const scopedActor = useOrganizationIntelligenceActor(client, actor);
  const previewSnapshot = useRef(COLLECTIVE_ACTIONS_PREVIEW_SNAPSHOT);
  const adapter = useMemo(() => preview ? createOrganizationIntelligenceAdapter({
    fetchActions: async () => previewSnapshot.current,
    saveAction: async ({ actor: _actor, ...input }) => {
      const current = previewSnapshot.current;
      previewSnapshot.current = { ...current, actions: [...current.actions.filter((row) => row.id !== input.id), { ...input, id: input.id || `preview-action-${Date.now()}`, participantCount: 0, viewerParticipation: null, viewerCanEdit: true, publishedAt: input.status === "draft" ? null : new Date().toISOString() }] };
    },
    toggleParticipation: async ({ actionId, participationKind, joined }) => {
      const current = previewSnapshot.current;
      previewSnapshot.current = { ...current, actions: current.actions.map((row) => row.id === actionId ? { ...row, viewerParticipation: joined ? participationKind : null, participantCount: Math.max(0, row.participantCount + (joined ? 1 : -1)) } : row) };
    },
    exportParticipants: async ({ actionId, participationKind }) => ({ actionId, actionTitle: previewSnapshot.current.actions.find((row) => row.id === actionId)?.title || "Collective action", participationKind, rows: [{ participationKind, memberName: "Alex Rivera", email: "alex@example.test", chapterName: "Central Chapter", joinedAt: "2026-08-28T12:00:00Z" }] }),
  }) : createWiredOrganizationIntelligenceAdapter(client), [client, preview]);
  const scope = useMemo(() => ({ adapter, scopedActor }), [adapter, scopedActor]);
  const { generation, isCurrent } = useBusyScope(scope);
  const readVersion = useRef(0);
  const [page, setPage] = useState(null);
  const currentPage = page?.generation === generation ? page : null;
  const model = currentPage?.model ?? null;
  const loading = currentPage?.loading ?? true;
  const moreFailed = currentPage?.more === "failed";
  // #9166: the empty-page hint offers only hats the server says manage actions
  // here (authoringHats), never a unit-limited steward's hat the save refuses.
  const authoring = useContext(StaffAuthoringContext);
  const authoringHats = model?.authoringHats;
  const hintContext = useMemo(() => (Array.isArray(authoringHats)
    ? { ...authoring, hats: (authoring?.hats || []).filter((hat) => authoringHats.includes(hat)) }
    : authoring), [authoring, authoringHats]);
  const [writeBusy, setWriteBusy] = useState(null);
  const writeBusyKey = writeBusy?.generation === generation ? writeBusy.key : "";
  const setBusyKey = (key) => setWriteBusy({ generation, key });
  const busyKey = currentPage?.more === "loading" ? "load-more" : writeBusyKey;
  const [notice, setNotice] = useState("");
  const [saveFeedback, setSaveFeedback] = useState(null);
  const currentSaveFeedback = saveFeedback?.generation === generation ? saveFeedback : null;
  const saveReceipt = currentSaveFeedback?.failed ? "" : currentSaveFeedback?.text;
  // What is written stays over a menu press (keptDrafts.jsx).
  const [form, setForm] = useState(initialAction);
  const listedAction = form.id ? model?.actions?.find((action) => action.id === form.id) : null;
  const kept = useKeptEdit("collective-action", form, setForm, (value) => (value.title.trim() ? t("leave.quoted", { text: value.title.trim() }) : t("leave.collectiveAction")),
    { saved: listedAction ? actionForm(listedAction) : null, groups: [["startsAt", "endsAt"]] });
  const load = useCallback(async () => {
    if (!isCurrent(generation)) return;
    const version = ++readVersion.current;
    setPage((prior) => ({ generation, model: prior?.generation === generation ? prior.model : null, loading: true }));
    const next = await adapter.loadActions({ actor: scopedActor, limit: DIGITAL_ACTION_PAGE_SIZE, offset: 0 });
    if (isCurrent(generation) && version === readVersion.current) setPage({ generation, model: next, loading: false });
  }, [adapter, scopedActor, generation, isCurrent]);
  useEffect(() => { load(); }, [load]);
  // More was typed while a new action was sent: the next save updates that one.
  const takeId = (saved) => { if (saved?.id) setForm((value) => (value.id ? value : { ...value, id: saved.id })); };
  useKeptAgain("collective-action", ({ done, answer }) => { if (!done) takeId(answer); return load(); });
  // Record 8435: each key (join-<action>, save-action, export-<action>-<kind>,
  // load-more) is locked synchronously, before React commits busyKey.
  const busyWriteRef = useRef(new Set());
  const run = (key, operation, success = copy.saved, reload = true) => runBusyWrite(busyWriteRef, key, () => runNow(key, operation, success, reload));
  const runNow = async (key, operation, success, reload) => {
    setBusyKey(key);
    setNotice("");
    const savingAction = key === "save-action";
    if (savingAction) setSaveFeedback(null);
    const report = (text, failed = false) => {
      if (!savingAction) setNotice(text);
      else if (isCurrent(generation)) setSaveFeedback({ generation, text, failed });
    };
    try {
      const result = await operation();
      if (!isCurrent(generation)) return;
      if (reload) await load();
      report(typeof success === "function" ? success(result) : success);
    } catch (error) {
      if (!isCurrent(generation)) return;
      const exporting = key.startsWith("export-");
      const message = exporting
        ? error?.code === "42501" ? copy.exportDenied : error?.code === "54000" ? copy.exportTooLarge : copy.exportFailed
        : error?.code === "55000" ? copy.windowRefused : copy.error;
      report(message, true);
    } finally { if (isCurrent(generation)) setBusyKey(""); }
  };
  const set = (key) => (event) => setForm((value) => ({ ...value, [key]: event.target.value }));
  const stateMessage = loading ? copy.loading : model?.state === "empty" ? copy.emptyOrg : model?.state === "unset" ? copy.unwired : copy.unavailable;
  // One handler per server action, shared by the classic cards and the
  // alternate shell's Campaign page.
  const toggleJoin = (action) => {
    const joined = Boolean(action.viewerParticipation);
    return run(`join-${action.id}`, () => adapter.toggleParticipation({ actionId: action.id, participationKind: joined ? action.viewerParticipation : digitalActionParticipationKind(action.kind), joined: !joined }));
  };
  const editAction = (action) => kept.leave(() => kept.start(actionForm(action)));
  // A chapter's action runs on the chapter's clock, an organization's on the organization's.
  const clock = useGroupTimeZones();
  const owningChapter = model?.manageScope === "chapter" ? model.manageChapterId : form.chapterId;
  const entryZone = groupEntryZone(clock, owningChapter ? { chapterId: owningChapter } : null);
  const exportKind = (action) => run(`export-${action.id}-all`, () => exportCollectiveActionParticipants(adapter, scopedActor, action.id, null, lang, () => isCurrent(generation)), (count) => count ? copy.exportReady : copy.exportEmpty, false);
  const loadMore = () => {
    if (loading || !model?.hasMore) return;
    const version = readVersion.current;
    return runBusyWrite(busyWriteRef, `load-more:${generation}:${version}`, async () => {
      setPage({ ...currentPage, more: "loading" });
      const next = await adapter.loadActions({ actor: scopedActor, limit: DIGITAL_ACTION_PAGE_SIZE, offset: model.nextOffset })
        .catch(() => ({ state: "error" }));
      if (!isCurrent(generation) || version !== readVersion.current) return;
      if (next.state === "error") {
        setPage({ ...currentPage, more: "failed" });
      } else {
        setPage({ generation, model: next.state === "ready" ? { ...next, actions: [...model.actions, ...next.actions] } : next, loading: false });
      }
    });
  };
  // An action from further down the list is read too, to see what is saved now.
  const readFurther = Boolean(form.id && !listedAction && model?.hasMore && !loading && !moreFailed && !busyKey);
  const loadMoreRef = useRef(loadMore);
  loadMoreRef.current = loadMore;
  useEffect(() => { if (readFurther) void loadMoreRef.current(); }, [readFurther]);
  // Until it was read, a save would put back what somebody else changed.
  const unread = Boolean(form.id && !listedAction);
  const offList = unread && !model?.hasMore && !loading && !busyKey;
  const save = (event) => {
    event.preventDefault();
    if (kept.saving || unread || !event.currentTarget.reportValidity()) return;
    if (!entryZone && (form.startsAt || form.endsAt)) return;
    run("save-action", async () => {
      const saved = await kept.save(() => adapter.saveAction({ actor: scopedActor, ...form, chapterId: model.manageScope === "chapter" ? model.manageChapterId : form.chapterId, startsAt: form.startsAt || null, endsAt: form.endsAt || null }));
      kept.forget();
      if (kept.done()) kept.start(initialAction); else takeId(saved);
    });
  };
  const createForm = model?.state === "ready" && model.manageAllowed && <form className="oi-form oi-card oi-action-form" onSubmit={save}>
        <h2>{form.id ? `${copy.editAction}: ${form.title}` : copy.create}</h2>{model.manageScope === "chapter" && <p className="oi-muted">{t("collectiveActions.chapterScope")}</p>}<div className="oi-form__grid">
          <label className="oi-field"><span>{copy.titleLabel}</span><input required minLength={3} maxLength={180} value={form.title} onChange={set("title")} /></label>
          <label className="oi-field oi-field--wide"><span>{copy.summary}</span><textarea required minLength={3} maxLength={2000} value={form.summary} onChange={set("summary")} /></label>
          <label className="oi-field"><span>{copy.type}</span><select value={form.kind} onChange={set("kind")}>{DIGITAL_ACTION_KINDS.map((kind) => <option key={kind} value={kind}>{copy.kinds[kind] || kind}</option>)}</select></label>
          <label className="oi-field"><span>{copy.status}</span><select value={form.status} onChange={set("status")}>{DIGITAL_ACTION_STATUSES.map((status) => <option key={status} value={status}>{copy[status]}</option>)}</select></label>
          <label className="oi-field"><span>{copy.targetCount}</span><input type="number" min="1" max="1000000" value={form.targetCount} onChange={set("targetCount")} /></label>
          <label className="oi-field"><span>{copy.starts}</span><GroupInstantInput value={form.startsAt} onChange={(startsAt) => setForm((value) => ({ ...value, startsAt }))} zone={entryZone} noteId={clockNoteId} /></label>
          <label className="oi-field"><span>{copy.ends}</span><GroupInstantInput value={form.endsAt} onChange={(endsAt) => setForm((value) => ({ ...value, endsAt }))} zone={entryZone} noteId={clockNoteId} /></label>
          <GroupClockNote id={clockNoteId} zone={entryZone} className="oi-muted oi-field--wide" />
        </div>
        <BusyButton className="oi-button" pending={Boolean(busyKey) || kept.saving || (unread && !moreFailed && !offList)} disabled={unread && (moreFailed || offList)} disabledReason={offList ? copy.actionGone : copy.actionUnread} type="submit">{busyKey === "save-action" ? copy.saving : copy.save}</BusyButton>
        {offList && <button className="oi-button oi-button--secondary" type="button" onClick={() => kept.leave(() => kept.start(initialAction))}>{copy.create}</button>}
        <p className={saveReceipt ? "oi-notice" : "sr-only"} aria-live="polite" aria-atomic="true">{saveReceipt}</p>
        {currentSaveFeedback?.failed && <p className="composer-not-sent" role="alert">{currentSaveFeedback.text}</p>}
        <KeptClashes className="composer-not-sent" kept={kept} label={(name) => copy[ACTION_LABELS[name]] ?? ""}
          show={(name, value) => (name === "kind" ? copy.kinds[value] || value : name === "status" ? copy[value] : value && name.endsWith("sAt") ? formatGroupMoment(value, lang, entryZone) : value)} />
      </form>;
  const muted = alt ? "ug-ta-muted" : "oi-muted";
  const participationNotice = model?.actions?.length > 0 ? <>
    <p className={muted}>{copy.exportReaders}</p>
    {onOpenRetaliationGuide && <>
      <p className={muted}>{t("qaProtection.notLegalAdvice")}</p>
      <p className={muted}><a href="/m/rights" onClick={(event) => { event.preventDefault(); onOpenRetaliationGuide(); }}>{t("qaProtection.retaliationLink")}</a></p>
    </>}
  </> : null;
  // The alternate shell draws the prototype's Campaign page (pages/campaign.js)
  // on this same model and these same handlers.
  if (alt) {
    return <StaffAuthoringContext.Provider value={hintContext}><CampaignPage
      participationNotice={participationNotice}
      lang={lang} copy={{ ...copy, chapterOnlyJoin }} model={model} loading={loading} stateMessage={stateMessage} notice={notice} busyKey={busyKey} fern={fern}
      onRetry={load} onToggleJoin={toggleJoin} onEdit={editAction} onExport={exportKind} onLoadMore={loadMore} moreFailed={moreFailed} createForm={createForm} onOpenHome={onOpenHome} windowOf={participationWindow}
    /></StaffAuthoringContext.Provider>;
  }
  return <StaffAuthoringContext.Provider value={hintContext}><section className="oi-shell" aria-label={copy.workspaceLabel} data-mi1-surface="collective-actions" data-fern-campaign-workspace={fern ? "" : undefined}>
    <header className="oi-hero oi-hero--action"><h1>{t("nav.collectiveActions")}</h1><span>{copy.sub}</span></header>
    {(loading || model?.state !== "ready") && <SpokenMessage as="div" className="oi-state"><p>{stateMessage}</p>{!loading && <button className="oi-button oi-button--secondary" type="button" onClick={load}>{copy.retry}</button>}</SpokenMessage>}
    {model?.state === "ready" && <>
      {fern && <FernActionFigures model={model} windowOf={participationWindow} lang={lang} />}
      {notice && <SpokenMessage className="oi-notice">{notice}</SpokenMessage>}
      {/* Who may export names is said once, above the list, not on
          every card. Everyone is told who can export
          the list of who joined, before Join. */}
      {participationNotice}
      {!model.exportAllowed && model.manageAllowed && model.actions.length > 0 && <p className="oi-muted">{model.manageScope === "chapter" ? copy.exportOrganizationOnly : copy.exportDenied}</p>}
      <div className="oi-action-grid">{model.actions.length ? model.actions.map((action) => {
        const joined = Boolean(action.viewerParticipation);
        const joinWindow = action.status === "published" ? participationWindow(action) : null;
        const available = joinWindow === "open";
        // #9166: a manager sees other chapters' actions but may join only its own chapter's.
        const joinable = joined || action.viewerCanJoin !== false;
        return <article className="oi-action-card" key={action.id}>
          <div className="oi-action-card__top"><span className="oi-badge">{copy.kinds[action.kind] || action.kind}</span><span className={`oi-status oi-status--${action.status}`}>{copy[action.status]}</span></div>
          <h2>{action.title}</h2><p>{action.summary}</p>
          <div className="oi-meter"><div>{action.participantCount === null ? <strong>{copy.withheld}</strong> : <><strong>{action.participantCount}</strong> {copy.strength}</>}<span>{action.targetCount} {copy.target}</span></div>{action.strengthPercent !== null && <progress aria-label={fern ? copy.participation : undefined} max="100" value={action.strengthPercent}>{action.strengthPercent}%</progress>}</div>
          {joined && <p className="oi-joined">{copy.joined} · {copy.participationKinds[action.viewerParticipation] || action.viewerParticipation}</p>}
          <div className="oi-actions">
            {available && !joinable && <p className="oi-muted">{chapterOnlyJoin}</p>}
            {available && joinable && <BusyButton className={joined ? "oi-button oi-button--secondary oi-button--destructive" : "oi-button"} pending={Boolean(busyKey)} type="button" onClick={() => toggleJoin(action)}>{busyKey === `join-${action.id}` ? copy.saving : joined ? copy.withdraw : copy.join}</BusyButton>}
            {/* Whether people can still join is a status chip, not muted grey text. */}
            {joinWindow === "upcoming" && <p><Chip tone="info" data-window="upcoming">{copy.windowOpens.replace("{date}", formatReaderMoment(action.startsAt, lang, viewerTimeZone(clock?.zones), groupEntryZone(clock, action.chapterId ? action : null)))}</Chip></p>}
            {joinWindow === "ended" && <p><Chip data-window="ended">{copy.windowEnded}</Chip></p>}
            {action.viewerCanEdit && <button className="oi-button oi-button--secondary" type="button" onClick={() => editAction(action)}>{copy.edit}</button>}
          </div>
          {canViewCollectiveActionGoalBreakdown(scopedActor) && adapter.goalBreakdown && <GoalBreakdown actionId={action.id} load={adapter.goalBreakdown} lang={lang} />}
          {model.exportAllowed && <details className="oi-export"><summary>{copy.export}</summary><div><p className="oi-muted">{copy.exportHint}</p><BusyButton pending={Boolean(busyKey)} type="button" className="oi-link" onClick={() => exportKind(action)}>{busyKey === `export-${action.id}-all` ? copy.exporting : copy.exportAll}</BusyButton></div></details>}
        </article>;
      }) : <><p className="oi-state">{copy.noActions}</p>{!model.manageAllowed && <StaffAuthoringHint item="actions" className="oi-state staff-authoring-hint" buttonClassName="oi-button oi-button--secondary" />}</>}</div>
      {model.hasMore && <div className="oi-load-more"><BusyButton className="oi-button oi-button--secondary" pending={Boolean(busyKey)} type="button" onClick={loadMore}>{busyKey === "load-more" ? copy.loadingMore : copy.loadMore}</BusyButton>{moreFailed && <p role="alert">{copy.loadMoreFailed}</p>}</div>}
      {createForm}
    </>}
  </section></StaffAuthoringContext.Provider>;
}
