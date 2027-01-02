import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { AppState, View } from 'react-native';
import { BottomSheet } from '../components/BottomSheet';
import { Body, Button, Card, Heading, Notice, StatusPill } from '../components/ui';
import { adminApprovalText, type ApprovalText } from '../lib/adminApprovalCopy';
import type { MobileAdminChapter } from '../lib/chapterAdministration';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { mobileRegionalDeadline } from '../lib/organizationRegionalFormats';
import { useBusinessOperation, useBusinessRequests, useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { downloadAdminApproval } from '../services/adminApprovalDownload';
import {
  decideAdminApproval, listAdminApprovals, requestAdminApproval,
  type ApprovalList, type Decision, type ListedApproval,
} from '../services/adminApprovals';
import { nativeRandomUUID } from '../services/nativeRandomUUID';
import { useApp } from '../state/AppProvider';
import { spacing } from '../theme/tokens';

export type GrantOffer = { targetUserId: string; chapterId: string; name: string };
type Props = {
  chapters: MobileAdminChapter[];
  chapterTerm?: string;
  offer: GrantOffer | null;
  close: () => void;
  grantRef: RefObject<View | null>;
};
type Action = Decision | 'download';

export function waitingText(row: ListedApproval, text: ApprovalText) {
  const names = row.approvers.map(person => person.name || text('anAdmin'));
  return names.length ? text('who', { names: names.join(', ') }) : text('no_approver');
}

/** The same said aloud: whether it waits, never for whom. */
export function waitingAloud(row: ListedApproval, text: ApprovalText) {
  return row.approvers.length ? text('waiting') : text('waiting') + ' · ' + text('no_approver');
}

function failureText(error: unknown, text: ApprovalText, action: Action | 'ask') {
  const { hint, code, message, removed, total } = (error ?? {}) as {
    hint?: string; code?: string; message?: string; removed?: number; total?: number;
  };
  if (action === 'download') return text(code === '42501' ? 'downloadFailed' : 'downloadUnknown');
  if (hint === 'requester-session-ended') return text('ended');
  if (hint === 'no-approver') return text('no_approver');
  if (hint === 'second-admin-required') return text('solo');
  if (code === '54000') return text(message?.includes('per hour') ? 'hourly' : 'tooLarge');
  if (code === '42501' || code === 'not-permitted') return text('denied');
  if (code === 'partial-reset' && removed !== undefined && total !== undefined) return text('partial', { removed, total });
  if (code === 'rate-limited') return text('limit');
  if (code === 'invalid-request' || code === 'email-domain-blocked') return text('invitationError');
  return text(action === 'ask' ? 'askFailed' : 'failed');
}

export function useExpiryClock(requests: ListedApproval[] = []) {
  const [now, setNow] = useState(Date.now);
  const next = Math.min(...requests.map(row => Date.parse(row.status === 'used'
    ? row.downloadExpiresAt ?? '' : row.expiresAt)).filter(time => time > now));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [next, now]);
  return Math.max(now, Date.now());
}

