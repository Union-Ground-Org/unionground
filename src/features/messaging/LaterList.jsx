import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRequestGeneration } from "../../lib/useRequestGeneration.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { LATER_PARTS, afterLaterChange, laterCount, laterFirstLine, laterRowMoves, withLaterPage } from "./laterList.js";
import { postAuthorName } from "../../lib/postAuthor.js";

const EMPTY = Object.freeze({ part: "in_progress", items: [], next: null, counts: null });

const noop = () => {};
function refused(error) {
  return ["22023", "42501", "PGRST301", "PGRST302", "PGRST303", "scope_changed", "not_authorized"].includes(error?.code)
    || [401, 403].includes(error?.status);
}

// The inbox's Later filter. The three parts sit
// as chips under the filter row, with a count on In progress only; each row
// says who wrote the message, where, when and its first line, opens the
// message in its conversation, and offers the other parts and Remove.
export function LaterList({ api, t, lang, formatTime, onOpen, selected = null, onMissing = noop, onNotice = noop, onCounts = noop }) {
  const [part, setPart] = useState("in_progress");
  // The app replaces its messaging API when the session or worn role
  // changes. Retire callbacks before displaying anything for the next one.
  const scope = api.pollScope;
  const owner = useMemo(() => ({ api, part, scope }), [api, part, scope]);
  const requests = useRequestGeneration(owner);
  const rendered = requests.capture();
  const [state, setState] = useState(EMPTY);
  const [status, setStatus] = useState("loading");
  const [busy, setBusy] = useState(null);
  const practice = useRef([]);
  // How far each part was read, so a refresh or a return reads as far again: a
  // row past the first page is still listed, not missing.
  const reached = useRef({ scope, depths: {} });
  // The save the reader last moved or removed here, which leaves this part.
  const moved = useRef(null);

  const load = useCallback(async (ticket, depth, extending = false) => {
    setStatus(extending ? "more" : "loading");
    if (!extending) {
      setState({ ...EMPTY, part });
      onCounts(null);
    }
    let canRetryMore = extending;
    try {
      // A page is filtered by current source access. Neither a nonempty
      // continuation nor an unchanged total reauthorizes any earlier row.
      let fresh = { ...EMPTY, part };
      for (let index = 1; index <= depth; index++) {
        ticket.assertCurrent();
        const page = await api.listLater(part, fresh.next, 50);
        if (!ticket.isCurrent()) return;
        if (index > 1 && laterCount(page.counts, part) !== laterCount(fresh.counts, part)) {
          setState({ ...EMPTY, part });
          onCounts(null);
          setStatus("failed");
          return;
        }
        fresh = withLaterPage(fresh, page, { append: true });
        canRetryMore = Boolean(fresh.next);
        const shown = practice.current.reduce((snapshot, { id, to }) =>
          afterLaterChange(snapshot, id, part, to), fresh);
        setState({ ...shown, depth: index });
        onCounts(shown.counts);
        if (!fresh.next) break;
      }
      if (reached.current.scope !== scope) reached.current = { scope, depths: {} };
      reached.current.depths[part] = depth;
      setStatus("ready");
      return fresh;
    } catch (error) {
      if (!ticket.isCurrent()) return;
      if (canRetryMore && !refused(error)) setStatus("moreFailed");
      else {
        setState({ ...EMPTY, part });
        onCounts(null);
        setStatus(refused(error) ? "failed" : "interrupted");
      }
    }
  }, [api, onCounts, part, scope]);

  useLayoutEffect(() => {
    practice.current = [];
    setBusy(null);
    void load(requests.begin(), (reached.current.scope === scope && reached.current.depths[part]) || 1);
  }, [load, requests, part, scope]);

  // A saved row may also own a separately loaded detail pane in Messages.
  // Only judge the requested pages once the read has settled. The second
  // argument: the reader moved the save, or this list says it could not load.
  // Another part never lists the save, so it says nothing about it,
  // and neither does a read whose next page failed.
  useLayoutEffect(() => {
    if (!selected || selected.part !== part || state.part !== part || ["loading", "more", "moreFailed"].includes(status)) return;
    if (!state.items.some(row => row.id === selected.id)) onMissing(status === "interrupted", status === "failed" || moved.current === selected.id);
  }, [selected, part, state.part, state.items, status, onMissing]);

  const failed = status === "failed" || status === "interrupted";
  const waiting = Boolean(busy) || status === "more" || status === "loading";
  const canAct = () => rendered.isCurrent() && !waiting;

  async function move(item, from, to) {
    if (!canAct()) return;
    const ticket = requests.begin();
    setBusy(`${item.id}:${to ?? "remove"}`);
    try {
      const result = to ? await api.setLaterStatus(item.id, to) : await api.removeLaterItem(item.id);
      if (!ticket.isCurrent()) return;
      if (to ? result?.id !== item.id || result.status !== to : typeof result?.removed !== "boolean") {
        throw new Error("Unconfirmed Later change");
      }
      moved.current = item.id;
      // A real removal is allowed by saved ID even after source access ends.
      // Re-read before showing any remaining rows or retrying a stale ID.
      if (result.practice) practice.current.push({ id: item.id, to });
      const otherCount = laterCount(state.counts, "in_progress") > (from === "in_progress" ? 1 : 0);
      if (!result.practice && (result.removed === false || state.items.length > 1 || state.next || (!to && otherCount))) {
        const fresh = await load(ticket, state.depth);
        if (!ticket.isCurrent()) return;
        if (result.removed === false) {
          // A failed, refused or drifting read already shows
          // the list's failure and Retry; it proves nothing about the save.
          if (!fresh) return;
          // Only a settled read of the whole list proves the save is gone, and
          // only a row the read still shows proves it is there; a read that
          // stopped before the end without it proves neither.
          const kept = fresh.items.some(row => row.id === item.id);
          onNotice(t(kept ? "inbox.later.removeFailed"
            : fresh.next ? "inbox.later.removeUnconfirmed" : "inbox.sourceUnavailable"));
          return;
        }
      } else {
        const updated = afterLaterChange(state, item.id, from, to);
        setState(updated);
        onCounts(updated.counts);
      }
      onNotice(t(result.practice ? "inbox.later.practice" : to ? `inbox.later.moved.${to}` : "inbox.later.removed"));
    } catch (error) {
      if (!ticket.isCurrent()) return;
      if (refused(error)) {
        setState({ ...EMPTY, part });
        onCounts(null);
        setStatus("failed");
      } else {
        onNotice(t(to ? "inbox.later.moveFailed" : "inbox.later.removeFailed"));
      }
    } finally {
      if (ticket.isCurrent()) setBusy(null);
    }
  }

  const inProgress = laterCount(state.counts, "in_progress");
  const shown = state.part === part ? state : EMPTY;
  return (
    <section className="inbox-later" aria-label={t("inbox.filter.saved")}>
      <div className="inbox-filters inbox-filters--parts" role="toolbar" aria-label={t("inbox.later.partsLabel")}>
        {LATER_PARTS.map((key) => (
          <button type="button" key={key} aria-pressed={part === key} onClick={() => setPart(key)}>
            <span>{t(`inbox.later.part.${key}`)}</span>
            {key === "in_progress" && <b aria-hidden="true">{failed ? "–" : inProgress ?? ""}</b>}
          </button>
        ))}
      </div>
      {status === "loading" && <p className="muted" role="status">{t("inbox.later.loading")}</p>}
      {failed && (
        <div className="inbox-later__failed" role="alert">
          <p>{t("inbox.later.loadFailed")}</p>
          <button type="button" className="dialog-secondary" onClick={() => { if (rendered.isCurrent()) void load(requests.begin(), 1); }}>{t("inbox.later.retry")}</button>
        </div>
      )}
      {status !== "loading" && !failed && shown.items.length === 0 && (
        <p className="muted">{t(`inbox.later.empty.${part}`)}</p>
      )}
      {shown.items.length > 0 && (
        <ul className="inbox-later__rows">
          {shown.items.map((item) => {
            const who = postAuthorName(item.author, t) || t("inbox.later.unknownAuthor");
            // The server names nobody for a post by a person the reader blocked.
            const heading = item.hidden ? item.place : item.place ? t("inbox.later.whoWhere", { who, where: item.place }) : who;
            const line = item.hidden ? t("channelBlocks.blocked") : laterFirstLine(item, lang) || t("inbox.savedMessage");
            return (
              <li key={`later-${item.id}`} className="inbox-later__row">
                <button type="button" className="inbox-later__open" aria-disabled={waiting} onClick={() => { if (canAct()) { moved.current = null; onOpen(item, part); } }}>
                  <strong>{heading}</strong>
                  <span className="inbox-later__line">{line}</span>
                  {item.sentAt && <time dateTime={item.sentAt}>{formatTime(item.sentAt)}</time>}
                </button>
                <span className="inbox-later__actions">
                  {laterRowMoves(shown.part).map((to) => (
                    <BusyButton key={to} type="button" className="inbox-later__action"
                      aria-disabled={waiting} pending={busy === `${item.id}:${to}`}
                      aria-label={t(`inbox.later.moveTo.${to}.label`, { line })}
                      onClick={() => move(item, shown.part, to)}>{t(`inbox.later.moveTo.${to}`)}</BusyButton>
                  ))}
                  <BusyButton type="button" className="inbox-later__action"
                    aria-disabled={waiting} pending={busy === `${item.id}:remove`}
                    aria-label={t("inbox.later.remove.label", { line })}
                    onClick={() => move(item, shown.part, null)}>{t("inbox.later.remove")}</BusyButton>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {shown.next && (
        <BusyButton type="button" className="dialog-secondary" aria-disabled={waiting} pending={status === "more"}
          onClick={() => { if (canAct()) void load(requests.begin(), shown.depth + 1, true); }}>
          {t(status === "moreFailed" ? "inbox.later.moreFailed" : "inbox.later.more")}
        </BusyButton>
      )}
    </section>
  );
}
