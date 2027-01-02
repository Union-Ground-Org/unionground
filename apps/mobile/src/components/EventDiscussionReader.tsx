import { ReasonedPressable } from './ReasonedPressable';
// Event contact discussion reader: the organizer reads a chosen opted-in
// participant's thread, a participant reads the thread with the organizer.
// Read-only by design — replying goes through the sheet's explicit Message…
// composer, where the server rechecks consent, RSVP and organizer identity.

import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { eventDiscussionCatalogue } from '../../../../src/lib/i18n/eventDiscussion.js';
import { lookup } from '../../../../src/lib/i18n/runtime.js';
import { ConnectedWorkflowError } from '../../../../src/features/connectedWorkflows/api.js';
import type {
  ConnectedEventMessage,
  ConnectedEventMessagePage,
  ConnectedPerson,
  ConnectedSourceRef,
  ConnectedWorkflowApi,
  ConnectedWorkflowContext,
} from '../lib/connectedWorkflows';
import { connectedDiscussionCopy, type ConnectedLanguage } from '../lib/connectedWorkflowsCopy';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { useApp } from '../state/AppProvider';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { readsAsNoAnswer } from '../lib/fetchNoAnswer';
import { isReadRefusal } from '../lib/readRefusal';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, spacing } from '../theme/tokens';

import { typeface } from '../theme/typeface';
import { compareCodeUnits, compareStamps } from '../lib/compareText';
type PageKind = 'people' | 'messages';
type PageFailure = keyof (typeof connectedDiscussionCopy)['en']['initialReadFailure'];
const connectedWorkflowsT = (language: ConnectedLanguage, key: string): string =>
  String(lookup(eventDiscussionCatalogue, language, key));

function readFailure(cause: unknown): PageFailure {
  if (!(cause instanceof ConnectedWorkflowError)) return 'failed';
  const failure: { code?: string; sqlState?: string; status?: number | null; cause?: unknown } = cause;
  // A read that threw before any reply keeps what was thrown as its cause; it
  // is a lost connection only in a fetch's own words, Expo's "fetch failed: …"
  // among them, through the shared reading (ledger 1490).
  const thrown = failure.cause;
  const thrownWords = typeof thrown === 'object' && thrown !== null && 'message' in thrown ? String(thrown.message) : '';
  if (failure.code === 'network' && (failure.status === 0 || (failure.status == null && readsAsNoAnswer(thrownWords)))) {
    return 'connection';
  }
  if (['PGRST301', 'PGRST302', 'PGRST303'].includes(failure.sqlState ?? '')) return 'signIn';
  const detail = failure.cause;
  if (failure.sqlState === '42501' && typeof detail === 'object' && detail !== null && 'message' in detail) {
    if (detail.message === 'step-up required') return 'stepUp';
    if (detail.message === 'authentication required') return 'verify';
  }
  return 'failed';
}

function isTemporaryReadFailure(cause: unknown, reason: PageFailure): boolean {
  if (!(cause instanceof ConnectedWorkflowError) || isReadRefusal(cause)) return false;
  const failure: { sqlState?: string | null; status?: number | null } = cause;
  return reason === 'connection'
    || [408, 502, 503, 504].includes(failure.status ?? -1)
    || /^PGRST00[0-3]$/.test(failure.sqlState ?? '');
}

type Props = {
  reference: ConnectedSourceRef;
  context: ConnectedWorkflowContext | null;
  api: ConnectedWorkflowApi;
  language: ConnectedLanguage;
};

// TalkBack reads a radio's choice from `checked`; VoiceOver reads `selected`
// and would hear `checked` a second time as the radio's value (#10918).
const radioState = (chosen: boolean) => (Platform.OS === 'android' ? { checked: chosen } : { selected: chosen });

function dedupePeople(rows: ConnectedPerson[], incoming: ConnectedPerson[]): ConnectedPerson[] {
  return [...new Map([...rows, ...incoming].map((person) => [person.id, person])).values()];
}

function dedupeMessages(rows: ConnectedEventMessage[], incoming: ConnectedEventMessage[]): ConnectedEventMessage[] {
  return [...new Map([...rows, ...incoming].map((message) => [message.id, message])).values()];
}