function GrantSheet({ offer, close, grantRef, chapter, text, refresh, list, failed, reading, now, date }: {
  offer: GrantOffer; chapter: string; text: ApprovalText; refresh: () => void; list: ApprovalList | null;
  failed: boolean; reading: boolean; now: number; date: (value: string) => string;
} & Pick<Props, 'close' | 'grantRef'>) {
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer);
  const [key] = useState(() => nativeRandomUUID());
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [operate] = useBusinessOperation<boolean>(setBusy, false);
  const [failure, setFailure] = useState('');
  const { t } = useNativeUi();
  const row = list?.requests.find(item => item.id === saved);
  const ask = () => operate(true, async () => {
    const ticket = requests.capture();
    setFailure('');
    try {
      const result = await requestAdminApproval(writer, {
        kind: 'grant_chapter_admin', targetUserId: offer.targetUserId, chapterId: offer.chapterId,
      }, key);
      if (!ticket.isCurrent()) return;
      if (!result.required) { setFailure(text('changed')); return; }
      setSaved(result.request.id);
      refresh();
    } catch (error) {
      if (ticket.isCurrent()) setFailure(failureText(error, text, 'ask'));
    }
  });
  const retry = failure === text('askFailed');
  return <BottomSheet open title={text('title')} onClose={() => { if (!busy) close(); }} returnFocusRef={grantRef}>
    <Body fitWords>{text('grant_chapter_admin', { name: offer.name || text('member'), place: chapter })}</Body>
    {!saved ? <>
      <Notice fitWords>{failure || text('admin_approval_required')}</Notice>
      {(!failure || retry) && <Button fitWords label={retry ? t('Try again') : text('ask')} busy={busy} onPress={ask} />}
    </> : reading ? <Body>{text('loading')}</Body> : failed || !row ? <>
      <Notice fitWords>{text('listFailed')}</Notice>
      <Button fitWords label={t('Try again')} onPress={refresh} />
    </> : row.status !== 'pending' ? <Notice>{text(row.status)}</Notice>
      : Date.parse(row.expiresAt) <= now ? <Notice>{text('expired')}</Notice>
        : row.requestedBy !== writer.userId ? <Notice>{text('existing')}</Notice> : <>
          <StatusPill tone="info" label={text('waiting')} />
          <Notice fitWords spoken={waitingAloud(row, text)}>{waitingText(row, text)}</Notice>
          <Body fitWords>{text('expires', { date: date(row.expiresAt) })}</Body>
        </>}
  </BottomSheet>;
}

