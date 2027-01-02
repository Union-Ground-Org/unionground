import { useEffect, useId, useState } from "react";
import { Clock3, Megaphone, SlidersHorizontal, UserMinus, UserPlus } from "lucide-react";
import { BusySelect } from "../../components/BusyControls.jsx";
import { ConfirmActionDialog } from "../../components/ConfirmActionDialog.jsx";
import { countKey } from "../../lib/i18n.js";
import { zonePlaceLabel } from "../../lib/groupTimeZoneModel.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../lib/loadDeadline.js";

// The check an Admin reads before a chapter
// moves. The server compares what was read with what holds at the press, so a
// check that went stale stops the move and is read again.
const OUT = "out";
const denied = error => error?.name === "WriterSessionChanged" || error?.code === "42501" || error?.status === 401 || error?.status === 403;

function Effect({ icon, title, detail = null }) {
  const Icon = icon;
  return <li className="chapter-move__effect"><Icon size={18} aria-hidden="true" /><div><strong>{title}</strong>{detail && <span className="xus-meta">{detail}</span>}</div></li>;
}

function MoveCheck({ check, chapter, target }) {
  const { t, lang } = useLang();
  const tn = (key, count, values = {}) => t(countKey(key, count), { count, ...values });
  const people = (list, total) => {
    const named = list.map(row => `${row.name || t("groups.move.noName")}, ${t(`pulse.hats.${row.role}`)}`).join(" · ");
    return total > list.length ? t("groups.move.more", { people: named, count: total - list.length }) : named || null;
  };
  const { gainsCount, losesCount, settings, timeZone, timeZoneAfter, noticesGained, noticesLost } = check;
  return <ul className="chapter-move" aria-label={t("groups.move.check")}>
    <Effect icon={UserPlus} title={gainsCount ? tn("groups.move.gains", gainsCount, { chapter }) : t("groups.move.gainsNone")} detail={people(check.gains, gainsCount)} />
    <Effect icon={UserMinus} title={losesCount ? tn("groups.move.loses", losesCount, { chapter }) : t("groups.move.losesNone")} detail={people(check.loses, losesCount)} />
    {check.settingsReleased && <Effect icon={SlidersHorizontal}
      title={!settings.length ? t("groups.move.settingsNone") : target ? tn("groups.move.settings", settings.length, { group: target }) : tn("groups.move.settingsOut", settings.length)}
      detail={settings.map(key => t(`groups.move.setting.${key}`)).join(" · ") || null} />}
    {timeZone && timeZoneAfter && <Effect icon={Clock3}
      title={timeZone === timeZoneAfter ? t("groups.move.zoneSame", { zone: zonePlaceLabel(timeZone, lang) }) : t("groups.move.zone", { from: zonePlaceLabel(timeZone, lang), to: zonePlaceLabel(timeZoneAfter, lang) })}
      detail={timeZone === timeZoneAfter ? null : t("groups.move.zoneKept")} />}
    <Effect icon={Megaphone} title={noticesGained ? tn("groups.move.noticesGained", noticesGained, { chapter }) : noticesLost ? tn("groups.move.noticesLost", noticesLost, { chapter }) : t("groups.move.noticesNone")}
      detail={noticesGained && noticesLost ? tn("groups.move.noticesLost", noticesLost, { chapter }) : null} />
  </ul>;
}

export function ChapterMoveDialog({ api, chapter, from, onClose, onMoved, onDenied }) {
  const { t, lang } = useLang();
  const id = useId();
  const [places, setPlaces] = useState(null), [target, setTarget] = useState(""), [check, setCheck] = useState(null);
  const [placesTry, setPlacesTry] = useState(0), [revision, setRevision] = useState(0);
  const [failed, setFailed] = useState(false), [note, setNote] = useState(null), [busy, setBusy] = useState(false);
  const group = places?.find(row => row.id === target) ?? null;
  const groupId = target === OUT ? null : target;

  useEffect(() => {
    let active = true;
    withLoadDeadline(() => api.arrangement()).then(
      value => { if (active) setPlaces([...value.groups].sort((a, b) => a.path.localeCompare(b.path, lang))); },
      error => { if (!active) return; if (denied(error)) onDenied(); else setFailed(true); },
    );
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, placesTry]);

  useEffect(() => {
    if (!target) return undefined;
    let active = true;
    withLoadDeadline(() => api.previewMove({ chapterId: chapter.chapterId, groupId })).then(
      value => {
        if (!active) return;
        // A move whose answer was lost, or that someone else made, is already done.
        if (!value.moves) onMoved(doneMessage()); else setCheck(value);
      },
      error => { if (!active) return; if (denied(error)) onDenied(); else setFailed(true); },
    );
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, chapter.chapterId, target, revision]);

  function doneMessage() {
    return group ? t("groups.move.done", { chapter: chapter.name, group: group.path }) : t("groups.move.doneOut", { chapter: chapter.name });
  }
  function readAgain(message = null) {
    setCheck(null); setFailed(false); setNote(message);
    (places ? setRevision : setPlacesTry)(value => value + 1);
  }
  async function move() {
    if (busy || !check) return;
    setBusy(true); setNote(null);
    try {
      await withLoadDeadline(() => api.moveChapter({ chapterId: chapter.chapterId, groupId, seen: check.seen }));
      onMoved(doneMessage());
    } catch (error) {
      if (denied(error)) onDenied();
      else readAgain(error?.code === "PT409" ? "groups.move.changed" : "groups.move.unconfirmed");
    } finally {
      setBusy(false);
    }
  }

  const title = group ? t("groups.move.question", { chapter: chapter.name, group: group.path }) : target === OUT ? t("groups.move.questionOut", { chapter: chapter.name }) : t("groups.move.open", { chapter: chapter.name });
  const hint = failed ? t("groups.move.readFailed") : places && !target ? t("groups.move.choose") : t("groups.move.reading");
  return <ConfirmActionDialog title={title} confirmLabel={t("groups.move.confirm")} busy={busy} closePending={busy}
    confirmDisabled={!check} confirmHint={hint} onConfirm={move} onClose={onClose}>
    <p className="confirm-action__fact">{from ? t("groups.move.from", { group: from.path }) : t("groups.move.fromNone")}</p>
    {places && <label className="xus-field" htmlFor={`${id}-to`}><span>{t("groups.move.to")}</span>
      <BusySelect id={`${id}-to`} className="xus-input" value={target} pending={busy} onChange={event => { setTarget(event.target.value); setCheck(null); setFailed(false); setNote(null); }}>
        <option value="" disabled>{t("groups.move.pick")}</option>
        {places.filter(row => row.id !== from?.id).map(row => <option key={row.id} value={row.id}>{row.path}</option>)}
        {from && <option value={OUT}>{t("groups.move.out")}</option>}
      </BusySelect>
    </label>}
    {places && !places.some(row => row.id !== from?.id) && !from && <p className="xus-note">{t("groups.move.noPlaces")}</p>}
    {note && <p role="alert" className="xus-note xus-note--error">{t(note)}</p>}
    {check && <MoveCheck check={check} chapter={chapter.name} target={group?.path ?? null} />}
    {failed && <button type="button" className="dialog-secondary" onClick={() => readAgain()}>{t("groups.retry")}</button>}
  </ConfirmActionDialog>;
}
