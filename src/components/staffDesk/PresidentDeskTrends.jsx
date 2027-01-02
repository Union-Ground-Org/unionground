import { useCallback, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { SectionTitle } from "../Primitives.jsx";
import { isMissingRpcError } from "../../features/unionCatalog/catalogSearch.js";
import { DeskTrendsFigures } from "./DeskTrendsFigures.jsx";

/**
 * The President desk's cases, votes and members by week, month or year
 * (part b), drawn by the staff desks' shared part from
 * get_vp_desk_trends. The website deploys before that read reaches a database;
 * a database without it answers PGRST202 or 42883, and the page then shows
 * what it showed before: no heading, no alert and no Try again.
 */
export function PresidentDeskTrends({ loadTrends }) {
  const { t } = useLang();
  const [absent, setAbsent] = useState(false);
  const load = useCallback((unit) => Promise.resolve(loadTrends(unit)).catch((error) => {
    if (isMissingRpcError(error)) setAbsent(true);
    throw error;
  }), [loadTrends]);
  if (absent) return null;
  return <div className="vp-period-trends">
    <SectionTitle sub={t("vp.periodTrendsSub")}>{t("vp.periodTrendsTitle")}</SectionTitle>
    <DeskTrendsFigures name="vp-desk" loadTrends={load} labels={{
      openCases: t("vp.periodOpenCases"), resolvedCases: t("vp.periodResolvedCases"), votesCast: t("vp.periodVotesCast"),
      membersJoined: t("vp.periodMembersJoined"), membersLeft: t("vp.periodMembersLeft"),
    }} />
  </div>;
}
