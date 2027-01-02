import { useContext } from "react";
import { lazyPanel } from "../../../components/lazyPanel.jsx";
import { useLang } from "../../../lib/LanguageContext.jsx";
import { SharedChartContext } from "../../../lib/sharedChartContext.js";
import { pulseHat } from "../pulseCharts.js";

// Few messages are a chart, so the drawing, its words and its stylesheet load with
// the first one that is. A failed download stays inside that message: the page and
// a reply somebody is typing keep standing.
const LiveSharedChart = lazyPanel(() => import("./LiveSharedChart.jsx"), "LiveSharedChart");

// A chart somebody shared from Pulse on a phone, drawn in its message.
// It is read only, also for its owner, and shows published notes alone.
export function SharedChart({ id }) {
  const port = useContext(SharedChartContext);
  const { t } = useLang();
  if (!port) return <p>{t("inbox.sharedChart")}</p>;
  return <LiveSharedChart key={`${port.scope}:${id}`} client={port.client} hat={pulseHat(port.hat)} id={id} />;
}
