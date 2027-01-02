// REQ-UG-NATIVE-SESSION-MANAGEMENT-20261009: Account > Sessions on
// both native platforms. The list is the server's answer and nothing else:
// there is no cached copy, no local reconstruction, and no state in which an
// unreadable list is drawn as an empty one. "Sign out everywhere" takes an
// explicit second press, then hands the account-wide revoke to the existing
// sign-out path (scope `global`), which revokes every server session, clears
// this device's protected state and returns the app to sign-in. A failure
// leaves the member signed in and says so.
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Body, Card, Heading } from '../components/ui';
import { HomeAccountButton as Button } from './HomeAccountButton';
import { useCardFailureAnnouncement } from './useCardFailureAnnouncement';
import { wrapMeta } from '../lib/lineBreaks';
import {
  memberSessionAccessibilityLabel,
  memberSessionDetail,
  memberSessionTitle,
  memberSessionsCopy,
  memberSessionsFailureMessage,
  type MemberSessionRow,
} from '../lib/memberSessionInventory';
import {
  MemberSessionsUnavailableError,
  loadMemberSessions,
  type MemberSessionsFailureKind,
} from '../services/memberSessions';
import { useNativeUi } from '../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { localizeSignOutMessage } from '../services/signOutFailure';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';

type ListState =
  | { status: 'loading' }
  | { status: 'ready'; rows: MemberSessionRow[] }
  | { status: 'failed'; kind: MemberSessionsFailureKind };

