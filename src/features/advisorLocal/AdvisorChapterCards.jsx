import { CircleCheck, ClockAlert, EyeOff, ShieldAlert } from "lucide-react";
import { WorkspaceCardTitle } from "../../components/WorkspacePages.jsx";
import { ArrivalCount, ChartArrival, arriveAt } from "../../components/ChartArrival.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { countKey } from "../../lib/i18n.js";
import { configuredWorkloadCategories, withConfiguredWorkloadCategories } from "../../lib/workloadConfiguration.js";
import { adjustedWorkloadPeriod } from "../../lib/workloadPeriod.js";
import { PLANE_CARD_CLASS } from "../../lib/staffPlaneStyles.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// The Advisor's workload and at-risk cards, on the selected chapter's pages and
// on any other chapter's page of the local.

export function AdvisorWorkloadCard({ workload, configuration, tool = false }) {
  const { t, lang } = useLang();
  const adjusted = adjustedWorkloadPeriod(workload, lang);
  // An applied workload configuration names and hides categories here too.
  const categories = workload?.enoughData
    ? withConfiguredWorkloadCategories(workload.categories || [], configuredWorkloadCategories(configuration, lang))
    : [];
  const maxCategory = Math.max(1, ...categories.map((row) => row.avg));
  const workloadTiles = [
    ["workload.fullTime", workload?.tiles?.pctFullTime, "%"],
    ["workload.partTime", workload?.tiles?.pctPartTime, "%"],
    ["workload.otHours", workload?.tiles?.avgOtHours, ""],
  ].filter(([, value]) => !tool || value != null);
  return <article id="advisor-workload" className={`${PLANE_CARD_CLASS} ach-card role-section-target`} tabIndex="-1">
    <WorkspaceCardTitle className="ach-card__title">{t("advisor.workloadTitle")}</WorkspaceCardTitle>
    <p className="ach-card__sub">
      {workload?.enoughData
        ? t("advisor.workloadPeriod", { period: workload.period, band: workload.submittersBand })
        : t("advisor.workloadSub")}
    </p>
    {/* null = the stats RPC failed; only a real enoughData:false
        payload may claim submissions are below the K-anonymity
        threshold — a transient error is not a fact about turnout. */}
    {!workload && (
      <SpokenMessage className="ach-note">{t("advisor.workloadUnavailable")}</SpokenMessage>
    )}
    {workload && !workload.enoughData && (
      <p className="ach-note" role="status">
        {adjusted ? t("workload.adjusted", adjusted) : workload.reason === "history_unavailable"
          ? t("workload.historyUnavailable") : t("advisor.workloadNotEnough", { min: workload.minSubmitters ?? 25 })}
      </p>
    )}
    {workload?.enoughData && (
      <>
        <ChartArrival name="advisor:workload" className="ach-bars">
          {categories.map((row, index) => (
            <div key={row.key}>
              <div className="ach-bar__head">
                <span className="ach-bar__name">{row.name ?? t(`workload.cat.${row.key}`)}</span>
                <span className="ach-bar__value"><ArrivalCount value={row.avg} index={index} /></span>
              </div>
              <div className="ach-track"><span className="arrive-x" style={arriveAt(index, { width: `${Math.round((row.avg / maxCategory) * 100)}%` })} /></div>
            </div>
          ))}
        </ChartArrival>
        {workloadTiles.length > 0 && (
          <ChartArrival className="ach-tiles" name={tool ? "advisor:workload-summary" : null}>
            {workloadTiles.map(([key, value, unit], index) => (
              <div className="ach-tile" key={key}>
                <div className="ach-tile__label">{t(key)}</div>
                <div className="ach-tile__value">
                  {tool ? <ArrivalCount value={unit ? `${value}${unit}` : value} index={index} />
                    : value == null ? "—" : `${value}${unit}`}
                </div>
              </div>
            ))}
          </ChartArrival>
        )}
      </>
    )}
  </article>;
}

