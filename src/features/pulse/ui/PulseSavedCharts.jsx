import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { BusyButton } from "../../../components/BusyControls.jsx";
import { prepareBusyWrite, useBusyScope } from "../../../lib/busyWrite.js";
import { caseTypeLabel } from "../../../lib/caseRowLine.js";
import { builderScopes, builderSpec, PULSE_CASE_TYPES, PULSE_FORMS, PULSE_PERIODS, pulseHatReadOnly, pulseSeries } from "../pulseCharts.js";
import { useLang } from "../../../lib/LanguageContext.jsx";
import { isOfflineError } from "../../../lib/outbox.js";
import { withLoadDeadline } from "../../../lib/loadDeadline.js";
import { readResult } from "../../../lib/readResult.js";
import { rpcRefusalKey } from "../../../lib/rpcErrorText.js";
import { PulseReadError, pulseWriteMayHaveCommitted } from "../pulseApi.js";
import { pulseCopy } from "../pulseCopy.js";
import { PulseAnalysis } from "./PulseAnalysis.jsx";
import { PulseBoardGrid } from "./PulseBoardGrid.jsx";
import { PulseDownloads } from "./PulseDownloads.jsx";
import { chartSuggestion } from "../pulseInsights.js";
import { boardLink } from "../pulseBoard.js";
import { monthsAvailable } from "../pulseMonths.js";
import { MAX_GOAL, timelineScope } from "../pulseTimeline.js";
import SpokenMessage from "../../../components/SpokenMessage.jsx";

const NEW_DRAFT = Object.freeze({ title: "", measure: "", breakdown: "month", period: "12m", form: "bars", level: "chapter", unitID: "", caseType: "", scope: "personal", pinned: false });

