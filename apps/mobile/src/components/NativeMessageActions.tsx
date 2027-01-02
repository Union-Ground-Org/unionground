import { useApp } from '../state/AppProvider';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { AppState, Platform, Pressable, StyleSheet, View, type ViewProps } from 'react-native';
import { Text } from './Text';
import { messageActionChoices, messageActionRequest, MESSAGE_QUICK_ACTION } from '../../../../src/features/messaging/actions.js';
import { connectedWorkflowApi } from '../lib/connectedWorkflows';
import { MessageHoldMenu, type HoldAnchor, type HoldMenuItem } from './MessageHoldMenu';
import { useScreenReader, useScreenReaderKnownOff } from '../lib/screenReader';
import { haptics } from '../services/haptics';
import { captureSessionWriter } from '../services/supabase';
import { BUSINESS_SAVED_STALE, settleBusinessWrite } from '../lib/businessWriteContinuation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, spacing } from '../theme/tokens';
import { ReminderPicker } from './ReminderPicker';
import { useNativeUi } from '../lib/useNativeUi';
import { laterCopy } from '../lib/laterCopy';

import { typeface } from '../theme/typeface';
const MEASURE_TIMEOUT_MS = 500;
const DISMISS_FALLBACK_MS = 600;
export type MessageActionState ={ canEdit: boolean; saved: boolean; reminders: { id: string }[]; reactions: string[] };
export type MessageLinkedTask = { id: string; title?: string; href?: string | null };
export type MessageTaskAction = { mode: 'create' } | { mode: 'open'; linkedTask: MessageLinkedTask };
function normalizeTaskAction(value: boolean | MessageTaskAction | null | undefined): MessageTaskAction | null {
  if (!value) return null;
  return value === true ? { mode: 'create' } : value;
}
type Props = {
  sourceKind: 'private' | 'channel';
  messageID: string;
  /**
   * The message. A function receives the message's known action state (null
   * until the menu or an action has read it) and a way to open its menu, so a
   * bubble can mark saved and reminder on its corner and its own tap targets
   * can forward press and hold (#13576).
   */
  children: ReactNode | ((state: MessageActionState | null, controls: { openMenu: () => void }) => ReactNode);
  onCompose: (kind: 'reply' | 'edit') => void;
  /** Reply was pressed; onCompose follows once the menu has gone. Words typed in between belong to the reply. */
  onReplyChosen?: () => void;
  /**
   * #16430: a channel that takes no post now offers no Reply. The screen already
   * says why above the composer, so the menu does not repeat it.
   */
  offerReply?: boolean;
  onConfirmed?: (state: MessageActionState) => void;
  enabled?: boolean;
  accessibilityLabel?: string;
  /**
   * The message is a live chart, whose months, figures and buttons a screen
   * reader must reach. The message's name and its actions are then an element
   * of their own behind the chart, not one button around it that hides it
   * (#14614). Touch is the same either way.
   */
  separateName?: boolean;
  onConnectedActions?: () => void;
  /** Read the existing source capability before offering message-linked task actions. */
  readTaskAction?: () => Promise<boolean | MessageTaskAction | null>;
  onMakeTask?: () => void;
  onOpenLinkedTask?: (linkedTask: MessageLinkedTask) => void;
  /** Server-confirmed linked task from a sheet outcome, synced before focus returns. */
  confirmedLinkedTask?: MessageLinkedTask | null;
  /** Whether the hosting screen is focused; blur invalidates pending post-dismissal actions. */
  focused?: boolean;
  /** Ref on the message trigger so a closing sheet can restore accessibility focus. */
  triggerRef?: RefObject<View | null>;
  /** A footer row under the message (a channel message's reactions). */
  footer?: ReactNode;
  /** Content between the message and its footer row (a channel poll's card). */
  aboveFooter?: ReactNode;
  /**
   * Points the body's target may reach up over plain text above it (a channel
   * message's author line): the space one line of its text leaves in 48 pt.
   * Centred in its 48 pt target, a one-line body had a band of space above and
   * below its words; reaching up keeps the full target with the words next to
   * their author and the footer row. The body's measured height caps the reach,
   * so a longer body or a chart, which fills its target, reaches no further
   * than it must; the reach moves the target, never the words. Until no screen
   * reader is known to run the body keeps its own frame, so the elements in
   * that line stay apart for touch exploration.
   */
  reachAbove?: number;
  /**
   * #13576: a conversation between two people draws nothing
   * under its bubbles, so the Saved and Reminder set line is left out; the
   * bubble's corner marks show them and the message's spoken name says them.
   */
  quiet?: boolean;
  /**
   * #13576: marks drawn inside the bubble that open
   * something (the quote of what a reply answers, the replies mark). They
   * stay out of the accessibility tree; these named actions reach them.
   */
  extraActions?: readonly { name: string; label: string; run: () => void }[];
  /**
   * #12620: per-message actions supplied by the direct conversation screen
   * (Archive for members, Remove for a member's own message). They appear in
   * the hold menu after Edit and as named screen-reader actions.
   */
  menuActions?: readonly { id: string; label: string; destructive?: boolean; afterClose?: boolean; run: () => void }[];
  /** Non-interactive explanation shown in the hold menu (e.g. a post written in a staff role stays). */
  menuNote?: string | null;
  /**
   * #13576: saved and reminder as read with the thread, used
   * until the message's own state has been read (which then wins).
   */
  knownMarks?: { saved: boolean; reminder: boolean };
  /**
   * Called when an action is not confirmed, so the screen re-reads the
   * conversation at once: a refusal can mean the person's access is gone, and
   * the conversation then closes as it did before reactions moved here.
   */
  onRefused?: () => void;
  /**
   * Tooling ledger 1445: a change here re-reads a state the menu has already
   * read (a reminder set or cleared outside this component, in the Reminders
   * and linked tasks sheet), quietly, with no menu and no haptic.
   */
  stateRevision?: number;
};

