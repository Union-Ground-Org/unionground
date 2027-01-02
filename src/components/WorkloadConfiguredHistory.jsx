import { BusyButton } from "./BusyControls.jsx";
import { useMemo, useState } from "react";
import { useLeaveForms } from "../lib/keptDrafts.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { localeFor } from "../lib/i18n.js";
import { configuredWorkloadCsv, defaultWorkloadDefinition, workloadFieldLabel, workloadPersonalSummary, workloadEntryPeriod, workloadStatusText, workloadUnitText, workloadValueText } from "../lib/workloadConfiguration.js";
import { useWorkloadEntrySend, WorkloadConfiguredEntry, workloadEntryChanged } from "./WorkloadConfiguredEntry.jsx";
import SpokenMessage from "./SpokenMessage.jsx";

// Legacy entries have no version: show their original fixed field meanings.
export function withWorkloadHistoryDefinition(entry) {
  if (entry.configurationSnapshot?.definition) return entry;
  return { ...entry, configurationSnapshot: { version: 0, definition: defaultWorkloadDefinition() }, status: "logged", values: { ...entry.counts, ...(entry.workedOn ? { workedOn: entry.workedOn } : {}), ...(entry.hoursWorked != null ? { hoursWorked: entry.hoursWorked } : {}), ...(entry.note ? { note: entry.note } : {}) } };
}

