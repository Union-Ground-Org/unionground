import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, GripVertical, Pin } from "lucide-react";
import { useLang } from "../../../lib/LanguageContext.jsx";
import { isMissingRpcError } from "../../unionCatalog/catalogSearch.js";
import { pulseWriteMayHaveCommitted } from "../pulseApi.js";
import SpokenMessage from "../../../components/SpokenMessage.jsx";

// The board keys. Explorer cards are measure:<measure>, built charts are
// saved:<chart id> (the server offers exactly these, get_pulse_board).
const boardKey = (section, item) => (section === "saved" ? "saved:" + item.id : "measure:" + item.measure);
const sectionOf = (key) => (key.startsWith("saved:") ? "saved" : "fixed");

// The entries to store: the two sections in board order, then every entry the
// last read returned that neither section lists now (a chart this page has not
// listed yet keeps its place). A built chart's pin is its own (it also decides
// Home), so the board stores none for it. Automatic width is not stored. A
// card the last read did not offer (a chart this role cannot open) is left out.
function boardEntries(layout) {
  const listed = ["fixed", "saved"].flatMap((section) => (layout[section] ?? []).map(({ key, pinned, size }) => ({
    key, pinned: section === "saved" ? false : pinned === true, ...(size === "half" || size === "wide" ? { size } : {}),
  })));
  const keys = new Set(listed.map(({ key }) => key));
  return [...listed, ...(layout.stored ?? []).filter(({ key }) => !keys.has(key))]
    .filter(({ key }) => !layout.options || layout.options.includes(key));
}

function splitBoard(entries) {
  return { fixed: entries.filter(({ key }) => sectionOf(key) === "fixed"), saved: entries.filter(({ key }) => sectionOf(key) === "saved") };
}

