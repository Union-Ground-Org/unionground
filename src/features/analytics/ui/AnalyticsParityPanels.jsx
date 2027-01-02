import { useMemo, useRef, useState } from "react";
import { ANALYTICS_CHART_TYPES, ANALYTICS_LAYOUT_SCOPES, paginateAnalyticsLayouts, paginateAnalyticsMembers } from "../parity.js";
import { ANALYTICS_WINDOW_DAYS } from "../contract.js";
import { ArrivalCount, ChartArrival, arriveAt } from "../../../components/ChartArrival.jsx";
import { BusyButton } from "../../../components/BusyControls.jsx";
import { useOrganizationTranslator } from "../../../lib/LanguageContext.jsx";
import { runBusyWrite } from "../../../lib/busyWrite.js";
import { searchFinds } from "../../../lib/nameSearch.js";
import SpokenMessage from "../../../components/SpokenMessage.jsx";

const COPY = {
  en: {
    unavailable: "This analytics workspace is not available from the current protected snapshot.",
    noRows: "No authorized records are available yet.",
    noMatchingMembers: "No workers match your search or filters.",
    health: "Organization health tree",
    explorer: "Analytics explorer",
    explorerSub: "Search and inspect authorized worker signals without exporting private row content.",
    explorerNamed: "Covering committee members see their authorized workers by name. Campaign leads, Advisors, Admins and the campaign chair see named workers only in campaigns of 25 or fewer active workers, counted across the whole campaign. Scores and support labels show unless a worker has hidden their score. Urgent comes from an overdue issue, not the score, and can show while score sharing is off.",
    studio: "Charts studio",
    studioSub: "Build a protected view from the approved aggregate datasets and save a reusable layout.",
    search: "Search workers",
    memberColumn: "Worker",
    noChapterFilter: "All",
    allSignals: "All support signals",
    score: "Overall score",
    participation: "Participation",
    readiness: "Profile readiness",
    followThrough: "Follow-through",
    cases: "Active issues",
    overdue: "Overdue deadlines",
    attention: "Support signal",
    readinessRule: "The staff score averages participation, profile readiness and follow-through. Profile readiness adds 50 points for a name of at least two characters and 50 for an active campaign participation.",
    noActivityScore: "With no counted activity, this staff score can still include readiness points. The worker’s own report requires recorded participation and completion of any required quarterly survey.",
    noActivitySupport: `Support means no counted participation in the past ${ANALYTICS_WINDOW_DAYS.engagement} days.`,
    caseUrgent: "Urgent — overdue issue deadline (score sharing off).",
    caseOrigin: "Urgent comes from an overdue issue, not the participation score. It can show while score sharing is off.",
    dataset: "Dataset",
    chartType: "Chart type",
    layoutName: "Layout name",
    scope: "Sharing scope",
    scopeLabels: { personal: "Only me", organization: "Whole organization" },
    save: "Save layout",
    saving: "Saving…",
    saved: "Layout saved.",
    saveError: "The layout could not be saved.",
    saveNeedsName: "Type a layout name to save this chart.",
    saveNeedsDataset: "No dataset is available to chart yet.",
    saveNeedsChapter: "No campaign is available to share this layout with. Choose another sharing scope.",
    previousPage: "Previous page",
    nextPage: "Next page",
    layoutPages: "Layout pages",
    memberPages: "Worker pages",
    page: "Page",
    of: "of",
    signals: { urgent: "Urgent", support: "Support", watch: "Watch", steady: "Steady" },
    chartTypes: { bar: "Bar", stacked_bar: "Stacked bar", line: "Line", area: "Area", table: "Table" },
    chartTypeLabels: {
      bar: "bar chart",
      stacked_bar: "stacked bar chart",
      line: "line chart",
      area: "area chart",
      table: "data table",
    },
  },
  es: {
    unavailable: "Este espacio de analítica no está disponible en la instantánea protegida actual.",
    noRows: "Todavía no hay registros autorizados.",
    noMatchingMembers: "Ningún trabajador coincide con tu búsqueda o tus filtros.",
    health: "Árbol de salud de la organización",
    explorer: "Explorador de analítica",
    explorerSub: "Busca e inspecciona señales autorizadas sin exportar contenido privado por persona.",
    explorerNamed: "Quienes son miembros del comité ven por nombre a los trabajadores que cubren. Líderes de campaña, Asesores/as, Administradores/as y quien tiene la presidencia de campaña solo ven a los trabajadores por nombre en campañas de 25 trabajadores activos o menos, contando toda la campaña. La puntuación y las etiquetas de apoyo aparecen salvo si la persona decidió ocultar la puntuación. Urgente proviene de un asunto vencido, no de la puntuación, y puede aparecer aunque no se comparta la puntuación.",
    studio: "Estudio de gráficas",
    studioSub: "Crea una vista protegida con conjuntos agregados aprobados y guarda un diseño reutilizable.",
    search: "Buscar trabajadores",
    memberColumn: "Trabajador",
    noChapterFilter: "Sin filtro",
    allSignals: "Todas las señales de apoyo",
    score: "Puntuación general",
    participation: "Participación",
    readiness: "Preparación del perfil",
    followThrough: "Seguimiento",
    cases: "Asuntos activos",
    overdue: "Plazos vencidos",
    attention: "Señal de apoyo",
    readinessRule: "La puntuación del personal promedia participación, preparación del perfil y seguimiento. La preparación del perfil suma 50 puntos por un nombre de al menos dos caracteres y 50 por figurar como trabajador activo de una campaña.",
    noActivityScore: "Sin actividad contabilizada, esta puntuación del personal aún puede incluir puntos de preparación. El reporte del trabajador requiere participación registrada y completar cualquier encuesta trimestral obligatoria.",
    noActivitySupport: `Apoyo significa que no se contabilizó participación en los últimos ${ANALYTICS_WINDOW_DAYS.engagement} días.`,
    caseUrgent: "Urgente — plazo de asunto vencido (puntuación no compartida).",
    caseOrigin: "Urgente proviene de un asunto vencido, no de la puntuación de participación. Puede aparecer aunque no se comparta la puntuación.",
    dataset: "Conjunto de datos",
    datasetChapterTrend: "Tendencia de salud de la campaña",
    datasetNamedChapterTrend: "Tendencia de salud: {chapter}",
    chartType: "Tipo de gráfica",
    layoutName: "Nombre del diseño",
    scope: "Alcance compartido",
    scopeLabels: { personal: "Solo yo", organization: "Toda la organización" },
    save: "Guardar diseño",
    saving: "Guardando…",
    saved: "Diseño guardado.",
    saveError: "No se pudo guardar el diseño.",
    saveNeedsName: "Escribe un nombre para el diseño y así guardar esta gráfica.",
    saveNeedsDataset: "Todavía no hay un conjunto de datos para graficar.",
    saveNeedsChapter: "No hay ninguna campaña con la que compartir este diseño. Elige otro alcance compartido.",
    previousPage: "Página anterior",
    nextPage: "Página siguiente",
    layoutPages: "Páginas de diseños",
    memberPages: "Páginas de trabajadores",
    page: "Página",
    of: "de",
    signals: { urgent: "Urgente", support: "Apoyo", watch: "Observar", steady: "Estable" },
    chartTypes: { bar: "Barras", stacked_bar: "Barras apiladas", line: "Línea", area: "Área", table: "Tabla" },
    chartTypeLabels: {
      bar: "gráfica de barras",
      stacked_bar: "gráfica de barras apiladas",
      line: "gráfica de líneas",
      area: "gráfica de área",
      table: "tabla de datos",
    },
  },
};

