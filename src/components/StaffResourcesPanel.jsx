import { useLang } from "../lib/LanguageContext.jsx";
import { siteGuideEnabled } from "../lib/siteGuide.js";
import { StaffLinkList } from "./StaffLinkList.jsx";

// W2B: Union Ground resources a staff desk can open, in one card. Every row is
// a page that already exists: the library in My
// union, and the Site guide (only while the organization's site-guide switch
// is on). A desk passes only the rows its worn hat may open
// (explicitHatAllowsView), so no row advertises a page the shell would refuse;
// the member Rights page is not one a staff hat opens.
export const STAFF_RESOURCE_KEYS = Object.freeze(["library", "guide"]);

function resourceLinks(t, configuration) {
  return {
    library: { key: "library", label: t("hub.library.title"), hint: t("hub.library.sub"), path: "/m/organize/library", viewKey: "hub" },
    guide: siteGuideEnabled(configuration)
      ? { key: "guide", label: t("nav.siteGuide"), hint: t("staffResources.guideHint"), path: "/m/guide", viewKey: "siteGuide" }
      : null,
  };
}

export function StaffResourcesPanel({ resources = STAFF_RESOURCE_KEYS, configuration = null, onOpenPage = null }) {
  const { t } = useLang();
  const catalog = resourceLinks(t, configuration);
  const links = resources.map((key) => catalog[key]).filter(Boolean);
  return <StaffLinkList className="staff-resources" title={t("staffResources.title")} sub={t("staffResources.sub")} links={links} onOpenPage={onOpenPage} />;
}
