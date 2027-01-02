import { Redirect, useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View, useWindowDimensions } from 'react-native';
import { BottomSheet } from '../src/components/BottomSheet';
import { PinnedHeaderScreen } from '../src/components/PinnedHeader';
import { PressableScale } from '../src/components/PressableScale';
import { ReadSwipeRow } from '../src/components/ReadSwipeRow';
import { Body, Button, ButtonRow, Group, GroupRow, Heading, Notice, Screen, StateMessage } from '../src/components/ui';
import { useAccessibilityAnnouncementQueue } from '../src/lib/announce';
import { LaterAccessError, LaterListChanged, readLaterPages, laterRoute, laterRpc, laterScope, type LaterItem, type LaterPage, type LaterPart } from '../src/lib/later';
import { laterCopy } from '../src/lib/laterCopy';
import { messageMoment } from '../src/lib/messageTimes';
import { isReadRefusal } from '../src/lib/readRefusal';
import { useBusinessWriter } from '../src/lib/useBusinessWriter';
import { postAuthorName } from '../src/lib/postAuthor';
import { useNativeUi } from '../src/lib/useNativeUi';
import { useRequestGeneration } from '../src/lib/useRequestGeneration';
import { useSessionViewerTimeZone } from '../src/lib/useSessionViewerTimeZone';
import { useApp } from '../src/state/AppProvider';
import { SystemBButtons } from '../src/theme/buttonSystem';
import { elevation } from '../src/theme/elevation';
import { minimumTouchTarget, spacing } from '../src/theme/tokens';

const parts: LaterPart[] = ['in_progress', 'archived', 'completed'];
const refused = (error: unknown) => error instanceof LaterAccessError || isReadRefusal(error);
type Phase = 'loading' | 'ready' | 'failed' | 'more' | 'moreFailed' | 'saving' | 'denied' | 'changed';
// The row a screen reader was on when it opened the sheet or ran a named
// action, and whether focus is back on it while its change runs.
type Opener = { id: string; focused: boolean; moving: boolean; finished: boolean };
const focusOn = (node: View | null | undefined) => { if (node) AccessibilityInfo.sendAccessibilityEvent(node, 'focus'); };

