import { useEffect, useState } from 'react';
import {
  appendCountedEvents, countedEventLabel, countedEventsError, readCountedEvents, reportExplanationCopy,
  type CountedEvent, type EventCursor,
} from '../../../../src/features/analytics/reportExplanation.js';
import { Body, Button, Heading, Notice } from '../components/ui';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { mobileRegionalDeadline } from '../lib/organizationRegionalFormats';
import { withReadDeadline } from '../lib/readDeadline';
import { useNativeUi } from '../lib/useNativeUi';
import type { MobileSessionWriter } from '../services/supabase';

type Props = {
  organizationID: string | null;
  writer: MobileSessionWriter;
  viewerZone: string;
};

export function MyReportExplanation(props: Props) {
  const { language } = useNativeUi();
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="secondary" label={reportExplanationCopy[language].control} expanded={open} onPress={() => setOpen(!open)} />
    {open ? <CountedHistory {...props} /> : null}
  </>;
}

function CountedHistory({ organizationID, writer, viewerZone }: Props) {
  const { language, regionalFormats } = useNativeUi();
  const copy = reportExplanationCopy[language];
  const stamp = (at: string) => mobileRegionalDeadline(parseDatabaseTimestamp(at), language, viewerZone, regionalFormats) ?? copy.unknownDate;
  const [page, setPage] = useState<Awaited<ReturnType<typeof readCountedEvents>> | null>(null);
  const [rows, setRows] = useState<CountedEvent[]>([]);
  const [failure, setFailure] = useState<ReturnType<typeof countedEventsError> | null>(null);
  const [request, setRequest] = useState<{ cursor: EventCursor | null }>({ cursor: null });
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    const abort = new AbortController();
    const { cursor } = request;
    setBusy(true);
    setFailure(null);
    if (!cursor) { setRows([]); setPage(null); }

    async function read() {
      if (!organizationID || !writer.userId || !await writer.isCurrent()) {
        throw Object.assign(new Error('Session unavailable'), { kind: 'session' });
      }
      const client = await writer.client();
      const next = await readCountedEvents(client, organizationID, cursor, abort.signal);
      if (!await writer.isCurrent()) throw Object.assign(new Error('Session changed'), { kind: 'session' });
      return next;
    }

    void withReadDeadline(read()).then((next) => {
      if (abort.signal.aborted) return;
      setPage(next);
      setRows((old) => next.locked ? [] : cursor ? appendCountedEvents(old, next.events) : next.events);
    }, (error: unknown) => {
      if (abort.signal.aborted) return;
      const kind = countedEventsError(error);
      if (kind !== 'connection' && kind !== 'failed') { setPage(null); setRows([]); }
      setFailure(kind);
    }).finally(() => {
      if (!abort.signal.aborted) { setBusy(false); abort.abort(); }
    });
    return () => abort.abort();
  }, [organizationID, request, writer]);

  return <>
    <Heading level={3}>{copy.rule}</Heading>
    {[copy.participation, copy.kinds, copy.followThrough, copy.profile, copy.average].map(line => <Body key={line}>{line}</Body>)}
    <Heading level={3}>{copy.audience}</Heading>
    <Body>{copy.sharing}</Body>
    <Body>{copy.off}</Body>
    <Heading level={3}>{copy.events}</Heading>
    <Body muted>{copy.private}</Body>
    {page?.locked ? <Notice>{copy.locked}</Notice> : page ? <>
      <Body>{copy.totals(page.participationCount, page.followThroughCount)}</Body>
      <Body muted>{copy.at}: {stamp(page.readAt)}</Body>
      {rows.length ? rows.map(event => <Body key={event.id}>
        {countedEventLabel(copy, event.eventType)} · {stamp(event.occurredAt)} · {event.followThrough ? copy.countedBoth : copy.countedParticipation}
      </Body>) : <Body>{copy.empty}</Body>}
      <Body muted>{copy.changing}</Body>
    </> : null}
    {busy ? <Body>{copy.loading}</Body> : null}
    {failure ? <>
      <Notice>{copy[failure]}</Notice>
      <Button variant="secondary" label={copy.retry} onPress={() => setRequest({ cursor: page ? request.cursor : null })} />
    </> : null}
    {!failure && page?.nextCursor ? <Button variant="secondary" label={copy.older} busy={busy} onPress={() => setRequest({ cursor: page.nextCursor })} /> : null}
    {page ? <Button variant="secondary" label={copy.refresh} busy={busy} onPress={() => setRequest({ cursor: null })} /> : null}
  </>;
}
