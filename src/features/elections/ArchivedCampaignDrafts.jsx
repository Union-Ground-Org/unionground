import { useCallback, useEffect, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { inReaderLanguage } from "../../lib/bilingualContent.js";
import { usePersonTimeZone } from "../../lib/groupTimeZones.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { runBusyWrite } from "../../lib/busyWrite.js";

// A
// ballot or pulse draft that staff archive moves here with its options.
// Restore puts it back in the campaign list as a draft; nothing is published,
// scheduled or sent. The list is read only when staff open it. refreshKey changes after a draft is archived, so an open list reads again,
// and the panel says when older archived drafts are past the newest shown.
export function ArchivedCampaignDrafts({ api, onRestored, refreshKey = 0 }) {
  const { lang, t } = useLang();
  const zone = usePersonTimeZone();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const busyWriteRef = useRef(new Set());
  const openRef = useRef(false);
  // The list as last shown, kept beside the state so two
  // restores running at once each see the other's removal.
  const shownRef = useRef(null);
  const show = useCallback((next) => { shownRef.current = next; setItems(next); }, []);

  // keepShown: the read after a successful restore. If it fails while the
  // list still shows a draft, that list stays, with no load error beside the
  // restore's confirmation; the next open or Try again reads it (#12652).
  // An emptied list says it didn't load, with Try again.
  const load = useCallback(async ({ keepShown = false } = {}) => {
    setError("");
    try {
      const result = await api.listArchived();
      show(Array.isArray(result?.items) ? result.items : []);
      setMore(result?.more === true);
    } catch {
      if (keepShown && (shownRef.current?.length ?? 0) > 0) return;
      show(null);
      setMore(false);
      setError(t("campaigns.archived.loadFailed"));
    }
  }, [api, t, show]);

  // Only a new refreshKey reads again; a new load (its translator) does not.
  const seenRefresh = useRef(refreshKey);
  useEffect(() => {
    if (seenRefresh.current === refreshKey) return;
    seenRefresh.current = refreshKey;
    if (openRef.current) void load();
  }, [refreshKey, load]);

  const toggle = () => {
    const next = !open;
    openRef.current = next;
    setOpen(next);
    if (next) void load();
  };

  const restore = (item) => runBusyWrite(busyWriteRef, `campaign-restore:${item.kind}:${item.id}`, async () => {
    setBusyId(`${item.kind}:${item.id}`); setError("");
    try {
      await api.restore(item.kind, item.id);
      show((shownRef.current ?? []).filter((row) => row.id !== item.id || row.kind !== item.kind));
      if (more) await load({ keepShown: true });
      await onRestored?.(t("campaigns.archived.restored"));
    } catch {
      await load();
      setError(t("campaigns.archived.restoreFailed"));
    } finally {
      setBusyId("");
    }
  });

  const title = (item) => inReaderLanguage(lang, item.title, item.titleEs);
  return (
    <section className="cam-archived" aria-labelledby="cam-archived-title">
      <h3 id="cam-archived-title">{t("campaigns.archived.heading")}</h3>
      <p className="cam-help">{t("campaigns.archived.body")}</p>
      <button className="cam-btn cam-btn--quiet" type="button" aria-expanded={open} onClick={toggle}>
        {t(open ? "campaigns.archived.hide" : "campaigns.archived.show")}
      </button>
      {open && error && <p className="cam-state cam-state--error" role="alert">{error} <button className="cam-btn cam-btn--quiet" type="button" onClick={() => void load()}>{t("campaigns.archived.retry")}</button></p>}
      {open && !error && items === null && <p className="cam-help" role="status">{t("campaigns.archived.loading")}</p>}
      {open && items?.length === 0 && !more && <p className="cam-help">{t("campaigns.archived.empty")}</p>}
      {open && items?.length > 0 && <ul className="cam-archived__list">
        {items.map((item) => {
          const busy = busyId === `${item.kind}:${item.id}`;
          return <li key={`${item.kind}:${item.id}`} className="cam-archived__item">
            <p><strong>{title(item)}</strong> <span className="cam-kind">{t(`campaigns.kind.${item.kind}`)}</span></p>
            <p className="cam-help">{t(Number(item.optionCount) === 1 ? "campaigns.archived.metaOne" : "campaigns.archived.meta", { date: formatGroupMoment(item.archivedAt, lang, zone), count: Number(item.optionCount ?? 0) })}</p>
            <button className="cam-btn cam-btn--quiet" type="button" aria-busy={busy || undefined}
              aria-label={t("campaigns.archived.restoreNamed", { title: title(item) })} onClick={() => void restore(item)}>
              {t(busy ? "campaigns.archived.restoring" : "campaigns.archived.restore")}
            </button>
          </li>;
        })}
      </ul>}
      {open && more && items?.length > 0 && <p className="cam-help">{t("campaigns.archived.more", { count: items?.length ?? 0 })}</p>}
    </section>
  );
}
