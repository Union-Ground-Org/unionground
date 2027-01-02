import { useEffect, useState } from "react";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { loadIntakeCountsByType } from "../../features/charts/intakeByType.js";
import { buildPareto, paretoFloor, paretoRowsFromItems } from "../../features/charts/pareto.js";
import { GroupStepProposals } from "../StewardEscalation.jsx";
import { ParetoCard } from "./ParetoCard.jsx";

// The
// chapter desk's reports by type on the Voice panel, counted on the server for
// every report the desk can read (intakeByType.js), not only the newest 200
// the list loads. The card owns this read, so a failed count shows the card's
// own message and Try again. With no data client (the fixture
// preview) it counts the rows it holds, as before. `label` names a type.
// `groupStepApi` lets a Steward propose a group step on a type the chart shows.
export function IntakeByTypeCard({ client = null, intake = [], label = (key) => key, groupStepApi = null }) {
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState({ status: "loading", rows: null });
  // A report filed, triaged or converted here reloads the list; the counts follow.
  const listed = (intake || []).map((item) => `${item.id}:${item.category}`).join("|");
  useEffect(() => {
    if (!client) return undefined;
    let current = true;
    setRead((prior) => (prior.rows ? prior : { status: "loading", rows: null }));
    withLoadDeadline(loadIntakeCountsByType(client))
      .then((rows) => { if (current) setRead({ status: "ready", rows }); })
      .catch(() => { if (current) setRead({ status: "error", rows: null }); });
    return () => { current = false; };
  }, [client, listed, attempt]);
  const rows = client ? read.rows?.map((row) => ({ ...row, label: label(row.key) })) : paretoRowsFromItems(intake, (item) => item.category, label);
  const status = client ? read.status : "ready";
  const pareto = status === "ready" ? buildPareto(rows, { floor: paretoFloor() }) : null;
  return <>
    <ParetoCard
      name="hub:intake-by-type"
      use="intake"
      status={status}
      onRetry={() => { setRead({ status: "loading", rows: null }); setAttempt((value) => value + 1); }}
      pareto={pareto}
    />
    {groupStepApi && <GroupStepProposals types={pareto?.bars ?? []} api={groupStepApi} />}
  </>;
}
