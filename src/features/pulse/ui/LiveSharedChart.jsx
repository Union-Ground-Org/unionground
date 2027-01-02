import { useEffect, useMemo, useState } from "react";
import { Button } from "../../../components/Button.jsx";
import { useLang } from "../../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../../lib/loadDeadline.js";
import { rpcRefusalKey } from "../../../lib/rpcErrorText.js";
import { createPulseApi, PulseReadError } from "../pulseApi.js";
import { pulseCopy, pulseCountedFrom } from "../pulseCopy.js";
import { monthsAvailable, websiteNotes } from "../pulseMonths.js";
import { PulseChart } from "./PulseChart.jsx";

function failureKey(error) {
  const reply = error instanceof PulseReadError ? error.cause : error;
  if (reply?.code === "42501" && reply.message === "chart unavailable") return "pulse.sharedChartUnavailable";
  return rpcRefusalKey(reply, "pulse.sharedChartFailed");
}

const notes = { live: true, read: websiteNotes(null).read };

// The part of SharedChart.jsx that is drawn once a reader can read live charts.
export function LiveSharedChart({ client, hat, id }) {
  const { t, lang } = useLang();
  const copy = pulseCopy(t, hat);
  const api = useMemo(() => createPulseApi(client), [client]);
  const [read, setRead] = useState({ chart: null, failure: null, busy: true });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setRead({ chart: null, failure: null, busy: true });
    withLoadDeadline(() => api.readShared(hat, id))
      .then((chart) => { if (current) setRead({ chart, failure: null, busy: false }); })
      .catch((error) => { if (current) setRead({ chart: null, failure: failureKey(error), busy: false }); });
    return () => { current = false; };
  }, [api, hat, id, attempt]);
  const { chart, failure, busy } = read;
  const source = chart?.spec && pulseCountedFrom(copy, lang, chart.spec.measure, chart.figures.countedFrom, [], chart.figures.finishedMonths);
  return (
    <section className="pulse-card shared-chart" aria-label={chart ? t("pulse.sharedChartNamed", { title: chart.title }) : t("inbox.sharedChart")} aria-busy={busy || undefined}>
      <p className="pulse-card__title">{chart?.title ?? t("inbox.sharedChart")}</p>
      {busy && <p className="pulse-note" role="status">{t("pulse.sharedChartChecking")}</p>}
      {failure && <p className="pulse-note pulse-note--alert" role="alert">{t(failure)}</p>}
      {chart && !chart.spec && <p className="pulse-note" role="status">{t("pulse.sharedChartUnavailable")}</p>}
      {chart?.spec && <>
        <p className="pulse-note">{copy.measures[chart.spec.measure]} · {copy.periods[chart.spec.period]} · {copy.scopes[chart.scope]}</p>
        <PulseChart figures={chart.figures} spec={chart.spec} title={chart.title} copy={copy} lang={lang} goal={chart.goal ?? null}
          timeline={monthsAvailable(chart) ? { chart, hat, copy, notes, identity: chart.id } : null} name={`pulse:shared:${chart.id}`} />
        {source && <p className="pulse-note">{source}</p>}
      </>}
      <div className="pulse-actions"><Button variant="secondary" pending={busy} onClick={() => setAttempt((n) => n + 1)}>{t("pulse.sharedChartRefresh")}</Button></div>
    </section>
  );
}