// The fictional explorer keeps its board in memory. A connected Pulse keeps the person's own board for the selected
// chapter on the server: references, order, pins and widths only, never chart
// values. The phones keep their own Pulse layout; neither writes the other.
// Writes go one at a time and only after a read has said what the server
// holds; a failed write keeps the change on screen with Retry.
// chartMeasures is the set the chart read offers now (measure names). A
// shared fixed card counts and copies only when both that set and the board's
// own options offer it. Missing means the chart read has not answered yet.
export function useBoardLayout(api, hat, scope, chapterId = null, chartMeasures = undefined) {
  const identity = useMemo(() => ({ api, hat, scope, chapterId }), [api, hat, scope, chapterId]);
  const chartKeys = useMemo(
    () => (chartMeasures === undefined ? null : new Set(chartMeasures.map((name) => "measure:" + name))),
    [chartMeasures],
  );
  const chartKeysRef = useRef(chartKeys);
  chartKeysRef.current = chartKeys;
  const [draft, setDraft] = useState(null);
  // Pulse is read only for a Regional rep; it gets no layout editor.
  const preview = api.isPreview === true;
  const connected = !preview && typeof api.board?.read === "function" && typeof chapterId === "string" && chapterId !== "";
  const enabled = hat !== "regional_rep" && (preview || connected);
  const current = draft?.identity === identity ? draft : { identity, editing: false, status: connected ? "loading" : "ready" };
  const latest = useRef(current);
  latest.current = current;
  const writing = useRef({ identity: null, busy: false, next: undefined });
  // The order each section shows now, reported by its grid. The first saved
  // change in one section stores the other as it is on screen.
  const onScreen = useRef({ fixed: null, saved: null });
  const asked = useRef({ identity: null, keys: new Set() });

  // An answer for another role or chapter never reaches this board: a late
  // read, save or share belongs to the board it was sent for.
  const set = useCallback((patch) => {
    setDraft((previous) => {
      const base = previous?.identity === identity ? previous : latest.current;
      if (base.identity !== identity) return previous;
      return { ...base, ...(typeof patch === "function" ? patch(base) : patch) };
    });
  }, [identity]);

  // Every read says which cards are offered now. One that was offered and is
  // withdrawn may come back (Undo), so it may be asked about again.
  const offer = useCallback((options) => {
    for (const key of latest.current.options ?? []) if (!options.includes(key)) asked.current.keys.delete(key);
    return { options };
  }, []);

  // A shared fixed card travels only when this person's chart read and this
  // board both offer it now. The sharer's saved charts never travel (4.1).
  // A chart read that has not answered yet leaves the board's own cut.
  const placeable = useCallback((entries) => {
    const board = latest.current.options;
    const charts = chartKeysRef.current;
    return entries.filter(({ key }) => {
      if (key.startsWith("saved:")) return false;
      if (board && !board.includes(key)) return false;
      return !charts || charts.has(key);
    });
  }, []);

  const load = useCallback(async (again = false) => {
    set({ status: "loading", again, saveState: null });
    try {
      const stored = await api.board.read(hat, chapterId);
      if (latest.current.identity !== identity) return;
      set({ status: "ready", stored: stored.customized ? stored.entries : null, shared: stored.shared === true, options: stored.options,
        ...(stored.customized ? splitBoard(stored.entries) : { fixed: null, saved: null }) });
    } catch (error) {
      // A server that has no saved boards yet is not a fault: the standard
      // Pulse shows and nothing about boards does. Anything else says so.
      if (latest.current.identity === identity) set({ status: isMissingRpcError(error?.cause) ? "absent" : "failed", editing: false });
    }
  }, [api, hat, chapterId, identity, set]);

  useEffect(() => {
    if (connected && hat !== "regional_rep") void load();
  }, [connected, hat, load]);

  const write = useCallback(async (entries, copied = null) => {
    const queue = writing.current.identity === identity ? writing.current : (writing.current = { identity, busy: false, next: undefined });
    // Only the write started by Use (or its Retry) may undo that copy.
    queue.next = { entries, copied };
    if (queue.busy) return;
    queue.busy = true;
    try {
      while (queue.next !== undefined) {
        const request = queue.next;
        let value = request.entries;
        queue.next = undefined;
        set({ saveState: "saving", retryCopy: null });
        try {
          try {
            await api.board.save(hat, chapterId, value);
          } catch (error) {
            // A removed chart or a lost role withdraws a card, and the server
            // then refuses the whole board. Read what it offers now, drop only
            // the withdrawn cards and save once more.
            if (error?.cause?.code !== "42501" || value === null) throw error;
            const { options } = await api.board.read(hat, chapterId);
            const offered = value.filter(({ key }) => options.includes(key));
            if (offered.length === value.length) throw error;
            // Drop the withdrawn cards before the retry is sent, so a figure
            // read that answers while it is in flight cannot bring one back.
            const keep = (entries) => entries?.filter(({ key }) => options.includes(key)) ?? null;
            const now = offer(options);
            set((base) => ({ ...now, fixed: keep(base.fixed), saved: keep(base.saved) }));
            // A copy whose shared cards are all withdrawn saves nothing, even
            // when the person's own built charts remain. Put back the board
            // that was there before this copy, with no success and no Undo.
            const copy = request.copied;
            if (copy && !offered.some(({ key }) => copy.keys.has(key))) {
              // A later edit already replaced this copy on screen. Keep it,
              // dropping withdrawn cards from its pending save as well.
              const next = queue.next;
              if (next) {
                next.entries = keep(next.entries);
                if (!next.copied) continue;
                // A second copy cannot roll back to the refused first one.
                if (next.entries.some(({ key }) => next.copied.keys.has(key))) {
                  next.copied = { ...copy, keys: next.copied.keys };
                  continue;
                }
                queue.next = undefined;
              }
              // Sections with no order of their own stay so: an empty list in
              // their place would make the standard board an empty one.
              set({ fixed: keep(copy.fixed), saved: keep(copy.saved),
                stored: copy.stored, resetPending: copy.resetPending, used: copy.used, saveState: null });
              continue;
            }
            await api.board.save(hat, chapterId, offered);
            value = offered;
          }
          set({ stored: value, saveState: queue.next === undefined ? "saved" : "saving" });
        } catch {
          // Keep the change on screen; Retry sends the board as it is shown now.
          if (queue.next === undefined) set({ saveState: "failed", retryCopy: request.copied });
        }
      }
    } finally {
      queue.busy = false;
    }
  }, [api, hat, chapterId, identity, offer, set]);

  const usable = useCallback((item) => placeable(item.entries ?? []), [placeable]);

  if (!enabled || current.status === "absent") return null;
  return {
    ...current,
    connected,
    report(section, entries) {
      onScreen.current[section] = entries;
    },
    // Charts listed since the last read (one just built) are asked about once.
    // A check that failed, or that left a listed chart out, runs again when
    // Edit board is next opened.
    async checkOffered(keys) {
      if (asked.current.identity !== identity) asked.current = { identity, keys: new Set() };
      const known = asked.current.keys;
      const fresh = keys.filter((key) => !known.has(key));
      if (!connected || latest.current.status !== "ready" || !fresh.length) return;
      fresh.forEach((key) => known.add(key));
      try {
        const { options } = await api.board.read(hat, chapterId);
        set(offer(options));
      } catch {
        // swallow-ok: the cards keep no board tools until the next check.
        fresh.forEach((key) => known.delete(key));
      }
    },
    update(patch) {
      const reset = Object.hasOwn(patch, "fixed") && Object.hasOwn(patch, "saved") && patch.fixed === null && patch.saved === null;
      const arranged = !reset && (Object.hasOwn(patch, "fixed") || Object.hasOwn(patch, "saved"));
      // A reset stays pending until a later change replaces it, so Try again
      // after a failed reset resets again instead of re-sending the old board.
      // Undo for a copied board ends with the next change, so it can never
      // take that change away.
      const shown = connected && arranged ? {
        fixed: latest.current.fixed ?? onScreen.current.fixed, saved: latest.current.saved ?? onScreen.current.saved } : {};
      const change = { ...shown, ...patch, ...(reset || arranged ? { resetPending: reset, used: null } : {}) };
      const next = { ...latest.current, ...change };
      set(change);
      if (!connected || next.status !== "ready") return;
      // A chart withdrawn while it stayed listed may be offered again, so each
      // opening of Edit board asks once more about the cards it cannot hold.
      if (patch.editing) for (const key of asked.current.keys) if (!next.options.includes(key)) asked.current.keys.delete(key);
      if (reset) void write(null);
      else if (arranged) void write(boardEntries({ ...next, stored: next.resetPending ? null : next.stored }));
    },
    retry() {
      if (latest.current.status === "loading") return;
      if (latest.current.status === "failed") return void load(true);
      const shown = latest.current;
      if (shown.retryCopy) set((base) => ({ copyRetries: (base.copyRetries ?? 0) + 1 }));
      void write(shown.resetPending ? null : boardEntries(shown), shown.retryCopy);
    },
    // Share this board with the chapter as a copy, or stop.
    async share(next) {
      if (!connected || latest.current.status !== "ready" || latest.current.shareState === "busy") return;
      set({ shareState: "busy", shareWanted: next, shareNotice: null });
      try {
        const value = await api.board.share(hat, chapterId, next);
        set({ shared: value, shareState: null, shareNotice: value ? "shared" : "stopped" });
      } catch (error) {
        if (!pulseWriteMayHaveCommitted(error)) return set({ shareState: "failed" });
        // The answer was lost, so the share may stand. Ask what is true now.
        try {
          const { shared, options } = await api.board.read(hat, chapterId);
          set({ shared, ...offer(options), ...(shared === next ? { shareState: null, shareNotice: shared ? "shared" : "stopped" } : { shareState: "failed" }) });
        } catch {
          set({ shareState: "unknown" });
        }
      }
    },
    async checkShare() {
      if (latest.current.shareState !== "unknown") return;
      set({ shareState: "checking" });
      try {
        const { shared, options } = await api.board.read(hat, chapterId);
        const now = offer(options);
        set((base) => ({ shared, ...now, ...(shared === base.shareWanted ? { shareState: null, shareNotice: shared ? "shared" : "stopped" } : { shareState: "failed" }) }));
      } catch {
        set({ shareState: "unknown" });
      }
    },
    // The boards others share, read only when asked. Each is already cut to
    // the cards this person may place.
    async loadShares() {
      if (!connected || latest.current.status !== "ready") return;
      set({ shares: { status: "loading", items: [] } });
      try {
        const items = await api.board.shared(hat, chapterId);
        if (latest.current.identity === identity) set({ shares: { status: "ready", items } });
      } catch {
        if (latest.current.identity === identity) set({ shares: { status: "failed", items: [] } });
      }
    },
    // Copy a shared board into this person's own board: its cards in its
    // order, pins and widths, then this person's own built charts. It is an
    // ordinary save, so Undo puts the board that was there back.
    // The cards of this share this person may place now, for the count and Use.
    usable,
    use(item) {
      const shown = latest.current;
      if (!connected || shown.status !== "ready") return false;
      const copied = placeable(item.entries ?? []);
      // Nothing they may place means no copy: the board they have stays.
      if (!copied.length) return false;
      const before = shown.resetPending ? null : boardEntries(shown);
      const keys = new Set(copied.map(({ key }) => key));
      const own = (before ?? []).filter(({ key }) => key.startsWith("saved:") && !keys.has(key)).map(({ key }) => ({ key, pinned: false }));
      const entries = [...copied, ...own];
      // A second copy keeps the first Undo: it returns to the person's own board.
      const undo = shown.used ? shown.used.before : shown.stored === null && !shown.fixed && !shown.saved ? null : before;
      set({ ...splitBoard(entries), resetPending: false, used: { name: item.name, before: undo } });
      // The board as it was before this copy, so a refusal of this copy puts
      // exactly that back and leaves an earlier copy's Undo alone.
      void write(entries, { keys, fixed: shown.fixed ?? null, saved: shown.saved ?? null,
        stored: shown.stored ?? null, resetPending: shown.resetPending === true, used: shown.used ?? null });
    },
    undoUse() {
      const used = latest.current.used;
      if (!connected || !used) return;
      if (used.before === null) {
        set({ fixed: null, saved: null, resetPending: true, used: null });
        void write(null);
      } else {
        set({ ...splitBoard(used.before), resetPending: false, used: null });
        void write(used.before);
      }
    },
  };
}

