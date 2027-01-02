import { useMemo, useRef, useState } from "react";
import { useViewerTimeZone } from "../../../lib/groupTimeZones.js";
import { BusyButton } from "../../../components/BusyControls.jsx";
import { runBusyWrite, useBusyScope } from "../../../lib/busyWrite.js";
import { termRules, useLang } from "../../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../../lib/loadDeadline.js";
import { pulseCsvFilename } from "../pulseCharts.js";
import { canPresent, presentation } from "../pulsePresentation.js";
import { pulseSlide, SLIDE_ROWS } from "../pulseSlide.js";
import { pulseHandout } from "../pulseHandout.js";
import SpokenMessage from "../../../components/SpokenMessage.jsx";

function download(blob, name) {
  const anchor = document.createElement("a");
  const url = URL.createObjectURL(blob);
  try {
    anchor.href = url;
    anchor.download = name;
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

// A download read carries no notes and no goal, so a listed chart is
// compared without them.
function downloadShape(chart) {
  const shape = { ...chart };
  delete shape.notes;
  delete shape.goal;
  return shape;
}

export function PulseDownloads({ chart, api, hat, options, copy }) {
  const { lang, t, labelOverrides } = useLang();
  const viewerZone = useViewerTimeZone();
  const key = useMemo(() => ({ chart, api, hat, lang, options }), [chart, api, hat, lang, options]);
  const { generation, isCurrent } = useBusyScope(key);
  const locks = useRef(new Set());
  const [result, setResult] = useState(null);
  const status = result?.generation === generation ? result : null;
  if (!canPresent(chart) || !api.readForExport) return null;

  async function prepare(format, element) {
    setResult({ generation, pending: true });
    let message = "pulse.exportDenied";
    try {
      const fresh = downloadShape(await withLoadDeadline(() => api.readForExport(hat, chart.id)));
      if (!isCurrent(generation) || !canPresent(fresh)) return;
      if (JSON.stringify(fresh) !== JSON.stringify(downloadShape(chart))) {
        message = "pulse.exportChanged";
        return;
      }
      const now = new Date();
      const report = presentation(fresh, {
        copy, lang, t, options, preview: api.isPreview, vocabulary: termRules(lang, labelOverrides), now, timeZone: viewerZone,
      });
      message = "pulse.exportFailed";
      const blob = format === "png" ? await withLoadDeadline(() => pulseSlide(report, element)) : pulseHandout(report);
      if (!blob) {
        message = "pulse.slideLimit";
        return;
      }
      if (!isCurrent(generation)) return;
      download(blob, pulseCsvFilename(chart.title, now).replace(/csv$/, format));
      message = "pulse.exportStarted";
    } catch {
      // Keep the reason for the failed step; never expose a raw server error.
    } finally {
      if (isCurrent(generation)) setResult({ generation, message });
    }
  }

  const tooMany = chart.figures.rows.length > SLIDE_ROWS;
  return (
    <div className="pulse-actions pulse-downloads">
      <p className="pulse-note">{t("pulse.exportNote")}</p>
      {tooMany && <p className="pulse-note">{t("pulse.slideLimit")}</p>}
      {["png", "pdf"].map((format) => {
        if (format === "png" && tooMany) return null;
        const label = format === "png" ? t("pulse.slide") : t("pulse.handout");
        return <BusyButton key={format} className="pulse-button" type="button" pending={status?.pending}
          aria-label={label + " · " + chart.title}
          onClick={(event) => void runBusyWrite(locks, generation, () => prepare(format, event.currentTarget), event)}>
          {label}
        </BusyButton>;
      })}
      {status?.message && <SpokenMessage className="pulse-note">{t(status.message)}</SpokenMessage>}
    </div>
  );
}