export function EventDiscussionReader({ reference, context, api, language }: Props) {
  const theme = useTheme();
  const copy = connectedDiscussionCopy[language];
  // #9530: message times on the reader's delivered group clock with the zone, never the device's.
  const { regionalFormats } = useApp();
  const { viewerZone } = useSessionViewerTimeZone();
  const [people, setPeople] = useState<ConnectedPerson[]>([]);
  const [peopleCursor, setPeopleCursor] = useState<string | null>(null);
  const [participant, setParticipant] = useState('');
  const [messages, setMessages] = useState<ConnectedEventMessage[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [pageError, setPageError] = useState<{ kind: PageKind | 'initial'; reason: PageFailure } | null>(null);
  const generation = useRef(0);
  const organizer = context?.contactRole === 'organizer';

  useEffect(() => {
    const ticket = ++generation.current;
    setUnavailable(false); setPageError(null); setMessages(null); setCursor(null); setBusy(true);
    const request = organizer && !participant
      ? api.recipients(reference)
      : api.eventMessages(reference.id, organizer ? participant || null : null);
    Promise.resolve(request)
      .then((page) => {
        if (generation.current !== ticket) return;
        if ('status' in page) {
          if (page.status === 'unavailable') { setUnavailable(true); return; }
          setPeople(page.items); setPeopleCursor(page.nextCursor);
        } else {
          if (!page.available) { setUnavailable(true); return; }
          setMessages(page.items); setCursor(page.nextCursor);
        }
      })
      .catch((cause: unknown) => {
        if (generation.current === ticket) setPageError({ kind: 'initial', reason: readFailure(cause) });
      })
      .finally(() => { if (generation.current === ticket) setBusy(false); });
    return () => { generation.current += 1; };
  }, [api, organizer, participant, reference]);

  async function more(kind: PageKind) {
    if (busy) return;
    const ticket = generation.current;
    const retryThread = kind === 'people' && messages === null && participant !== ''
      && (pageError?.kind === 'people' || pageError?.kind === 'initial');
    let failureKind: PageKind | 'initial' = kind;
    setBusy(true); setUnavailable(false); setPageError(null);
    try {
      const page = kind === 'people'
        ? await api.recipients(reference, peopleCursor)
        : await api.eventMessages(reference.id, organizer ? participant || null : null, cursor);
      if (generation.current !== ticket) return;
      const peoplePage = 'status' in page;
      const available = peoplePage ? page.status === 'available' : page.available;
      // A participant-page retry restores a cleared thread. Loaded messages
      // keep their history and pagination cursor.
      let thread: ConnectedEventMessagePage | null = null;
      if (peoplePage && available && retryThread) {
        failureKind = 'initial';
        thread = await api.eventMessages(reference.id, participant);
        if (generation.current !== ticket) return;
      }
      if (!available || (thread && !thread.available)) {
        setMessages(null); setPeople([]); setCursor(null); setPeopleCursor(null); setUnavailable(true); return;
      }
      if (peoplePage) {
        setPeople((rows) => dedupePeople(rows, page.items)); setPeopleCursor(page.nextCursor);
        if (thread) { setMessages(thread.items); setCursor(thread.nextCursor); }
      } else {
        setMessages((rows) => dedupeMessages(rows ?? [], page.items)); setCursor(page.nextCursor);
      }
    } catch (cause) {
      if (generation.current === ticket) {
        // A temporary failure during participant pagination says nothing about the open thread.
        // Other errors may reflect a change in access to this event.
        const reason = readFailure(cause);
        if (kind === 'messages' || !isTemporaryReadFailure(cause, reason)) setMessages(null);
        setPageError({ kind: failureKind, reason });
      }
    } finally {
      if (generation.current === ticket) setBusy(false);
    }
  }

  const rows = [...(messages ?? [])].sort((a, b) => compareStamps(a.createdAt, b.createdAt) || compareCodeUnits(a.id, b.id));

  function pageAlertText(kind: PageKind | 'initial'): string | null {
    if (pageError?.kind !== kind) return null;
    const peoplePage = kind === 'people';
    const reason = pageError.reason;
    let text: string;
    if (kind === 'initial') {
      text = copy.initialReadFailure[reason];
    } else if (reason === 'stepUp') {
      text = peoplePage ? copy.morePeopleStepUp : connectedWorkflowsT(language, 'connectedWorkflows.discussion.moreStepUp');
    } else if (reason === 'signIn' || reason === 'verify') {
      const base = peoplePage ? 'morePeople' : 'more';
      const detail = reason === 'signIn' ? 'SignIn' : 'Verify';
      text = connectedWorkflowsT(language, `connectedWorkflows.discussion.${base}${detail}`);
    } else if (reason === 'connection') {
      text = peoplePage ? copy.morePeopleConnection : copy.moreConnection;
    } else {
      text = peoplePage ? copy.morePeopleFailed : copy.moreFailed;
    }
    return text;
  }

  // Each refusal line is announced when it appears, on both platforms (#10918).
  // Only one page error shows at a time; each failure is its own attempt, so
  // the same refusal after another press is spoken again.
  const pageAlert = pageError ? pageAlertText(pageError.kind) : null;
  const unavailableAlert = unavailable ? copy.failed : null;
  useAlertAnnouncement(pageAlert, pageError);
  useAlertAnnouncement(unavailableAlert);
  const alertLine = (text: string | null) => (text
    ? <Text accessibilityRole="alert" style={{ color: theme.destructive }}>{text}</Text>
    : null);
  const alertFor = (kind: PageKind | 'initial') => (pageError?.kind === kind ? alertLine(pageAlert) : null);

  return (
    <View accessibilityRole="none" accessibilityLabel={copy.participant} style={styles.block}>
      {organizer ? (
        <View style={styles.people}>
          <Text style={[styles.label, { color: theme.mutedForeground }]}>{copy.participant}</Text>
          {/* TalkBack reads a radio's choice from `checked`, VoiceOver from `selected`;
              each platform gets its own, so VoiceOver does not hear it twice (#10918). */}
          <ReasonedPressable
            accessibilityRole="radio"
            accessibilityState={radioState(participant === '')}
            disabled={busy} disabledReason={copy.loading} reasonShown
            onPress={() => setParticipant('')}
            style={styles.personRow}
          >
            <Text style={{ color: participant === '' ? theme.primary : theme.foreground }}>{copy.choose}</Text>
          </ReasonedPressable>
          {people.map((person) => (
            <ReasonedPressable
              key={person.id}
              accessibilityRole="radio"
              accessibilityState={radioState(participant === person.id)}
              disabled={busy} disabledReason={copy.loading} reasonShown
              onPress={() => setParticipant(person.id)}
              style={styles.personRow}
            >
              <Text style={{ color: participant === person.id ? theme.primary : theme.foreground }}>{person.label}</Text>
            </ReasonedPressable>
          ))}
          {peopleCursor ? (
            <ReasonedPressable accessibilityRole="button" disabled={busy} disabledReason={copy.loading} reasonShown onPress={() => { void more('people'); }} style={styles.moreRow}>
              <Text style={{ color: theme.primary }}>{copy.morePeople}</Text>
            </ReasonedPressable>
          ) : null}
          {alertFor('people')}
        </View>
      ) : null}
      {busy ? <Text style={{ color: theme.mutedForeground }}>{copy.loading}</Text> : null}
      {alertLine(unavailableAlert)}
      {alertFor('initial')}
      {!busy && !unavailable && !pageError && messages?.length === 0 && (!organizer || participant) ? (
        <Text style={{ color: theme.mutedForeground }}>{copy.empty}</Text>
      ) : null}
      {rows.map((message) => (
        <View key={message.id} style={[styles.message, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.who, { color: theme.foreground }]}>
            {message.mine ? copy.you : message.senderRole === 'organizer' ? copy.organizer : copy.attendee}
          </Text>
          <Text style={{ color: message.redacted ? theme.mutedForeground : theme.foreground }}>
            {message.redacted ? copy.removed : message.body}
          </Text>
          <Text style={{ color: theme.mutedForeground }}>
            {formatZoneInstant(parseDatabaseTimestamp(message.createdAt), language, viewerZone, regionalFormats) ?? copy.timeUnavailable}
          </Text>
        </View>
      ))}
      {cursor ? (
        <ReasonedPressable accessibilityRole="button" disabled={busy} disabledReason={copy.loading} reasonShown onPress={() => { void more('messages'); }} style={styles.moreRow}>
          <Text style={{ color: theme.primary }}>{copy.more}</Text>
        </ReasonedPressable>
      ) : null}
      {alertFor('messages')}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: spacing.sm },
  people: { gap: spacing.xs },
  label: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  personRow: { minHeight: minimumTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.xs },
  moreRow: { minHeight: minimumTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.xs },
  message: { gap: spacing.xs, padding: spacing.sm, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  who: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
});
