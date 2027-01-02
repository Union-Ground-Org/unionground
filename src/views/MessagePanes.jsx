import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { GripVertical, PanelRight, X } from "lucide-react";
import { useLang } from "../lib/LanguageContext.jsx";
import { registerEscapeLayer } from "../lib/escapeLayers.js";
import "./message-panes.css";

const MIN_LIST = 240;
const LIST_STEP = 24;

// Measure the actual inbox: opening the site rail or zooming can take a
// column away without crossing the desktop viewport breakpoint.
export function useMessagePanes({ desktop, reading, writing = null, threadKey, showingThreads }) {
  const { t } = useLang();
  const workspace = useRef(null);
  const trigger = useRef(null);
  const restore = useRef(false);
  const closeButton = useRef(null);
  const drag = useRef(null);
  const id = useId();
  const [width, setWidth] = useState(0);
  const [preferred, setPreferred] = useState(280);
  const [collapsed, setCollapsed] = useState(false);
  const [expandedThread, setExpandedThread] = useState(null);
  useLayoutEffect(() => {
    const node = workspace.current;
    if (!node || !desktop) return;
    const measure = () => setWidth(node.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [desktop, showingThreads]);

  useLayoutEffect(() => {
    const node = workspace.current;
    if (!(reading || writing) || !node) return;
    // The alternate shell's phone layout shows the conversation in the page.
    if (!desktop) node.scrollIntoView?.({ block: "start" });
    else if (node.getBoundingClientRect().bottom > window.innerHeight) node.scrollIntoView?.({ block: "end" });
  }, [desktop, reading, writing, threadKey, showingThreads]);

  const split = desktop && width > 680;
  const sidebar = desktop && width >= 860;
  const wide = desktop && width >= 1080;
  const open = reading && !showingThreads && (wide ? !collapsed : expandedThread === threadKey);
  const overlay = open && !wide;
  const dismiss = useCallback(() => {
    if (wide) setCollapsed(true);
    setExpandedThread(null);
    restore.current = true;
  }, [wide]);

  useEffect(() => {
    if (wide || !reading || showingThreads || expandedThread !== threadKey) setExpandedThread(null);
  }, [wide, reading, showingThreads, expandedThread, threadKey]);

  useLayoutEffect(() => {
    if (restore.current) {
      restore.current = false;
      trigger.current?.focus();
    }
    if (!overlay) return;
    closeButton.current?.focus();
    return registerEscapeLayer(dismiss);
  }, [overlay, open, dismiss]);

  // Reserve the filter and Details tracks plus their gaps, a 360px
  // reading area and the splitter. A temporary clamp never loses a resize.
  const maxList = Math.min(460, width - (sidebar ? 208 : 0) - (wide && open ? 256 : 0) - 376);
  const clamp = (value) => Math.max(MIN_LIST, Math.min(value, maxList));
  const list = clamp(preferred);
  const divider = split && (
    <div className="message-divider" role="separator" tabIndex={0} aria-orientation="vertical"
      aria-label={t("inbox.resizeList")} aria-valuemin={MIN_LIST} aria-valuemax={maxList} aria-valuenow={list}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        drag.current = { x: event.clientX, list };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
          setPreferred(clamp(Math.round(drag.current.list + event.clientX - drag.current.x)));
        }
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={(event) => {
        const sizes = { ArrowLeft: list - LIST_STEP, ArrowRight: list + LIST_STEP, Home: MIN_LIST, End: maxList };
        if (!Object.hasOwn(sizes, event.key)) return;
        event.preventDefault();
        setPreferred(clamp(sizes[event.key]));
      }}
    ><span><GripVertical size={16} aria-hidden="true" /></span></div>
  );
  const toggle = (
    <button ref={trigger} type="button" className="message-details-toggle ug-msg-info-btn"
      aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => {
        if (open) dismiss();
        else if (wide) setCollapsed(false);
        else setExpandedThread(threadKey);
      }}>
      <PanelRight size={18} aria-hidden="true" />{t("altShell.msgDetails")}
    </button>
  );
  return {
    open, overlay, divider, toggle,
    grid: {
      ref: workspace,
      "data-layout": sidebar ? "columns" : split ? "split" : "stack",
      "data-details": open ? (wide ? "pinned" : "overlay") : undefined,
      "data-view": reading || writing ? "thread" : "list",
      style: { "--list-width": list + "px" },
    },
    detailsProps: { id, closeButton, dismiss },
  };
}

export function MessageDetails({ id, closeButton, dismiss, title, subtitle, initials, children }) {
  const { t } = useLang();
  return (
    <aside className="message-details" id={id} aria-label={t("altShell.msgAbout")}>
      <header>
        <strong>{t("altShell.msgDetails")}</strong>
        <button type="button" ref={closeButton} aria-label={t("altShell.msgCloseDetails")} onClick={dismiss}>
          <X aria-hidden="true" size={20} />
        </button>
      </header>
      <div className="message-details__identity">
        {initials && <span className="inbox-chip" aria-hidden="true">{initials}</span>}
        <strong>{title}</strong>
        <span>{subtitle}</span>
      </div>
      {children}
    </aside>
  );
}