function WorkspaceBoundary({ workspace, copy }) {
  if (workspace?.state === "ready") return null;
  return <SpokenMessage className="mi1-ana__note">{copy.unavailable}</SpokenMessage>;
}

function LayoutPagination({ pagination, setPage, copy, label = copy.layoutPages }) {
  // The page speaks when a person turned to it, not when a saved layout changes the total beside "Layout saved."
  const [target, setTarget] = useState(null);
  const turned = target?.page === pagination.page && target.pageCount === pagination.pageCount;
  const turn = (page) => { setTarget({ page, pageCount: pagination.pageCount }); setPage(page); };
  if (pagination.pageCount <= 1) return null;
  return (
    <nav className="mi1-ana-pagination" aria-label={label}>
      {/* blocked-control: the live page number and total show the first page */}
      <button
        type="button"
        className="outline-pill mi1-ana__tab"
        disabled={pagination.page === 0}
        onClick={() => turn(pagination.page - 1)}
      >{copy.previousPage}</button>
      <p className="mi1-ana__note" aria-label={label} aria-live={turned ? "polite" : undefined} aria-atomic={turned ? "true" : undefined}>
        {copy.page} {pagination.page + 1} {copy.of} {pagination.pageCount}
      </p>
      {/* blocked-control: the live page number and total show the last page */}
      <button
        type="button"
        className="outline-pill mi1-ana__tab"
        disabled={pagination.page + 1 >= pagination.pageCount}
        onClick={() => turn(pagination.page + 1)}
      >{copy.nextPage}</button>
    </nav>
  );
}

