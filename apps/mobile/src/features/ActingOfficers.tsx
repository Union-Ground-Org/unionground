import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, AppState, View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { TextInput } from '../components/Text';
import { Body, Button, Card, Heading, Notice } from '../components/ui';
import { useTheme } from '../theme/ThemeProvider';
import { DateField } from '../components/DateField';
import { directoryRoleText, type RoleMessage } from '../lib/directoryRoleCopy';
import { useBusinessOperation, useBusinessRequests, useBusinessWriter } from '../lib/useBusinessWriter';
import { deviceCalendarDay } from '../lib/evidenceTimestamp';
import { withReadDeadline } from '../lib/readDeadline';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { AppCoverContext } from '../lib/appCover';
import { isDemoPractice } from '../lib/demoPracticeAnswer';
import { NoticeAnnouncementsDeferred } from '../lib/hatSwitchCover';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import { useNativeUi } from '../lib/useNativeUi';
import { businessRpc } from '../services/businessWriters';
import { zonePlaceLabel } from '../../../../src/lib/groupTimeZoneModel.js';
import { isMissingRpcError } from '../../../../src/features/unionCatalog/catalogSearch.js';

type Officer = {
  id: string; name: string; role: 'vp' | 'coordinator'; scope: string | null;
  version: string; today: string; zone: string;
};
type Term = Pick<Officer, 'name' | 'role' | 'zone'> & {
  id?: string; officer?: string; from: string; through: string; until: string; active: boolean;
};
type Workspace = { chapterId: string; terms: Term[]; officers: Officer[] };
type Props = {
  chapterId: string; manage?: boolean; member?: { userID: string; fullName: string } | null;
  blocked?: string; chapterTerm?: string;
};
const errors: Record<string, RoleMessage> = {
  'officer-changed': 'acting.changed', 'other-member': 'acting.other', 'already-held': 'acting.held',
  'invalid-dates': 'acting.dates', overlap: 'acting.overlap',
};
const choiceId = (row: Officer) => [row.id, row.role, row.version].join(':');

