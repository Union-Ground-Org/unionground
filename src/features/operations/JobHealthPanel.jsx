import { Activity } from "lucide-react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { t } from "../../lib/i18n.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { FernOperationsFigures } from "../../components/FernOperationsFigures.jsx";
import { formatZoneInstant, groupTimeZone } from "../../lib/zoneTime.js";
import { JOB_FAILURE_CODES } from "./jobHealth.js";
// The job health figures no longer share one colour.
// Healthy is green, running blue, stale and never run amber,
// failing red; skipped and acknowledged neutral.
const JOB_HEALTH_TONES = new Map([["healthy", "ok"], ["running", "info"], ["stale", "due"], ["never_run", "due"], ["failing", "danger"]]);

const JOB_NAME_KEYS = new Map([
  ["integration-webhooks-dispatch-tick", "operations.jobHealth.jobName.integrationWebhooksDispatch"],
  ["organization-automation-tick", "operations.jobHealth.jobName.organizationAutomation"],
  ["union-ground-organization-retention", "operations.jobHealth.jobName.organizationRetention"],
  ["deadline-notices-tick", "operations.jobHealth.jobName.caseDeadlineNotices"],
  ["chapter-leadership-claims-tick", "operations.jobHealth.jobName.chapterLeadershipClaims"],
  ["mi1-job-health-sync", "operations.jobHealth.jobName.jobStatus"],
  ["notifications-dispatch-tick", "operations.jobHealth.jobName.notifications"],
  ["account-deletion-reconcile-tick", "operations.jobHealth.jobName.accountDeletion"],
  ["notifications-expiry-sweep", "operations.jobHealth.jobName.notificationExpiry"],
  ["ballot-notices-tick", "operations.jobHealth.jobName.ballotNotices"],
  ["event-notices-tick", "operations.jobHealth.jobName.eventNotices"],
  ["appointment-reminders-tick", "operations.jobHealth.jobName.appointmentReminders"],
  ["member-messaging-dispatch", "operations.jobHealth.jobName.memberMessages"],
  ["workload-reminders-tick", "operations.jobHealth.jobName.workloadReminders"],
  ["ballot-choices-mix", "operations.jobHealth.jobName.ballotChoices"],
  ["ballot-choices-mix-recent", "operations.jobHealth.jobName.recentBallotChoices"],
  ["task-files-reconcile-tick", "operations.jobHealth.jobName.taskFiles"],
  ["task-maintenance-daily", "operations.jobHealth.jobName.taskMaintenance"],
  ["casework-alert-escalation-tick", "operations.jobHealth.jobName.caseAlerts"],
  ["casework-reminder-delivery-tick", "operations.jobHealth.jobName.caseReminders"],
  ["weekly-question-selection-tick", "operations.jobHealth.jobName.weeklyQuestion"],
  ["live-poll-schedule-tick", "operations.jobHealth.jobName.livePolls"],
  ["survey-operations-sweep", "operations.jobHealth.jobName.surveyFollowUp"],
  ["minutes-pre-event-notices-tick", "operations.jobHealth.jobName.minutesNotices"],
  ["knowledge-source-health-tick", "operations.jobHealth.jobName.trustedSources"],
  ["mi1-analytics-receipt-retention", "operations.jobHealth.jobName.analyticsReceipts"],
  ["event-checkin-token-retention", "operations.jobHealth.jobName.checkInCodes"],
  ["mi1-public-rsvp-retention", "operations.jobHealth.jobName.publicRsvps"],
  ["mesh-agency-usage-aggregate-tick", "operations.jobHealth.jobName.compassUsage"],
  ["organization-claim-retention", "operations.jobHealth.jobName.organizationClaims"],
  ["casework-ulp-deadline-tick", "operations.jobHealth.jobName.unfairLaborPracticeDeadlines"],
  ["casework-retaliation-timing-tick", "operations.jobHealth.jobName.retaliationTiming"],
  ["casework-deadline-reminder-tick", "operations.jobHealth.jobName.caseDeadlineReminders"],
  ["issue-intelligence-weekly-digest", "operations.jobHealth.jobName.weeklyIssues"],
  ["analytics-usage-digest", "operations.jobHealth.jobName.usageSummaries"],
  ["learning-period-end-tick", "operations.jobHealth.jobName.learningPeriods"],
  ["pulse-weekly-snapshots", "operations.jobHealth.jobName.weeklyPulse"],
  ["civic-photo-cleanup-weekly", "operations.jobHealth.jobName.unusedOfficialPhotos"],
  ["coordinator-people-timeline-archive", "operations.jobHealth.jobName.organizingArchive"],
  ["weekly-checkin-tick", "operations.jobHealth.jobName.weeklyCheckIn"],
  ["sso-identity-link-sweep", "operations.jobHealth.jobName.signInLinks"],
]);

// A failed run states its cause in a sentence, the same one the phone uses
// (twin), only when the run row stored a recognized code.
// A code guessed from the error text, "unknown" or anything else reads as
// "unavailable", never as the raw code.
const FAILURE_SENTENCE_CODES = new Set(JOB_FAILURE_CODES.filter((code) => code !== "unknown"));
function failureSentence(lang, run) {
  return t(lang, run.failureCodeStored === true && FAILURE_SENTENCE_CODES.has(run.failureCode)
    ? `operations.jobHealth.failure.${run.failureCode}`
    : "operations.jobHealth.failureUnknown");
}

