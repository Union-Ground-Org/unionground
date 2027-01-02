import { useId } from "react";
import { BusyInput } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { SettingLoadFailed, SettingSaveNotice, useSettingSwitch } from "./settingSwitch.jsx";
import "./chapterAccess.css";

// The assigned steward's switch that hides the member's identity from other
// stewards. It shares the case-topic switches' read, save and re-read handling
// (settingSwitch.jsx): a failed read says so, and a failed re-read after
// a confirmed save is not reported as a failed save. A failed save that no
// read followed leaves the switch held, neither on nor off, until one does.
export function GrievanceIdentityControl({ api, caseId }) {
  const { t } = useLang();
  const ready = Boolean(api?.loadIdentityVisibility && api?.setIdentityPrivate);
  // The save belongs to the case, so leaving the Access tab and reopening it
  // before the save lands cannot show the value from before it.
  const { value, busy, error, unknown, change, loadFailed, retrying, retry, said, switchRef, retryRef } = useSettingSwitch(ready ? () => api.loadIdentityVisibility(caseId) : null, [api, caseId], ready ? { owner: api, id: `identity:${caseId}` } : null);
  const noticeId = useId();
  if (loadFailed) {
    // A refusal kept from while Access was closed is said beside the failed
    // read, not lost behind it.
    return <div className="chapter-access">
      <SettingLoadFailed messageKey="access.identityLoadError" retrying={retrying} onRetry={retry} retryRef={retryRef} />
      <SettingSaveNotice error={error} onSaid={said} />
    </div>;
  }
  if (!value?.canChange) return null;
  return <div className="chapter-access">
    <label className="institutional-check">
      {/* blocked-control: held while what is saved is unknown; the notice under the switch says why, beside Check again. */}
      <BusyInput ref={switchRef} type="checkbox" checked={!unknown && value.private} pending={busy} aria-disabled={unknown || undefined} aria-describedby={unknown ? noticeId : undefined} onChange={(event) => { const enabled = event.target.checked; void change(() => api.setIdentityPrivate(caseId, enabled), { ...value, private: enabled }); }} />{t("access.identityPrivate")}</label>
    <SettingSaveNotice error={error} unknown={unknown} id={noticeId} retrying={retrying} onRetry={retry} retryRef={retryRef} onSaid={said} />
  </div>;
}