// A press that asked for the focus later gives it up when the person goes on:
// they focus something else, press elsewhere (Safari focuses no button that is
// clicked), or leave the page for another tab or the browser's own controls.
// The press itself comes before the click that asks.
function useMovedOn(end) {
  const latest = useRef(end);
  useLayoutEffect(() => { latest.current = end; });
  useEffect(() => {
    const moved = (event) => latest.current(event);
    document.addEventListener("focusin", moved, true);
    document.addEventListener("pointerdown", moved, true);
    window.addEventListener("blur", moved);
    document.addEventListener("visibilitychange", moved);
    return () => {
      document.removeEventListener("focusin", moved, true);
      document.removeEventListener("pointerdown", moved, true);
      window.removeEventListener("blur", moved);
      document.removeEventListener("visibilitychange", moved);
    };
  }, []);
}

function ownerName(t, name) {
  return name ? t("pulse.boardOf", { name }) : t("pulse.boardOfUnnamed");
}

// Inside Edit board on a connected Pulse.
function BoardSharing({ layout, onUndo }) {
  const { t } = useLang();
  const heading = useId();
  // The share whose Use button has the focus, or was pressed without taking it
  // (Safari, with a mouse). If that button goes away, its count takes the
  // focus once. A press without focus is over when the copy is saved or undone,
  // and either is over when the person moves elsewhere.
  const pressed = useRef(null), lastUsed = useRef(null);
  useMovedOn(() => { if (pressed.current?.focused === false) pressed.current = null; });
  // Try again on a copy is a press of its Use button, without the focus.
  useLayoutEffect(() => {
    if (layout.copyRetries) pressed.current = { share: lastUsed.current, focused: false };
  }, [layout.copyRetries]);
  const gone = layout.shares?.status === "ready"
    ? layout.shares.items.find((item) => item.share === pressed.current?.share && layout.usable(item).length === 0) : null;
  useLayoutEffect(() => {
    if (!gone) return;
    pressed.current = null;
    const active = document.activeElement;
    if (!active || active === document.body) document.getElementById(heading + gone.share)?.focus();
  }, [gone, heading]);
  const copyOver = layout.saveState === "saved" || !layout.used;
  useLayoutEffect(() => {
    if (copyOver && pressed.current?.focused === false) pressed.current = null;
  }, [copyOver]);
  const { shared = false, shareState, shareWanted, shareNotice, shares = { status: "idle", items: [] }, used } = layout;
  const canShare = shared || Boolean(layout.stored);
  const unsure = shareState === "unknown" || shareState === "checking";
  return <div className="pulse-board-share" role="group" aria-labelledby={heading}>
    <p id={heading} className="pulse-note"><strong>{t("pulse.boardShareHeading")}</strong></p>
    {unsure ? <p className="pulse-note pulse-note--alert" role="alert">
      {t("pulse.boardShareUnknown")} <button type="button" className="pulse-link" aria-busy={shareState === "checking" || undefined} onClick={() => void layout.checkShare()}>{t("pulse.boardShareCheck")}</button>
    </p> : canShare
      ? <div className="pulse-actions">
          <button type="button" className="pulse-button" aria-pressed={shared} aria-busy={shareState === "busy" || undefined}
            onClick={() => void layout.share(!shared)}>
            {t(shared ? "pulse.boardShareStop" : "pulse.boardShare")}
          </button>
        </div>
      : <p className="pulse-note">{t("pulse.boardShareFirst")}</p>}
    {shared && !unsure && <p className="pulse-note">{t("pulse.boardSharedNote")}</p>}
    {shareState === "failed" && <p className="pulse-note pulse-note--alert" role="alert">
      {t(shareWanted ? "pulse.boardShareFailed" : "pulse.boardUnshareFailed")} <button type="button" className="pulse-link" onClick={() => void layout.share(shareWanted)}>{t("pulse.retry")}</button>
    </p>}
    <SpokenMessage as="span" className="pulse-sr">{shareNotice === "shared" ? t("pulse.boardSharedDone") : shareNotice === "stopped" ? t("pulse.boardUnsharedDone") : ""}</SpokenMessage>
    {shares.status === "idle" && <div className="pulse-actions">
      <button type="button" className="pulse-button" onClick={() => void layout.loadShares()}>{t("pulse.boardSharedShow")}</button>
    </div>}
    {shares.status === "loading" && <p className="pulse-note" role="status">{t("pulse.boardSharedLoading")}</p>}
    {shares.status === "failed" && <p className="pulse-note pulse-note--alert" role="alert">
      {t("pulse.boardSharedFailed")} <button type="button" className="pulse-link" onClick={() => void layout.loadShares()}>{t("pulse.retry")}</button>
    </p>}
    {shares.status === "ready" && (shares.items.length
      ? <ul className="pulse-board-shares" aria-label={t("pulse.boardSharedList")}>
          {shares.items.map((item) => {
            const count = layout.usable(item).length;
            const name = ownerName(t, item.name);
            return <li key={item.share}>
              <span id={heading + item.share} tabIndex={count ? undefined : -1}>{name} · {t("pulse.boardSharedCards", { count })}</span>{" "}
              {count > 0 && <button type="button" className="pulse-button" aria-label={t("pulse.boardUseLabel", { board: name })}
                onFocus={() => { pressed.current = { share: item.share, focused: true }; }} onBlur={() => { pressed.current = null; }}
                onClick={() => { lastUsed.current = item.share; if (!pressed.current?.focused) pressed.current = { share: item.share, focused: false }; layout.use(item); }}>{t("pulse.boardUse")}</button>}
            </li>;
          })}
        </ul>
      : <p className="pulse-note">{t("pulse.boardSharedNone")}</p>)}
    {shares.status === "ready" && <p className="pulse-note">{t("pulse.boardUseHelp")}</p>}
    {used && <SpokenMessage className="pulse-note">
      {t("pulse.boardUsed", { board: ownerName(t, used.name) })} <button type="button" className="pulse-link" onClick={onUndo}>{t("pulse.boardUndoUse")}</button>
    </SpokenMessage>}
  </div>;
}

