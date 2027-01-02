import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BellRing, CalendarDays, FolderKanban, Scale, Vote } from "lucide-react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { isFeatureEnabled } from "../../lib/featureSwitches.js";
import { useGroupTimeZones } from "../../lib/groupTimeZones.js";
import { homeEventWhen, homeRelevantEvents, homeViewerTimeZone } from "../../lib/homeFeed.js";
import { isUpcomingMemberEvent } from "../../lib/eventModel.js";
import { WELCOME_BACK_RPC, WELCOME_BACK_SWITCH, normalizeWelcomeBack, readHomeReturnDay, resolveWelcomeBackStep } from "./welcomeBack.js";
import "./welcomeBack.css";

// REQ-UG-REACTIVATION-WELCOME-BACK-20261001: web half. The server keeps one
// last-active date per account and nothing else; the RPC records today and
// answers whether this visit follows a long absence.
// BUG-UG-WELCOME-BACK-ACTIVITY-CACHE-20261002: two separate caches.
//   * Display and dismissal live in sessionStorage per account and
//     organization, so a dismissed welcome stays dismissed for the visit.
//   * The activity mark lives in localStorage as the personal day last sent,
//     so activity is recorded at most once per day, and a tab left open across
//     days records again (and evaluates the return) when it regains focus.
function sessionKey(userId, organizationId) {
  return userId ? `ug-home-return:v2:${userId}:${organizationId || "none"}` : null;
}

function activityKey(userId, organizationId) {
  return userId ? `ug-home-return:v2:active:${userId}:${organizationId || "none"}` : null;
}

function readStore(store, key) {
  try { return key ? window[store].getItem(key) : null; } catch { return null; }
}

function writeStore(store, key, value) {
  try { if (key) window[store].setItem(key, value); } catch { /* the decision stays in memory */ }
}