export function WorkloadConfiguredHistory({ entries, onSave, unitContext = null, requireUnitContext = false }) {
  const { t, lang } = useLang();
  const locale = localeFor(lang);
  const summaryNumber = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }), [locale]);
  const entryNumber = useMemo(() => new Intl.NumberFormat(locale, { maximumSignificantDigits: 21, useGrouping: false }), [locale]);
  const [status, setStatus] = useState("");
  const [period, setPeriod] = useState("");
  const [fieldKey, setFieldKey] = useState("");
  // The one entry being edited: what it held when the edit began, and the words
  // now. Another tab or a menu press keeps them; Cancel and Edit on another
  // entry ask first.
  const [edit, setEdit] = useState(null);
  const leaveForms = useLeaveForms();
  const editSend = useWorkloadEntrySend("workload.edit", {
    read: () => (edit && workloadEntryChanged(edit.definition, edit.draft, edit.start) ? edit : null),
    restore: setEdit,
    label: (kept) => t("workload.config.leaveEdit", { date: kept.date }),
    reset: () => setEdit(null),
    same: (a, b) => a.id === b.id && JSON.stringify(a.draft) === JSON.stringify(b.draft),
    saved: () => setEdit(null),
  });
  const startEdit = (entry) => {
    const start = { values: entry.values, status: entry.status };
    leaveForms("workload.edit", () => { editSend.setMessage(null); setEdit({ id: entry.id, date: entry.dateLabel ?? "", definition: entry.configurationSnapshot.definition, start, draft: start }); });
  };
  const changeEdit = (next) => setEdit((now) => now && { ...now, draft: typeof next === "function" ? next(now.draft) : next });
  const rows = entries.map(withWorkloadHistoryDefinition);
  const statuses = [...new Set(rows.map((e) => e.status))];
  const periods = [...new Set(rows.map((e) => workloadEntryPeriod(e)).filter(Boolean))];
  const fields = [...new Map(rows.flatMap((e) => e.configurationSnapshot.definition.fields.map((f) => [f.key, f]))).values()];
  const filtered = rows.filter((e) => (!status || e.status === status)
    && (!period || workloadEntryPeriod(e) === period)
    && (!fieldKey || Object.hasOwn(e.values || {}, fieldKey)));
  const summary = workloadPersonalSummary(filtered);
  const editConfiguration = (entry) => {
    const original = entry.configurationSnapshot;
    if (!unitContext?.effective?.configuration) {
      // No unit context (per-unit settings held, or a chapter without units):
      // the edit goes through the ordinary save, whatever unit the row names.
      const { unitId: _unitId, ...ordinary } = original;
      return ordinary;
    }
    const current = unitContext.effective.configuration;
    // The chosen unit supplies context for an old unbound row, never its
    // original fields, values or version. A bound row keeps its own unit:
    // the snapshot's, else the one its settings_scope was stamped with when an
    // older snapshot was first edited (ledger 231).
    const boundUnitId = Object.hasOwn(original, "unitId") ? original.unitId : entry.unitPinned ? entry.unitId ?? null : undefined;
    if (boundUnitId === null) {
      // Bound to the chapter itself (ledger 238): the unit save reads a null
      // unit as the member's current unit and the row's stamp then refuses
      // it ("work belongs to another unit"), so the edit keeps the chapter
      // binding through the ordinary save, which leaves the stamp as it is.
      const { unitId: _unitId, ...ordinary } = original;
      return ordinary;
    }
    return { ...original, actorId: unitContext.actorId, chapterId: unitContext.chapterId,
      organizationId: original.organizationId || current.organizationId,
      unitId: boundUnitId === undefined ? unitContext.unitId : boundUnitId,
      settingsRevision: original.settingsRevision || current.settingsRevision };
  };
  function download() {
    const url = URL.createObjectURL(new Blob([configuredWorkloadCsv(filtered)], { type: "text/csv;charset=utf-8;" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "workload-log.csv";
    document.body.appendChild(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(url);
  }
  return <section className="mwl-body xus-form">
    <h2 className="mwl-cardtitle">{t("workload.config.personalReport")}</h2>
    <div className="workload-configured-fields">
      <label className="xus-field"><span>{t("workload.config.status")}</span><select className="xus-input" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("workload.config.all")}</option>{statuses.map((s) => <option key={s} value={s}>{workloadStatusText(s, lang)}</option>)}</select></label>
      <label className="xus-field"><span>{t("workload.config.period")}</span><select className="xus-input" value={period} onChange={(e) => setPeriod(e.target.value)}><option value="">{t("workload.config.all")}</option>{periods.map((p) => <option key={p}>{p}</option>)}</select></label>
      <label className="xus-field"><span>{t("workload.config.field")}</span><select className="xus-input" value={fieldKey} onChange={(e) => setFieldKey(e.target.value)}><option value="">{t("workload.config.all")}</option>{fields.map((f) => <option value={f.key} key={f.key}>{workloadFieldLabel(f, lang)}</option>)}</select></label>
    </div>
    <p className="xus-note">{t("workload.config.summaryRule")}</p>
    <ul>{summary.map((s) => <li key={s.key}>{s.unitName ? `${s.unitName} · ` : ""}{s.period} · {t("workload.config.version", { version: s.version })} · {workloadFieldLabel(s.field, lang)}: {summaryNumber.format(s.value)} {workloadUnitText(s.field, lang)}</li>)}</ul>
    <BusyButton className="mwl-btn mwl-btn--ghost" type="button" disabledReason={t(entries.length ? "workload.noMatches" : "workload.histEmpty")} disabled={!filtered.length} onClick={download}>{t("workload.downloadCsv")}</BusyButton>
    <div className="mwl-histlist">{filtered.map((entry) => <article className="mwl-card mwl-histrow" key={entry.id}>
      <strong>{entry.dateLabel} · {workloadStatusText(entry.status, lang)} · {t("workload.config.version", { version: entry.configurationSnapshot.version })}</strong>
      <dl>{entry.configurationSnapshot.definition.fields.filter((f) => Object.hasOwn(entry.values || {}, f.key)).map((f) => {
        const value = entry.values[f.key];
        const displayValue = f.type === "number" && typeof value === "number" ? entryNumber.format(value) : workloadValueText(f, value, lang);
        return <div key={f.key}><dt>{workloadFieldLabel(f, lang)}{f.unit ? ` (${workloadUnitText(f, lang)})` : ""}</dt><dd>{displayValue}</dd></div>;
      })}</dl>
      {entry.meta && entry.configurationSnapshot.version === 0 && <span>{entry.meta}</span>}
      {entry.receipt && <span className="mwl-histreceipt">{t("workload.histReceipt", { code: entry.receipt })}</span>}
      {(entry.unitName || entry.configurationSnapshot?.unitName) && <span>{entry.unitName || entry.configurationSnapshot?.unitName}</span>}
      {onSave && entry.configurationSnapshot.organizationId && <BusyButton className="mwl-btn mwl-btn--ghost" type="button" pending={editSend.waiting} disabledReason={t("workload.unitNeeded")} disabled={requireUnitContext && !unitContext?.effective} onClick={() => startEdit(entry)}>{t("workload.config.edit")}</BusyButton>}
      {edit?.id === entry.id && !editSend.waiting && (!requireUnitContext || unitContext?.effective)
        && workloadEntryChanged(edit.definition, entry, edit.start) && <SpokenMessage className="xus-note">{t("workload.config.editStale")}</SpokenMessage>}
      {edit?.id === entry.id && (!requireUnitContext || unitContext?.effective) && <WorkloadConfiguredEntry key={`${entry.id}:${unitContext?.unitId}`} configuration={editConfiguration(entry)} entry={entry} draft={edit.draft} onDraftChange={changeEdit} sending={{ ...editSend, send: (_words, write) => editSend.send(edit, write) }}
        onCancel={() => leaveForms("workload.edit", () => setEdit(null))} onSave={onSave} />}
    </article>)}</div>
  </section>;
}
