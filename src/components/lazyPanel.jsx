import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { holdFocusIn } from "../lib/focusAfterRemoval.js";
import { preloadableLazyView } from "../lib/memberShellPreload.js";
import { OptionalPartBoundary } from "./ChunkBoundary.jsx";

// A late panel must not suspend its page, reload it or take a draft down.
// `quiet` is for a panel every row of a list draws: no "Loading…" on each row,
// and one failed row says so for all of its list (`panelList`), with one Try
// again: the first, or the last where the list opens at its newest
// (`panelNewest`), so that it is in sight.
export function lazyPanel(load, name, { quiet = false } = {}) {
  let loaded = null;
  const parts = new Set();
  // Each row that failed, with its list and place, and the row that speaks for
  // each list. The place decides: rows can fail, and be loaded, in any order.
  const failedRows = new Map();
  const speakers = new Map();
  const tell = () => { for (const changed of parts) changed(); };
  const watch = (changed) => { parts.add(changed); return () => parts.delete(changed); };
  function choose(list) {
    let row = null, place = null;
    for (const [other, one] of failedRows) {
      if (one.list !== list || !one.place.current) continue;
      const later = place && Boolean(place.compareDocumentPosition(one.place.current) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (!place || later === one.newest) { row = other; place = one.place.current; }
    }
    speakers.set(list, row);
    tell();
  }
  const createPanel = () => preloadableLazyView(() => load().then((module) => {
    const Panel = name ? module[name] : module.default;
    loaded = module;
    tell();
    return { default: Panel };
  }));
  let current = { Panel: createPanel(), attempt: 0 };
  function DeferredPanel({ onPanelLoadFailed, panelStatusId, panelList = "", panelNewest = false, ...props }) {
    const { t } = useLang();
    // React.lazy remembers a rejection. Give the next open, preload or
    // explicit retry a fresh loader. Mounted siblings keep their own instance.
    const [shown, setShown] = useState(() => current);
    const { Panel, attempt } = shown;
    // Try again leaves with the message it stands in. Keep focus in the panel.
    const box = useRef(null);
    const [retried, setRetried] = useState(false);
    useLayoutEffect(() => (retried ? holdFocusIn(box.current) : undefined), [retried, shown]);
    const place = useRef(null);
    const again = useCallback(() => setShown(current), []);
    const speaks = useSyncExternalStore(watch, () => !quiet || speakers.get(panelList) === again);
    useEffect(() => () => { if (failedRows.delete(again)) choose(panelList); }, [again, panelList]);
    function retry() {
      setRetried(true);
      again();
      // A row that loads is out of this: its panel is not drawn anew again.
      const rows = [...failedRows.keys()];
      failedRows.clear();
      for (const row of rows) row();
    }
    function failed() {
      if (current === shown) current = { Panel: createPanel(), attempt: attempt + 1 };
      if (quiet) { failedRows.set(again, { list: panelList, newest: panelNewest, place }); choose(panelList); }
      onPanelLoadFailed?.();
    }
    const panel = (
      <OptionalPartBoundary key={attempt} onFail={failed} fallback={!speaks ? <span ref={place} hidden /> :
        <p ref={place} id={panelStatusId} className="panel-load-failed" role="alert">{t("app.shellPartLoadFailed")}{" "}
          <button type="button" className="dialog-secondary" onClick={retry}>{t("app.tryAgain")}</button>
          {/* A stale module can stay failed for this document. A new tab
              gets a fresh module map and leaves this page's drafts intact.
              Keep workspace hash navigation from intercepting the link. */}
          {attempt > 0 && <>
            {" "}{t("app.panelKeepDraft")}{" "}
            <a href={window.location.href} target="_blank" rel="noopener noreferrer"
              onClick={(event) => event.stopPropagation()}>{t("app.panelNewTab")}</a>
          </>}
        </p>
      }>
        <Suspense fallback={quiet && !retried ? null : <p id={panelStatusId} role="status">{t("pager.loading")}</p>}>
          <Panel {...props} />
        </Suspense>
      </OptionalPartBoundary>
    );
    return retried ? <div ref={box} style={{ display: "contents" }}>{panel}</div> : panel;
  }
  DeferredPanel.preload = () => current.Panel.preload();
  // Another export of the same module, drawn once this panel has loaded. The
  // panel alone says that the download is running or failed, so a list of
  // these does not repeat its message and Try again on every row.
  DeferredPanel.part = (partName) => function PanelPart(props) {
    const Part = useSyncExternalStore(watch, () => loaded)?.[partName];
    return Part ? <Part {...props} /> : null;
  };
  return DeferredPanel;
}