// Stored tokens (support signal, chart type) read as words; an unknown token
// still shows as stored rather than disappearing.
function tokenLabel(labels, value) {
  return labels?.[value] || value || "—";
}

function memberSignal(member, copy) {
  return member.scoreHidden && member.attention === "urgent" && member.overdueCases > 0
    ? copy.caseUrgent : tokenLabel(copy.signals, member.attention);
}

function ScoreLine({ label, value }) {
  return (
    <div className="mi1-ana-score">
      <span>{label}</span>
      <strong>{value == null ? "—" : value}</strong>
    </div>
  );
}

function MemberDetail({ member, copy }) {
  if (!member) return null;
  return (
    <article className="plane-card ach-card mi1-ana-detail" aria-live="polite">
      <div>
        <p className="mi1-ana__eyebrow">{member.chapterName}</p>
        <h3 className="ach-card__title">{member.name}</h3>
      </div>
      <div className="mi1-ana__grid">
        <ScoreLine label={copy.score} value={member.overallScore} />
        <ScoreLine label={copy.participation} value={member.participationScore} />
        <ScoreLine label={copy.readiness} value={member.profileReadiness} />
        <ScoreLine label={copy.followThrough} value={member.followThrough} />
        <ScoreLine label={copy.cases} value={member.activeCases} />
        <ScoreLine label={copy.overdue} value={member.overdueCases} />
      </div>
      {member.attention === "urgent" && <p className="mi1-ana__note">{copy.caseOrigin}</p>}
      {!member.scoreHidden && <p className="mi1-ana__note">{copy.readinessRule}</p>}
      {!member.scoreHidden && member.participationScore === 0 && <p className="mi1-ana__note">{copy.noActivityScore}</p>}
      <p className="mi1-ana__note">{copy.attention}: {memberSignal(member, copy)}</p>
      {!member.scoreHidden && member.attention === "support" && member.participationScore === 0 && <p className="mi1-ana__note">{copy.noActivitySupport}</p>}
    </article>
  );
}

export function OrganizationHealthPanel({ workspace, lang = "en" }) {
  const copy = COPY[lang] || COPY.en;
  const t = useOrganizationTranslator(lang);
  const [selectedId, setSelectedId] = useState(null);
  const selected = workspace?.members?.find(member => member.id === selectedId) ?? null;
  if (workspace?.state !== "ready") return <WorkspaceBoundary workspace={workspace} copy={copy} />;
  return (
    <section className="mi1-ana-workspace" aria-labelledby="analytics-health-title">
      <div>
        <h2 id="analytics-health-title" className="ach-card__title">{copy.health}</h2>
        <p className="mi1-ana__note">{t("analytics.healthTree.summary")}</p>
      </div>
      {!workspace.chapters.length ? <p className="mi1-ana__note">{copy.noRows}</p> : null}
      <div className="mi1-ana-tree">
        {workspace.chapters.map((chapter) => (
          <article key={chapter.chapterId} className="plane-card ach-card">
            <div className="mi1-ana-tree__head">
              <div>
                <h3 className="ach-card__title">{chapter.chapterName}</h3>
                <p className="mi1-ana__note">{chapter.health?.protected ? t("analytics.healthTree.protectedScore") : `${copy.score}: ${chapter.health?.score ?? "—"}`}</p>
              </div>
              <span className="mi1-ana-badge">{chapter.health?.memberCount ?? (chapter.members.length || "—")}</span>
            </div>
            <div className="mi1-ana-tree__members" role="list">
              {chapter.members.map((member) => (
                <div key={member.id} role="listitem">
                  <button
                    type="button"
                    className="mi1-ana-member"
                    aria-pressed={selected?.id === member.id}
                    onClick={() => setSelectedId(member.id)}
                  >
                    <span><strong>{member.name}</strong><small>{memberSignal(member, copy)}</small></span>
                    <span>{member.overallScore ?? "—"}</span>
                  </button>
                </div>
              ))}
            </div>
          </article>
        ))}
      </div>
      <MemberDetail member={selected} copy={copy} />
    </section>
  );
}

