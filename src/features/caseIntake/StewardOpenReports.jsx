import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { rpcErrorKeyStrict } from "../../lib/rpcErrorText.js";
import { OPEN_REPORTS_LIMIT, isConfirmedIntakeRefusal } from "./api.js";
import "../../lib/i18n/features/caseIntakeStrings.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const CATEGORY_KEYS = new Map(["workplace_issue", "safety", "question", "app_feedback", "other"].map((key) => [key, `hub.category.${key}`]));

// Why the database kept a report open, by the exact sentence it refuses with.
const REFUSAL_KEYS = new Map([
  ["intake report unavailable", "caseIntake.reports.refusedUnavailable"],
  ["intake report already converted to another target", "caseIntake.reports.refusedConverted"],
  ["closed intake reports cannot be converted", "caseIntake.reports.refusedClosed"],
]);

function failureKey(error) {
  const refusal = REFUSAL_KEYS.get(String(error?.message ?? "").replace(/^Convert report: /u, ""));
  if (refusal) return refusal;
  if (!isConfirmedIntakeRefusal(error)) return "caseIntake.reports.unconfirmed";
  return rpcErrorKeyStrict(error, "caseIntake.reports.refused");
}

// The open reports of the members this Steward covers, and the step that turns
// one into a case. The list is the database's: a database without it,
// or one that lets this person read no reports, shows nothing here. A report
// leaves the list only when the database confirms its case or a read says so,
// and asking again for one that is a case already answers with that case.
export function StewardOpenReports({ api, chapterId = api?.caseIntakeScope?.chapterId, timeZone, isScopeCurrent = () => true, onNotice = () => {}, onChanged = () => {} }) {
  const { t, lang } = useLang();
  const heading = useId();
  const [list, setList] = useState({ state: "loading", rows: [], more: false });
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState(null);
  const lock = useRef(new Set());
  const generation = useRef(0);
  const titleRef = useRef(null);
  const listReports = api?.listOpenReports;
  const convertReport = api?.convertReport;
  const enabled = Boolean(listReports && convertReport && chapterId);

  const load = useCallback(async () => {
    if (!enabled) return;
    const ticket = ++generation.current;
    try {
      const next = await withLoadDeadline(() => listReports(chapterId));
      if (ticket === generation.current) setList(next);
    } catch {
      // A list already on screen stays; the failure is said above it.
      if (ticket === generation.current) setList((current) => ({ ...current, state: "error" }));
    }
  }, [enabled, listReports, chapterId]);
  useEffect(() => {
    void load();
    return () => { generation.current += 1; };
  }, [load]);

  if (!enabled || list.state === "unavailable" || (list.state === "loading" && !list.rows.length)) return null;

  const convert = (row) => runBusyWrite(lock, "convert", async (unlock) => {
    if (!isScopeCurrent()) { unlock(); return; }
    setBusy(row.id);
    setProblem(null);
    try {
      await convertReport({ reportId: row.id, chapterId });
      if (!isScopeCurrent()) return;
      // The row takes its focused button with it.
      titleRef.current?.focus();
      setList((current) => ({ ...current, rows: current.rows.filter((report) => report.id !== row.id) }));
      onNotice(t("hub.intake.converted.case"));
      onChanged();
    } catch (error) {
      if (!isScopeCurrent()) return;
      setProblem({ title: row.title, key: failureKey(error) });
    } finally {
      if (isScopeCurrent()) await load();
      setBusy("");
      unlock();
    }
  });

  return <section className="cwk-panel" aria-labelledby={heading}>
    <div className="cwk-panel__head">
      <div className="cwk-panel__heading">
        <span className="cwk-panel__title" id={heading} ref={titleRef} tabIndex={-1}>{t("caseIntake.reports.title")}</span>
        {list.state === "ready" && <span className="cwk-count">{list.more ? `${list.rows.length}+` : list.rows.length}</span>}
      </div>
      <p className="cwk-panel__note">{t("caseIntake.reports.note")}</p>
    </div>
    {problem && <div className="cwk-empty"><p className="case-files__error" role="alert">{t("caseIntake.reports.problem", { title: problem.title, reason: t(problem.key) })}</p></div>}
    {list.state === "error" && <SpokenMessage className="cwk-empty">
      {t("caseIntake.reports.failed")}{" "}
      <button className="cwk-btn cwk-btn--ghost" type="button" onClick={() => void load()}>{t("caseIntake.retry")}</button>
    </SpokenMessage>}
    {list.state === "ready" && list.rows.length === 0 && <p className="cwk-empty">{t("caseIntake.reports.empty")}</p>}
    {list.more && <SpokenMessage className="cwk-empty">{t("caseIntake.reports.more", { limit: OPEN_REPORTS_LIMIT })}</SpokenMessage>}
    {list.rows.length > 0 && <ul className="detail-record__list">
      {list.rows.map((row) => <li key={row.id}>
        <p><strong>{row.title}</strong><br />
          <small>{[
            CATEGORY_KEYS.has(row.category) && t(CATEGORY_KEYS.get(row.category)),
            t(`hub.intake.status.${row.status}`),
            formatGroupMoment(row.createdAt, lang, timeZone),
          ].filter(Boolean).join(" · ")}</small>
        </p>
        <BusyButton className="cwk-btn cwk-btn--soft" type="button" pending={Boolean(busy)} aria-label={t("caseIntake.reports.convertLabel", { title: row.title })} onClick={() => void convert(row)}>
          {busy === row.id ? t("hub.intake.converting") : t("hub.intake.toCase")}
        </BusyButton>
      </li>)}
    </ul>}
  </section>;
}