export function useWelcomeBack({ data, transport = null }) {
  const enabled = isFeatureEnabled(data?.organizationConfiguration, WELCOME_BACK_SWITCH, true);
  const preview = transport?.preview === true;
  // A shared demo persona is one account behind every visitor to the sample
  // site, so its "last active" date says nothing about a return. Its Home
  // records no activity and shows no welcome back.
  const sharedDemoPersona = transport?.sharedDemoPersona === true;
  const accessToken = typeof transport?.session?.access_token === "string" ? transport.session.access_token : null;
  const createSessionClient = typeof transport?.createSessionClient === "function" ? transport.createSessionClient : null;
  const sessionUser = transport?.session?.user?.id;
  const memberId = sessionUser && sessionUser !== data?.member?.id ? null : data?.member?.id ?? null;
  const organizationId = data?.member?.organizationId ?? null;
  const key = sessionKey(memberId, organizationId);
  const markKey = activityKey(memberId, organizationId);
  const [state, setState] = useState(() => ({ key, decision: readStore("sessionStorage", key) }));
  const asked = useRef(null);
  // A same-member token refresh must not cancel the request already in flight
  // (BUG-UG-WELCOME-BACK-PENDING-REFRESH-20261020): the effect depends
  // on whether a session exists, not on which access token it carries, and
  // reads the current token and client factory when it fires. Responses
  // stay scoped to that member and organization and cannot roll back a day.
  const hasSession = Boolean(accessToken && createSessionClient);
  const sessionRef = useRef({ accessToken, createSessionClient });
  sessionRef.current = { accessToken, createSessionClient };

  useEffect(() => {
    setState({ key, decision: readStore("sessionStorage", key) });
    if (!enabled || preview || sharedDemoPersona || !key || !hasSession) return undefined;
    let active = true;
    let reading = 0;
    const visible = () => active && document.visibilityState !== "hidden";
    const visit = async () => {
      const request = ++reading;
      if (!visible()) return;
      let client;
      try { client = sessionRef.current.createSessionClient({ access_token: sessionRef.current.accessToken }); }
      catch { return; } // swallow-ok: no captured session, so claim nothing and retry at the next visit.
      const day = await readHomeReturnDay(client);
      if (!day || !visible() || request !== reading) return;
      // Bare v2 dates came from UTC and cannot prove a personal-day visit.
      // Tag the date in place. Like the server, never move a known date back.
      const mark = `day:${day}`;
      const claim = () => {
        if (!visible() || request !== reading) return false;
        const stored = readStore("localStorage", markKey);
        if ((stored?.startsWith("day:") && stored >= mark) ||
            (asked.current?.key === key && asked.current.mark >= mark)) return false;
        asked.current = { key, mark };
        writeStore("localStorage", markKey, mark);
        return true;
      };
      // Serialize the cross-tab check and claim, not the network request.
      let claimed;
      try {
        claimed = navigator.locks?.request ? await navigator.locks.request("home-return-claim", claim) : claim();
      } catch { claimed = claim(); } // Storage-restricted contexts can also refuse locks.
      if (!claimed) return;
      let welcome = false;
      try {
        const result = await client.rpc(WELCOME_BACK_RPC);
        welcome = !result?.error && normalizeWelcomeBack(result?.data).welcomeBack;
      } catch { /* swallow-ok: one attempt per day; a failed call keeps the visit's existing display. */ }
      const latest = readStore("localStorage", markKey);
      if ((latest?.startsWith("day:") && latest > mark) ||
          (asked.current?.key === key && asked.current.mark > mark)) return;
      const decision = welcome ? "welcome" : readStore("sessionStorage", key) || "seen";
      writeStore("sessionStorage", key, decision);
      if (active) setState({ key, decision });
    };
    void visit();
    document.addEventListener("visibilitychange", visit);
    window.addEventListener("focus", visit);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", visit);
      window.removeEventListener("focus", visit);
    };
  }, [enabled, preview, sharedDemoPersona, key, markKey, hasSession]);

  const dismiss = useCallback(() => {
    writeStore("sessionStorage", key, "seen");
    setState({ key, decision: "seen" });
  }, [key]);
  return { show: enabled && !preview && !sharedDemoPersona && state.key === key && state.decision === "welcome", dismiss };
}

export function welcomeBackInputs(data, now = new Date()) {
  const newest = (data?.notifications ?? []).find((item) => !item.read_at);
  return {
    unreadUpdates: Number(data?.member?.notificationCount) || 0,
    newestUpdateTitle: newest?.title ?? null,
    openPolls: (data?.planItems ?? [])
      .filter((item) => (item?.kind === "ballot" || item?.kind === "pulse") && !item.closed && !item.receiptCode && !item.selectedOption)
      .map((item) => ({ id: item.id, title: item.title })),
    events: homeRelevantEvents(data).filter((item) => isUpcomingMemberEvent(item, now.getTime())),
    activeCases: (data?.cases ?? []).filter((item) => item?.status === "active"),
    now,
  };
}

const STEP_ICONS = { updates: BellRing, poll: Vote, event: CalendarDays, case: FolderKanban, resources: Scale };