export function NativeMessageActions({ sourceKind, messageID, children, onCompose, onReplyChosen, offerReply = true, onConfirmed, enabled = true, accessibilityLabel, separateName = false, onConnectedActions, readTaskAction, onMakeTask, onOpenLinkedTask, confirmedLinkedTask, focused = true, triggerRef, footer, aboveFooter, reachAbove, quiet = false, extraActions = [], menuActions = [], menuNote = null, knownMarks, onRefused, stateRevision = 0 }: Props) {
  const app = useApp();
  const { session, sharedDemoVisit, sampleHat, storeDemo, notificationHistoryScope, chosenStaffRole,
    confirmedMembershipScope, dashboard, organizationID } = app;
  const chapter = dashboard?.member.chapterID;
  const membershipActive = Boolean(chapter && organizationID && confirmedMembershipScope?.some(entry =>
    entry.chapterID === chapter && entry.organizationID === organizationID));
  const taskScope = JSON.stringify([organizationID, chapter, app.authorizedRoles, chosenStaffRole, app.sessionRestricted, app.locked, app.privacyCovered]);
  const [practiceSave, setPracticeSave] = useState(false);
  const writer = captureSessionWriter(session);
  const theme = useTheme();
  const { t, catalogLabel, language } = useNativeUi();
  const later = laterCopy[language];
  const screenReader = useScreenReader();
  const screenReaderKnownOff = useScreenReaderKnownOff();
  const [bodyHeight, setBodyHeight] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  // Ledger 594: an acknowledged action whose follow-up could not be checked.
  const [savedStale, setSavedStale] = useState(false);
  const [state, setState] = useState<MessageActionState | null>(null);
  const [showReminderPicker, setShowReminderPicker] = useState(false);
  const [holdAnchor, setHoldAnchor] = useState<HoldAnchor | null>(null);
  const [taskAction, setTaskAction] = useState<MessageTaskAction | null>(null);
  const canMakeTask = taskAction?.mode === 'create';
  const linkedTask = taskAction?.mode === 'open' ? taskAction.linkedTask : null;
  const [menuError, setMenuError] = useState(false);
  const target = useRef<View>(null);
  const afterClose = useRef<(() => void) | null>(null);
  const closing = useRef(0);
  const working = useRef(false);
  const generation = useRef(0);
  // Every read or write of the state takes a ticket; only the newest may set
  // it (tooling ledger 1457 c).
  const stateTicket = useRef(0);
  const rereadWaiting = useRef(false);
  const lastTap = useRef(0);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;

  useLayoutEffect(() => {
    generation.current += 1;
    setPracticeSave(false);
    working.current = false; setTaskAction(null); setBusy(false); setState(null); setError(false); setMenuError(false); setSavedStale(false); setShowReminderPicker(false); setHoldAnchor(null);
    afterClose.current = null; closing.current += 1; rereadWaiting.current = false;
    return () => { generation.current += 1; };
  }, [messageID, sourceKind, enabled, session?.user.id, notificationHistoryScope, chosenStaffRole, sampleHat, storeDemo, membershipActive, taskScope]);

  // Leaving a mounted conversation invalidates any queued dismissal callback or
  // in-flight post-dismissal context read so a late result cannot push over another screen.
  useLayoutEffect(() => {
    if (focused) return;
    generation.current += 1;
    working.current = false; setBusy(false); setHoldAnchor(null);
    afterClose.current = null; closing.current += 1;
  }, [focused]);

  // Sync the named screen-reader action immediately from a server-confirmed
  // creation/replay outcome before the closing sheet returns focus here.
  useLayoutEffect(() => {
    if (confirmedLinkedTask) setTaskAction({ mode: 'open', linkedTask: confirmedLinkedTask });
  }, [confirmedLinkedTask]);

  // Re-read the state when the screen says it changed elsewhere (a reminder
  // set or cleared in the Reminders and linked tasks sheet), also when the
  // menu has not read it yet, since the sheet opens from a screen reader's
  // named action without the menu. While an action runs, the re-read waits
  // and runs when it ends, instead of leaving the bell to the thread's next
  // poll (tooling ledger 1457 b). The newest render's values are read through
  // a ref, so only a new revision asks for a re-read.
  const reread = useRef<() => void>(() => undefined);
  reread.current = () => {
    if (!enabled) return;
    if (working.current) { rereadWaiting.current = true; return; }
    const version = generation.current;
    const ticket = ++stateTicket.current;
    void (async () => {
      try {
        const next = await messageActionRequest(await writer.client(), sourceKind, messageID, 'state') as MessageActionState;
        const owned = await writer.isCurrent();
        if (owned && version === generation.current && ticket === stateTicket.current) setState(next);
      } catch { /* the thread read's marks still stand */ }
    })();
  };
  // An action ended: clear busy, then run a re-read that waited for it.
  function settle(version: number) {
    if (version !== generation.current) return;
    working.current = false; setBusy(false);
    if (rereadWaiting.current) { rereadWaiting.current = false; reread.current(); }
  }
  useEffect(() => { if (stateRevision) reread.current(); }, [stateRevision]);

  async function perform(action: string, value: string | null = null, note = '') {
    if (!enabled || working.current) return;
    const version = generation.current;
    stateTicket.current += 1;
    working.current = true; setBusy(true); setError(false); setSavedStale(false);
    let acknowledged = false;
    try {
      let result: { state: MessageActionState };
      if (action === 'remind') {
        const api = connectedWorkflowApi(session);
        if (!api || !value) throw new Error('Reminder unavailable');
        await api.remind({ kind: sourceKind === 'private' ? 'private_message' : 'channel_post', id: messageID }, value, note);
        acknowledged = true;
        result = { state: await messageActionRequest(await writer.client(), sourceKind, messageID, 'state') as MessageActionState };
      } else {
        const client = await writer.client();
        // The same account can enter the shared demo while the session lock is held.
        if (version !== generation.current) return;
        result = await messageActionRequest(client, sourceKind, messageID, action, value) as { state: MessageActionState };
      }
      acknowledged = true;
      await settleBusinessWrite(writer, {
        current: () => version === generation.current,
        accepted: () => { setState(result.state as MessageActionState); void haptics.success(); onConfirmed?.(result.state); },
        // Ledger 1115: the applied state and the success haptic already say it
        // was saved, so an unavailable check adds no "reopen" line here; the
        // line stays for a reminder whose state read failed (nothing changed
        // on screen to show it).
        stale: () => {},
      });
    } catch {
      const proof = await writer.check();
      if (version === generation.current && proof !== 'changed') {
        // A reminder the server acknowledged before its state read failed was set.
        if (acknowledged) setSavedStale(true);
        else { setError(true); void haptics.warning(); onRefused?.(); }
      }
    } finally {
      settle(version);
    }
  }

  // Where the message's own content sits on screen (inside the target's
  // padding and reach), so the hold menu lifts it exactly in place. A view
  // that never answers leaves the menu at its fallback place, not stuck.
  function measure(): Promise<HoldAnchor | null> {
    return new Promise((resolve) => {
      const node = target.current;
      if (!node || typeof node.measureInWindow !== 'function') { resolve(null); return; }
      const timer = setTimeout(() => resolve(null), MEASURE_TIMEOUT_MS);
      node.measureInWindow((x, y, width, height) => { clearTimeout(timer); resolve(width > 0 && height > 0 ? { x, y, width, height } : null); });
    });
  }

  // Reads the message's state for this person, then runs `next` while the
  // read is still current. A failed read says the actions could not be shown;
  // nothing was being saved (ledger 1438).
  async function withState(next: (current: MessageActionState, version: number) => Promise<void> | void) {
    if (!enabled || working.current) return;
    const version = generation.current;
    stateTicket.current += 1;
    working.current = true; setBusy(true); setError(false); setMenuError(false); setSavedStale(false);
    try {
      const current = await messageActionRequest(await writer.client(), sourceKind, messageID, 'state') as MessageActionState;
      const owned = await writer.isCurrent();
      if (version !== generation.current || !owned) return;
      // A task capability failure must not remove the message's other actions.
      let nextTaskAction: MessageTaskAction | null = null;
      if (readTaskAction && (onMakeTask || onOpenLinkedTask)) {
        try { nextTaskAction = normalizeTaskAction(await readTaskAction()); } catch { /* unavailable */ }
      }
      if (!await writer.isCurrent() || version !== generation.current) return;
      setTaskAction(nextTaskAction);
      await next(current, version);
    } catch { const proof = await writer.check(); if (version === generation.current && proof !== 'changed') { setMenuError(true); void haptics.warning(); } }
    finally { settle(version); }
  }

  async function openHold(current: MessageActionState, version: number) {
    const anchor = await measure();
    if (version !== generation.current) return;
    setState(current); void haptics.select();
    setHoldAnchor(anchor ?? { x: spacing.lg, y: spacing.xxl * 4, width: 0, height: minimumTouchTarget });
  }

  // Record #13584: press and hold (or a screen reader's activate) lifts the
  // message with its reactions above and one menu below, the same on both
  // phones. The state read decides which actions work here (W1).
  function menu() { return withState(openHold); }

  // The named Remind me action opens the time picker only when Remind me is
  // what the state offers; with a reminder already set it opens the menu,
  // where Remove reminders is (ledger 1438).
  function remindNamed() {
    return withState(async (current, version) => {
      const choices = messageActionChoices(current) as { id: string }[];
      if (!choices.some((choice) => choice.id === 'remind')) { await openHold(current, version); return; }
      setState(current); setShowReminderPicker(true);
    });
  }

  // A sheet that follows a menu choice (the reminder time, the linked tasks)
  // opens once the menu has left the screen: iPhone can drop a sheet shown
  // while another is still closing. The menu reports that (onDismiss); a
  // timer covers a report that never comes. Android opens it at once.
  // `types`: what follows opens the keyboard, which Android gives only to a
  // window that is in front; AppState's focus says when this one is again.
  function closeHold(then?: () => void, types = false) {
    const close = ++closing.current;
    afterClose.current = then ?? null;
    const waits = types && Platform.OS === 'android';
    const follow = () => { inFront?.remove(); if (close === closing.current) flushAfterClose(); };
    const inFront = waits ? AppState.addEventListener('focus', follow) : null;
    setHoldAnchor(null);
    if (then) setTimeout(follow, waits || Platform.OS === 'ios' ? DISMISS_FALLBACK_MS : 0);
  }
  function flushAfterClose() { const next = afterClose.current; afterClose.current = null; next?.(); }

  // The menu's order follows the record: Reply, Copy, Save for later, Remind
  // me, Make a task, then Edit on one's own message. Copy is absent until it
  // works on the phone (W1): Copy needs a clipboard module. Make a task uses
  // the existing server source capability (#13581). Reactions sit in the row
  // above, not in the menu.
  function holdItems(current: MessageActionState | null): HoldMenuItem[] {
    const choices = messageActionChoices(current) as { id: string; label: string }[];
    const pick = (id: string) => choices.find((choice) => choice.id === id);
    // Each item keeps the generation of the menu it was built for, so an item
    // from before the message, source or account changed does nothing.
    const version = generation.current;
    const run = (id: string) => () => {
      const go = async () => {
        const owned = await writer.isCurrent();
        if (version !== generation.current || !owned || !focusedRef.current) return;
        if (id === 'reply' || id === 'edit') { onCompose(id); return; }
        if (id === 'remind') { setShowReminderPicker(true); return; }
        if (id === 'connected') { onConnectedActions?.(); return; }
        if (id === 'save' && (sharedDemoVisit || sampleHat || storeDemo)) {
          setPracticeSave(true);
          return;
        }
        if (id === 'makeTask' || id === 'openTask') {
          try {
            const fresh = normalizeTaskAction(await readTaskAction?.());
            if (!await writer.isCurrent() || version !== generation.current || !focusedRef.current) return;
            setTaskAction(fresh);
            if (fresh?.mode === 'open') onOpenLinkedTask?.(fresh.linkedTask);
            else if (fresh?.mode === 'create') onMakeTask?.();
          } catch {
            if (version === generation.current && focusedRef.current) { setTaskAction(null); setMenuError(true); }
          }
          return;
        }
        void perform(id, null);
      };
      if (id === 'reply') { onReplyChosen?.(); closeHold(() => { void go(); }, true); }
      else if (id === 'remind' || id === 'connected' || id === 'makeTask' || id === 'openTask') closeHold(() => { void go(); });
      else { closeHold(); void go(); }
    };
    const items: HoldMenuItem[] = [];
    const reply = offerReply ? pick('reply') : undefined;
    if (reply) items.push({ id: 'reply', label: catalogLabel(reply.label), onPress: run('reply') });
    const save = membershipActive ? pick('save') : undefined;
    if (save) items.push({ id: 'save', label: current?.saved ? later.remove : later.save, onPress: run('save') });
    const remind = !onConnectedActions ? (pick('remind') ?? pick('unremind')) : undefined;
    if (remind) items.push({ id: remind.id, label: catalogLabel(remind.label), onPress: run(remind.id) });
    // Keep reminders and already linked tasks reachable alongside creation.
    if (onConnectedActions) items.push({ id: 'connected', label: t('Reminders and linked tasks…'), onPress: run('connected') });
    if (linkedTask && onOpenLinkedTask) items.push({ id: 'openTask', label: t('Open linked task'), onPress: run('openTask') });
    else if (canMakeTask && onMakeTask) items.push({ id: 'makeTask', label: t('Make a task'), onPress: run('makeTask') });
    const edit = pick('edit');
    if (edit) items.push({ id: 'edit', label: catalogLabel(edit.label), onPress: run('edit') });
    for (const action of menuActions) {
      items.push({
        id: action.id,
        label: action.label,
        destructive: action.destructive,
        onPress: () => {
          const go = async () => {
            const owned = await writer.isCurrent();
            if (version !== generation.current || !owned) return;
            action.run();
          };
          if (action.afterClose) closeHold(() => { void go(); });
          else { closeHold(); void go(); }
        },
      });
    }
    return items;
  }

  function handleReminderConfirm(result: { iso: string; note: string } | null): Promise<void> | void {
    setShowReminderPicker(false);
    if (result) {
      // Returned so the picker can keep its confirm gate closed until the
      // mutation resolves; perform() fires the success haptic only after the
      // server confirms and owns its own duplicate-call lock.
      return perform('remind', result.iso, result.note);
    }
  }

  // Marks drawn inside the message that are their own tap targets forward
  // press and hold here, so it still opens the menu (#13576).
  const shown = typeof children === 'function' ? children(state, { openMenu: () => { lastTap.current = 0; void menu(); } }) : children;
  const extraNamedOnly = extraActions.map(({ name, label }) => ({ name, label }));
  const extraNamed = [
    ...extraNamedOnly,
    ...menuActions.map(({ id, label }) => ({ name: id, label })),
  ];
  const runExtra = (name: string) => {
    const extra = extraActions.find((action) => action.name === name);
    if (extra) { extra.run(); return true; }
    if (!enabled) return false;
    const menuAction = menuActions.find((action) => action.id === name);
    if (!menuAction) return false;
    const version = generation.current;
    void writer.isCurrent().then((owned) => { if (owned && version === generation.current) menuAction.run(); });
    return true;
  };
  const maxReminderDate = new Date(Date.now() + 365 * 86400000);
  const reach = screenReaderKnownOff && reachAbove
    ? Math.min(reachAbove, bodyHeight === null ? reachAbove : Math.max(0, minimumTouchTarget - 2 * spacing.xs - bodyHeight))
    : 0;
  const body = !reachAbove ? shown : (
    <View onLayout={(event) => { const next = Math.round(event.nativeEvent.layout.height); setBodyHeight((current) => (current === next ? current : next)); }}>{shown}</View>
  );

  if (!enabled) {
    const body = accessibilityLabel
      ? <View accessible accessibilityLabel={accessibilityLabel} accessibilityActions={extraNamedOnly.length ? extraNamedOnly : undefined}
          onAccessibilityAction={extraNamedOnly.length ? (event) => { runExtra(event.nativeEvent.actionName); } : undefined}>{shown}</View>
      : <>{shown}</>;
    return footer ? <>{body}{aboveFooter}<View style={[styles.footerRow, aboveFooter ? styles.footerAfterAbove : null]}>{footer}</View></> : <>{body}{aboveFooter}</>;
  }

  // The word Actions under each bubble is gone (record #13584);
  // a saved message or a set reminder still says so, in plain words.
  const statusWords = [state?.saved ? t('Saved') : null, state?.reminders.length ? t('Reminder set') : null].filter(Boolean).join(' · ');
  const statusLine = statusWords && !quiet ? <Text style={[styles.statusLine, { color: theme.mutedForeground }]}>{statusWords}</Text> : null;
  // A quiet message says Saved and Reminder set in its spoken name instead.
  const saved = state ? state.saved : Boolean(knownMarks?.saved);
  const reminded = state ? state.reminders.length > 0 : Boolean(knownMarks?.reminder);
  const spokenName = quiet && accessibilityLabel
    ? [accessibilityLabel, saved ? t('Saved') : null, reminded ? t('Reminder set') : null, busy ? t('Updating…') : null].filter(Boolean).join(', ')
    : accessibilityLabel;

  const spoken: ViewProps = {
    accessibilityRole: 'button',
    accessibilityLabel: spokenName,
    accessibilityHint: t('Opens actions. Double tap without a screen reader toggles Like.'),
    accessibilityState: { disabled: busy, busy },
    // Every action stays a named action, reachable without press and hold.
    accessibilityActions: [{ name: 'activate', label: t('Message actions') }, { name: 'longpress', label: t('Message actions') },
      // #16430: a channel that takes no post offers no Reply to a screen reader either.
      ...(offerReply ? [{ name: 'reply', label: t('Reply') }] : []), { name: 'react', label: t('React') },
      ...(!onConnectedActions ? [{ name: 'remind', label: t('Remind me…') }] : [{ name: 'connected', label: t('Reminders and linked tasks…') }]),
      ...(linkedTask && onOpenLinkedTask ? [{ name: 'openTask', label: t('Open linked task') }]
        : canMakeTask && onMakeTask ? [{ name: 'makeTask', label: t('Make a task') }] : []),
      ...extraNamed],
    onAccessibilityAction: (event) => {
      const name = event.nativeEvent.actionName;
      if (runExtra(name)) return;
      if (name === 'reply') {
        onReplyChosen?.();
        // The same account check as the menu's Reply.
        const version = generation.current;
        void writer.isCurrent().then((owned) => { if (owned && version === generation.current) onCompose('reply'); });
        return;
      }
      if (name === 'makeTask' || name === 'openTask') { holdItems(state).find((item) => item.id === name)?.onPress(); return; }
      if (name === 'remind') { void remindNamed(); return; }
      if (name === 'connected') { onConnectedActions?.(); return; }
      void menu();
    },
  };

  return (
    <View style={reach ? { marginTop: -reach } : null}>
      <Pressable accessibilityState={{ disabled: busy, busy }} disabled={busy}
        {...(separateName ? { accessible: false, importantForAccessibility: 'no' } : { ref: triggerRef, ...spoken })}
        onLongPress={() => { lastTap.current = 0; void menu(); }} delayLongPress={500}
        onPress={() => {
          if (screenReader) { void menu(); return; }
          const now = Date.now();
          if (now - lastTap.current < 300) { lastTap.current = 0; void perform('react', MESSAGE_QUICK_ACTION); }
          else lastTap.current = now;
        }} style={reach ? [styles.target, styles.targetReaching, { paddingTop: spacing.xs + reach }] : styles.target}>
        {/* Without its own tap a VoiceOver double tap lands on the chart in front. */}
        {separateName ? <View ref={triggerRef} accessible {...spoken} onAccessibilityTap={() => { void menu(); }} style={StyleSheet.absoluteFill} /> : null}
        {/* Measured for the hold menu: the content alone, without the target's padding or reach. */}
        <View ref={target} collapsable={false}>{body}</View>
      </Pressable>
      {aboveFooter}
      {footer ? <View style={[styles.footerRow, aboveFooter ? styles.footerAfterAbove : null]}>{footer}</View> : null}
      {statusLine}
      {practiceSave ? <Text accessibilityRole="alert" style={{ color: theme.mutedForeground }}>{later.practice}</Text> : null}
      <MessageHoldMenu anchor={holdAnchor} message={shown} mine={state?.reactions ?? []} items={holdItems(state)} note={menuNote}
        onReact={(kind) => { closeHold(); void perform('react', kind); }} onClose={() => closeHold()} onDismissed={flushAfterClose} />
      {error ? <Text accessibilityRole="alert" style={{ color: theme.destructive }}>{t('Not saved: Union Ground did not confirm it, so the message is unchanged. Try again.')}</Text> : null}
      {menuError ? <Text accessibilityRole="alert" style={{ color: theme.destructive }}>{t('Actions unavailable: Union Ground could not read this message just now. Try again.')}</Text> : null}
      {savedStale ? <Text accessibilityRole="alert" style={{ color: theme.foreground }}>{t(BUSINESS_SAVED_STALE)}</Text> : null}
      <ReminderPicker
        visible={showReminderPicker}
        onClose={() => setShowReminderPicker(false)}
        onConfirm={handleReminderConfirm}
        minDate={new Date()}
        maxDate={maxReminderDate}
        initialDate={new Date(Date.now() + 86400000)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  target: { minHeight: minimumTouchTarget, justifyContent: 'center', paddingVertical: spacing.xs },
  // The reach above makes up the 48 pt, so any slack left falls under the words.
  targetReaching: { justifyContent: 'flex-start' },
  // Chips sit in 48 pt targets, so wrapped lines need no extra row gap.
  footerRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', rowGap: 0, columnGap: spacing.sm },
  // A poll card above the row keeps the row's chips clear of its edge.
  footerAfterAbove: { marginTop: spacing.xs },
  statusLine: { fontSize: 14, lineHeight: 19, paddingTop: spacing.xs, ...typeface.control },
});
