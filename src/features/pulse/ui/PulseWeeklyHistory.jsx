import { useEffect, useId, useState } from "react";
import { useLang } from "../../../lib/LanguageContext.jsx";
import { formatCalendarDay } from "../../../lib/i18n/zonedDates.js";
import { BusyButton } from "../../../components/BusyControls.jsx";
import { useGroupTimeZones } from "../../../lib/groupTimeZones.js";
import SpokenMessage from "../../../components/SpokenMessage.jsx";

const STEP = 12;
const MAX_WEEKS = 53;

function historyWindow(data) {
  if (data?.locked === true) return { rows: [], canLoadOlder: false, locked: true };
  if (data?.locked !== false || !Array.isArray(data.weeks) || !Array.isArray(data.series)) {
    throw new Error("Weekly history could not be verified.");
  }
  const meetings = data.series.find((series) => series?.level === "chapter" && series.measure === "meeting_checkins");
  if (!meetings) return { rows: [], canLoadOlder: false, locked: false };
  if (!Array.isArray(meetings.points)) throw new Error("Weekly history could not be verified.");
  const canLoadOlder = typeof data.canLoadOlder === "boolean" ? data.canLoadOlder
    : typeof data.since === "string" && typeof data.weeks[0] === "string" && data.since < data.weeks[0];
  return { rows: meetings.points, canLoadOlder, locked: false };
}

export function PulseWeeklyHistory({ read, hat }) {
  const { lang, t } = useLang();
  // The weeks follow the organization's reports, whose clock the answer does not
  // name, so once group clocks are released the note names none.
  const zones = useGroupTimeZones()?.zones;
  const title = useId();
  const [weeks, setWeeks] = useState(STEP);
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState(null);
  const current = result?.read === read && result?.hat === hat ? result : null;
  const busy = !current || current.weeks !== weeks || current.attempt !== attempt;
  const rows = busy ? [] : current.rows;
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => read(hat, weeks)).then(historyWindow).then((data) => {
      if (active) setResult({ ...data, read, hat, weeks, attempt });
    }).catch(() => {
      if (active) setResult({ rows: [], failed: true, read, hat, weeks, attempt });
    });
    return () => { active = false; };
  }, [read, hat, weeks, attempt]);
  return (
    <section className="pulse-detail plane-card" aria-labelledby={title} aria-busy={busy}>
      <h2 className="pulse-section__title" id={title}>{t("pulse.history.title")}</h2>
      {busy && <p className="pulse-note" role="status">{t("pulse.cardLoading")}</p>}
      {!busy && current.failed && <SpokenMessage className="pulse-note">{t("pulse.history.failed")} <button type="button" className="pulse-link" onClick={() => retry((value) => value + 1)}>{t("pulse.retry")}</button></SpokenMessage>}
      {!busy && current.locked && <p className="pulse-note">{t("pulse.locked")}</p>}
      {!busy && !current.failed && !current.locked && !rows.length && <p className="pulse-note">{t("pulse.empty")}</p>}
      {rows.length > 0 && (
        <table className="pulse-table" aria-labelledby={title}>
          <thead><tr><th scope="col">{t("pulse.history.week")}</th><th scope="col">{t("pulse.valueHeader")}</th></tr></thead>
          <tbody>{rows.map((row) => {
            const label = formatCalendarDay(row?.week, lang);
            if (!label) return null;
            const value = row.withheld ? t("pulse.history.withheld") : row.pending ? t("pulse.history.pending")
              : row.recorded === true && Number.isSafeInteger(row.value) && row.value >= 0 ? row.value : "—";
            return <tr key={row.week}><th scope="row">{label}</th><td>{value}</td></tr>;
          })}</tbody>
        </table>
      )}
      {/* Say what the weekly figure counts and that a finished week
          is frozen, as the phone does. */}
      {rows.length > 0 && <p className="pulse-note">{t(zones?.released ? "pulse.history.countedFrom.group" : "pulse.history.countedFrom")}</p>}
      {current?.canLoadOlder && <BusyButton type="button" className="pulse-button" pending={busy}
        onClick={() => setWeeks((count) => Math.min(count + STEP, MAX_WEEKS))}>{t("pulse.history.loadOlder")}</BusyButton>}
    </section>
  );
}
