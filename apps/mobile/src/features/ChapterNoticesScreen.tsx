import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Body, Button, Card, Heading, Screen, StateMessage } from '../components/ui';
import { isSessionSignInRefusal, readChapterLeadershipScope, type ChapterLeadershipScope } from '../lib/chapterLeadershipScope';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import { isAuthoritativeReadRefusal, isReadRefusal } from '../lib/readRefusal';
import { resumeDraftKey, retireNoticeResumeDrafts, retireResumeDraft } from '../lib/resumeDraftHolder';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { HELD_ZONES, readGroupTimeZones, type GroupTimeZones } from '../services/groupTimeZones';
import { zoneForGroup } from '../../../../src/lib/groupTimeZoneModel.js';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { changeSentNoticeArchive, loadMySentNotices, type SentNotice } from '../services/stewardDeskSections';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { NoticeComposer } from './NoticeComposer';
import { usePendingNoticeSend } from './noticePendingSend';
import { useDeskScope } from './StewardDeskSectionsScreen';

// BUG-UG-NATIVE-OFFICERS-CANNOT-INVITE-SCHEDULE-OR-DRAFT-ON-THE-PHONE-20261118
// (#9099, part 2 of 4): working as Chapter Administrator or President, an
// officer writes and sends a chapter notice on the phone, as the website's
// notice desk does (src/features/notices/OfficerNoticeDesk.jsx), and sees the
// notices they sent. The composer is the Steward desk's Broadcasts composer;
// the audience list and the publish call are the website's own
// (src/lib/noticeAudience.js), and the server checks the role again.
// #14556: a Regional rep uses this same desk. Its composer offers
// only the region groups the rep's anchor covers, and the list below is the
// rep's own sent notices (member_broadcast_manageable admits an author's own),
// so "Check the notices you sent" reloads a list that holds the group notice.
export function ChapterNoticesScreen({ title }: { title: string }) {
  const scope = useDeskScope();
  const { session, sessionRestricted, organizationID, organizationRoles, chapterRoles, chapterMemberships } = useApp();
  const leadership = useMemo(
    () => readChapterLeadershipScope({ organizationID, organizationRoles, chapterRoles, chapterMemberships }),
    [organizationID, organizationRoles, chapterRoles, chapterMemberships],
  );
  const sessionUserID = session?.user?.id ?? '';
  const deskKey = `${scope.key}|${sessionUserID}|${sessionRestricted ? 'restricted' : 'open'}|${leadership.fingerprint}`;
  return (
    <NoticeDesk
      key={deskKey}
      title={title}
      scope={scope}
      leadership={leadership}
      sessionRestricted={Boolean(sessionRestricted)}
    />
  );
}

function isUnconfirmedChapterNotice(notice: SentNotice, leadership: ChapterLeadershipScope): boolean {
  return notice.chapterId !== null
    && notice.authoredByCaller !== true
    && !leadership.canAccessChapter(notice.chapterId);
}

function appendUniqueNotices(existing: SentNotice[], incoming: SentNotice[]): SentNotice[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map((notice) => notice.id));
  const additions = incoming.filter((notice) => !seen.has(notice.id));
  return additions.length === 0 ? existing : [...existing, ...additions];
}

