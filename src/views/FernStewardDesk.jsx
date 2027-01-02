import { useId } from "react";
import { Inbox, Megaphone, MessagesSquare, Users } from "lucide-react";
import { ArrivalCount, ChartArrival } from "../components/ChartArrival.jsx";
import { formatCount } from "../lib/formatCount.js";
import { useLang } from "../lib/LanguageContext.jsx";

export function FernStewardSummary({ kpis, coverageLabel }) {
  const scopeId = useId();
  const { t, lang } = useLang();
  const figures = [
    { icon: Inbox, label: "steward.kpiOpen", note: "steward.kpiOpenDelta", value: kpis.openRequests },
    { icon: MessagesSquare, label: "steward.kpiAwaiting", note: "steward.kpiAwaitingDelta", value: kpis.awaitingReply },
    { icon: Users, label: coverageLabel, value: kpis.membersCovered },
    { icon: Megaphone, label: "steward.kpiBroadcasts", note: "steward.kpiBroadcastsDelta", value: kpis.broadcasts30d },
  ];

  return <ChartArrival name="fern-steward-summary" className="fern-desk-summary" role="group" aria-label={t("steward.summaryLabel")} aria-describedby={scopeId}>
    <p id={scopeId} className="fern-desk-summary__scope">{t("steward.kpiScope")}</p>
    <dl className="fern-desk-summary__tiles">
      {figures.map(({ icon: Icon, label, note, value }, index) => (
        <div className="fern-desk-summary__tile" key={label}>
          <dt className="fern-desk-summary__label"><Icon size={18} aria-hidden="true" />{t(label)}</dt>
          <dd><strong><ArrivalCount value={formatCount(value ?? "—", lang)} index={index} /></strong>{note && <span>{t(note)}</span>}</dd>
        </div>
      ))}
    </dl>
  </ChartArrival>;
}