export function AdminApprovals({ chapters, chapterTerm, offer, close, grantRef }: Props) {
  const { t, language, regionalFormats } = useNativeUi();
  const text = adminApprovalText(language, chapterTerm);
  const { captureAccountSessionGuard } = useApp();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer);
  const { viewerZone, zones } = useSessionViewerTimeZone();
  const date = (value: string) => mobileRegionalDeadline(parseDatabaseTimestamp(value), language, viewerZone, regionalFormats) ?? t('Time unavailable');
  const [list, setList] = useState<ApprovalList | null>(null);
  const [reading, setReading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [operate] = useBusinessOperation<boolean>(setBusy, false);
  const [feedback, setFeedback] = useState('');
  const [limit, setLimit] = useState(6);
  const sequence = useRef(0);
  const now = useExpiryClock(list?.requests);
  const refresh = useCallback(async () => {
    const ticket = requests.capture();
    const revision = ++sequence.current;
    const current = () => ticket.isCurrent() && sequence.current === revision;
    setReading(true);
    try {
      const next = await listAdminApprovals(writer);
      if (current()) { setList(next); setFailed(false); }
    } catch {
      if (current()) { setList(null); setFailed(true); }
    } finally {
      if (current()) setReading(false);
    }
  }, [writer, requests]);
  useEffect(() => {
    void refresh();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    return () => listener.remove();
  }, [refresh]);

  function act(row: ListedApproval, action: Action) {
    return operate(true, async () => {
      const ticket = requests.capture();
      const ownsLogin = captureAccountSessionGuard(writer.userId);
      const current = () => ticket.isCurrent() && ownsLogin();
      if (!current() || reading) return;
      setFeedback('');
      try {
        const receipt = action === 'download'
          ? await downloadAdminApproval(writer, row, language, viewerZone, text('download'), ownsLogin)
          : await decideAdminApproval(writer, row, action, current);
        if (current()) setFeedback(text(receipt));
      } catch (error) {
        if (current()) setFeedback(failureText(error, text, action));
      } finally {
        if (current()) await refresh();
      }
    });
  }

  function subject(row: ListedApproval) {
    const chapter = chapters.find(item => item.id === row.chapterId)?.name
      || (zones.released && zones.chapters.find(item => item.chapterId === row.chapterId)?.name);
    const unit = zones.released && zones.units.find(item => item.unitId === row.unitId && item.chapterId === row.chapterId)?.name;
    const name = row.targetName || row.inviteName || text(row.kind === 'invite_admin' ? 'invitee' : 'member');
    return [
      text(row.kind === 'full_export' ? row.exportKind! : row.kind, { name, place: chapter || text('chapter') }),
      row.inviteEmail, row.unitId && (unit ? text('unit', { unit }) : text('unnamedUnit')),
      row.locale && t(row.locale === 'es' ? 'Spanish' : 'English'),
      row.domains?.map(domain => text(domain)).join(', '), row.format?.toUpperCase(),
      row.from && text('from', { date: date(row.from) }), row.to && text('to', { date: date(row.to) }),
    ].filter(Boolean).join(' · ');
  }

  if (list?.enabled === false) return null;
  const rows = list?.requests.filter(row => row.requestedBy === writer.userId || row.canDecide || row.decisionHint
    || (row.status === 'approved' && row.decidedBy === writer.userId)) ?? [];
  return <Card>
    <Heading level={2} fitWords>{text('title')}</Heading>
    {feedback ? <Notice fitWords>{feedback}</Notice> : null}
    {failed ? <Notice fitWords>{text('listFailed')}</Notice> : !list ? <Body>{text('loading')}</Body> : <>
      {list.admins === 1 && <Body fitWords>{text('solo')}</Body>}
      {!rows.length && <Body muted>{text('empty')}</Body>}
      {rows.slice(0, limit).map(row => {
        const mine = row.requestedBy === writer.userId;
        const pending = row.status === 'pending';
        const open = pending || row.status === 'approved';
        const expired = open && Date.parse(row.expiresAt) <= now;
        const blocked = row.decisionHint === 'requester-session-ended' ? text('ended')
          : row.decisionHint === 'export-hourly-limit' ? text('hourly')
            : row.decisionHint === 'export-row-limit' ? text('tooLarge') : null;
        const heading = subject(row);
        const button = (action: Action) => <Button fitWords label={text(action)}
          accessibilityLabel={text(action) + ': ' + heading + (action === 'download' ? '. ' + text('saveOnce') : '')} busy={busy || reading}
          variant={action === 'refuse' || action === 'cancel' ? 'secondary' : 'primary'}
          onPress={() => act(row, action)} />;
        return <View key={row.id} style={{ gap: spacing.sm }}>
          <Heading level={3} fitWords>{heading}</Heading>
          <Body muted fitWords>{text('by', { name: row.requestedByName || text('anAdmin'), date: date(row.requestedAt) })}</Body>
          {expired ? <Body>{text('expired')}</Body> : <>
            {open && <Body fitWords>{text('expires', { date: date(row.expiresAt) })}</Body>}
            {blocked ? <Notice fitWords>{blocked}</Notice> : pending && mine ? <>
              <StatusPill tone="info" label={text('waiting')} />
              <Body fitWords>{waitingText(row, text)}</Body>
            </> : !pending && <Body fitWords>{text(row.status)}</Body>}
            {pending && mine && row.canCancel && button('cancel')}
            {pending && !mine && row.canDecide && !blocked && <>{button('approve')}{button('refuse')}</>}
            {!mine && row.status === 'approved' && row.decidedBy === writer.userId &&
              (row.kind === 'invite_admin' || row.kind === 'reset_admin_mfa') && button('finish')}
            {mine && row.status === 'used' && (row.exportKind === 'filtered' || row.exportKind === 'member_directory_csv')
              && (row.downloadExpiresAt && Date.parse(row.downloadExpiresAt) > now ? <>
                <Body fitWords>{text('until', { date: date(row.downloadExpiresAt) })}</Body>
                <Body fitWords>{text('saveOnce')}</Body>
                {button('download')}
              </> : <Body fitWords>{text('unavailable')}</Body>)}
          </>}
        </View>;
      })}
      {rows.length > limit && <Button variant="secondary" label={t('Show more')} onPress={() => setLimit(limit + 6)} />}
    </>}
    {(list || failed) && <Button variant="secondary" fitWords label={text('refresh')} busy={busy || reading} onPress={refresh} />}
    {offer && <GrantSheet offer={offer} close={close} text={text} grantRef={grantRef}
      chapter={chapters.find(item => item.id === offer.chapterId)?.name || text('chapter')}
      refresh={refresh} list={list} reading={reading} failed={failed} now={now} date={date} />}
  </Card>;
}
