import { useEffect, useRef, useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { formatCalendarDay } from "../lib/i18n/zonedDates.js";
import { zonePlaceLabel } from "../lib/groupTimeZoneModel.js";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { runBusyWrite } from "../lib/busyWrite.js";
import { isMissingRpcError } from "../features/unionCatalog/catalogSearch.js";
import { BusyButton, BusyInput, BusySelect } from "./BusyControls.jsx";
import { ConfirmActionDialog } from "./ConfirmActionDialog.jsx";
import SpokenMessage from "./SpokenMessage.jsx";

const refusal = {
  "officer-changed": "changed", "other-member": "other", "already-held": "held",
  "invalid-dates": "dates", overlap: "overlap",
};

export function ActingOfficers({ api, chapterId, manage = false, member, selfId, blocked = false }) {
  const { t, lang } = useLang();
  const [data, setData] = useState(null);
  const [answered, setAnswered] = useState(false);
  const [revision, refresh] = useState(0);
  const [choice, choose] = useState("");
  const [from, start] = useState("");
  const [through, finish] = useState("");
  const [confirm, review] = useState(null);
  const [message, notify] = useState("");
  const [failedEnd, setFailedEnd] = useState(null);
  const [busy, pending] = useState(false);
  const lock = useRef(new Set());
  const day = value => formatCalendarDay(value, lang) || value;
  const read = () => refresh(value => value + 1);
  useEffect(() => {
    if (!chapterId || !api?.actingOfficers) return;
    window.addEventListener("focus", read);
    let live = true;
    let timer;
    setData(null);
    withLoadDeadline(() => api.actingOfficers(chapterId, manage)).then(result => {
      if (!live) return;
      if (result?.chapterId !== chapterId || !Array.isArray(result.terms) || !Array.isArray(result.officers)) throw new Error();
      setData(result);
      setAnswered(true);
      const next = Math.min(...result.terms.map(term => Date.parse(term.until)));
      if (Number.isFinite(next)) timer = setTimeout(read, Math.min(2147483647, Math.max(1000, next - Date.now())));
    }).catch(error => {
      if (!live) return;
      setData({ error: error?.code === "42501" ? "denied" : isMissingRpcError(error) ? "unavailable" : "load" });
    });
    return () => { live = false; clearTimeout(timer); window.removeEventListener("focus", read); };
  }, [api, chapterId, manage, revision]);

  // Nothing shows until the list has answered once, so a database without this
  // function yet shows no card. A first read that failed otherwise says so.
  if (!answered && (!data || data.error === "unavailable")) return null;
  if (!api?.actingOfficers || !chapterId || (!manage && !data?.error && !data?.terms?.length)) return null;
  const label = key => t(`acting.${key}`);
  const keyFor = row => [row.id, row.role, row.version].join(":");
  const officer = data?.officers?.find(row => keyFor(row) === choice);
  // The clock by its place ("New York — Eastern Time"), never the stored region name.
  const place = zone => zonePlaceLabel(zone, lang);
  const describe = row => [row.name, label(row.role), row.scope, place(row.zone)].filter(Boolean).join(" · ");
  const ambiguous = officer && data.officers.filter(row => describe(row) === describe(officer)).length > 1;
  const reason = !member || member.userId === selfId || officer?.id === member.userId ? "other"
    : !officer ? "choose" : ambiguous ? "same"
      : !from || from < officer.today || through < from ? "dates" : null;
  const effect = label(officer?.role === "vp" ? "effect" : "info");
  function save() {
    const ending = confirm.id;
    review(null);
    if (busy || blocked || (!ending && reason)) return;
    return runBusyWrite(lock, "acting", async () => {
      pending(true);
      notify("");
      setFailedEnd(null);
      try {
        const result = await withLoadDeadline(() => ending ? api.endActingOfficer(chapterId, ending)
          : api.nameActingOfficer({ p_chapter_id: chapterId, p_officer_id: officer.id, p_user_id: member.userId,
            p_role: officer.role, p_version: officer.version, p_start: from, p_through: through }));
        if (!result?.id || (ending && ending !== result.id)) throw new Error();
        if (!ending) { choose(""); start(""); finish(""); }
        notify("success");
        read();
      } catch (error) {
        setFailedEnd(ending);
        notify(error?.code === "42501" ? "denied" : refusal[error?.hint] || "failed");
      } finally { pending(false); }
    });
  }

  const waiting = busy || blocked;
  return <section className={manage ? "xus-cardbody xus-form" : "chapter-leadership__access"}>
    <h3>{label("title")}</h3>
    {!data && <p role="status">{label("loading")}</p>}
    {data?.error && <p role="alert">{label(data.error)}</p>}
    {message && <SpokenMessage urgent={message !== "success"}>{label(message)}</SpokenMessage>}
    {data?.terms?.map((term, index) => <div key={term.id ?? index}>
      <p>{label(term.active ? "acting" : "planned")} · {label(term.role)} · {term.name}
        {term.officer && <> · {label("cover")} {term.officer}</>} · {day(term.from)} – {day(term.through)} ({place(term.zone)})</p>
      {manage && <BusyButton type="button" className="xus-btn" pending={waiting} onClick={() => review(term)}>
        {label(failedEnd === term.id ? "retry" : term.active ? "end" : "cancel")} · {term.name} · {label(term.role)} · {day(term.from)}
      </BusyButton>}
    </div>)}
    {manage && data?.officers && (!data.officers.length ? <p>{label("none")}</p> : <>
      <label className="xus-field">{label("choose")}
        <BusySelect className="xus-input" value={officer ? choice : ""} pending={waiting} onChange={e => { choose(e.target.value); notify(""); }}>
          <option value="">{label("choose")}</option>
          {data.officers.map(row => <option key={keyFor(row)} value={keyFor(row)}>{describe(row)}</option>)}
        </BusySelect>
      </label>
      {officer && <>
        <p>{effect}</p>
        <label className="xus-field">{label("start")} · {place(officer.zone)}
          <BusyInput className="xus-input" type="date" min={officer.today} value={from} pending={waiting} onChange={e => start(e.target.value)} />
        </label>
        <label className="xus-field">{label("through")} · {place(officer.zone)}
          <BusyInput className="xus-input" type="date" min={from || officer.today} value={through} pending={waiting} onChange={e => finish(e.target.value)} />
        </label>
      </>}
      <BusyButton type="button" className="xus-btn" pending={waiting} disabled={!!reason} disabledReason={reason && label(reason)}
        onClick={() => review({})}>{label(message && !failedEnd && message !== "success" ? "retry" : "save")}</BusyButton>
    </>)}
    {data && (manage || data.error) && <BusyButton type="button" className="xus-btn" pending={waiting} onClick={read}>
      {label(data.error ? "retry" : "refresh")}
    </BusyButton>}
    {confirm && (confirm.id || officer) && <ConfirmActionDialog
      title={label(confirm.id ? (confirm.active ? "end" : "cancel") : "confirm")}
      affected={confirm.name || member.fullName}
      effects={confirm.id ? [label(confirm.role), day(confirm.from) + " – " + day(confirm.through) + " · " + place(confirm.zone)]
        : [describe(officer), day(from) + " – " + day(through), effect]}
      confirmLabel={label(confirm.id ? (confirm.active ? "end" : "cancel") : "save")}
      destructive={!!confirm.id} onClose={() => review(null)} onConfirm={save} />}
  </section>;
}
