import { useCallback, useEffect, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";

// Who the Steward's broadcast reaches, in words. The choices come from
// the same read the publishing call checks again (publishNoticeForAudience):
// the whole chapter when the Steward may post to it, else their one unit or
// committee. The number of people is not known here, so none is given.
export function useBroadcastAudience(loadAudiences, shown, chapterName) {
  const { t } = useLang();
  const [answer, setAnswer] = useState({ status: "loading", choices: [] });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!loadAudiences || !shown) return undefined;
    let live = true;
    loadAudiences().then(
      (choices) => { if (live) setAnswer({ status: "ready", choices }); },
      () => { if (live) setAnswer({ status: "failed", choices: [] }); },
    );
    return () => { live = false; };
  }, [loadAudiences, shown, attempt]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  if (!loadAudiences || !shown || answer.status === "loading") return { text: "", failed: false, retry };
  if (answer.status === "failed") return { text: t("steward.broadcastTo.failed"), failed: true, retry };
  const { choices } = answer;
  if (choices.some((choice) => choice.kind === "chapter")) return { text: t("steward.broadcastTo.chapter", { name: chapterName || t("steward.broadcastTo.yourChapter") }), failed: false, retry };
  if (choices.length === 1) return { text: t(`steward.broadcastTo.${choices[0].kind}`, { name: choices[0].name }), failed: false, retry };
  if (choices.length > 1) return { text: t("steward.broadcastTo.choose", { names: choices.map((choice) => choice.name).join(", ") }), failed: false, retry };
  return { text: t("steward.broadcastTo.none"), failed: false, retry };
}
