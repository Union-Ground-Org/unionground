import { PageHeader } from "./PageHeader.jsx";
import { useLang } from "../lib/LanguageContext.jsx";

export function CoordinatorLoadingBody({ label, showMetrics = true }) {
  return (
    <div className="coordinator-loading">
      <p role="status" aria-live="polite" aria-atomic="true">{label}</p>
      <div className="coordinator-loading__placeholder" aria-hidden="true" data-testid="coordinator-loading-placeholder">
        {showMetrics && <div className="coordinator-loading__metrics">
          <span /><span /><span /><span />
        </div>}
        <div className="coordinator-loading__panel"><span /><span /><span /></div>
      </div>
    </div>
  );
}

export function CoordinatorLoading({ label, title }) {
  const { t } = useLang();
  return (
    <div className="screen coordinator-route-loading" data-casework-theme="casefile-control">
      <PageHeader title={title || t("coordinator.title")} />
      <div className="coordinator-route-loading__body"><CoordinatorLoadingBody label={label} /></div>
    </div>
  );
}
