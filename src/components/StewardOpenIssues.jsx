import { useLang } from "../lib/LanguageContext.jsx";
import { countKey } from "../lib/i18n.js";
import { formatCount } from "../lib/formatCount.js";
import { StaffLinkList } from "./StaffLinkList.jsx";

// Steward coherence (W2B): a steward's open work sits on four pages (Your
// caseload, Member requests, the Q&A queue and Tasks). This card names them in
// one place on the desk overview and opens each one. It reads nothing of its
// own: a count shows only when the overview's own read already carries it
// (open member requests, from the desk figures). The other pages load their
// rows when opened, so the card prints no number for them rather than a 0 it
// does not know. The Q&A and Tasks rows show only when the desk offers them.
// The chapter's workplace issues get a row once the
// tracker's own read has answered, with its true open count.
export function StewardOpenIssues({ openRequests = null, onOpenPage = null, qaAvailable = false, onOpenTasks = null, workplaceIssues = null }) {
  const { t, lang } = useLang();
  const knownCount = Number.isInteger(openRequests) && openRequests >= 0;
  const links = [
    { key: "caseload", label: t("steward.caseloadTitle"), hint: t("steward.openIssuesCaseload"), path: "/m/steward/caseload", viewKey: "steward" },
    {
      key: "requests", label: t("steward.requestsTitle"), hint: t("steward.openIssuesRequests"), path: "/m/steward/requests", viewKey: "steward",
      count: knownCount ? t(countKey("steward.requestsCountOpen", openRequests), { count: formatCount(openRequests, lang) }) : null,
    },
    qaAvailable && { key: "qa", label: t("nav.qaQueue"), hint: t("steward.openIssuesQa"), path: "/m/qa-queue", viewKey: "qaQueue" },
    workplaceIssues && {
      key: "workplace-issues", label: t("staffnav.workplaceIssues"), hint: t("steward.openIssuesWorkplace"), path: "/m/steward/workplace-issues", viewKey: "steward",
      count: Number.isInteger(workplaceIssues.open) ? t(countKey("steward.openIssuesWorkplaceCount", workplaceIssues.open), { count: formatCount(workplaceIssues.open, lang) }) : null,
    },
    onOpenTasks && { key: "tasks", label: t("staff.chapterWork"), hint: t("steward.openIssuesTasks"), path: "/m/tasks", onOpen: onOpenTasks },
  ].filter(Boolean);
  return <StaffLinkList className="steward-open-issues" title={t("steward.openIssuesTitle")} sub={t("steward.openIssuesSub")} links={links} onOpenPage={onOpenPage} />;
}
