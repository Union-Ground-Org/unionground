import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Body, Button, Card, Notice } from '../components/ui';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import { resumeDraftChapterSwitch, subscribeResumeDrafts } from '../lib/resumeDraftHolder';
import { useNativeUi } from '../lib/useNativeUi';
import { CASE_PACKET_LIMIT_MIB } from '../../../../src/lib/casePacketArchive.js';
import type { CasePacketProblem } from '../services/casePacket';
import type { MemberCaseScope } from '../services/memberCaseActions';
import type { MobileSessionWriter } from '../services/supabase';
import type { MemberCaseDetail } from '../models/member';

const label = 'Export issue packet';
const problemCopy = {
  practice: 'Issue packet export is unavailable in demo practice.',
  unavailable: 'Sharing files is unavailable on this device.',
  verify: 'Your issue access could not be verified. Try exporting again.',
  changed: 'Your issue access changed. Reopen the issue and try again.',
  timeline: 'The full issue timeline could not be read. No packet was shared. Try again.',
  attachments: 'Some issue documents could not be read. No packet was shared. Try again.',
  size: 'This issue packet exceeds {limit} MiB. No packet was shared.',
  prepare: 'The issue packet could not be prepared. Try again.',
  share: 'The issue packet could not be opened for sharing. Try again.',
  cleanup: 'Temporary packet cleanup could not be confirmed. Keep the app open and try again.',
} satisfies Record<CasePacketProblem, NativeUiKey>;

export function MemberCasePacket({ scope, detail, writer, ready, covered, sameLogin, timeZone, madeBy, typeLabel, onFailure }: {
  scope: MemberCaseScope;
  detail: MemberCaseDetail;
  writer: MobileSessionWriter;
  ready: boolean;
  covered: boolean;
  sameLogin: () => boolean;
  timeZone: string | null;
  madeBy?: string;
  typeLabel: (type: string) => string;
  /** The failure this card is showing, or null: the case screen repeats it while another section is open. */
  onFailure?: (message: string | null) => void;
}) {
  const { language, t } = useNativeUi();
  const practice = scope.practice;
  const switchSnapshot = useCallback(() => resumeDraftChapterSwitch(scope.actorID, scope.sessionID), [scope.actorID, scope.sessionID]);
  const chapterSwitch = useSyncExternalStore(subscribeResumeDrafts, switchSnapshot, switchSnapshot);
  const operable = ready && !practice && !chapterSwitch.pending && Boolean(scope.sessionID && scope.organizationID && scope.chapterID && detail.packetDetails);
  const live = useRef(false);
  const operation = useRef<{ controller: AbortController; sharing: boolean } | null>(null);
  const visible = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<CasePacketProblem | null>(null);
  const [availability, setAvailability] = useState<'checking' | 'available' | 'blocked' | 'failed'>('checking');
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0);

  useLayoutEffect(() => {
    live.current = operable;
    setBusy(false);
    setFailure(null);
    return () => {
      live.current = false;
      operation.current?.controller.abort();
      operation.current = null;
    };
  }, [operable, chapterSwitch.revision]);

  // The system share sheet itself can background the app. Covering the
  // screen stops preparation, but cannot revoke a handoff already made.
  useLayoutEffect(() => {
    visible.current = !covered;
    if (!covered || !operation.current || operation.current.sharing) return;
    operation.current.controller.abort();
    operation.current = null;
    setBusy(false);
  }, [covered]);

  useEffect(() => {
    if (practice) return;
    let current = true;
    void import('../services/casePacket').then(service => service.casePacketSharingAvailable()).then(available => {
      if (current) setAvailability(available ? 'available' : 'blocked');
    }, () => { if (current) setAvailability('failed'); });
    return () => { current = false; };
  }, [practice, availabilityAttempt]);

  async function start() {
    if (operation.current || !live.current || !visible.current || !sameLogin() || availability !== 'available') return;
    const attempt = { controller: new AbortController(), sharing: false };
    operation.current = attempt;
    const current = () => live.current && operation.current === attempt && sameLogin() && (visible.current || attempt.sharing);
    setBusy(true);
    setFailure(null);
    const result = await import('../services/casePacket').then(service => service.shareMemberCasePacket({
      scope, detail, writer, current, signal: attempt.controller.signal, language, timeZone, madeBy, typeLabel, dialogTitle: t(label),
      onShareOpened: () => { attempt.sharing = true; },
    }), () => 'prepare' as const);
    if (!current()) return;
    operation.current = null;
    setBusy(false);
    if (result !== 'closed' && result !== 'cancelled') {
      if (result === 'unavailable') setAvailability('blocked');
      else setFailure(result);
    }
  }

  const failureMessage = failure ? t(problemCopy[failure], { limit: CASE_PACKET_LIMIT_MIB }) : null;
  const tellFailure = useEffectEvent((message: string | null) => { onFailure?.(message); });
  useEffect(() => {
    tellFailure(failureMessage);
    return () => { tellFailure(null); };
  }, [failureMessage]);

  const disabledReason = practice ? t(problemCopy.practice)
    : !operable || covered ? t(chapterSwitch.pending ? 'Wait for the campaign change to finish.' : 'Open the issue with verified access to export its packet.')
      : availability === 'blocked' ? t(problemCopy.unavailable)
        : availability === 'failed' ? t('File sharing could not be checked. Try again.')
          : availability === 'checking' ? t('Checking file sharing…') : undefined;
  return <Card>
    <Body muted fitWords>{t('The ZIP includes the issue summary, timeline and documents. Limit: {limit} MiB.', { limit: CASE_PACKET_LIMIT_MIB })}</Body>
    <Button label={t(busy ? 'Preparing issue packet…' : label)} accessibilityLabel={t(label)} fitWords variant="secondary"
      busy={busy} disabled={busy || Boolean(disabledReason)} disabledReason={disabledReason} disabledReasonInline={false} onPress={() => { void start(); }} />
    {disabledReason && !busy ? <Body muted fitWords>{disabledReason}</Body> : null}
    {failureMessage ? <Notice accessibilityRole="alert" fitWords>{failureMessage}</Notice> : null}
    {!practice && operable && availability === 'failed' ? <Button label={t('Try again')} variant="secondary" onPress={() => {
      setAvailability('checking');
      setAvailabilityAttempt(attempt => attempt + 1);
    }} /> : null}
  </Card>;
}
