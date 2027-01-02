import { useId, useLayoutEffect, useRef } from "react";
import { useWorkspace, workspaceHref } from "../../components/WorkspacePages.jsx";
import { countKey } from "../../lib/i18n.js";
import { formatCount } from "../../lib/formatCount.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { memberSupportCopyT } from "../../lib/i18n/memberSupportCopy.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import "../caseSignals/caseSignals.css";
import "./steward-alerts.css";

// A member's urgent alert on the Casework desk. Each entry names the
// member, the situation and when, and leads to Member support, where the
// member's words and Resolve alert are.
const ALERTS_PATH = "/m/support/rights";

export function alertSituation(alert, lang) {
  return memberSupportCopyT(lang, `scenarios.${alert.scenario}`);
}

// `alertId`: Member support starts with this alert, also in a new tab.
export function StewardAlertLink({ alertId = null, className, onLeave = null, children, ...props }) {
  const workspace = useWorkspace();
  const path = alertId ? `${ALERTS_PATH}?alert=${encodeURIComponent(alertId)}` : ALERTS_PATH;
  return <a {...props} className={className} href={workspaceHref(path)} onClick={(event) => {
    if (!workspace || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    onLeave?.();
    workspace.open(path, "memberSupport");
  }}>{children}</a>;
}

function AlertRow({ alert, timeZone }) {
  const { t, lang } = useLang();
  const situation = alertSituation(alert, lang);
  const name = alert.memberLabel || t("caseSignals.memberFallback");
  const sent = formatGroupMoment(alert.alertedAt, lang, timeZone);
  return <li className="cs-item" data-steward-alert="">
    <span className="cs-severity cs-severity--critical">{t("steward.alertUrgent")}</span>
    <div className="cs-item__copy">
      <strong>{name}</strong>
      <small>{situation}</small>
      {sent && <small>{t("steward.alertSent", { time: sent })}</small>}
    </div>
    <StewardAlertLink alertId={alert.id} className="cs-button steward-alerts__link" aria-label={t("steward.alertOpenFor", { name, situation })}>{t("steward.alertOpen")}</StewardAlertLink>
  </li>;
}

// Try again takes this notice away. A reader still on it moves to the title of
// the list, the Member requests section or, from the strip, the page's title.
// `quiet`: the strip above already says it aloud.
function UnreadAlerts({ status, retry, quiet = false }) {
  const { t } = useLang();
  const ref = useRef(null);
  useLayoutEffect(() => {
    const notice = ref.current;
    return () => {
      if (!notice.contains(document.activeElement)) return;
      const target = notice.closest(".steward-alert-strip")?.closest(".cwk-screen")?.querySelector("h1")
        ?? notice.closest("#steward-requests") ?? notice.closest("section")?.querySelector("h2, h3");
      if (!target) return;
      target.tabIndex = -1;
      target.focus();
    };
  }, []);
  return <div ref={ref} className="cs-state" role={quiet ? undefined : "alert"}>
    <p>{t(status === "failed" ? "steward.alertsFailed" : "steward.alertsRefused")}</p>
    {status === "failed" && <div className="steward-alerts__actions">
      <button type="button" className="cs-button" onClick={retry}>{t("steward.tryAgain")}</button>
      <StewardAlertLink className="cs-button steward-alerts__link">{t("steward.alertsOpenSupport")}</StewardAlertLink>
    </div>}
  </div>;
}

// Why the list cannot be read as complete, or null once it can.
function AlertsNotice({ alerts: { status, alerts, retry }, quiet = false }) {
  const { t } = useLang();
  if (status === "loading" && alerts.length === 0) return <p className="cs-muted" role="status">{t("steward.alertsLoading")}</p>;
  return status === "failed" || status === "refused" ? <UnreadAlerts status={status} retry={retry} quiet={quiet} /> : null;
}

const known = (alerts) => alerts.status === "ready" || alerts.alerts.length > 0;

/** What NextActionsPanel shows before its own list; the strip above it speaks for both. */
export function stewardAlertsLead(alerts, timeZone) {
  if (alerts.status === "off") return null;
  return {
    known: known(alerts),
    count: alerts.alerts.length,
    notice: alerts.status === "ready" ? null : <AlertsNotice alerts={alerts} quiet />,
    items: alerts.alerts.map((alert) => <AlertRow key={alert.id} alert={alert} timeZone={timeZone} />),
  };
}

/**
 * The newest open alert directly under the desk's title, outside the cards a
 * Steward can move; nothing while the first read runs or when none is open.
 */
export function StewardAlertStrip({ alerts, timeZone }) {
  const { t, lang } = useLang();
  const [newest] = alerts.alerts;
  const unread = alerts.status === "failed" || alerts.status === "refused";
  if (!newest && !unread) return null;
  if (!newest) return <section className="cwk-alert steward-alert-strip" aria-label={t("steward.alertsTitle")}><AlertsNotice alerts={alerts} /></section>;
  const situation = alertSituation(newest, lang);
  const name = newest.memberLabel || t("caseSignals.memberFallback");
  const sent = formatGroupMoment(newest.alertedAt, lang, timeZone);
  const count = alerts.alerts.length;
  return <section className="cwk-alert steward-alert-strip" aria-label={t("steward.alertsTitle")}>
    <div className="steward-alert-strip__copy">
      <span className="cs-severity cs-severity--critical">{t("steward.alertUrgent")}</span>
      <p>{count > 1 && <>{t("steward.alertsNewest", { count: formatCount(count, lang) })} </>}<strong>{name}</strong> · {situation}{sent && <> · {t("steward.alertSent", { time: sent })}</>}</p>
    </div>
    <StewardAlertLink alertId={newest.id} className="cwk-btn cwk-btn--green steward-alerts__link" aria-label={t("steward.alertOpenFor", { name, situation })}>{t("steward.alertOpen")}</StewardAlertLink>
  </section>;
}

/** The open alerts above the Member requests list; nothing once a read finds none. */
export function OpenStewardAlerts({ alerts, timeZone }) {
  const { t } = useLang();
  const titleId = useId();
  if (alerts.status === "off" || (alerts.status === "ready" && alerts.alerts.length === 0)) return null;
  return <section className="steward-alerts" aria-labelledby={titleId}>
    <h3 id={titleId} className="steward-alerts__title">{t("steward.alertsTitle")}</h3>
    <AlertsNotice alerts={alerts} />
    {alerts.alerts.length > 0 && <ul className="cs-list">{alerts.alerts.map((alert) => <AlertRow key={alert.id} alert={alert} timeZone={timeZone} />)}</ul>}
  </section>;
}

/**
 * Tells a screen reader how many alerts are open once the read answers. Not
 * role="status": Orca with Chrome says nothing when text arrives in one.
 */
export function StewardAlertsAnnouncement({ alerts }) {
  const { t, lang } = useLang();
  const count = alerts.alerts.length;
  if (alerts.status === "off") return null;
  return <p className="sr-only" aria-live="polite" aria-atomic="true" data-steward-alerts-announcement="">
    {count > 0 ? t(countKey("steward.alertsCount", count), { count: formatCount(count, lang) }) : ""}
  </p>;
}

/** In the request window: this request came from an alert, or that could not be checked. */
export function RequestAlertNote({ alert, alerts, closed, linked, onLeave }) {
  const { t } = useLang();
  if (!alert) return alerts.status === "off" || alerts.status === "ready" ? null : <AlertsNotice alerts={alerts} />;
  const guidance = closed ? t("steward.alertRequestClosed") : linked ? "" : t("steward.alertRequestSeparate");
  return <div className="cs-state steward-alerts__note">
    <span className="cs-severity cs-severity--critical">{t("steward.alertUrgent")}</span>
    <p>{t("steward.alertRequestNote")} {guidance}</p>
    <StewardAlertLink alertId={alert.id} className="cwk-btn cwk-btn--green steward-alerts__link" onLeave={onLeave}>{t("steward.alertOpen")}</StewardAlertLink>
  </div>;
}
