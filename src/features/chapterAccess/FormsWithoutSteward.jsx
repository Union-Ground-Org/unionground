import { useEffect, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { BusyButton } from "../../components/BusyControls.jsx";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { formsWithoutStewardRows, formsWithoutStewardUnavailable, formsWithoutStewardUnits } from "../../lib/formsWithoutSteward.js";
import { PLANE_CARD_CLASS } from "../../lib/staffPlaneStyles.js";
import { ChapterAccessPanel } from "./ChapterAccessPanel.jsx";

const NOTHING = { phase: "ready", rows: [] };

// What waits because no Steward can read it, on the page where a
// Steward is assigned. It names a chapter and its units, never a member or a
// form. `revision` changes after every saved role, so the line goes with it.
export function useFormsWithoutSteward(client, revision = 0) {
  const [state, setState] = useState(NOTHING);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let current = true;
    if (!client?.rpc) { setState(NOTHING); return undefined; }
    withLoadDeadline(async () => {
      const { data, error } = await client.rpc("get_forms_without_steward");
      if (error && !formsWithoutStewardUnavailable(error)) throw error;
      return error ? [] : formsWithoutStewardRows(data);
    }).then((rows) => { if (current) setState({ phase: "ready", rows }); })
      .catch(() => { if (current) setState({ phase: "error", rows: [] }); });
    return () => { current = false; };
  }, [client, revision, again]);
  return { ...state, retry: () => setAgain((value) => value + 1) };
}

// `busy`: a role is being saved. Another chapter would take the page, and with
// it the answer, away, so its buttons wait. `advisor`: the Advisor desk's look.
export function FormsWithoutSteward({ gaps, onChoose, busy = false, advisor = false }) {
  const { t } = useLang();
  const Title = advisor ? "h2" : "h4";
  const card = advisor ? `${PLANE_CARD_CLASS} forms-without-steward` : "forms-without-steward";
  const note = advisor ? "xus-note" : undefined;
  const button = advisor ? "xus-btn" : undefined;
  if (gaps.phase === "error") {
    return <div className={card} role="alert"><p className={advisor ? "xus-note xus-note--error" : undefined}>{t("access.formsWaiting.error")}</p>
      <button type="button" className={button} onClick={gaps.retry}>{t("access.retry")}</button></div>;
  }
  if (!gaps.rows.length) return null;
  return <div className={card}>
    <Title>{t("access.formsWaiting.title")}</Title>
    <ul>{gaps.rows.map((row) => {
      const units = formsWithoutStewardUnits(row.units);
      return <li key={row.chapterId}>
        <div>
          <p>{t(`access.formsWaiting.${row.shows}`, { chapter: row.chapterName, count: row.count })}</p>
          {units.names && <p className={note}>{t(units.more ? "access.formsWaiting.unitsMore" : "access.formsWaiting.units", { units: units.names, count: units.more })}</p>}
        </div>
        <BusyButton type="button" className={button} pending={busy} onClick={() => onChoose(row)}>{t("access.formsWaiting.assign", { chapter: row.chapterName })}</BusyButton>
      </li>;
    })}</ul>
    <p className={note}>{t("access.formsWaiting.help")}</p>
  </div>;
}

// The Admin's Roles, units and committees. An Admin of the whole union can
// assign a Steward in a chapter they do not have open, and goes back to theirs.
export function AdminChapterAccess({ client, chapterId, chapterName = "", chapterWrite, onNotice }) {
  const { t } = useLang();
  const [revision, setRevision] = useState(0);
  const [chosen, setChosen] = useState(null);
  const [steward, setSteward] = useState(null);
  const gaps = useFormsWithoutSteward(client, revision);
  const elsewhere = chosen && chosen.chapterId !== chapterId ? chosen : null;
  const openChapter = elsewhere?.chapterId ?? chapterId;
  const card = (busy) => <FormsWithoutSteward busy={busy} gaps={gaps} onChoose={(row) => { setChosen(row); setSteward({}); }} />;
  // An Admin of the whole union may have no chapter of their own. The panel has
  // nothing to show then, so the card stands in the part the notice leads to.
  if (!openChapter) {
    return gaps.phase === "error" || gaps.rows.length ? <section className="institutional-section chapter-access" aria-label={t("access.title")}>
      <h3>{t("access.title")}</h3>{card(false)}</section> : null;
  }
  // One panel for each chapter: a page or a search of one never applies to another.
  return <ChapterAccessPanel key={openChapter} client={client} chapterId={openChapter} chapterName={elsewhere?.chapterName ?? chapterName}
    chapterWrite={chapterWrite} onNotice={onNotice} onSaved={() => setRevision((value) => value + 1)} startSteward={steward}
    lead={(busy) => <>
      {card(busy)}
      {elsewhere && <div className="forms-without-steward"><p>{t("access.formsWaiting.working", { chapter: elsewhere.chapterName })}</p>
        {chapterId && <BusyButton type="button" pending={busy} onClick={() => { setChosen(null); setSteward(null); }}>{chapterName ? t("access.formsWaiting.back", { chapter: chapterName }) : t("access.formsWaiting.backOwn")}</BusyButton>}</div>}
    </>} />;
}
