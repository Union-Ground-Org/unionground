import { PageQuestion } from "./PageQuestion.jsx";
import { formatHistoryValue } from "../../lib/caseHistoryValue.js";
import { useLang } from "../../lib/LanguageContext.jsx";

// A deadline moved to an earlier day is asked about once, with both
// dates. `from` and `to` are the case's calendar days (YYYY-MM-DD).
export function EarlierDeadlineConfirm({ from, to, onConfirm, onClose }) {
  const { t, lang } = useLang();
  const day = (value) => formatHistoryValue(value, { key: "deadline", t, lang });
  return <PageQuestion
    title={t("caseCorrection.earlierTitle")}
    effects={[
      t("caseCorrection.earlierEffect", { from: day(from), to: day(to) }),
      t("caseCorrection.earlierReminders"),
      t("caseCorrection.earlierHistory"),
    ]}
    confirmLabel={t("caseCorrection.earlierConfirm", { to: day(to) })}
    onConfirm={onConfirm}
    onClose={onClose}
  />;
}