// The calm single screen the old ReactivationHero rendered instead of the full
// dashboard: three short facts and ONE picked next step, plus an honest way
// to the full Home.
export function WelcomeBackScreen({ data, chapterId, onDismiss, onOpenActivity, onVote, onOpenEvents, onOpenCase, onOpenRights }) {
  const { t, lang } = useLang();
  const zones = useGroupTimeZones()?.zones;
  const viewerZone = homeViewerTimeZone(zones, chapterId ?? data?.member?.chapterId);
  const titleId = useId();
  const headingRef = useRef(null);
  useEffect(() => { headingRef.current?.focus(); }, []);
  const inputs = welcomeBackInputs(data);
  const step = resolveWelcomeBackStep(inputs);
  const nextEvent = inputs.events[0] ?? null;
  const name = data?.member?.firstName?.trim() || t("welcomeBack.friend");
  const when = (event) => event?.eventDate || Number.isFinite(Date.parse(event?.startsAt))
    ? homeEventWhen(event, lang, viewerZone, zones)
    : "";
  const nextDate = when(nextEvent);
  const stepDate = step.kind === "event"
    ? when(inputs.events.find((event) => String(event.id) === step.id))
    : "";

  const pollItem = step.kind === "poll" ? (data?.planItems ?? []).find((item) => String(item.id) === step.id) : null;
  const actions = {
    updates: onOpenActivity ? { label: step.count === 1 ? t("welcomeBack.ctaUpdatesOne") : t("welcomeBack.ctaUpdates", { count: step.count }), detail: step.title ? t("welcomeBack.detailUpdatesTitle", { title: step.title }) : t("welcomeBack.detailUpdates"), run: onOpenActivity } : null,
    poll: onVote && pollItem ? { label: t("welcomeBack.ctaPoll"), detail: step.title, run: () => onVote(pollItem) } : null,
    event: onOpenEvents ? { label: t("welcomeBack.ctaEvent"), detail: stepDate ? t("welcomeBack.detailEvent", { title: step.title, date: stepDate }) : step.title, run: () => onOpenEvents() } : null,
    case: onOpenCase ? { label: t("welcomeBack.ctaCase", { reference: step.reference || t("welcomeBack.caseFallback") }), detail: t("welcomeBack.detailCase"), run: () => onOpenCase(step.id) } : null,
    resources: onOpenRights ? { label: t("welcomeBack.ctaResources"), detail: t("welcomeBack.detailResources"), run: onOpenRights } : null,
  };
  const action = actions[step.kind];
  const StepIcon = STEP_ICONS[step.kind] ?? Scale;
  const takeStep = () => { onDismiss(); action?.run(); };

  return (
    <section className="welcome-back" aria-labelledby={titleId}>
      <p className="welcome-back__eyebrow">{t("welcomeBack.eyebrow")}</p>
      <h1 id={titleId} ref={headingRef} tabIndex={-1}>{t("welcomeBack.title", { name })}</h1>
      <p className="welcome-back__lede">{t("welcomeBack.lede")}</p>
      <ul className="welcome-back__facts">
        <li>
          <strong>{inputs.unreadUpdates === 1 ? t("welcomeBack.factUpdatesOne") : t("welcomeBack.factUpdates", { count: inputs.unreadUpdates })}</strong>
          <span>{inputs.newestUpdateTitle ? t("welcomeBack.factUpdatesNewest", { title: inputs.newestUpdateTitle }) : t("welcomeBack.factUpdatesBody")}</span>
        </li>
        <li>
          <strong>{nextEvent ? t("welcomeBack.factActiveTitle") : t("welcomeBack.factMovingTitle")}</strong>
          <span>{nextEvent
            ? nextDate ? t("welcomeBack.factActiveEvent", { title: nextEvent.title, date: nextDate }) : nextEvent.title
            : inputs.openPolls[0]
              ? t("welcomeBack.factActivePoll", { title: inputs.openPolls[0].title })
              : t("welcomeBack.factMovingBody")}</span>
        </li>
        <li>
          <strong>{t("welcomeBack.factBenefitsTitle")}</strong>
          <span>{t("welcomeBack.factBenefitsBody")}</span>
        </li>
      </ul>
      <div className="welcome-back__step">
        <span className="welcome-back__step-icon" aria-hidden="true"><StepIcon size={20} /></span>
        <div>
          <strong>{t("welcomeBack.stepTitle")}</strong>
          <p>{action?.detail ?? t("welcomeBack.detailResources")}</p>
        </div>
      </div>
      <div className="welcome-back__actions">
        {action ? <button type="button" className="welcome-back__primary" onClick={takeStep}>{action.label}</button> : null}
        <button type="button" className="welcome-back__secondary" onClick={onDismiss}>{t("welcomeBack.showHome")}</button>
      </div>
    </section>
  );
}