function chartCreateKey() {
  const timestamp = Date.now().toString(16).padStart(12, "0");
  // getRandomValues also works on supported browsers that lack randomUUID.
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(10));
  bytes[0] = (bytes[0] & 0x0f) | 0x70;
  bytes[2] = (bytes[2] & 0x3f) | 0x80;
  const tail = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${timestamp.slice(0, 8)}-${timestamp.slice(8)}-${tail.slice(0, 4)}-${tail.slice(4, 8)}-${tail.slice(8)}`;
}

function chartSaveFailureKey(error, chartId, unconfirmed) {
  const reply = error instanceof PulseReadError ? error.cause : error;
  if (reply?.code === "22023" && reply.message === "chart limit reached") return "pulse.saveLimit";
  if (reply?.code === "22023" && reply.message === "chart create key expired") return "pulse.saveRetryUnavailable";
  if (reply?.code === "22023" && reply.message === "chart create key already used for another draft") return "pulse.saveAlreadyCreated";
  if (reply?.code === "23514" && typeof reply.message === "string" && reply.message.includes('check constraint "pulse_saved_charts_title_check"')) return "pulse.saveTitleInvalid";
  if (reply?.code === "42501" && reply.message === "chart unavailable") {
    if (chartId) return "pulse.saveUnavailable";
    return unconfirmed ? "pulse.saveRetryUnavailable" : "pulse.saveError";
  }
  if (reply?.code === "42501" && reply.message === "local chart unavailable") return "pulse.saveLocalUnavailable";
  if (reply?.code === "42501" && reply.message === "chart cannot be shared in that scope") return "pulse.saveScopeDenied";
  const fallback = isOfflineError(reply, null) ? "offline.unconfirmed" : "pulse.saveError";
  return rpcRefusalKey(reply, fallback);
}

function chartRemoveFailureKey(error) {
  const reply = error instanceof PulseReadError ? error.cause : error;
  if (reply?.code === "42501" && reply.message === "chart unavailable or undo expired") return "pulse.removeUnavailable";
  return rpcRefusalKey(reply, "pulse.removeError");
}

function chartRestoreFailureKey(error) {
  const reply = error instanceof PulseReadError ? error.cause : error;
  if (reply?.code === "22023" && reply.message === "chart limit reached") return "pulse.undoLimit";
  if (reply?.code === "42501" && reply.message === "chart unavailable") return "pulse.restoreUnavailable";
  return rpcRefusalKey(reply, "pulse.undoError");
}

function PreviewSeries({ measure, series, onChange, disabled }) {
  const { t } = useLang();
  const name = useId();
  const colors = [t("pulse.seriesDefault"), t("pulse.seriesGreen"), t("pulse.seriesBlue"), t("pulse.seriesAmber"),
    t("pulse.seriesViolet"), t("pulse.seriesTerra"), t("pulse.seriesTeal")];
  return <fieldset className="pulse-palette" disabled={disabled}>
    <legend>{t("pulse.seriesTitle")}</legend>
    <div className="pulse-actions">
      {colors.map((label, index) => <label key={index}>
        <input type="radio" name={name} checked={(series ?? 0) === index} onChange={() => onChange(index || null)} />
        <span aria-hidden="true" style={{ backgroundColor: pulseSeries(measure, index) }} />
        {label}
      </label>)}
    </div>
    <p className="pulse-note">{t("pulse.seriesPreview")}</p>
  </fieldset>;
}

function draftFrom(chart) {
  if (!chart?.spec) return { ...NEW_DRAFT };
  return { ...NEW_DRAFT, ...chart.spec, level: chart.spec.level || "chapter", unitID: chart.spec.unitID || "", caseType: chart.spec.caseType || "", title: chart.title, scope: chart.scope, pinned: chart.pinned, home: chart.home, id: chart.id };
}

// The builder of the custom-charts record (#6692) on the website: the same
// spec fields, the same server validation, a live preview from the server.
function PulseChartBuilder({ api, hat, options, chart = null, createAttempt, onCreateAttempt, onSaved, onCancel }) {
  const { lang, t } = useLang();
  const copy = pulseCopy(t);
  const ids = useId();
  const [draft, setDraft] = useState(() => createAttempt?.draft ?? {
    ...draftFrom(chart), goal: chart?.goal ?? "", series: chart?.series ?? null,
  });
  const series = api.isPreview === true ? draft.series : null;
  const [preview, setPreview] = useState(null);
  const [retryPreview, setRetryPreview] = useState(0);
  const [status, setStatus] = useState(() => createAttempt ? t(createAttempt.terminal ?? "pulse.saveUnconfirmed") : "");
  const [saving, setSaving] = useState(false);
  const saveBlocked = Boolean(createAttempt?.terminal);
  // A terminal replay names its reason beside Save and announces it on
  // a press; the matching status line then stays for screen readers only.
  const saveHoldReason = saveBlocked ? t(createAttempt.terminal) : null;
  // Record 8435: the save's lock and busy state live for this builder's mount
  // (it is keyed by chart). Cancel waits for the save. onSaved is guarded by
  // the list's own scope and closes only the editor that saved.
  const busyWriteRef = useRef(new Set());
  const sequence = useRef(0);
  // A blank new draft can take the first measure. A selection the server
  // withdrew must never silently become that first measure.
  const withdrawn = draft.measure && !options.measures.includes(draft.measure);
  const spec = builderSpec(draft, { hat, options });
  const specKey = JSON.stringify(spec);
  const previewing = !preview || preview.key !== specKey || preview.api !== api || preview.hat !== hat;
  const figures = previewing ? null : preview.result.value;
  const suggestion = chartSuggestion(spec, figures);
  const scopes = builderScopes(hat, spec.measure);
  const scope = scopes.includes(draft.scope) ? draft.scope : scopes[0];
  const timeline = api.notes;
  const changedScope = chart?.spec && timelineScope(chart.spec, chart.scope) !== timelineScope(spec, scope);
  const keepNotes = timeline && changedScope && timeline.hasNotes(chart.id, chart);
  const offerGoal = timeline && !changedScope && monthsAvailable({ spec, figures });
  const goal = offerGoal && draft.goal && Number.isInteger(Number(draft.goal)) && Number(draft.goal) >= 1
    && Number(draft.goal) <= MAX_GOAL ? Number(draft.goal) : null;

  useEffect(() => {
    const request = ++sequence.current;
    setPreview(null);
    if (withdrawn) return;
    readResult(() => withLoadDeadline(() => api.preview(hat, JSON.parse(specKey))))
      .then((result) => {
        if (request === sequence.current) setPreview({ key: specKey, api, hat, result });
      });
  }, [api, hat, specKey, retryPreview, withdrawn]);

  const set = (field) => (event) => {
    if (saveBlocked) return;
    const value = event.target.type === "checkbox" ? event.target.checked : event.target.value;
    setDraft((current) => ({ ...current, [field]: value }));
  };

  function save(event) {
    return prepareBusyWrite(busyWriteRef, "chart", () => {
      event.preventDefault();
      if (saving || saveBlocked || withdrawn) return undefined;
      const title = draft.title.trim();
      if (!title) { setStatus(copy.titleRequired); return undefined; }
      if (keepNotes || (timeline && draft.goal && goal === null)) {
        setStatus(t(keepNotes ? "pulse.keepNotes" : "pulse.checkGoal"));
        return undefined;
      }
      return () => saveNow(title);
    }, event);
  }

  async function saveNow(title) {
    setSaving(true);
    setStatus(copy.saving);
    let attempt;
    try {
      if (!chart) {
        attempt = {
          key: createAttempt?.key ?? chartCreateKey(),
          unconfirmed: createAttempt?.unconfirmed ?? false,
          draft,
          pending: true,
        };
        onCreateAttempt(attempt);
      }
      await api.save(hat, {
        id: chart?.id, title, spec, scope, pinned: draft.pinned === true, home: draft.pinned === true && draft.home === true,
        ...(timeline && (goal || chart?.goal) ? { goal } : {}),
        ...(api.isPreview === true && (series || chart?.series) ? { series } : {}),
        ...(attempt ? { createKey: attempt.key } : {}),
      });
      if (attempt) onCreateAttempt(null);
      setStatus(copy.saved);
      onSaved?.();
    } catch (error) {
      const mayHaveCommitted = Boolean(attempt && pulseWriteMayHaveCommitted(error));
      const key = chartSaveFailureKey(error, chart?.id, attempt?.unconfirmed);
      if (attempt) {
        const terminal = key === "pulse.saveRetryUnavailable" || key === "pulse.saveAlreadyCreated" ? key : null;
        onCreateAttempt(attempt.unconfirmed || mayHaveCommitted || terminal
          ? { ...attempt, unconfirmed: true, pending: false, terminal }
          : null);
      }
      setStatus(t(mayHaveCommitted && key === "pulse.saveError" ? "pulse.saveUnconfirmed" : key));
    } finally {
      setSaving(false);
    }
  }

  const field = (name) => `${ids}-${name}`;
  return (
    <form className="pulse-builder plane-card" aria-labelledby={field("title-heading")} onSubmit={(event) => void save(event)}>
      <div>
        <h3 id={field("title-heading")} className="pulse-card__title">{copy.builder}</h3>
        <p className="pulse-note">{copy.builderSub}</p>
      </div>
      <div className="pulse-builder__fields">
        <label htmlFor={field("name")}>{copy.chartTitle}</label>
        <input id={field("name")} value={draft.title} maxLength={100} onChange={set("title")} disabled={saveBlocked} />
        <label htmlFor={field("measure")}>{copy.measure}</label>
        <select id={field("measure")} value={withdrawn ? "" : spec.measure} onChange={set("measure")} disabled={saveBlocked}>
          {withdrawn && <option value="" disabled>{copy.measures[draft.measure]}</option>}
          {options.measures.map((measure) => <option key={measure} value={measure}>{copy.measures[measure]}</option>)}
        </select>
        <label htmlFor={field("breakdown")}>{copy.breakdown}</label>
        <select id={field("breakdown")} value={spec.breakdown} onChange={set("breakdown")} disabled={saveBlocked}>
          <option value="month">{copy.breakdowns.month}</option>
          {spec.measure === "meeting_turnout" && <option value="meeting">{copy.breakdowns.meeting}</option>}
          {hat === "admin" && spec.measure !== "my_actions" && <option value="unit">{copy.breakdowns.unit}</option>}
        </select>
        <label htmlFor={field("period")}>{copy.period}</label>
        <select id={field("period")} value={spec.period} onChange={set("period")} disabled={saveBlocked}>
          {PULSE_PERIODS.map((period) => <option key={period} value={period}>{copy.periods[period]}</option>)}
        </select>
        <label htmlFor={field("form")}>{copy.form}</label>
        <select id={field("form")} value={spec.form} onChange={set("form")} disabled={saveBlocked}>
          {PULSE_FORMS.map((form) => <option key={form} value={form}>{copy.forms[form]}</option>)}
        </select>
        {spec.measure !== "my_actions" && options.levels.includes("local") && (
          <>
            <label htmlFor={field("level")}>{copy.level}</label>
            <select id={field("level")} value={spec.level || "chapter"} onChange={set("level")} disabled={saveBlocked}>
              {options.levels.map((level) => <option key={level} value={level}>{copy.levels[level]}</option>)}
            </select>
          </>
        )}
        {spec.measure !== "my_actions" && hat === "admin" && options.units.length > 0 && (
          <>
            <label htmlFor={field("unit")}>{copy.unit}</label>
            <select id={field("unit")} value={spec.unitID || ""} onChange={set("unitID")} disabled={saveBlocked}>
              <option value="">{copy.allUnits}</option>
              {options.units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
            </select>
          </>
        )}
        {spec.measure === "visible_cases" && (
          <>
            <label htmlFor={field("case-type")}>{copy.caseType}</label>
            <select id={field("case-type")} value={spec.caseType || ""} onChange={set("caseType")} disabled={saveBlocked}>
              <option value="">{copy.anyCaseType}</option>
              {PULSE_CASE_TYPES.map((type) => <option key={type} value={type}>{caseTypeLabel(type, t)}</option>)}
            </select>
          </>
        )}
        <label htmlFor={field("scope")}>{copy.scope}</label>
        <select id={field("scope")} value={scope} onChange={set("scope")} disabled={saveBlocked}>
          {scopes.map((value) => <option key={value} value={value}>{copy.scopes[value]}</option>)}
        </select>
      </div>
      {api.isPreview === true && spec.form !== "table" && <PreviewSeries measure={spec.measure} series={series}
        disabled={saving || saveBlocked} onChange={(value) => setDraft((current) => ({ ...current, series: value }))} />}
      {keepNotes && <p role="status" className="pulse-note">{t("pulse.keepNotes")}</p>}
      {timeline && (offerGoal || draft.goal) && <div className="pulse-timeline">
        <label htmlFor={field("goal")}>{t("pulse.monthlyGoal", { max: MAX_GOAL })}</label>
        <input type="number" id={field("goal")} min={1} max={MAX_GOAL} step={1} value={draft.goal ?? ""}
          onChange={set("goal")} readOnly={saving || saveBlocked} aria-describedby={field("goal-help")} />
        <p id={field("goal-help")} className="pulse-note">
          {offerGoal ? t(api.isPreview ? "pulse.goalAudience" : "pulse.goalAudienceLive", { audience: copy.scopes[scope] }) : t("pulse.checkGoal")}
        </p>
      </div>}
      {suggestion && !saveBlocked && !saving && <div className="pulse-actions pulse-suggestion">
        <span>{t(suggestion === "line" ? "pulse.suggestLine" : "pulse.suggestBars")}</span>
        {spec.form !== suggestion && <button type="button" className="pulse-button"
          onClick={() => setDraft((current) => ({ ...current, form: suggestion }))}>
          {t(suggestion === "line" ? "pulse.useLine" : "pulse.useBars")}
        </button>}
      </div>}
      <label className="pulse-builder__check">
        <input type="checkbox" checked={draft.pinned === true} onChange={set("pinned")} disabled={saveBlocked} />
        {copy.pin}
      </label>
      <section className="pulse-builder__preview" aria-label={copy.livePreview} aria-busy={previewing || undefined}>
        <p className="pulse-eyebrow">{copy.livePreview}</p>
        {withdrawn ? <SpokenMessage className="pulse-note">{t("pulse.saveUnavailable")}</SpokenMessage> : previewing
          ? <p className="pulse-note" role="status">{copy.cardLoading}</p>
          : <PulseAnalysis api={api} hat={hat} options={options} figures={figures} spec={spec}
              title={draft.title.trim() || copy.measures[spec.measure]} copy={copy} lang={lang} series={series} goal={goal} name="pulse:builder-preview" />}
        {!previewing && (!figures || figures.unavailable) && (
          <button type="button" className="pulse-button" onClick={() => setRetryPreview((n) => n + 1)}>{copy.retry}</button>
        )}
      </section>
      <div className="pulse-actions">
        <BusyButton type="submit" className="pulse-button pulse-button--primary" pending={saving} disabled={saveBlocked || withdrawn} disabledReason={saveHoldReason || (withdrawn ? t("pulse.saveUnavailable") : null)}>{copy.save}</BusyButton>
        {onCancel && <BusyButton type="button" className="pulse-button" pending={saving} onClick={onCancel}>{createAttempt?.unconfirmed ? t("pulse.closeBuilder") : copy.cancel}</BusyButton>}
      </div>
      {status && <SpokenMessage className={status === saveHoldReason ? "sr-only" : "pulse-note"}>{status}</SpokenMessage>}
    </form>
  );
}

function PulseChartArchive({ api, hat, revision, onRestored }) {
  const { t } = useLang();
  const copy = pulseCopy(t);
  const id = useId();
  const panel = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [cursors, setCursors] = useState([null]);
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState(null);
  const [failure, setFailure] = useState(null);
  const busy = useRef(new Set());
  const scope = useBusyScope(api);
  const before = cursors.at(-1);

  useEffect(() => {
    if (!expanded) return;
    let current = true;
    setResult(null);
    setFailure(null);
    withLoadDeadline(api.listArchived(hat, before))
      .then((rows) => { if (current) setResult({ rows }); })
      .catch(() => { if (current) setResult({ rows: null }); });
    return () => { current = false; };
  }, [api, hat, before, expanded, revision, retry]);

  async function restore(chart) {
    const { generation, isCurrent } = scope;
    setFailure(null);
    setPending(chart.id);
    try {
      await api.restore(chart.id, hat);
      if (isCurrent(generation)) {
        panel.current?.focus();
        setCursors([null]);
        onRestored();
      }
    } catch (error) {
      if (isCurrent(generation)) setFailure({ id: chart.id, key: chartRestoreFailureKey(error) });
    } finally {
      if (isCurrent(generation)) setPending(null);
    }
  }

  const rows = result?.rows;
  return (
    <div className="pulse-saved">
      <div className="pulse-actions">
        <BusyButton className="pulse-button" type="button" aria-expanded={expanded} aria-controls={id}
          pending={pending !== null} onClick={() => { setCursors([null]); setExpanded(!expanded); }}>{copy.archivedCharts}</BusyButton>
      </div>
      <div id={id}>
        {expanded && <section className="pulse-saved" ref={panel} tabIndex={-1}
          aria-label={copy.archivedCharts} aria-busy={result === null}>
          {result === null && <p className="pulse-note" role="status">{copy.loading}</p>}
          {result?.rows === null && <div className="pulse-actions">
            <SpokenMessage className="pulse-note pulse-note--alert">{copy.archiveLoadError}</SpokenMessage>
            <button className="pulse-button" type="button" onClick={() => setRetry((n) => n + 1)}>{copy.retry}</button>
          </div>}
          {rows?.length === 0 && <p className="pulse-note">{copy.archiveEmpty}</p>}
          {rows?.length > 0 && (
            <ul className="pulse-grid" aria-label={copy.archivedCharts}>
              {rows.slice(0, 30).map((chart) => (
                <li className="pulse-card plane-card" key={chart.id}>
                  <h3 className="pulse-card__title">{chart.title}</h3>
                  <div className="pulse-actions">
                    <BusyButton className="pulse-button" type="button" aria-label={`${copy.restore} ${chart.title}`}
                      pending={pending !== null}
                      onClick={() => void prepareBusyWrite(busy, "restore", () => () => restore(chart))}>{copy.restore}</BusyButton>
                  </div>
                  {failure?.id === chart.id && <p className="pulse-note pulse-note--alert" role="alert">{t(failure.key)}</p>}
                </li>
              ))}
            </ul>
          )}
          {(cursors.length > 1 || rows?.length > 30) && <div className="pulse-actions">
            {cursors.length > 1 && <BusyButton className="pulse-button" type="button" pending={pending !== null || result === null}
              onClick={() => setCursors((all) => all.slice(0, -1))}>{copy.archiveNewer}</BusyButton>}
            {rows?.length > 30 && <BusyButton className="pulse-button" type="button" pending={pending !== null}
              onClick={() => setCursors((all) => [...all, rows[29]])}>{copy.archiveOlder}</BusyButton>}
          </div>}
        </section>}
      </div>
    </div>
  );
}

// "Your charts": the owner's saved specs, pinned first, each re-read through
// the viewer-authorized server read.
export function PulseSavedCharts({ api, hat, options, startBuilding = false, board = null }) {
  const { lang, t } = useLang();
  const copy = pulseCopy(t);
  const [charts, setCharts] = useState(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(startBuilding ? "new" : null);
  const [heldCreate, setHeldCreate] = useState(null);
  const [notice, setNotice] = useState(null);
  const [removeFailure, setRemoveFailure] = useState(null);
  const [archiveRevision, setArchiveRevision] = useState(0);
  const [archiving, setArchiving] = useState(null);
  const [undoGeneration, setUndoGeneration] = useState(null);
  const archiveLocks = useRef(new Set());
  const undoLocks = useRef(new Set());
  const sequence = useRef(0);
  // Record 8435: a builder's save that answers after the hat or client
  // changed must not reload this list for the earlier one; one from the same
  // list refreshes it, even when another chart's editor is open by then.
  const chartsKey = useMemo(() => ({ api, hat }), [api, hat]);
  const chartsScope = useBusyScope(chartsKey);
  const createAttempt = heldCreate?.generation === chartsScope.generation ? heldCreate.attempt : null;
  const available = (chart) => chart.spec && options.measures.includes(chart.spec.measure) && !chart.figures?.unavailable;
  const canEdit = (chart) => chart.owned && !chart.readOnlySpec && available(chart);
  // A failed list read leaves charts null. That is not the chart going away,
  // so an open editor and its unsaved draft stay until a list that answers
  // shows the chart missing or no longer editable.
  const editLost = editing && editing !== "new" && charts !== null && !charts.some((item) => item.id === editing.id && canEdit(item));

  const clearSelection = board?.setFilter;
  const load = useCallback(async () => {
    clearSelection?.((current) => current?.savedId ? null : current);
    const request = ++sequence.current;
    try {
      const next = await api.list(hat);
      if (request !== sequence.current) return false;
      setCharts(next);
      setFailed(false);
      return true;
    } catch {
      if (request === sequence.current) {
        setCharts(null);
        setFailed(true);
      }
      return false;
    }
  }, [api, hat, clearSelection]);

  useEffect(() => { void load(); }, [load]);

  async function checkAfterTerminal(attempt) {
    const generation = chartsScope.generation;
    const checking = { ...attempt, checking: true };
    setHeldCreate({ generation, attempt: { ...checking, pending: true } });
    const verified = await load();
    if (chartsScope.isCurrent(generation)) {
      setHeldCreate(verified ? null : { generation, attempt: { ...checking, pending: false } });
    }
  }

  async function archive(chart) {
    const { generation, isCurrent } = chartsScope;
    setRemoveFailure(null);
    setArchiving({ id: chart.id, generation });
    try {
      await api.archive(chart.id);
      if (!isCurrent(generation)) return;
      setNotice({ text: copy.removed(chart.title), undo: chart.id });
      setArchiveRevision((n) => n + 1);
      await load();
    } catch (error) {
      if (isCurrent(generation)) setRemoveFailure({ id: chart.id, generation, key: chartRemoveFailureKey(error) });
    } finally {
      if (isCurrent(generation)) setArchiving(null);
    }
  }

  async function undo(archiveNotice) {
    const { generation, isCurrent } = chartsScope;
    setUndoGeneration(generation);
    try {
      await api.restore(archiveNotice.undo, hat);
      if (!isCurrent(generation)) return;
      setNotice((current) => current === archiveNotice ? { text: copy.undone } : current);
      setArchiveRevision((n) => n + 1);
      await load();
    } catch (error) {
      if (isCurrent(generation)) setNotice((current) => current === archiveNotice ? { text: t(chartRestoreFailureKey(error)) } : current);
    } finally {
      if (isCurrent(generation)) setUndoGeneration(null);
    }
  }

  return (
    <section className="pulse-saved" aria-labelledby="pulse-saved-title">
      <div className="pulse-saved__head">
        <div>
          <h2 id="pulse-saved-title" className="pulse-section__title">{copy.yourCharts}</h2>
          <p className="pulse-note">{copy.yourChartsSub}</p>
        </div>
        {(editing === null || editLost) && (
          createAttempt
            ? <BusyButton type="button" className="pulse-button pulse-button--primary" pending={createAttempt.pending}
                onClick={() => createAttempt.checking ? void checkAfterTerminal(createAttempt) : setEditing("new")}>
                {t(createAttempt.checking ? "pulse.refreshCharts" : "pulse.resumeSave")}
              </BusyButton>
            : <button type="button" className="pulse-button pulse-button--primary" onClick={() => setEditing("new")}>+ {copy.build}</button>
        )}
      </div>
      {editing !== null && !editLost && (
        <PulseChartBuilder
          key={`${chartsScope.generation}:${editing === "new" ? "new" : editing.id}`}
          api={api}
          hat={hat}
          options={options}
          chart={editing === "new" ? null : editing}
          createAttempt={editing === "new" ? createAttempt : null}
          onCreateAttempt={chartsScope.guard((attempt) => {
            setHeldCreate(attempt ? { generation: chartsScope.generation, attempt } : null);
          })}
          onCancel={() => {
            setEditing(null);
            if (editing === "new") {
              if (createAttempt?.terminal) void checkAfterTerminal(createAttempt);
              else if (createAttempt?.unconfirmed) void load();
            }
          }}
          onSaved={chartsScope.guard(((shown) => () => {
            setEditing((current) => (current === shown ? null : current));
            setNotice({ text: copy.saved });
            void load();
          })(editing))}
        />
      )}
      {notice && (
        <SpokenMessage className="pulse-note">
          {notice.text}
          {notice.undo && <> <BusyButton type="button" className="pulse-link" pending={undoGeneration === chartsScope.generation}
            onClick={(event) => void prepareBusyWrite(undoLocks, chartsScope.generation, () => () => undo(notice), event)}>{copy.undo}</BusyButton></>}
        </SpokenMessage>
      )}
      {failed && <SpokenMessage className="pulse-note pulse-note--alert">{copy.unavailable}</SpokenMessage>}
      {!failed && charts === null && <p className="pulse-note" role="status">{copy.loading}</p>}
      {charts?.length === 0 && <p className="pulse-note">{copy.noCharts}</p>}
      {charts?.length > 0 && (
        <PulseBoardGrid label={copy.yourCharts} items={charts} section="saved"
          layout={board?.layout} titleOf={(chart) => chart.title}>
          {(chart, tools, placement) => {
            const offered = available(chart);
            const link = offered ? boardLink(board, chart) : null;
            return (
              <li key={chart.id} {...placement} className="pulse-card plane-card">
                <div className="pulse-card__head">
                  <h3 className="pulse-card__title">{chart.pinned ? <span className="pulse-pin"><span aria-hidden="true">★ </span><span className="pulse-sr">{copy.pinned}: </span></span> : null}{chart.title}</h3>
                  {offered && tools}
                  {chart.spec && <p className="pulse-note">{copy.measures[chart.spec.measure]} · {copy.periods[chart.spec.period]} · {copy.scopes[chart.scope]}</p>}
                  {board?.filter && link?.index == null && <p className="pulse-note">{copy.unaffected}</p>}
                </div>
                {offered
                  ? <PulseAnalysis api={api} hat={hat} options={options} figures={chart.figures} spec={chart.spec}
                      goal={chart.goal ?? null}
                      series={api.isPreview === true ? chart.series : null}
                      timeline={api.notes && monthsAvailable(chart) ? {
                        chart, hat, copy, notes: api.notes,
                        identity: JSON.stringify([chartsScope.generation, chart.scope, chart.spec, chart.title]),
                      } : null}
                      title={chart.title} copy={copy} lang={lang} name={`pulse:saved:${chart.id}`} link={link} />
                  : <SpokenMessage className="pulse-note">{copy.chartUnavailable}</SpokenMessage>}
                <div className="pulse-actions">
                  {board?.filter?.savedId === chart.id && (
                    <button type="button" className="pulse-button" onClick={() => board.setFilter(null)}>{t("pulse.clearFilter")}</button>
                  )}
                  {offered && archiving?.id !== chart.id && <PulseDownloads chart={chart} api={api} hat={hat} options={options} copy={copy} />}
                  {chart.owned && chart.readOnlySpec && <p className="pulse-note">{t("pulse.newerSettings")}</p>}
                  {canEdit(chart) && <button type="button" className="pulse-button" aria-label={`${copy.edit} ${chart.title}`} onClick={() => setEditing(chart)}>{copy.edit}</button>}
                  {chart.owned && <BusyButton type="button" className="pulse-button pulse-button--destructive" aria-label={`${copy.remove} ${chart.title}`}
                    pending={archiving?.generation === chartsScope.generation}
                    onClick={() => void prepareBusyWrite(archiveLocks, chartsScope.generation, () => () => archive(chart))}>{copy.remove}</BusyButton>}
                </div>
                {removeFailure?.generation === chartsScope.generation && removeFailure.id === chart.id && (
                  <p className="pulse-note pulse-note--alert" role="alert">{t(removeFailure.key)}</p>
                )}
              </li>
            );
          }}
        </PulseBoardGrid>
      )}
      <PulseChartArchive key={chartsScope.generation} api={api} hat={hat} revision={archiveRevision}
        onRestored={chartsScope.guard(() => { setNotice({ text: copy.undone }); setArchiveRevision((n) => n + 1); void load(); })} />
    </section>
  );
}

// The analytics desk's chart view: the same builder and saved charts, so the
// website and the phone share one set of specs.
export function PulseChartStudio({ api, hat, onOpenPulse = null }) {
  const { t } = useLang();
  const copy = pulseCopy(t);
  const [options, setOptions] = useState(null);
  const [failed, setFailed] = useState(false);
  // Pulse is read only for a Regional rep, as in the Explorer:
  // no chart builder and no save controls, only the plain read-only line.
  const readOnly = pulseHatReadOnly(hat);
  useEffect(() => {
    if (readOnly) return undefined;
    let current = true;
    api.options(hat).then((next) => { if (current) setOptions(next); }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [api, hat, readOnly]);
  if (readOnly) return (
    <div className="pulse-studio">
      {onOpenPulse && (
        <p className="pulse-note">
          <button type="button" className="pulse-link" onClick={onOpenPulse}>{copy.studioLink}</button> · {copy.studioLinkSub}
        </p>
      )}
      <p className="pulse-note">{t("pulse.regionReadOnly")}</p>
    </div>
  );
  return (
    <div className="pulse-studio">
      {onOpenPulse && (
        <p className="pulse-note">
          <button type="button" className="pulse-link" onClick={onOpenPulse}>{copy.studioLink}</button> · {copy.studioLinkSub}
        </p>
      )}
      {failed && <SpokenMessage className="pulse-note pulse-note--alert">{copy.pageUnavailable}</SpokenMessage>}
      {!failed && !options && <p className="pulse-note" role="status">{copy.loading}</p>}
      {options && <PulseSavedCharts api={api} hat={hat} options={options} />}
    </div>
  );
}
