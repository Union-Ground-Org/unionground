import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Button } from "../../components/Button.jsx";
import { useKeptForm } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { PROBLEM_CATEGORIES, PROBLEM_DESCRIPTION_MAX, createProblemForm, reportClient } from "../../lib/problemReports.js";
import { loadBundledLegalReleaseFiles } from "../../lib/legalReleaseLoader.js";
import { sessionIDFromAccessToken } from "../../lib/exactSessionStorage.js";
import { buildVersion, troubleshootingTrail } from "../../lib/troubleshootingCapture.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const ReportClient = createContext(null);

export function ProblemReportProvider({ writer, lineage, capture, scope, organization, children }) {
  const value = useMemo(() => writer && lineage ? {
    scope, organization, files: loadBundledLegalReleaseFiles,
    client: reportClient(writer.session, lineage, sessionIDFromAccessToken, (current) => capture(current, { boundedTransport: true })),
  } : null, [writer, lineage, capture, scope, organization]);
  return <ReportClient.Provider value={value}>{children}</ReportClient.Provider>;
}

export function ReportProblem({ page }) {
  const port = useContext(ReportClient);
  return port && page ? <ReportForm key={port.scope} port={port} page={page} /> : null;
}

const CATEGORY_KEYS = { "not-loading": "notLoading", "not-saving": "notSaving", "looks-wrong": "looksWrong", other: "other" };

function ReportForm({ port, page }) {
  const { t } = useLang();
  const [form, setForm] = useState(() => createProblemForm(port));
  const { open, available, busy: sending, category, description, includeSteps, number, blocked, reason } =
    useSyncExternalStore(form.subscribe, form.snapshot, form.snapshot);
  // A menu press keeps a report that was started, for the page it is about. The
  // form itself comes back with it: a report whose answer never came is then
  // sent again under its own receipt key, and cannot be recorded twice.
  const { leave } = useKeptForm(`problem-report:${page}`, {
    read: () => {
      const now = form.snapshot();
      return now.open && (now.description.trim() || now.category !== "not-loading" || !now.includeSteps)
        ? { category: now.category, description: now.description, includeSteps: now.includeSteps, form } : null;
    },
    restore: (kept) => setForm(kept.form),
    label: () => t("problemReport.leave"),
    reset: () => setForm(createProblemForm(port)),
  });
  useLayoutEffect(() => form.connect(), [form]);
  useEffect(() => {
    void form.refresh();
    window.addEventListener("online", form.refresh);
    window.addEventListener("focus", form.refresh);
    return () => {
      window.removeEventListener("online", form.refresh);
      window.removeEventListener("focus", form.refresh);
    };
  }, [form]);
  const id = useId();
  const base = "problemReport";

  if (!open) {
    if (!available && !number) return null;
    return <div className="page-explainer__report-row">
      {available && <Button variant="secondary" data-ug-action="report-problem-open" onClick={form.open}>
        {t(`${base}.open`)}
      </Button>}
      {number && <SpokenMessage className="page-explainer__report-note">{t(`${base}.sent`, { number })}</SpokenMessage>}
    </div>;
  }

  function send(event) {
    event.preventDefault();
    void form.send({ page, trail: troubleshootingTrail, platform: "web", version: buildVersion() });
  }

  const failure = reason === "uncertain" && blocked
    ? `${t(`${base}.errors.uncertain`)} ${t(`${base}.errors.${blocked}`)}`
    : (reason || blocked) && t(`${base}.errors.${reason || blocked}`);
  return <form className="page-explainer__report" data-ug-action="report-problem" onSubmit={send} aria-describedby={`${id}-limit`}>
    <p className="page-explainer__report-note">{t(`${base}.intro`)}</p>
    <fieldset disabled={sending} className="page-explainer__report-choices">
      <legend>{t(`${base}.category`)}</legend>
      {PROBLEM_CATEGORIES.map((value) => <label key={value} className="page-explainer__report-choice">
        <input type="radio" name={`${id}-category`} value={value} checked={category === value} onChange={() => form.change({ category: value })} />
        <span>{t(`${base}.categories.${CATEGORY_KEYS[value]}`)}</span>
      </label>)}
    </fieldset>
    <label className="page-explainer__report-field" htmlFor={`${id}-description`}>{t(`${base}.description`, { max: PROBLEM_DESCRIPTION_MAX })}</label>
    <textarea disabled={sending} id={`${id}-description`} className="page-explainer__report-text" rows={3} maxLength={PROBLEM_DESCRIPTION_MAX}
      value={description} onChange={(event) => form.change({ description: event.target.value })} aria-describedby={`${id}-count`} />
    <p id={`${id}-count`} className="page-explainer__report-note">{t(`${base}.count`, { count: description.length, max: PROBLEM_DESCRIPTION_MAX })}</p>
    <label className="page-explainer__report-choice">
      <input disabled={sending} type="checkbox" checked={includeSteps} onChange={(event) => form.change({ includeSteps: event.target.checked })} />
      <span>{t(`${base}.includeSteps`)}</span>
    </label>
    <p id={`${id}-limit`} className="page-explainer__report-note">{t(`${base}.limit`)}</p>
    <div className="page-explainer__report-actions">
      <Button type="submit" pending={sending}>{t(sending ? `${base}.sending` : `${base}.send`)}</Button>
      <Button variant="secondary" pending={sending} onClick={() => leave(form.cancel)}>{t(`${base}.cancel`)}</Button>
    </div>
    {failure && <p className="page-explainer__report-error" role="alert">{failure}</p>}
  </form>;
}