// overdueCases is the selected chapter's number, or for another chapter of the
// local only true or false. null says it could
// not be checked, which must not read as "No overdue cases". overdueHidden is a
// chapter under the small-group floor: kept back, which is not a failed check.
// stepsNotCounted is the sentence for a read that counts by the case's own date
// only: the card must not say then that every deadline is met.
export function AdvisorRisksCard({ overdueCases, overdueHidden = false, stepsNotCounted = null, stewardsMissing, stewardSetup = null }) {
  const { t } = useLang();
  const overdue = overdueCases === true || overdueCases > 0;
  const hasRisks = stewardsMissing || overdue;
  return <article id="advisor-risks" className={`${PLANE_CARD_CLASS} ach-card ach-card--risk role-section-target`} tabIndex="-1">
    <WorkspaceCardTitle className="ach-card__title">{t("advisor.atRiskTitle")}</WorkspaceCardTitle>
    <p className="ach-card__sub">{t("advisor.atRiskSub")}</p>
    {!hasRisks && overdueCases != null && !stepsNotCounted && <p className="ach-note" role="status">{t("advisor.riskNone")}</p>}
    {/* Every check is listed, a passing
        one as a quiet "clear" row, so the page shows what was
        checked and not one lone flag. */}
    <div className="ach-risks">
        {overdueHidden ? (
          <div className="ach-risk ach-risk--hidden">
            <span className="ach-risk__icon" aria-hidden="true"><EyeOff size={17} /></span>
            <div className="ach-risk__copy">
              <div className="ach-risk__title">{t("ach.riskOverdueTitle")}</div>
              <p className="ach-risk__note">{t("advisor.localProtected")}</p>
            </div>
          </div>
        ) : overdueCases == null ? <p className="ach-note">{t("advisor.overdueUnchecked")}</p> : overdue ? (
          <div className="ach-risk">
            <span className="ach-risk__icon" aria-hidden="true"><ClockAlert size={17} /></span>
            <div className="ach-risk__copy">
              <div className="ach-risk__title">{t("ach.riskOverdueTitle")}</div>
              {/* An Advisor sees the count, never the cases,
                  so the note names who follows them up instead of offering a
                  case link this hat cannot open. Without a Steward nobody
                  it names would follow them up. */}
              <p className="ach-risk__note">{[
                overdueCases === true ? t("advisor.chapterOverdue") : t(countKey("advisor.riskOverdue", overdueCases), { count: overdueCases }),
                !stewardsMissing && t(overdueCases === true ? "advisor.riskOverdueHelp" : countKey("advisor.riskOverdueHelp", overdueCases)),
                stepsNotCounted,
              ].filter(Boolean).join(" ")}</p>
            </div>
          </div>
        ) : (
          <div className="ach-risk ach-risk--clear">
            <span className="ach-risk__icon" aria-hidden="true"><CircleCheck size={17} /></span>
            <div className="ach-risk__copy">
              <div className="ach-risk__title">{t(stepsNotCounted ? "ach.riskOwnDateClearTitle" : "ach.riskOverdueClearTitle")}</div>
              <p className="ach-risk__note">{stepsNotCounted ?? t("ach.riskOverdueClearNote")}</p>
            </div>
          </div>
        )}
        {stewardsMissing ? (
          <div className="ach-risk">
            <span className="ach-risk__icon" aria-hidden="true"><ShieldAlert size={17} /></span>
            <div className="ach-risk__copy">
              <div className="ach-risk__title">{t("ach.riskNoStewardsTitle")}</div>
              <p className="ach-risk__note">{t("advisor.riskNoStewards")} {stewardSetup && <>· {stewardSetup}</>}</p>
            </div>
          </div>
        ) : (
          <div className="ach-risk ach-risk--clear">
            <span className="ach-risk__icon" aria-hidden="true"><CircleCheck size={17} /></span>
            <div className="ach-risk__copy">
              <div className="ach-risk__title">{t("ach.riskNoStewardsClearTitle")}</div>
              <p className="ach-risk__note">{t("ach.riskNoStewardsClearNote")}</p>
            </div>
          </div>
        )}
    </div>
  </article>;
}
