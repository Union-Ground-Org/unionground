import { useRef } from "react";
import { BusyButton, BusyInput, BusySelect, BusyTextarea } from "../../components/BusyControls.jsx";
import { useAccessEnd } from "../../lib/accessEnd.js";
import { useKeptAgain, useKeptForm } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { formatCalendarDay, formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { zonePlaceLabel } from "../../lib/groupTimeZones.js";
import { useStewardAway } from "./useStewardAway.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

export function StewardAway({ client, chapter, zone, staff = false }) {
  const { t, lang } = useLang();
  const text = (name, values) => t(`steward.away.${name}`, values);
  const moment = value => formatGroupMoment(value, lang, zone);
  // Only staff write here, so only their panel has words to end.
  const closeRef = useRef(() => {});
  const access = useAccessEnd(`away:${chapter}`, ["steward.away"], () => closeRef.current(), () => load());
  const { hidden, draft, setDraft, desk, busy: writing, error, readError, saved, save, load, retry, close } = useStewardAway(() => client, chapter, zone, staff, staff ? access : null);
  closeRef.current = staff ? close : () => {};
  const same = value => JSON.stringify(value) === JSON.stringify(draft);
  const kept = useKeptForm(staff ? "steward.away" : null, {
    read: () => Object.values(draft).some(Boolean) ? draft : null,
    restore: setDraft,
    label: () => t("steward.leave.away"),
    reset: () => setDraft({ start: "", end: "", note: "", cover: "" }),
  });
  useKeptAgain("steward.away", load);
  const busy = writing || kept.saving;
  // "Try again" repeats the last press: the request with its words, or an answer.
  const requested = useRef(false);
  const send = async work => { if (await kept.save(work)) kept.forget(same); };
  const request = () => { requested.current = true; return send(() => save("request")); };
  const field = name => ({
    name, value: draft[name], pending: busy,
    onChange: event => setDraft({ ...draft, [name]: event.target.value }),
  });
  const action = (name, id) => <BusyButton type="button" className="cwk-btn cwk-btn--soft"
    pending={busy} onClick={() => { requested.current = false; void save(name, id); }}>{text(name)}</BusyButton>;
  if (hidden || (!staff && !error && !desk?.periods.length)) return null;
  return <section className="cwk-panel">
    <h3 className="cwk-panel__title">{text("title")}</h3>
    {desk?.periods.map(row => staff ? <div key={row.id} className="cwk-case-note">
      <strong>{row.status === "unavailable" ? text("unavailable") : <>{text("party", row)} · {text(row.active ? "active" : row.status)}</>}</strong>
      <p>{moment(row.start)} – {moment(row.end)}</p>
      {row.note && <p>{row.note}</p>}
      {row.mine || row.status === "unavailable" ? action("cancel", row.id) : row.status === "pending" && <>
        {action("accept", row.id)} {action("decline", row.id)}
      </>}
    </div> : <p key={row.steward + row.end}>{text("who", { ...row, end: moment(row.end) })}</p>)}
    {staff && desk && <>
      {desk.dates.length > 0 && <>
        <h4>{text("dates")}</h4>
        <p>{text("dateHelp")}</p>
        <ul>{desk.dates.map((day, index) => <li key={day + index}>{formatCalendarDay(day, lang)}</li>)}</ul>
      </>}
      <p>{text("help")}</p>
      {desk.candidates.length ? <form className="stack-form" onSubmit={event => {
        event.preventDefault();
        void request();
      }}>
        <label>{text("cover")}<BusySelect {...field("cover")}>
          <option value="">—</option>
          {desk.candidates.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </BusySelect></label>
        {["start", "end"].map(name => <label key={name}>{text(name)} · {zonePlaceLabel(zone, lang)}
          <BusyInput type="datetime-local" {...field(name)} />
        </label>)}
        <label>{text("note")}<BusyTextarea {...field("note")} data-unsaved={draft.note !== ""} /></label>
        <BusyButton type="submit" className="cwk-btn cwk-btn--soft" pending={busy}>{text("request")}</BusyButton>
      </form> : <p>{text("none")}</p>}
    </>}
    {saved && <SpokenMessage>{text("saved")}</SpokenMessage>}
    {error && <p role="alert">{text(error)}</p>}
    {error === "save" && retry && <BusyButton type="button" pending={busy} onClick={() => void (requested.current ? send(retry) : retry())}>{text("retry")}</BusyButton>}
    <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy}
      onClick={() => void load()}>{text(readError ? "retry" : "refresh")}</BusyButton>
  </section>;
}