export function NativeSessionsCard() {
  const { mode, session, signOut, signOutError, signOutBusy, sampleEntryBusy, retrySessionAuthentication } = useApp();
  // The saved member language (#8303); the session rules below are unchanged.
  const { t, language, catalogLabel } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const theme = useTheme();
  const MEMBER_SESSIONS_COPY = memberSessionsCopy(language);
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [revision, setRevision] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // The confirm press that started the sign-out is the only one that may end
  // the card's working state; a second tap before the re-render is ignored.
  const signOutStarted = useRef(false);
  // Re-authentication runs at most once per account while the card is mounted
  // and is not an effect dependency: 42501 also means an unsatisfied second
  // factor, where revalidation keeps the session, and a reload on every new
  // callback identity would loop.
  const reauthenticate = useRef(retrySessionAuthentication);
  reauthenticate.current = retrySessionAuthentication;
  const reauthenticationRequested = useRef<string | null>(null);
  // The PIN/step-up session cannot read or revoke sessions: the server's
  // session RPCs require a satisfied second factor, so offering the controls
  // here would only produce a refusal. The step-up prompt beside this card is
  // the honest route.
  const enabled = mode === 'authenticated';

  const { begin, cancel } = useCardFailureAnnouncement(enabled ? session?.user.id : undefined, language);
  const listLanguage = useRef(language);
  listLanguage.current = language;

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    const announceFailure = begin();
    const userID = session?.user.id ?? null;
    setExpanded(false);
    setState({ status: 'loading' });
    loadMemberSessions().then((rows) => {
      if (active) setState({ status: 'ready', rows });
    }).catch((error: unknown) => {
      if (!active) return;
      const kind = error instanceof MemberSessionsUnavailableError ? error.kind : 'transport';
      setState({ status: 'failed', kind });
      announceFailure(memberSessionsFailureMessage(kind, listLanguage.current));
      // The server no longer accepts this device's session: another device
      // signed out everywhere, or it was revoked or expired. That is a server
      // validation failing, so hand it to the provider's re-authentication
      // path, which covers protected content and returns a dead session to
      // sign-in, instead of leaving the authenticated shell on screen.
      if (kind === 'denied' && reauthenticationRequested.current !== userID) {
        // The latch is claimed before the call so two refused reads in flight
        // cannot both revalidate, and released again when the provider reports
        // it refused — a sign-out owns the session, so nothing ran and the
        // account's one revalidation has not been spent. Without the release a
        // 42501 list answer arriving during a sign-out would consume the latch
        // and the next refused read would leave the authenticated shell on
        // screen with no revalidation at all
        // (REQ-UG-NATIVE-SESSION-MANAGEMENT-20261009).
        reauthenticationRequested.current = userID;
        void reauthenticate.current().then((revalidated) => {
          if (!revalidated && reauthenticationRequested.current === userID) {
            reauthenticationRequested.current = null;
          }
        }).catch(() => undefined);
      }
    });
    return () => { active = false; };
  }, [enabled, session?.user.id, revision, begin]);

  const reload = useCallback(() => {
    cancel();
    setRevision((value) => value + 1);
  }, [cancel]);

  const signOutEverywhere = useCallback(async () => {
    if (signOutStarted.current) return;
    signOutStarted.current = true;
    setWorking(true);
    try {
      // The sign-out path owns both the server revoke and the local teardown,
      // and it reports its own failure through `signOutError`. It never throws
      // a success, so nothing here may claim one.
      await signOut({ scope: 'global' });
    } finally {
      signOutStarted.current = false;
      setWorking(false);
      setConfirming(false);
    }
  }, [signOut]);

  if (!enabled) return null;
  const busy = working || signOutBusy || sampleEntryBusy;
  const waitReason = working ? MEMBER_SESSIONS_COPY.working
    : signOutBusy ? t('Signing out…')
    : sampleEntryBusy ? t('Wait for the account change to finish.') : undefined;
  // Keep the server-designated current device visible even for an unsorted
  // answer. Expansion affects presentation only; no sessions are discarded.
  const orderedRows = state.status === 'ready'
    ? [...state.rows].sort((left, right) => Number(right.current) - Number(left.current))
    : [];
  const visibleRows = expanded ? orderedRows : orderedRows.slice(0, 3);
  return (
    <Card>
      <Heading level={3}>{MEMBER_SESSIONS_COPY.title}</Heading>
      <Body muted>{MEMBER_SESSIONS_COPY.body}</Body>
      {state.status === 'loading' ? (
        <View accessibilityLiveRegion="polite">
          <Body accessibilityRole="progressbar" muted>{MEMBER_SESSIONS_COPY.loading}</Body>
        </View>
      ) : null}
      {state.status === 'failed' ? (
        <View>
          <Heading level={3}>{MEMBER_SESSIONS_COPY.failureTitle}</Heading>
          <Body accessibilityRole="alert">{memberSessionsFailureMessage(state.kind, language)}</Body>
          <Button label={MEMBER_SESSIONS_COPY.retry} variant="secondary" disabled={busy} disabledReason={waitReason} onPress={reload} />
        </View>
      ) : null}
      {state.status === 'ready' && state.rows.length === 0 ? (
        <View accessibilityLiveRegion="polite">
          <Body muted>{MEMBER_SESSIONS_COPY.emptyBody}</Body>
        </View>
      ) : null}
      {/* #12821: the sessions come first; the actions that act on them follow. */}
      {state.status === 'ready' && state.rows.length > 0 ? (
        // Plain rows on the card with a line between them (#12884, standards
        // 2.12): the list is not a bordered box inside the card, and its text
        // starts on the card's own text column.
        <View testID="session-list">
          {visibleRows.map((row, index) => (
            <View key={row.handle} testID="session-row" style={[styles.row, index === 0 ? null : { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
              {/* One accessible item per session: the row speaks its device,
                  its browser, whether it is this device and its last use. The
                  opaque handle is a React key only and is never spoken or
                  drawn. */}
              <View accessible accessibilityLabel={memberSessionAccessibilityLabel(row, viewerZone, language)}>
                <Body>{memberSessionTitle(row, language)}</Body>
                <Body muted>{wrapMeta(memberSessionDetail(row, viewerZone, language))}</Body>
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {orderedRows.length > 3 ? (
        <Button
          label={expanded ? MEMBER_SESSIONS_COPY.collapse : MEMBER_SESSIONS_COPY.showMore}
          variant="secondary"
          disabled={busy} disabledReason={waitReason}
          onPress={() => setExpanded((value) => !value)}
        />
      ) : null}
      {state.status === 'ready' ? (
        <Button label={MEMBER_SESSIONS_COPY.refresh} variant="secondary" disabled={busy} disabledReason={waitReason} onPress={reload} />
      ) : null}
      {confirming ? (
        <View accessibilityLiveRegion="polite">
          <Heading level={3}>{MEMBER_SESSIONS_COPY.confirmTitle}</Heading>
          <Body>{MEMBER_SESSIONS_COPY.confirmBody}</Body>
          <Button
            label={working ? MEMBER_SESSIONS_COPY.working : MEMBER_SESSIONS_COPY.confirmAction}
            variant="danger"
            busy={working}
            disabled={busy} disabledReason={waitReason}
            onPress={() => { void signOutEverywhere(); }}
          />
          <Button
            label={MEMBER_SESSIONS_COPY.confirmCancel}
            variant="quiet"
            disabled={busy} disabledReason={waitReason}
            onPress={() => setConfirming(false)}
          />
        </View>
      ) : (
        <Button
          label={MEMBER_SESSIONS_COPY.signOutEverywhere}
          variant="destructive"
          disabled={busy} disabledReason={waitReason}
          onPress={() => setConfirming(true)}
        />
      )}
      {/* The sign-out path's own refusal. It is shown here too so a member who
          pressed "Sign out everywhere" reads the outcome at the control they
          used. NativeSignOut (iOS) and SignOutFailedPanel (Android) already
          announce this provider error, so this copy has no live region. */}
      {signOutError ? (
        <View>
          <Body accessibilityRole="alert">{localizeSignOutMessage(signOutError, catalogLabel)}</Body>
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 56, paddingVertical: spacing.md, justifyContent: 'center' },
});