export function BoardToolbar({ layout }) {
  const { t } = useLang();
  const edit = useRef(null), again = useRef(null), readAgain = useRef(null);
  const checking = layout?.connected === true && layout.status === "loading";
  const ready = Boolean(layout) && !checking && layout.status !== "failed";
  const retried = useRef(false);
  useLayoutEffect(() => {
    if (!ready || !retried.current) return;
    retried.current = false;
    // Try again is gone with the message; the board's own control follows it.
    if (document.activeElement === document.body) edit.current?.focus();
  });
  // The same once a save that was tried again is saved: its message is gone.
  // One that fails again brings the message back, and its Try again the focus.
  const saved = layout?.saveState, saveRetried = useRef(false);
  useLayoutEffect(() => {
    if (saved === "saving" || !saveRetried.current) return;
    saveRetried.current = false;
    if (document.activeElement !== document.body) return;
    if (saved === "saved") edit.current?.focus();
    else if (saved === "failed") again.current?.focus();
  }, [saved]);
  // Undo goes away with the line that offers it.
  const used = layout?.used, undone = useRef(false);
  useLayoutEffect(() => {
    if (used || !undone.current) return;
    undone.current = false;
    if (document.activeElement === document.body) edit.current?.focus();
  }, [used]);
  useMovedOn((event) => {
    saveRetried.current = false;
    undone.current = false;
    // This Try again stays while it checks. Somebody who leaves the page from it comes back to it.
    if (event.type === "focusin" || event.type === "pointerdown" || document.activeElement !== readAgain.current) retried.current = false;
  });
  if (!layout) return null;
  const { editing, update, connected, status, saveState } = layout;
  // Only the first read is silent. A retry keeps the line and its button, so
  // the page says it is checking and the keyboard keeps its place.
  if (checking && !layout.again) return null;
  if (connected && (checking || status === "failed")) {
    return <div className="pulse-board-toolbar">
      <p className="pulse-note pulse-note--alert">
        <SpokenMessage as="span">{t(checking ? "pulse.boardChecking" : "pulse.boardReadFailed")}</SpokenMessage>{" "}
        <button ref={readAgain} type="button" className="pulse-link" aria-busy={checking || undefined}
          onBlur={() => { if (document.activeElement !== readAgain.current) retried.current = false; }} onClick={() => { retried.current = true; layout.retry(); }}>{t("pulse.retry")}</button>
      </p>
    </div>;
  }
  return <div className="pulse-board-toolbar">
    <div className="pulse-actions">
      <button ref={edit} type="button" className="pulse-button" aria-expanded={editing}
        onClick={() => update({ editing: !editing, notice: "" })}>
        {t(editing ? "pulse.boardDone" : "pulse.boardEdit")}
      </button>
      {editing && <button type="button" className="pulse-button"
        onClick={() => update({ fixed: null, saved: null, notice: t("pulse.boardResetDone") })}>
        {t("pulse.boardReset")}
      </button>}
      {!connected && (editing || layout.fixed || layout.saved) && <span className="pulse-note">{t("pulse.boardPreview")}</span>}
      {connected && editing && !["busy", "unknown", "checking"].includes(layout.shareState)
        && <span className="pulse-note">{t(layout.shared ? "pulse.boardPrivateShared" : "pulse.boardPrivate")}</span>}
    </div>
    {editing && <p className="pulse-note">{t(connected ? "pulse.boardHelpLive" : "pulse.boardHelp")}</p>}
    {editing && connected && <BoardSharing layout={layout} onUndo={() => { undone.current = true; layout.undoUse(); }} />}
    {saveState === "failed" && <p className="pulse-note pulse-note--alert" role="alert">
      {t("pulse.boardSaveFailed")} <button ref={again} type="button" className="pulse-link" onClick={() => { saveRetried.current = true; layout.retry(); }}>{t("pulse.retry")}</button>
    </p>}
    <SpokenMessage as="span" className="pulse-sr">{saveState === "saved" ? `${layout.notice ? layout.notice + " " : ""}${t("pulse.boardSaved")}` : layout.notice}</SpokenMessage>
  </div>;
}

