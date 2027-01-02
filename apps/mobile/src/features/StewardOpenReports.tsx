import { useRouter } from 'expo-router';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { zoneForGroup } from '../../../../src/lib/groupTimeZoneModel.js';
import { Body, Button, Card, Heading } from '../components/ui';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { beHeardCategoryLabel } from '../services/beHeard';
import {
  convertStewardReport, listStewardReports, OPEN_REPORT_LIMIT, StaffCaseReadError, type StaffCaseWrite, type StewardReport,
} from '../services/staffCaseIntake';
import { formatFormSubmittedAt } from '../services/stewardFormReview';
import { spacing } from '../theme/tokens';
import { caseActionError, staffCaseCopy } from './staffCaseIntakeCopy';
import { useStaffCaseAccess, type StaffCaseAccess } from './useStaffCaseAccess';

// The open reports of the members a Steward covers, and the step that turns
// one into a case, as on the website's caseload page (#15639). A database
// without the list, and one that lets this Steward read no reports, show
// nothing here. The shared demo has no list of its own.
export function StewardOpenReports() {
  const { access, practice } = useStaffCaseAccess('steward');
  return access && !practice ? <OpenReports key={access.key} access={access} /> : null;
}

function OpenReports({ access }: { access: StaffCaseAccess }) {
  const { catalogLabel, language, regionalFormats } = useNativeUi();
  const { viewerZone, zones } = useSessionViewerTimeZone();
  const copy = staffCaseCopy[language];
  const router = useRouter();
  const [page, setPage] = useState<Awaited<ReturnType<typeof listStewardReports>> | null>(null);
  const [readError, setReadError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [activeID, setActiveID] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ title: string; result: StaffCaseWrite } | null>(null);
  const busyRef = useRef(false);
  const generation = useRef(0);
  const attempt = useRef(0);
  // A title of blanks only is no reason to hide a report: its type names it.
  const name = (report: StewardReport) => report.title || catalogLabel(beHeardCategoryLabel(report.category));

  async function load() {
    const scope = access.capture();
    if (!scope.current()) return;
    const ticket = ++generation.current;
    setLoading(true);
    setReadError(null);
    try {
      const next = await listStewardReports(scope);
      if (scope.current() && ticket === generation.current) setPage(next);
    } catch (error) {
      if (scope.current() && ticket === generation.current) setReadError(error);
    } finally {
      if (scope.current() && ticket === generation.current) setLoading(false);
    }
  }
  const reload = useEffectEvent(load);
  useEffect(() => {
    void reload();
    return () => { generation.current += 1; };
  }, []);

  async function convert(report: StewardReport) {
    const scope = access.capture();
    if (busyRef.current || !scope.current()) return;
    busyRef.current = true;
    attempt.current += 1;
    setActiveID(report.id);
    setOutcome(null);
    try {
      const answer = await convertStewardReport(scope, report.id);
      if (!scope.current()) return;
      // The same person is still here, so an answer nobody could check is said.
      const result: StaffCaseWrite = answer.kind === 'stale' ? { kind: 'unconfirmed' } : answer;
      setOutcome({ title: name(report), result });
      // A report leaves the list when its case is confirmed. After any other
      // answer it stays, and the list is read again.
      if (result.kind === 'confirmed') {
        setPage((current) => current && { ...current, rows: current.rows.filter((item) => item.id !== report.id) });
      }
      await load();
    } finally {
      busyRef.current = false;
      if (scope.current()) setActiveID(null);
    }
  }

  const result = outcome?.result;
  const problem = result?.kind === 'unconfirmed' ? copy.reportUncertain : result?.kind === 'practice' ? copy.practiceDone
    : result?.kind === 'refused' ? result.cause === 'changed' ? copy.reportKept : copy.errors[result.cause] : null;
  const feedback = activeID ? copy.saving : result?.kind === 'confirmed' ? copy.converted
    : outcome && problem ? copy.reportProblem(outcome.title, problem) : null;
  const absent = readError instanceof StaffCaseReadError && readError.absent;
  const readFailure = readError === null || absent ? null : caseActionError(copy, readError);
  // Drawn with the title the member typed; said without it.
  useAlertAnnouncement(activeID ? feedback : problem ?? feedback, attempt.current);
  useAlertAnnouncement(readFailure);
  if (absent || (page === null && !readFailure)) return null;

  const chapter = access.capture().chapter;
  const chapterZone: string | null = zones.released && zones.chapters.some((item) => item.chapterId === chapter)
    ? zoneForGroup(zones, { chapterId: chapter, unitId: null }) : null;
  const confirmed = result?.kind === 'confirmed' ? result : null;
  return (
    <Card>
      <Heading level={2}>{copy.reports}</Heading>
      <Body muted>{copy.reportsNote}</Body>
      {readFailure ? <Body>{readFailure}</Body> : null}
      {feedback ? <Body>{feedback}</Body> : null}
      {confirmed ? <Button fitWords variant="secondary" label={copy.view} onPress={() => {
        if (access.capture().current()) router.push(`/issue/${encodeURIComponent(confirmed.id)}` as never);
      }} /> : null}
      <Button fitWords variant="secondary" label={copy.refresh} busy={loading && activeID === null} disabled={activeID !== null}
        disabledReason={copy.saving} onPress={() => { if (!busyRef.current) void load(); }} />
      {page?.rows.length === 0 && !page.capped && !readFailure ? <Body muted>{copy.noReports}</Body> : null}
      {page?.capped ? <Body muted>{copy.partialReports(OPEN_REPORT_LIMIT)}</Body> : null}
      {page?.rows.map((report) => {
        const title = name(report);
        const details = [
          catalogLabel(beHeardCategoryLabel(report.category)), copy.reportStatus[report.status],
          formatFormSubmittedAt(report.createdAt, language, viewerZone, regionalFormats, chapterZone),
        ].join(' · ');
        return (
          <View key={report.id} style={styles.record}>
            <Heading level={3}>{title}</Heading>
            <Body muted>{details}</Body>
            <Button fitWords variant="secondary" label={copy.toCase} accessibilityLabel={`${copy.toCase}: ${title}, ${details}`}
              busy={activeID === report.id} disabled={activeID !== null} disabledReason={copy.saving} onPress={() => { void convert(report); }} />
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({ record: { gap: spacing.sm, paddingVertical: spacing.sm } });