export function AnalyticsExplorerPanel({ workspace, lang = "en" }) {
  const copy = COPY[lang] || COPY.en;
  const t = useOrganizationTranslator(lang);
  const chapterLabel = t("analytics.chapter");
  const [query, setQuery] = useState("");
  const [chapterId, setChapterId] = useState("");
  const [attention, setAttention] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const selected = workspace?.members?.find(member => member.id === selectedId) ?? null;
  const [page, setPage] = useState(0);
  const rows = useMemo(() => {
    return (workspace?.members || []).filter((member) => (
      searchFinds(query, member.name)
      && (!chapterId || member.chapterId === chapterId)
      && (!attention || member.attention === attention)
    ));
  }, [attention, chapterId, query, workspace?.members]);
  const memberPage = paginateAnalyticsMembers(rows, page);
  if (workspace?.state !== "ready") return <WorkspaceBoundary workspace={workspace} copy={copy} />;
  const emptyMessage = rows.length ? "" : (workspace.members?.length ? copy.noMatchingMembers : copy.noRows);
  return (
    <section className="mi1-ana-workspace" aria-labelledby="analytics-explorer-title">
      <div>
        <h2 id="analytics-explorer-title" className="ach-card__title">{copy.explorer}</h2>
        <p className="mi1-ana__note">{copy.explorerSub}</p>
        <p className="mi1-ana__note">{copy.explorerNamed}</p>
      </div>
      <div className="mi1-ana-filters">
        <label>
          <span>{copy.search}</span>
          <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} type="search" />
        </label>
        <label>
          <span>{chapterLabel}</span>
          <select value={chapterId} onChange={(event) => { setChapterId(event.target.value); setPage(0); }}>
            <option value="">{copy.noChapterFilter}</option>
            {workspace.chapters.map((chapter) => <option key={chapter.chapterId} value={chapter.chapterId}>{chapter.chapterName}</option>)}
          </select>
        </label>
        <label>
          <span>{copy.attention}</span>
          <select value={attention} onChange={(event) => { setAttention(event.target.value); setPage(0); }}>
            <option value="">{copy.allSignals}</option>
            {Object.keys(copy.signals).map((value) => <option key={value} value={value}>{copy.signals[value]}</option>)}
          </select>
        </label>
      </div>
      <SpokenMessage className={emptyMessage ? "mi1-ana__note" : "sr-only"}>{emptyMessage}</SpokenMessage>
      {rows.length > 0 && (
        <>
          <div className="mi1-ana-table-wrap">
            <table className="mi1-ana__table">
              <thead><tr><th scope="col">{copy.memberColumn}</th><th scope="col">{chapterLabel}</th><th scope="col">{copy.score}</th><th scope="col">{copy.attention}</th></tr></thead>
              <tbody>{memberPage.items.map((member) => (
                <tr key={member.id}>
                  <td><button type="button" className="mi1-ana-link" onClick={() => setSelectedId(member.id)}>{member.name}</button></td>
                  <td>{member.chapterName}</td><td>{member.overallScore ?? "—"}</td><td>{memberSignal(member, copy)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <LayoutPagination pagination={memberPage} setPage={setPage} copy={copy} label={copy.memberPages} />
        </>
      )}
      <MemberDetail member={selected} copy={copy} />
    </section>
  );
}

const CHART_TYPE_CLASSES = Object.freeze({
  bar: "mi1-ana-chart--bar",
  stacked_bar: "mi1-ana-chart--stacked",
  line: "mi1-ana-chart--line",
  area: "mi1-ana-chart--area",
});

function normalizeChartType(chartType) {
  return ANALYTICS_CHART_TYPES.includes(chartType) ? chartType : "bar";
}

function svgPoints(rows, max) {
  const height = 48;
  const pad = 5;
  const inner = height - pad * 2;
  const span = 100 - pad * 2;
  const step = rows.length > 1 ? span / (rows.length - 1) : 0;
  return rows.map((row, index) => `${(pad + index * step).toFixed(2)},${(height - pad - (Math.abs(row.value) / max) * inner).toFixed(2)}`).join(" ");
}

function BarGraphic({ dataset, max }) {
  return dataset.rows.map((row, index) => (
    <div key={row.label} className="mi1-ana-chart__row">
      <span>{row.label}</span>
      <span className="mi1-ana-chart__track"><span className="arrive-x" style={arriveAt(index, { width: `${Math.max(2, Math.round((Math.abs(row.value) / max) * 100))}%` })} /></span>
      <strong><ArrivalCount value={row.value} index={index} /></strong>
    </div>
  ));
}

function StackedBarGraphic({ dataset }) {
  const total = dataset.rows.reduce((sum, row) => sum + Math.abs(row.value), 0) || 1;
  return (
    <div className="mi1-ana-chart__stack arrive-x">
      {dataset.rows.map((row) => (
        <span
          key={row.label}
          className="mi1-ana-chart__segment"
          style={{ flexGrow: Math.abs(row.value) / total, flexShrink: 0, flexBasis: 0 }}
        />
      ))}
    </div>
  );
}

function LineGraphic({ dataset, max }) {
  return (
    <svg className="mi1-ana-chart__svg" viewBox="0 0 100 48" preserveAspectRatio="none" aria-hidden="true">
      <polyline className="mi1-ana-chart__line arrive-line" points={svgPoints(dataset.rows, max)} />
    </svg>
  );
}

function AreaGraphic({ dataset, max }) {
  const points = svgPoints(dataset.rows, max);
  const first = points.split(" ")[0].split(",")[0];
  const last = points.split(" ").at(-1).split(",")[0];
  return (
    <svg className="mi1-ana-chart__svg" viewBox="0 0 100 48" preserveAspectRatio="none" aria-hidden="true">
      <polygon className="mi1-ana-chart__area arrive-line" points={`${points} ${last},43 ${first},43`} />
    </svg>
  );
}

const CHART_GRAPHICS = Object.freeze({
  bar: BarGraphic,
  stacked_bar: StackedBarGraphic,
  line: LineGraphic,
  area: AreaGraphic,
});

function datasetDisplayName(dataset, workspace, lang, t) {
  if (dataset?.id === "organization:chapter-health") return t("analytics.datasetChapterHealth");
  if (!dataset || lang !== "es") return dataset?.label;
  if (dataset.chapterId && dataset.id === `chapter:${dataset.chapterId}:health-trend`) {
    const chapter = workspace.chapterHealth?.find((row) => row.chapterId === dataset.chapterId);
    return chapter?.chapterName
      ? COPY.es.datasetNamedChapterTrend.replace("{chapter}", () => chapter.chapterName)
      : COPY.es.datasetChapterTrend;
  }
  return dataset.label;
}

function DatasetPreview({ dataset, chartType, copy = COPY.en, label }) {
  if (!dataset?.rows?.length) return null;
  const type = normalizeChartType(chartType);
  const chartLabel = copy.chartTypeLabels[type];
  if (type === "table") {
    return <table className="mi1-ana__table"><tbody>{dataset.rows.map((row) => <tr key={row.label}><td>{row.label}</td><td>{row.value}</td></tr>)}</tbody></table>;
  }
  const max = Math.max(...dataset.rows.map((row) => Math.abs(row.value)), 1);
  const Graphic = CHART_GRAPHICS[type] || BarGraphic;
  return (
    <ChartArrival name={`analytics:dataset:${dataset.label}`} className={`mi1-ana-chart ${CHART_TYPE_CLASSES[type] || CHART_TYPE_CLASSES.bar}`} role="img" aria-label={`${label}, ${chartLabel}`}>
      <Graphic dataset={dataset} max={max} />
    </ChartArrival>
  );
}

function idempotencyKey() {
  return globalThis.crypto?.randomUUID?.() || null;
}

// save_organization_analytics_layout refuses organization sharing without one of these organization roles.
const ORGANIZATION_LAYOUT_ROLES = ["coordinator", "admin", "vp"];

// Each server refusal of a restore, named in place (adapter.js).
const RESTORE_REFUSALS = Object.freeze({
  layout_not_authorized: "notAuthorized",
  layout_limit_person: "personLimit",
  layout_limit_organization: "organizationLimit",
  layout_sharing_role: "sharingRole",
  layout_chapter_unavailable: "chapterUnavailable",
  layout_dataset_unavailable: "datasetUnavailable",
  layout_invalid: "invalid",
});

function restoreFailure(t, reason) {
  const key = RESTORE_REFUSALS[reason];
  return t(key ? `analytics.layoutArchive.restoreRefused.${key}` : "analytics.layoutArchive.restoreFailed");
}

function archiveFailure(t, reason) {
  return t(reason === "layout_not_authorized" ? "analytics.layoutArchive.archiveRefused" : "analytics.layoutArchive.archiveFailed");
}

const ARCHIVE_IDLE = Object.freeze({ status: "idle", layouts: [], hasMore: false, nextBefore: null, nextBeforeId: null, moreFailed: false });

export function AnalyticsStudioPanel({
  workspace,
  viewer = null,
  lang = "en",
  onSaveLayout,
  onDeleteLayout,
  onListArchivedLayouts = null,
  onRestoreLayout = null,
}) {
  const copy = COPY[lang] || COPY.en;
  const t = useOrganizationTranslator(lang);
  const chapterLabel = t("analytics.chapter");
  const scopeLabels = { ...copy.scopeLabels, chapter: chapterLabel };
  const organizationRoles = Array.isArray(viewer?.organizationRoles) ? viewer.organizationRoles : [];
  const scopes = organizationRoles.some((role) => ORGANIZATION_LAYOUT_ROLES.includes(role))
    ? ANALYTICS_LAYOUT_SCOPES
    : ANALYTICS_LAYOUT_SCOPES.filter((value) => value !== "organization");
  const firstDataset = workspace?.datasets?.[0]?.id || "";
  const [datasetId, setDatasetId] = useState(firstDataset);
  const [chartType, setChartType] = useState("bar");
  const [name, setName] = useState("");
  const [scope, setScope] = useState("personal");
  const [chapterId, setChapterId] = useState(workspace?.chapters?.[0]?.chapterId || "");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  // Record 8435: a synchronous write lock, refused before React commits busy.
  const busyWriteRef = useRef(new Set());
  const [page, setPage] = useState(0);
  // One save intent keeps one idempotency key until the server confirms it,
  // so a retry after an unknown outcome replays the same receipt instead of
  // creating a second layout.
  const pendingSave = useRef(null);
  // The archive list loads only when opened. A failure or refusal
  // of an archive or a restore is shown under that layout; the layout name
  // being typed is never cleared by either.
  const [showArchived, setShowArchived] = useState(false);
  const [archive, setArchive] = useState(ARCHIVE_IDLE);
  const [rowFailure, setRowFailure] = useState(null);
  const archiveRequest = useRef(0);
  // One restore intent keeps its idempotency key until the server confirms it.
  const pendingRestore = useRef(new Map());
  const dataset = workspace?.datasets?.find((item) => item.id === datasetId) || workspace?.datasets?.[0] || null;
  const datasetName = datasetDisplayName(dataset, workspace, lang, t);
  const layoutPage = paginateAnalyticsLayouts(workspace?.layouts, page);
  // The held Save layout names its first missing piece beside itself.
  const saveHold = !dataset ? copy.saveNeedsDataset : !name.trim() ? copy.saveNeedsName
    : scope === "chapter" && !chapterId ? copy.saveNeedsChapter : null;
  if (workspace?.state !== "ready") return <WorkspaceBoundary workspace={workspace} copy={copy} />;

  function save() {
    return runBusyWrite(busyWriteRef, "layouts", () => saveNow());
  }

  async function saveNow() {
    if (!onSaveLayout || !dataset || !name.trim()) return;
    const request = {
      name: name.trim(), scope, chapterId: scope === "chapter" ? chapterId : null,
      spec: { datasetId: dataset.id, chartType, title: name.trim() },
    };
    const intent = JSON.stringify(request);
    const key = pendingSave.current?.intent === intent ? pendingSave.current.key : idempotencyKey();
    if (!key) { setNotice(copy.saveError); return; }
    pendingSave.current = { intent, key };
    setBusy(true); setNotice(copy.saving);
    const result = await onSaveLayout({ ...request, idempotencyKey: key });
    setBusy(false); setNotice(result?.ok ? copy.saved : copy.saveError);
    if (result?.ok) { pendingSave.current = null; setName(""); }
  }

  function remove(id) {
    return runBusyWrite(busyWriteRef, "layouts", () => removeNow(id));
  }

  async function removeNow(id) {
    if (!onDeleteLayout) return;
    setRowFailure(null);
    const key = idempotencyKey();
    if (!key) { setRowFailure({ id, message: t("analytics.layoutArchive.archiveFailed") }); return; }
    setBusy(true); setNotice(t("analytics.layoutArchive.archiving"));
    const result = await onDeleteLayout({ id, idempotencyKey: key });
    setBusy(false);
    if (result?.ok) {
      setNotice(t("analytics.layoutArchive.archived"));
      if (showArchived) void loadArchived();
    } else {
      setNotice("");
      setRowFailure({ id, message: archiveFailure(t, result?.reason) });
    }
  }

  async function loadArchived({ more = false } = {}) {
    if (!onListArchivedLayouts) return;
    const request = ++archiveRequest.current;
    const cursor = more ? { before: archive.nextBefore, beforeId: archive.nextBeforeId } : {};
    setArchive((previous) => (more ? { ...previous, status: "more", moreFailed: false } : { ...ARCHIVE_IDLE, status: "loading" }));
    let result;
    try { result = await onListArchivedLayouts(cursor); } catch { result = null; }
    if (request !== archiveRequest.current) return;
    if (!result?.ok || !Array.isArray(result.page?.layouts)) {
      setArchive((previous) => (more ? { ...previous, status: "ready", moreFailed: true } : { ...ARCHIVE_IDLE, status: "unavailable" }));
      return;
    }
    const page = result.page;
    setArchive((previous) => ({
      status: "ready",
      layouts: more ? [...previous.layouts, ...page.layouts] : page.layouts,
      hasMore: page.hasMore === true,
      nextBefore: page.hasMore ? page.nextBefore : null,
      nextBeforeId: page.hasMore ? page.nextBeforeId : null,
      moreFailed: false,
    }));
  }

  function toggleArchived() {
    setRowFailure(null);
    if (showArchived) {
      archiveRequest.current += 1;
      setShowArchived(false);
      setArchive(ARCHIVE_IDLE);
      return;
    }
    setShowArchived(true);
    void loadArchived();
  }

  function restore(id) {
    return runBusyWrite(busyWriteRef, "layouts", () => restoreNow(id));
  }

  async function restoreNow(id) {
    if (!onRestoreLayout) return;
    setRowFailure(null);
    const key = pendingRestore.current.get(id) || idempotencyKey();
    if (!key) { setRowFailure({ id, message: t("analytics.layoutArchive.restoreFailed") }); return; }
    pendingRestore.current.set(id, key);
    setBusy(true); setNotice(t("analytics.layoutArchive.restoring"));
    const result = await onRestoreLayout({ id, idempotencyKey: key });
    setBusy(false);
    if (result?.ok) {
      pendingRestore.current.delete(id);
      setNotice(t("analytics.layoutArchive.restored"));
      setArchive((previous) => ({ ...previous, layouts: previous.layouts.filter((layout) => layout.id !== id) }));
    } else {
      setNotice("");
      setRowFailure({ id, message: restoreFailure(t, result?.reason) });
    }
  }

  return (
    <section className="mi1-ana-workspace" aria-labelledby="analytics-studio-title">
      <div><h2 id="analytics-studio-title" className="ach-card__title">{copy.studio}</h2><p className="mi1-ana__note">{copy.studioSub}</p></div>
      <div className="mi1-ana-filters">
        <label><span>{copy.dataset}</span><select value={dataset?.id || ""} onChange={(event) => setDatasetId(event.target.value)}>{workspace.datasets.map((item) => <option key={item.id} value={item.id}>{datasetDisplayName(item, workspace, lang, t)}</option>)}</select></label>
        <label><span>{copy.chartType}</span><select value={chartType} onChange={(event) => setChartType(event.target.value)}>{ANALYTICS_CHART_TYPES.map((type) => <option key={type} value={type}>{tokenLabel(copy.chartTypes, type)}</option>)}</select></label>
        <label><span>{copy.layoutName}</span><input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} /></label>
        <label><span>{copy.scope}</span><select value={scope} onChange={(event) => setScope(event.target.value)}>{scopes.map((value) => <option key={value} value={value}>{scopeLabels[value]}</option>)}</select></label>
        {scope === "chapter" ? <label><span>{chapterLabel}</span><select value={chapterId} onChange={(event) => setChapterId(event.target.value)}>{workspace.chapters.map((chapter) => <option key={chapter.chapterId} value={chapter.chapterId}>{chapter.chapterName}</option>)}</select></label> : null}
      </div>
      <article className="plane-card ach-card"><h3 className="ach-card__title">{name.trim() || datasetName}</h3><DatasetPreview dataset={dataset} chartType={chartType} copy={copy} label={datasetName} /></article>
      <BusyButton type="button" className="outline-pill mi1-ana__tab" pending={busy} disabled={Boolean(saveHold)} disabledReason={saveHold} onClick={() => void save()}>{busy ? copy.saving : copy.save}</BusyButton>
      {notice ? <SpokenMessage className="mi1-ana__note">{notice}</SpokenMessage> : null}
      <div className="mi1-ana-layouts">{layoutPage.items.map((layout) => (
        <article key={layout.id} className="plane-card ach-card">
          <h3 className="ach-card__title">{layout.name}</h3>
          <p className="mi1-ana__note">{scopeLabels[layout.scope] || layout.scope} · {tokenLabel(copy.chartTypes, layout.spec.chartType)}</p>
          {layout.canEdit ? <BusyButton type="button" className="mi1-ana-link" pending={busy} onClick={() => void remove(layout.id)}>{t("analytics.layoutArchive.archive")}</BusyButton> : null}
          {rowFailure?.id === layout.id ? <p className="mi1-ana__note" role="alert">{rowFailure.message}</p> : null}
        </article>
      ))}</div>
      <LayoutPagination pagination={layoutPage} setPage={setPage} copy={copy} />
      {onListArchivedLayouts ? (
        <button type="button" className="outline-pill mi1-ana__tab" aria-expanded={showArchived} onClick={toggleArchived}>
          {t(showArchived ? "analytics.layoutArchive.hide" : "analytics.layoutArchive.show")}
        </button>
      ) : null}
      {onListArchivedLayouts && showArchived ? (
        <section aria-labelledby="analytics-archived-layouts-title">
          <h3 id="analytics-archived-layouts-title" className="ach-card__title">{t("analytics.layoutArchive.title")}</h3>
          <p className="mi1-ana__note">{t("analytics.layoutArchive.intro")}</p>
          {archive.status === "loading" ? <p className="mi1-ana__note" role="status">{t("analytics.layoutArchive.loading")}</p> : null}
          {archive.status === "unavailable" ? (
            <>
              <p className="mi1-ana__note" role="alert">{t("analytics.layoutArchive.unavailable")}</p>
              <button type="button" className="outline-pill mi1-ana__tab" onClick={() => void loadArchived()}>{t("analytics.layoutArchive.tryAgain")}</button>
            </>
          ) : null}
          {(archive.status === "ready" || archive.status === "more") && !archive.layouts.length && !archive.hasMore
            ? <p className="mi1-ana__note">{t("analytics.layoutArchive.empty")}</p> : null}
          <div className="mi1-ana-layouts">{archive.layouts.map((layout) => (
            <article key={layout.id} className="plane-card ach-card">
              <h4 className="ach-card__title">{layout.name}</h4>
              <p className="mi1-ana__note">{scopeLabels[layout.scope] || layout.scope} · {tokenLabel(copy.chartTypes, layout.spec?.chartType)}</p>
              {onRestoreLayout ? <BusyButton type="button" className="mi1-ana-link" pending={busy} onClick={() => void restore(layout.id)}>{t("analytics.layoutArchive.restore")}</BusyButton> : null}
              {rowFailure?.id === layout.id ? <p className="mi1-ana__note" role="alert">{rowFailure.message}</p> : null}
            </article>
          ))}</div>
          {archive.moreFailed ? <p className="mi1-ana__note" role="alert">{t("analytics.layoutArchive.unavailable")}</p> : null}
          {archive.hasMore ? (
            <BusyButton type="button" className="outline-pill mi1-ana__tab" pending={archive.status === "more"} onClick={() => void loadArchived({ more: true })}>
              {archive.moreFailed ? t("analytics.layoutArchive.tryAgain") : t("analytics.layoutArchive.loadMore")}
            </BusyButton>
          ) : null}
        </section>
      ) : null}
    </section>
  );
}

export function ChapterChartsPanel({ workspace, lang = "en" }) {
  const copy = COPY[lang] || COPY.en;
  const t = useOrganizationTranslator(lang);
  const [page, setPage] = useState(0);
  const layoutPage = paginateAnalyticsLayouts(workspace?.chapterCharts, page);
  if (workspace?.state !== "ready") return <WorkspaceBoundary workspace={workspace} copy={copy} />;
  return (
    <section className="mi1-ana-workspace" aria-labelledby="analytics-chapter-charts-title">
      <div><h2 id="analytics-chapter-charts-title" className="ach-card__title">{t("analytics.chapterCharts")}</h2><p className="mi1-ana__note">{t("analytics.chapterChartsSub")}</p></div>
      {!workspace.chapterCharts.length ? <p className="mi1-ana__note">{t("analytics.emptyLayouts")}</p> : null}
      <div className="mi1-ana-layouts">{layoutPage.items.map((layout) => {
        const dataset = workspace.datasets.find((item) => item.id === layout.spec.datasetId && (!layout.chapterId || !item.chapterId || item.chapterId === layout.chapterId));
        return <article key={layout.id} className="plane-card ach-card"><h3 className="ach-card__title">{layout.name}</h3><p className="mi1-ana__note">{workspace.chapters.find((chapter) => chapter.chapterId === layout.chapterId)?.chapterName || layout.chapterId}</p><DatasetPreview dataset={dataset} chartType={layout.spec.chartType} copy={copy} label={datasetDisplayName(dataset, workspace, lang, t)} /></article>;
      })}</div>
      <LayoutPagination pagination={layoutPage} setPage={setPage} copy={copy} />
    </section>
  );
}