// Work from the current cards on every render. A removed chart cannot be
// resurrected by a draft, and temporarily filtered slots retain their order.
function ordered(items, entries, keyOf) {
  const available = new Map(items.map((item) => [keyOf(item), item]));
  const result = [];
  for (const entry of entries ?? []) {
    if (!available.has(entry.key)) continue;
    result.push(entry);
    available.delete(entry.key);
  }
  for (const key of available.keys()) result.push({ key, pinned: false });
  return result.sort((a, b) => Number(b.pinned) - Number(a.pinned));
}

function CardTools({ entry, title, position, count, move, change, drag, pinnable }) {
  const { t } = useLang();
  const help = useId();
  const atStart = position === 0;
  const atEnd = position === count - 1;
  return <div className="pulse-board-tools" role="group" aria-label={t("pulse.boardTools", { title })}>
    <div className="pulse-actions">
      {count > 1 && <span className="pulse-board-grip" draggable onDragStart={drag} onDragEnd={() => drag(null)}>
        <GripVertical aria-hidden="true" size={18} />
        {t("pulse.boardDrag")}
      </span>}
      {pinnable && <button type="button" className="pulse-chip" aria-label={t("pulse.boardPin", { title })}
        aria-pressed={entry.pinned} onClick={() => change({ pinned: !entry.pinned })}>
        <Pin aria-hidden="true" size={16} />{t(entry.pinned ? "pulse.boardPinned" : "pulse.boardPinShort")}
      </button>}
    </div>
    <div className="pulse-actions">
      {count > 1 && [-1, 1].map((step) => {
        const Icon = step === -1 ? ArrowUp : ArrowDown;
        const blocked = step === -1 ? atStart : atEnd;
        return <button key={step} type="button" className="pulse-button" aria-disabled={blocked}
          aria-describedby={help} aria-label={t(step === -1 ? "reports.moveUp" : "reports.moveDown", { title })}
          onKeyDown={(event) => {
            if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
            event.preventDefault();
            move(["ArrowDown", "ArrowRight"].includes(event.key) ? 1 : -1);
          }} onClick={() => move(step)}>
          <Icon aria-hidden="true" size={18} />
        </button>;
      })}
      <select aria-label={t("pulse.boardWidth", { title })} value={entry.size ?? "auto"}
        onChange={(event) => change({ size: event.target.value })}>
        <option value="auto">{t("pulse.boardSize.auto")}</option>
        <option value="half">{t("pulse.boardSize.half")}</option>
        <option value="wide">{t("pulse.boardSize.wide")}</option>
      </select>
    </div>
    <span id={help} className="pulse-note">{t(!pinnable ? "pulse.boardPosition" : entry.pinned ? "pulse.boardPinPlace" : "pulse.boardPlace",
      { position: position + 1, count })}</span>
  </div>;
}

