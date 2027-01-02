import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useLang, useOrganizationTranslator } from "../../lib/LanguageContext.jsx";
import { formatCalendarDay } from "../../lib/i18n/zonedDates.js";
import { RemoveChannelPostForm } from "./ChannelPostModeration.jsx";
import { channelModerationRefusalKey } from "./channelModeration.js";
import { messageWords } from "./sharedChart.js";
import "./channelModeration.css";

function ReportedPost({ lang, entry, api, onDone }) {
  const t = useOrganizationTranslator(lang);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const working = useRef(false);
  async function keep() {
    if (working.current) return;
    working.current = true;
    setBusy(true); setFailure("");
    try {
      await api.keepReportedChannelPost(entry.postId);
      onDone(entry.postId, t("channelModeration.list.kept"));
    } catch (error) {
      setFailure(channelModerationRefusalKey(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  return <li className="channel-moderation__report">
    <p className="channel-moderation__line"><strong>{t("channelModeration.list.place", { channel: (lang === "es" && entry.channelNameEs) || entry.channelName, chapter: entry.chapterName })}</strong></p>
    <p className="channel-moderation__help">{t("channelModeration.list.topic", { title: entry.threadTitle })}{entry.caseThread && <> · {t("channelModeration.list.case")}</>}</p>
    <blockquote className="channel-moderation__quote">{messageWords((lang === "es" && entry.bodyEs) || entry.body, t)}</blockquote>
    <p className="channel-moderation__help">{t("channelModeration.list.author", { name: entry.authorName })}</p>
    <ul className="channel-moderation__reports">
      {entry.reports.map((report, index) => <li key={index}>
        {t(`channelModeration.category.${report.category}`)} · {t("channelModeration.list.day", { day: formatCalendarDay(report.day, lang) })}
        {report.note && <p className="channel-moderation__line">{report.note}</p>}
      </li>)}
    </ul>
    {failure && <p role="alert" className="channel-moderation__failure">{t(failure)}</p>}
    {removing
      ? <RemoveChannelPostForm lang={lang} caseThread={entry.caseThread} onClose={() => setRemoving(false)} onRemove={async (choice) => {
        await api.removeChannelPost({ postId: entry.postId, ...choice });
        onDone(entry.postId, t("channelModeration.removedNotice"));
      }} />
      : <div className="channel-moderation__buttons">
        <BusyButton type="button" className="sg-button sg-button--destructive" pending={busy} onClick={() => setRemoving(true)}>{t("channelModeration.remove")}</BusyButton>
        <BusyButton type="button" className="sg-button sg-button--secondary" pending={busy} onClick={keep}>{t("channelModeration.list.keep")}</BusyButton>
      </div>}
  </li>;
}

/**
 * The reported posts this staff person decides, above the channels. The server
 * chooses them: never the person's own post, and never who reported.
 */
export function ReportedPosts({ api, scope, onNotice = () => {}, onDecided = () => {} }) {
  const { lang } = useLang();
  const t = useOrganizationTranslator(lang);
  const id = useId();
  const [read, setRead] = useState({ scope: null, phase: "loading", items: [] });
  const [turn, setTurn] = useState(0);
  const load = api?.listChannelPostReports;
  const loadRef = useRef(load);
  loadRef.current = load;
  const heading = useRef(null);
  const asks = Boolean(load);
  useEffect(() => {
    if (!asks) return undefined;
    let live = true;
    Promise.resolve().then(() => loadRef.current())
      .then((items) => { if (live) setRead({ scope, phase: "ready", items }); })
      .catch(() => { if (live) setRead((current) => ({ scope, phase: "failed", items: current.scope === scope ? current.items : [] })); });
    return () => { live = false; };
  }, [asks, scope, turn]);
  const done = useCallback((postId, notice) => {
    setRead((current) => ({ ...current, items: current.items.filter((item) => item.postId !== postId) }));
    onNotice(notice);
    onDecided(postId);
    heading.current?.focus();
  }, [onNotice, onDecided]);
  const [wasShown, setWasShown] = useState(false);
  const current = read.scope === scope ? read : { phase: "loading", items: [] };
  const shown = current.phase === "failed" || current.items.length > 0;
  useEffect(() => { if (shown) setWasShown(true); }, [shown]);
  if (!asks || (!shown && !(wasShown && current.phase === "ready"))) return null;
  return <section className="channel-moderation channel-moderation--list" aria-labelledby={`${id}-title`}>
    <h3 className="channel-moderation__title" id={`${id}-title`} ref={heading} tabIndex={-1}>{current.items.length ? t("channelModeration.list.open", { count: current.items.length }) : t("channelModeration.list.title")}</h3>
    {current.phase === "failed" && <p role="alert" className="channel-moderation__failure">{t("channelModeration.list.failed")} <button type="button" className="sg-button sg-button--secondary" onClick={() => setTurn((value) => value + 1)}>{t("channelModeration.list.retry")}</button></p>}
    {current.items.length > 0 && <p className="channel-moderation__help">{t("channelModeration.list.help")}</p>}
    {current.items.length === 0 && current.phase === "ready" && <p className="channel-moderation__help">{t("channelModeration.list.empty")}</p>}
    <ul className="channel-moderation__reported">{current.items.map((entry) => <ReportedPost key={entry.postId} lang={lang} entry={entry} api={api} onDone={done} />)}</ul>
  </section>;
}
