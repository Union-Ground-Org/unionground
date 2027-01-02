import { createContext, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { catalogue } from "../../lib/i18n.js";
import { usePhoneWidth } from "../../lib/usePhoneWidth.js";
import { useAltShell } from "../../alt/altShellContext.js";
import { pageExplainerFor, tabSiblingKeys, toolsFor, withheldNeeds } from "./lookup.js";
import { useExplainerAccess } from "./access.js";
import { webPageId } from "./pageIds.js";
import { ReportProblem } from "./ReportProblem.jsx";
import "./pageExplainer.css";

// The About this page
// panel. One sentence on what the page is for is always shown; the page's
// tools, each with what it is for, open from "Tools on this page". The list
// is mounted only while open: its names are the page's own labels, and a
// second copy of every label on screen would make each one ambiguous to
// anything that finds a control by its words. The panel carries no heading,
// so the page's own h1 stays the first heading and keeps the focus
// WorkspacePages gives it on a page change. Nothing is stored.
// `view` is the view App really renders (Home for "today", nothing for
// "notFound"); the hat picks the hat's own entry and tools. A view that
// decides a deferred tab mounts it itself with `allowDeferred`, and
// `showTools={false}` when the tools are withheld on this account. `shell`
// overrides the shell's own entry (the new view's Work page shows the
// classic Tasks pages in its Tasks tab).
// `search` is the address's query, which can select another page in place
// (Settings and Rights show the learning editor for ?learning=manage). A
// tool that needs a capability is listed only while the page's own view
// grants it (./access.js), and a capability the view refuses is named under
// the purpose, so the panel says what access the missing tools need. A page
// the view replaces when it refuses a capability (a Coordination staff tab
// for a steward without the staff role) is explained as the page drawn.
// The tools' names and what each is for (about 140 kB of English,
// src/lib/i18n/pageExplainerTools.js) are not in the catalogue every cold load
// fetches before first paint. They load when a reader points at, focuses or
// presses "Tools on this page"; the purpose sentence stays in the catalogue.
let toolStrings = null;
function loadToolStrings() {
  toolStrings ??= import("../../lib/i18n/features/pageExplainerToolsStrings.js").then(() => true, () => {
    toolStrings = null; // a failed fetch is tried again at the next press
    return false;
  });
  return toolStrings;
}

// The member's
// Optional guide card sits inside the page's About this page panel, one help
// surface above the title. App provides { node, claim, owner, label }, the
// label being the card's name with its count ("Getting started, 0 of 7") or
// null when the slot holds no card; the page-level
// panel (WorkspacePages) claims it before paint, and App then leaves its own
// slot empty. A page with no panel never claims, so the card stays in that slot.
export const ExplainerGuideContext = createContext(null);

// Up to 600px the panel folds to its one sentence, with the tools and the
// member's guide one tap away each. Home keeps its panel as it is.
const PHONE_WIDTH = "(max-width: 600px)";
const phoneWidth = () => globalThis.matchMedia?.(PHONE_WIDTH) ?? null;
function onPhoneWidthChange(changed) {
  const query = phoneWidth();
  query?.addEventListener?.("change", changed);
  return () => query?.removeEventListener?.("change", changed);
}

// At phone width the work comes first: the panel stands after the page, in the
// markup too, so reading and focus follow what is seen. `children` keep their
// place in the tree, so a page is not rebuilt when the width changes.
export function PageWithHelp({ help, children }) {
  const last = usePhoneWidth();
  return <>{!last && help}{children}{last && help}</>;
}

export function PageExplainer({ pathname, search = "", hat = "member", view = null, shell = null, allowDeferred = false, showTools = true, guide = null }) {
  const altShell = useAltShell();
  const access = useExplainerAccess();
  const options = { view, shell: shell ?? (altShell ? "alt" : "classic"), allowDeferred, search, access };
  const entry = pageExplainerFor(pathname, hat || "member", options);
  if (!entry) return null;
  const reserve = tabSiblingKeys(entry, pathname, hat || "member", options);
  return <PageExplainerPanel key={`${entry.key}:${hat || "member"}`} entry={entry} hat={hat || "member"} showTools={showTools} guide={guide} reserve={reserve} />;
}

function PageExplainerPanel({ entry, hat, showTools, guide, reserve = [] }) {
  const { t } = useLang();
  const access = useExplainerAccess();
  const [open, setOpen] = useState(false);
  const toggleRef = useRef(null);
  const listId = useId();
  const guideId = useId();
  const guideToggleRef = useRef(null);
  const guideRegionId = useId();
  const [guideOpen, setGuideOpen] = useState(false);
  const narrow = useSyncExternalStore(onPhoneWidthChange, () => phoneWidth()?.matches === true, () => false);
  const last = usePhoneWidth();
  const folded = narrow && entry.key !== "home";
  const claimGuide = guide?.claim;
  const hasGuide = Boolean(guide?.node);
  useLayoutEffect(() => (hasGuide && claimGuide ? claimGuide(guideId) : undefined), [claimGuide, hasGuide, guideId]);
  const base = `pageExplainer.${entry.key}`;
  const tools = showTools ? toolsFor(entry, hat, access) : [];
  const withheld = showTools ? withheldNeeds(entry, hat, access) : [];
  // The page id a person reads out to support; not translated.
  const pageId = webPageId(entry);
  // The card the slot holds, once this panel owns it. Folded, it mounts only
  // while open, so a guide nobody opened is never counted as seen. A slot with
  // no name holds nothing to open (a finished guide) and gets no button.
  const ownGuide = hasGuide && guide.owner === guideId;
  const guideFolds = folded && ownGuide && Boolean(guide.label);
  // With tools, what is said about them and the page id wait with the list.
  const detailsFold = folded && tools.length > 0;
  const details = <>
    {withheld.map((need) => <p key={need} className="page-explainer__needs" data-explainer-needs={need}>{t(`pageExplainer.needs.${need}`)}</p>)}
    {pageId && <p className="page-explainer__page-id" data-page-id={pageId}>{t("pageExplainer.pageId", { id: pageId })}</p>}
  </>;
  // "loading", "failed" or "loaded" while the tool words are fetched; an open
  // list says which, never an empty box.
  const [toolStringsState, setToolStringsState] = useState("idle");
  const toolsWorded = tools.length === 0 || Object.hasOwn(catalogue.en, `${base}.${tools[0].id}.name`);
  const wordTools = () => {
    if (toolsWorded) return;
    setToolStringsState("loading");
    void loadToolStrings().then((loaded) => setToolStringsState(loaded ? "loaded" : "failed"));
  };
  const retryTools = () => {
    wordTools();
    toggleRef.current?.focus(); // the Try again row goes away; focus stays on the list's toggle
  };
  // Escape closes an open tools list and
  // returns focus to its toggle, as every other disclosure on the site does.
  // An Escape pressed inside the member's guide card is the card's own
  // (ledger 1390 (a)): the list stays open and focus stays in the card.
  const closeOnEscape = (event) => {
    if (event.key !== "Escape") return;
    if (guideFolds && guideOpen && event.target === guideToggleRef.current) {
      event.stopPropagation();
      setGuideOpen(false);
      return;
    }
    if (!open || event.target?.closest?.("[data-explainer-guide]")) return;
    event.stopPropagation();
    setOpen(false);
    toggleRef.current?.focus();
  };
  return <aside className={`page-explainer${folded ? " page-explainer--folded" : ""}${last ? " page-explainer--last" : ""}`} aria-label={t("pageExplainer.label")} data-page-explainer={entry.key} onKeyDown={closeOnEscape}>
    <div className="page-explainer__row">
      <div className="page-explainer__copy">
        <p className="page-explainer__kicker" aria-hidden="true">{t("pageExplainer.label")}</p>
        {/* The other tabs' sentences sit in the same grid cell,
            hidden and never read, so the card is as tall as the longest of
            them at this width and in this language and text size. */}
        {reserve.length > 0
          ? <div className="page-explainer__purpose-stack">
            <p className="page-explainer__purpose">{t(`${base}.purpose`)}</p>
            {reserve.map((key) => <p key={key} className="page-explainer__purpose page-explainer__purpose--reserve" aria-hidden="true">{t(`pageExplainer.${key}.purpose`)}</p>)}
          </div>
          : <p className="page-explainer__purpose">{t(`${base}.purpose`)}</p>}
        {!detailsFold && details}
      </div>
      {tools.length > 0 && <button ref={toggleRef} type="button" className="page-explainer__toggle" aria-expanded={open} aria-controls={open ? listId : undefined} onPointerEnter={wordTools} onFocus={wordTools} onClick={() => { wordTools(); setOpen((value) => !value); }}>
        {t("pageExplainer.toolsCount", { count: tools.length })}
      </button>}
      {guideFolds && <button ref={guideToggleRef} type="button" className="page-explainer__toggle" aria-expanded={guideOpen} aria-controls={guideOpen ? guideRegionId : undefined} onClick={() => setGuideOpen((value) => !value)}>
        {guide.label}
      </button>}
    </div>
    {detailsFold && open && details}
    {open && <ul id={listId} className="page-explainer__tools" aria-busy={toolsWorded || toolStringsState === "failed" ? undefined : "true"}>
      {!toolsWorded && toolStringsState !== "failed" && <li className="page-explainer__tool">
        <span className="page-explainer__tool-what" role="status">{t("pageExplainer.toolsLoading")}</span>
      </li>}
      {!toolsWorded && toolStringsState === "failed" && <li className="page-explainer__tool" data-explainer-tools-failed="">
        <span className="page-explainer__tool-what" role="alert">{t("pageExplainer.toolsFailed")}</span>
        <button type="button" className="page-explainer__toggle" onClick={retryTools}>{t("pageExplainer.toolsRetry")}</button>
      </li>}
      {toolsWorded && tools.map(({ id }) => <li key={id} className="page-explainer__tool">
        <span className="page-explainer__tool-name">{t(`${base}.${id}.name`)}</span>
        <span className="page-explainer__tool-what">{t(`${base}.${id}.what`)}</span>
      </li>)}
    </ul>}
    <ReportProblem page={pageId} />
    {ownGuide && (!guideFolds || guideOpen) && <div id={guideRegionId} className="page-explainer__guide" data-explainer-guide="">{guide.node}</div>}
  </aside>;
}