// timeZone is the organization's zone as the server delivers it; until it is
// delivered groupTimeZone() answers the starting zone, still labelled
// (docs/contracts/time-zones-per-group.md). A run shows as a local time with
// its zone, and a job that never ran shows no time at all: its cadence is
// scheduler syntax ("17 4 * * *"), not something a person reads
// (UX-UG-DEVELOPER-AND-MACHINE-TEXT-SHOWN-TO-PEOPLE-20261122).
export function JobHealthPanel({
  state = "loading",
  jobs = [],
  timeZone,
  busyJobName = null,
  onRetry,
  onAcknowledge,
  onRequestRetry,
}) {
  const { lang, t: translate } = useLang();
  const zone = groupTimeZone(timeZone);
  const healthLabel = {
    healthy: t(lang, "operations.jobHealth.healthy"),
    running: t(lang, "operations.jobHealth.running"),
    skipped: t(lang, "operations.jobHealth.skipped"),
    stale: t(lang, "operations.jobHealth.stale"),
    failing: t(lang, "operations.jobHealth.failing"),
    never_run: t(lang, "operations.jobHealth.neverRunLabel"),
    acknowledged: t(lang, "operations.jobHealth.acknowledged"),
  };
  const unavailable = t(lang, "operations.jobHealth.valueUnavailable");
  const responseLabel = new Map([
    ["acknowledge", t(lang, "operations.jobHealth.remediationAcknowledge")],
    ["request_retry", t(lang, "operations.jobHealth.remediationRetry")],
  ]);
  return (
    <article id="admin-job-health" className="plane-card xus-card role-section-target" tabIndex="-1">
      <header className="xus-cardhead">
        <span className="xus-glyph" aria-hidden="true"><Activity size={18} /></span>
        <div className="xus-cardhead__copy">
          <h2 className="xus-cardttl">{t(lang, "operations.jobHealth.title")}</h2>
          <p className="xus-cardsub">{t(lang, "operations.jobHealth.sub")}</p>
        </div>
      </header>

      {state === "loading" && (
        <div className="xus-cardbody"><p className="xus-note">{t(lang, "operations.jobHealth.loading")}</p></div>
      )}
      {state === "error" && (
        <div className="xus-cardbody xus-inline">
          <p className="xus-note" role="alert">{t(lang, "operations.jobHealth.error")}</p>
          <button type="button" className="xus-btn" onClick={onRetry}>{t(lang, "operations.jobHealth.retry")}</button>
        </div>
      )}
      {state === "empty" && (
        <div className="xus-cardbody"><p className="xus-note">{t(lang, "operations.jobHealth.empty")}</p></div>
      )}
      {state === "unavailable" && (
        <div className="xus-cardbody"><p className="xus-note">{t(lang, "operations.jobHealth.unavailable")}</p></div>
      )}
      {state === "mfa" && (
        <div className="xus-cardbody xus-inline">
          <p className="xus-note" role="status">{t(lang, "operations.jobHealth.mfa")}</p>
          <button type="button" className="xus-btn" onClick={onRetry}>{t(lang, "operations.jobHealth.retry")}</button>
        </div>
      )}
      {state === "ready" && (
        <FernOperationsFigures
          name="operations:job-health"
          figures={Object.entries(healthLabel).map(([health, label]) => ({
            label,
            value: jobs.filter((job) => job.health === health).length,
            tone: JOB_HEALTH_TONES.get(health),
          }))}
        />
      )}
      {state === "ready" && jobs.map((job) => {
        const key = JOB_NAME_KEYS.get(job.jobName);
        const title = key ? translate(key) : t(lang, "operations.jobHealth.nameUnavailable");
        const health = Object.hasOwn(healthLabel, job.health) ? healthLabel[job.health] : unavailable;
        const response = job.acknowledgement?.remediation;
        return <div key={job.jobName} className="xus-arow">
          <p className="xus-atext">
            {title} · {health}
            {job.lastRun?.failureCode ? ` · ${failureSentence(lang, job.lastRun)}` : ""}
            {job.lastRun?.deferralCode ? ` · ${t(lang, `operations.jobHealth.deferral.${job.lastRun.deferralCode}`)}` : ""}
            {!job.lastRun ? ` · ${t(lang, "operations.jobHealth.neverRun")}` : ""}
            {response != null
              ? ` · ${t(lang, "operations.jobHealth.remediation")}: ${responseLabel.get(response) ?? unavailable}`
              : ""}
          </p>
          {job.lastRun && <small className="xus-atime">{formatZoneInstant(job.lastRun.completedAt || job.lastRun.startedAt, lang, zone)}</small>}
          {job.remediations?.length > 0 && (
            <div className="xus-inline">
              {job.remediations.includes("acknowledge") && (
                <BusyButton
                  type="button"
                  className="xus-btn"
                  aria-label={`${t(lang, "operations.jobHealth.acknowledge")} ${title}`}
                  pending={busyJobName !== null} disabled={!job.lastRun?.runId} disabledReason={t(lang, "operations.jobHealth.noRunId")}
                  onClick={() => onAcknowledge?.({ jobName: job.jobName, runId: job.lastRun?.runId })}
                >
                  {t(lang, "operations.jobHealth.acknowledge")}
                </BusyButton>
              )}
              {job.remediations.includes("request_retry") && (
                <BusyButton
                  type="button"
                  className="xus-btn xus-btn--go"
                  aria-label={`${t(lang, "operations.jobHealth.requestRetry")} ${title}`}
                  pending={busyJobName !== null} disabled={!job.lastRun?.runId} disabledReason={t(lang, "operations.jobHealth.noRunId")}
                  onClick={() => onRequestRetry?.({ jobName: job.jobName, runId: job.lastRun?.runId })}
                >
                  {t(lang, "operations.jobHealth.requestRetry")}
                </BusyButton>
              )}
            </div>
          )}
        </div>;
      })}
    </article>
  );
}
