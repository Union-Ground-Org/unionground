import { useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { TRACKABLE_INTAKE_CATEGORIES, newRequestKey, workplaceIssueWriteRefusalKey } from "./api.js";
import "../../lib/i18n/features/workplaceIssueRefusalsStrings.js";
import "../../lib/i18n/features/workplaceIssuesStrings.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// "Track as a workplace issue" on a member's own
// Workplace issue or Safety report. The two lists stay apart and are linked:
// the chapter's issue takes the report's title and details, with the member
// who sent it as a member involved, and the report keeps its own status. A
// report is tracked once; pressing again answers the same issue, so a lost
// answer is tried again with the same key.
export function TrackAsWorkplaceIssue({ report, onTrack, onOpenIssue = null }) {
  const { t } = useLang();
  const [busy, setBusy] = useState(false);
  const [tracked, setTracked] = useState(null);
  const [error, setError] = useState("");
  const key = useRef(newRequestKey());
  const lock = useRef(new Set());
  if (!onTrack || !TRACKABLE_INTAKE_CATEGORIES.includes(report?.category)) return null;

  const track = () => runBusyWrite(lock, "track", async () => {
    setBusy(true);
    setError("");
    try {
      const issue = await onTrack(report.id, key.current);
      setTracked(issue ?? null);
    } catch (failure) {
      const refused = workplaceIssueWriteRefusalKey(failure);
      // The report, not an issue, is what could not be found: a report outside
      // the members the reader covers answers not_found.
      setError(refused === "workplaceIssues.refused.notFound" ? "workplaceIssues.track.unavailable" : refused ?? "workplaceIssues.track.unconfirmed");
    } finally {
      setBusy(false);
    }
  });

  return (
    <section className="hub2-intake__track">
      {tracked ? <>
        <SpokenMessage>{t("workplaceIssues.track.tracked", { title: tracked.title ?? report.title })}</SpokenMessage>
        {onOpenIssue && tracked.id && <button type="button" className="hub2-btn" onClick={() => onOpenIssue(tracked.id)}>{t("workplaceIssues.track.open")}</button>}
      </> : <>
        <p>{t("workplaceIssues.track.help")}</p>
        <BusyButton type="button" className="hub2-btn hub2-btn--primary" pending={busy} onClick={() => void track()}>{busy ? t("workplaceIssues.track.tracking") : t("workplaceIssues.track.button")}</BusyButton>
      </>}
      {error && <p className="form-error" role="alert">{t(error)}</p>}
    </section>
  );
}