export function PulseBoardGrid({ layout, section, label, items, visible = items, titleOf, children }) {
  const { t } = useLang();
  const drag = useRef(null);
  const focus = useRef(null);
  useLayoutEffect(() => {
    focus.current?.focus();
    focus.current = null;
  }, [layout]);
  const keyOf = (item) => boardKey(section, item);
  // On a connected Pulse a built chart's pin is its own (set when it
  // is edited; it also decides Home), so the board offers no second pin for it.
  const pinnable = !(layout?.connected && section === "saved");
  const draft = layout?.[section];
  const all = ordered(items, draft, keyOf);
  const report = layout?.report;
  useLayoutEffect(() => {
    report?.(section, all);
    return () => report?.(section, null);
  });
  // A chart this role cannot open is listed, but the board cannot hold it: it
  // gets no board tools, so no change to it is taken and then dropped.
  const options = layout?.connected ? layout.options : null;
  const placeable = (key) => !options || options.includes(key);
  const unknown = options ? items.map(keyOf).filter((key) => !options.includes(key)).join(" ") : "";
  const checkOffered = useRef(null);
  checkOffered.current = layout?.checkOffered;
  useEffect(() => {
    if (unknown) void checkOffered.current?.(unknown.split(" "));
  }, [unknown, layout?.editing]);
  const byKey = new Map(visible.map((item) => [keyOf(item), item]));
  const shown = all.filter(({ key }) => byKey.has(key));
  const sized = shown.some(({ size }) => size && size !== "auto");

  function group(entry) {
    return shown.filter((item) => item.pinned === entry.pinned && placeable(item.key));
  }
  function commit(entries, key) {
    const kept = entries.filter((item) => placeable(item.key));
    const next = ordered(items, kept, keyOf).filter((item) => byKey.has(item.key) && placeable(item.key));
    const title = titleOf(byKey.get(key));
    const position = next.findIndex((item) => item.key === key) + 1;
    layout.update({ [section]: kept, notice: t("pulse.boardMoved", { title, position, count: next.length }) });
  }
  function move(entry, target) {
    if (!entry || !target || target === entry || entry.pinned !== target.pinned || !placeable(target.key)) return;
    const peers = group(entry);
    const from = peers.indexOf(entry);
    const to = peers.indexOf(target);
    peers.splice(from, 1);
    peers.splice(to, 0, entry);
    let index = 0;
    commit(all.map((item) => item.pinned === entry.pinned && byKey.has(item.key) && placeable(item.key) ? peers[index++] : item), entry.key);
  }

  return <ul className="pulse-grid" aria-label={label} data-board-sized={sized || undefined}>
    {shown.map((entry) => {
      const { key } = entry;
      const item = byKey.get(key);
      const title = titleOf(item);
      const peers = group(entry);
      const position = peers.indexOf(entry);
      const tools = layout?.editing
        ? placeable(key) && <CardTools entry={entry} title={title} position={position} count={peers.length} pinnable={pinnable}
            drag={(event) => {
              drag.current = event ? key : null;
              if (event) {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", "");
              }
            }}
            move={(step) => {
              if (!peers[position + step]) return;
              focus.current = document.activeElement;
              move(entry, peers[position + step]);
            }}
            change={(patch) => {
              focus.current = document.activeElement;
              commit(all.map((row) => row === entry ? { ...row, ...patch } : row), key);
            }} />
        : entry.pinned && <span className="pulse-note">{t("pulse.boardPinned")}</span>;
      const props = {
        "data-board-size": sized ? entry.size : undefined,
        ...(layout?.editing && {
          onDragOver(event) {
            if (peers.some((peer) => peer.key === drag.current)) event.preventDefault();
          },
          onDrop(event) {
            const source = peers.find((peer) => peer.key === drag.current);
            if (!source) return;
            event.preventDefault();
            drag.current = null;
            move(source, entry);
          },
        }),
      };
      return children(item, tools, props, all.indexOf(entry));
    })}
  </ul>;
}
