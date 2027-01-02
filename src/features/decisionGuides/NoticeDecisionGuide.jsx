// The guide a
// steward sent with a notice, offered under the notice for the member to open.
// It loads with the member's own notice access; a notice with no guide shows
// nothing, and a failed load says so and leaves the notice readable.
import { useCallback, useEffect, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { loadNoticeDecisionGuides } from "../../lib/noticeDecisionGuides.js";
import { DecisionGuideOpener } from "./DecisionGuideView.jsx";
import SpokenMessage from "../../components/SpokenMessage.jsx";

export function NoticeDecisionGuide({ client, noticeId }) {
  const { t } = useLang();
  const [state, setState] = useState({ status: "loading", guide: null });
  const requestRef = useRef(0);
  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setState({ status: "loading", guide: null });
    try {
      const guides = await loadNoticeDecisionGuides(client, [noticeId]);
      if (requestRef.current === request) setState({ status: "ready", guide: guides[noticeId] ?? null });
    } catch {
      if (requestRef.current === request) setState({ status: "failed", guide: null });
    }
  }, [client, noticeId]);
  useEffect(() => {
    if (!client || typeof client.rpc !== "function" || !noticeId) return undefined;
    void load();
    return () => { requestRef.current += 1; };
  }, [client, load, noticeId]);
  if (!client || typeof client.rpc !== "function" || !noticeId) return null;
  if (state.status === "failed") {
    return <SpokenMessage as="div" className="decision-guide__load-failed">
      <p>{t("decisionGuide.loadFailed")}</p>
      <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => void load()}>{t("decisionGuide.retry")}</button>
    </SpokenMessage>;
  }
  // A polite status while the guide loads, so a screen reader hears that
  // something is coming.
  if (state.status === "loading") return <p className="decision-guide__loading cwk-card__note" role="status">{t("decisionGuide.loading")}</p>;
  if (!state.guide) return null;
  return <div className="decision-guide__notice-entry"><DecisionGuideOpener guide={state.guide} returnLabel="decisionGuide.returnTo" /></div>;
}
