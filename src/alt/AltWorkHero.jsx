// The Work page's hero (REQ-UG-ALT-PORT-WORK-20261030), ported from
// the prototype's pages/ws-data.js W.hero and pages/ws-work.js: crumbs, the
// title and lede and the Private mark. The prototype's Work-only dark mode
// switch is gone: the site renders light only
// (REQ-UG-DISABLE-DARK-MODE-WEB-AND-MOBILE-20261105).
import { useLang } from "../lib/LanguageContext.jsx";
import { Icon } from "./icons.jsx";

const plainClick = (event) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export default function AltWorkHero({ onOpenHome = null, caseDesk = null }) {
  const { t } = useLang();
  const title = t(caseDesk ? "altShell.caseBoard" : "staff.chapterWork");
  const parentPath = caseDesk?.path ?? "/m";
  const parentLabel = caseDesk?.label ?? t("altShell.now");
  const onOpenParent = caseDesk?.open ?? onOpenHome;
  return (
    <section className="ug-page-hero ug-ws-hero ug-work-hero">
      <div className="ug-wrap">
        <nav className="ug-crumbs" aria-label={t("altShell.crumbs")}>
          {onOpenParent ? <a href={parentPath} onClick={(event) => { if (!plainClick(event)) return; event.preventDefault(); onOpenParent(); }}>{parentLabel}</a> : <span>{parentLabel}</span>}
          <Icon name="right" /><span aria-current="page">{title}</span>
        </nav>
        <div className="ug-ws-top">
          <div>
            <h1>{title}</h1>
            {!caseDesk && <p className="ug-ws-lede">{t("altShell.workLede")}</p>}
          </div>
          <div className="ug-ws-tools">
            <span className="ug-ws-private"><Icon name="lock" />{t("altShell.privateTag")}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
