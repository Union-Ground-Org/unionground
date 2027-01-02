import { useRouter } from 'expo-router';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';

import { Body, Button, Card, Heading } from '../components/ui';
import { neutralCaseLine } from '../lib/caseStepLabels';
import { deviceCalendarDay } from '../lib/evidenceTimestamp';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { useOrganizationCaseTypes } from '../services/organizationCaseTypes';
import {
  claimCase, listUnassignedCases, type StaffCaseWrite, type UnassignedCase,
} from '../services/staffCaseIntake';
import { spacing } from '../theme/tokens';
import { caseActionError, staffCaseCopy } from './staffCaseIntakeCopy';
import { useStaffCaseAccess, type StaffCaseAccess } from './useStaffCaseAccess';

type RenderedRow = { title: string; note?: string | null };

export function UnassignedChapterCases({ onChanged }: { onChanged?: () => void }) {
  const { language, locale, regionalFormats, catalogLabel, t } = useNativeUi();
  const copy = staffCaseCopy[language];
  const scope = useStaffCaseAccess('steward');
  const catalog = useOrganizationCaseTypes(scope.app);
  if (!scope.allowed) return null;
  if (!scope.access) return <Card><Heading level={2}>{copy.waiting}</Heading><Body muted>{scope.switching ? copy.switching : copy.scopeUnavailable}</Body></Card>;
  return <UnassignedCaseList key={scope.access.key} access={scope.access} onChanged={onChanged} render={(item) => {
    const topic = item.title || neutralCaseLine(item, catalogLabel, { language, catalog }) || copy.view;
    const due = deviceCalendarDay(item.deadline, locale, { dateOnly: true, regionalFormats });
    return { title: [item.number, topic].filter(Boolean).join(' · '), note: due ? t('Due {date}', { date: due }) : null };
  }} />;
}

function UnassignedCaseList({ access, render, onChanged }: {
  access: StaffCaseAccess; render(item: UnassignedCase): RenderedRow; onChanged?: () => void;
}) {
  const { language } = useNativeUi();
  const copy = staffCaseCopy[language];
  const router = useRouter();
  const [page, setPage] = useState<Awaited<ReturnType<typeof listUnassignedCases>> | null>(null);
  const [readError, setReadError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [activeID, setActiveID] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ id: string; result: StaffCaseWrite } | null>(null);
  const [mustRefresh, setMustRefresh] = useState(false);
  const [confirmedRows, setConfirmedRows] = useState<Record<string, string>>({});
  const busyRef = useRef<string | null>(null);
  const generation = useRef(0);
  const attempt = useRef(0);

  async function load() {
    const scope = access.capture();
    if (!scope.current()) return;
    const ticket = ++generation.current;
    setLoading(true);
    setReadError(null);
    try {
      const next = await listUnassignedCases(scope);
      if (scope.current() && ticket === generation.current) {
        setPage(next);
        setConfirmedRows({});
        setMustRefresh(false);
      }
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

  async function act(id: string) {
    const scope = access.capture();
    if (busyRef.current || !scope.current() || loading || readError !== null || mustRefresh || confirmedRows[id]) return;
    busyRef.current = id;
    attempt.current += 1;
    setActiveID(id);
    setOutcome(null);
    try {
      const result = await claimCase(scope, id);
      if (!scope.current() || result.kind === 'stale') return;
      setOutcome({ id, result });
      if (result.kind === 'confirmed') {
        setConfirmedRows((previous) => ({ ...previous, [id]: result.id }));
        onChanged?.();
        void load();
      } else if (result.kind === 'unconfirmed') setMustRefresh(true);
    } finally {
      busyRef.current = null;
      if (scope.current()) setActiveID(null);
    }
  }

  const result = outcome?.result;
  const feedback = activeID ? copy.saving : result?.kind === 'confirmed'
    ? copy.confirmed(copy.claimed, result.number)
    : result?.kind === 'unconfirmed' ? copy.sourceUncertain : result?.kind === 'practice' ? copy.practiceDone
      : result?.kind === 'refused' ? copy.errors[result.cause] : null;
  const readFailure = readError === null ? null : caseActionError(copy, readError);
  // Drawn with the case number; said without it.
  useAlertAnnouncement(!activeID && result?.kind === 'confirmed' && result.number ? `${copy.claimed}.` : feedback, attempt.current);
  useAlertAnnouncement(readFailure);
  const viewCase = (id: string) => {
    if (access.capture().current()) router.push(`/issue/${encodeURIComponent(id)}` as never);
  };
  const confirmed = result?.kind === 'confirmed' ? result : null;
  const visibleRows = readFailure ? undefined : page?.rows.filter((item) => !confirmedRows[item.id]);

  return (
    <Card>
      <Heading level={2}>{copy.waiting}</Heading>
      {access.practice && <Body muted>{copy.practice}</Body>}
      {loading && <Body muted>{copy.load}</Body>}
      {readFailure && <Body>{readFailure}</Body>}
      {feedback && <Body>{feedback}</Body>}
      {confirmed && <Button fitWords variant="secondary" label={copy.view} onPress={() => viewCase(confirmed.id)} />}
      <Button fitWords variant="secondary" label={copy.refresh} busy={loading} disabled={activeID !== null}
        disabledReason={copy.saving} onPress={() => { if (!busyRef.current) void load(); }} />
      {visibleRows?.length === 0 && !loading && !readFailure && !page?.capped && <Body muted>{copy.noWaiting}</Body>}
      {page?.capped && <Body muted>{copy.partialWaiting}</Body>}
      {visibleRows?.map((item) => {
        const display = render(item);
        const reason = readFailure || (mustRefresh ? copy.sourceUncertain : activeID ? copy.saving : loading ? copy.load : null);
        return (
          <View key={item.id} style={styles.record}>
            <Heading level={3}>{display.title}</Heading>
            {display.note ? <Body muted>{display.note}</Body> : null}
            <Button fitWords variant="secondary" label={copy.claim}
              accessibilityLabel={`${copy.claim}: ${[display.title, display.note].filter(Boolean).join(' · ')}`}
              busy={activeID === item.id} disabled={Boolean(reason)} disabledReason={reason ?? undefined} onPress={() => void act(item.id)} />
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({ record: { gap: spacing.sm, paddingVertical: spacing.sm } });