function NoticeDesk({ title, scope, leadership, sessionRestricted }: {
  title: string;
  scope: ReturnType<typeof useDeskScope>;
  leadership: ChapterLeadershipScope;
  sessionRestricted: boolean;
}) {
  const { t, language, regionalFormats, catalogLabel } = useNativeUi();
  const app = useApp();
  const { chapterMemberships, refreshChapterMemberships } = app;
  const sessionUserID = app.session?.user?.id ?? scope.userID;
  const sendOwner = sessionUserID ? `${sessionUserID}|${scope.chapterID}` : '';
  const heldSend = usePendingNoticeSend(sendOwner);
  const theme = useTheme();
  const writer = useBusinessWriter();
  const [zones, setZones] = useState<GroupTimeZones>(HELD_ZONES);
  const [sent, setSent] = useState<Awaited<ReturnType<typeof loadMySentNotices>> | null>(null);
  const [cursor, setCursor] = useState<SentNotice | null>(null);
  const [archived, setArchived] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refused, setRefused] = useState(false);
  const [loadErrorKey, setLoadErrorKey] = useState<NativeUiKey>('Posted notices could not be loaded.');
  const [firstPageSync, setFirstPageSync] = useState<'idle' | 'checking' | 'failed' | 'retrying'>('idle');
  const [olderFailed, setOlderFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [confirmation, setConfirmation] = useState<SentNotice | null>(null);
  const [feedback, setFeedback] = useState('');
  // Heard with TalkBack, Dec 24, 2026: "Notice sent." was shown and not said.
  // Every action clears the line first, so the same words are said again.
  useAlertAnnouncement(feedback || null);
  // The next send starts: what the last one said no longer holds beside it.
  const sending = heldSend !== null;
  useEffect(() => { if (sending) setFeedback(''); }, [sending]);
  const [busy, setBusy] = useState<string | null>(null);
  const actionLock = useRef(false);
  const pageRequest = useRef(0);
  const olderRequest = useRef(false);
  const disposedRef = useRef(false);
  const refusedRef = useRef(false);
  const syncEpochRef = useRef(0);
  const syncInFlightRef = useRef(false);
  const ownSyncInProgressRef = useRef(false);
  const [syncSettledToken, setSyncSettledToken] = useState(0);
  const syncLoadKeyRef = useRef<string | null>(null);
  const pendingPostSyncRevalidationRef = useRef(false);
  const appRef = useRef(app);
  appRef.current = app;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const sentRef = useRef(sent);
  sentRef.current = sent;
  const previousMembershipsRef = useRef(chapterMemberships);
  const leadershipRef = useRef(leadership);
  leadershipRef.current = leadership;
  const refreshMembershipsRef = useRef(refreshChapterMemberships);
  refreshMembershipsRef.current = refreshChapterMemberships;
  const [olderBusy, setOlderBusy] = useState(false);
  const refresh = () => setReload((value) => value + 1);

  useLayoutEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      pageRequest.current += 1;
      syncEpochRef.current += 1;
      syncInFlightRef.current = false;
      ownSyncInProgressRef.current = false;
      pendingPostSyncRevalidationRef.current = false;
      olderRequest.current = false;
    };
  }, []);

  const revokeVisit = useCallback((error: unknown) => {
    if (disposedRef.current) return;
    pageRequest.current += 1;
    syncEpochRef.current += 1;
    syncInFlightRef.current = false;
    ownSyncInProgressRef.current = false;
    syncLoadKeyRef.current = null;
    pendingPostSyncRevalidationRef.current = false;
    olderRequest.current = false;
    refusedRef.current = true;
    // #14474: authoritative refusals retire unsent composer drafts while
    // leaving any attempted/held send in noticePendingSend untouched.
    if (isAuthoritativeReadRefusal(error)) {
      const currentApp = appRef.current;
      retireResumeDraft(resumeDraftKey(currentApp, 'notice', 'chapter-notices'));
      const ownerID = currentApp.session?.user?.id ?? scopeRef.current.userID;
      if (ownerID && scopeRef.current.chapterID) {
        retireNoticeResumeDrafts(ownerID, scopeRef.current.chapterID);
      }
    }
    setRefused(true);
    sentRef.current = null;
    setSent(null);
    setCursor(null);
    setConfirmation(null);
    setFeedback('');
    setOlderBusy(false);
    setOlderFailed(false);
    setFirstPageSync('idle');
    setLoadErrorKey(isSessionSignInRefusal(error)
      ? 'Sign in again to view posted notices.'
      : 'Your account doesn’t have access to posted notices.');
    setFailed(true);
  }, []);

  const dropUnconfirmedAndReload = useCallback(() => {
    if (disposedRef.current) return;
    const currentLeadership = leadershipRef.current;
    syncEpochRef.current += 1;
    syncInFlightRef.current = false;
    ownSyncInProgressRef.current = false;
    syncLoadKeyRef.current = null;
    pendingPostSyncRevalidationRef.current = false;
    setSent((current) => {
      const next = current ? {
        ...current,
        notices: current.notices.filter((notice) => !isUnconfirmedChapterNotice(notice, currentLeadership)),
      } : current;
      sentRef.current = next;
      return next;
    });
    setConfirmation((current) => (current && isUnconfirmedChapterNotice(current, currentLeadership) ? null : current));
    setFirstPageSync('idle');
    setReload((value) => value + 1);
  }, []);

  const filterNotices = useCallback((
    notices: SentNotice[],
    allowPostSyncUnknown: boolean,
  ): { admitted: SentNotice[]; hasUnconfirmed: boolean; hasUnknownUnconfirmed: boolean } => {
    const currentLeadership = leadershipRef.current;
    const admitted: SentNotice[] = [];
    let hasUnconfirmed = false;
    let hasUnknownUnconfirmed = false;
    for (const notice of notices) {
      if (notice.authoredByCaller === true || notice.chapterId === null || currentLeadership.canAccessChapter(notice.chapterId)) {
        admitted.push(notice);
      } else if (notice.authoredByCaller === false) {
        // Explicitly non-authored chapter notice outside published leadership: withhold until membership confirms.
        hasUnconfirmed = true;
      } else if (allowPostSyncUnknown) {
        // #14474: deployed list_manageable_member_broadcasts omits
        // authoredByCaller, while member_broadcast_manageable permits created_by = caller
        // independently of chapter leadership. Admit unknown-authorship rows only on
        // the single fresh revalidation after membership sync confirmed no chapter grant.
        admitted.push(notice);
      } else {
        // #14474: withhold out-of-scope notices lacking confirmed authorship
        // while membership sync is pending or after sync fails (offline / deadline).
        hasUnconfirmed = true;
        hasUnknownUnconfirmed = true;
      }
    }
    return { admitted, hasUnconfirmed, hasUnknownUnconfirmed };
  }, []);

  const syncMembershipsOnce = useCallback((
    loadKey: string,
    callbacks?: { onConfirmed?: () => void; onFailed?: () => void },
  ): boolean => {
    if (!refreshMembershipsRef.current || syncInFlightRef.current || syncLoadKeyRef.current === loadKey) return false;
    syncLoadKeyRef.current = loadKey;
    syncInFlightRef.current = true;
    ownSyncInProgressRef.current = true;
    const epoch = syncEpochRef.current;
    void refreshMembershipsRef.current({
      onRefusal: revokeVisit,
    }).then(() => {
      if (disposedRef.current || refusedRef.current || syncEpochRef.current !== epoch) return;
      const currentApp = appRef.current;
      if (currentApp.mode !== 'authenticated' || !currentApp.session || currentApp.sessionRestricted) {
        ownSyncInProgressRef.current = false;
        callbacks?.onFailed?.();
        return;
      }
      setSyncSettledToken((value) => value + 1);
      callbacks?.onConfirmed?.();
    }).catch((error: unknown) => {
      if (disposedRef.current || syncEpochRef.current !== epoch) return;
      ownSyncInProgressRef.current = false;
      if (isReadRefusal(error)) {
        revokeVisit(error);
        return;
      }
      // Ordinary failure (offline / network / read deadline): keep unknown-authorship
      // out-of-scope rows withheld without looping; caller-provided onFailed allows
      // an explicit user retry (e.g. Try again or Show older notices) to run one bounded retry.
      if (callbacks?.onFailed) {
        if (syncLoadKeyRef.current === loadKey) syncLoadKeyRef.current = null;
        callbacks.onFailed();
      }
    }).finally(() => {
      if (syncEpochRef.current === epoch) {
        syncInFlightRef.current = false;
      }
    });
    return true;
  }, [revokeVisit]);

  const startFirstPageSync = useCallback((
    loadKey: string,
    generation: number,
    capturedSyncEpoch: number,
  ): boolean => syncMembershipsOnce(loadKey, {
    onConfirmed: () => {
      if (disposedRef.current || refusedRef.current || pageRequest.current !== generation || syncEpochRef.current !== capturedSyncEpoch) return;
      pendingPostSyncRevalidationRef.current = true;
      setReload((value) => value + 1);
    },
    onFailed: () => {
      if (disposedRef.current || refusedRef.current || pageRequest.current !== generation || syncEpochRef.current !== capturedSyncEpoch || appRef.current.sessionRestricted) return;
      setFirstPageSync('failed');
    },
  }), [syncMembershipsOnce]);

  // If an in-session membership refresh publishes a new snapshot with the same
  // leadership fingerprint while unconfirmed chapter notices are held (e.g. a
  // chapter grant started and ended between snapshots), drop those unconfirmed
  // rows immediately and revalidate against the server without remounting.
  // Skip the single snapshot emitted by this desk's own in-flight sync so an
  // older-page sync does not cancel its own revalidation (#14474).
  useEffect(() => {
    if (chapterMemberships === previousMembershipsRef.current) return;
    previousMembershipsRef.current = chapterMemberships;
    if (ownSyncInProgressRef.current) {
      ownSyncInProgressRef.current = false;
      return;
    }
    const currentSent = sentRef.current;
    if (currentSent?.notices.some((notice) => isUnconfirmedChapterNotice(notice, leadershipRef.current))) {
      dropUnconfirmedAndReload();
    }
  }, [chapterMemberships, dropUnconfirmedAndReload]);

  // Clear the own-sync snapshot guard once the render after a fulfilled sync
  // commits, in case the provider did not publish a new chapterMemberships array.
  useEffect(() => {
    if (syncSettledToken > 0 && !syncInFlightRef.current) {
      ownSyncInProgressRef.current = false;
    }
  }, [syncSettledToken]);

  useEffect(() => {
    if (sessionRestricted) return;
    let current = true;
    void readGroupTimeZones(writer).then((next) => { if (current && !disposedRef.current) setZones(next); });
    return () => { current = false; };
  }, [writer, sessionRestricted]);

  useEffect(() => {
    if (sessionRestricted) {
      pageRequest.current += 1;
      syncEpochRef.current += 1;
      syncInFlightRef.current = false;
      syncLoadKeyRef.current = null;
      pendingPostSyncRevalidationRef.current = false;
      olderRequest.current = false;
      sentRef.current = null;
      setSent(null);
      setCursor(null);
      setConfirmation(null);
      setFailed(false);
      setFirstPageSync('idle');
      setOlderBusy(false);
      setOlderFailed(false);
      return;
    }
    const generation = ++pageRequest.current;
    const capturedSyncEpoch = syncEpochRef.current;
    const allowPostSyncUnknown = pendingPostSyncRevalidationRef.current;
    pendingPostSyncRevalidationRef.current = false;
    const loadKey = `${archived ? 'archived' : 'active'}:${reload}`;
    setFailed(false);
    setLoadErrorKey('Posted notices could not be loaded.');
    if (!allowPostSyncUnknown) setFirstPageSync('idle');
    setOlderBusy(false);
    setOlderFailed(false);
    olderRequest.current = false;
    void loadMySentNotices(archived, null, { onRefusal: revokeVisit })
      .then((page) => {
        if (disposedRef.current || pageRequest.current !== generation) return;
        const canAdmitPostSync = allowPostSyncUnknown && syncEpochRef.current === capturedSyncEpoch;
        const { admitted, hasUnconfirmed, hasUnknownUnconfirmed } = filterNotices(page.notices, canAdmitPostSync);
        const nextSent = { notices: admitted, hasMore: page.hasMore };
        refusedRef.current = false;
        sentRef.current = nextSent;
        setRefused(false);
        setFirstPageSync('idle');
        setSent(nextSent);
        setCursor(page.notices.at(-1) ?? null);
        if (hasUnconfirmed && !allowPostSyncUnknown) {
          if (hasUnknownUnconfirmed) {
            // Rows are held back while the memberships are checked, so the list
            // says it is still loading: "There are no active notices" stood
            // under a notice a Regional rep had just sent (seen Dec 24, 2026).
            setFirstPageSync(startFirstPageSync(loadKey, generation, capturedSyncEpoch) ? 'checking' : 'failed');
          } else {
            syncMembershipsOnce(loadKey);
          }
        }
      })
      .catch((error: unknown) => {
        if (disposedRef.current || pageRequest.current !== generation) return;
        if (isReadRefusal(error)) {
          revokeVisit(error);
          return;
        }
        setFirstPageSync('idle');
        setLoadErrorKey('Posted notices could not be loaded.');
        setFailed(true);
      });
    return () => { pageRequest.current += 1; };
  }, [archived, reload, sessionRestricted, filterNotices, revokeVisit, startFirstPageSync, syncMembershipsOnce]);

  function retryFirstPageSync() {
    if (disposedRef.current || refusedRef.current || sessionRestricted || syncInFlightRef.current) return;
    const generation = pageRequest.current;
    const capturedSyncEpoch = syncEpochRef.current;
    const loadKey = `${archived ? 'archived' : 'active'}:${reload}`;
    if (syncLoadKeyRef.current === loadKey) syncLoadKeyRef.current = null;
    setFirstPageSync('retrying');
    if (!startFirstPageSync(loadKey, generation, capturedSyncEpoch)) {
      setFirstPageSync('failed');
    }
  }

  function selectArchive(show: boolean) {
    if (archived === show) return;
    pageRequest.current += 1;
    syncEpochRef.current += 1;
    syncInFlightRef.current = false;
    ownSyncInProgressRef.current = false;
    syncLoadKeyRef.current = null;
    pendingPostSyncRevalidationRef.current = false;
    olderRequest.current = false;
    sentRef.current = null;
    setSent(null);
    setCursor(null);
    setConfirmation(null);
    setFailed(false);
    setFirstPageSync('idle');
    setOlderBusy(false);
    setOlderFailed(false);
    setArchived(show);
  }

  async function loadOlder() {
    const last = cursor ?? sent?.notices.at(-1);
    if (!last || olderRequest.current || sessionRestricted) return;
    const generation = pageRequest.current;
    const capturedSyncEpoch = syncEpochRef.current;
    const loadKey = `${archived ? 'archived' : 'active'}:${reload}:older:${last.id}`;
    olderRequest.current = true;
    setOlderBusy(true);
    setOlderFailed(false);
    let awaitingRevalidation = false;
    const releaseOlder = () => {
      if (!disposedRef.current && pageRequest.current === generation) {
        olderRequest.current = false;
        setOlderBusy(false);
      }
    };
    const failOlderPage = () => {
      if (disposedRef.current || refusedRef.current || pageRequest.current !== generation || syncEpochRef.current !== capturedSyncEpoch) return;
      setOlderFailed(true);
      releaseOlder();
    };
    try {
      const page = await loadMySentNotices(archived, last, { onRefusal: revokeVisit });
      if (disposedRef.current || pageRequest.current !== generation) return;
      const { admitted, hasUnconfirmed, hasUnknownUnconfirmed } = filterNotices(page.notices, false);
      // #14474: while unknown-authorship rows are withheld pending sync and
      // revalidation, keep cursor at `last` and keep `hasMore` true so an ordinary
      // failure exposes a retry without skipping the withheld page.
      setSent((current) => {
        const next = current && {
          notices: appendUniqueNotices(current.notices, admitted),
          hasMore: hasUnknownUnconfirmed ? true : page.hasMore,
        };
        sentRef.current = next;
        return next;
      });
      if (!hasUnknownUnconfirmed && page.notices.length > 0) setCursor(page.notices.at(-1) ?? null);
      if (hasUnknownUnconfirmed) {
        const started = syncMembershipsOnce(loadKey, {
          onConfirmed: () => {
            void loadMySentNotices(archived, last, { onRefusal: revokeVisit })
              .then((revalidated) => {
                if (disposedRef.current || refusedRef.current || pageRequest.current !== generation || syncEpochRef.current !== capturedSyncEpoch) return;
                const confirmedRows = filterNotices(revalidated.notices, true).admitted;
                setSent((current) => {
                  if (!current) return current;
                  const next = {
                    notices: appendUniqueNotices(current.notices, confirmedRows),
                    hasMore: revalidated.hasMore,
                  };
                  sentRef.current = next;
                  return next;
                });
                const nextCursor = revalidated.notices.at(-1) ?? page.notices.at(-1) ?? null;
                if (nextCursor) setCursor(nextCursor);
                setOlderFailed(false);
                releaseOlder();
              })
              .catch((error: unknown) => {
                if (disposedRef.current || pageRequest.current !== generation) return;
                if (isReadRefusal(error)) {
                  revokeVisit(error);
                  return;
                }
                if (syncLoadKeyRef.current === loadKey) syncLoadKeyRef.current = null;
                failOlderPage();
              });
          },
          onFailed: failOlderPage,
        });
        if (started) {
          awaitingRevalidation = true;
        } else {
          setOlderFailed(true);
        }
      } else if (hasUnconfirmed) {
        syncMembershipsOnce(loadKey);
      }
    } catch (error: unknown) {
      if (disposedRef.current || pageRequest.current !== generation) return;
      if (isReadRefusal(error)) {
        revokeVisit(error);
        return;
      }
      setOlderFailed(true);
    } finally {
      if (!awaitingRevalidation) releaseOlder();
    }
  }

  async function changeArchive(notice: SentNotice, restore: boolean) {
    if (actionLock.current) return;
    // #16055: every demo visitor is the same person, so nothing is sent.
    if (app.sampleHat || app.storeDemo || app.sharedDemoVisit) {
      setConfirmation(null);
      setFeedback(t('Practice only. The demo did not keep this.'));
      return;
    }
    actionLock.current = true;
    setBusy(notice.id);
    setFeedback('');
    try {
      await changeSentNoticeArchive(writer, notice.id, restore, { onRefusal: revokeVisit });
      if (disposedRef.current) return;
      setFeedback(restore ? t('Notice restored without sending it again.') : t('Notice archived.'));
      refresh();
    } catch (error: unknown) {
      if (disposedRef.current) return;
      if (isReadRefusal(error)) {
        revokeVisit(error);
        return;
      }
      setFeedback(t('We could not confirm the change. Check Active and Archived before trying again.'));
      refresh();
    } finally {
      actionLock.current = false;
      if (!disposedRef.current) {
        setBusy(null);
        setConfirmation(null);
      }
    }
  }

  const viewerZone: string = zoneForGroup(zones, { chapterId: scope.chapterID || null });
  function sentTime(notice: SentNotice) {
    if (!notice.publishedAt) return null;
    const instant = parseDatabaseTimestamp(notice.publishedAt);
    const when: string | null = formatZoneInstant(instant, language, viewerZone, regionalFormats);
    if (!when) return <Body muted>{t('Send time unavailable')}</Body>;
    // The listing read provides the sending chapter (null means organization),
    // but no unit ID. An unreadable chapter's clock cannot be inferred.
    const sendingZone: string | null = notice.chapterId && (!zones.released
      || !zones.chapters.some((chapter) => chapter.chapterId === notice.chapterId))
      ? null : zoneForGroup(zones, { chapterId: notice.chapterId });
    const sendingWhen: string | null = sendingZone && sendingZone !== viewerZone
      ? formatZoneInstant(instant, language, sendingZone, regionalFormats) : null;
    return <>
      <Body muted>{t('Sent {when}', { when })}</Body>
      {sendingWhen ? <Body muted>{t('Sending group: {when}', { when: sendingWhen })}</Body> : null}
    </>;
  }

  return (
    <Screen>
      <Heading>{catalogLabel(title)}</Heading>
      {(!refused && !sessionRestricted) || heldSend !== null
        ? <NoticeComposer scope={scope} resumeItemID="chapter-notices" onSent={(posted) => { setFeedback(posted ? t('Notice sent.') : ''); refresh(); }} />
        : null}
      <Heading level={2} fitWords>{t(archived ? 'Archived notices choice' : 'Posted notices')}</Heading>
      <Button label={t('Active notices choice')} variant="secondary" selected={!archived} onPress={() => selectArchive(false)} />
      <Button fitWords keepPill label={t('Archived notices choice')} variant="secondary" selected={archived} onPress={() => selectArchive(true)} />
      {feedback ? <Body accessibilityRole="alert">{feedback}</Body> : null}
      {failed ? <Card>
        <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t(loadErrorKey)}</Body>
        <Button label={t('Try again')} variant="secondary" onPress={refresh} />
      </Card> : <>
        {firstPageSync === 'failed' || firstPageSync === 'retrying' ? <Card>
          <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t('Posted notices could not be loaded.')}</Body>
          <Button label={t('Try again')} variant="secondary" busy={firstPageSync === 'retrying'} onPress={retryFirstPageSync} />
        </Card> : null}
        {sent === null || (firstPageSync === 'checking' && sent.notices.length === 0) ? <StateMessage loading title={t('Loading posted notices')} body={t('Getting the notices you can manage.')} />
          : sent.notices.length === 0 ? (firstPageSync === 'idle' ? <Body testID={archived ? undefined : 'chapter-notice-active-empty'} muted>{t(archived ? 'There are no archived notices.' : 'There are no active notices.')}</Body> : null)
            : sent.notices.map((notice) => (
              <Card key={notice.id}>
                <Heading level={3} fitWords>{notice.title}</Heading>
                {sentTime(notice)}
                {notice.audienceName ? <Body muted>{t('Sent to {region}', { region: notice.audienceName })}</Body> : null}
                {archived ? <Body>{notice.body}</Body> : null}
                {!archived && notice.readCount !== null && notice.audienceCount !== null
                  ? <Body testID="chapter-notice-read-count" muted>{t('Read by {read} of {audience}', { read: notice.readCount, audience: notice.audienceCount })}</Body> : null}
                {!archived && notice.countsFailed ? <Body testID="chapter-notice-counts-failed" muted>{t('The read count could not be loaded.')}</Body> : null}
                {archived ? <Button label={t('Restore')} accessibilityLabel={t('Restore {title}', { title: notice.title })} variant="secondary" busy={busy === notice.id} onPress={() => { void changeArchive(notice, true); }} />
                  : confirmation?.id === notice.id ? <>
                    <Body>{t('Archive {title}? Workers will no longer see it in Announcements. You can restore it from Archived.', { title: notice.title })}</Body>
                    <Button label={t('Archive notice')} variant="secondary" busy={busy === notice.id} onPress={() => { void changeArchive(notice, false); }} />
                    <Button label={t('Cancel')} variant="secondary" busy={busy === notice.id} onPress={() => setConfirmation(null)} />
                  </> : <Button label={t('Archive')} accessibilityLabel={t('Archive {title}', { title: notice.title })} variant="secondary" onPress={() => setConfirmation(notice)} />}
              </Card>
            ))}
      </>}
      {!failed && sent?.hasMore ? <>
        {olderFailed ? <Body accessibilityRole="alert">{t('Older notices could not be loaded.')}</Body> : null}
        <Button label={t('Show older notices')} variant="quiet" busy={olderBusy} onPress={() => { void loadOlder(); }} />
      </> : null}
    </Screen>
  );
}
