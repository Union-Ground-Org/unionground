import { useEffect, useState } from 'react';

import { ParetoChart } from '../components/ParetoChart';
import { Card } from '../components/ui';
import { buildPareto, paretoFloor, type ParetoRow } from '../lib/chartKindsShared';
import { withReadDeadline } from '../lib/readDeadline';
import { useNativeUi } from '../lib/useNativeUi';
import { loadChapterIntakeByType } from '../services/beHeard';
import { GroupStepProposals } from './StewardEscalationCards';

// REQ-UNIONGROUND-PARETO-SURVEY-REASONS-AND-PHONE-INTAKE-20261209 (#13433): the
// chapter desk's reports by type on the phone's Be heard screen, the website's
// Voice panel chart (W19), counted on the server for every report the desk can
// read. It shows for a steward or coordinator wearing that role in the chapter
// (W13; member_intake_reports_read grants them the chapter's reports). The card
// owns its read, so a failed count shows the card's own message and Try again
// (standards 2.11). A type under the floor of 25 is Hidden.

const INTAKE_DESK_HATS: ReadonlySet<string> = new Set(['steward', 'coordinator']);

/** Whether the person's worn desk reads the chapter's reports. */
export function showsChapterReportsByType(deskHat: string | null, chapterRoles: readonly string[]): boolean {
  return deskHat !== null && INTAKE_DESK_HATS.has(deskHat) && chapterRoles.includes(deskHat);
}

const ARRIVAL = 'voice:intake-by-type';

export function ChapterReportsByType({ refresh, groupStep = false }: { refresh: string; groupStep?: boolean }) {
  const { catalogLabel } = useNativeUi();
  const [attempt, setAttempt] = useState(0);
  const [rows, setRows] = useState<ParetoRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    setFailed(false);
    void withReadDeadline(loadChapterIntakeByType())
      .then((next) => { if (current) setRows(next); })
      .catch(() => { if (current) { setRows(null); setFailed(true); } });
    return () => { current = false; };
  }, [attempt, refresh]);
  const retry = () => { setFailed(false); setAttempt((value) => value + 1); };
  const figures = rows === null ? null : buildPareto(rows.map((row) => ({ ...row, label: catalogLabel(row.label) })), { floor: paretoFloor() });
  return <><Card>{failed ? <ParetoChart status="error" use="intake" arrivalKey={ARRIVAL} onRetry={retry} />
    : figures === null ? <ParetoChart status="loading" use="intake" arrivalKey={ARRIVAL} />
    : <ParetoChart use="intake" arrivalKey={ARRIVAL} figures={figures} />}</Card>
    {/* A committee member proposes a group step on a type the chart shows. */}
    {groupStep && !failed && figures ? <GroupStepProposals types={figures.bars} /> : null}</>;
}