export default function LaterRoute() {
  const app = useApp();
  const focused = useIsFocused();
  const { language } = useNativeUi();
  const copy = laterCopy[language];
  const scope = laterScope(app);
  const [opened, setOpened] = useState(scope);
  if (!opened && scope) setOpened(scope);
  if (app.mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (app.mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  // Record #13874, area 12: System B on Later's buttons.
  return <SystemBButtons><PinnedHeaderScreen screenName={copy.title} language={language}>
    {!scope || scope !== opened ? <Screen><Notice accessibilityRole="alert">{copy.denied}</Notice></Screen>
      : <LaterList key={scope} focused={focused} practice={Boolean(app.sharedDemoVisit || app.sampleHat || app.storeDemo)} />}
  </PinnedHeaderScreen></SystemBButtons>;
}

// Returning from a source re-reads its part. Previews and a sheet never
// survive a loss of focus, part change, or loss of the original workspace.
function LaterList({ focused, practice }: { focused: boolean; practice: boolean }) {
  const [part, setPart] = useState<LaterPart>('in_progress');
  if (!focused) return null;
  return <LaterPageView key={part} part={part} select={setPart} practice={practice} />;
}

function LaterPageView({ part, select, practice }: { part: LaterPart; select: (part: LaterPart) => void; practice: boolean }) {
  const { language, regionalFormats, t } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const copy = laterCopy[language];
  const router = useRouter();
  const writer = useBusinessWriter();
  const requests = useRequestGeneration(part);
  const rendered = requests.capture();
  const [page, setPage] = useState<LaterPage | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<LaterItem | null>(null);
  const writing = useRef(false);
  const returnFocus = useRef<View | null>(null);
  const rows = useRef(new Map<string, View>());
  const opener = useRef<Opener | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const announce = useAccessibilityAnnouncementQueue(`later-rows:${useId()}`);
  const large = useWindowDimensions().fontScale >= 1.4;
  const busy = phase === 'saving' || phase === 'more' || phase === 'loading';

  const practiceChanges = useRef(new Map<string, LaterPart | null>());
  const load = useCallback(async (depth: number, extending = false) => {
    const ticket = requests.begin();
    if (!extending) setPage(null);
    setSelected(null);
    setPhase(extending ? 'more' : 'loading');
    let canRetryMore = extending;
    try {
      await readLaterPages(writer, ticket, part, depth, fresh => {
        canRetryMore = Boolean(fresh.next);
        const changes = practiceChanges.current;
        const items = fresh.items.filter(item => !changes.has(item.id));
        const delta = part === 'in_progress' ? items.length - fresh.items.length
          : fresh.items.filter(item => changes.get(item.id) === 'in_progress').length;
        setPage({ ...fresh, items, count: Math.max(0, fresh.count + delta) });
      });
      if (ticket.isCurrent()) setPhase('ready');
    } catch (error) {
      if (!ticket.isCurrent()) return;
      if (refused(error) || error instanceof LaterListChanged) {
        setPage(null);
        setPhase(refused(error) ? 'denied' : 'changed');
      } else setPhase(canRetryMore ? 'moreFailed' : 'failed');
    }
  }, [part, requests, writer]);

  useEffect(() => { void load(1); }, [load]);

  function more() {
    if (rendered.isCurrent() && !busy && !writing.current && page?.next) void load(page.depth + 1, true);
  }

  async function move(item: LaterItem, to: LaterPart | null, focusedRow = false) {
    if (!rendered.isCurrent() || !page || writing.current || busy || !page.items.includes(item)) return;
    writing.current = true;
    const held = opener.current?.id === item.id ? opener.current
      : focusedRow ? { id: item.id, focused: true, moving: false, finished: false } : null;
    if (held) held.moving = true;
    opener.current = held;
    setPending(item.id);
    const ticket = requests.begin();
    setSelected(null);
    setNotice('');
    setPhase('saving');
    try {
      if (!practice) {
        const result = to
          ? await laterRpc(writer, ticket, 'set_member_later_status', { p_id: item.id, p_status: to })
          : await laterRpc(writer, ticket, 'remove_member_later_item', { p_id: item.id });
        if (!ticket.isCurrent()) return;
        if (to ? result.id !== item.id || result.status !== to : typeof result.removed !== 'boolean') {
          throw new Error('Unconfirmed Later change');
        }
        // A known saved ID can be removed even when its source is now
        // hidden. A false result can also mean another client replaced it.
        const otherCount = page.count > (part === 'in_progress' ? 1 : 0);
        if (result.removed === false || page.items.length > 1 || page.next || otherCount) {
          setNotice(result.removed === false ? copy.unconfirmed : to ? copy.moved(copy[to]) : copy.removed);
          await load(page.depth);
          return;
        }
      } else practiceChanges.current.set(item.id, to);
      setPage({ ...page, items: page.items.filter(row => row.id !== item.id),
        count: Math.max(0, page.count + (to === 'in_progress' ? 1 : part === 'in_progress' ? -1 : 0)) });
      setNotice(practice ? copy.practice : to ? copy.moved(copy[to]) : copy.removed);
      setPhase('ready');
    } catch (error) {
      if (!ticket.isCurrent()) return;
      if (refused(error) || (error && typeof error === 'object' && 'code' in error && error.code === '22023')) {
        setPage(null);
        setPhase(refused(error) ? 'denied' : 'changed');
      } else { setNotice(copy.unconfirmed); setPhase('ready'); }
    } finally {
      writing.current = false;
      if (held) held.finished = true;
      setPending(null);
    }
  }

  // Ledger 1778 (standard 3.5): the sheet gives focus back to the row that
  // opened it while that row is on screen. A change that removed the row, or
  // removes it later, sends focus to the selected part instead of nowhere.
  const sheetGone = () => {
    const held = opener.current;
    const node = held ? rows.current.get(held.id) : undefined;
    if (!held || !node) { opener.current = null; focusOn(returnFocus.current); return; }
    focusOn(node);
    if (held.moving && !held.finished) held.focused = true;
    else opener.current = null;
  };
  useEffect(() => {
    const held = opener.current;
    if (!held?.focused) return;
    if (!page?.items.some(item => item.id === held.id)) { opener.current = null; focusOn(returnFocus.current); }
    else if (pending !== held.id) opener.current = null;
  }, [page, pending]);

  const choices: { to: LaterPart | null; label: string }[] = [
    { to: 'in_progress', label: copy.restore },
    { to: 'completed', label: copy.complete },
    { to: 'archived', label: copy.archive },
    { to: null, label: copy.remove },
  ];
  const actions = choices.filter(action => action.to !== part);
  // Standards 2.17 (area 12): only the move does the work; a part or More it
  // holds keeps its label and the disabled look and says what it waits for.
  const held = phase === 'saving' ? copy.waitChange : undefined;
  // Ledger 1778 (standard 2.17): the row being changed is the busy one; every
  // other row is held, dimmed, and says what it waits for when pressed.
  const rowWait = phase === 'saving' ? copy.waitChange : copy.waitMore;
  const tabs = parts.map(key => <Button fitWords keepPill={large} key={key} accessibilityRole="radio" selected={key === part}
    focusRef={key === part ? returnFocus : undefined} variant={key === part ? 'primary' : 'secondary'}
    label={key !== 'in_progress' ? copy[key] : `${copy[key]} (${page?.count ?? (phase === 'loading' ? '…' : '–')})`}
    onPress={() => { if (!writing.current) select(key); }} disabled={phase === 'saving'} disabledReason={held} />);
  const refresh = () => {
    if (rendered.isCurrent() && !writing.current) { setNotice(''); void load(1); }
  };
  return <Screen onRefresh={refresh} refreshing={phase === 'loading'}>
    {large ? <View accessibilityRole="radiogroup" style={styles.parts}>{tabs}</View>
      : <ButtonRow accessibilityRole="radiogroup">{tabs}</ButtonRow>}
    {notice ? <Notice accessibilityRole="alert">{notice}</Notice> : null}
    {phase === 'loading' ? <StateMessage loading title={copy.load} body="" /> : null}
    {phase === 'denied' || phase === 'failed' || phase === 'changed' ? <>
      <Notice accessibilityRole="alert">{phase === 'denied' ? copy.denied : phase === 'changed' ? copy.changed : copy.failed}</Notice>
      <Button variant="secondary" label={copy.retry} onPress={refresh} />
    </> : null}
    {page && !page.items.length && !page.next ? <Body muted>{copy.empty[part]}</Body> : null}
    {page?.items.length ? <Group>{page.items.map((item, index) => {
      const who = item.hidden ? item.place : [postAuthorName(item.author, t) || copy.author, item.place].filter(Boolean).join(' · ');
      const time = messageMoment(item.sentAt, language, viewerZone, regionalFormats);
      const line = item.hidden ? t('You blocked this person.') : (language === 'es' && item.firstLineEs) || item.firstLine || copy.message;
      const restore = part === 'completed';
      const open = () => { if (rendered.isCurrent() && !busy && !writing.current) router.push(laterRoute(item) as never); };
      const working = busy && item.id === pending;
      const reason = busy && !working ? rowWait : '';
      const explain = () => { announce(reason); };
      return <GroupRow key={item.id} last={index === page.items.length - 1}>
        <ReadSwipeRow surface="card" testID={`later-swipe-${item.id}`} toggle={busy ? null : restore ? 'restore' : 'complete'}
          label={restore ? copy.swipeBack : copy.swipeDone} onCommit={() => { void move(item, restore ? 'in_progress' : 'completed'); }}>
          {/* As the shared Button: a held row passes no `disabled`, so a press
              still reaches its reason while it is announced as dimmed. */}
          <PressableScale resting={elevation.level0} accessibilityRole="button" {...(reason ? {} : { disabled: busy })}
            ref={node => {
              if (!node) return;
              rows.current.set(item.id, node);
              return () => { if (rows.current.get(item.id) === node) rows.current.delete(item.id); };
            }}
            accessibilityLabel={[who, time, line].filter(Boolean).join(', ')} accessibilityHint={reason || copy.hint}
            accessibilityState={{ disabled: busy, busy: working }} style={styles.row} onPress={reason ? explain : open}
            onLongPress={() => {
              if (reason) explain();
              else if (rendered.isCurrent() && !busy) {
                opener.current = { id: item.id, focused: false, moving: false, finished: false };
                setSelected(item);
              }
            }}
            accessibilityActions={[{ name: 'activate' }, ...actions.map(action => ({ name: action.to ?? 'remove', label: action.label }))]}
            onAccessibilityAction={event => {
              if (reason) { explain(); return; }
              const name = event.nativeEvent.actionName;
              if (name === 'activate') { open(); return; }
              const action = actions.find(choice => (choice.to ?? 'remove') === name);
              if (action) void move(item, action.to, true);
            }}>
            <Heading level={3}>{who}</Heading>
            {time ? <Body muted>{time}</Body> : null}
            <Body>{line}</Body>
          </PressableScale>
        </ReadSwipeRow>
      </GroupRow>;
    })}</Group> : null}
    {phase === 'moreFailed' ? <Notice accessibilityRole="alert">{copy.moreFailed}</Notice> : null}
    {page?.next ? <Button label={phase === 'moreFailed' ? copy.retry : copy.more} variant="secondary"
      disabled={busy} busy={phase === 'more'} disabledReason={held} onPress={() => { void more(); }} /> : null}
    <BottomSheet title={copy.actions} open={Boolean(selected)} onClose={() => setSelected(null)} onClosed={sheetGone}>
      {selected && actions.map(action => <Button key={action.to ?? 'remove'} label={action.label}
        variant={action.to ? 'secondary' : 'destructive'} onPress={() => { void move(selected, action.to); }} />)}
    </BottomSheet>
  </Screen>;
}

const styles = StyleSheet.create({
  parts: { gap: spacing.sm },
  row: { minHeight: minimumTouchTarget, gap: spacing.xs, padding: spacing.md },
});