export function ActingOfficers({ chapterId, manage = false, member, blocked, chapterTerm }: Props) {
  const theme = useTheme();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, chapterId);
  const focused = useIsFocused();
  const { language, locale } = useNativeUi();
  const deferred = useContext(NoticeAnnouncementsDeferred);
  const covered = useContext(AppCoverContext) !== 'none' || deferred;
  const owner = `acting:${chapterId}:${focused}:${covered}:${language}`;
  const listening = useRequestGeneration(owner);
  const announce = useAccessibilityAnnouncementQueue(owner);
  const pending = useRef<() => void>(undefined);
  useLayoutEffect(() => () => pending.current?.(), [owner]);
  const date = (day: string) => deviceCalendarDay(day, locale, { dateOnly: true }) || day;
  const t = directoryRoleText(language, chapterTerm);
  const [data, setData] = useState<Workspace | null>(null);
  const [readError, setReadError] = useState<RoleMessage | null>(null);
  const [answered, setAnswered] = useState(false);
  const [message, notify] = useState<RoleMessage | null>(null);
  const [failedEnd, setFailedEnd] = useState<string>();
  const [ending, setEnding] = useState(false);
  const [choice, choose] = useState('');
  const [from, start] = useState('');
  const [through, finish] = useState('');
  const [busy, setBusy] = useState(false);
  const [run] = useBusinessOperation<boolean>(setBusy, false);
  const [revision, refresh] = useState(0);
  const read = () => refresh(n => n + 1);
  useEffect(() => {
    if (!focused) return;
    const ticket = requests.capture();
    let live = true;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    setData(null);
    setReadError(null);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') read(); });
    void withReadDeadline(businessRpc(writer, 'list_acting_officers', {
      p_chapter_id: chapterId, p_manage: manage,
    })).then(result => {
      if (!live || !ticket.isCurrent()) return;
      const value = result as Workspace;
      if (value?.chapterId !== chapterId || !Array.isArray(value.officers) || !Array.isArray(value.terms)) throw new Error();
      setData(value);
      setAnswered(true);
      const next = Math.min(...value.terms.map(term => Date.parse(term.until)));
      if (Number.isFinite(next)) expiry = setTimeout(read, Math.min(2147483647, Math.max(1000, next - Date.now())));
    }).catch((error: unknown) => {
      if (!live || !ticket.isCurrent()) return;
      const code = (error as { code?: unknown } | null)?.code;
      setReadError(code === '42501' ? 'acting.denied'
        : isMissingRpcError(error) ? 'acting.unavailable' : 'acting.load');
    });
    return () => { live = false; listener.remove(); clearTimeout(expiry); };
  }, [chapterId, manage, writer, requests, revision, focused]);

  // Nothing shows until the list has answered once, so a database without this
  // function yet shows no card. A first read that failed otherwise says so.
  if (!answered && (!readError || readError === 'acting.unavailable')) return null;
  if (!focused || (!manage && !readError && !data?.terms.length)) return null;
  const officer = data?.officers.find(row => choiceId(row) === choice);
  // The clock by its place ("New York — Eastern Time"), never the stored region name.
  const place = (zone: string): string => zonePlaceLabel(zone, language);
  const description = (row: Officer) => [row.name, t(`acting.${row.role}`), row.scope, place(row.zone)].filter(Boolean).join(' · ');
  const same = officer && data?.officers.filter(row => description(row) === description(officer)).length !== 1;
  const reason = blocked || (!member || member.userID === writer.userId || officer?.id === member.userID ? t('acting.other')
    : !officer ? t('acting.choose') : same ? t('acting.same')
      : !from || from < officer.today || through < from ? t('acting.dates') : '');
  const effect = t(officer?.role === 'vp' ? 'acting.effect' : 'acting.info');
  const locked = !!blocked || busy;
  function confirm(term?: Term) {
    if (locked || (!term && (reason || !member || !officer))) return;
    const ticket = requests.capture();
    const speech = listening.capture();
    const action = t(term ? term.active ? 'acting.end' : 'acting.cancel' : 'acting.save');
    const detail = term ? [term.name, t(`acting.${term.role}`), date(term.from), date(term.through), place(term.zone)]
      : [member?.fullName, officer && description(officer), date(from), date(through), effect];
    Alert.alert(action, detail.join('\n'), [
      { text: t('acting.dismiss'), style: 'cancel' },
      { text: action, style: term ? 'destructive' : 'default', onPress: () => {
        if (!ticket.isCurrent()) return;
        void run(true, async () => {
          notify(null);
          setFailedEnd(undefined);
          setEnding(!!term);
          try {
            const receipt = await withReadDeadline(term
              ? businessRpc(writer, 'end_acting_officer', { p_chapter_id: chapterId, p_id: term.id })
              : businessRpc(writer, 'name_acting_officer', {
                p_chapter_id: chapterId, p_user_id: member?.userID, p_officer_id: officer?.id,
                p_role: officer?.role, p_version: officer?.version, p_start: from, p_through: through,
              })) as { id?: string };
            if (!ticket.isCurrent()) return;
            if (!receipt?.id || (term && receipt.id !== term.id)) throw new Error();
            if (!term) { choose(''); start(''); finish(''); }
            notify('acting.success');
            read();
          } catch (error) {
            if (!ticket.isCurrent()) return;
            setFailedEnd(term?.id);
            if (isDemoPractice(error)) {
              notify('batch.practice'); // DemoPracticeNotice owns the system alert.
              return;
            }
            const cause = error as { code?: string; hint?: string };
            const failure = cause?.code === '42501' ? 'acting.denied' : errors[cause?.hint ?? ''] ?? 'acting.failed';
            notify(failure);
            if (!covered && speech.isCurrent()) pending.current = announce(t(failure));
          }
        });
      } },
    ]);
  }

  function day(label: string, value: string, change: (next: string) => void, minimum?: string) {
    return <>
      <Body>{label} · {officer ? place(officer.zone) : null}</Body>
      <DateField label={label} title={label} editable={!locked} value={value} minimumDate={minimum} onChange={change}
        fallback={<TextInput accessibilityLabel={label} value={value} editable={!locked} keyboardAppearance={theme.appearance}
          style={{ color: theme.foreground, backgroundColor: theme.input }} placeholderTextColor={theme.quietForeground}
          placeholder={officer?.today} onChangeText={change} />} />
    </>;
  }

  // The answer stands with the buttons it is about, not above a long list of
  // officers; while the list is read again there are none.
  const answer = message ? <View accessibilityLiveRegion={message === 'acting.success' ? 'polite' : undefined}><Body accessibilityRole={message === 'acting.success' ? 'text' : 'alert'}>{t(message)}</Body></View> : null;
  return <Card>
    <Heading level={3}>{t('acting.title')}</Heading>
    {readError ? <Notice>{t(readError)}</Notice> : !data ? <Body>{t('acting.loading')}</Body> : null}
    {manage && data ? null : answer}
    {data?.terms.map((row, i) => <Body key={row.id ?? i}>
      {[t(row.active ? 'acting.acting' : 'acting.planned'), t(`acting.${row.role}`), row.name,
        row.officer && t('acting.cover') + ' ' + row.officer, date(row.from) + ' – ' + date(row.through), place(row.zone)].filter(Boolean).join(' · ')}
    </Body>)}
    {manage && data ? <>
      {data.terms.map(row => <Button key={row.id} variant="destructive" fitWords
        label={[t(failedEnd === row.id ? 'acting.retry' : row.active ? 'acting.end' : 'acting.cancel'), row.name, t(`acting.${row.role}`), date(row.from)].join(' · ')}
        disabled={locked} disabledReason={blocked} busy={busy} onPress={() => confirm(row)} />)}
      {ending ? answer : null}
      <Body>{t(data.officers.length ? 'acting.choose' : 'acting.none')}</Body>
      {data.officers.map(row => <Button key={choiceId(row)} label={description(row)} variant="secondary" fitWords
        selected={choiceId(row) === choice} disabled={locked} disabledReason={blocked} busy={busy}
        onPress={() => { choose(choiceId(row)); notify(null); }} />)}
      {officer ? <>
        <Body>{effect}</Body>
        {day(t('acting.start'), from, start, officer.today)}
        {day(t('acting.through'), through, finish, from || officer.today)}
        <Button label={t(message && !failedEnd && message !== 'acting.success' ? 'acting.retry' : 'acting.save')} fitWords
          disabled={busy || !!reason} disabledReason={reason} busy={busy} onPress={() => confirm()} />
      </> : null}
      {ending ? null : answer}
    </> : null}
    {(data && manage) || readError ? <Button label={t(readError ? 'acting.retry' : 'acting.refresh')}
      variant="secondary" fitWords disabled={locked} disabledReason={blocked} busy={busy} onPress={read} /> : null}
  </Card>;
}
