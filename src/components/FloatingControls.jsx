import { AlertTriangle, ArrowUp, Check, Database, Eye, FileText, Laptop, Lightbulb, Maximize2, Menu, Minimize2, MessageCircleQuestion, MousePointerClick, Plus, RefreshCw, Shield, Target, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { BusyButton } from "./BusyControls.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { CompassSourceList } from "../features/compass/CompassSourceList.jsx";
import { COMPASS_HISTORY_LIMITS } from "../features/compass/historyLimits.js";
import { classifyDataTopics } from "../features/compass/dataTopics.js";
import { compassPageSuggestions } from "../features/compass/pageSuggestions.js";
import { suggestedQuestionRole } from "../features/compass/suggestedQuestions.js";
import { compassAssistantCatalogue, COMPASS_NO_SOURCE_KEYS } from "../lib/i18n/compassAssistant.js";
import { questionWithheldNotice } from "../features/compass/questionWithheld.js";
import { CompassAnswerActions } from "../features/compass/CompassAnswerActions.jsx";
import { useActionPlanner } from "../features/compass/useActionPlanner.js";
import { ActionPlanner } from "../features/compass/ActionPlanner.jsx";
import { usePlanLeaveGuard } from "../features/compass/usePlanLeaveGuard.jsx";
import { Button } from "./Button.jsx";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { captureSanitizedDiagnostic } from "../lib/deferredObservability.js";
import { useCompassDesktopFocus } from "../lib/compassCoveredFocus.js";
import { useModalIsolation } from "../lib/useModalIsolation.js";
import { returnFocusAfterModal } from "../lib/useTransitionPresence.js";
import { registerEscapeLayer } from "../lib/escapeLayers.js";
import { BrandMark } from "./BrandMark.jsx";
import { prefersReducedMotion } from "../lib/reducedMotion.js";
import { duringTypedTextWrite, useStepUpText } from "../lib/stepUpText.js";

// Union Ground names its assistant the Guide (internal ids still say Compass).
const GUIDE_NAME = "Union Ground Guide";

// Latest live Compass panel. A Strict Mode remount must not let the discarded
// mount's focus restore pull the question box back to the opener.
let assistantFocusGeneration = 0;

const memberPersona = {
  id: "member",
  name: "Darnell Foster",
  roleKey: "guide.roleMember",
  guidanceKey: "guide.guidanceMember",
};

// One persona per real staff plane, in STAFF_PLANES switcher order — the ids
// are the plane keys, and the names match the canon cast the fallback rosters
// and the prototype's vestigial ids agree on. No guest: no guest plane or
// role exists anywhere in the app.
const personas = [
  { id: "steward", name: "Sam Okafor", roleKey: "guide.roleSteward", tone: "blue", guidanceKey: "guide.guidanceSteward" },
  { id: "coordinator", name: "Jordan Patel", roleKey: "guide.roleGrievance", tone: "coral", guidanceKey: "guide.guidanceGrievance" },
  { id: "advisor", name: "Avery Nguyen", roleKey: "guide.roleAdvisor", tone: "gold", guidanceKey: "guide.guidanceAdvisor" },
  { id: "admin", name: "Alex Rivera", roleKey: "guide.roleAdmin", tone: "violet", guidanceKey: "guide.guidanceAdmin" },
  { id: "vp", name: "Taylor Morgan", roleKey: "guide.rolePresident", tone: "berry", guidanceKey: "guide.guidancePresident" },
];

const tourSteps = [
  { view: "today", path: "/m", titleKey: "nav.today", copyKey: "guide.tourCopyToday", target: ".home-ph, .home-greet" },
  { view: "messages", path: "/m/messages", titleKey: "nav.messages", copyKey: "guide.tourCopyMessages", target: ".inbox-panel" },
  { view: "cases", path: "/m/cases", titleKey: "nav.issues", copyKey: "guide.tourCopyCases", target: ".mcases-desk, .mcases-case, .mcases-head" },
  // The tour visits meetings rather than reports.
  { view: "events", path: "/m/events", titleKey: "nav.meetings", copyKey: "guide.tourCopyMeetings", target: ".events-screen, .screen" },
  { view: "rights", path: "/m/rights", titleKey: "nav.rights", copyKey: "guide.tourCopyRights", target: ".learn-dhero, .learn-hero" },
  { view: "search", path: "/m/search", titleKey: "nav.search", copyKey: "guide.tourCopySearch", target: ".search-box" },
];


// A true banner, not a takeover: one compact card
// with the greeting and a single way in. The three orientation facts stay
// desktop-only via the stylesheet, and the six-step tour CTA is gone from
// onboarding — the tour remains reachable from the preview guide for anyone
// who goes looking, but it no longer interrupts the first minute.
//
// The welcome, the preview guide and the tour mount open and close with the
// prototype modal's 200 ms fade (App holds each
// through useModalExit and passes `closing`): focus stays inside and every
// further dismissal or step is ignored until the surface has gone, and then
// focus goes back to the control that opened it.
function useClosingGuard(closing) {
  const closingRef = useRef(closing);
  closingRef.current = closing;
  return closingRef;
}

function useReturnFocusOnExit(returnFocusTarget, fallbackId) {
  const [opener] = useState(() => returnFocusTarget ?? document.activeElement);
  useEffect(() => () => {
    if ((opener !== document.body && returnFocusAfterModal(opener)) || !fallbackId) return;
    returnFocusAfterModal(document.getElementById(fallbackId), { preventScroll: true });
  }, [fallbackId, opener]);
  return opener;
}

export function DemoWelcome({ memberName, roleName, onExplore, inSession = false, closing = false, onTransitionEnd }) {
  const { t } = useLang();
  const layerRef = useRef(null);
  const startRef = useRef(null);
  const closingRef = useClosingGuard(closing);
  useModalIsolation(layerRef);
  useReturnFocusOnExit();

  useEffect(() => {
    if (!layerRef.current?.contains(document.activeElement)) startRef.current?.focus();
    function onKeyDown(event) {
      // A command palette opened above claims its Escape (preventDefault).
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      if (!closingRef.current) onExplore();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closingRef, onExplore]);

  return (
    <div ref={layerRef} className="demo-welcome-layer" role="presentation" data-state={closing ? "closing" : undefined} onTransitionEnd={onTransitionEnd}>
      <section className="demo-welcome demo-welcome--banner" role="dialog" aria-modal="true" aria-labelledby="demo-welcome-title" aria-describedby="demo-welcome-summary">
        <header className="demo-welcome__header">
          <BrandMark size={40} />
          <div>
            <span className="eyebrow">{t("demo.welcomeEyebrow")}</span>
            <h2 id="demo-welcome-title">{t("demo.welcomeTitle")}</h2>
            <p id="demo-welcome-summary">{t("demo.welcomeSummary", { name: memberName, role: roleName || t("demo.hatMember") })}</p>
          </div>
        </header>
        <div className="demo-welcome__facts">
          <DemoWelcomeFact icon={Database} title={t("demo.welcomeSampleTitle")}>{t("demo.welcomeSampleBody")}</DemoWelcomeFact>
          <DemoWelcomeFact icon={MousePointerClick} title={t("demo.welcomeTryTitle")}>{t("demo.welcomeTryBody")}</DemoWelcomeFact>
          <DemoWelcomeFact
            icon={RefreshCw}
            title={t(inSession ? "demo.welcomeSessionTitle" : "demo.welcomeResetTitle")}
          >
            {t(inSession ? "demo.welcomeSessionBody" : "demo.welcomeResetBody")}
          </DemoWelcomeFact>
        </div>
        <footer className="demo-welcome__actions">
          <button ref={startRef} type="button" className="dialog-primary" onClick={() => { if (!closing) onExplore(); }}>{t("demo.exploreAlone")}</button>
          {/* No support line: this deployment publishes no support mailbox
              (src/lib/publicContact.js). */}
        </footer>
      </section>
    </div>
  );
}

function DemoWelcomeFact({ icon: Icon, title, children }) {
  return (
    <section className="demo-welcome__fact">
      <span className="demo-welcome__fact-icon" aria-hidden="true"><Icon size={18} /></span>
      <div><h3>{title}</h3><p>{children}</p></div>
    </section>
  );
}

// castNames ({ hat: fullName }) renames the cast for the live SAMPLE demo,
// whose hats are the Tamarack persona accounts rather than this fixture cast. castHats (the hat
// keys this demo's switcher offers) keeps the cast to roles the guide's
// "close the guide and choose" hint can honour.
export function PreviewGuide({ onClose, onNavigate, onStartTour, closing = false, onTransitionEnd, castNames = null, castHats = null }) {
  const { t } = useLang();
  const [personaId, setPersonaId] = useDeviceParityState("guide.personaId", memberPersona.id);
  const named = (item) => ({ ...item, name: castNames?.[item.id] || item.name });
  const cast = personas.filter((item) => !castHats || castHats.includes(item.id)).map(named);
  const member = named(memberPersona);
  const persona = personaId === member.id ? member : cast.find((item) => item.id === personaId) || member;
  const avatar = persona.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
  const panelRef = useRef(null);
  const closeRef = useRef(null);
  // aria-modal was declared here long before it was honest: nothing trapped
  // focus or inerted the page behind the panel, so a keyboard user tabbed
  // straight through the dialog into covered controls (the
  // phone chip made this the tour's front door, which is what surfaced
  // it). Same isolation + Escape + initial-focus contract as DemoWelcome.
  const closingRef = useClosingGuard(closing);
  useModalIsolation(panelRef);
  const opener = useReturnFocusOnExit();
  useEffect(() => {
    if (!closingRef.current && !panelRef.current?.contains(document.activeElement)) closeRef.current?.focus();
    function onKeyDown(event) {
      // The tour may already be above this guide while the guide fades.
      if (event.key !== "Escape" || event.defaultPrevented || closingRef.current) return;
      event.preventDefault();
      onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closingRef, onClose]);
  // Mid-fade the guide takes no further step: no navigation, no tour, no
  // second close.
  const unlessClosing = (action) => (...args) => { if (!closing) action(...args); };
  const go = unlessClosing(onNavigate);
  return (
    <section ref={panelRef} className="guide-dialog" role="dialog" aria-modal="true" aria-label={t("guide.dialogLabel")} data-state={closing ? "closing" : undefined} onTransitionEnd={onTransitionEnd}>
      <header>
        <span className="guide-avatar" aria-hidden="true">{avatar}</span>
        <div><strong>{t("guide.rolePreviewTitle", { name: persona.name, role: t(persona.roleKey) })}</strong><small>{t("nav.today")}</small></div>
        <button type="button" ref={closeRef} aria-label={t("guide.close")} onClick={unlessClosing(onClose)}><X size={19} /></button>
      </header>
      <div className="guide-dialog__scroll">
        <GuideGroup icon={Lightbulb} title={t("guide.onThisPage")}>
          <div className="guide-line"><span>•</span><p>{t("guide.weekGlance")}</p><button type="button" onClick={() => go("today", "/m")}>{t("guide.showMe")}</button></div>
          <div className="guide-line"><span>•</span><p>{t("guide.shortcuts", { action: t("guide.open") })}</p></div>
        </GuideGroup>
        <GuideGroup icon={Target} title={t("guide.tryThis")}>
          <div className="guide-line"><Check size={16} /><p>{t("guide.openCases")}</p><button type="button" onClick={() => go("cases", "/m/cases")}>{t("guide.open")}</button></div>
          <div className="guide-line"><Check size={16} /><p>{t("guide.seeEvents")}</p><button type="button" onClick={() => go("events", "/m/events")}>{t("guide.open")}</button></div>
          <div className="guide-line"><Check size={16} /><p>{t("guide.seeWorkload")}</p><button type="button" onClick={() => go("workload", "/m/workload")}>{t("guide.open")}</button></div>
          <div className="guide-line"><Check size={16} /><p>{t("guide.seeForms")}</p><button type="button" onClick={() => go("forms", "/m/forms")}>{t("guide.open")}</button></div>
          <div className="guide-line"><Check size={16} /><p>{t("guide.manageSettings")}</p><button type="button" onClick={() => go("settings", "/m/settings")}>{t("guide.open")}</button></div>
        </GuideGroup>
        <GuideGroup icon={Eye} title={t("guide.browseRoles")}>
          <p className="persona-guidance" aria-live="polite">{t(persona.guidanceKey)}</p>
          <p>{t("guide.rolePreviewHint", { switchRole: t("demo.hatsLabel") })}</p>
          <div className="persona-list">
            {cast.map((item) => <button type="button" key={item.id} aria-pressed={personaId === item.id} onClick={unlessClosing(() => setPersonaId(item.id))}><i className={`dot dot--${item.tone}`} />{item.name} · {t(item.roleKey)}</button>)}
          </div>
        </GuideGroup>
        <button className="tour-link" type="button" onClick={unlessClosing(() => onStartTour(opener))}>▶ {t("guide.watchTour")}</button>
      </div>
    </section>
  );
}

export function GuidedTour({ onClose, onNavigate, closing = false, onTransitionEnd, returnFocusTarget }) {
  const { t } = useLang();
  const [stepIndex, setStepIndex] = useDeviceParityState("tour.stepIndex", 0);
  const [spotlight, setSpotlight] = useState(null);
  const layerRef = useRef(null);
  const stepHeading = useRef(null);
  const stepId = useId();
  const step = tourSteps[stepIndex];
  const closingRef = useClosingGuard(closing);
  useModalIsolation(layerRef);
  // The guide closes as the tour opens; its Watch button is no longer a
  // valid return target. Keep the original guide trigger across the handoff.
  useReturnFocusOnExit(returnFocusTarget, "main-content");

  // The heading takes focus in a layout effect. Listen before then so Escape
  // can dismiss the tour as soon as the heading is reachable.
  useLayoutEffect(() => {
    function onKeyDown(event) {
      // A layer above the tour can register its own Escape listener later.
      if (event.key !== "Escape" || event.defaultPrevented || layerRef.current?.closest("[inert]")) return;
      event.preventDefault();
      if (!closingRef.current) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closingRef, onClose]);

  useLayoutEffect(() => {
    stepHeading.current?.focus({ preventScroll: true });
  }, [stepIndex]);

  useEffect(() => {
    let frame = 0;
    let timer = 0;
    const target = () => step.target.split(",").map((selector) => document.querySelector(selector.trim())).find(Boolean);
    const measure = () => {
      const element = target();
      if (!element) { setSpotlight(null); return; }
      const rect = element.getBoundingClientRect();
      const pad = 8;
      const top = Math.max(8, rect.top - pad);
      const left = Math.max(8, rect.left - pad);
      setSpotlight({
        top,
        left,
        width: Math.max(0, Math.min(window.innerWidth - left - 8, rect.width + (pad * 2))),
        height: Math.max(0, Math.min(window.innerHeight - top - 8, rect.height + (pad * 2))),
      });
    };
    const settle = () => {
      const element = target();
      const reduced = prefersReducedMotion();
      element?.scrollIntoView?.({ block: "center", inline: "nearest", behavior: reduced ? "auto" : "smooth" });
      frame = window.requestAnimationFrame(() => { frame = window.requestAnimationFrame(measure); });
      timer = window.setTimeout(measure, reduced ? 0 : 360);
    };
    settle();
    const observer = typeof MutationObserver === "function" ? new MutationObserver(measure) : null;
    observer?.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [step.target]);

  function move(nextIndex) {
    if (closing) return;
    const next = tourSteps[nextIndex];
    setStepIndex(nextIndex);
    onNavigate(next.view, next.path);
  }

  return (
    <div ref={layerRef} className={`tour-layer${spotlight ? " tour-layer--focused" : ""}`} role="presentation" data-state={closing ? "closing" : undefined} onTransitionEnd={onTransitionEnd}>
      {spotlight && <div className="tour-spotlight" aria-hidden="true" style={{ top: spotlight.top, left: spotlight.left, width: spotlight.width, height: spotlight.height }} />}
      <section className="tour-dialog" role="dialog" aria-modal="true" aria-label={t("guide.tourLabel")}>
        <header><div><span className="eyebrow" id={`${stepId}-count`}>{t("guide.stepEyebrow", { current: stepIndex + 1, total: tourSteps.length })}</span><h2 key={stepIndex} ref={stepHeading} tabIndex={-1} aria-describedby={`${stepId}-count ${stepId}-copy`}>{t(step.titleKey)}</h2></div><button type="button" aria-label={t("guide.closeTour")} onClick={() => { if (!closing) onClose(); }}><X size={19} /></button></header>
        <p id={`${stepId}-copy`}>{t(step.copyKey)}</p>
        <progress value={stepIndex + 1} max={tourSteps.length} aria-label={t("guide.tourProgress", { current: stepIndex + 1, total: tourSteps.length })} />
        <div className="tour-actions">
          {/* blocked-control: the stepEyebrow above shows Step 1 of the tour. */}
          <button type="button" className="dialog-secondary" aria-describedby={`${stepId}-count`} disabled={stepIndex === 0} onClick={() => move(stepIndex - 1)}>{t("guide.back")}</button>
          {stepIndex < tourSteps.length - 1
            ? <button type="button" className="dialog-primary" onClick={() => move(stepIndex + 1)}>{t("guide.next")}</button>
            : <button type="button" className="dialog-primary" onClick={() => { if (!closing) onClose(); }}>{t("guide.finishTour")}</button>}
        </div>
      </section>
    </div>
  );
}

function GuideGroup({ icon: Icon, title, children }) {
  return (
    <section className="guide-group">
      <h3><Icon size={14} aria-hidden="true" /> {title}</h3>
      {children}
    </section>
  );
}

const SAVED_ANSWER_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// #9563: the question box asks what the worn hat's suggestions ask about, in
// the same three groups as the suggested questions (suggestedQuestionRole).
const COMPASS_PLACEHOLDER_KEYS = { member: "compass.placeholder", steward: "compass.placeholderSteward", admin: "compass.placeholderAdmin" };
const COMPASS_VIEWPORT_QUERIES = ["(min-width: 768px)", "(min-width: 1500px)"];
// Each of the fixed replies, with the website's wording in the same language
// (the reply is in the question's language, not the reader's).
const COMPASS_FIXED_NO_SOURCE_REPLIES = new Map(Object.values(compassAssistantCatalogue)
  .flatMap((catalogue) => [COMPASS_NO_SOURCE_KEYS.general, COMPASS_NO_SOURCE_KEYS.staff].map((key) => [catalogue[key], catalogue["compass.noSource.website"]])));

// Website presentation only: the server's fixed refusal can answer questions
// beyond contracts. Preserve real answers and any separate scope notices, and
// the refusal that names the member's Steward.
function compassAnswerText(message) {
  if (message.sources?.length || typeof message.body !== "string") return message.body;
  const [answer, ...notices] = message.body.split("\n");
  const website = COMPASS_FIXED_NO_SOURCE_REPLIES.get(answer.trim());
  return website ? [website, ...notices].join("\n") : message.body;
}

// Under a quoted contract stands the address of its documents page. Only
// that page becomes a link; any other address in an answer stays text.
function withDocumentLink(text) {
  const found = typeof text === "string" ? /https:\/\/unionground\.(?:org|net)(\/unions\/resources\?\S+)/u.exec(text) : null;
  if (!found) return text;
  return <>{text.slice(0, found.index)}<a href={found[1]} target="_blank" rel="noopener noreferrer">{found[0]}</a>{text.slice(found.index + found[0].length)}</>;
}

function compassViewport([rail, reflow]) {
  if (!rail?.matches) return "phone";
  return reflow?.matches ? "side-panel" : "workspace-overlay";
}

function compassViewportQueries() {
  if (typeof globalThis.window?.matchMedia !== "function") return [];
  return COMPASS_VIEWPORT_QUERIES.map((query) => window.matchMedia(query));
}

// The same three suggestions wear two shapes:
// a fresh chat gets icon rows; follow-up chips stay with the conversation.
const compassStarters = [
  { key: "compass.chipDiscipline", Icon: Shield },
  { key: "compass.chipGrievance", Icon: FileText },
  { key: "compass.chipTelework", Icon: Laptop },
];

// Compass answers that end a question before anything is saved.
const COMPASS_NOT_SAVED = new Set(["compass_paused", "question_withheld", "role_rate_limit", "shared_rate_limit", "compass_degraded"]);

// initialDraft pre-fills the composer (the Search screen's "Ask Compass about
// …" hand-off); the member still reviews and sends it themselves.
export function Assistant({ planAccess = null, sessionOperation = null, onClose, threads = [], onSend, initialDraft = "", searchTarget = null, demo = false, liveDemo = false, hat = "member", historyError = false, historyLoading = false, onRetryHistory = null, suggestions = null, staffDataAvailable = false, staffScope = null, pageHelp = null, originPage = null, answerActions = null, nudges = [], sourceArticles = [], onOpenSource = null }) {
  const { t, lang } = useLang();
  // REQ-UG-COMPASS-ROLE-SUGGESTED-QUESTIONS-20261001: the organization's
  // role list (App resolves the hat and language). null keeps the built-in
  // starters only for the local demo. A missing live list offers nothing.
  const roleSuggestions = Array.isArray(suggestions) ? suggestions.filter((item) => typeof item === "string" && item.trim()) : demo ? null : [];
  // Keep the same transcript, in-flight reply and draft when moving between
  // quick chat and the full page.
  const [fullPage, setFullPage] = useState(false);
  const planner = useActionPlanner(lang, hat === "steward" ? staffScope ?? hat : null,
    fullPage ? planAccess : null);
  const planning = fullPage && planner.open;
  const plannerEntry = useRef(null);
  const wasPlanning = useRef(false);
  useLayoutEffect(() => {
    if (wasPlanning.current && !planning) plannerEntry.current?.focus();
    wasPlanning.current = planning;
  }, [planning]);
  const viewLabel = t(fullPage ? "compass.quickChat" : "compass.fullPage");
  // 2A: opened from a known page, only the suggestions that fit it
  // (none when nothing does), whether or not page help is on.
  const pageTexts = compassPageSuggestions(roleSuggestions ?? compassStarters.map(({ key }) => t(key)), originPage);
  const starterRows = roleSuggestions
    ? pageTexts.map((text) => ({ key: text, text, Icon: MessageCircleQuestion }))
    : compassStarters.map(({ key, Icon }) => ({ key, text: t(key), Icon })).filter((row) => pageTexts.includes(row.text));
  const chipTexts = pageTexts;
  // REQ-UG-COMPASS-STAFF-DATA-ANSWERS-20261001: a staff hat in an
  // organization that turned figure answers on can ask about its own numbers.
  // The server decides the topics and refuses members; this only chooses the
  // request mode. A suggested question about figures pre-selects it.
  const [numbersMode, setNumbersMode] = useState(false);
  const numbersActive = staffDataAvailable && numbersMode;
  // App replaces staffScope whenever the backend, session,
  // organization, chapter, worn hat or figures permission changes. A figures
  // send compares the scope it was asked in with the latest one, so a late
  // reply or failure from an earlier scope is dropped without a word.
  const staffScopeRef = useRef(staffScope);
  staffScopeRef.current = staffScope;
  // The last figures failure: its scope, conversation and question, and
  // whether it happened while asking (before anything was saved), the one
  // case that offers a deliberate Try again.
  const [staffFailure, setStaffFailure] = useState(null);
  // REQ-UG-COMPASS-PAGE-AND-CASE-AWARE-HELP-20261001: page-aware quick
  // help. Only the page key is sent, and only while this is on; the server
  // ignores it unless the organization switch allows it.
  const [pageOn, setPageOn] = useState(true);
  const pageActive = Boolean(pageHelp?.key) && pageOn && !numbersActive;
  function chooseSuggestion(text) {
    setDraft(text);
    if (staffDataAvailable && classifyDataTopics(text).length) setNumbersMode(true);
  }
  // The phone fills the screen. On tablet and narrow desktop, Compass
  // covers part of the desk until the page can reflow at 1500px.
  const [viewport, setViewport] = useState(() => compassViewport(compassViewportQueries()));
  const workspaceOverlay = viewport === "workspace-overlay";
  const modal = fullPage || viewport === "phone" || workspaceOverlay;
  useEffect(() => {
    const queries = compassViewportQueries();
    const update = () => setViewport(compassViewport(queries));
    for (const query of queries) query.addEventListener?.("change", update);
    update();
    return () => {
      for (const query of queries) query.removeEventListener?.("change", update);
    };
  }, []);
  const [draft, setDraft] = useDeviceParityState("assistant.draft", initialDraft);
  const [busy, setBusy] = useState(false);
  const pausedId = useId();
  const unavailableId = useId();
  const composerRef = useRef(null);
  const sendRef = useRef(null);
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  // The question being answered right now, echoed as a user bubble before the
  // round-trip lands — without it the sheet sits blank for the whole request
  // and a sent question looks swallowed.
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  // Search-only degraded reply (the answer service was unreachable, retrieval
  // was not): the question and the verified sources it found, rendered from
  // local state because nothing was saved to the thread.
  const [degraded, setDegraded] = useState(null);
  // A refused request pauses this open composer. Closing and reopening it
  // permits a deliberate retry after an administrator restores Compass.
  const [paused, setPaused] = useState(false);
  // Polite completion channel for a send this panel just made. Saved history
  // never sets it, and leaving that thread clears it so the announcement is
  // not replayed. The text stays a short status: the answer and its sources
  // render outside this live region.
  const [answerReadyThreadId, setAnswerReadyThreadId] = useState(null);
  const answerWatchRef = useRef(null);
  const [historyOpen, setHistoryOpen] = useDeviceParityState("assistant.historyOpen", false);
  const [activeThreadId, setActiveThreadId] = useDeviceParityState("assistant.activeThreadId", threads[0]?.id || null);
  // New chat can keep the same null thread id, so identity alone cannot
  // invalidate an in-flight reply after the member leaves its conversation.
  const conversationGeneration = useRef(0);
  // A question typed before a step-up opens its own conversation again, unless
  // Compass was opened with another question or on another conversation.
  useStepUpText("compass", () => (draft.trim() ? { draft, threadId: activeThreadId } : null), (kept) => {
    if (initialDraft || searchTarget?.guideThreadId) return;
    setActiveThreadId(kept.threadId);
    setDraft(kept.draft);
  });
  useEffect(() => {
    if (!searchTarget?.guideThreadId) return;
    conversationGeneration.current += 1;
    setActiveThreadId(searchTarget.guideThreadId);
    setHistoryOpen(false);
    setError("");
    setDegraded(null);
  }, [searchTarget, setActiveThreadId, setHistoryOpen]);
  // A hand-off can arrive while the sheet is ALREADY open (desktop keeps the
  // page interactive beside the panel — Be heard's Send, Voting's poll
  // suggestion). useState only reads the prop on mount, so without this sync
  // the new draft would vanish while the sender screen reports success.
  // Gated on non-empty so App clearing its draft state on close never wipes
  // whatever the member is typing.
  useEffect(() => {
    if (initialDraft) setDraft(initialDraft);
  }, [initialDraft, setDraft]);
  // Keyboard tracking for the bottom sheet. Browsers that honor
  // interactive-widget=resizes-content shrink the layout viewport (and dvh)
  // themselves; iOS Safari does not, so the sheet reads the visualViewport
  // and lifts its own bottom edge by --keyboard-inset instead. Position, never
  // transform: the sheet is anchored with bottom/inset, so no translateY is
  // ever involved in keyboard handling.
  const layerRef = useRef(null);
  const sheetRef = useRef(null);
  const returnFocusRef = useRef(typeof document === "undefined" ? null : document.activeElement);
  // In the nonmodal panel, controls entirely under Compass leave the
  // tab order while the rest of the page stays interactive.
  useModalIsolation(layerRef, { active: modal });
  useCompassDesktopFocus(sheetRef, { active: !modal });
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!modal || !sheet || sheet.contains(document.activeElement)) return;
    const question = workspaceOverlay ? sheet.querySelector("input.guide2-input:not([disabled])") : null;
    (question || sheet).focus();
  }, [modal, workspaceOverlay]);
  useEffect(() => {
    const opener = returnFocusRef.current;
    const generation = ++assistantFocusGeneration;
    let timer = 0;
    return () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (generation !== assistantFocusGeneration) return;
        if (typeof document === "undefined") return;
        if (opener?.isConnected && opener !== document.body && opener !== document.documentElement) opener.focus();
        else document.getElementById("main-content")?.focus();
      }, 0);
    };
  }, []);
  // The shared Escape stack decides who answers: in modal mode the sheet
  // is a modal layer, so a dialog or palette opened above it wins the key and
  // the sheet (and its unsent draft) stays untouched; on the non-modal rail
  // panel it only receives Escape when no modal layer is registered. App
  // passes a fresh inline onClose each render, so the layer reads it through
  // a ref: re-registering would move the sheet above a palette opened later.
  // Register before paint: the committed panel can already receive keyboard
  // input while passive effects are still waiting to run.
  // Closing Compass ends the plan it holds. On a phone an in-app move
  // (Back) closes Compass too; beside the desk only a change of hat, chapter
  // or site view ends the plan, and an ordinary page change asks nothing.
  const planGuard = usePlanLeaveGuard(planner, Boolean(planAccess && !planAccess.temporary),
    (move) => viewport === "phone" || Boolean(move.scopeChange));
  const closeCompass = (...kept) => planGuard.leave(() => onClose(...kept));
  const onCloseRef = useRef(closeCompass);
  onCloseRef.current = closeCompass;
  const exitPlanner = useRef(planner.exit);
  exitPlanner.current = planner.exit;
  useLayoutEffect(() => registerEscapeLayer(() => {
    if (planning) exitPlanner.current();
    else if (fullPage) setFullPage(false);
    else onCloseRef.current();
    return undefined;
  }, { modal }), [modal, fullPage, planning]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const sheet = sheetRef.current;
    if (!viewport || !sheet) return undefined;
    const update = () => {
      // Pinch-zoom also shrinks visualViewport.height — with no keyboard in
      // sight. Treat a zoomed viewport as keyboard-closed rather than launch
      // the sheet up the screen for exactly the users who zoom.
      const zoomed = viewport.scale > 1.01;
      const keyboard = zoomed
        ? 0
        : Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      sheet.style.setProperty("--keyboard-inset", `${Math.round(keyboard)}px`);
      // iOS pans the visual viewport when the keyboard opens; a takeover
      // pinned to layout-coordinate 0 would leave its header above the
      // visible area, so the top edge follows offsetTop (sol Medium on
      // f13e07ba3).
      sheet.style.setProperty("--viewport-top", `${Math.round(zoomed ? 0 : viewport.offsetTop)}px`);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  const activeThread = threads.find((thread) => thread.id === activeThreadId);
  const threadUnavailable = Boolean(searchTarget?.guideThreadId === activeThreadId && activeThreadId && !activeThread && !historyLoading);
  const visibleMessages = activeThread?.messages || [];
  // Self-cancelling echo: the moment the saved exchange arrives in `threads`
  // the persisted copy of the question renders, so the echo must stop — even
  // when the snapshot and the resolve land in different React batches, which
  // is why clearing `pending` in finally alone is not enough.
  // The echo is also scoped to the thread it was sent from (sol finding,
  // 2026-08-08): New Chat and history switching stay enabled while a request
  // is in flight, and an unscoped echo would follow the member into the other
  // conversation — suppressing the starter rows there and faking a message
  // that thread never held.
  const pendingThreadRef = useRef(null);
  const pendingEcho = pending
    && (activeThreadId ?? null) === pendingThreadRef.current
    && !visibleMessages.some((message) => message.role === "user" && message.body === pending) ? pending : "";
  const normalizeQuestion = (text) => String(text).trim().replace(/\s+/g, " ").toLowerCase();
  const askedQuestions = new Set([
    ...visibleMessages.filter((message) => message.role === "user").map((message) => message.body),
    pendingEcho,
    degraded?.question,
  ].filter(Boolean).map(normalizeQuestion));
  const followUpQuestions = chipTexts.filter((text) => !askedQuestions.has(normalizeQuestion(text)));
  // Pin the conversation to its newest entry: the send echo, the typing
  // line and the saved answer all land below the fold of a filled sheet, and
  // without this the member reads a stale exchange while the reply renders
  // off-screen. Two guards keep the pin polite: a member who scrolled up to
  // read history is only pulled down by their OWN send (the echo), never by
  // a late answer landing; and smooth animation is skipped on first paint,
  // thread switches (animating a whole conversation reads as replay) and
  // under prefers-reduced-motion — scrollTo's behavior argument is not
  // covered by the CSS reduced-motion rule, so the check must live here.
  const chatRef = useRef(null);
  const chatSettledRef = useRef(false);
  const lastThreadRef = useRef(activeThreadId);
  const nearBottomRef = useRef(true);
  const scrolledSearchTargetRef = useRef(null);
  useEffect(() => {
    const chat = chatRef.current;
    if (!chat) return;
    const threadSwitched = lastThreadRef.current !== activeThreadId;
    lastThreadRef.current = activeThreadId;
    const fresh = !chatSettledRef.current || threadSwitched;
    chatSettledRef.current = true;
    if (searchTarget?.guideThreadId === activeThreadId && searchTarget.messageId && scrolledSearchTargetRef.current !== searchTarget) {
      const match = Array.from(chat.querySelectorAll("[data-guide-message-id]"))
        .find((element) => element.dataset.guideMessageId === searchTarget.messageId);
      if (match) {
        scrolledSearchTargetRef.current = searchTarget;
        match.scrollIntoView?.({ block: "center", behavior: "auto" });
        nearBottomRef.current = false;
        return;
      }
    }
    if (!fresh && !pendingEcho && !nearBottomRef.current) return;
    const reduceMotion = prefersReducedMotion();
    const behavior = fresh || reduceMotion ? "auto" : "smooth";
    nearBottomRef.current = true;
    if (typeof chat.scrollTo === "function") chat.scrollTo({ top: chat.scrollHeight, behavior });
    else chat.scrollTop = chat.scrollHeight;
  }, [visibleMessages.length, pendingEcho, busy, error, degraded, paused, activeThreadId, searchTarget]);
  useEffect(() => {
    if (answerReadyThreadId && answerReadyThreadId !== activeThreadId) setAnswerReadyThreadId(null);
  }, [activeThreadId, answerReadyThreadId]);
  // Announce only after this send's new assistant message is on screen and
  // the waiting status has cleared. A thread switch, a stale generation, or
  // an error, pause or degraded reply drops the watch instead.
  useEffect(() => {
    const watch = answerWatchRef.current;
    if (!watch || watch.generation !== conversationGeneration.current) {
      answerWatchRef.current = null;
      return;
    }
    const threadId = watch.adoptedThreadId || watch.originThreadId;
    // The member left this conversation. Drop the watch so coming back to a
    // saved transcript does not announce it as a new completion.
    if (threadId && activeThreadId !== threadId) {
      answerWatchRef.current = null;
      return;
    }
    if (!threadId || busy || pending) return;
    if (error || paused || degraded) {
      answerWatchRef.current = null;
      return;
    }
    const fresh = visibleMessages.some((message) => message.role === "assistant" && !watch.knownIds.includes(String(message.id)));
    if (!fresh) return;
    answerWatchRef.current = null;
    setAnswerReadyThreadId(threadId);
  }, [visibleMessages, busy, pending, error, paused, degraded, activeThreadId]);
  function submit(event) {
    return runBusyWrite(busyWriteRef, "assistant", () => submitNow(event), event);
  }

  // The same synchronous lock as Send: a double press, or Send and Try again
  // together, asks once. Nothing retries on its own.
  // Rendered only while staffRetry names the failed question.
  function retryStaffQuestion(event) {
    const { question } = staffRetry;
    return runBusyWrite(busyWriteRef, "assistant", () => sendQuestion(question, true), event);
  }

  async function submitNow(event) {
    event.preventDefault();
    return sendQuestion(draft.trim(), false);
  }

  async function sendQuestion(question, retry) {
    // A second Enter while the model is answering bills a second completion
    // and saves a duplicate exchange to the thread.
    if (!question || busy || paused || threadUnavailable) return;
    setError("");
    setStaffFailure(null);
    setDegraded(null);
    setAnswerReadyThreadId(null);
    setBusy(true);
    setPending(question);
    const originThreadId = activeThreadId ?? null;
    pendingThreadRef.current = originThreadId;
    const sentGeneration = conversationGeneration.current;
    const sentStaffScope = numbersActive ? staffScope : null;
    const staffStale = () => Boolean(sentStaffScope) && sentStaffScope !== staffScopeRef.current;
    answerWatchRef.current = {
      generation: sentGeneration,
      originThreadId: activeThreadId ?? null,
      adoptedThreadId: null,
      knownIds: visibleMessages.filter((message) => message.role === "assistant").map((message) => String(message.id)),
    };
    const dropAnswerWatch = () => {
      if (answerWatchRef.current?.generation === sentGeneration) answerWatchRef.current = null;
    };
    try {
      const threadId = await duringTypedTextWrite("compass",
        () => onSend(question, activeThreadId, visibleMessages, numbersActive ? { mode: "staff_data" } : pageActive ? { page: pageHelp.key } : undefined),
        { sent: (typed) => typed.draft.trim() === question, refused: (failure) => COMPASS_NOT_SAVED.has(failure?.code) });
      if (sessionOperation && !sessionOperation.isCurrent()) { dropAnswerWatch(); return; }
      if (staffStale()) { dropAnswerWatch(); return; }
      if (sentGeneration !== conversationGeneration.current) { dropAnswerWatch(); return; }
      if (answerWatchRef.current?.generation === sentGeneration) {
        answerWatchRef.current.adoptedThreadId = threadId || activeThreadId || null;
      }
      // Adopting the created thread must carry the echo's scope with it, or
      // the echo vanishes for the gap between the id landing and the saved
      // exchange arriving in `threads`.
      if (threadId) { pendingThreadRef.current = threadId; setActiveThreadId(threadId); }
      // The cleared box disables Send, and a browser drops focus
      // from a disabled control to the page. A mouse send hands focus back to
      // the composer, as Enter keeps it there, but only while it is still on
      // Send: a member who moved on while waiting keeps their place.
      if (sendRef.current && document.activeElement === sendRef.current) composerRef.current?.focus();
      // A retried question clears the box only if it still holds that question.
      if (retry) setDraft((current) => (current.trim() === question ? "" : current));
      else setDraft("");
    } catch (submitError) {
      dropAnswerWatch();
      if (sessionOperation && !sessionOperation.isCurrent()) return;
      // The scope changed while this figures question was out. Its
      // failure, refusal or pause belonged to that scope; say nothing and
      // keep whatever is typed now.
      if (staffStale() || submitError?.code === "compass_scope_changed") return;
      // A degraded reply is not a failure to hide: the verified sources are
      // shown with a plain notice, the question stays in the composer for a
      // retry, and only the sanitized shape leaves the browser.
      if (submitError?.code === "compass_degraded" && Array.isArray(submitError.sources) && submitError.sources.length > 0) {
        if (sentGeneration !== conversationGeneration.current) return;
        captureSanitizedDiagnostic({ kind: "guide_reply_degraded", code: submitError.degraded, name: submitError?.name });
        setDegraded({ question, sources: submitError.sources, scopeNotices: submitError.scopeNotices });
        return;
      }
      // Request failures belong to the conversation that asked. A pause is
      // global, so an authoritative refusal still disables this open panel
      // even if search or history selected another conversation meanwhile.
      if (submitError?.code !== "compass_paused" && sentGeneration !== conversationGeneration.current) return;
      // Never paint submitError.message: every rejection this path can produce
      // carries an untranslated English one (guideApi's own sentences, an
      // api/guide.js curated gateway/rate-limit body, or a bare fetch
      // TypeError), so the catalogue sentence is the member's copy and only the
      // sanitized failure shape leaves the browser.
      captureSanitizedDiagnostic({ kind: "guide_reply_failure", code: submitError?.code, name: submitError?.name });
      if (submitError?.code === "compass_paused") setPaused(true);
      else if (submitError?.code === "question_withheld") setError(questionWithheldNotice(t, submitError));
      else if (submitError?.code === "role_rate_limit") setError(t("inbox.compassBriefFailure.roleLimit"));
      else if (submitError?.code === "shared_rate_limit") setError(t("inbox.compassBriefFailure.sharedLimit"));
      else if (numbersActive && ["staff_required", "feature_disabled", "no_data_topic"].includes(submitError?.code)) setError(t(`compass.numbers.${submitError.code}`));
      // The question stays in the box, so the notice says how to retry.
      else setError(t("guide.errorAnswerRetry"));
      if (sentStaffScope && submitError?.code !== "compass_paused") {
        setStaffFailure({ scope: sentStaffScope, threadId: originThreadId, question, retry: submitError?.compassStage === "reply" && !submitError?.code });
      }
    } finally {
      if (!sessionOperation || sessionOperation.isCurrent()) { setBusy(false); setPending(""); }
    }
  }
  // A figures failure shows only in the scope it happened in. Try again is
  // offered only for a failure while asking, in the same scope, conversation
  // and Our numbers mode.
  const staffFailureCurrent = Boolean(staffFailure) && staffFailure.scope === staffScope;
  const shownError = staffFailure && !staffFailureCurrent ? "" : error;
  const staffRetry = staffFailureCurrent && staffFailure.retry && numbersActive && activeThreadId === staffFailure.threadId ? staffFailure : null;
  const openSource = onOpenSource && ((target) => {
    // A citation takes the reader out of Compass. Release the workspace
    // when the panel would otherwise keep the destination inert.
    if (workspaceOverlay) planGuard.leave(() => { onClose(); onOpenSource(target); });
    else if (viewport === "phone") planGuard.leave(() => { setFullPage(false); onOpenSource(target); });
    else { setFullPage(false); onOpenSource(target); }
  });
  // Forwarding an answer closes Compass; staying forwards nothing.
  const planSafeActions = answerActions?.forward ? { ...answerActions,
    forward: (...answer) => new Promise((resolve, reject) => {
      planGuard.leave(() => Promise.resolve(answerActions.forward(...answer)).then(resolve, reject), () => resolve(false));
    }) } : answerActions;

  return (
    <div
      ref={layerRef}
      className={workspaceOverlay ? "assistant-scrim" : undefined}
      role="presentation"
      onMouseDown={workspaceOverlay ? (event) => {
        if (event.target === event.currentTarget) closeCompass(draft);
      } : undefined}
    >
    <section ref={sheetRef} className={fullPage ? "assistant assistant--full" : "assistant"} role="dialog" aria-label={GUIDE_NAME} aria-modal={modal || undefined} tabIndex={-1}>
      {planning ? <ActionPlanner planner={planner} /> : <>
      <header>
        <button type="button" aria-label={t("guide.openConversations")} aria-pressed={historyOpen} onClick={() => setHistoryOpen((open) => !open)}><Menu size={22} /></button>
        <div><span className="eyebrow">Compass</span><strong>{activeThread?.title || t(threadUnavailable ? "guide.conversationUnavailable" : "guide.newChat")}</strong></div>
        {/* One close affordance only: minimize
            and close were the same onClose handler wearing two icons, and on
            the full-screen phone takeover a fake window-chrome trio read as
            desktop clutter. */}
        <div className="assistant__tools">
          <button type="button" aria-label={viewLabel} title={viewLabel}
            onClick={() => { setHistoryOpen(false); setFullPage(!fullPage); }}>
            {fullPage ? <Minimize2 size={20} /> : <Maximize2 size={20} />}
          </button>
          <button type="button" aria-label={t("guide.newChat")} onClick={() => { conversationGeneration.current += 1; setActiveThreadId(null); setDraft(""); setError(""); setDegraded(null); setHistoryOpen(false); }}><Plus size={20} /></button>
          <button type="button" aria-label={t("guide.closeAssistant")} onClick={() => closeCompass()}><X size={20} /></button>
        </div>
      </header>
      {historyOpen && <aside className="assistant-history" aria-label={t("guide.conversationHistory")}>
        <strong>{t("guide.conversationHistory")}</strong>
        {!demo && <p>{t("guide.historyLimits", COMPASS_HISTORY_LIMITS)}</p>}
        {threads.length ? threads.map((thread) => <button type="button" aria-pressed={thread.id === activeThreadId} key={thread.id} onClick={() => { conversationGeneration.current += 1; setActiveThreadId(thread.id); setDegraded(null); setHistoryOpen(false); }}>{thread.title}</button>) : <p>{t(demo ? "guide.noConversationsDemo" : "guide.noConversations")}</p>}
      </aside>}
      {/* UX-UG-COMPASS-CHAT-SCROLL-REGION-NOT-KEYBOARD-REACHABLE-20261108
          (#7472): a scrolling conversation must be reachable by keyboard
          (Axe scrollable-region-focusable). tabIndex 0 only adds a tab stop;
          nothing moves focus here, so the composer keeps it. */}
      <section className="assistant-chat" tabIndex={0} aria-label={t("guide.conversation")} ref={chatRef} onScroll={(event) => { const el = event.currentTarget; nearBottomRef.current = el.scrollHeight - el.clientHeight - el.scrollTop < 140; }}>
      {historyLoading && <p className="assistant__error" role="status">{t("guide.historyLoading")}</p>}
      {threadUnavailable && <p id={unavailableId} className="assistant__error" role="status">{t("guide.conversationUnavailable")}</p>}
      {historyError && <div className="assistant__error" role="alert">
        <p>{t("guide.historyFailed")}</p>
        <BusyButton className="dialog-primary" type="button" pending={historyLoading} onClick={onRetryHistory}>{t("app.tryAgain")}</BusyButton>
      </div>}
        <div className="guide2-hero">
          <strong>{GUIDE_NAME} <span className="guide2-hero__badge">{t(demo ? "compass.badgeDemo" : "compass.badge")}</span></strong>
          <p>{t(demo ? "compass.subtitleDemo" : "compass.subtitle")}</p>
        </div>
        {fullPage && hat === "steward" && (
          <Button ref={plannerEntry} variant="secondary" icon={<Target size={18} />} onClick={planner.enter}>{planner.copy.enter}</Button>
        )}
        {/* REQ-UG-COMPASS-CONTEXTUAL-NUDGES-20261001: attention signals the
            server counted for this person; choosing one only fills the box. */}
        {fullPage && nudges.length > 0 && (
          <div className="compass-chips compass-nudges" role="group" aria-label={t("compass.nudge.groupLabel")}>
            {nudges.map((nudge) => (
              /* blocked-control: the live compass.pausedNotice in this conversation explains the pause. */
              <button type="button" key={nudge.id} className={nudge.urgent ? "compass-nudges__urgent" : undefined} disabled={paused} aria-describedby={paused ? pausedId : undefined} onClick={() => setDraft(nudge.prompt)}>
                {nudge.urgent && <AlertTriangle size={14} aria-hidden="true" />}
                {nudge.label}
              </button>
            ))}
          </div>
        )}
        {visibleMessages.length
          ? visibleMessages.map((message) => {
              return (
                /* assistant-message--* stays alongside guide2-msg--*: the
                   production e2e (scripts/browserbase-production-e2e.mjs)
                   locates answers via .assistant-message--assistant. All
                   styling now lives on the guide2- classes. */
                <article className={`assistant-message assistant-message--${message.role} guide2-msg guide2-msg--${message.role}`} key={message.id} data-guide-message-id={message.id}>
                  <span className="visually-hidden">{message.role === "assistant" ? "Compass" : t("guide.you")}</span>
                  {message.role === "assistant"
                    ? <div className="guide2-msg__bubble"><p>{withDocumentLink(compassAnswerText(message))}</p></div>
                    : <p>{message.body}</p>}
                  {message.role === "assistant" && <CompassSourceList sources={message.sources} articles={sourceArticles} onOpen={openSource} />}
                  {/* REQ-UG-COMPASS-ACTION-OFFERS-20261001: offers only on a
                      saved answer; pinning needs its persisted id. */}
                  {planSafeActions && message.role === "assistant" && (
                    <CompassAnswerActions message={message} actions={SAVED_ANSWER_ID.test(String(message.id)) ? planSafeActions : { ...planSafeActions, pin: null }} />
                  )}
                </article>
              );
            })
          : pendingEcho || degraded || threadUnavailable ? null : (
            <>
              {/* Starters fill the composer draft, never auto-send: the member
                  reviews the question before it bills a completion — the same
                  contract as the chip rail. */}
              {fullPage && starterRows.length > 0 && <div className="compass-starters" role="group" aria-label={t("compass.chipsLabel")}>
                {starterRows.map(({ key, text, Icon }) => (
                  /* blocked-control: the live compass.pausedNotice in this conversation explains the pause. */
                  <button type="button" key={key} disabled={paused} aria-describedby={paused ? pausedId : undefined} onClick={() => chooseSuggestion(text)}>
                    <Icon size={18} aria-hidden="true" />
                    <span>{text}</span>
                  </button>
                ))}
              </div>}
            </>
          )}
        {pendingEcho && (
          /* guide2-msg--pending is a test/e2e hook with no paint rule: the
             echo must not dim member-typed text below an audited pair. */
          <article className="assistant-message assistant-message--user guide2-msg guide2-msg--user guide2-msg--pending">
            <span className="visually-hidden">{t("guide.you")}</span>
            <p>{pendingEcho}</p>
          </article>
        )}
        {degraded && (
          <>
            <article className="assistant-message assistant-message--user guide2-msg guide2-msg--user">
              <span className="visually-hidden">{t("guide.you")}</span>
              <p>{degraded.question}</p>
            </article>
            {/* role=status, not alert: the sources are the content, the notice
                explains why there is no answer, and neither should interrupt. */}
            <article className="assistant-message assistant-message--assistant guide2-msg guide2-msg--assistant guide2-msg--degraded" role="status">
              <span className="visually-hidden">{GUIDE_NAME}</span>
              <div className="guide2-msg__bubble"><p>{t("guide.degradedNotice")}</p>{degraded.scopeNotices?.map((notice) => <p key={notice}>{notice}</p>)}</div>
              <CompassSourceList sources={degraded.sources} articles={sourceArticles} onOpen={openSource} />
            </article>
          </>
        )}
        {busy && <p className="guide2-typing" role="status">{t("compass.thinking")}</p>}
        {shownError && (staffRetry
          ? <div className="assistant__error" role="alert">
            <p>{shownError}</p>
            {/* Any new send withdraws this offer, and Send's lock refuses a
                second press, so it is never shown while a question is out. */}
            <button className="dialog-primary" type="button" onClick={retryStaffQuestion}>{t("app.tryAgain")}</button>
          </div>
          : <p className="assistant__error" role="alert">{shownError}</p>)}
        {paused && <p id={pausedId} className="assistant__error" role="status">{t("compass.pausedNotice")}</p>}
        {fullPage && (visibleMessages.length > 0 || pendingEcho) && followUpQuestions.length > 0 && (
          <div className="compass-chips compass-followups" role="group" aria-label={t("compass.chipsLabel")}>
            {followUpQuestions.map((text) => /* blocked-control: the live compass.pausedNotice above explains the pause. */ <button type="button" key={text} disabled={paused} aria-describedby={paused ? pausedId : undefined} onClick={() => chooseSuggestion(text)}>{text}</button>)}
          </div>
        )}
        {/* One safety/disclosure note follows the exchange in its scroll
            region, rather than a second notice under an empty introduction. */}
        <p className="compass-disclosure-note">
          <span>{t(demo ? "guide.aiNoticeDemo" : liveDemo ? "guide.aiNoticeLiveDemo" : "guide.aiNotice")}</span>{" "}
          <span>{t("guide.safetyNotice")}</span>{" "}
          <a href="/ai-disclosure" target="_blank" rel="noreferrer">{t("compass.providerDisclosure")}</a>
        </p>
      </section>
      {answerReadyThreadId && answerReadyThreadId === activeThreadId && (
        <p className="visually-hidden" role="status" aria-live="polite">{t("compass.answerReady")}</p>
      )}
      <form className="guide2-composer" onSubmit={submit}>
        {(staffDataAvailable || pageHelp?.key) && (
          <div className="compass-chips compass-mode" role="group" aria-label={t("compass.numbers.groupLabel")}>
            {pageHelp?.key && !numbersActive && (
              /* blocked-control: the live compass.pausedNotice in this conversation explains the pause. */
              <button type="button" aria-pressed={pageActive} disabled={paused} aria-describedby={paused ? pausedId : undefined} onClick={() => setPageOn((on) => !on)}>
                {t("compass.page.toggle", { page: pageHelp.label })}
              </button>
            )}
            {staffDataAvailable && (
              /* blocked-control: the live compass.pausedNotice in this conversation explains the pause. */
              <button type="button" aria-pressed={numbersActive} disabled={paused} aria-describedby={paused ? pausedId : undefined} onClick={() => setNumbersMode((on) => !on)}>
                {t("compass.numbers.toggle")}
              </button>
            )}
            {numbersActive && <span className="compass-mode__note">{t("compass.numbers.note")}</span>}
          </div>
        )}
        <div className="guide2-composer__row">
          {/* 16px font is load-bearing: it keeps iOS Safari from zooming the
              sheet when the input focuses. */}
          <input ref={composerRef} className="guide2-input" type="text" name="compass-question" autoComplete="off" aria-label={t("compass.askAria")} value={draft} disabled={paused} onChange={(event) => setDraft(event.target.value)} placeholder={t(COMPASS_PLACEHOLDER_KEYS[suggestedQuestionRole(hat)])} />
          <BusyButton ref={sendRef} type="submit" className="guide2-send" aria-label={t("guide.send")} aria-busy={busy || undefined} pending={busy} aria-describedby={paused ? pausedId : threadUnavailable ? unavailableId : undefined} disabledReason={!paused && !threadUnavailable ? t("guide.questionNeeded") : null} disabled={!draft.trim() || paused || threadUnavailable}><ArrowUp size={20} aria-hidden="true" /></BusyButton>
        </div>
      </form>
      </>}
    </section>
    {planGuard.question}
    </div>
  );
}
