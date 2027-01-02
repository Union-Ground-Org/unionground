import { useLang } from "../lib/LanguageContext.jsx";
import { StaffLinkList } from "./StaffLinkList.jsx";

// A signpost, not a sixth place. Contact with other chapters lives on five
// pages that all stay; this page names what each is
// for and opens it under the worn President hat.
const PLACES = [
  ["messages", "nav.inbox", "/m/messages", "messages"],
  ["documents", "admin.chapterLifecycle.documentsTitle", "/m/vp/handshake-documents", "vp"],
  ["partners", "hub.tab.partners", "/m/organize/partners", "hub"],
  ["connections", "vp.otherChapters.connectionsName", "/m/organize/connections", "hub"],
  ["network", "nav.coordination", "/m/coordination/network", "coordination"],
];

export function PresidentOtherChapters({ onOpenPage = null }) {
  const { t } = useLang();
  return <StaffLinkList className="vp-other-chapters" title={t("staffnav.otherChapters")} sub={t("vp.otherChaptersSub")} onOpenPage={onOpenPage}
    links={PLACES.map(([key, labelKey, path, viewKey]) => ({ key, label: t(labelKey), hint: t(`vp.otherChapters.${key}`), path, viewKey }))} />;
}
